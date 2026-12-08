'use strict';
/**
 * src/xlsx.js — Nhập / xuất ngân hàng câu hỏi bằng tệp .xlsx, KHÔNG dùng thư viện ngoài.
 *
 * Chỉ dùng thư viện chuẩn của Node (node:zlib). Một tệp .xlsx là tệp zip chứa các tệp XML,
 * nên mô-đun này gồm: bộ đọc/ghi zip, bộ đọc/ghi bảng tính tối giản, và phần kiểm tra
 * ngân hàng câu hỏi.
 *
 * QUY TẮC NHẬP: kiểm tra TOÀN BỘ tệp trước. Chỉ cần MỘT lỗi thì readQuestions() trả về
 * ok = false, questions = [] và danh sách lỗi (dòng, cột). Không có chế độ nhập dở dang.
 * Việc ghi vào CSDL (một giao dịch) do tầng gọi thực hiện chỉ khi ok = true.
 *
 * Cột bắt buộc (không phân biệt hoa thường, thứ tự bất kì, cột thừa bị bỏ qua):
 *   game_code, lesson, level, content, option_a, option_b, option_c, option_d, correct, explanation
 *
 * API chính:
 *   readQuestions(buffer)      -> { ok, questions, errors, errorCount, truncated, summary }
 *   writeQuestions(questions)  -> Buffer (.xlsx)
 *   createTemplate()           -> Buffer (.xlsx mẫu, có 3 câu ví dụ hợp lệ)
 *   formatErrors(errors)       -> string[] (mỗi lỗi một dòng tiếng Việt)
 */

const zlib = require('node:zlib');
const path = require('node:path');

// ───────────────────────────── Hằng số ─────────────────────────────

const COLUMNS = Object.freeze([
  'game_code', 'lesson', 'level', 'content',
  'option_a', 'option_b', 'option_c', 'option_d',
  'correct', 'explanation',
]);

const LEVELS = Object.freeze(['Nhận biết', 'Thông hiểu', 'Vận dụng']);

const LIMITS = Object.freeze({
  maxFileBytes: 20 * 1024 * 1024,   // kích thước tệp tải lên
  maxEntries: 200,                  // số tệp con trong zip
  maxEntryBytes: 30 * 1024 * 1024,  // dung lượng giải nén của một tệp con (chống zip bomb)
  maxTotalBytes: 100 * 1024 * 1024, // tổng dung lượng giải nén
  maxQuestions: 5000,
  maxCols: 64,
  maxErrors: 500,
  maxContent: 1000,
  maxOption: 500,
  maxExplanation: 2000,
  maxCellChars: 32767,              // giới hạn của Excel
});

class XlsxError extends Error {
  constructor(code, message, errors) {
    super(message);
    this.name = 'XlsxError';
    this.code = code;
    if (errors) this.errors = errors;
  }
}

// ───────────────────────────── CRC-32 ─────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ───────────────────────────── Đọc zip ─────────────────────────────

