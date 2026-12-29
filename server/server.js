/* 种族纷争 · 房间制联机服务器
 * 零依赖：只用 Node 内置模块。HTTP 提供静态文件、房间接口与动作接口，SSE 按房间推送状态。
 *
 *   node server/server.js [端口]        默认 8377
 *   node server/server.js --fresh       不读旧房间存档（开新）
 *   node server/server.js --pass=1234   默认主持密码（新房间可另设）
 *   node server/server.js --tunnel      内网穿透
 *   node server/server.js --public      强制主持密码，不自己起隧道
 *
 * 多房间模型：每个房间独立 id/code、席位、令牌、配置、自定义事件/卡牌与对局状态。
 * 角色：host（主持台，全量视图 + 管理房间） / player（脱敏视图，只能操作自己的席位）。
 * 服务端玩家：席位 controller='server'，同进程 LocalAgent 走同一条 dispatch 管线，只拿脱敏视图。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const DATA = path.join(WEB, 'data');
const ROOM_DIR = process.env.ROOMS_DIR || path.join(__dirname, 'rooms');
const LEGACY_ROOM_FILE = process.env.ROOM_FILE || path.join(__dirname, 'room.json');
const LEGACY_GROUPS_FILE = process.env.CUSTOM_GROUPS_FILE || path.join(__dirname, 'custom-groups.json');
const LEGACY_CARDS_FILE = process.env.CUSTOM_CARDS_FILE || path.join(__dirname, 'custom-cards.json');
const argv = process.argv.slice(2);
const FRESH = argv.includes('--fresh');
const TUNNEL = argv.includes('--tunnel');
const PUBLIC = TUNNEL || argv.includes('--public');
const PASS_ARG = (argv.find(a => a.startsWith('--pass=')) || '').slice(7) || process.env.HOST_PASS || '';
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || process.env.PORT || '8377', 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const MAX_ROOMS = Math.max(1, +process.env.MAX_ROOMS || 50);
const MAX_SEATS = 4;
const MAX_SPECTATORS = 16;
const ROOM_TTL_MS = Math.max(1, +process.env.ROOM_TTL_HOURS || 24) * 3600 * 1000;
const LOBBY_TTL_MS = Math.max(1, +process.env.LOBBY_TTL_HOURS || 2) * 3600 * 1000;

// ───────── 载入数据与引擎 ─────────
const EventDSL = require(path.join(WEB, 'js', 'eventdsl.js'));
const CardDSL = require(path.join(WEB, 'js', 'carddsl.js'));
const BASE_GROUPS = JSON.parse(fs.readFileSync(path.join(DATA, 'groups.json'), 'utf8'));
const BASE_CARDS = JSON.parse(fs.readFileSync(path.join(DATA, 'cards.json'), 'utf8'));

global.window = {
  CARDS: BASE_CARDS.slice(),
  RACES: JSON.parse(fs.readFileSync(path.join(DATA, 'races.json'), 'utf8')),
  EVENTS: [],
  EVENT_GROUPS: BASE_GROUPS.slice(),
};
try {
  global.window.EVENTS = JSON.parse(fs.readFileSync(path.join(DATA, 'events.json'), 'utf8'));
} catch (e) { /* 可选旧数据 */ }
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js', 'engine.js'));
require(path.join(WEB, 'js', 'actions.js'));
const E = global.window.Engine;
const Actions = global.window.Actions;

const RACES = global.window.RACES.filter(r => r.id !== 'neutral' && r.playable !== false)
  .map(r => ({ id: r.id, name: r.name, color: r.color, desc: r.desc }));

// ───────── 基础工具 ─────────
const DEFAULT_CFG = {
  startGold: 20, startHp: 20, drawCost: 2, eventCount: 10,
  subRounds: 3, cooldownMode: 'round',
  allowEmpty: false, twoPlayerThreeLanes: true, suddenFrom: 6,
};
const CFG_NUM = {
  startGold: [1, 99], startHp: [1, 99], drawCost: [0, 20], eventCount: [1, 20],
  subRounds: [1, 5], suddenFrom: [2, 30],
};

