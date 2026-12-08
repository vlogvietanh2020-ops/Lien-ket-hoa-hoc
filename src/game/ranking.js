'use strict';
/**
 * Xếp hạng người chơi. Không loại ai, không trừ điểm.
 * Thứ tự ưu tiên: điểm (cao hơn) → số câu đúng (nhiều hơn) → tổng thời gian trả lời đúng (ít hơn).
 * Bằng nhau cả ba tiêu chí thì ĐỒNG HẠNG; hạng kế tiếp bỏ qua (1, 2, 2, 4).
 */

const collator = new Intl.Collator('vi');

function num(p, field) {
  const v = p[field];
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new TypeError(`Người chơi "${p.id}" có ${field} không hợp lệ: ${v}`);
  }
  return v;
}

function compareScore(a, b) {
  return (b.score - a.score) ||
    (b.correctCount - a.correctCount) ||
    (a.correctTimeMs - b.correctTimeMs);
}

/**
 * @param {Array<{id:string,name:string,score:number,correctCount:number,correctTimeMs:number}>} players
 * @returns {Array} bản sao đã sắp xếp, mỗi phần tử có thêm trường rank
 */
function rankPlayers(players) {
  const list = players.map((p) => {
    num(p, 'score'); num(p, 'correctCount'); num(p, 'correctTimeMs');
    return { ...p };
  });
  // Sắp xếp ổn định: bằng điểm thì xếp theo tên rồi id để thứ tự hiển thị không phụ thuộc thứ tự đầu vào.
  list.sort((a, b) =>
    compareScore(a, b) ||
    collator.compare(String(a.name), String(b.name)) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let rank = 0;
  list.forEach((p, i) => {
    if (i === 0 || compareScore(list[i - 1], p) !== 0) rank = i + 1;
    p.rank = rank;
  });
  return list;
}

module.exports = { rankPlayers, compareScore };