function readZip(buf) {
  if (!Buffer.isBuffer(buf)) throw new XlsxError('BAD_INPUT', 'Dữ liệu tải lên không hợp lệ.');
  if (buf.length > LIMITS.maxFileBytes) {
    throw new XlsxError('TOO_BIG', `Tệp quá lớn (tối đa ${Math.round(LIMITS.maxFileBytes / 1048576)} MB).`);
  }
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new XlsxError('NOT_XLSX', 'Tệp không phải định dạng .xlsx (không phải tệp zip hợp lệ). Hãy lưu lại bằng Excel với kiểu "Excel Workbook (*.xlsx)".');
  }
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (không tìm thấy danh mục zip).');

  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xFFFF || cdOffset === 0xFFFFFFFF) {
    throw new XlsxError('UNSUPPORTED', 'Tệp zip64 không được hỗ trợ.');
  }
  if (total > LIMITS.maxEntries) throw new XlsxError('CORRUPT', 'Tệp .xlsx có quá nhiều thành phần bên trong.');

  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (danh mục zip sai).');
    }
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    if (p + 46 + nlen > buf.length) throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (tên thành phần).');
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    entries.set(name, { flags, method, crc, csize, usize, lho });
    p += 46 + nlen + elen + clen;
  }

  let budget = LIMITS.maxTotalBytes;

  function read(name) {
    const e = entries.get(name);
    if (!e) return null;
    if (e.flags & 1) throw new XlsxError('ENCRYPTED', 'Tệp .xlsx đặt mật khẩu/mã hoá. Hãy bỏ mật khẩu rồi tải lại.');
    if (e.usize > LIMITS.maxEntryBytes) throw new XlsxError('TOO_BIG', 'Một thành phần trong tệp .xlsx quá lớn.');
    budget -= e.usize;
    if (budget < 0) throw new XlsxError('TOO_BIG', 'Tổng dung lượng giải nén của tệp .xlsx quá lớn.');
    if (e.lho + 30 > buf.length || buf.readUInt32LE(e.lho) !== 0x04034b50) {
      throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (tiêu đề cục bộ).');
    }
    const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
    const end = start + e.csize;
    if (end > buf.length) throw new XlsxError('CORRUPT', 'Tệp .xlsx bị cắt cụt hoặc hỏng.');
    const raw = buf.subarray(start, end);
    let out;
    if (e.method === 0) {
      out = Buffer.from(raw);
    } else if (e.method === 8) {
      try {
        out = zlib.inflateRawSync(raw, { maxOutputLength: Math.min(e.usize + 1024, LIMITS.maxEntryBytes) });
      } catch (err) {
        throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (không giải nén được).');
      }
    } else {
      throw new XlsxError('UNSUPPORTED', 'Tệp .xlsx dùng kiểu nén không được hỗ trợ.');
    }
    if (out.length !== e.usize || crc32(out) !== e.crc) {
      throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (sai mã kiểm tra CRC).');
    }
    return out;
  }

  return {
    has: (name) => entries.has(name),
    names: () => [...entries.keys()],
    buffer: read,
    text(name) {
      const b = read(name);
      if (!b) return null;
      let s = b.toString('utf8');
      if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
      return s;
    },
  };
}

// ───────────────────────────── Ghi zip ─────────────────────────────

function writeZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const crc = crc32(data);
    let comp = zlib.deflateRawSync(data, { level: 6 });
    let method = 8;
    if (comp.length >= data.length) { comp = data; method = 0; }

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);   // tên tệp UTF-8
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    chunks.push(lh, name, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);

    offset += 30 + name.length + comp.length;
  }

  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}

// ───────────────────────────── Tiện ích XML / ô ─────────────────────────────

function decodeXml(s) {
  if (s.indexOf('&') >= 0) {
    s = s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
      switch (e) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        default: {
          const cp = (e[1] === 'x' || e[1] === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
          if (!(cp >= 0 && cp <= 0x10FFFF) || (cp >= 0xD800 && cp <= 0xDFFF)) return '\uFFFD';
          return String.fromCodePoint(cp);
        }
      }
    });
  }
  // Excel mã hoá kí tự điều khiển dạng _x000D_
  if (s.indexOf('_x') >= 0) {
    s = s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  }
  return s;
}

function escapeXml(s) {
  s = String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')   // kí tự không hợp lệ trong XML 1.0
    .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_');                         // giữ nguyên chuỗi giống mã Excel
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseAttrs(tag) {
  const o = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(tag))) o[m[1]] = decodeXml(m[2] !== undefined ? m[2] : m[3]);
  return o;
}

function colLetter(i) {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function colIndex(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

function textOfSi(inner) {
  inner = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');   // bỏ chú âm tiếng Nhật
  let out = '';
  const re = /<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g;
  let m;
  while ((m = re.exec(inner))) out += decodeXml(m[1] || '');
  return out;
}

// ───────────────────────────── Đọc bảng tính ─────────────────────────────

function parseSharedStrings(xml) {
  const out = [];
  const re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1] === undefined ? '' : textOfSi(m[1]));
  return out;
}