function hashToken(token) { return crypto.createHash('sha256').update(String(token)).digest('hex'); }
function genToken() { return crypto.randomBytes(24).toString('hex'); }
function tokenEq(hash, token) {
  if (!hash || !token) return false;
  const a = Buffer.from(hash), b = Buffer.from(hashToken(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function normRid(s) { return String(s || '').trim().toUpperCase(); }
function cleanName(s, fallback) {
  const t = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
  return t || fallback || '';
}
function passHash(pass, salt) { return crypto.scryptSync(String(pass), salt, 24).toString('hex'); }
function makePass(pass) {
  if (!pass) return { passSalt: null, passHash: null };
  const salt = crypto.randomBytes(12).toString('hex');
  return { passSalt: salt, passHash: passHash(pass, salt) };
}
function checkPass(host, pass) {
  if (!host || !host.passHash) return true;
  try { return passHash(pass, host.passSalt) === host.passHash; } catch (e) { return false; }
}
function genRoomId() {
  for (let i = 0; i < 200; i++) {
    const id = crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!rooms.has(id)) return id;
  }
  return null;
}
function cleanCfg(base, args) {
  const out = Object.assign({}, DEFAULT_CFG, base || {});
  args = args || {};
  for (const k of Object.keys(CFG_NUM)) {
    if (args[k] === undefined) continue;
    const v = Number(args[k]);
    if (!Number.isFinite(v)) continue;
    out[k] = Math.min(CFG_NUM[k][1], Math.max(CFG_NUM[k][0], Math.round(v)));
  }
  if (args.cooldownMode === 'round') out.cooldownMode = 'round';
  if (args.twoPlayerThreeLanes !== undefined) out.twoPlayerThreeLanes = !!args.twoPlayerThreeLanes;
  out.allowEmpty = false;   // 派遣不能空放
  delete out.minMinions;    // 已移除「补齐随从」保底机制（改由进入决斗前必须带满 10 格随从）
  return out;
}
// 兼容旧全局 EVENTS（有些数据文件可能缺 events.json）
function loadJsonIfExists(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
const legacyGroups = loadJsonIfExists(LEGACY_GROUPS_FILE, []);
const legacyCards = loadJsonIfExists(LEGACY_CARDS_FILE, []);

// ───────── 房间存储 ─────────
const rooms = new Map();        // rid -> room
const saveTimers = new Map();   // rid -> timeout

function roomSaveShape(room) {
  return {
    schema: 2, id: room.id, code: room.code,
    createdAt: room.createdAt, updatedAt: room.updatedAt,
    host: room.host,
    spectators: (room.spectators || []).map(s => ({ id: s.id, name: s.name, tokenHash: s.tokenHash, joinedAt: s.joinedAt })),
    cfg: room.cfg,
    opts: { hostSeeAll: !!(room.opts && room.opts.hostSeeAll) },
    seats: room.seats.map(s => ({
      pid: s.pid, name: s.name, race: s.race, tokenHash: s.tokenHash,
      controller: s.controller, agent: s.agent, isServer: !!s.isServer,
      claimed: s.claimed !== false, joinedAt: s.joinedAt, leftAt: s.leftAt || null,
    })),
    custom: { groups: room.custom.groups || [], cards: room.custom.cards || [] },
    game: room.game,
    rev: room.rev,
  };
}
function roomFile(rid) { return path.join(ROOM_DIR, rid + '.json'); }
function saveRoomNow(room) {
  room.updatedAt = Date.now();
  const timer = saveTimers.get(room.id);
  if (timer) { clearTimeout(timer); saveTimers.delete(room.id); }
  try {
    fs.mkdirSync(ROOM_DIR, { recursive: true });
    const file = roomFile(room.id), tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(roomSaveShape(room)), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    // 应用目录只读（容器）时忽略；生产部署应把 ROOMS_DIR 指向可写卷
    console.error('[存档失败]', room.id, e.message);
  }
}
function scheduleSave(room) {
  room.updatedAt = Date.now();
  if (saveTimers.has(room.id)) return;
  saveTimers.set(room.id, setTimeout(() => { saveTimers.delete(room.id); if (rooms.has(room.id)) saveRoomNow(room); }, 300));
}

function blankSeat(pid, name, opts) {
  opts = opts || {};
  const controller = opts.controller || 'remote';
  const token = opts.token || (controller === 'remote' ? genToken() : null);
  const seat = {
    pid, name: cleanName(name, '玩家' + (pid + 1)), race: opts.race || null,
    tokenHash: token ? hashToken(token) : '',
    controller, agent: opts.agent || null,
    isServer: controller === 'server',
    claimed: controller !== 'host',
    joinedAt: Date.now(), leftAt: null,
    _plainToken: token,
  };
  return seat;
}
function stripPlain(seat) { delete seat._plainToken; return seat; }

function blankRoom(id, cfg, opts) {
  const now = Date.now();
  opts = opts || {};
  return {
    schema: 2, id, code: id,
    createdAt: now, updatedAt: now, lastActive: now,
    host: { name: '主持人', tokenHash: '', passSalt: null, passHash: null, seatPid: null },
    cfg: cleanCfg(DEFAULT_CFG, cfg || {}),
    // 房间选项：hostSeeAll = 主持台可查看所有玩家的事件选择与手牌（默认 false，保护隐私）
    opts: { hostSeeAll: !!opts.hostSeeAll },
    seats: [], spectators: [], custom: { groups: [], cards: [] },
    game: null, rev: 0,
    _clients: new Map(),   // connId -> { id, kind, role, pid, res, send, close }
    _agentScheduled: false,
  };
}

function hydrateRoom(raw) {
  if (!raw || !raw.id) return null;
  const room = blankRoom(normRid(raw.id), raw.cfg || {}, raw.opts || {});
  room.opts.hostSeeAll = !!(raw.opts && raw.opts.hostSeeAll);
  room.code = normRid(raw.code || raw.id);
  room.createdAt = raw.createdAt || Date.now();
  room.updatedAt = raw.updatedAt || Date.now();
  room.lastActive = Date.now();
  room.host = Object.assign({ name: '主持人', tokenHash: '', passSalt: null, passHash: null, seatPid: null }, raw.host || {});
  room.seats = Array.isArray(raw.seats) ? raw.seats.map((s, i) => ({
    pid: s.pid != null ? s.pid | 0 : i,
    name: cleanName(s.name, '玩家' + (i + 1)),
    race: s.race || null,
    tokenHash: s.tokenHash || '',
    controller: ['remote', 'host', 'server'].includes(s.controller) ? s.controller : (s.claimed === false ? 'host' : 'remote'),
    agent: s.agent || null,
    isServer: s.controller === 'server' || !!s.isServer,
    claimed: s.claimed !== false,
    joinedAt: s.joinedAt || Date.now(),
    leftAt: s.leftAt || null,
  })).sort((a, b) => a.pid - b.pid) : [];
  room.seats.forEach((s, i) => { if (s.pid == null) s.pid = i; });
  room.spectators = Array.isArray(raw.spectators) ? raw.spectators.filter(s => s && s.tokenHash).map((s, i) => ({
    id: s.id || ('s' + i), name: cleanName(s.name, '观战者'), tokenHash: s.tokenHash, joinedAt: s.joinedAt || Date.now(),
  })) : [];
  room.custom = {
    groups: raw.custom && Array.isArray(raw.custom.groups) ? raw.custom.groups : [],
    cards: raw.custom && Array.isArray(raw.custom.cards) ? raw.custom.cards : [],
  };
  room.game = raw.game || null;
  if (room.game && E.syncUidSeq) { try { E.syncUidSeq(room.game); } catch (e) { } }
  room.rev = raw.rev || 0;
  return room;
}

function loadRooms() {
  rooms.clear();
  try {
    fs.mkdirSync(ROOM_DIR, { recursive: true });
    for (const f of fs.readdirSync(ROOM_DIR)) {
      if (!/^[0-9A-F]{6}\.json$/.test(f)) continue;
      try {
        const room = hydrateRoom(JSON.parse(fs.readFileSync(path.join(ROOM_DIR, f), 'utf8')));
        if (room) rooms.set(room.id, room);
      } catch (e) { console.error('[读档失败]', f, e.message); }
    }
  } catch (e) { /* ROOM_DIR 不可创建时忽略 */ }
}

// 旧单房间存档迁移：room.json → rooms/<code>.json
function migrateLegacy() {
  if (FRESH || rooms.size) return false;
  if (!fs.existsSync(LEGACY_ROOM_FILE)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(LEGACY_ROOM_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.seats)) return false;
    const id = normRid(raw.code) && /^[0-9A-F]{6}$/.test(normRid(raw.code)) ? normRid(raw.code) : genRoomId();
    const room = blankRoom(id, raw.cfg || {});
    room.host.tokenHash = raw.hostToken ? hashToken(raw.hostToken) : '';
    if (raw.hostPass) Object.assign(room.host, makePass(raw.hostPass));
    room.seats = raw.seats.map((s, i) => ({
      pid: i, name: cleanName(s.name, '玩家' + (i + 1)), race: s.race || null,
      tokenHash: s.token ? hashToken(s.token) : hashToken(genToken()),
      controller: s.claimed === false ? 'host' : 'remote', agent: null,
      isServer: false, claimed: true, joinedAt: Date.now(), leftAt: null,
    }));
    room.custom = {
      groups: Array.isArray(legacyGroups) ? legacyGroups.map(g => EventDSL.sanitizeGroup(g)).filter(r => r.ok).map(r => r.group) : [],
      cards: Array.isArray(legacyCards) ? legacyCards.map(c => CardDSL.sanitizeCard(c)).filter(r => r.ok).map(r => r.card) : [],
    };
    room.game = raw.game || null;
    if (room.game && E.syncUidSeq) { try { E.syncUidSeq(room.game); } catch (e) { } }
    rooms.set(room.id, room);
    saveRoomNow(room);
    try { fs.renameSync(LEGACY_ROOM_FILE, LEGACY_ROOM_FILE + '.migrated'); } catch (e) { }
    console.log(`[迁移] 旧单房间存档已转为房间 ${room.code}`);
    return true;
  } catch (e) { console.error('[旧存档迁移失败，已忽略]', e.message); return false; }
}

function deleteRoom(rid, notice) {
  const room = rooms.get(rid);
  if (!room) return;
  if (notice) noticeRoom(room, notice.type || 'roomClosed', notice.msg || '房间已关闭');
  for (const c of Array.from(room._clients.values())) { try { c.close && c.close(); } catch (e) { } }
  room._clients.clear();
  if (room._agentWaitTimer) { clearTimeout(room._agentWaitTimer); room._agentWaitTimer = null; }
  if (room._gateTimer) { clearTimeout(room._gateTimer); room._gateTimer = null; }
  rooms.delete(rid);
  const timer = saveTimers.get(rid);
  if (timer) { clearTimeout(timer); saveTimers.delete(rid); }
  try { fs.rmSync(roomFile(rid), { force: true }); } catch (e) { }
}

// ───────── 房间视图 / 连接 ─────────
function onlineFor(room, pid) {
  for (const c of room._clients.values()) {
    if (c.role === 'host' && room.host.seatPid === pid) return true;
    if (c.role === 'player' && c.pid === pid) return true;
  }
  return false;
}

// 房主「不能看其他玩家手牌」：只有自己的席位、无设备代操作席位与已离开（托管）席位对房主可见
function hostVisibleExtraPids(room) {
  return room.seats.filter(s => s.pid !== room.host.seatPid && !s.isServer && (s.controller === 'host' || !!s.leftAt)).map(s => s.pid);
}

function viewFor(room, client) {
  const base = {
    roomId: room.id, code: room.code, rev: room.rev,
    seats: room.seats.map(s => ({
      pid: s.pid, name: s.name, race: s.race, claimed: !!s.claimed,
      controller: s.controller, isServer: !!s.isServer,
      online: onlineFor(room, s.pid),
      left: !!s.leftAt,
      ready: room.game && room.game.players[s.pid] ? !!room.game.players[s.pid].ready : false,
      alive: room.game && room.game.players[s.pid] ? !!room.game.players[s.pid].alive : true,
    })),
    cfg: room.cfg, races: RACES,
    hostSeeAll: !!(room.opts && room.opts.hostSeeAll),
    customGroups: room.custom.groups || [],
    customCards: room.custom.cards || [],
    inLobby: !room.game,
    phase: room.game ? room.game.phase : 'lobby',
    publicUrl: PUBLIC_URL,
    spectators: (room.spectators || []).map(s => ({ id: s.id, name: s.name })),
    you: client.role === 'host'
      ? { role: 'host', pid: room.host.seatPid, name: room.host.name }
      : client.role === 'spectator'
        ? { role: 'spectator', pid: null, name: client.name || '观战者' }
        : { role: 'player', pid: client.pid, name: (room.seats[client.pid] || {}).name || '' },
  };
  if (client.role === 'host') {
    base.lanUrls = PUBLIC_URL ? [] : lanIPs().map(ip => `http://${ip}:${PORT}`);
  }
  if (room.game) {
    if (client.role === 'host') {
      if (room.opts && room.opts.hostSeeAll) {
        // 房间开启「主持台可查看玩家事件与手牌」：主持台拿到完整视图
        base.game = Actions.mask(room.game, null);
      } else {
        const hv = room.host.seatPid === null || room.host.seatPid === undefined ? -1 : room.host.seatPid;
        base.game = Actions.mask(room.game, hv, hostVisibleExtraPids(room));
      }
    } else if (client.role === 'spectator') {
      base.game = Actions.mask(room.game, -1);
    } else {
      base.game = Actions.mask(room.game, client.pid);
    }
  }
  return base;
}

function sendSSE(res, event, data) {
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { }
}
function noticeRoom(room, type, msg, pid) {
  const data = { type, msg: msg || '' };
  for (const c of Array.from(room._clients.values())) {
    if (pid != null && c.pid !== pid) continue;
    if (c.kind === 'sse') sendSSE(c.res, 'notice', data);
    else if (c.kind === 'agent' && c.onNotice) { try { c.onNotice(data); } catch (e) { } }
  }
}
function broadcast(room) {
  if (!rooms.has(room.id)) return;
  room.rev++;
  // 回放门控：本小回合「结算完成（揭示结果）」首次广播时开一扇门，所有在线客户端回报「已看完」后才允许推进
  {
    const g0 = room.game;
    if (g0 && g0.duel && g0.duel.revealed && !g0.duel.resolving && !g0.duel.pendingChoice) openReplayGate(room, g0);
  }
  for (const c of Array.from(room._clients.values())) {
    const v = viewFor(room, c);
    if (c.kind === 'sse') sendSSE(c.res, 'state', v);
    else if (c.kind === 'agent' && c.onState) {
      // 本地服务端玩家：异步回调，避免在广播/动作循环中重入
      setImmediate(() => { try { if (rooms.has(room.id)) c.onState(v); } catch (e) { console.error('[agent]', e.message); } });
    }
  }
  scheduleAgents(room);
  scheduleAutoNext(room);
}
// #6 结算后不再按定时器自动 nextSub：必须等所有存活玩家确认本场结果（confirmSettle）后才进入下一小回合。
// 保留函数名以兼容调用处：只清理历史遗留的自动推进计时器。
function scheduleAutoNext(room) {
  if (!room) return;
  if (room._autoNextTimer) { clearTimeout(room._autoNextTimer); room._autoNextTimer = null; }
}

// 服务端兜底：电脑席位或已离开席位的结算抉择立即自动选好，避免真人等其他电脑/挂机玩家而卡死
function autoResolveBotChoices(room) {
  const g = room && room.game;
  let guard = 0;
  while (g && g.duel && g.duel.pendingChoice && guard++ < 64) {
    const pc = g.duel.pendingChoice;
    const seat = room.seats && room.seats[pc.pid];
    const isBot = !!(seat && (seat.controller === 'server' || seat.leftAt));
    if (!isBot) break;
    const enabled = pc.choices.filter(c => c.enabled !== false).map(c => c.index);
    const allIdx = pc.choices.map(c => c.index);
    const pool = enabled.concat(allIdx.filter(i => !enabled.includes(i)));
    const sel = [];
    if (pool.length) for (let i = 0; i < pc.count; i++) sel.push(pc.repeat ? pool[i % pool.length] : pool[i]);
    const r = Actions.run(E, g, 'battleChoice', pc.pid, { choices: sel }, { host: true });
    if (!r.ok) break;
  }
}

function closeConnForPid(room, pid, notice) {
  for (const c of Array.from(room._clients.values())) {
    const isTarget = (c.role === 'player' && c.pid === pid) || (c.role === 'host' && room.host.seatPid === pid && c.kind === 'agent');
    if (!isTarget) continue;
    if (notice) {
      if (c.kind === 'sse') { sendSSE(c.res, 'notice', notice); }
      else if (c.onNotice) { try { c.onNotice(notice); } catch (e) { } }
    }
    try { c.close && c.close(); } catch (e) { }
    room._clients.delete(c.id);
  }
}

// ───────── 鉴权 ─────────
function authToken(room, token) {
  if (!room || !token) return null;
  if (tokenEq(room.host.tokenHash, token)) {
    return { rid: room.id, role: 'host', pid: room.host.seatPid, source: 'http' };
  }
  const seat = room.seats.find(s => !s.leftAt && s.tokenHash && tokenEq(s.tokenHash, token));
  if (seat) return { rid: room.id, role: 'player', pid: seat.pid, source: 'http' };
  const spec = (room.spectators || []).find(s => s.tokenHash && tokenEq(s.tokenHash, token));
  if (spec) return { rid: room.id, role: 'spectator', pid: null, spectatorId: spec.id, name: spec.name, source: 'http' };
  return null;
}

// ───────── 房间动作 ─────────
function reindexSeats(room) {
  const oldPidHost = room.host.seatPid;
  room.seats.forEach((s, i) => { s.pid = i; });
  // 连接 pid 同步（大厅阶段）
  for (const c of room._clients.values()) {
    if (c.role === 'player' && !room.seats[c.pid]) { /* 已移除连接由调用方关掉 */ }
  }
  if (oldPidHost != null) {
    if (!room.seats[oldPidHost]) room.host.seatPid = null;
  }
}

function removeSeatLobby(room, pid, opts) {
  const idx = room.seats.findIndex(s => s.pid === pid);
  if (idx < 0) return { ok: false, msg: '座位不存在' };
  const hostPidBefore = room.host.seatPid;
  room.seats.splice(idx, 1);
  room.seats.forEach((s, i) => { s.pid = i; });
  if (hostPidBefore != null) {
    room.host.seatPid = hostPidBefore === pid ? null : (hostPidBefore > pid ? hostPidBefore - 1 : hostPidBefore);
  }
  for (const c of Array.from(room._clients.values())) {
    if (c.role !== 'player') continue;
    if (c.pid === pid) {
      if (!opts || !opts.keepConn) { try { c.close && c.close(); } catch (e) { } room._clients.delete(c.id); }
    } else if (c.pid > pid) c.pid--;
  }
  return { ok: true };
}

function addSeatToRoom(room, name, controller, race) {
  if (room.seats.length >= MAX_SEATS) return { ok: false, msg: '房间已满（最多 4 个座位）' };
  const pid = room.seats.length;
  const seat = blankSeat(pid, name, { controller, race: race || null });
  if (seat._plainToken) delete seat._plainToken;
  if (controller === 'server' && !seat.race) {
    const used = new Set(room.seats.map(s => s.race));
    const pick = RACES.find(r => !used.has(r.id)) || RACES[pid % RACES.length];
    seat.race = pick.id;
    seat.agent = { kind: 'auto', paused: false };
  }
  room.seats.push(seat);
  return { ok: true, seat };
}

// 房间级动作；返回 { handled:true, ...} 或 { handled:false } 交给对局动作
function roomAction(room, actor, type, args) {
  const isHost = actor.role === 'host';
  args = args || {};

  if (type === 'setSeat') {
    if (room.game) return { handled: true, ok: false, msg: '对局已开始，不能改座位' };
    const pid = isHost ? (args.pid === undefined ? room.host.seatPid : args.pid | 0) : actor.pid;
    const s = room.seats[pid];
    if (!s) return { handled: true, ok: false, msg: '座位不存在' };
    if (args.race !== undefined) {
      if (args.race !== null && !RACES.some(r => r.id === args.race)) return { handled: true, ok: false, msg: '种族不存在' };
      s.race = args.race;
    }
    if (args.name !== undefined && isHost) s.name = cleanName(args.name, s.name);
    return { handled: true, ok: true };
  }

  if (type === 'addSeat') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能加座位' };
    if (room.game) return { handled: true, ok: false, msg: '对局已开始' };
    const controller = args.controller === 'server' ? 'server' : 'host';
    const name = cleanName(args.name, controller === 'server' ? ('电脑' + (room.seats.length + 1)) : ('玩家' + (room.seats.length + 1)));
    if (room.seats.some(s => s.name === name)) return { handled: true, ok: false, msg: '名字重复了' };
    const r = addSeatToRoom(room, name, controller, args.race || null);
    if (!r.ok) return { handled: true, ...r };
    return { handled: true, ok: true };
  }

  if (type === 'removeSeat') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能移除座位' };
    if (room.game) return { handled: true, ok: false, msg: '对局中不能移除座位（可用踢出改为托管）' };
    const pid = args.pid | 0;
    if (!room.seats[pid]) return { handled: true, ok: false, msg: '座位不存在' };
    closeConnForPid(room, pid, { type: 'kicked', msg: '你已被主持台移出房间' });
    const r = removeSeatLobby(room, pid);
    return { handled: true, ...r };
  }

  if (type === 'kick') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能踢出玩家' };
    const pid = args.pid | 0;
    const seat = room.seats[pid];
    if (!seat) return { handled: true, ok: false, msg: '座位不存在' };
    if (!room.game) {
      closeConnForPid(room, pid, { type: 'kicked', msg: '你已被主持台移出房间' });
      const r = removeSeatLobby(room, pid);
      return { handled: true, ...r };
    }
    // 对局中：标记离开/托管，保持 pid 稳定
    seat.leftAt = Date.now();
    seat.controller = 'host';
    seat.isServer = false;
    seat.agent = null;
    closeConnForPid(room, pid, { type: 'kicked', msg: '你已被主持台移出房间（席位已转托管）' });
    return { handled: true, ok: true };
  }

  if (type === 'setAgent') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能控制服务端玩家' };
    const pid = args.pid | 0;
    const seat = room.seats[pid];
    if (!seat || seat.controller !== 'server') return { handled: true, ok: false, msg: '该席位不是服务端玩家' };
    if (!seat.agent) seat.agent = { kind: 'auto', paused: false };
    if (args.paused !== undefined) seat.agent.paused = !!args.paused;
    return { handled: true, ok: true };
  }

  if (type === 'setCfg') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能改规则' };
    if (room.game) return { handled: true, ok: false, msg: '对局已开始，不能改规则' };
    room.cfg = cleanCfg(room.cfg, args);
    return { handled: true, ok: true };
  }

  if (type === 'startGame') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能开局' };
    if (room.game) return { handled: true, ok: false, msg: '对局已开始' };
    if (room.seats.length < 2) return { handled: true, ok: false, msg: '至少需要 2 名玩家' };
    if (room.seats.length > MAX_SEATS) return { handled: true, ok: false, msg: '最多 4 名玩家' };
    const missing = room.seats.filter(s => !s.race);
    if (missing.length) return { handled: true, ok: false, msg: '还有玩家没选种族：' + missing.map(s => s.name).join('、') };
    const r = Actions.run(E, null, 'startGame', null, { seats: room.seats.map(s => ({ pid: s.pid, name: s.name, race: s.race })), cfg: room.cfg }, { host: true });
    if (!r.ok) return { handled: true, ...r };
    room.game = r.game;
    room.seats.forEach(s => { s.leftAt = null; });
    return { handled: true, ok: true };
  }

  if (type === 'resetRoom') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能重开' };
    room.game = null;
    room.seats.forEach(s => { s.leftAt = null; if (s.controller === 'host' && !s.isServer) s.claimed = false; });
    return { handled: true, ok: true };
  }

  if (type === 'closeRoom') {
    if (!isHost) return { handled: true, ok: false, msg: '只有主持台能关闭房间' };
    deleteRoom(room.id, { type: 'roomClosed', msg: '主持台已关闭房间' });
    return { handled: true, ok: true, closed: true };
  }

  return { handled: false };
}

