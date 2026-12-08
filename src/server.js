'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { createStore } = require('./db');
const { RoomManager } = require('./game/room-manager');
const { Router } = require('./http/router');
const { createAuth } = require('./http/auth');
const { serveStatic } = require('./http/static');
const { HttpError, json, setSecurityHeaders } = require('./http/util');
const { registerRoutes } = require('./routes');
const { checkRecord, normalizeKey, COLUMNS } = require('./xlsx');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

function loadGames() {
  try {
    const g = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'games.json'), 'utf8'));
    return Array.isArray(g) ? g : [];
  } catch {
    return [];
  }
}

/** Ngân hàng trống thì nạp data/questions.json (đã kiểm tra từng câu). Lỗi thì bỏ qua, không làm sập máy chủ. */
async function seedIfEmpty(store, log) {
  const counts = await store.countsByGame();
  if (Object.keys(counts).length) return 0;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8')); } catch { return 0; }
  if (!Array.isArray(raw)) return 0;
  const seen = new Set();
  const list = [];
  for (const r of raw) {
    const { rec, errs } = checkRecord(r || {});
    const k = `${rec.game_code}|${normalizeKey(rec.content)}`;
    if (errs.length || seen.has(k)) { log.warn('data/questions.json có câu không hợp lệ hoặc trùng; bỏ qua việc nạp mẫu.'); return 0; }
    seen.add(k);
    list.push(Object.fromEntries(COLUMNS.map((c) => [c, rec[c]])));
  }
  await store.insertMany(list);
  log.info(`Đã nạp ${list.length} câu hỏi mẫu từ data/questions.json.`);
  return list.length;
}

/**
 * Khởi động máy chủ.
 * @param {object} cfg cấu hình (xem config.js)
 * @param {{store?: object, log?: object, clock?: object}} [deps]
 */
async function start(cfg, { store, log = console, clock } = {}) {
  store = store || createStore(cfg);
  await store.init();
  if (cfg.seedOnEmpty) await seedIfEmpty(store, log);

  const games = loadGames();
  const manager = new RoomManager({ store, config: cfg, clock, log });
  const restored = await manager.load();
  if (restored) log.info(`Đã khôi phục ${restored} phòng từ cơ sở dữ liệu.`);
  await manager.startMaintenance();

  const auth = createAuth(cfg);
  const router = new Router();
  registerRoutes({ router, cfg, store, manager, auth, games });

  async function handle(req, res) {
    const t0 = Date.now();
    try {
      setSecurityHeaders(req, res, cfg);
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch { throw new HttpError(400, 'bad_url', 'Địa chỉ không hợp lệ.'); }
      const m = router.match(req.method, url.pathname);
      if (m && m.handler) await m.handler({ req, res, params: m.params, url, query: url.searchParams });
      else if (m && m.methodNotAllowed) throw new HttpError(405, 'method_not_allowed', 'Phương thức không được hỗ trợ.');
      else if (!(await serveStatic(req, res, PUBLIC_DIR, url.pathname))) throw new HttpError(404, 'not_found', 'Không tìm thấy.');
      if (cfg.logRequests && !url.pathname.endsWith('/events')) log.info(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`);
    } catch (e) {
      if (e instanceof HttpError) {
        if (!res.headersSent) json(res, e.status, { error: e.code, message: e.message }); else res.end();
      } else {
        log.error(e && e.stack ? e.stack : String(e));
        if (!res.headersSent) json(res, 500, { error: 'server_error', message: 'Lỗi máy chủ.' }); else res.end();
      }
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(cfg.port, cfg.host, resolve); });

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    server.closeIdleConnections();
    await manager.shutdown();                       // ngắt SSE, lưu phòng
    await new Promise((r) => { server.close(() => r()); setTimeout(() => { server.closeAllConnections(); r(); }, 3000).unref(); });
    await store.close();
  }

  return { server, manager, store, cfg, auth, port: server.address().port, close };
}

module.exports = { start, seedIfEmpty, loadGames };