function parseSheet(xml, sst) {
  const rows = [];
  const cellErrors = new Map();
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm;
  let nextRow = 1;
  while ((rm = rowRe.exec(xml))) {
    const ra = parseAttrs(rm[1]);
    const rn = ra.r ? parseInt(ra.r, 10) : nextRow;
    if (!(rn >= 1 && rn <= 1048576)) throw new XlsxError('CORRUPT', 'Tệp .xlsx bị hỏng (số dòng không hợp lệ).');
    nextRow = rn + 1;
    if (rm[2] === undefined) continue;

    const cells = [];
    let maxIdx = -1;
    let nextCol = 0;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[2]))) {
      const ca = parseAttrs(cm[1]);
      let ci = nextCol;
      if (ca.r) {
        const mm = /^([A-Za-z]+)\d+$/.exec(ca.r);
        if (mm) ci = colIndex(mm[1].toUpperCase());
      }
      nextCol = ci + 1;
      if (ci >= LIMITS.maxCols || cm[2] === undefined) continue;

      const inner = cm[2];
      const t = ca.t || 'n';
      let val = '';
      if (t === 'inlineStr') {
        const im = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
        val = im ? textOfSi(im[1]) : '';
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const raw = vm ? decodeXml(vm[1]) : '';
        if (t === 's') {
          const idx = Number(raw);
          if (!Number.isInteger(idx) || idx < 0 || idx >= sst.length) cellErrors.set(`${rn}:${ci}`, 'chỉ mục chuỗi bị hỏng');
          else val = sst[idx];
        } else if (t === 'e') {
          cellErrors.set(`${rn}:${ci}`, raw || '#ERROR');
        } else if (t === 'b') {
          val = raw === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = raw;   // số, chuỗi công thức (str) — dùng giá trị đã lưu
        }
      }
      cells[ci] = val;
      if (ci > maxIdx) maxIdx = ci;
    }
    for (let i = 0; i <= maxIdx; i++) if (cells[i] === undefined) cells[i] = '';
    rows.push({ n: rn, cells });
  }
  rows.sort((a, b) => a.n - b.n);
  return { rows, cellErrors };
}

/** Đọc sheet hiển thị đầu tiên của tệp .xlsx. Trả về { sheetName, rows:[{n, cells[]}], cellErrors }. */
function parseXlsx(buf) {
  const zip = readZip(buf);
  if (!zip.has('xl/workbook.xml')) {
    throw new XlsxError('NOT_XLSX', 'Tệp không phải bảng tính Excel (.xlsx) hợp lệ.');
  }
  const wb = zip.text('xl/workbook.xml');
  const sheets = [];
  const sre = /<sheet\b[^>]*?\/?>/g;
  let m;
  while ((m = sre.exec(wb))) sheets.push(parseAttrs(m[0]));
  const target = sheets.find((s) => s.state !== 'hidden' && s.state !== 'veryHidden') || sheets[0];

  let sheetPath = 'xl/worksheets/sheet1.xml';
  const sheetName = target ? target.name : 'Sheet1';
  if (target && target['r:id'] && zip.has('xl/_rels/workbook.xml.rels')) {
    const rels = zip.text('xl/_rels/workbook.xml.rels');
    const rre = /<Relationship\b[^>]*?\/?>/g;
    let r;
    while ((r = rre.exec(rels))) {
      const ra = parseAttrs(r[0]);
      if (ra.Id === target['r:id'] && ra.Target) {
        sheetPath = ra.Target.startsWith('/') ? ra.Target.slice(1) : path.posix.normalize('xl/' + ra.Target);
        break;
      }
    }
  }
  if (!zip.has(sheetPath)) {
    throw new XlsxError('NOT_XLSX', 'Không tìm thấy trang tính trong tệp .xlsx.');
  }
  const sst = zip.has('xl/sharedStrings.xml') ? parseSharedStrings(zip.text('xl/sharedStrings.xml')) : [];
  const { rows, cellErrors } = parseSheet(zip.text(sheetPath), sst);
  return { sheetName, rows, cellErrors };
}

