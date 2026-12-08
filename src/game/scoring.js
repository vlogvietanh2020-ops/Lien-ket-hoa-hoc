'use strict';
/**
 * Luật điểm: mỗi câu trả lời ĐÚNG được 10 / 20 / 30 điểm theo mức Nhận biết / Thông hiểu / Vận dụng.
 * Trả lời sai hoặc không trả lời: 0 điểm (không trừ điểm). Tốc độ KHÔNG cộng điểm;
 * tổng thời gian trả lời đúng chỉ dùng để phân hạng khi bằng điểm và bằng số câu đúng (xem ranking.js).
 */
const POINTS = Object.freeze({ 'Nhận biết': 10, 'Thông hiểu': 20, 'Vận dụng': 30 });

function pointsForLevel(level) {
  const p = POINTS[level];
  if (p === undefined) throw new RangeError(`Mức độ không hợp lệ: ${level}`);
  return p;
}

module.exports = { POINTS, pointsForLevel };