// ───────── 统一动作分发 ─────────
function dispatch(room, actor, type, args) {
  args = args || {};
  if (!room || !rooms.has(room.id)) return { ok: false, msg: '房间不存在或已关闭', code: 'ROOM_CLOSED' };
  if (actor.role === 'spectator') return { ok: false, msg: '观战者只能观看，不能操作', code: 'FORBIDDEN' };
  const isHost = actor.role === 'host';

  // 权限：非主持只能动自己的席位（忽略外部传的 pid）
  const roomRes = roomAction(room, actor, type, args);
  if (roomRes.handled) {
    if (!roomRes.ok) return roomRes;
    if (roomRes.closed) return roomRes;
    broadcast(room);
    saveRoomNow(room);
    return roomRes;
  }

  if (!room.game) return { ok: false, msg: '还没开局', code: 'INVALID' };

  if (Actions.isHostOnly(type)) {
    if (!isHost) return { ok: false, msg: '只有主持台能执行此操作', code: 'FORBIDDEN' };
    // 回放强制播完：还有在线客户端没看完结算动画时，主持「推进」先挂起，等所有客户端看完由 gateCheck 自动执行
    if (type === 'nextSub' && replayGatePending(room)) {
      room._pendingNextSub = true;
      scheduleGateCheck(room);
      return { ok: true, queued: true, msg: '结算动画播完后自动推进下一小回合' };
    }
    const r = Actions.run(E, room.game, type, null, args, { host: true });
    if (!r.ok) return r;
    autoResolveBotChoices(room);
    broadcast(room); saveRoomNow(room);
    return { ok: true };
  }

  let pid;
  if (isHost) {
    pid = args.pid !== undefined && args.pid !== null ? (args.pid | 0) : room.host.seatPid;
    // battleChoice 允许主持台在有人挂机卡结算时兜底代选：目标默认取当前 pendingChoice 的归属玩家
    if ((pid === null || pid === undefined || (type === 'battleChoice' && args.pid == null)) && type === 'battleChoice' && room.game.duel && room.game.duel.pendingChoice) {
      pid = room.game.duel.pendingChoice.pid;
    }
    if (pid === null || pid === undefined) return { ok: false, msg: '请选择玩家', code: 'INVALID' };
    // 房主不能看其他玩家的手牌，因此也不能替正在游戏中的其他玩家操作（无设备 / 已离开托管席位除外）；battleChoice 仅对当前结算抉择兜底放开
    if (pid !== room.host.seatPid && !(room.opts && room.opts.hostSeeAll) && type !== 'battleChoice') {
      const ps = room.seats[pid];
      const canProxy = ps && !ps.isServer && (ps.controller === 'host' || !!ps.leftAt);
      if (!canProxy) return { ok: false, msg: '房主不能查看/操作其他玩家的手牌，请让该玩家在自己的设备上操作（无设备或已离开的席位除外）', code: 'FORBIDDEN' };
    }
  } else {
    pid = actor.pid;
  }
  if (!room.game.players[pid]) return { ok: false, msg: '请指定玩家', code: 'INVALID' };
  const seat = room.seats[pid];
  if (seat && seat.controller === 'server' && !(actor.source === 'agent' && actor.pid === pid) && !isHost) {
    return { ok: false, msg: '该席位由服务端玩家控制', code: 'FORBIDDEN' };
  }
  const r = Actions.run(E, room.game, type, pid, args, { host: isHost, deferNextSub: true });
  if (!r.ok) return r;
  autoResolveBotChoices(room);
  // 全员确认后的自动推进：回放门控未清（还有客户端在看）就先挂起，看完由 gateCheck 推进；已清则立即推进
  if (r.auto === 'nextSubDeferred') {
    if (replayGatePending(room)) { room._pendingNextSub = true; scheduleGateCheck(room); }
    else {
      const adv = Actions.run(E, room.game, 'nextSub', null, {}, { host: true });
      if (adv && adv.ok) autoResolveBotChoices(room);
    }
  }
  if (room.game.phase === 'over' && !room.game.winnerNotified) {
    room.game.winnerNotified = true;
  }
  broadcast(room); saveRoomNow(room);
  return { ok: true };
}

