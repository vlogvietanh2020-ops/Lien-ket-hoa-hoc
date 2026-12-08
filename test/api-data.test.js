'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, http, login } = require('./helpers-server');
const { writeQuestions, buildXlsx, COLUMNS, createTemplate, parseXlsx } = require('../src/xlsx');
const { loadQuestions } = require('./helpers');

let ctx; let base; let cookie;
before(async () => { ctx = await startApp(); base = ctx.base; cookie = await login(base); });
after(async () => { await ctx.app.close(); });

const count = async () => (await http(base, '/api/admin/questions', { cookie })).data;
const post = (p, raw, headers = {}) => http(base, p, { method: 'POST', cookie, raw, headers: { 'content-type': 'application/octet-stream', ...headers } });
const pick = (q) => Object.fromEntries(['game_code', 'lesson', 'level', 'content', 'option_a', 'option_b', 'option_c', 'option_d', 'correct', 'explanation'].map((k) => [k, q[k]]));

describe('ngân hàng câu hỏi qua API', () => {
  it('khởi đầu: tự nạp 120 câu từ data/questions.json vào kho trống', async () => {
    const r = await http(base, '/api/games');
    assert.equal(r.data.games.length, 5);
    assert.ok(r.data.games.every((g) => g.questionCount === 24));
  });

  it('nhập Excel có lỗi: trả 422 kèm vị trí hàng/cột và KHÔNG ghi gì', async () => {
    const before = JSON.stringify((await http(base, '/api/games')).data);
    const bad = loadQuestions().slice(0, 5).map(pick);
    bad[1].correct = 'E'; bad[3].option_b = '';
    const file = buildXlsx([COLUMNS.slice(), ...bad.map((q) => COLUMNS.map((c) => q[c]))], {});
    const r = await post('/api/admin/questions/import?mode=append', file);
    assert.equal(r.status, 422);
    assert.equal(r.data.inserted, 0);
    assert.ok(r.data.errors.length >= 2);
    assert.ok(r.data.errors.every((e) => e.row && e.column));
    assert.equal(JSON.stringify((await http(base, '/api/games')).data), before);
  });

  it('tệp không phải .xlsx bị từ chối 422/400 và không ghi gì', async () => {
    const before = JSON.stringify((await http(base, '/api/games')).data);
    const r = await post('/api/admin/questions/import?mode=append', Buffer.from('đây không phải excel'));
    assert.ok([400, 422].includes(r.status), String(r.status));
    assert.equal(JSON.stringify((await http(base, '/api/games')).data), before);
  });

  it('nhập thêm trùng nội dung bị chặn; thay thế cần X-Confirm', async () => {
    const dup = writeQuestions(loadQuestions().slice(0, 2).map(pick));
    const r = await post('/api/admin/questions/import?mode=append', dup);
    assert.equal(r.status, 422);
    const need = await post('/api/admin/questions/import?mode=replace', dup);
    assert.equal(need.status, 400); assert.equal(need.data.error, 'need_confirm');
    assert.ok((await http(base, '/api/games')).data.games.every((g) => g.questionCount === 24));
  });

  it('mẫu .xlsx tải về nhập lại được (thay thế), rồi khôi phục bằng sao lưu', async () => {
    const backup = await http(base, '/api/admin/backup', { cookie });
    assert.equal(backup.status, 200);
    const text = JSON.stringify(backup.data);
    const rep = await post('/api/admin/questions/import?mode=replace', createTemplate(), { 'x-confirm': 'replace' });
    assert.equal(rep.status, 200);
    assert.equal((await http(base, '/api/games')).data.games.reduce((s, g) => s + g.questionCount, 0), 3);

    const noConfirm = await post('/api/admin/restore', Buffer.from(text));
    assert.equal(noConfirm.status, 400);
    const ok = await post('/api/admin/restore', Buffer.from(text), { 'x-confirm': 'restore' });
    assert.equal(ok.status, 200); assert.equal(ok.data.counts.questions, 120);
    assert.equal((await http(base, '/api/games')).data.games.reduce((s, g) => s + g.questionCount, 0), 120);
  });

  it('sao lưu bị sửa (checksum sai), sai định dạng, câu hỏi sai: 422 và dữ liệu giữ nguyên', async () => {
    const doc = (await http(base, '/api/admin/backup', { cookie })).data;
    const tamper = JSON.parse(JSON.stringify(doc)); tamper.data.questions[0].content += ' (đã sửa)';
    const badQ = JSON.parse(JSON.stringify(doc)); badQ.data.questions[0].correct = 'Z';
    const wrongFmt = { ...doc, format: 'khac' };
    for (const d of [tamper, badQ, wrongFmt]) {
      const r = await post('/api/admin/restore', Buffer.from(JSON.stringify(d)), { 'x-confirm': 'restore' });
      assert.equal(r.status, 422);
      assert.equal((await http(base, '/api/games')).data.games.reduce((s, g) => s + g.questionCount, 0), 120);
    }
    assert.equal((await post('/api/admin/restore', Buffer.from('không phải json'), { 'x-confirm': 'restore' })).status, 422);
  });

  it('sao lưu chứa phòng đang chơi; khôi phục dựng lại phòng', async () => {
    const c = (await http(base, '/api/admin/rooms', { method: 'POST', cookie, body: { gameCodes: ['G2'], perGame: 3 } })).data.code;
    await http(base, `/api/rooms/${c}/join`, { method: 'POST', body: { name: 'Giữ lại', className: '10A' } });
    await new Promise((r) => setTimeout(r, 50));
    const bk = (await http(base, '/api/admin/backup', { cookie })).data;
    const text = JSON.stringify(bk);
    assert.ok(bk.data.rooms.some((r) => r.code === c));
    await http(base, `/api/admin/rooms/${c}`, { method: 'DELETE', cookie });
    assert.equal((await http(base, `/api/rooms/${c}/info`)).status, 404);
    const r = await post('/api/admin/restore', Buffer.from(text), { 'x-confirm': 'restore' });
    assert.equal(r.status, 200);
    assert.equal((await http(base, `/api/rooms/${c}/info`)).status, 200);
    assert.equal(ctx.app.manager.get(c).room.playerCount, 1);
  });

  it('xuất Excel ngân hàng đọc lại được và đủ 120 câu; xoá cần xác nhận', async () => {
    const x = await http(base, '/api/admin/questions/export.xlsx', { cookie });
    assert.equal(x.status, 200);
    assert.equal(parseXlsx(x.data).rows.length, 121);
    assert.equal((await http(base, '/api/admin/questions?all=1', { method: 'DELETE', cookie })).status, 400);
    assert.equal((await http(base, '/api/admin/questions?game=G5', { method: 'DELETE', cookie, headers: { 'x-confirm': 'delete' } })).status, 200);
    assert.equal((await http(base, '/api/games')).data.games.find((g) => g.code === 'G5').questionCount, 0);
  });
});