// ───────────────────────────── Kiểm tra câu hỏi ─────────────────────────────

function normText(v) {
  return v == null ? '' : String(v).normalize('NFC').replace(/\r\n?/g, '\n').trim();
}

function keyOf(s) {
  return s.toLowerCase().replace(/\s+/g, ' ');
}

const LEVEL_MAP = new Map(LEVELS.map((l) => [keyOf(l.normalize('NFC')), l]));

/**
 * Kiểm tra một bản ghi (đối tượng theo tên cột). Trả về { rec, errs:[{column, message}] }.
 * rec là bản ghi đã chuẩn hoá (cắt khoảng trắng, level chuẩn, correct in hoa, lesson là số).
 */
function checkRecord(raw) {
  const errs = [];
  const rec = {};
  const bad = (column, message) => errs.push({ column, message });

  const gc = normText(raw.game_code);
  if (!gc) bad('game_code', 'để trống (ví dụ G1, G2…).');
  else if (!/^G\d{1,2}$/i.test(gc)) bad('game_code', `"${gc}" không hợp lệ, phải có dạng G1, G2…`);
  rec.game_code = gc.toUpperCase();

  const ls = normText(raw.lesson);
  const ln = ls === '' ? NaN : Number(ls);
  if (!ls) bad('lesson', 'để trống (số bài, ví dụ 10).');
  else if (!Number.isInteger(ln) || ln < 1 || ln > 99) bad('lesson', `"${ls}" không hợp lệ, phải là số nguyên từ 1 đến 99.`);
  rec.lesson = ln;

  const lv = normText(raw.level);
  const lvCanon = LEVEL_MAP.get(keyOf(lv));
  if (!lv) bad('level', `để trống (một trong: ${LEVELS.join(', ')}).`);
  else if (!lvCanon) bad('level', `"${lv}" không hợp lệ, chỉ nhận: ${LEVELS.join(', ')}.`);
  rec.level = lvCanon || lv;

  const content = normText(raw.content);
  if (!content) bad('content', 'để trống.');
  else if (content.length > LIMITS.maxContent) bad('content', `quá dài (${content.length} kí tự, tối đa ${LIMITS.maxContent}).`);
  rec.content = content;

  const seen = new Map();
  for (const c of ['option_a', 'option_b', 'option_c', 'option_d']) {
    const v = normText(raw[c]);
    rec[c] = v;
    if (!v) { bad(c, 'để trống (cần đủ 4 phương án).'); continue; }
    if (v.length > LIMITS.maxOption) { bad(c, `quá dài (${v.length} kí tự, tối đa ${LIMITS.maxOption}).`); continue; }
    const k = keyOf(v);
    if (seen.has(k)) bad(c, `trùng nội dung với ${seen.get(k)}.`);
    else seen.set(k, c);
  }

  const cr = normText(raw.correct).toUpperCase();
  if (!cr) bad('correct', 'để trống (A, B, C hoặc D).');
  else if (!/^[ABCD]$/.test(cr)) bad('correct', `"${normText(raw.correct)}" không hợp lệ, chỉ nhận A, B, C hoặc D.`);
  rec.correct = cr;

  const ex = normText(raw.explanation);
  if (!ex) bad('explanation', 'để trống (cần lời giải ngắn).');
  else if (ex.length > LIMITS.maxExplanation) bad('explanation', `quá dài (${ex.length} kí tự, tối đa ${LIMITS.maxExplanation}).`);
  rec.explanation = ex;

  return { rec, errs };
}

/** Phát hiện câu trùng nội dung (cùng game_code) trong cùng một tệp. */
function createDupTracker() {
  const seen = new Map();
  return (rec, rowLabel) => {
    if (!rec.content || !rec.game_code) return null;
    const k = `${rec.game_code}|${keyOf(rec.content)}`;
    if (seen.has(k)) return `trùng nội dung với ${seen.get(k)} (cùng ${rec.game_code}).`;
    seen.set(k, rowLabel);
    return null;
  };
}

// ───────────────────────────── Nhập câu hỏi ─────────────────────────────

