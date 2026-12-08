'use strict';
// Tiện ích kiểm thử máy chủ thật (HTTP + SSE) với kho bộ nhớ. Tệp này không chứa bài kiểm thử.

const { start } = require('../src/server');
const { loadConfig } = require('../src/config');
const { MemoryStore } = require('../src/db/store-memory');

const PASSWORD = 'mat-khau-kiem-thu-1';

async function startApp({ store, env = {} } = {}) {
  const { cfg } = loadConfig({ PORT: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASSWORD, SESSION_SECRET: 's'.repeat(40), ...env });
  const quiet = { info() {}, warn() {}, error() {} };
  const app = await start(cfg, { store: store || new MemoryStore(), log: quiet });
  const base = `http://127.0.0.1:${app.port}`;
  return { app, base, cfg };
}

async function http(base, path, { method = 'GET', body, cookie, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  let payload;
  if (raw !== undefined) payload = raw;
  else if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
  const r = await fetch(base + path, { method, headers: h, body: payload });
  const ct = r.headers.get('content-type') || '';
  let data;
  if (ct.includes('json')) data = await r.json().catch(() => null);
  else if (ct.includes('text') || ct.includes('svg')) data = await r.text();
  else data = Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, headers: r.headers };
}

async function login(base) {
  const r = await http(base, '/api/admin/login', { method: 'POST', body: { password: PASSWORD } });
  if (r.status !== 200) throw new Error(`đăng nhập thất bại: ${r.status}`);
  return r.headers.get('set-cookie').split(';')[0];
}

/** Máy khách SSE: gom mọi sự kiện, cho phép chờ theo điều kiện. */
async function sse(url, { cookie } = {}) {
  const ac = new AbortController();
  const r = await fetch(url, { headers: cookie ? { cookie } : {}, signal: ac.signal });
  if (r.status !== 200) { ac.abort(); return { status: r.status, events: [], close() {} }; }
  const events = [];
  const raw = [];
  (async () => {
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          raw.push(chunk);
          const m = /^event: (.+)\ndata: (.+)$/m.exec(chunk);
          if (m) events.push({ event: m[1], data: JSON.parse(m[2]) });
        }
      }
    } catch { /* bị huỷ */ }
  })();
  return {
    status: 200, events, raw,
    async waitFor(pred, ms = 4000) {
      const t0 = Date.now();
      for (;;) {
        const hit = events.find(pred);
        if (hit) return hit;
        if (Date.now() - t0 > ms) throw new Error(`hết thời gian chờ sự kiện; đã nhận: ${events.map((e) => `${e.event}:${e.data.state}`).join(', ')}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    },
    last() { return events[events.length - 1]; },
    close() { ac.abort(); },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { startApp, http, login, sse, sleep, PASSWORD };
