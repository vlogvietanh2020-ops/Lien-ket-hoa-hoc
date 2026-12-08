'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Room } = require('../src/game/room');
const { loadQuestions, makeClock, displayedCorrectKey } = require('./helpers');

const QUESTIONS = loadQuestions().slice(0, 5);

function setup() {
  const clock = makeClock();
  const room = new Room({ code: 'T001', questions: QUESTIONS, clock, questionMs: 20000 });
  const a = room.join('An').playerId;
  const b = room.join('Bình').playerId;
  return { clock, room, a, b };
}

describe('chặn gửi đáp án hai lần', () => {
  it('lần gửi thứ hai bị từ chối, dù cùng hay khác lựa chọn; đáp án đầu được giữ', () => {
    const { room, a } = setup();
    room.openNext();
    const correct = displayedCorrectKey(QUESTIONS[0], room.publicView());
    const wrong = ['A', 'B', 'C', 'D'].find((k) => k !== correct);

    assert.deepEqual(room.submitAnswer(a, wrong), { ok: true });
    assert.deepEqual(room.submitAnswer(a, wrong), { ok: false, reason: 'already_answered' });
    assert.deepEqual(room.submitAnswer(a, correct), { ok: false, reason: 'already_answered' });   // đổi ý cũng không được

    const res = room.close();
    assert.equal(res.answered, 1);
    assert.equal(res.distribution[wrong], 1);
    assert.equal(res.distribution[correct], 0);
    const me = room.leaderboard().find((p) => p.id === a);
    assert.equal(me.score, 0, 'đáp án đầu (sai) phải được giữ, lần "đổi sang đúng" không được tính');
    assert.equal(me.correctCount, 0);
  });

  it('gửi lại đúng đáp án đúng lần hai cũng không cộng điểm hai lần', () => {
    const { room, clock, a } = setup();
    room.openNext();
    const correct = displayedCorrectKey(QUESTIONS[0], room.publicView());
    clock.advance(1000);
    assert.equal(room.submitAnswer(a, correct).ok, true);
    for (let i = 0; i < 10; i++) assert.equal(room.submitAnswer(a, correct).reason, 'already_answered');
    room.close();
    const me = room.leaderboard().find((p) => p.id === a);
    assert.equal(me.correctCount, 1);
    assert.equal(QUESTIONS[0].level, 'Nhận biết');
    assert.equal(me.score, 10, 'Nhận biết = 10 điểm, không phụ thuộc tốc độ');
  });

  it('điểm theo mức độ: Nhận biết 10, Thông hiểu 20, Vận dụng 30; trả lời nhanh hay chậm điểm như nhau', () => {
    const bank = loadQuestions();
    const pick = (lv) => bank.find((q) => q.level === lv);
    const qs = ['Nhận biết', 'Thông hiểu', 'Vận dụng'].map(pick);
    const clock = makeClock();
    const room = new Room({ code: 'PTS001', questions: qs, clock, questionMs: 20000 });
    const fast = room.join('Nhanh').playerId;
    const slow = room.join('Chậm').playerId;
    for (let i = 0; i < 3; i++) {
      room.openNext();
      const key = displayedCorrectKey(qs[i], room.publicView());
      clock.advance(100);   room.submitAnswer(fast, key);
      clock.advance(15000); room.submitAnswer(slow, key);
      room.close();
    }
    const board = Object.fromEntries(room.leaderboard().map((p) => [p.name, p]));
    assert.equal(board['Nhanh'].score, 60);
    assert.equal(board['Chậm'].score, 60);
    assert.equal(board['Nhanh'].rank, 1, 'bằng điểm, bằng số câu đúng: thời gian đúng ít hơn xếp trên');
    assert.equal(board['Chậm'].rank, 2);
  });

  it('50 yêu cầu gửi đồng thời của cùng một học sinh: chỉ một yêu cầu thành công', async () => {
    const { room, a } = setup();
    room.openNext();
    const keys = ['A', 'B', 'C', 'D'];
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => Promise.resolve().then(() => room.submitAnswer(a, keys[i % 4]))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(results.filter((r) => r.reason === 'already_answered').length, 49);
    assert.equal(room.answeredCount, 1);
  });

  it('khóa theo từng câu: sang câu kế tiếp học sinh được gửi lại', () => {
    const { room, a } = setup();
    room.openNext();
    assert.equal(room.submitAnswer(a, 'A').ok, true);
    room.close();
    room.openNext();
    assert.equal(room.hasAnswered(a), false);
    assert.equal(room.submitAnswer(a, 'B').ok, true);
    assert.equal(room.submitAnswer(a, 'B').reason, 'already_answered');
  });

  it('học sinh khác nhau không ảnh hưởng nhau', () => {
    const { room, a, b } = setup();
    room.openNext();
    assert.equal(room.submitAnswer(a, 'A').ok, true);
    assert.equal(room.submitAnswer(b, 'A').ok, true);
    assert.equal(room.answeredCount, 2);
  });

  it('lựa chọn không hợp lệ bị từ chối và KHÔNG làm mất lượt gửi', () => {
    const { room, a } = setup();
    room.openNext();
    for (const bad of ['E', '', 'a', 'AB', null, undefined, 1, {}, ['A']]) {
      assert.equal(room.submitAnswer(a, bad).reason, 'bad_choice', `đã chấp nhận ${JSON.stringify(bad)}`);
    }
    assert.equal(room.hasAnswered(a), false);
    assert.equal(room.submitAnswer(a, 'C').ok, true);
  });

  it('gửi trước khi mở câu, sau khi đóng, hoặc cho người chơi không tồn tại đều bị từ chối', () => {
    const { room, a } = setup();
    assert.equal(room.submitAnswer(a, 'A').reason, 'not_open');         // phòng chờ
    room.openNext();
    assert.equal(room.submitAnswer('khong-ton-tai', 'A').reason, 'unknown_player');
    room.close();
    assert.equal(room.submitAnswer(a, 'A').reason, 'not_open');         // đã đóng
  });

  it('máy chủ quyết định giờ: gửi sau hạn bị từ chối, đúng hạn chót thì còn được nhận', () => {
    const { room, clock, a, b } = setup();
    room.openNext();
    clock.advance(20000);                                               // đúng hạn chót
    assert.equal(room.submitAnswer(a, 'A').ok, true);
    clock.advance(1);                                                   // quá 1 ms
    assert.equal(room.submitAnswer(b, 'A').reason, 'too_late');
    assert.equal(room.answeredCount, 1);
  });

  it('tickIfExpired chỉ đóng câu khi đã quá hạn', () => {
    const { room, clock } = setup();
    room.openNext();
    assert.equal(room.tickIfExpired().ok, false);
    assert.equal(room.state, 'open');
    clock.advance(20001);
    assert.equal(room.tickIfExpired().ok, true);
    assert.equal(room.state, 'closed');
    assert.equal(room.close().reason, 'not_open');                      // đóng hai lần không tính điểm hai lần
  });

  it('trả lời sai hoặc bỏ trống: 0 điểm, không trừ điểm, không bị loại', () => {
    const { room, a, b } = setup();
    room.openNext();
    const correct = displayedCorrectKey(QUESTIONS[0], room.publicView());
    const wrong = ['A', 'B', 'C', 'D'].find((k) => k !== correct);
    room.submitAnswer(a, wrong);                                        // b bỏ trống
    room.close();
    const board = room.leaderboard();
    assert.equal(board.length, 2);
    assert.ok(board.every((p) => p.score === 0 && p.rank === 1));
  });
});

