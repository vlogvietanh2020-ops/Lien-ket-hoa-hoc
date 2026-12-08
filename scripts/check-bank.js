'use strict';
/**
 * Kiểm tra ngân hàng câu hỏi data/questions.json (hoặc tệp truyền vào) bằng đúng bộ kiểm tra của máy chủ.
 * Dùng:  npm run check:bank            hoặc   node scripts/check-bank.js đường/dẫn/tệp.json
 * Thoát với mã 1 nếu có lỗi.
 */
const fs = require('node:fs');
const path = require('node:path');
const { checkRecord, LEVELS } = require('../src/xlsx');

const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data', 'questions.json'));
let list;
try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`Không đọc được ${file}: ${e.message}`); process.exit(1); }
if (!Array.isArray(list)) { console.error('Tệp phải là một mảng JSON các câu hỏi.'); process.exit(1); }

let bad = 0;
const seen = new Map();
const games = {};
list.forEach((q, i) => {
  const { rec, errs } = checkRecord(q || {});
  for (const e of errs) { bad++; console.error(`Câu ${i + 1} (${q && q.game_code}): cột ${e.column} – ${e.message}`); }
  const key = `${rec.game_code}|${String(rec.content).trim().toLowerCase()}`;
  if (seen.has(key)) { bad++; console.error(`Câu ${i + 1} trùng nội dung với câu ${seen.get(key)} (${rec.game_code}).`); } else seen.set(key, i + 1);
  const g = (games[rec.game_code] ||= { n: 0, level: {}, key: { A: 0, B: 0, C: 0, D: 0 } });
  g.n++; g.level[rec.level] = (g.level[rec.level] || 0) + 1; if (g.key[rec.correct] !== undefined) g.key[rec.correct]++;
});

console.log(`Tệp: ${file}\nTổng: ${list.length} câu\n`);
console.log('Trò chơi | Số câu | ' + LEVELS.join(' / ') + ' | Phân bố đáp án A/B/C/D');
for (const [code, g] of Object.entries(games).sort()) {
  console.log(`${code}       | ${g.n}     | ${LEVELS.map((l) => g.level[l] || 0).join(' / ')} | ${['A', 'B', 'C', 'D'].map((k) => g.key[k]).join('/')}`);
}
if (bad) { console.error(`\nCó ${bad} lỗi.`); process.exit(1); }
console.log('\nKhông có lỗi.');
