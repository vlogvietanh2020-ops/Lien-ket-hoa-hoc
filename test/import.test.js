'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { importQuestions } = require('../src/io/import-questions');
const xlsx = require('../src/xlsx');
const { loadQuestions, makeFakeRepo, toRows, toXlsx } = require('./helpers');

const ALL = loadQuestions();

describe('nhập Excel: có lỗi thì không ghi dữ liệu', () => {
  it('tệp hợp lệ 120 câu: ghi đủ trong một lần gọi', async () => {
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(toRows(ALL)), repo);
    assert.equal(res.ok, true);
    assert.equal(res.inserted, 120);
    assert.equal(repo.attempts, 1);
    assert.equal(repo.rows.length, 120);
    assert.deepEqual(repo.rows, ALL);
    assert.equal(res.summary.byGame.G5, 24);
  });

  it('chỉ MỘT dòng lỗi: không ghi dòng nào, báo đúng dòng và cột', async () => {
    const rows = toRows(ALL);
    rows[56][xlsx.COLUMNS.indexOf('correct')] = 'E';          // dòng Excel 57
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(res.inserted, 0);
    assert.equal(repo.attempts, 0, 'không được gọi kho dữ liệu khi tệp có lỗi');
    assert.equal(repo.rows.length, 0);
    assert.equal(res.errors.length, 1);
    assert.equal(res.errors[0].row, 57);
    assert.equal(res.errors[0].column, 'correct');
    assert.equal(res.errors[0].cell, 'I57');
    assert.match(res.messages[0], /^Dòng 57, cột correct \(I57\)/);
  });

  it('lỗi ở dòng cuối cùng cũng chặn cả tệp (119 dòng đúng không được ghi)', async () => {
    const rows = toRows(ALL);
    rows[120][xlsx.COLUMNS.indexOf('option_b')] = '';         // dòng Excel 121
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(repo.rows.length, 0);
    assert.equal(res.errors[0].cell, 'F121');
  });

  it('nhiều lỗi ở nhiều dòng: báo đủ, đúng thứ tự, không ghi gì', async () => {
    const rows = toRows(ALL);
    rows[1][xlsx.COLUMNS.indexOf('level')] = 'Dễ';            // dòng 2
    rows[30][xlsx.COLUMNS.indexOf('lesson')] = 'abc';          // dòng 31
    rows[30][xlsx.COLUMNS.indexOf('explanation')] = '';        // dòng 31
    rows[99][xlsx.COLUMNS.indexOf('option_d')] = rows[99][xlsx.COLUMNS.indexOf('option_a')]; // dòng 100: trùng phương án
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(repo.rows.length, 0);
    assert.deepEqual(res.errors.map((e) => e.cell), ['C2', 'B31', 'J31', 'H100']);
    assert.equal(res.truncated, false);
  });

  it('dòng trống xen giữa tệp được bỏ qua và số dòng báo lỗi vẫn là số dòng Excel thật', async () => {
    const rows = toRows(ALL);
    rows.splice(10, 0, []);                                   // chèn dòng trống ở dòng Excel 11
    rows[60][xlsx.COLUMNS.indexOf('correct')] = 'Z';           // giờ là dòng Excel 61
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(repo.rows.length, 0);
    assert.equal(res.errors[0].row, 61);
  });

  it('câu trùng nội dung trong cùng trò chơi bị chặn, báo dòng bị trùng', async () => {
    const rows = toRows(ALL);
    rows[5] = rows[4].slice();                                // dòng 6 giống hệt dòng 5
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(repo.rows.length, 0);
    assert.ok(res.errors.some((e) => e.row === 6 && e.column === 'content' && /trùng/.test(e.message)));
  });

  it('thiếu cột bắt buộc: không ghi', async () => {
    const rows = toRows(ALL).map((r) => r.slice(0, 9));       // bỏ cột explanation
    const repo = makeFakeRepo();
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, false);
    assert.equal(repo.rows.length, 0);
    assert.ok(res.messages.some((m) => /explanation/.test(m)));
  });

  it('tệp không phải .xlsx, tệp bị cắt cụt, tệp rỗng: không ghi', async () => {
    const good = toXlsx(toRows(ALL));
    for (const buf of [Buffer.from('đây là tệp văn bản'), good.subarray(0, 4000), Buffer.alloc(0)]) {
      const repo = makeFakeRepo();
      const res = await importQuestions(buf, repo);
      assert.equal(res.ok, false);
      assert.equal(repo.attempts, 0);
      assert.equal(repo.rows.length, 0);
      assert.ok(res.messages.length >= 1);
    }
  });

  it('cơ sở dữ liệu lỗi giữa chừng: báo thất bại, dữ liệu cũ nguyên vẹn', async () => {
    const repo = makeFakeRepo({ failAt: 50 });
    repo.rows.push({ content: 'câu đã có từ trước' });
    const res = await importQuestions(toXlsx(toRows(ALL)), repo);
    assert.equal(res.ok, false);
    assert.equal(res.inserted, 0);
    assert.equal(repo.attempts, 1);
    assert.deepEqual(repo.rows, [{ content: 'câu đã có từ trước' }]);
    assert.match(res.messages[0], /chưa có câu nào được nhập/);
  });

  it('nhập lại sau khi sửa lỗi thì thành công', async () => {
    const rows = toRows(ALL);
    rows[56][xlsx.COLUMNS.indexOf('correct')] = 'E';
    const repo = makeFakeRepo();
    assert.equal((await importQuestions(toXlsx(rows), repo)).ok, false);
    rows[56][xlsx.COLUMNS.indexOf('correct')] = ALL[55].correct;
    const res = await importQuestions(toXlsx(rows), repo);
    assert.equal(res.ok, true);
    assert.equal(repo.rows.length, 120);
  });

  it('xuất rồi nhập lại cho kết quả giống hệt (tệp xuất ra luôn nhập lại được)', async () => {
    const repo = makeFakeRepo();
    const res = await importQuestions(xlsx.writeQuestions(ALL), repo);
    assert.equal(res.ok, true);
    assert.deepEqual(repo.rows, ALL);
  });
});
