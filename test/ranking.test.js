'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { rankPlayers } = require('../src/game/ranking');
const { mulberry32 } = require('../src/game/shuffle');

const P = (id, score, correctCount, correctTimeMs, name = id) => ({ id, name, score, correctCount, correctTimeMs });
const ranks = (list) => Object.fromEntries(list.map((p) => [p.id, p.rank]));

describe('xếp hạng', () => {
  it('xếp theo điểm giảm dần', () => {
    const r = rankPlayers([P('a', 100, 1, 1000), P('b', 300, 3, 1000), P('c', 200, 2, 1000)]);
    assert.deepEqual(r.map((p) => p.id), ['b', 'c', 'a']);
    assert.deepEqual(r.map((p) => p.rank), [1, 2, 3]);
  });

  it('bằng điểm: nhiều câu đúng hơn xếp trên', () => {
    const r = rankPlayers([P('a', 500, 1, 1000), P('b', 500, 2, 9000)]);
    assert.deepEqual(r.map((p) => p.id), ['b', 'a']);
    assert.deepEqual(r.map((p) => p.rank), [1, 2]);
  });

  it('bằng điểm và số câu đúng: tổng thời gian trả lời đúng ít hơn xếp trên', () => {
    const r = rankPlayers([P('a', 500, 2, 8000), P('b', 500, 2, 5000)]);
    assert.deepEqual(r.map((p) => p.id), ['b', 'a']);
    assert.deepEqual(r.map((p) => p.rank), [1, 2]);
  });

  it('bằng cả ba tiêu chí thì đồng hạng, hạng kế tiếp bỏ qua (1, 2, 2, 4)', () => {
    const r = rankPlayers([
      P('a', 900, 3, 4000), P('b', 700, 2, 3000), P('c', 700, 2, 3000), P('d', 100, 1, 500),
    ]);
    assert.deepEqual(ranks(r), { a: 1, b: 2, c: 2, d: 4 });
  });

  it('nhiều nhóm đồng hạng khác nhau', () => {
    const r = rankPlayers([
      P('a', 900, 3, 100), P('b', 900, 3, 100), P('c', 900, 3, 100),
      P('d', 400, 2, 100), P('e', 400, 2, 100), P('f', 0, 0, 0),
    ]);
    assert.deepEqual(ranks(r), { a: 1, b: 1, c: 1, d: 4, e: 4, f: 6 });
  });

  it('tất cả bằng nhau thì đều hạng 1', () => {
    const r = rankPlayers([P('a', 0, 0, 0), P('b', 0, 0, 0), P('c', 0, 0, 0)]);
    assert.deepEqual(r.map((p) => p.rank), [1, 1, 1]);
  });

  it('người 0 điểm vẫn có mặt trong bảng (không loại người chơi)', () => {
    const r = rankPlayers([P('a', 800, 2, 100), P('z', 0, 0, 0)]);
    assert.equal(r.length, 2);
    assert.equal(r[1].id, 'z');
    assert.equal(r[1].rank, 2);
  });

  it('danh sách rỗng trả về danh sách rỗng', () => {
    assert.deepEqual(rankPlayers([]), []);
  });

  it('không làm thay đổi dữ liệu đầu vào', () => {
    const input = [P('a', 1, 1, 1), P('b', 2, 2, 2)];
    const snapshot = JSON.stringify(input);
    rankPlayers(input);
    assert.equal(JSON.stringify(input), snapshot);
    assert.equal(input[0].rank, undefined);
  });

  it('kết quả không phụ thuộc thứ tự đầu vào (50 lần hoán vị ngẫu nhiên)', () => {
    const base = [
      P('a', 900, 3, 4000, 'An'), P('b', 700, 2, 3000, 'Bình'), P('c', 700, 2, 3000, 'Chi'),
      P('d', 100, 1, 500, 'Dũng'), P('e', 100, 1, 500, 'Em'), P('f', 0, 0, 0, 'Phúc'),
    ];
    const expected = rankPlayers(base);
    const rng = mulberry32(2024);
    for (let n = 0; n < 50; n++) {
      const arr = base.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      const r = rankPlayers(arr);
      assert.deepEqual(r.map((p) => p.id), expected.map((p) => p.id));
      assert.deepEqual(r.map((p) => p.rank), expected.map((p) => p.rank));
    }
  });

  it('hạng bằng 1 + số người có kết quả tốt hơn hẳn (đối chiếu vét cạn, 300 người ngẫu nhiên)', () => {
    const rng = mulberry32(7);
    const players = Array.from({ length: 300 }, (_, i) =>
      P(`p${i}`, Math.floor(rng() * 6) * 100, Math.floor(rng() * 3), Math.floor(rng() * 3) * 1000));
    const better = (x, y) => x.score !== y.score ? x.score > y.score
      : x.correctCount !== y.correctCount ? x.correctCount > y.correctCount
        : x.correctTimeMs < y.correctTimeMs;
    const r = rankPlayers(players);
    for (const p of r) {
      const expected = 1 + players.filter((o) => better(o, p)).length;
      assert.equal(p.rank, expected, `sai hạng của ${p.id}`);
    }
    for (let i = 1; i < r.length; i++) assert.ok(r[i].rank >= r[i - 1].rank);
  });

  it('dữ liệu không hợp lệ thì báo lỗi, không đoán', () => {
    assert.throws(() => rankPlayers([P('a', NaN, 0, 0)]), TypeError);
    assert.throws(() => rankPlayers([{ id: 'a', name: 'a', score: 1 }]), TypeError);
    assert.throws(() => rankPlayers([P('a', '10', 0, 0)]), TypeError);
  });
});