// ───────── 服务端玩家（同进程自动玩家，只拿脱敏视图） ─────────
// ───────── 回放门控：强制所有在线客户端看完结算动画再推进 ─────────
// 每次「结算完成（揭示结果）」首次广播时开 gate（key + 时间 + 已看完标记）；主持台/玩家/观战端回放播完后 POST /replayDone；
// 当前所有在线 SSE 客户端都标记已看完（或超过兜底时限）后，电脑席位才确认、全员确认后才 nextSub。
function replayKeyOf(g) {
  const d = g && g.duel;
  if (!d) return '';
  return d.round + '-' + d.sub + '|' + (d.results || []).map(r => r.field + ':' + ((r.timeline || r.events || []).length)).join(',');
}
function replayTagOf(obj) {
  if (!obj) return null;
  if (obj.role === 'host') return 'h';
  if (obj.role === 'player') return 'p' + obj.pid;
  if (obj.role === 'spectator') return 's' + (obj.sid || obj.spectatorId || '');
  return null;
}
function replayWatcherTags(room) {
  const tags = new Set();
  for (const c of room._clients.values()) {
    if (c.kind !== 'sse') continue;
    const t = replayTagOf(c);
    if (t) tags.add(t);
  }
  return tags;
}
function openReplayGate(room, g) {
  const key = replayKeyOf(g);
  if (room._replayGate && room._replayGate.key === key) return;
  let steps = 0;
  try { steps = E.duelFlowSteps ? E.duelFlowSteps(g) : 0; } catch (e) { steps = 0; }
  const stepMs = E.FLOW_STEP_MS || 1000;
  const base = Math.max(0, (steps - 1) * stepMs);   // 1× 速度完整回放时长（0.5× 最慢为 2 倍）
  room._replayGate = { key, at: Date.now(), acked: new Set(), steps, baseMs: base, fallbackMs: Math.round(base * 2) + 8000 };
  room._pendingNextSub = false;
  if (room._gateTimer) { clearTimeout(room._gateTimer); room._gateTimer = null; }
}
function replayGatePending(room) {
  const g = room && room.game, d = g && g.duel, gate = room._replayGate;
  if (!gate || !d || !d.revealed || d.resolving || d.pendingChoice) return false;
  if (gate.key !== replayKeyOf(g)) return false;
  const need = replayWatcherTags(room);
  if (!need.size) return false;
  for (const t of need) if (!gate.acked.has(t)) return Date.now() - gate.at < gate.fallbackMs;   // 超时兜底放行（旧页面/卡死客户端）
  return false;
}
function replayGateRemaining(room) {
  const gate = room && room._replayGate;
  if (!gate) return 0;
  return Math.max(0, gate.fallbackMs - (Date.now() - gate.at));
}
function scheduleGateCheck(room) {
  if (!room || room._gateTimer) return;
  const wait = Math.max(150, Math.min(replayGateRemaining(room) + 60, 4000));
  room._gateTimer = setTimeout(() => {
    room._gateTimer = null;
    if (!rooms.has(room.id)) return;
    gateCheck(room);
  }, wait);
  if (room._gateTimer.unref) room._gateTimer.unref();
}
// 门控检查：还有客户端没看完就继续等；看完后执行挂起的推进（主持兜底 nextSub / 全员已确认 nextSub）并驱动电脑席位
function gateCheck(room) {
  if (!room || !rooms.has(room.id)) return;
  const g = room.game, d = g && g.duel;
  if (!g || g.phase !== 'duel' || !d || !d.revealed || d.resolving || d.pendingChoice) { room._pendingNextSub = false; return; }
  if (replayGatePending(room)) { scheduleGateCheck(room); return; }
  if (room._pendingNextSub) {
    room._pendingNextSub = false;
    const r = Actions.run(E, g, 'nextSub', null, {}, { host: true });
    if (r && r.ok) { autoResolveBotChoices(room); broadcast(room); saveRoomNow(room); }
    return;
  }
  // 全员已确认 → nextSub；否则交给电脑席位继续（它会在门控放行后确认）
  const alive = (g.players || []).filter(p => p.alive);
  if (alive.length && alive.every(p => p.duelConfirm)) {
    const r = Actions.run(E, g, 'nextSub', null, {}, { host: true });
    if (r && r.ok) { autoResolveBotChoices(room); broadcast(room); saveRoomNow(room); return; }
  }
  scheduleAgents(room);
}
function scheduleAgents(room) {
  if (!room || room._agentScheduled) return;
  if (!room.game || !room.seats.some(s => s.controller === 'server' && s.agent && !s.agent.paused && !s.leftAt)) return;
  room._agentScheduled = true;
  setImmediate(() => {
    room._agentScheduled = false;
    runAgents(room);
  });
}

