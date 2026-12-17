/* 种族纷争 · 局域网联机服务器
 * 零依赖：只用 Node 内置模块。HTTP 提供静态文件与动作接口，SSE 推送状态。
 *
 *   node server/server.js [端口]        默认 8377
 *   node server/server.js --fresh       丢掉旧房间，开个新的
 *   node server/server.js --pass=1234   主持密码（不设则同网段谁打开谁就是主持台）
 *   node server/server.js --tunnel      内网穿透：自动拉起 cloudflared 并打印公网地址
 *   node server/server.js --public      只加安全限制（强制主持密码），不自己起隧道
 *
 * 角色：
 *   主持台  拿全量状态，可执行主持动作，可代任意玩家操作
 *   玩家    拿脱敏状态（别人的手牌/暗置选择/派遣都看不到），只能操作自己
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
const SAVE_FILE = process.env.ROOM_FILE || path.join(__dirname, 'room.json');
const CUSTOM_FILE = process.env.CUSTOM_GROUPS_FILE || path.join(__dirname, 'custom-groups.json');
const CUSTOM_CARDS_FILE = process.env.CUSTOM_CARDS_FILE || path.join(__dirname, 'custom-cards.json');
const argv = process.argv.slice(2);
const FRESH = argv.includes('--fresh');
const TUNNEL = argv.includes('--tunnel');
const PUBLIC = TUNNEL || argv.includes('--public');
const PASS_ARG = (argv.find(a => a.startsWith('--pass=')) || '').slice(7) || process.env.HOST_PASS || '';
const PORT = parseInt(argv.find(a => /^\d+$/.test(a)) || process.env.PORT || '8377', 10);

// ───────── 载入数据与引擎 ─────────
const EventDSL = require(path.join(WEB, 'js', 'eventdsl.js'));
const CardDSL = require(path.join(WEB, 'js', 'carddsl.js'));
const BASE_GROUPS = JSON.parse(fs.readFileSync(path.join(DATA, 'groups.json'), 'utf8'));
const BASE_CARDS = JSON.parse(fs.readFileSync(path.join(DATA, 'cards.json'), 'utf8'));
// 主持台导入的自定义事件组（简易 DSL 编译结果）：随服务器存档，初始化时并入 EVENT_GROUPS
let customGroups = [];
try {
  if (fs.existsSync(CUSTOM_FILE)) {
    const arr = JSON.parse(fs.readFileSync(CUSTOM_FILE, 'utf8'));
    customGroups = (Array.isArray(arr) ? arr : []).map(g => EventDSL.sanitizeGroup(g)).filter(r => r.ok).map(r => r.group);
  }
} catch (e) { console.error('[自定义事件组读取失败，已忽略]', e.message); customGroups = []; }
// 主持台导入的自定义卡牌（卡牌导入器编译结果）：随服务器存档，初始化时并入 CARDS
let customCards = [];
try {
  if (fs.existsSync(CUSTOM_CARDS_FILE)) {
    const arr = JSON.parse(fs.readFileSync(CUSTOM_CARDS_FILE, 'utf8'));
    customCards = (Array.isArray(arr) ? arr : []).map(c => CardDSL.sanitizeCard(c)).filter(r => r.ok).map(r => r.card);
    const perrs = CardDSL.validatePool(BASE_CARDS.concat(customCards), customCards);
    if (perrs.length) { console.error('[自定义卡牌校验失败，已忽略]', perrs[0]); customCards = []; }
  }
} catch (e) { console.error('[自定义卡牌读取失败，已忽略]', e.message); customCards = []; }

global.window = {
  CARDS: BASE_CARDS.concat(customCards),
  RACES: JSON.parse(fs.readFileSync(path.join(DATA, 'races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(DATA, 'events.json'), 'utf8')),
  EVENT_GROUPS: BASE_GROUPS.concat(customGroups),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js', 'engine.js'));
require(path.join(WEB, 'js', 'actions.js'));
const E = global.window.Engine;
const Actions = global.window.Actions;

const RACES = global.window.RACES.filter(r => r.id !== 'neutral' && r.playable !== false).map(r => ({ id: r.id, name: r.name, color: r.color, desc: r.desc }));

// ───────── 房间 ─────────
// room.seats[i] 对应玩家 i：{ pid, name, token, race, claimed }
// room.game 为 null 时处于大厅阶段
function blankRoom() {
  return {
    code: crypto.randomBytes(3).toString('hex').toUpperCase(),
    hostToken: crypto.randomBytes(16).toString('hex'),
    hostPass: '',
    publicUrl: '',
    seats: [],
    cfg: {
      startGold: 20, startHp: 20, drawCost: 2, eventCount: 10,
      subRounds: 3, minMinions: 10, cooldownMode: 'round',
      allowEmpty: false, twoPlayerThreeLanes: true, suddenFrom: 6,
    },
    game: null,
    rev: 0,
  };
}

let room = blankRoom();
const clients = new Set(); // { res, role:'host'|'player', pid }

function saveRoom() {
  try {
    fs.writeFileSync(SAVE_FILE, JSON.stringify(room), 'utf8');
  } catch (e) {
    console.error('[存档失败]', e.message);
  }
}

function loadRoom() {
  if (!fs.existsSync(SAVE_FILE)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.seats)) return false;
    room = Object.assign(blankRoom(), raw);
    if (room.game) E.syncUidSeq(room.game);
    return true;
  } catch (e) {
    console.error('[读档失败，已开新房间]', e.message);
    return false;
  }
}

// ───────── 视图 ─────────
function viewFor(client) {
  const base = {
    rev: room.rev,
    code: room.code,
    seats: room.seats.map(s => ({
      pid: s.pid, name: s.name, race: s.race, claimed: !!s.claimed,
      online: [...clients].some(c => c.role === 'player' && c.pid === s.pid),
      ready: room.game ? !!(room.game.players[s.pid] && room.game.players[s.pid].ready) : false,
      alive: room.game ? !!(room.game.players[s.pid] && room.game.players[s.pid].alive) : true,
    })),
    cfg: room.cfg,
    races: RACES,
    customGroups,   // 主持台导入的自定义事件组，所有客户端（主持台 / 玩家端）都需要它来显示事件与跑团
    customCards,    // 主持台导入的自定义卡牌，所有客户端都需要它来渲染卡面 / 抽卡 / 图鉴
    you: client.role === 'host' ? { role: 'host' } : { role: 'player', pid: client.pid, name: (room.seats[client.pid] || {}).name || '' },
    inLobby: !room.game,
  };
  // 只有主持台需要知道别人的入口地址（局域网 / 公网）
  if (client.role === 'host') {
    // 已配置固定公网地址时不再下发容器内网 IP（玩家用不了，只会造成困惑）
    base.lanUrls = process.env.PUBLIC_URL ? [] : lanIPs().map(ip => `http://${ip}:${PORT}`);
    base.publicUrl = room.publicUrl || '';
  }
  if (!room.game) return base;
  base.game = client.role === 'host' ? room.game : Actions.mask(room.game, client.pid);
  return base;
}

function broadcast() {
  room.rev++;
  for (const c of clients) {
    try {
      sendSSE(c.res, 'state', viewFor(c));
    } catch (e) {
      clients.delete(c);
    }
  }
}

function sendSSE(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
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

function auth(token) {
  if (!token) return null;
  if (token === room.hostToken) return { role: 'host', pid: null };
  const s = room.seats.find(x => x.token === token);
  return s ? { role: 'player', pid: s.pid } : null;
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(WEB, rel));
  if (!file.startsWith(WEB)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(buf);
  });
}

// ───────── 接口 ─────────
async function handleAPI(req, res, url) {
  const p = url.pathname;
  // POST 的请求体只读一次
  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req); } catch (e) { return sendJSON(res, 400, { ok: false, msg: e.message }); }
  }

  // 房间信息（无需令牌）：给玩家端展示房间码与座位
  if (p === '/api/info' && req.method === 'GET') {
    return sendJSON(res, 200, {
      code: room.code,
      inLobby: !room.game,
      seats: room.seats.map(s => ({ pid: s.pid, name: s.name, race: s.race, claimed: !!s.claimed })),
      races: RACES,
      cfg: room.cfg,
      needHostPass: !!room.hostPass,
    });
  }

  // 加入房间
  if (p === '/api/join' && req.method === 'POST') {
    const name = String(body.name || '').trim().slice(0, 16);
    if (!name) return sendJSON(res, 400, { ok: false, msg: '请输入名字' });
    // 房间码必须填：放到公网时，这是挡陌生人的唯一一道门
    if (String(body.code || '').trim().toUpperCase() !== room.code) {
      return sendJSON(res, 403, { ok: false, msg: '房间码不对（看主持台屏幕上那串）' });
    }
    // 断线重连：同名玩家直接复用原座位
    const same = room.seats.find(s => s.name === name);
    if (same) {
      return sendJSON(res, 200, { ok: true, token: same.token, pid: same.pid, code: room.code, rejoined: true });
    }
    if (room.game) return sendJSON(res, 409, { ok: false, msg: '对局已开始，无法中途加入' });
    if (room.seats.length >= 4) return sendJSON(res, 409, { ok: false, msg: '房间已满（最多 4 人）' });
    const seat = { pid: room.seats.length, name, token: crypto.randomBytes(16).toString('hex'), race: null, claimed: true };
    room.seats.push(seat);
    saveRoom(); broadcast();
    return sendJSON(res, 200, { ok: true, token: seat.token, pid: seat.pid, code: room.code });
  }

  // 主持台取令牌。设了密码就得对得上；刷新页面靠 localStorage 里的令牌复用。
  if (p === '/api/host' && req.method === 'POST') {
    if (room.hostPass) {
      const got = Buffer.from(String(body.pass || ''), 'utf8');
      const want = Buffer.from(room.hostPass, 'utf8');
      if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
        return sendJSON(res, 200, { ok: false, needPass: true, msg: '主持密码不对' });
      }
    }
    return sendJSON(res, 200, { ok: true, token: room.hostToken, code: room.code });
  }

  // 其余接口需要令牌
  const who = auth(url.searchParams.get('token') || body.token);
  if (!who) return sendJSON(res, 401, { ok: false, msg: '令牌无效，请重新加入' });

  if (p === '/api/stream' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const client = { res, role: who.role, pid: who.pid };
    clients.add(client);
    sendSSE(res, 'state', viewFor(client));
    broadcast(); // 让其他人看到「在线」状态变化
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { } }, 20000);
    req.on('close', () => {
      clearInterval(hb);
      clients.delete(client);
      broadcast();
    });
    return;
  }

  if (p === '/api/state' && req.method === 'GET') {
    return sendJSON(res, 200, viewFor(who));
  }

  // 主持台保存自定义事件组（事件导入器）：消毒校验后写入文件，并广播给所有客户端
  if (p === '/api/groups' && req.method === 'POST') {
    if (who.role !== 'host') return sendJSON(res, 403, { ok: false, msg: '只有主持台能导入事件组' });
    if (!Array.isArray(body.groups)) return sendJSON(res, 400, { ok: false, msg: 'groups 必须是数组' });
    if (body.groups.length > 30) return sendJSON(res, 400, { ok: false, msg: '自定义事件组最多 30 个' });
    const clean = [], errs = [];
    for (const raw of body.groups) {
      const r = EventDSL.sanitizeGroup(raw);
      if (!r.ok) errs.push(...r.errors.slice(0, 3));
      else clean.push(r.group);
    }
    const ids = new Set();
    for (const g of clean) {
      if (ids.has(g.id)) errs.push(`事件组 id 重复：${g.id}`);
      ids.add(g.id);
    }
    if (errs.length) return sendJSON(res, 400, { ok: false, msg: '事件组数据无效：' + errs[0] });
    try { fs.writeFileSync(CUSTOM_FILE, JSON.stringify(clean, null, 1), 'utf8'); }
    catch (e) { return sendJSON(res, 500, { ok: false, msg: '保存失败：' + e.message }); }
    customGroups = clean;
    global.window.EVENT_GROUPS.length = 0;
    global.window.EVENT_GROUPS.push(...BASE_GROUPS, ...clean);
    broadcast();
    return sendJSON(res, 200, { ok: true, count: clean.length });
  }

  // 主持台保存自定义卡牌（卡牌导入器）：消毒校验后写入文件，并广播给所有客户端
  if (p === '/api/cards' && req.method === 'POST') {
    if (who.role !== 'host') return sendJSON(res, 403, { ok: false, msg: '只有主持台能导入卡牌' });
    if (!Array.isArray(body.cards)) return sendJSON(res, 400, { ok: false, msg: 'cards 必须是数组' });
    if (body.cards.length > 100) return sendJSON(res, 400, { ok: false, msg: '自定义卡牌最多 100 张' });
    const clean = [], errs = [];
    for (const raw of body.cards) {
      const r = CardDSL.sanitizeCard(raw);
      if (!r.ok) errs.push(...r.errors.slice(0, 3));
      else clean.push(r.card);
    }
    const pool = BASE_CARDS.concat(clean);
    const perrs = CardDSL.validatePool(pool, clean);
    if (perrs.length) errs.push(...perrs.slice(0, 5));
    if (errs.length) return sendJSON(res, 400, { ok: false, msg: '卡牌数据无效：' + errs[0] });
    try { fs.writeFileSync(CUSTOM_CARDS_FILE, JSON.stringify(clean, null, 1), 'utf8'); }
    catch (e) { return sendJSON(res, 500, { ok: false, msg: '保存失败：' + e.message }); }
    customCards = clean;
    global.window.CARDS.length = 0;
    global.window.CARDS.push(...BASE_CARDS, ...clean);
    broadcast();
    return sendJSON(res, 200, { ok: true, count: clean.length });
  }

  if (p === '/api/act' && req.method === 'POST') {
    const r = applyAction(who, body.type, body.args || {});
    if (!r.ok) return sendJSON(res, 200, r);
    saveRoom(); broadcast();
    return sendJSON(res, 200, r);
  }

  return sendJSON(res, 404, { ok: false, msg: '接口不存在' });
}

// ───────── 动作分发 ─────────
function applyAction(who, type, args) {
  const isHost = who.role === 'host';

  // 大厅动作
  if (type === 'setSeat') {
    if (room.game) return { ok: false, msg: '对局已开始，不能改座位' };
    const pid = isHost ? (args.pid | 0) : who.pid;
    const s = room.seats[pid];
    if (!s) return { ok: false, msg: '座位不存在' };
    if (args.race !== undefined) {
      if (args.race !== null && !RACES.some(r => r.id === args.race)) return { ok: false, msg: '种族不存在' };
      s.race = args.race;
    }
    if (args.name !== undefined && isHost) s.name = String(args.name).trim().slice(0, 16) || s.name;
    return { ok: true };
  }

  if (type === 'removeSeat') {
    if (!isHost) return { ok: false, msg: '只有主持台能移除座位' };
    if (room.game) return { ok: false, msg: '对局已开始' };
    const pid = args.pid | 0;
    if (!room.seats[pid]) return { ok: false, msg: '座位不存在' };
    room.seats.splice(pid, 1);
    room.seats.forEach((s, i) => { s.pid = i; });
    return { ok: true };
  }

  if (type === 'addSeat') {
    if (!isHost) return { ok: false, msg: '只有主持台能加座位' };
    if (room.game) return { ok: false, msg: '对局已开始' };
    if (room.seats.length >= 4) return { ok: false, msg: '最多 4 个座位' };
    const name = String(args.name || '').trim().slice(0, 16) || ('玩家' + (room.seats.length + 1));
    if (room.seats.some(s => s.name === name)) return { ok: false, msg: '名字重复了' };
    // claimed:false —— 没有设备，由主持台代操作
    room.seats.push({ pid: room.seats.length, name, token: crypto.randomBytes(16).toString('hex'), race: null, claimed: false });
    return { ok: true };
  }

  if (type === 'setCfg') {
    if (!isHost) return { ok: false, msg: '只有主持台能改规则' };
    if (room.game) return { ok: false, msg: '对局已开始，不能改规则' };
    const allow = ['startGold', 'startHp', 'drawCost', 'eventCount', 'subRounds', 'minMinions',
      'cooldownMode', 'allowEmpty', 'twoPlayerThreeLanes', 'suddenFrom'];
    allow.forEach(k => { if (args[k] !== undefined) room.cfg[k] = args[k]; });
    if (room.cfg.minMinions !== undefined) room.cfg.minMinions = Math.min(10, Math.max(1, +room.cfg.minMinions || 10));
    return { ok: true };
  }

  if (type === 'startGame') {
    if (!isHost) return { ok: false, msg: '只有主持台能开局' };
    if (room.game) return { ok: false, msg: '对局已开始' };
    if (room.seats.length < 2) return { ok: false, msg: '至少需要 2 名玩家' };
    const missing = room.seats.filter(s => !s.race);
    if (missing.length) return { ok: false, msg: '还有玩家没选种族：' + missing.map(s => s.name).join('、') };
    const r = Actions.run(E, null, 'startGame', null, { seats: room.seats, cfg: room.cfg }, { host: true });
    if (!r.ok) return r;
    room.game = r.game;
    return { ok: true };
  }

  if (type === 'resetRoom') {
    if (!isHost) return { ok: false, msg: '只有主持台能重开' };
    // 保留座位与种族，只清对局
    room.game = null;
    room.seats.forEach(s => { s.claimed = true; });
    return { ok: true };
  }

  // 对局动作
  if (!room.game) return { ok: false, msg: '还没开局' };
  // 主持台专属动作（揭晓 / 推进 / 开决斗）不需要指定玩家
  if (Actions.isHostOnly(type)) {
    if (!isHost) return { ok: false, msg: '只有主持台能执行此操作' };
    return Actions.run(E, room.game, type, null, args, { host: true });
  }
  const pid = isHost ? (args.pid === undefined ? null : args.pid | 0) : who.pid;
  if (pid === null || !room.game.players[pid]) return { ok: false, msg: '请指定玩家' };
  return Actions.run(E, room.game, type, pid, args, { host: isHost });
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

// 虚拟网卡（WSL / Docker / VMware / Hyper-V）给玩家没用，还容易让人抄错地址
const VIRTUAL_IF = /vethernet|virtualbox|vmware|wsl|docker|loopback|hyper-v|bluetooth|蓝牙|tailscale|zerotier/i;

function lanIPs() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const k of Object.keys(ifs)) {
    if (VIRTUAL_IF.test(k)) continue;
    for (const i of ifs[k] || []) {
      // 169.254.x.x 是没拿到 DHCP 的自配地址，连不上
      if (i.family === 'IPv4' && !i.internal && !/^169\.254\./.test(i.address)) out.push(i.address);
    }
  }
  return out;
}

// ───────── 内网穿透 ─────────
// 用 Cloudflare Quick Tunnel：免费、免注册、单文件 exe、随机 https 域名。
// 把 cloudflared.exe 放到 server/ 目录下（或加进 PATH），再用 --tunnel 启动即可。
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
    const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (m && !room.publicUrl) {
      room.publicUrl = m[0];
      saveRoom(); broadcast();
      console.log('');
      console.log(`  ★ 公网地址（发给不在同一 Wi-Fi 的玩家）：`);
      console.log(`    ${m[0]}/index.html#play`);
      console.log('');
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', e => {
    console.log('  ⚠ cloudflared 启动失败：' + e.message);
    console.log('    没装的话：把 cloudflared.exe 下载到 ' + __dirname);
    console.log('    下载地址：https://github.com/cloudflare/cloudflared/releases/latest');
  });
  child.on('exit', code => {
    room.publicUrl = '';
    broadcast();
    console.log(`  ⚠ cloudflared 已退出（${code}），公网地址失效。局域网仍可继续玩。`);
  });
  return child;
}

process.on('exit', () => { if (tunnelProc) { try { tunnelProc.kill(); } catch (e) { } } });
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

if (!FRESH && loadRoom()) {
  console.log(`[读档] 房间 ${room.code}，${room.seats.length} 名玩家，${room.game ? '对局进行中（' + room.game.phase + '）' : '大厅'}`);
}

// 每次启动隧道都是新域名，旧的作废；公网部署可用 PUBLIC_URL 固定公告地址（如 http://YOUR_SERVER_IP）
room.publicUrl = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
if (PASS_ARG) room.hostPass = PASS_ARG;
if (PUBLIC && !room.hostPass) {
  room.hostPass = crypto.randomBytes(4).toString('hex');
  console.log(`[安全] 公网模式：已自动生成主持密码 ${room.hostPass}（想换用 --pass=xxxx）`);
}
if (PASS_ARG || PUBLIC) saveRoom();

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs();
  console.log('');
  console.log('  种族纷争 · 服务器已启动');
  console.log('  ────────────────────────────────');
  console.log(`  房间码：  ${room.code}`);
  console.log(`  主持密码：${room.hostPass ? room.hostPass + '（打开主持台时会被问）' : '未设置（同一 Wi-Fi 内谁打开谁就是主持台）'}`);
  console.log(`  本机入口：http://localhost:${PORT}/`);
  ips.forEach(ip => console.log(`  局域网：  http://${ip}:${PORT}/`));
  if (!ips.length) console.log('  ⚠ 没检测到局域网网卡地址，玩家可能连不上');
  console.log('');
  console.log('  打开上面任一地址 → 选「我是主持人」或「我是玩家」。');
  console.log('  玩家加入需要房间码；玩家端地址是同一个网址 + #play。');
  console.log('  Ctrl+C 停止。房间状态自动存到 server/room.json，重启可续局。');
  if (!PUBLIC) console.log('  需要跨网段/外网联机时，用 start-tunnel.bat（或加 --tunnel）启动。');
  console.log('');
  if (TUNNEL) {
    console.log('  正在拉起内网穿透（cloudflared），公网地址稍后打印…');
    startTunnel();
  }
});
