'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { shuffleOptions, seededRng, mulberry32, KEYS } = require('../src/game/shuffle');
const { loadQuestions } = require('./helpers');

const ALL = loadQuestions();
const optionsOf = (q) => KEYS.map((k) => q['option_' + k.toLowerCase()]);
const correctText = (q) => q['option_' + q.correct.toLowerCase()];

describe('xáo trộn phương án', () => {
  it('ngân hàng có đủ 120 câu để kiểm tra', () => {
    assert.equal(ALL.length, 120);
  });

  it('mọi câu, 50 hạt giống: bốn phương án là hoán vị và đáp án đúng vẫn cùng văn bản', () => {
    for (const q of ALL) {
      for (let s = 0; s < 50; s++) {
        const out = shuffleOptions(q, seededRng(`seed-${s}`));
        assert.deepEqual(optionsOf(out).slice().sort(), optionsOf(q).slice().sort(), 'phương án không còn là hoán vị');
        assert.equal(correctText(out), correctText(q), `đáp án đúng bị lệch: ${q.game_code} ${q.content.slice(0, 40)}`);
        assert.ok(KEYS.includes(out.correct));
      }
    }
  });

  it('các trường khác của câu hỏi giữ nguyên', () => {
    const q = ALL[10];
    const out = shuffleOptions(q, seededRng('x'));
    for (const f of ['game_code', 'lesson', 'level', 'content', 'explanation']) assert.equal(out[f], q[f]);
  });

  it('không làm thay đổi câu hỏi gốc', () => {
    const q = structuredClone(ALL[3]);
    const before = JSON.stringify(q);
    shuffleOptions(q, seededRng('y'));
    assert.equal(JSON.stringify(q), before);
  });

  it('cùng hạt giống thì cùng thứ tự (khôi phục sau khi máy chủ khởi động lại)', () => {
    for (const q of ALL.slice(0, 30)) {
      const a = shuffleOptions(q, seededRng('ROOM1:4'));
      const b = shuffleOptions(q, seededRng('ROOM1:4'));
      assert.deepEqual(a, b);
    }
  });

  it('khác hạt giống thì có thay đổi thứ tự', () => {
    const q = ALL[0];
    const seen = new Set();
    for (let s = 0; s < 30; s++) seen.add(optionsOf(shuffleOptions(q, seededRng(`k${s}`))).join('|'));
    assert.ok(seen.size > 5, `chỉ có ${seen.size} thứ tự khác nhau`);
  });

  it('đủ 24 hoán vị có thể xuất hiện và vị trí đáp án đúng tương đối đều (4000 lần)', () => {
    const q = ALL[0];
    const rng = mulberry32(99);
    const perms = new Set();
    const pos = { A: 0, B: 0, C: 0, D: 0 };
    for (let i = 0; i < 4000; i++) {
      const out = shuffleOptions(q, rng);
      perms.add(optionsOf(out).join('|'));
      pos[out.correct] += 1;
    }
    assert.equal(perms.size, 24);
    for (const k of KEYS) assert.ok(pos[k] > 800 && pos[k] < 1200, `vị trí ${k}: ${pos[k]} lần`);
  });

  it('giá trị cực biên của bộ sinh số vẫn cho kết quả hợp lệ', () => {
    for (const v of [0, 0.5, 0.9999999999]) {
      const out = shuffleOptions(ALL[5], () => v);
      assert.deepEqual(optionsOf(out).slice().sort(), optionsOf(ALL[5]).slice().sort());
      assert.equal(correctText(out), correctText(ALL[5]));
    }
  });

  it('đáp án đúng không hợp lệ hoặc thiếu phương án thì báo lỗi', () => {
    assert.throws(() => shuffleOptions({ ...ALL[0], correct: 'E' }), RangeError);
    assert.throws(() => shuffleOptions({ ...ALL[0], correct: undefined }), RangeError);
    assert.throws(() => shuffleOptions({ ...ALL[0], option_c: '' }), TypeError);
  });

  it('không phương án nào nhắc đến chữ cái A/B/C/D (nếu có thì xáo trộn sẽ làm sai nghĩa)', () => {
    // Chữ cái đáp án phải viết hoa và không dính liền chữ cái khác (tránh bắt nhầm "Cả bốn").
    const L = '[ABCD](?![\\p{L}\\p{N}])';
    const re = new RegExp(
      `(?:[Pp]hương án|[Đđ]áp án|[Cc]âu|[Ýý]|[Cc]ả|[Tt]ất cả)\\s+${L}` +
      `|(?<![\\p{L}\\p{N}])${L}\\s*(?:và|,)\\s*${L}\\s+(?:đều|cùng)`,
      'u');
    const bad = ALL.filter((q) => optionsOf(q).some((t) => re.test(t)));
    assert.deepEqual(bad.map((q) => q.content), []);
  });
});
