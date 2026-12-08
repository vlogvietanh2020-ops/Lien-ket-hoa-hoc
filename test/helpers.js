'use strict';
// Tiện ích dùng chung cho các bài kiểm thử (tệp này không chứa bài kiểm thử).

const fs = require('node:fs');
const path = require('node:path');
const xlsx = require('../src/xlsx');

function loadQuestions() {
  const p = path.join(__dirname, '..', 'data', 'questions.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** Đồng hồ giả: kiểm soát hoàn toàn thời gian. */
function makeClock(start = 1_000_000) {
  return {
    t: start,
    now() { return this.t; },
    set(ms) { this.t = ms; },
    advance(ms) { this.t += ms; },
  };
}

/** Kho dữ liệu giả có giao dịch: insertMany ghi tất cả hoặc không ghi gì. */
function makeFakeRepo({ failAt } = {}) {
  return {
    rows: [],
    attempts: 0,
    async insertMany(list) {
      this.attempts += 1;
      const staged = [];
      for (let i = 0; i < list.length; i++) {
        if (failAt !== undefined && i === failAt) throw new Error('lỗi giả lập giữa chừng');
        staged.push(list[i]);
      }
      this.rows.push(...staged);     // "COMMIT"
      return staged.length;
    },
  };
}

/** Tạo bảng (mảng 2 chiều) từ danh sách câu hỏi, dòng Excel k+1 ứng với rows[k]. */
function toRows(questions) {
  return [xlsx.COLUMNS.slice(), ...questions.map((q) => xlsx.COLUMNS.map((c) => q[c]))];
}

function toXlsx(rows) {
  return xlsx.buildXlsx(rows, { sheetName: 'Questions' });
}

/** Phát hiện phím đang hiển thị của đáp án đúng, dựa vào văn bản đáp án gốc. */
function displayedCorrectKey(originalQuestion, view) {
  const text = originalQuestion['option_' + originalQuestion.correct.toLowerCase()];
  const key = Object.keys(view.options).find((k) => view.options[k] === text);
  if (!key) throw new Error('Không tìm thấy đáp án đúng trong dữ liệu hiển thị.');
  return key;
}

module.exports = { loadQuestions, makeClock, makeFakeRepo, toRows, toXlsx, displayedCorrectKey };
