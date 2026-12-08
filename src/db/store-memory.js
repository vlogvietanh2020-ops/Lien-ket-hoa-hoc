'use strict';
/**
 * Kho dữ liệu trong bộ nhớ. Dùng khi chạy thử không có PostgreSQL và trong kiểm thử.
 * DỮ LIỆU MẤT KHI TẮT MÁY CHỦ. Cùng giao diện với store-pg.js.
 * Mọi thao tác ghi nhiều dòng đều "tất cả hoặc không gì cả" (dựng bản mới rồi mới thay).
 */

const { COLUMNS, checkRecord } = require('../xlsx');

const plain = (q) => Object.fromEntries(COLUMNS.map((c) => [c, q[c]]));

class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this._questions = [];
    this._rooms = new Map();
    this._nextId = 1;
  }

  async init() {}
  async ping() { return true; }
  async close() {}

  async listQuestions({ gameCode } = {}) {
    return this._questions
      .filter((q) => !gameCode || q.game_code === gameCode)
      .sort((a, b) => (a.game_code < b.game_code ? -1 : a.game_code > b.game_code ? 1 : a.position - b.position || a.id - b.id))
      .map((q) => ({ ...q }));
  }

  async countsByGame() {
    const out = {};
    for (const q of this._questions) out[q.game_code] = (out[q.game_code] || 0) + 1;
    return out;
  }

  async existingKeys() {
    return this._questions.map((q) => ({ game_code: q.game_code, content: q.content }));
  }

  _make(list, startPos) {
    // Kiểm tra như ràng buộc CHECK của PostgreSQL: có dòng sai thì ném lỗi và không ghi gì.
    return list.map((q, i) => {
      const { rec, errs } = checkRecord(q || {});
      if (errs.length) throw new Error(`Câu thứ ${i + 1} không hợp lệ: ${errs[0].column} ${errs[0].message}`);
      return { ...plain(rec), id: this._nextId + i, position: startPos + i };
    });
  }

  async insertMany(list) {
    const maxPos = this._questions.reduce((m, q) => Math.max(m, q.position), 0);
    const rows = this._make(list, maxPos + 1);
    this._nextId += rows.length;
    this._questions = this._questions.concat(rows);      // thay một lần
    return rows.length;
  }

  async replaceAll(list) {
    const rows = this._make(list, 1);
    this._nextId += rows.length;
    this._questions = rows;
    return rows.length;
  }

  async deleteQuestions({ gameCode, all } = {}) {
    const before = this._questions.length;
    this._questions = all ? [] : this._questions.filter((q) => q.game_code !== gameCode);
    return before - this._questions.length;
  }

  async saveRoom(code, snapshot) {
    const now = new Date();
    const old = this._rooms.get(code);
    this._rooms.set(code, {
      code, snapshot: JSON.parse(JSON.stringify(snapshot)),   // tách khỏi đối tượng đang dùng
      state: snapshot.state, createdAt: old ? old.createdAt : now, updatedAt: now,
    });
  }

  async loadRooms() {
    return [...this._rooms.values()].map((r) => ({ ...r, snapshot: JSON.parse(JSON.stringify(r.snapshot)) }));
  }

  async deleteRoom(code) { return this._rooms.delete(code) ? 1 : 0; }

  async deleteRoomsOlderThan(date) {
    let n = 0;
    for (const [code, r] of this._rooms) if (r.updatedAt < date) { this._rooms.delete(code); n++; }
    return n;
  }

  async exportAll() {
    const questions = (await this.listQuestions()).map(plain);
    const rooms = (await this.loadRooms()).map((r) => ({
      code: r.code, snapshot: r.snapshot, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    }));
    return { questions, rooms };
  }

  async importAll({ questions, rooms }) {
    const qs = this._make(questions, 1);
    const rm = new Map();
    for (const r of rooms) {
      rm.set(r.code, {
        code: r.code, snapshot: JSON.parse(JSON.stringify(r.snapshot)), state: r.snapshot.state,
        createdAt: new Date(r.createdAt), updatedAt: new Date(r.updatedAt),
      });
    }
    this._nextId += qs.length;
    this._questions = qs;      // hai phép gán cuối cùng không thể thất bại giữa chừng
    this._rooms = rm;
    return { questions: qs.length, rooms: rm.size };
  }
}

module.exports = { MemoryStore };
