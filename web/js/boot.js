/* 种族纷争 · 统一入口
 *
 * 一个 index.html 同时覆盖三种用法：
 *   双击打开（file://）          → 离线单机主持台，不联网
 *   主机开了服务器，从它地址打开  → 入口选择页：我是主持人 / 我是玩家
 *   主机没开服务器（http 静态）  → 回落离线单机
 *
 * 也可用 URL 直接指定角色，省掉入口页：
 *   index.html#host     主持台
 *   index.html#play     玩家端
 *   index.html#offline  强制离线单机
 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const SHELLS = ['gate', 'shellHost', 'shellPlay'];

  function show(id) { SHELLS.forEach(k => { const el = $('#' + k); if (el) el.hidden = k !== id; }); }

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
    l.rel = 'stylesheet';
    l.href = href;
    document.head.appendChild(l);
  }

  // 探测本机/服务器是否在跑。file:// 一定探测不到，直接短路，省掉一次失败请求。
  async function probe() {
    if (location.protocol === 'file:') return null;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 2500) : null;
    try {
      const r = await fetch('/api/info', { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
      const j = await r.json();
      return j && j.code ? j : null;
    } catch (e) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function wantedRole() {
    const h = (location.hash || '').replace(/^#/, '').toLowerCase();
    if (h === 'host' || h === 'play' || h === 'offline' || h === 'gate') return h;
    const q = new URLSearchParams(location.search).get('role');
    return q === 'host' || q === 'play' || q === 'offline' || q === 'gate' ? q : null;
  }

  // ───────── 三条启动路径 ─────────
  async function startHost(remote) {
    show('shellHost');
    document.body.classList.remove('play');
    window.UI_REMOTE = !!remote;
    $('#btnMask').hidden = !remote;
    $('#btnGate').hidden = !remote;
    $('#btnReset').textContent = remote ? '回大厅' : '重开';
    if (!remote) $('#phaseLabel').textContent = '离线单机';
    await loadScript('js/ui.js');
    window.UI.init();
  }

  async function startPlay() {
    show('shellPlay');
    document.body.classList.add('play');
    loadCSS('css/play.css');
    await loadScript('js/player.js');
    window.Player.init();
  }

  function renderGate(info) {
    show('gate');
    const sub = $('#gateSub');
    const extra = [];
    if (info.inLobby) extra.push('主持台还没开局，可以直接加入');
    else extra.push('对局已经开始，新玩家进不来');
    if (info.seats && info.seats.length) extra.push(`座位 ${info.seats.length}/4`);
    sub.textContent = '已连上服务器 · ' + extra.join(' · ');
    $('#gateHost').onclick = () => { location.hash = 'host'; startHost(true); };
    $('#gatePlay').onclick = () => { location.hash = 'play'; startPlay(); };
    $('#gateOffline').onclick = () => { location.hash = 'offline'; startHost(false); };
  }

  function fatal(e) {
    show('gate');
    $('#gateSub').textContent = '启动失败：' + (e && e.message ? e.message : e);
    console.error(e);
  }

  async function main() {
    const role = wantedRole();
    const info = await probe();

    // 明确要求离线，或者压根没有服务器
    if (role === 'offline' || !info) {
      if (role === 'host' || role === 'play') {
        // 指定了联机角色但连不上：老实说一声，别让人以为进了房间
        show('gate');
        $('#gateSub').textContent = '连不上服务器（需要先在主机上启动 server/start.bat）';
        $('#gateHost').hidden = true;
        $('#gatePlay').hidden = true;
        $('#gateOffline').textContent = '改用本机离线单机版';
        $('#gateOffline').onclick = () => { location.hash = 'offline'; startHost(false); };
        return;
      }
      await startHost(false);
      return;
    }

    // 服务器在跑
    if (role === 'gate') return renderGate(info);
    if (role === 'host') return startHost(true);
    if (role === 'play') return startPlay();

    // 没指定角色：先问一句
    // 已经在这个浏览器加入过房间 / 当过主持台，就直接续上，不重复问
    try {
      const pt = localStorage.getItem('wowtribes.playerToken');
      const ht = localStorage.getItem('wowtribes.hostToken');
      if (pt) return startPlay();
      if (ht) return startHost(true);
    } catch (e) { /* 隐私模式下读不到，正常走入口页 */ }
    renderGate(info);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => main().catch(fatal));
  else main().catch(fatal);
})();
