'use strict';
/**
 * Chọn n câu từ một trò chơi mà vẫn giữ tỉ lệ ba mức độ (Nhận biết / Thông hiểu / Vận dụng),
 * rồi xếp lại từ dễ đến khó (đúng thứ tự mức độ), trong từng mức giữ thứ tự ngẫu nhiên theo rng.
 * Nếu n ≥ số câu hiện có thì lấy tất cả, giữ nguyên thứ tự ngân hàng.
 */

const LEVELS = ['Nhận biết', 'Thông hiểu', 'Vận dụng'];

function selectQuestions(list, n, rng = Math.random) {
  if (!Number.isInteger(n) || n <= 0 || n >= list.length) return list.slice();
  const groups = LEVELS.map((lv) => list.filter((q) => q.level === lv));
  const total = groups.reduce((s, g) => s + g.length, 0);
  // Phân bổ theo phần dư lớn nhất
  const exact = groups.map((g) => (g.length * n) / total);
  const take = exact.map(Math.floor);
  let left = n - take.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    if (take[i] < groups[i].length) { take[i] += 1; left -= 1; }
  }
  const out = [];
  groups.forEach((g, i) => {
    const pool = g.slice();
    for (let k = pool.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [pool[k], pool[j]] = [pool[j], pool[k]];
    }
    out.push(...pool.slice(0, take[i]));
  });
  return out;
}

module.exports = { selectQuestions, LEVELS };
