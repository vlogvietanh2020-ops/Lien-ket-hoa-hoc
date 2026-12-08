'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { qrMatrix, qrSvg, MAX_VERSION } = require('../src/qr');
const { selectQuestions } = require('../src/game/select');
const { mulberry32 } = require('../src/game/shuffle');
const { loadQuestions } = require('./helpers');

describe('mã QR', () => {
  it('ma trận vuông, kích thước đúng 17+4v, mẫu định vị ở ba góc, mô-đun tối cố định', () => {
    for (const t of ['1', 'https://a.vn/play.html?code=123456', 'x'.repeat(100), 'y'.repeat(213)]) {
      const q = qrMatrix(t);
      const m = q.modules;
      const n = q.size;
      assert.equal(n, 17 + 4 * q.version);
      assert.equal((n - 17) % 4, 0); assert.ok((n - 17) / 4 <= MAX_VERSION);
      for (const row of m) assert.equal(row.length, n);
      for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
        for (let i = 0; i < 7; i++) { assert.ok(m[r][c + i] && m[r + 6][c + i] && m[r + i][c] && m[r + i][c + 6]); }
        assert.ok(!m[r + 1][c + 1] && !m[r + 1][c + 5] && m[r + 2][c + 2] && m[r + 3][c + 3]);
      }
      assert.ok(m[n - 8][8], 'mô-đun tối cố định');
    }
  });
  it('quá dài thì báo lỗi; SVG chỉ chứa các thẻ an toàn', () => {
    assert.throws(() => qrMatrix('z'.repeat(214)));
    const svg = qrSvg('<script>alert(1)</script>');
    assert.ok(!/<script/i.test(svg)); assert.match(svg, /^<svg /);
  });
  it('xác định: cùng đầu vào ra cùng ma trận', () => {
    assert.deepEqual(qrMatrix('abc').modules, qrMatrix('abc').modules);
  });
});

describe('chọn câu theo tỉ lệ mức độ', () => {
  const g1 = loadQuestions().filter((q) => q.game_code === 'G1');
  it('n=6 trong 24 câu (9/10/5): đủ 6 câu không trùng, xếp NB→TH→VD', () => {
    const s = selectQuestions(g1, 6, mulberry32(1));
    assert.equal(s.length, 6); assert.equal(new Set(s).size, 6);
    const order = ['Nhận biết', 'Thông hiểu', 'Vận dụng'];
    const idx = s.map((q) => order.indexOf(q.level));
    assert.deepEqual(idx, [...idx].sort());
    assert.ok(idx.includes(0) && idx.includes(1) && idx.includes(2));
  });
  it('mọi n từ 1 đến 24 cho đúng n câu; n ≥ 24 hoặc không hợp lệ lấy hết', () => {
    for (let n = 1; n <= 24; n++) assert.equal(selectQuestions(g1, n, mulberry32(n)).length, n);
    assert.equal(selectQuestions(g1, 99).length, 24);
    assert.equal(selectQuestions(g1, 0).length, 24);
  });
});
