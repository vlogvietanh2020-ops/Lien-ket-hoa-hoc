'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { RoomManager } = require('../src/game/room-manager');
const { MemoryStore } = require('../src/db/store-memory');
const { loadQuestions, makeClock } = require('./helpers');

const quiet = { info() {}, warn() {}, error() {} };
const cfg = { maxRooms: 5, maxPlayers: 50, retentionDays: 30 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = () => loadQuestions().filter((q) => q.game_code === 'G1').slice(0, 3);
const mk = (store, clock) => new RoomManager({ store, config: cfg, clock, log: quiet });

describe('quản lý phòng: hẹn giờ và khôi phục', () => {
  it('máy chủ tự đóng câu khi hết giờ (đồng hồ thật, thời gian ngắn)', async () => {
    const store = new MemoryStore();
    const m = mk(store);
    const { code } = await m.create({ title: 't', gameCodes: ['G1'], questions: qs(), timeByLevel: { 'Nhận biết': 150, 'Thông hiểu': 150, 'Vận dụng': 150 } });
    await m.join(code, 'A', '10A');
    await m.control(code, 'start');
    assert.equal(m.get(code).room.state, 'open');
    await sleep(300);
    assert.equal(m.get(code).room.state, 'closed');
    assert.equal((await store.loadRooms())[0].state, 'closed', 'trạng thái đóng phải được lưu');
    await m.shutdown();
  });

  it('khởi động lại: phòng và điểm được khôi phục từ kho; câu đang mở vẫn đếm tiếp', async () => {
    const store = new MemoryStore();
    const clock = makeClock();
    const m1 = mk(store, clock);
    const { code } = await m1.create({ title: 't', gameCodes: ['G1'], questions: qs() });
    const a = (await m1.join(code, 'An', '10A')).playerId;
    await m1.join(code, 'Bình', '10A');
    await m1.control(code, 'start');
    const room1 = m1.get(code).room;
    const key = room1._current.q.correct;
    assert.equal((await m1.answer(code, a, key)).ok, true);
    await m1.shutdown();

    const m2 = mk(store, clock);
    assert.equal(await m2.load(), 1);
    const r2 = m2.get(code).room;
    assert.equal(r2.state, 'open');
    assert.equal(r2.playerCount, 2);
    assert.equal(r2._current.q.correct, key, 'xáo trộn phương án phải giống hệt sau khi khôi phục');
    assert.equal((await m2.answer(code, a, key)).reason, 'already_answered', 'đã trả lời trước khi khởi động lại');
    await m2.shutdown();
  });

  it('hết giờ trong lúc máy chủ tắt: đóng câu ngay khi nạp lại', async () => {
    const store = new MemoryStore();
    const clock = makeClock();
    const m1 = mk(store, clock);
    const { code } = await m1.create({ title: 't', gameCodes: ['G1'], questions: qs() });
    await m1.join(code, 'An', '');
    await m1.control(code, 'start');
    await m1.shutdown();
    clock.advance(10 * 60 * 1000);
    const m2 = mk(store, clock);
    await m2.load();
    assert.equal(m2.get(code).room.state, 'closed');
    await m2.shutdown();
  });

  it('snapshot hỏng bị bỏ qua, các phòng khác vẫn nạp', async () => {
    const store = new MemoryStore();
    const m1 = mk(store);
    const { code } = await m1.create({ title: 't', gameCodes: ['G1'], questions: qs() });
    await m1.shutdown();
    await store.saveRoom('654321', { v: 1, state: 'open', bậy: true });
    const m2 = mk(store);
    assert.equal(await m2.load(), 1);
    assert.ok(m2.get(code)); assert.equal(m2.get('654321'), null);
    await m2.shutdown();
  });

  it('giới hạn số phòng; dọn phòng quá hạn lưu giữ', async () => {
    const store = new MemoryStore();
    const clock = makeClock(Date.now());
    const m = mk(store, clock);
    for (let i = 0; i < 5; i++) assert.equal((await m.create({ title: 't', gameCodes: ['G1'], questions: qs() })).ok, true);
    assert.equal((await m.create({ title: 't', gameCodes: ['G1'], questions: qs() })).reason, 'too_many_rooms');
    clock.advance(31 * 86400000);
    await m.purgeOld();
    assert.equal(m.list().length, 0);
    await m.shutdown();
  });
});