function formatErrors(errors) {
  return errors.map((e) => {
    if (e.row == null) return e.message;
    if (e.column == null) return `Dòng ${e.row}: ${e.message}`;
    const where = e.columnLetter ? `cột ${e.column} (${e.cell})` : `cột ${e.column}`;
    return `Dòng ${e.row}, ${where}: ${e.message}`;
  });
}

function fail(errors, extra) {
  return Object.assign({
    ok: false,
    questions: [],
    errors,
    errorCount: errors.length,
    truncated: false,
    summary: null,
  }, extra || {});
}

/**
 * Đọc và kiểm tra toàn bộ tệp. Hoặc tất cả hợp lệ (ok = true) hoặc không nhập gì (ok = false).
 */
function readQuestions(buf) {
  let sheet;
  try {
    sheet = parseXlsx(buf);
  } catch (e) {
    if (e instanceof XlsxError) return fail([{ row: null, column: null, columnLetter: null, cell: null, message: e.message }]);
    throw e;
  }

  const nonEmpty = sheet.rows.filter((r) => r.cells.some((c) => normText(c) !== '' ));
  // ô lỗi công thức cũng tính là dòng có dữ liệu
  for (const key of sheet.cellErrors.keys()) {
    const rn = Number(key.split(':')[0]);
    if (!nonEmpty.some((r) => r.n === rn)) {
      const row = sheet.rows.find((r) => r.n === rn);
      if (row) nonEmpty.push(row);
    }
  }
  nonEmpty.sort((a, b) => a.n - b.n);

  if (nonEmpty.length === 0) {
    return fail([{ row: null, column: null, columnLetter: null, cell: null, message: 'Tệp không có dữ liệu.' }]);
  }

  // ── Dòng tiêu đề
  const headerRow = nonEmpty[0];
  const colOf = new Map();
  const headerErrors = [];
  headerRow.cells.forEach((h, i) => {
    const name = normText(h).toLowerCase().replace(/[\s-]+/g, '_');
    if (!name) return;
    if (colOf.has(name)) {
      headerErrors.push({
        row: headerRow.n, column: name, columnLetter: colLetter(i), cell: `${colLetter(i)}${headerRow.n}`,
        message: `tiêu đề cột bị lặp (đã có ở cột ${colLetter(colOf.get(name))}).`,
      });
    } else {
      colOf.set(name, i);
    }
  });
  for (const c of COLUMNS) {
    if (!colOf.has(c)) {
      headerErrors.push({
        row: headerRow.n, column: c, columnLetter: null, cell: null,
        message: `thiếu cột bắt buộc "${c}" trong dòng tiêu đề.`,
      });
    }
  }
  if (headerErrors.length) return fail(headerErrors);

  const dataRows = nonEmpty.slice(1);
  if (dataRows.length === 0) {
    return fail([{ row: null, column: null, columnLetter: null, cell: null, message: 'Tệp chỉ có dòng tiêu đề, chưa có câu hỏi nào.' }]);
  }
  if (dataRows.length > LIMITS.maxQuestions) {
    return fail([{ row: null, column: null, columnLetter: null, cell: null, message: `Tệp có ${dataRows.length} dòng dữ liệu, vượt giới hạn ${LIMITS.maxQuestions} câu mỗi lần nhập.` }]);
  }

  // ── Từng dòng dữ liệu
  const errors = [];
  let errorCount = 0;
  const questions = [];
  const rowNumbers = [];   // số dòng Excel của từng câu hợp lệ (song song với questions)
  const dup = createDupTracker();

  const pushErr = (row, column, message) => {
    errorCount++;
    if (errors.length < LIMITS.maxErrors) {
      const idx = colOf.get(column);
      const letter = idx === undefined ? null : colLetter(idx);
      errors.push({ row: row.n, column, columnLetter: letter, cell: letter ? `${letter}${row.n}` : null, message });
    }
  };

  for (const row of dataRows) {
    const raw = {};
    for (const c of COLUMNS) {
      const idx = colOf.get(c);
      const cellErr = sheet.cellErrors.get(`${row.n}:${idx}`);
      if (cellErr) {
        pushErr(row, c, `ô chứa giá trị lỗi ${cellErr}. Hãy sửa công thức hoặc nhập lại nội dung.`);
        raw[c] = '';
        continue;
      }
      raw[c] = row.cells[idx] === undefined ? '' : row.cells[idx];
    }
    const hadCellErr = COLUMNS.some((c) => sheet.cellErrors.has(`${row.n}:${colOf.get(c)}`));
    const { rec, errs } = checkRecord(raw);
    // ô lỗi công thức đã báo riêng, không báo thêm "để trống" cho cùng ô
    for (const e of errs) {
      if (hadCellErr && sheet.cellErrors.has(`${row.n}:${colOf.get(e.column)}`)) continue;
      pushErr(row, e.column, e.message);
    }
    const d = dup(rec, `dòng ${row.n}`);
    if (d && !errs.some((e) => e.column === 'content') && !sheet.cellErrors.has(`${row.n}:${colOf.get('content')}`)) {
      pushErr(row, 'content', d);
    }
    if (errs.length === 0 && !hadCellErr && !d) { questions.push(rec); rowNumbers.push(row.n); }
  }

  if (errorCount > 0) {
    errors.sort((a, b) => (a.row - b.row) || (colOf.get(a.column) - colOf.get(b.column)));
    return fail(errors, { errorCount, truncated: errorCount > errors.length });
  }

  const byGame = {};
  for (const q of questions) byGame[q.game_code] = (byGame[q.game_code] || 0) + 1;
  return {
    ok: true,
    questions,
    errors: [],
    errorCount: 0,
    truncated: false,
    summary: { total: questions.length, byGame },
    rows: rowNumbers,
  };
}

