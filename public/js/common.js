/* Tiện ích dùng chung cho các trang. Mọi nội dung động đều đi qua textContent (không dùng innerHTML) để tránh chèn mã. */
(function () {
  'use strict';

  /** Tạo phần tử: h('div', {class: 'a', onclick: fn}, 'chữ', phầnTửCon) */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);   // CSSOM: CSP chặn thuộc tính style=""
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k === 'disabled' || k === 'checked' || k === 'hidden' || k === 'selected') e[k] = !!v;
        else if (k === 'value') e.value = v;
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  function mount(node, ...kids) {
    while (node.firstChild) node.removeChild(node.firstChild);
    for (const k of kids.flat(Infinity)) if (k != null && k !== false) node.append(k.nodeType ? k : document.createTextNode(String(k)));
  }

  /** Gọi API JSON. Lỗi trả về Error có .status và .data (thông báo tiếng Việt trong .message). */
  async function api(path, { method = 'GET', body, headers = {} } = {}) {
    const opts = { method, credentials: 'same-origin', headers: { ...headers } };
    if (body !== undefined) {
      if (typeof body === 'string' || body instanceof Blob || body instanceof ArrayBuffer) opts.body = body;
      else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    }
    let r;
    try { r = await fetch(path, opts); } catch { const e = new Error('Không kết nối được máy chủ. Hãy kiểm tra mạng.'); e.status = 0; throw e; }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json().catch(() => ({})) : await r.blob();
    if (!r.ok) {
      const e = new Error((data && data.message) || `Lỗi ${r.status}`);
      e.status = r.status; e.data = data;
      throw e;
    }
    return data;
  }

  const safeStorage = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* bị chặn: bỏ qua */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* bỏ qua */ } },
  };

  const LEVEL_CLASS = { 'Nhận biết': 'lv-nb', 'Thông hiểu': 'lv-th', 'Vận dụng': 'lv-vd' };
  const LEVEL_POINTS = { 'Nhận biết': 10, 'Thông hiểu': 20, 'Vận dụng': 30 };
  function levelBadge(level) {
    return h('span', { class: `badge ${LEVEL_CLASS[level] || ''}` }, `${level} · ${LEVEL_POINTS[level] || '?'} điểm`);
  }

  /** Đồng hồ đếm ngược theo giờ MÁY CHỦ: thiết bị chỉ hiển thị, máy chủ mới quyết định đóng câu. */
  class Countdown {
    constructor() { this.v = null; this.offset = 0; this.timer = null; this.textEl = null; this.barEl = null; }
    set(v) {
      this.v = v && (v.state === 'open') ? v : null;
      if (v && v.serverNow) this.offset = v.serverNow - Date.now();
    }
    remaining() {
      const v = this.v;
      if (!v) return 0;
      if (v.paused) return v.remainingMs || 0;
      return Math.max(0, v.deadline - (Date.now() + this.offset));
    }
    total() { return this.v ? Math.max(1, this.v.deadline - this.v.openedAt) : 1; }
    bind(textEl, barEl) { this.textEl = textEl; this.barEl = barEl; this.tick(); }
    tick() {
      const ms = this.remaining();
      if (this.textEl) this.textEl.textContent = this.v ? (this.v.paused ? 'Tạm dừng' : (ms <= 0 ? 'Hết giờ' : `${Math.ceil(ms / 1000)} s`)) : '';
      if (this.barEl) {
        this.barEl.style.width = `${Math.max(0, Math.min(100, (ms / this.total()) * 100))}%`;
        this.barEl.classList.toggle('low', ms > 0 && ms <= 5000);
      }
    }
    start() { this.stop(); this.timer = setInterval(() => this.tick(), 100); }
    stop() { clearInterval(this.timer); this.timer = null; }
  }

  /** Mở luồng SSE; EventSource tự nối lại khi mất mạng. Trả về hàm đóng. */
  function openStream(url, handlers) {
    const es = new EventSource(url);
    for (const [name, fn] of Object.entries(handlers)) {
      if (name === 'error' || name === 'open') es.addEventListener(name, fn);
      else es.addEventListener(name, (ev) => { try { fn(JSON.parse(ev.data)); } catch { /* bỏ qua gói hỏng */ } });
    }
    return es;
  }

  window.PTA = { h, mount, api, safeStorage, levelBadge, Countdown, openStream, LEVEL_POINTS };
})();
