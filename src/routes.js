'use strict';
/** Toàn bộ tuyến API. Mọi tuyến /api/admin/* yêu cầu đăng nhập giáo viên; yêu cầu ghi còn kiểm tra Origin. */

const {
  HttpError, json, send, readJson, readBody, baseUrl, clientIp,
} = require('./http/util');
const { qrSvg } = require('./qr');
const { importQuestions } = require('./io/import-questions');
const { buildXlsx, writeQuestions, createTemplate, COLUMNS } = require('./xlsx');
const { createBackup, restoreBackup } = require('./backup');
const { selectQuestions } = require('./game/select');
const { cleanText } = require('./game/room');

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_XLSX = 5 * 1024 * 1024;
const MAX_BACKUP = 30 * 1024 * 1024;
const MAX_ROOM_QUESTIONS = 300;

const STATUS = {
  not_found: 404, unknown_player: 403, bad_choice: 400, empty_name: 400, name_too_long: 400, class_too_long: 400,
  bad_action: 400,
};
const MESSAGE = {
  not_found: 'Không tìm thấy phòng. Hãy kiểm tra lại mã 6 chữ số.',
  unknown_player: 'Thiết bị này chưa tham gia phòng. Hãy vào lại phòng.',
  bad_choice: 'Lựa chọn không hợp lệ.',
  empty_name: 'Hãy nhập họ và tên.',
  name_too_long: 'Họ và tên quá dài (tối đa 30 kí tự).',
  class_too_long: 'Tên lớp quá dài (tối đa 20 kí tự).',
  name_taken: 'Đã có bạn dùng đúng họ tên và lớp này trong phòng. Hãy thêm tên đệm hoặc kiểm tra lại lớp.',
  room_full: 'Phòng đã đủ người.',
  room_finished: 'Phòng đã kết thúc.',
  not_open: 'Hiện không có câu hỏi nào đang mở.',
  paused: 'Giáo viên đang tạm dừng.',
  too_late: 'Đã hết giờ cho câu này.',
  already_answered: 'Bạn đã trả lời câu này rồi.',
  bad_state: 'Thao tác không phù hợp với trạng thái hiện tại của phòng.',
  no_players: 'Chưa có học sinh nào trong phòng.',
  not_lobby: 'Chỉ xoá được học sinh khi phòng còn ở sảnh chờ.',
  already_paused: 'Phòng đang tạm dừng rồi.',
  not_paused: 'Phòng không ở trạng thái tạm dừng.',
  bad_action: 'Thao tác không hợp lệ.',
  too_many_rooms: 'Đã có quá nhiều phòng. Hãy xoá bớt phòng cũ.',
  finished: 'Phòng đã kết thúc.',
  question_open: 'Đang có câu hỏi mở.',
};

function failWith(reason) {
  throw new HttpError(STATUS[reason] || 409, reason, MESSAGE[reason] || 'Không thực hiện được.');
}

function asciiDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

const pick = (q) => Object.fromEntries(COLUMNS.map((c) => [c, q[c]]));