// ───────────────────────────── Ghi bảng tính ─────────────────────────────

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const STYLES_XML = XML_HEAD +
  `<styleSheet xmlns="${NS_MAIN}">` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFD9E2F3"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/**
 * Tạo tệp .xlsx từ mảng hai chiều (dòng đầu là tiêu đề).
 * Ô là chuỗi hoặc số; null/'' là ô trống. Chuỗi luôn được ghi dạng văn bản
 * (không bao giờ bị Excel hiểu là công thức).
 */
function buildXlsx(rows, opts = {}) {
  const sheetName = (opts.sheetName || 'Questions');
  if (sheetName.length > 31 || /[\[\]:*?\/\\]/.test(sheetName)) {
    throw new XlsxError('BAD_INPUT', 'Tên trang tính không hợp lệ.');
  }
  const widths = opts.colWidths || [];
  const nCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const lastRef = `${colLetter(Math.max(nCols, 1) - 1)}${Math.max(rows.length, 1)}`;

  let sheetData = '';
  rows.forEach((row, ri) => {
    const rn = ri + 1;
    let cells = '';
    row.forEach((v, ci) => {
      if (v === null || v === undefined || v === '') return;
      const ref = `${colLetter(ci)}${rn}`;
      const style = ri === 0 ? 1 : 0;
      if (typeof v === 'number') {
        if (!Number.isFinite(v)) throw new XlsxError('BAD_INPUT', `Số không hợp lệ tại ô ${ref}.`);
        cells += `<c r="${ref}" s="${style}"><v>${v}</v></c>`;
      } else {
        const s = String(v);
        if (s.length > LIMITS.maxCellChars) {
          throw new XlsxError('BAD_INPUT', `Ô ${ref} dài quá ${LIMITS.maxCellChars} kí tự.`);
        }
        cells += `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(s)}</t></is></c>`;
      }
    });
    sheetData += `<row r="${rn}">${cells}</row>`;
  });

  let cols = '';
  if (widths.length) {
    cols = '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
  }

  const sheetXml = XML_HEAD +
    `<worksheet xmlns="${NS_MAIN}">` +
    `<dimension ref="A1:${lastRef}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    cols +
    `<sheetData>${sheetData}</sheetData>` +
    (rows.length > 1 ? `<autoFilter ref="A1:${lastRef}"/>` : '') +
    '</worksheet>';

  const files = [
    {
      name: '[Content_Types].xml',
      data: XML_HEAD +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    },
    {
      name: '_rels/.rels',
      data: XML_HEAD +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>` +
        '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: XML_HEAD +
        `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
        `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
        '</workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: XML_HEAD +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${NS_REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="${NS_REL}/styles" Target="styles.xml"/>` +
        '</Relationships>',
    },
    { name: 'xl/styles.xml', data: STYLES_XML },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ];
  return writeZip(files);
}

