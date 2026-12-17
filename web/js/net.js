/* 种族纷争 · 联机客户端通信（房间制）
 * 状态靠每房间 SSE 推送，动作走 POST。断线自动重连，重连后服务器会重发全量状态。
 * 所有房间接口都带 roomId；令牌只对本房间有效。
 */
window.Net = (function () {
  'use strict';

  let roomId = null;
  let token = null;
  let es = null;
  let onState = null;
  let onStatus = null;
  let onNotice = null;
  let lastRev = -1;

  function base() { return '/api/rooms/' + encodeURIComponent(roomId); }

  function connect(rid, t, handlers) {
    roomId = String(rid || '').toUpperCase();
    token = t;
    lastRev = -1;
    onState = (handlers || {}).onState;
    onStatus = (handlers || {}).onStatus;
    onNotice = (handlers || {}).onNotice;
    open();
  }

  function open() {
    if (es) { try { es.close(); } catch (e) { } }
    es = new EventSource(base() + '/stream?token=' + encodeURIComponent(token));
    es.onopen = () => { if (onStatus) onStatus(true); };
    es.onerror = () => { if (onStatus) onStatus(false); };
    es.addEventListener('state', e => {
      try {
        const s = JSON.parse(e.data);
        if (s.rev !== undefined && s.rev === lastRev) return;
        if (s.rev !== undefined) lastRev = s.rev;
        if (onState) onState(s);
      } catch (err) {
        console.error('状态解析失败', err);
      }
    });
    es.addEventListener('notice', e => {
      try {
        const n = JSON.parse(e.data);
        if (onNotice) onNotice(n);
        if (n && (n.type === 'roomClosed' || n.type === 'kicked')) close();
      } catch (err) { }
    });
  }

  async function post(path, body) {
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ token }, body || {})),
      });
      return await r.json();
    } catch (e) {
      return { ok: false, msg: '网络断开，请检查服务器是否还在运行' };
    }
  }

  // 发送房间/对局动作（带 roomId 的 /act）
  function act(type, args) { return post(base() + '/act', { type, args: args || {} }); }

  // 房间内的其它 POST（导入器 / 离开房间等）
  function roomPost(sub, body) { return post(base() + sub, body || {}); }

  // 兼容旧的 Net.post('/api/...') 调用（主持台导入器等）：自动映射到当前房间
  function postCompat(path, body) {
    if (path === '/api/groups') return roomPost('/groups', body);
    if (path === '/api/cards') return roomPost('/cards', body);
    return post(path, body);
  }

  async function get(path) {
    try {
      const r = await fetch(path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token));
      return await r.json();
    } catch (e) {
      return null;
    }
  }

  function getState() { return get(base() + '/state'); }
  function leave() { return roomPost('/leave', {}); }
  function close() { if (es) { try { es.close(); } catch (e) { } } es = null; }

  return { connect, act, roomPost, post: postCompat, get, getState, leave, close, get roomId() { return roomId; }, get token() { return token; } };
})();