// 电脑玩家的装备选择：把待装装备装到格子够用、属性最高的随从
function botEquipAction(pg, pid) {
  const p = pg.players && pg.players[pid];
  if (!p) return null;
  const eqs = p.equips || [];
  const mins = (p.minions || []).filter(m => m && (m.hp === undefined || m.hp > 0));
  if (!eqs.length || !mins.length) return null;
  for (const e of eqs) {
    const extra = (e.fx || []).filter(f => f.op === 'slot').reduce((n, f) => n + (f.n || 0), 0);
    const targets = mins.filter(m => ((m.equips || []).length) < E.equipSlotsOf(m) + extra);
    if (!targets.length) continue;
    targets.sort((a, b) => ((b.atk || 0) + (b.maxHp || 0)) - ((a.atk || 0) + (a.maxHp || 0)));
    return { equipUid: e.uid, minionUid: targets[0].uid };
  }
  return null;
}

// 电脑玩家的法术选择：给还没派法术的参战战场各派一张可用法术
function botCastAction(pg, pid) {
  const d = pg.duel, p = pg.players && pg.players[pid];
  if (!d || !p || !p.alive) return null;
  const used = new Set();
  Object.values(d.picks || {}).forEach(o => { if (o && o[pid] && o[pid].spell) used.add(o[pid].spell); });
  const avail = (p.spells || []).filter(sp => sp && !sp.active && sp.cdRound !== d.round && !used.has(sp.uid));
  if (!avail.length) return null;
  const f = (d.fields || []).find(f => f.players.includes(pid) && !(((d.picks || {})[f.id] || {})[pid] || {}).spell);
  if (!f) return null;
  const sp = avail[0];
  const mode = sp.modes && sp.modes.length > 1 ? Math.floor(Math.random() * sp.modes.length) : undefined;
  return { fieldId: f.id, spellUid: sp.uid, mode };
}