// ───────────────────────────── Xuất câu hỏi ─────────────────────────────

const COL_WIDTHS = [11, 8, 14, 60, 40, 40, 40, 40, 9, 60];

/**
 * Xuất danh sách câu hỏi ra .xlsx. Mọi câu được kiểm tra bằng đúng quy tắc khi nhập,
 * để tệp xuất ra luôn nhập lại được. Nếu có câu sai, ném XlsxError (code INVALID_DATA).
 */
function writeQuestions(questions) {
  if (!Array.isArray(questions)) throw new XlsxError('BAD_INPUT', 'Danh sách câu hỏi không hợp lệ.');
  const errors = [];
  const recs = [];
  const dup = createDupTracker();
  questions.forEach((q, i) => {
    const row = i + 2;   // dòng Excel sẽ ghi
    const { rec, errs } = checkRecord(q || {});
    const d = dup(rec, `dòng ${row}`);
    for (const e of errs) errors.push({ row, column: e.column, columnLetter: colLetter(COLUMNS.indexOf(e.column)), cell: `${colLetter(COLUMNS.indexOf(e.column))}${row}`, message: e.message });
    if (d && !errs.some((e) => e.column === 'content')) errors.push({ row, column: 'content', columnLetter: 'D', cell: `D${row}`, message: d });
    recs.push(rec);
  });
  if (errors.length) {
    throw new XlsxError('INVALID_DATA', 'Có câu hỏi không hợp lệ nên không thể xuất:\n' + formatErrors(errors.slice(0, 20)).join('\n'), errors);
  }
  const rows = [COLUMNS.slice()];
  for (const r of recs) rows.push(COLUMNS.map((c) => r[c]));
  return buildXlsx(rows, { sheetName: 'Questions', colWidths: COL_WIDTHS });
}

/** Tệp mẫu để giáo viên điền: tiêu đề đúng và 3 câu ví dụ (đủ ba mức độ). */
function createTemplate() {
  return writeQuestions([
    {
      game_code: 'G1', lesson: 10, level: 'Nhận biết',
      content: 'Ion mang điện tích dương được gọi là',
      option_a: 'cation.', option_b: 'anion.', option_c: 'phân tử trung hoà.', option_d: 'hạt nhân nguyên tử.',
      correct: 'A', explanation: 'Nguyên tử nhường electron tạo ion dương, gọi là cation.',
    },
    {
      game_code: 'G1', lesson: 10, level: 'Thông hiểu',
      content: 'Tổng số electron của ion Al³⁺ (Z = 13) là',
      option_a: '13', option_b: '10', option_c: '16', option_d: '3',
      correct: 'B', explanation: 'Al nhường 3 electron: 13 − 3 = 10.',
    },
    {
      game_code: 'G1', lesson: 10, level: 'Vận dụng',
      content: 'Ion X²⁺ có cấu hình electron 1s²2s²2p⁶3s²3p⁶. Số hiệu nguyên tử của X là',
      option_a: '18', option_b: '19', option_c: '20', option_d: '22',
      correct: 'C', explanation: 'X²⁺ có 18 electron nên X có 18 + 2 = 20 electron, Z = 20.',
    },
  ]);
}

module.exports = {
  COLUMNS, LEVELS, LIMITS, XlsxError,
  readQuestions, writeQuestions, createTemplate, formatErrors, checkRecord, normalizeKey: keyOf,
  parseXlsx, buildXlsx, readZip, writeZip, crc32,
};
