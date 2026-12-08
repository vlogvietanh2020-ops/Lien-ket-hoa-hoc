'use strict';
/**
 * Nhập ngân hàng câu hỏi từ .xlsx: hoặc ghi TẤT CẢ hoặc không ghi gì.
 *
 * mode = 'append'  (mặc định): thêm vào ngân hàng; từ chối nếu có câu đã tồn tại (cùng trò chơi, cùng nội dung).
 * mode = 'replace'           : thay toàn bộ ngân hàng bằng nội dung tệp.
 *
 * repo.insertMany / repo.replaceAll phải là MỘT giao dịch cơ sở dữ liệu (lỗi thì ROLLBACK).
 * Hàm này chỉ gọi repo khi tệp hợp lệ hoàn toàn.
 */

const { readQuestions, formatErrors, normalizeKey } = require('../xlsx');

function failure(errors, truncated = false) {
  return { ok: false, inserted: 0, errors, messages: formatErrors(errors), truncated };
}

async function importQuestions(buffer, repo, { mode = 'append' } = {}) {
  if (mode !== 'append' && mode !== 'replace') {
    return failure([{ row: null, column: null, message: `Chế độ nhập không hợp lệ: ${mode}` }]);
  }
  const r = readQuestions(buffer);
  if (!r.ok) return failure(r.errors, r.truncated);

  if (mode === 'append' && typeof repo.existingKeys === 'function') {
    let existing;
    try {
      existing = new Set((await repo.existingKeys()).map((k) => `${k.game_code}|${normalizeKey(k.content)}`));
    } catch (e) {
      return failure([{ row: null, column: null, message: `Không đọc được ngân hàng hiện có, chưa nhập câu nào: ${e.message}` }]);
    }
    const dups = [];
    r.questions.forEach((q, i) => {
      if (existing.has(`${q.game_code}|${normalizeKey(q.content)}`)) {
        dups.push({ row: r.rows[i], column: 'content', columnLetter: null, cell: null, message: `câu này đã có trong ngân hàng (cùng trò chơi ${q.game_code}). Hãy bỏ dòng này hoặc chọn "thay thế toàn bộ".` });
      }
    });
    if (dups.length) return failure(dups.slice(0, 500), dups.length > 500);
  }

  try {
    const n = mode === 'replace' ? await repo.replaceAll(r.questions) : await repo.insertMany(r.questions);
    return { ok: true, mode, inserted: typeof n === 'number' ? n : r.questions.length, errors: [], messages: [], summary: r.summary };
  } catch (e) {
    return failure([{ row: null, column: null, message: `Không ghi được vào cơ sở dữ liệu, chưa có câu nào được nhập: ${e.message}` }]);
  }
}

module.exports = { importQuestions };