function runAgents(room) {
  if (!rooms.has(room.id) || !room.game) return;
  for (const seat of room.seats) {
    if (seat.controller !== 'server' || !seat.agent || seat.agent.paused || seat.leftAt) continue;
    if (!room.game.players[seat.pid] || !room.game.players[seat.pid].alive) continue;
    if (seat.agent._stuckRev === room.rev) continue;
    const pid = seat.pid;
    const actor = { rid: room.id, role: 'player', pid, source: 'agent' };
    // 只使用脱敏视图决策，绝不读 host 全量 room.game
    const view = viewFor(room, actor);
    const pg = view.game;
    if (!pg || !pg.players || !pg.players[pid]) continue;
    let type = null, args = {};
    if (pg.phase === 'adventure') {
      const a = pg.adventure;
      if (!a.revealed && a.choices[pid] === undefined) {
        let opts = null;
        try { opts = E.currentEvent(pg, pid); } catch (e) { opts = null; }
        if (!opts) { try { opts = E.currentEvent(room.game, pid); } catch (e) { } }
        if (opts && opts.options && opts.options.length) {
          const open = opts.options.map((o, i) => ({ o, i })).filter(x => !x.o.locked);
          if (open.length) { type = 'choose'; args = { optIdx: open[Math.floor(Math.random() * open.length)].i }; }
        }
      }
    } else if (pg.phase === 'prep') {
      const p = pg.players[pid];
      if (p.discardNeed > 0 && p.minions.length) {
        type = 'discard'; args = { uid: p.minions[0].uid };
      } else if (p.pendingCard && p.minions.length) {
        let target = p.minions[0];
        if (E.removalFreesSlot) {
          const okT = p.minions.find(x => E.removalFreesSlot(p.minions, x) &&
            !(pg.duel && pg.duel.picks && Object.values(pg.duel.picks).some(o => o && o[pid] && o[pid].minion === x.uid)));
          if (okT) target = okT;
        }
        type = 'replace'; args = { uid: target.uid };
      } else if (!p.ready) {
        const cost = E.drawCost(pg, p);
        const slots = E.minionSlotCount(p.minions);
        if (slots < E.MINION_CAP) {
          // 新规则：进入决斗前每人必须自己带满 10 格随从，电脑优先用金币抽随从补齐
          if (p.gold >= cost || (p.freeDraws || 0) > 0 || (E.canFreeRecruit && E.canFreeRecruit(pg, p))) {
            type = 'draw'; args = { pool: 'minion' };
          } else {
            const sellable = (p.spells && p.spells[0]) || (p.equips && p.equips[0]);
            if (sellable) { type = 'sell'; args = { uid: sellable.uid }; }
            else { type = 'setReady'; args = { ready: true }; }
          }
        } else {
          const eqAct = botEquipAction(pg, pid);
          if (eqAct) {
            type = 'equip'; args = eqAct;
          } else if (p.gold >= cost) {
            const pools = ['equip', 'spell', 'neutral'];
            const pool = pools[(seat.agent._drawN = (seat.agent._drawN || 0) + 1) % pools.length];
            type = 'draw'; args = { pool };
          } else {
            // 能升级就升一次，再标记完毕
            const up = p.minions.find(m => !(m.level > 0) && E.upgradeCost(m) !== null && p.gold >= E.upgradeCost(m));
            if (up) { type = 'upgrade'; args = { uid: up.uid }; }
            else { type = 'setReady'; args = { ready: true }; }
          }
        }
      }
    } else if (pg.phase === 'duel') {
      const d = pg.duel;
      const pp = pg.players[pid];
      if (d && d.revealed && d.pendingChoice && d.pendingChoice.pid === pid && Array.isArray(d.pendingChoice.choices)) {
        // 结算触发抉择：电脑当场随机选满足条件的项
        const pc = d.pendingChoice;
        const en = (pc.choices || []).filter(c => c.enabled !== false).map(c => c.index);
        const allIdx = (pc.choices || []).map(c => c.index);
        const pool = en.concat(allIdx.filter(i => !en.includes(i)));
        const sel = [];
        if (pool.length) for (let i = 0; i < (pc.count || 1); i++) sel.push(pc.repeat ? pool[i % pool.length] : pool[i]);
        type = 'battleChoice'; args = { choices: sel };
      } else if (d && d.revealed && !d.resolving && !d.pendingChoice && pp && pp.alive && !pp.duelConfirm) {
        // #6 结算完成后电脑直接确认结果；但只要有在线观看端还没看完回放动画，就先等门控放行（收到所有 replayDone 回执）
        if (replayGatePending(room)) { scheduleGateCheck(room); continue; }
        type = 'confirmSettle'; args = { ready: true };
      } else if (d && !d.revealed && pp && pp.pendingCard) {
        // 效果赠卡在随从格已满时挂起：电脑直接卖掉新卡，避免卡住自动流程
        type = 'sellPending'; args = {};
      } else if (d && !d.revealed && pp && pp.alive) {
        const eqAct = botEquipAction(pg, pid);
        if (eqAct) {
          type = 'equip'; args = eqAct;
        } else {
          const used = new Set();
          Object.values(d.picks || {}).forEach(o => { if (o && o[pid] && o[pid].minion) used.add(o[pid].minion); });
          for (const f of d.fields || []) {
            if (!f.players.includes(pid)) continue;
            const pk = (d.picks[f.id] || {})[pid];
            if (pk && pk.minion) continue;
            const m = (pg.players[pid].minions || []).find(x => !used.has(x.uid) && E.minionUsable(pg, pid, x));
            if (m) { type = 'assign'; args = { fieldId: f.id, minionUid: m.uid }; break; }
          }
          if (!type) {
            const castAct = botCastAction(pg, pid);
            if (castAct) { type = 'cast'; args = castAct; }
            else if (!pg.players[pid].duelReady) { type = 'setReady'; args = { ready: true }; }
          }
        }
      }
    }
    if (!type) continue;
    const res = dispatch(room, actor, type, args);
    if (!res || !res.ok) {
      if (process.env.WOW_DEBUG_AGENT) console.log('[agent-fail]', pid, type, JSON.stringify(args), res && res.msg);
      if (seat.agent) seat.agent._stuckRev = room.rev;
    }
    return; // 一次只推进一步；后续由成功动作触发的广播继续驱动
  }
}

