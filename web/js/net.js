/* 种族纷争 · 联机客户端通信
 * 状态靠 SSE 推送，动作走 POST。断线自动重连，重连后服务器会重发全量状态。
 */
window.Net = (function () {
  'use strict';

  let es = null;
  let token = null;
  let onState = null;
  let onStatus = null;
  let lastRev = -1;

  function connect(t, handlers) {
    token = t;
    onState = (handlers || {}).onState;
    onStatus = (handlers || {}).onStatus;
    open();
  }

  function open() {
    if (es) { try { es.close(); } catch (e) { } }
    es = new EventSource('/api/stream?token=' + encodeURIComponent(token));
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
      return { ok: false, msg: '网络断开，请检查是否还连着同一个 Wi-Fi' };
    }
  }

  // 发送对局/大厅动作
  function act(type, args) { return post('/api/act', { type, args: args || {} }); }

  async function get(path) {
    try {
      const r = await fetch(path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token));
      return await r.json();
    } catch (e) {
      return null;
    }
  }

  function close() { if (es) { try { es.close(); } catch (e) { } } es = null; }

  return { connect, act, post, get, close, get token() { return token; } };
})();
