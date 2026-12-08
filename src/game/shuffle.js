'use strict';
/**
 * Xáo trộn thứ tự phương án nhưng luôn giữ đúng đáp án.
 * Dùng bộ sinh số ngẫu nhiên có hạt giống (theo mã phòng + số thứ tự câu) để sau khi máy chủ
 * khởi động lại, mọi thiết bị vẫn thấy cùng một thứ tự.
 */

const KEYS = ['A', 'B', 'C', 'D'];

function hashString(s) {          // FNV-1a 32 bit
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededRng(seed) {
  return mulberry32(hashString(String(seed)));
}

/**
 * @param {object} q câu hỏi có option_a..option_d và correct (A–D)
 * @param {() => number} rng hàm trả số trong [0, 1)
 * @returns {object} bản sao của q với phương án đã đổi chỗ và correct đã cập nhật
 */
function shuffleOptions(q, rng = Math.random) {
  const correctIdx = KEYS.indexOf(q.correct);
  if (correctIdx < 0) throw new RangeError(`Đáp án đúng không hợp lệ: ${q.correct}`);
  const texts = KEYS.map((k) => q['option_' + k.toLowerCase()]);
  if (texts.some((t) => typeof t !== 'string' || t === '')) throw new TypeError('Câu hỏi thiếu phương án.');

  const order = [0, 1, 2, 3];                 // order[vị trí mới] = vị trí cũ
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const out = { ...q };
  order.forEach((orig, pos) => { out['option_' + KEYS[pos].toLowerCase()] = texts[orig]; });
  out.correct = KEYS[order.indexOf(correctIdx)];
  return out;
}

module.exports = { shuffleOptions, seededRng, mulberry32, hashString, KEYS };