// ───────── HTTP 工具 ─────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', d => {
      buf += d;
      if (buf.length > 1e6) { reject(new Error('请求体过大')); req.destroy(); }
    });
    req.on('end', () => {
      if (!buf) return resolve({});
      try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(WEB, rel));
  if (file !== WEB && !file.startsWith(WEB + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

// 简易频率限制（创房 / 加入）
const rateHits = new Map();
function rateLimited(key, windowMs, max) {
  const now = Date.now();
  const arr = (rateHits.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { rateHits.set(key, arr); return true; }
  arr.push(now); rateHits.set(key, arr);
  if (rateHits.size > 5000) rateHits.clear();
  return false;
}
function clientIP(req) {
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// ───────── HTTP 接口 ─────────
async function handleAPI(req, res, url) {
  const p = url.pathname;
  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { ok: false, msg: e.message }); }
  }

  if (p === '/api/meta' && req.method === 'GET') {
    return sendJSON(res, 200, { ok: true, version: 2, rooms: rooms.size, maxRooms: MAX_ROOMS });
  }

  // 创建房间
  if (p === '/api/rooms' && req.method === 'POST') {
    if (rateLimited('create:' + clientIP(req), 60 * 1000, 10)) return sendJSON(res, 429, { ok: false, msg: '创建太频繁，稍后再试' });
    if (rooms.size >= MAX_ROOMS) return sendJSON(res, 503, { ok: false, msg: '服务器房间已满，请稍后再试' });
    const id = genRoomId();
    if (!id) return sendJSON(res, 503, { ok: false, msg: '房间码分配失败，请重试' });
    const room = blankRoom(id, body.cfg || {}, { hostSeeAll: !!body.hostSeeAll });
    const hostName = cleanName(body.hostName, '主持人');
    const hostToken = genToken();
    const pass = body.hostPass ? String(body.hostPass) : (PASS_ARG || (PUBLIC ? crypto.randomBytes(4).toString('hex') : ''));
    room.host = Object.assign({ name: hostName, tokenHash: hashToken(hostToken), seatPid: null }, makePass(pass));
    let playerToken = null, pid = null;
    if (body.joinAsPlayer !== false) {
      const seat = blankSeat(0, cleanName(body.seatName, hostName), { controller: 'remote' });
      pid = 0; playerToken = seat._plainToken; delete seat._plainToken;
      room.seats.push(seat);
      room.host.seatPid = 0;
    }
    rooms.set(id, room);
    saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, roomId: id, code: room.code, hostToken, playerToken, pid, needHostPass: !!room.host.passHash });
  }

  // 房间级路由：/api/rooms/:rid/...
  const m = p.match(/^\/api\/rooms\/([0-9a-zA-Z]+)(?:\/([a-zA-Z]+))?$/);
  if (!m) return sendJSON(res, 404, { ok: false, msg: '接口不存在' });
  const rid = normRid(m[1]);
  const sub = m[2] || '';
  const room = rooms.get(rid);
  if (!room) return sendJSON(res, 404, { ok: false, msg: '房间不存在或已关闭', code: 'ROOM_CLOSED' });

  // 加入（凭房间码）
  if (sub === 'join' && req.method === 'POST') {
    if (rateLimited('join:' + clientIP(req), 60 * 1000, 30)) return sendJSON(res, 429, { ok: false, msg: '加入尝试太频繁，稍后再试' });
    const code = normRid(body.code || '');
    if (!code || code !== room.code) return sendJSON(res, 403, { ok: false, msg: '房间码不对（请确认主持台显示的 6 位房间码）', code: 'INVALID' });
    const name = cleanName(body.name, '');
    if (!name) return sendJSON(res, 400, { ok: false, msg: '请输入名字', code: 'INVALID' });
    const token = genToken();
    // 同名重连：原席位离线（或已标记离开）时换发新令牌复用原席位
    const same = room.seats.find(s => s.name === name);
    if (same) {
      if (same.controller === 'host' || same.controller === 'server' || onlineFor(room, same.pid)) {
        return sendJSON(res, 409, { ok: false, msg: '这个名字已被占用，换一个名字', code: 'INVALID' });
      }
      same.tokenHash = hashToken(token);
      same.controller = 'remote'; same.isServer = false; same.agent = null;
      same.leftAt = null; same.joinedAt = Date.now();
      broadcast(room); saveRoomNow(room);
      return sendJSON(res, 200, { ok: true, roomId: room.id, code: room.code, token, pid: same.pid, rejoined: true });
    }
    if (room.game) return sendJSON(res, 409, { ok: false, msg: '对局已开始，无法中途加入', code: 'IN_GAME' });
    if (room.seats.length >= MAX_SEATS) return sendJSON(res, 409, { ok: false, msg: '房间已满（最多 4 人）', code: 'ROOM_FULL' });
    const seat = blankSeat(room.seats.length, name, { controller: 'remote' });
    seat.tokenHash = hashToken(token); delete seat._plainToken;
    room.seats.push(seat);
    broadcast(room); saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, roomId: room.id, code: room.code, token, pid: seat.pid });
  }

  // 观战：不占座位、只读、看不到任何人的手牌（对局中 / 大厅中都可进入）
  if (sub === 'watch' && req.method === 'POST') {
    if (rateLimited('watch:' + clientIP(req), 60 * 1000, 30)) return sendJSON(res, 429, { ok: false, msg: '尝试太频繁，稍后再试' });
    if (body.code !== undefined && normRid(body.code) !== room.code) return sendJSON(res, 403, { ok: false, msg: '房间码不对', code: 'INVALID' });
    if ((room.spectators || []).length >= MAX_SPECTATORS) return sendJSON(res, 409, { ok: false, msg: '观战人数已满', code: 'ROOM_FULL' });
    const name = cleanName(body.name, '观战者');
    const token = genToken();
    if (!Array.isArray(room.spectators)) room.spectators = [];
    const spec = { id: 's' + (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), name, tokenHash: hashToken(token), joinedAt: Date.now() };
    room.spectators.push(spec);
    broadcast(room); saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, roomId: room.id, code: room.code, token, spectator: true, name, code: room.code });
  }

  // 取主持令牌（问密码；未设密码时凭房间码直接取）
  if (sub === 'host' && req.method === 'POST') {
    const pass = body.pass != null ? String(body.pass) : '';
    if (room.host.passHash && !checkPass(room.host, pass)) {
      return sendJSON(res, 200, { ok: false, needPass: true, msg: '主持密码不对' });
    }
    if (rateLimited('host:' + clientIP(req), 60 * 1000, 20)) return sendJSON(res, 429, { ok: false, msg: '尝试太频繁，稍后再试' });
    const token = genToken();
    room.host.tokenHash = hashToken(token);
    saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, token, roomId: room.id, code: room.code, needPass: !!room.host.passHash });
  }

  // 其余接口要令牌
  const token = url.searchParams.get('token') || (req.method === 'POST' ? body.token : '');
  const who = authToken(room, token);
  if (!who) return sendJSON(res, 401, { ok: false, msg: '令牌无效或房间已关闭，请重新加入', code: 'BAD_TOKEN' });

  if (sub === 'state' && req.method === 'GET') return sendJSON(res, 200, viewFor(room, who));

  if (sub === 'stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const connId = crypto.randomBytes(6).toString('hex');
    const conn = { id: connId, kind: 'sse', role: who.role, pid: who.pid, sid: who.spectatorId || null, name: who.name || '', res };
    conn.close = () => { try { res.end(); } catch (e) { } };
    room._clients.set(connId, conn);
    sendSSE(res, 'state', viewFor(room, conn));
    broadcast(room); // 让其他人看到在线变化
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { } }, 20000);
    req.on('close', () => {
      clearInterval(hb);
      room._clients.delete(connId);
      if (rooms.has(room.id)) broadcast(room);
      // 观看端中途离开：剩余在线客户端都看完时不必再等它
      if (rooms.has(room.id) && room._replayGate) gateCheck(room);
    });
    return;
  }

  // 回放播完回执：主持台 / 玩家 / 观战端把本小回合结算动画完整播完后回报；
  // 服务端集齐当前所有在线客户端（SSE）的回执（或到兜底时限）才允许推进下一小回合 / 让电脑确认
  if (sub === 'replayDone' && req.method === 'POST') {
    const g = room.game, d = g && g.duel;
    const tag = replayTagOf(who);
    if (tag && d && d.revealed && !d.resolving && !d.pendingChoice) {
      openReplayGate(room, g);
      const gate = room._replayGate;
      const sameTurn = body.round == null || (body.round === d.round && body.sub === d.sub);
      if (gate && sameTurn && gate.key === replayKeyOf(g) && !gate.acked.has(tag)) gate.acked.add(tag);
      gateCheck(room);
      saveRoomNow(room);
    }
    return sendJSON(res, 200, { ok: true });
  }

  if (sub === 'act' && req.method === 'POST') {
    const r = dispatch(room, who, body.type, body.args || {});
    return sendJSON(res, 200, r);
  }

  if (sub === 'leave' && req.method === 'POST') {
    if (who.role === 'host') return sendJSON(res, 400, { ok: false, msg: '主持人请在大厅点「关闭房间」', code: 'INVALID' });
    if (who.role === 'spectator') {
      room.spectators = (room.spectators || []).filter(s => s.id !== who.spectatorId);
      for (const c of Array.from(room._clients.values())) {
        if (c.role === 'spectator' && c.sid === who.spectatorId) { try { c.close && c.close(); } catch (e) { } room._clients.delete(c.id); }
      }
      broadcast(room); saveRoomNow(room);
      return sendJSON(res, 200, { ok: true });
    }
    const seat = room.seats[who.pid];
    if (!seat) return sendJSON(res, 200, { ok: true });
    if (!room.game) {
      closeConnForPid(room, who.pid, null);
      removeSeatLobby(room, who.pid);
      broadcast(room); saveRoomNow(room);
      return sendJSON(res, 200, { ok: true });
    }
    seat.leftAt = Date.now();
    closeConnForPid(room, who.pid, null);
    broadcast(room); saveRoomNow(room);
    return sendJSON(res, 200, { ok: true });
  }

  if (sub === 'groups' && req.method === 'POST') {
    if (who.role !== 'host') return sendJSON(res, 403, { ok: false, msg: '只有主持台能导入事件组' });
    if (!Array.isArray(body.groups)) return sendJSON(res, 400, { ok: false, msg: 'groups 必须是数组' });
    if (body.groups.length > 30) return sendJSON(res, 400, { ok: false, msg: '自定义事件组最多 30 个' });
    const clean = [], errs = [];
    for (const raw of body.groups) {
      const r = EventDSL.sanitizeGroup(raw);
      if (!r.ok) errs.push(...r.errors.slice(0, 3)); else clean.push(r.group);
    }
    const ids = new Set();
    for (const g of clean) { if (ids.has(g.id)) errs.push(`事件组 id 重复：${g.id}`); ids.add(g.id); }
    if (errs.length) return sendJSON(res, 400, { ok: false, msg: '事件组数据无效：' + errs[0] });
    room.custom.groups = clean;
    broadcast(room); saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, count: clean.length });
  }

  if (sub === 'cards' && req.method === 'POST') {
    if (who.role !== 'host') return sendJSON(res, 403, { ok: false, msg: '只有主持台能导入卡牌' });
    if (!Array.isArray(body.cards)) return sendJSON(res, 400, { ok: false, msg: 'cards 必须是数组' });
    if (body.cards.length > 100) return sendJSON(res, 400, { ok: false, msg: '自定义卡牌最多 100 张' });
    const clean = [], errs = [];
    for (const raw of body.cards) {
      const r = CardDSL.sanitizeCard(raw);
      if (!r.ok) errs.push(...r.errors.slice(0, 3)); else clean.push(r.card);
    }
    const perrs = CardDSL.validatePool(BASE_CARDS.concat(clean), clean);
    if (perrs.length) errs.push(...perrs.slice(0, 5));
    if (errs.length) return sendJSON(res, 400, { ok: false, msg: '卡牌数据无效：' + errs[0] });
    room.custom.cards = clean;
    broadcast(room); saveRoomNow(room);
    return sendJSON(res, 200, { ok: true, count: clean.length });
  }

  return sendJSON(res, 404, { ok: false, msg: '接口不存在' });
}

