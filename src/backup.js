'use strict';
/**
 * Sao lưu – khôi phục toàn vẹn.
 *
 * Tệp sao lưu là JSON: { format, version, exportedAt, counts, checksum, data: { questions, rooms } }.
 * checksum = SHA-256 của JSON.stringify(data). Khôi phục chỉ chạy khi TOÀN BỘ tệp hợp lệ:
 *   đúng định dạng và phiên bản → khớp checksum → mọi câu hỏi qua đủ kiểm tra như khi nhập Excel →
 *   mọi phòng dựng lại được → rồi mới ghi vào CSDL trong MỘT giao dịch (xoá cũ + ghi mới).
 * Chỉnh tay tệp sao lưu sẽ làm sai checksum nên bị từ chối (cố ý, để phát hiện tệp hỏng).
 */

const crypto = require('node:crypto');
const { checkRecord, normalizeKey, COLUMNS } = require('./xlsx');
const { Room } = require('./game/room');

const FORMAT = 'periodic-table-adventure-backup';
const VERSION = 1;
const MAX_ERRORS = 50;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function createBackup(store, now = new Date()) {
  const data = await store.exportAll();
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now.toISOString(),
    counts: { questions: data.questions.length, rooms: data.rooms.length },
    checksum: sha256(JSON.stringify(data)),
    data,
  };
}

/** Kiểm tra toàn bộ, chưa ghi gì. @returns {{ok:boolean, errors:string[], data?:{questions:object[], rooms:object[]}}} */
function parseBackup(text) {
  const errors = [];
  const fail = (m) => { if (errors.length < MAX_ERRORS) errors.push(m); };

  let doc;
  try {
    doc = JSON.parse(typeof text === 'string' ? text : Buffer.from(text).toString('utf8'));
  } catch {
    return { ok: false, errors: ['Tệp không phải JSON hợp lệ (có thể bị hỏng hoặc không phải tệp sao lưu).'] };
  }
  if (!doc || typeof doc !== 'object' || doc.format !== FORMAT) {
    return { ok: false, errors: ['Đây không phải tệp sao lưu của Periodic Table Adventure.'] };
  }
  if (doc.version !== VERSION) {
    return { ok: false, errors: [`Phiên bản tệp sao lưu (${doc.version}) không được hỗ trợ; chỉ nhận phiên bản ${VERSION}.`] };
  }
  const data = doc.data;
  if (!data || !Array.isArray(data.questions) || !Array.isArray(data.rooms)) {
    return { ok: false, errors: ['Tệp sao lưu thiếu phần dữ liệu (questions, rooms).'] };
  }
  if (sha256(JSON.stringify(data)) !== doc.checksum) {
    return { ok: false, errors: ['Mã kiểm tra (checksum) không khớp: tệp sao lưu đã bị sửa hoặc bị hỏng. Không khôi phục.'] };
  }

  const questions = [];
  const seen = new Set();
  data.questions.forEach((raw, i) => {
    const { rec, errs } = checkRecord(raw || {});
    for (const e of errs) fail(`Câu thứ ${i + 1}, trường ${e.column}: ${e.message}`);
    if (!errs.length) {
      const k = `${rec.game_code}|${normalizeKey(rec.content)}`;
      if (seen.has(k)) fail(`Câu thứ ${i + 1}: trùng nội dung với câu khác (cùng ${rec.game_code}).`);
      seen.add(k);
      questions.push(Object.fromEntries(COLUMNS.map((c) => [c, rec[c]])));
    }
  });

  const rooms = [];
  const codes = new Set();
  data.rooms.forEach((r, i) => {
    const label = `Phòng thứ ${i + 1}`;
    if (!r || typeof r.code !== 'string' || !/^\d{6}$/.test(r.code)) { fail(`${label}: mã phòng không hợp lệ.`); return; }
    if (codes.has(r.code)) { fail(`${label} (${r.code}): mã phòng bị lặp.`); return; }
    codes.add(r.code);
    if (Number.isNaN(Date.parse(r.createdAt)) || Number.isNaN(Date.parse(r.updatedAt))) { fail(`${label} (${r.code}): thời gian không hợp lệ.`); return; }
    try {
      const room = Room.fromJSON(r.snapshot);
      if (room.code !== r.code) throw new Error('mã phòng trong bản lưu không khớp');
    } catch (e) {
      fail(`${label} (${r.code}): ${e.message}`);
      return;
    }
    rooms.push({ code: r.code, snapshot: r.snapshot, createdAt: r.createdAt, updatedAt: r.updatedAt });
  });

  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], data: { questions, rooms } };
}

/** Kiểm tra rồi ghi trong một giao dịch. Chưa kiểm tra xong hoặc ghi lỗi thì dữ liệu hiện tại giữ nguyên. */
async function restoreBackup(store, text) {
  const p = parseBackup(text);
  if (!p.ok) return { ok: false, errors: p.errors };
  try {
    const counts = await store.importAll(p.data);
    return { ok: true, errors: [], counts };
  } catch (e) {
    return { ok: false, errors: [`Không ghi được vào cơ sở dữ liệu, dữ liệu hiện tại được giữ nguyên: ${e.message}`] };
  }
}

module.exports = { createBackup, parseBackup, restoreBackup, FORMAT, VERSION };