describe('không lộ đáp án khi câu đang mở', () => {
  it('phản hồi gửi đáp án không cho biết đúng/sai', () => {
    const { room, a } = setup();
    room.openNext();
    const res = room.submitAnswer(a, 'A');
    assert.deepEqual(Object.keys(res), ['ok']);
  });

  it('dữ liệu công khai khi câu đang mở không có correct, explanation, distribution', () => {
    const { room, a } = setup();
    room.openNext();
    room.submitAnswer(a, 'A');
    const view = room.publicView();
    const json = JSON.stringify(view);
    assert.equal(view.correct, undefined);
    assert.equal(view.explanation, undefined);
    assert.equal(view.distribution, undefined);
    assert.ok(!json.includes('"correct"') && !json.includes('"explanation"'));
    assert.ok(!json.includes(QUESTIONS[0].explanation));
    assert.deepEqual(Object.keys(view.options), ['A', 'B', 'C', 'D']);
  });

  it('sau khi đóng câu mới công bố đáp án đúng và lời giải', () => {
    const { room } = setup();
    room.openNext();
    room.close();
    const view = room.publicView();
    assert.equal(view.correct, displayedCorrectKey(QUESTIONS[0], view));
    assert.equal(view.explanation, QUESTIONS[0].explanation);
    assert.ok(view.distribution);
  });
});