// ───────── 启动 ─────────
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    handleAPI(req, res, url).catch(e => {
      console.error('[接口出错]', url.pathname, e);
      if (!res.headersSent) sendJSON(res, 500, { ok: false, msg: e.message || '服务器错误' });
    });
    return;
  }
  serveStatic(req, res, url.pathname);
});

// 虚拟网卡（WSL / Docker / VMware / Hyper-V）给玩家没用
const VIRTUAL_IF = /vethernet|virtualbox|vmware|wsl|docker|loopback|hyper-v|bluetooth|蓝牙|tailscale|zerotier/i;
function lanIPs() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const k of Object.keys(ifs)) {
    if (VIRTUAL_IF.test(k)) continue;
    for (const i of ifs[k] || []) {
      if (i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)) out.push(i.address);
    }
  }
  return out;
}

// ───────── 内网穿透（沿用单服务器入口） ─────────
let tunnelProc = null;
function startTunnel() {
  const local = [path.join(__dirname, 'cloudflared.exe'), path.join(__dirname, 'cloudflared')].find(f => fs.existsSync(f));
  const bin = local || 'cloudflared';
  let child;
  try {
    child = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    console.log('  ⚠ 拉不起 cloudflared：' + e.message);
    return null;
  }
  tunnelProc = child;
  const onData = buf => {
    const s = buf.toString();
    const mm = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (mm) {
      console.log('');
      console.log('  ★ 公网地址（发给不在同一 Wi-Fi 的玩家）：');
      console.log(`    ${mm[0]}/index.html#gate`);
      console.log('');
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => { console.log('  ⚠ cloudflared 启动失败：' + e.message); });
  child.on('exit', code => { console.log(`  ⚠ cloudflared 已退出（${code}），公网地址失效。`); });
  return child;
}

function cleanupRooms() {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    const online = room._clients.size > 0;
    const last = room.lastActive || room.updatedAt || room.createdAt || 0;
    const ttl = room.game ? ROOM_TTL_MS : LOBBY_TTL_MS;
    if (!online && now - last > ttl) {
      console.log(`[清理] 房间 ${room.id} 空闲过期`);
      deleteRoom(room.id, null);
    }
  }
  for (const [key, arr] of rateHits) { if (!arr.some(t => now - t < 60000)) rateHits.delete(key); }
}

process.on('exit', () => { if (tunnelProc) { try { tunnelProc.kill(); } catch (e) { } } });
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

loadRooms();
if (!FRESH) migrateLegacy();

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  console.log('');
  console.log('  种族纷争 · 房间制服务器已启动');
  console.log('  ────────────────────────────────');
  console.log(`  本机入口：http://localhost:${PORT}/`);
  ips.forEach(ip => console.log(`  局域网：  http://${ip}:${PORT}/`));
  if (PUBLIC_URL) console.log(`  公网入口：${PUBLIC_URL}/`);
  if (!ips.length) console.log('  ⚠ 没检测到局域网网卡地址，玩家可能连不上');
  console.log('');
  console.log(`  已载入房间：${rooms.size} 个` + (rooms.size ? `（${Array.from(rooms.keys()).join('、')}）` : ''));
  console.log('  打开入口页 → 创建房间 / 输入房间码加入 / 本机离线单机。');
  console.log(`  房间存档目录：${ROOM_DIR}；空闲大厅 ${Math.round(LOBBY_TTL_MS / 3600000)}h、房间 ${Math.round(ROOM_TTL_MS / 3600000)}h 自动清理。`);
  console.log('  Ctrl+C 停止。');
  console.log('');
  if (TUNNEL) { console.log('  正在拉起内网穿透（cloudflared）…'); startTunnel(); }
});
setInterval(cleanupRooms, 10 * 60 * 1000).unref();
