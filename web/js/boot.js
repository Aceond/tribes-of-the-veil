/* 种族纷争 · 统一入口（房间制）
 *
 * 一个 index.html 同时覆盖：
 *   双击打开（file://）          → 离线单机主持台
 *   连上服务器                   → 入口页：创建房间 / 加入房间 / 继续我的房间 / 离线单机
 *   #host=CODE  / #play=CODE     → 直接进入对应房间的主持台 / 玩家端
 *   #watch=CODE                  → 直接进入对应房间的观战端（只读）
 *   #host / #play / #watch       → 打开入口页（若本地有房间令牌可直接进入）
 *   #offline                     → 强制离线单机
 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const SHELLS = ['gate', 'shellHost', 'shellPlay'];
  const PREFIX = 'wowtribes.room.';

  function show(id) {
    if (id === 'gate' && window.FactionTheme) window.FactionTheme.apply('neutral');
    SHELLS.forEach(k => { const el = $('#' + k); if (el) el.hidden = k !== id; });
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('脚本加载失败：' + src));
      document.head.appendChild(s);
    });
  }
  function loadCSS(href) {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    // 主题样式必须排在页面级样式之后，避免 play.css 覆盖阵营组件样式
    const theme = document.querySelector('link[href="css/theme.css"]');
    if (theme && theme.parentNode) theme.parentNode.insertBefore(l, theme);
    else document.head.appendChild(l);
  }

  function roomMeta(rid) {
    try { return JSON.parse(localStorage.getItem(PREFIX + rid + '.meta') || 'null'); } catch (e) { return null; }
  }
  function setRoomMeta(rid, meta) {
    try { localStorage.setItem(PREFIX + rid + '.meta', JSON.stringify(Object.assign({ ts: Date.now() }, meta || {}))); } catch (e) { }
  }
  function getRoomToken(rid, role) {
    try { return localStorage.getItem(PREFIX + rid + '.' + (role === 'host' ? 'hostToken' : 'playerToken')) || ''; } catch (e) { return ''; }
  }
  function savedRooms() {
    const seen = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(PREFIX)) continue;
        const m = k.slice(PREFIX.length).match(/^([0-9A-Za-z]+)\.(hostToken|playerToken|watchToken)$/);
        if (!m) continue;
        const rid = m[1].toUpperCase();
        if (!seen[rid]) seen[rid] = { rid, roles: [] };
        if (!seen[rid].roles.includes(m[2])) seen[rid].roles.push(m[2]);
      }
    } catch (e) { }
    return Object.keys(seen).map(rid => {
      const info = seen[rid];
      const meta = roomMeta(rid) || {};
      return { rid, roles: info.roles, name: meta.name || '', code: meta.code || rid, ts: meta.ts || 0 };
    }).sort((a, b) => b.ts - a.ts);
  }
  function forgetRoom(rid) {
    try {
      localStorage.removeItem(PREFIX + rid + '.hostToken');
      localStorage.removeItem(PREFIX + rid + '.playerToken');
      localStorage.removeItem(PREFIX + rid + '.watchToken');
      localStorage.removeItem(PREFIX + rid + '.meta');
    } catch (e) { }
  }
  window.RoomStore = { roomMeta, setRoomMeta, getRoomToken, savedRooms, forgetRoom };

  async function probe() {
    if (location.protocol === 'file:') return null;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 2500) : null;
    try {
      const r = await fetch('/api/meta', { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      const j = await r.json();
      return j && j.ok ? j : null;
    } catch (e) { return null; }
    finally { if (timer) clearTimeout(timer); }
  }

  function route() {
    const raw = (location.hash || '').replace(/^#/, '');
    if (!raw) return { role: null, rid: null };
    const [r, v] = raw.split('=');
    const role = (r || '').toLowerCase();
    if (!['host', 'play', 'watch', 'offline', 'gate', 'join'].includes(role)) return { role: null, rid: null };
    return { role, rid: v ? decodeURIComponent(v).trim().toUpperCase() : null };
  }

  async function startHost(remote, rid) {
    show('shellHost');
    document.body.classList.remove('play');
    window.UI_REMOTE = !!remote;
    window.UI_ROOM_ID = rid || null;
    const bm = $('#btnMask'); if (bm) bm.hidden = true;   // 联机房主视图由服务端直接脱敏（不能看其他玩家手牌），不再需要遮蔽开关
    const bg = $('#btnGate'); if (bg) { bg.hidden = false; bg.textContent = remote ? '⇄ 回首页' : '⇄ 切换'; bg.title = remote ? '回到首页（房间不会关闭）' : '回到入口选择'; }
    if (!remote) $('#phaseLabel').textContent = '离线单机';
    await loadScript('js/ui.js');
    window.UI.init();
  }

  async function startPlay(rid, watch) {
    show('shellPlay');
    document.body.classList.add('play');
    document.body.classList.toggle('watch', !!watch);
    window.PLAYER_ROOM_ID = rid || null;
    window.PLAYER_WATCH = !!watch;
    loadCSS('css/play.css');
    await loadScript('js/player.js');
    window.Player.init();
  }

  function renderGate(info) {
    show('gate');
    const sub = $('#gateSub');
    sub.textContent = '服务器在线' + (info && info.rooms != null ? ` · 已有 ${info.rooms} 个房间` : '') + ' · 创建或加入一个房间';
    const msg = $('#gateMsg');
    const setMsg = s => { if (msg) msg.textContent = s || ''; };

    // 继续我的房间（只列本机保存过令牌的房间）
    const rooms = savedRooms();
    const box = $('#gateRooms');
    if (box) {
      if (!rooms.length) box.innerHTML = '';
      else {
        box.innerHTML = `<h3 class="gate-h3">继续我的房间</h3><div class="gate-roomlist">${rooms.map(r => `
          <div class="gate-roomrow">
            <span>房间 <b>${r.rid}</b>${r.name ? ' · ' + r.name : ''}</span>
            ${r.roles.includes('hostToken') ? `<button class="btn sm primary" data-continue="host" data-rid="${r.rid}">主持台</button>` : ''}
            ${r.roles.includes('playerToken') ? `<button class="btn sm" data-continue="player" data-rid="${r.rid}">玩家端</button>` : ''}
            ${r.roles.includes('watchToken') ? `<button class="btn sm" data-continue="watch" data-rid="${r.rid}">观战</button>` : ''}
            <button class="btn sm danger" data-forget="${r.rid}" title="只清除本机记录，不关闭服务器房间">移除</button>
          </div>`).join('')}</div>`;
        box.querySelectorAll('[data-continue]').forEach(b => b.onclick = () => {
          const rid = b.dataset.rid;
          if (b.dataset.continue === 'host') { location.hash = 'host=' + rid; startHost(true, rid); }
          else if (b.dataset.continue === 'watch') { location.hash = 'watch=' + rid; startPlay(rid, true); }
          else { location.hash = 'play=' + rid; startPlay(rid); }
        });
        box.querySelectorAll('[data-forget]').forEach(b => b.onclick = () => {
          if (!confirm('清除本机保存的这个房间令牌？')) return;
          forgetRoom(b.dataset.forget); renderGate(info);
        });
      }
    }

    const createBtn = $('#gateCreate');
    if (createBtn) createBtn.onclick = async () => {
      const name = ($('#gateHostName').value || '').trim();
      if (!name) return setMsg('先填你的名字');
      setMsg('创建中…');
      const hostSeeAll = !!($('#gateHostSee') && $('#gateHostSee').checked);
      setMsg('创建中…');
      try {
        const r = await fetch('/api/rooms', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostName: name, joinAsPlayer: true, hostSeeAll }),
        }).then(x => x.json());
        if (!r.ok) return setMsg(r.msg || '创建失败');
        const rid = r.roomId;
        try { localStorage.setItem(PREFIX + rid + '.hostToken', r.hostToken); } catch (e) { }
        if (r.playerToken) { try { localStorage.setItem(PREFIX + rid + '.playerToken', r.playerToken); } catch (e) { } }
        setRoomMeta(rid, { code: r.code, name, role: 'host' });
        location.hash = 'host=' + rid;
        startHost(true, rid);
      } catch (e) { setMsg('连不上服务器'); }
    };
    const joinBtn = $('#gateJoin');
    if (joinBtn) joinBtn.onclick = async () => {
      const code = ($('#gateJoinCode').value || '').trim().toUpperCase();
      const name = ($('#gateJoinName').value || '').trim();
      if (!code) return setMsg('填一下 6 位房间码');
      if (!name) return setMsg('填一下你的名字');
      setMsg('加入中…');
      try {
        const r = await fetch('/api/rooms/' + encodeURIComponent(code) + '/join', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, code }),
        }).then(x => x.json());
        if (!r.ok) return setMsg(r.msg || '加入失败');
        const rid = r.roomId || code;
        try { localStorage.setItem(PREFIX + rid + '.playerToken', r.token); } catch (e) { }
        setRoomMeta(rid, { code: r.code || rid, name, role: 'player' });
        location.hash = 'play=' + rid;
        startPlay(rid);
      } catch (e) { setMsg('连不上服务器'); }
    };
    const watchBtn = $('#gateWatch');
    if (watchBtn) watchBtn.onclick = async () => {
      const code = ($('#gateWatchCode').value || '').trim().toUpperCase();
      const name = ($('#gateWatchName').value || '').trim() || '观战者';
      if (!code) return setMsg('填一下 6 位房间码');
      setMsg('进入观战中…');
      try {
        const r = await fetch('/api/rooms/' + encodeURIComponent(code) + '/watch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, code }),
        }).then(x => x.json());
        if (!r.ok) return setMsg(r.msg || '进入观战失败');
        const rid = r.roomId || code;
        try { localStorage.setItem(PREFIX + rid + '.watchToken', r.token); } catch (e) { }
        setRoomMeta(rid, { code: r.code || rid, name, role: 'watch' });
        location.hash = 'watch=' + rid;
        startPlay(rid, true);
      } catch (e) { setMsg('连不上服务器'); }
    };
    const goJoin = () => joinBtn && joinBtn.click();
    const gc = $('#gateJoinCode'); if (gc) gc.onkeydown = e => { if (e.key === 'Enter') goJoin(); };
    const gn = $('#gateJoinName'); if (gn) gn.onkeydown = e => { if (e.key === 'Enter') goJoin(); };
    const gh = $('#gateHostName'); if (gh) gh.onkeydown = e => { if (e.key === 'Enter') createBtn && createBtn.click(); };
    const off = $('#gateOffline');
    if (off) off.onclick = () => { location.hash = 'offline'; startHost(false); };
  }

  function fatal(e) {
    show('gate');
    $('#gateSub').textContent = '启动失败：' + (e && e.message ? e.message : e);
    console.error(e);
  }

  async function main() {
    const { role, rid } = route();
    const info = await probe();

    if (role === 'offline' || !info) {
      if ((role === 'host' || role === 'play') && !info) {
        show('gate');
        $('#gateSub').textContent = '连不上服务器（需要先启动 server/server.js）';
        const mainEl = $('#gateMain'); if (mainEl) mainEl.hidden = true;
        const off = $('#gateOffline');
        if (off) { off.hidden = false; off.textContent = '改用本机离线单机版'; off.onclick = () => { location.hash = 'offline'; startHost(false); }; }
        return;
      }
      await startHost(false);
      return;
    }

    if (role === 'host' && rid) return startHost(true, rid);
    if (role === 'play' && rid) return startPlay(rid);
    if (role === 'watch' && rid) return startPlay(rid, true);

    renderGate(info);
    const raw = (location.hash || '').replace(/^#/, '');
    const m = raw.match(/^join=(.+)$/i);
    if (m) {
      const el = $('#gateJoinCode');
      if (el) el.value = decodeURIComponent(m[1]).trim().toUpperCase();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => main().catch(fatal));
  else main().catch(fatal);
})();
