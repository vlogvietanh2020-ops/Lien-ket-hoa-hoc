'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Room } = require('../src/game/room');
const { mulberry32 } = require('../src/game/shuffle');
const { loadQuestions, makeClock, displayedCorrectKey } = require('./helpers');

const QUESTION_MS = 20000;

describe('phòng chơi có nhiều học sinh giả lập', () => {
  it('200 học sinh, 10 câu: điểm, số câu đúng, thời gian và bảng xếp hạng đều khớp tính độc lập', () => {
    const questions = loadQuestions().slice(0, 10);
    const clock = makeClock();
    const room = new Room({ code: 'LOAD01', questions, clock, questionMs: QUESTION_MS });
    const rng = mulberry32(20261206);
    const N = 200;

    // Học sinh vào phòng
    const students = [];
    for (let i = 0; i < N; i++) {
      const r = room.join(`HS ${String(i + 1).padStart(3, '0')}`);
      assert.equal(r.ok, true);
      students.push({ id: r.playerId, score: 0, correct: 0, time: 0 });
    }
    assert.equal(new Set(students.map((s) => s.id)).size, N, 'mã người chơi phải khác nhau');
    assert.equal(room.playerCount, N);

    for (let qi = 0; qi < questions.length; qi++) {
      const open = room.openNext();
      assert.equal(open.ok, true);
      const view = room.publicView();
      const t0 = clock.now();
      const correctKey = displayedCorrectKey(questions[qi], view);
      const json = JSON.stringify(view);
      assert.ok(!json.includes(questions[qi].explanation), 'lộ lời giải khi câu đang mở');
      assert.equal(view.correct, undefined);

      // Mỗi học sinh: 80% trả lời, 60% trong số đó chọn đúng, thời điểm ngẫu nhiên
      const plan = [];
      for (const s of students) {
        if (rng() < 0.8) {
          const elapsed = Math.floor(rng() * QUESTION_MS);   // 0 … 19 999 ms
          const wantsCorrect = rng() < 0.6;
          const choice = wantsCorrect ? correctKey : ['A', 'B', 'C', 'D'].filter((k) => k !== correctKey)[Math.floor(rng() * 3)];
          plan.push({ s, elapsed, choice, again: rng() < 0.1 });
        }
      }
      plan.sort((x, y) => x.elapsed - y.elapsed);

      const dist = { A: 0, B: 0, C: 0, D: 0 };
      for (const p of plan) {
        clock.set(t0 + p.elapsed);
        assert.deepEqual(room.submitAnswer(p.s.id, p.choice), { ok: true });
        dist[p.choice] += 1;
        if (p.again) assert.equal(room.submitAnswer(p.s.id, correctKey).reason, 'already_answered');
        if (p.choice === correctKey) {
          p.s.score += { 'Nhận biết': 10, 'Thông hiểu': 20, 'Vận dụng': 30 }[questions[qi].level];
          p.s.correct += 1;
          p.s.time += p.elapsed;
        }
      }
      assert.equal(room.answeredCount, plan.length);

      // Hết giờ: người chưa trả lời bị từ chối
      clock.set(t0 + QUESTION_MS + 1);
      const silent = students.find((s) => !room.hasAnswered(s.id));
      if (silent) assert.equal(room.submitAnswer(silent.id, 'A').reason, 'too_late');
      const closed = room.close();
      assert.equal(closed.ok, true);
      assert.deepEqual(closed.distribution, dist);
      assert.equal(closed.answered, plan.length);
      assert.equal(room.publicView().correct, correctKey);

      clock.advance(1000);
    }

    assert.deepEqual(room.openNext(), { ok: true, finished: true });
    assert.equal(room.state, 'finished');

    // Bảng xếp hạng
    const board = room.leaderboard();
    assert.equal(board.length, N, 'không ai bị loại');
    const byId = new Map(board.map((p) => [p.id, p]));
    for (const s of students) {
      const p = byId.get(s.id);
      assert.equal(p.score, s.score);
      assert.equal(p.correctCount, s.correct);
      assert.equal(p.correctTimeMs, s.time);
      assert.ok(p.score >= 0);
    }
    const better = (x, y) => x.score !== y.score ? x.score > y.score
      : x.correct !== y.correct ? x.correct > y.correct : x.time < y.time;
    for (const s of students) {
      const expectedRank = 1 + students.filter((o) => better(o, s)).length;
      assert.equal(byId.get(s.id).rank, expectedRank, 'sai hạng');
    }
    for (let i = 1; i < board.length; i++) assert.ok(board[i].rank >= board[i - 1].rank);
    assert.equal(board[0].rank, 1);
  });

  it('cùng điểm và số câu đúng: trả lời đúng sớm hơn xếp trên; cùng thời điểm thì đồng hạng', () => {
    const questions = loadQuestions().slice(0, 1);
    const clock = makeClock();
    const room = new Room({ code: 'TIE01', questions, clock, questionMs: QUESTION_MS });
    const ids = ['Nhanh', 'Chậm', 'Song sinh A', 'Song sinh B'].map((n) => room.join(n).playerId);
    room.openNext();
    const key = displayedCorrectKey(questions[0], room.publicView());
    const t0 = clock.now();
    clock.set(t0 + 2000); room.submitAnswer(ids[0], key);
    clock.set(t0 + 9000); room.submitAnswer(ids[1], key);
    clock.set(t0 + 5000); room.submitAnswer(ids[2], key);
    room.submitAnswer(ids[3], key);                             // cùng mili-giây với "Song sinh A"
    clock.set(t0 + 20001);
    room.close();
    const board = room.leaderboard();
    const rank = Object.fromEntries(board.map((p) => [p.name, p.rank]));
    assert.deepEqual(rank, { Nhanh: 1, 'Song sinh A': 2, 'Song sinh B': 2, 'Chậm': 4 });
    const score = Object.fromEntries(board.map((p) => [p.name, p.score]));
    assert.ok(Object.values(score).every((s) => s === 10), 'tốc độ không cộng điểm: cả bốn em đều 10 điểm');
  });

  it('mọi thiết bị thấy cùng một thứ tự phương án trong cùng một câu; phòng khác mã thì có thể khác', () => {
    const questions = loadQuestions().slice(0, 12);
    const mk = (code) => {
      const room = new Room({ code, questions, clock: makeClock() });
      const orders = [];
      for (let i = 0; i < questions.length; i++) {
        room.openNext();
        const v1 = JSON.stringify(room.publicView().options);
        const v2 = JSON.stringify(room.publicView().options);   // "thiết bị thứ hai"
        assert.equal(v1, v2);
        orders.push(v1);
        room.close();
      }
      return orders;
    };
    const a1 = mk('PHONG-A');
    const a2 = mk('PHONG-A');            // khởi động lại phòng cùng mã: cùng thứ tự
    const b = mk('PHONG-B');
    assert.deepEqual(a1, a2);
    assert.notDeepEqual(a1, b);
  });

  it('tên: trống, quá dài, trùng (không phân biệt hoa thường) bị từ chối; khoảng trắng thừa được chuẩn hoá', () => {
    const room = new Room({ code: 'NAME01', questions: loadQuestions().slice(0, 1), clock: makeClock() });
    assert.equal(room.join('   ').reason, 'empty_name');
    assert.equal(room.join(null).reason, 'empty_name');
    assert.equal(room.join('x'.repeat(31)).reason, 'name_too_long');
    const ok = room.join('  Nguyễn   Minh  ');
    assert.equal(ok.ok, true);
    assert.equal(ok.name, 'Nguyễn Minh');
    assert.equal(room.join('nguyễn minh').reason, 'name_taken');
    assert.equal(room.playerCount, 1);
  });

  it('học sinh vào muộn giữa chừng vẫn tham gia được và bắt đầu từ 0 điểm; vào sau khi kết thúc bị từ chối', () => {
    const questions = loadQuestions().slice(0, 2);
    const clock = makeClock();
    const room = new Room({ code: 'LATE01', questions, clock });
    const a = room.join('Sớm').playerId;
    room.openNext();
    const key = displayedCorrectKey(questions[0], room.publicView());
    room.submitAnswer(a, key);
    room.close();
    const late = room.join('Muộn');
    assert.equal(late.ok, true);
    room.openNext(); room.close();
    room.openNext();                                             // hết câu → finished
    assert.equal(room.state, 'finished');
    assert.equal(room.join('Quá muộn').reason, 'room_finished');
    const board = room.leaderboard();
    assert.equal(board.find((p) => p.name === 'Muộn').score, 0);
    assert.equal(board.length, 2);
  });
});