function registerRoutes({ router, cfg, store, manager, auth, games }) {
  // Giới hạn dò mã phòng: tối đa 60 lần "không tìm thấy" mỗi phút cho mỗi địa chỉ IP
  const misses = new Map();
  const missSweep = setInterval(() => { const now = Date.now(); for (const [k, v] of misses) if (v.resetAt <= now) misses.delete(k); auth.sweep(); }, 60000);
  missSweep.unref();
  function lookupGuard(req) {
    const e = misses.get(clientIp(req, cfg));
    if (e && e.resetAt > Date.now() && e.count >= 60) throw new HttpError(429, 'too_many_requests', 'Thử quá nhiều lần. Hãy đợi một phút.');
  }
  function lookupMiss(req) {
    const ip = clientIp(req, cfg); const now = Date.now(); const e = misses.get(ip);
    if (!e || e.resetAt <= now) misses.set(ip, { count: 1, resetAt: now + 60000 });
    else e.count += 1;
  }
  function roomOr404(req, code) {
    lookupGuard(req);
    const rec = manager.get(code);
    if (!rec) { lookupMiss(req); failWith('not_found'); }
    return rec;
  }

  const admin = (fn) => async (ctx) => {
    auth.requireAdmin(ctx.req);
    if (ctx.req.method !== 'GET') auth.requireSameOrigin(ctx.req);
    return fn(ctx);
  };

  function openSse(req, res, rec, { pid, host }) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    req.socket.setTimeout(0); req.socket.setNoDelay(true); req.socket.setKeepAlive(true);
    res.write('retry: 2000\n\n');
    const unsub = manager.subscribe(rec, { res, pid, host });
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* đóng */ } }, 15000);
    const done = () => { clearInterval(hb); unsub(); };
    req.on('close', done);
    res.on('close', done);
  }

  // ───────────── Công khai ─────────────

  router.get('/healthz', async ({ res }) => {
    try { await store.ping(); json(res, 200, { ok: true, db: store.kind }); } catch { json(res, 503, { ok: false, db: 'down' }); }
  });

  router.get('/api/games', async ({ res }) => {
    const counts = await store.countsByGame();
    const known = new Set(games.map((g) => g.code));
    const list = games.map((g) => ({ ...g, questionCount: counts[g.code] || 0 }));
    for (const code of Object.keys(counts)) if (!known.has(code)) list.push({ code, name: code, lesson: null, description: '', questionCount: counts[code] });
    json(res, 200, { games: list });
  });

  router.get('/api/rooms/:code/info', async ({ req, res, params }) => {
    const rec = roomOr404(req, params.code);
    json(res, 200, { code: rec.room.code, title: rec.room.title, state: rec.room.state });
  });

  router.post('/api/rooms/:code/join', async ({ req, res, params }) => {
    const rec = roomOr404(req, params.code);
    const body = await readJson(req);
    const r = await manager.join(rec.room.code, body.name, body.className);
    if (!r.ok) failWith(r.reason);
    json(res, 200, { playerId: r.playerId, rejoined: !!r.rejoined });
  });

  router.post('/api/rooms/:code/answer', async ({ req, res, params }) => {
    roomOr404(req, params.code);
    const body = await readJson(req);
    const r = await manager.answer(params.code, String(body.playerId || ''), body.choice);
    if (!r.ok) failWith(r.reason);
    json(res, 200, { ok: true });          // cố ý không cho biết đúng hay sai
  });

  router.get('/api/rooms/:code/events', async ({ req, res, params, query }) => {
    const rec = roomOr404(req, params.code);
    const pid = String(query.get('player') || '');
    if (!rec.room.hasPlayer(pid)) failWith('unknown_player');
    openSse(req, res, rec, { pid, host: false });
  });

  router.get('/api/qr.svg', async ({ res, query }) => {
    const text = String(query.get('text') || '');
    if (text.length === 0 || text.length > 200 || !/^https?:\/\//.test(text)) throw new HttpError(400, 'bad_text', 'Nội dung QR không hợp lệ.');
    send(res, 200, Buffer.from(qrSvg(text), 'utf8'), 'image/svg+xml', { 'Cache-Control': 'public, max-age=3600' });
  });

  // ───────────── Đăng nhập giáo viên ─────────────

  router.post('/api/admin/login', async ({ req, res }) => {
    auth.requireSameOrigin(req);
    const ip = clientIp(req, cfg);
    auth.throttleCheck(ip);
    const body = await readJson(req, 4096);
    if (!auth.checkPassword(body.password)) {
      auth.throttleFail(ip);
      throw new HttpError(401, 'bad_password', 'Mật khẩu không đúng.');
    }
    auth.throttleOk(ip);
    json(res, 200, { ok: true }, { 'Set-Cookie': auth.issue(req) });
  });

  router.post('/api/admin/logout', async ({ req, res }) => {
    auth.requireSameOrigin(req);
    json(res, 200, { ok: true }, { 'Set-Cookie': auth.clear(req) });
  });

  router.get('/api/admin/me', async ({ req, res }) => {
    json(res, 200, { admin: auth.isAdmin(req), store: store.kind });
  });

  // ───────────── Ngân hàng câu hỏi ─────────────

  router.get('/api/admin/questions', admin(async ({ res, query }) => {
    const gameCode = query.get('game') || undefined;
    json(res, 200, { questions: await store.listQuestions({ gameCode }) });
  }));

  router.post('/api/admin/questions/import', admin(async ({ req, res, query }) => {
    const mode = query.get('mode') === 'replace' ? 'replace' : 'append';
    if (mode === 'replace' && req.headers['x-confirm'] !== 'replace') throw new HttpError(400, 'need_confirm', 'Thay thế toàn bộ cần xác nhận.');
    const buf = await readBody(req, MAX_XLSX);
    const r = await importQuestions(buf, store, { mode });
    if (!r.ok) return json(res, 422, { ok: false, inserted: 0, messages: r.messages, truncated: r.truncated, errors: r.errors });
    json(res, 200, { ok: true, mode, inserted: r.inserted, summary: r.summary });
  }));

  router.del('/api/admin/questions', admin(async ({ req, res, query }) => {
    if (req.headers['x-confirm'] !== 'delete') throw new HttpError(400, 'need_confirm', 'Xoá câu hỏi cần xác nhận.');
    const gameCode = query.get('game');
    const all = query.get('all') === '1';
    if (!all && !/^G\d{1,2}$/.test(gameCode || '')) throw new HttpError(400, 'bad_request', 'Cần ?game=Gx hoặc ?all=1.');
    json(res, 200, { ok: true, deleted: await store.deleteQuestions({ gameCode, all }) });
  }));

  router.get('/api/admin/questions/export.xlsx', admin(async ({ res }) => {
    const list = await store.listQuestions();
    if (!list.length) throw new HttpError(409, 'empty_bank', 'Ngân hàng câu hỏi đang trống.');
    let buf;
    try { buf = writeQuestions(list.map(pick)); } catch (e) { throw new HttpError(500, 'export_failed', e.message); }
    send(res, 200, buf, XLSX_TYPE, { 'Content-Disposition': `attachment; filename="ngan-hang-cau-hoi-${asciiDate()}.xlsx"` });
  }));

  router.get('/api/admin/questions/template.xlsx', admin(async ({ res }) => {
    send(res, 200, createTemplate(), XLSX_TYPE, { 'Content-Disposition': 'attachment; filename="mau-ngan-hang-cau-hoi.xlsx"' });
  }));

  // ───────────── Phòng chơi (giáo viên) ─────────────

  router.post('/api/admin/rooms', admin(async ({ req, res }) => {
    const body = await readJson(req);
    const codes = Array.isArray(body.gameCodes) ? [...new Set(body.gameCodes.map(String))] : [];
    if (codes.length < 1 || codes.length > 10 || codes.some((c) => !/^G\d{1,2}$/.test(c))) throw new HttpError(400, 'bad_games', 'Hãy chọn từ 1 đến 10 trò chơi hợp lệ.');
    const perGame = body.perGame == null || body.perGame === '' ? 0 : Number(body.perGame);
    if (!Number.isInteger(perGame) || perGame < 0 || perGame > 200) throw new HttpError(400, 'bad_per_game', 'Số câu mỗi trò phải từ 1 đến 200 (hoặc để trống để lấy tất cả).');
    const sec = body.seconds || {};
    const timeByLevel = {};
    for (const [key, level, def] of [['nb', 'Nhận biết', 20], ['th', 'Thông hiểu', 30], ['vd', 'Vận dụng', 45]]) {
      const s = sec[key] == null || sec[key] === '' ? def : Number(sec[key]);
      if (!Number.isInteger(s) || s < 5 || s > 300) throw new HttpError(400, 'bad_seconds', 'Thời gian mỗi câu phải từ 5 đến 300 giây.');
      timeByLevel[level] = s * 1000;
    }
    const questions = [];
    for (const code of codes) {
      const list = await store.listQuestions({ gameCode: code });
      if (!list.length) throw new HttpError(409, 'empty_game', `Trò chơi ${code} chưa có câu hỏi nào.`);
      questions.push(...selectQuestions(list, perGame).map(pick));
    }
    if (questions.length > MAX_ROOM_QUESTIONS) throw new HttpError(400, 'too_many_questions', `Tối đa ${MAX_ROOM_QUESTIONS} câu mỗi phòng (đang chọn ${questions.length}).`);
    const names = codes.map((c) => (games.find((g) => g.code === c) || { name: c }).name);
    const title = cleanText(body.title).slice(0, 60) || names.join(' + ');
    const r = await manager.create({ title, gameCodes: codes, questions, timeByLevel, autoClose: body.autoClose !== false });
    if (!r.ok) failWith(r.reason);
    json(res, 201, { code: r.code, joinUrl: `${baseUrl(req, cfg)}/play.html?code=${r.code}` });
  }));

  router.get('/api/admin/rooms', admin(async ({ res }) => json(res, 200, { rooms: manager.list() })));

  router.get('/api/admin/rooms/:code', admin(async ({ req, res, params }) => {
    const rec = manager.get(params.code);
    if (!rec) failWith('not_found');
    json(res, 200, { code: rec.room.code, title: rec.room.title, joinUrl: `${baseUrl(req, cfg)}/play.html?code=${rec.room.code}`, view: rec.room.buildViews().forHost() });
  }));

  router.post('/api/admin/rooms/:code/action', admin(async ({ req, res, params }) => {
    const body = await readJson(req);
    const r = await manager.control(params.code, String(body.action || ''), body);
    if (!r.ok) failWith(r.reason);
    json(res, 200, { ok: true, state: r.state });
  }));

  router.del('/api/admin/rooms/:code', admin(async ({ res, params }) => {
    const r = await manager.remove(params.code);
    if (!r.ok) failWith(r.reason);
    json(res, 200, { ok: true });
  }));

  router.get('/api/admin/rooms/:code/events', admin(async ({ req, res, params }) => {
    const rec = manager.get(params.code);
    if (!rec) failWith('not_found');
    openSse(req, res, rec, { pid: null, host: true });
  }));

  router.get('/api/admin/rooms/:code/results.xlsx', admin(async ({ res, params }) => {
    const rec = manager.get(params.code);
    if (!rec) failWith('not_found');
    const rows = [['Hạng', 'Họ và tên', 'Lớp', 'Điểm', 'Số câu đúng', 'Tổng thời gian trả lời đúng (giây)']];
    for (const p of rec.room.leaderboard()) rows.push([p.rank, p.name, p.className, p.score, p.correctCount, Math.round(p.correctTimeMs / 100) / 10]);
    const buf = buildXlsx(rows, { sheetName: 'Kết quả', colWidths: [8, 32, 12, 10, 14, 28] });
    send(res, 200, buf, XLSX_TYPE, { 'Content-Disposition': `attachment; filename="ket-qua-phong-${params.code}.xlsx"` });
  }));

  // ───────────── Sao lưu – khôi phục ─────────────

  router.get('/api/admin/backup', admin(async ({ res }) => {
    await Promise.all([...manager.rooms.values()].map((r) => r.saving));    // đảm bảo bản lưu phòng mới nhất đã vào CSDL
    for (const rec of manager.rooms.values()) await manager._persist(rec, true);
    const b = await createBackup(store);
    const buf = Buffer.from(JSON.stringify(b), 'utf8');
    send(res, 200, buf, 'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="pta-sao-luu-${asciiDate()}.json"` });
  }));

  router.post('/api/admin/restore', admin(async ({ req, res }) => {
    if (req.headers['x-confirm'] !== 'restore') throw new HttpError(400, 'need_confirm', 'Khôi phục cần xác nhận.');
    const buf = await readBody(req, MAX_BACKUP);
    const r = await restoreBackup(store, buf);
    if (!r.ok) return json(res, 422, { ok: false, errors: r.errors });
    const loaded = await manager.load();      // dựng lại các phòng từ dữ liệu vừa khôi phục
    json(res, 200, { ok: true, counts: r.counts, roomsLoaded: loaded });
  }));
}

module.exports = { registerRoutes };
