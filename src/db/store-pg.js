'use strict';
/**
 * Kho dữ liệu PostgreSQL (dùng thư viện `pg`). Cùng giao diện với store-memory.js.
 * Mọi thao tác ghi nhiều dòng chạy trong MỘT giao dịch: lỗi giữa chừng thì ROLLBACK, không để dữ liệu dở dang.
 */

const fs = require('node:fs');
const path = require('node:path');
const { COLUMNS } = require('../xlsx');

const SCHEMA_PATH = path.join(__dirname, '..', '..', 'db', 'schema.sql');
const QUESTION_COLS = [...COLUMNS, 'position'];
const CHUNK = 100;

class PgStore {
  /**
   * @param {{databaseUrl: string, ssl?: boolean, max?: number}} opts
   */
  constructor({ databaseUrl, ssl = false, max = 10 }) {
    let Pool;
    try {
      ({ Pool } = require('pg'));
    } catch (e) {
      throw new Error('Chưa cài thư viện "pg". Hãy chạy "npm install" (cần mạng) trước khi dùng DATABASE_URL.');
    }
    this.kind = 'postgres';
    this.pool = new Pool({
      connectionString: databaseUrl,
      ssl: ssl ? { rejectUnauthorized: false } : undefined,
      max,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    this.pool.on('error', (err) => console.error('[pg] lỗi kết nối nhàn rỗi:', err.message));
  }

  async init() {
    await this.pool.query(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  }

  async ping() {
    await this.pool.query('SELECT 1');
    return true;
  }

  async close() { await this.pool.end(); }

  async _tx(fn, mode = '') {
    const c = await this.pool.connect();
    try {
      await c.query(`BEGIN${mode ? ' ' + mode : ''}`);
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch { /* bỏ qua */ }
      throw e;
    } finally {
      c.release();
    }
  }

  async _insertRows(c, list, startPos) {
    for (let i = 0; i < list.length; i += CHUNK) {
      const chunk = list.slice(i, i + CHUNK);
      const params = [];
      const tuples = chunk.map((q, k) => {
        const base = params.length;
        params.push(...COLUMNS.map((col) => q[col]), startPos + i + k);
        return `(${QUESTION_COLS.map((_, j) => `$${base + j + 1}`).join(',')})`;
      });
      await c.query(`INSERT INTO questions (${QUESTION_COLS.join(',')}) VALUES ${tuples.join(',')}`, params);
    }
  }

  async listQuestions({ gameCode } = {}) {
    const r = gameCode
      ? await this.pool.query('SELECT * FROM questions WHERE game_code = $1 ORDER BY position, id', [gameCode])
      : await this.pool.query('SELECT * FROM questions ORDER BY game_code, position, id');
    return r.rows.map((q) => ({ ...q, id: Number(q.id), lesson: Number(q.lesson) }));
  }

  async countsByGame() {
    const r = await this.pool.query('SELECT game_code, count(*)::int AS n FROM questions GROUP BY game_code ORDER BY game_code');
    return Object.fromEntries(r.rows.map((x) => [x.game_code, x.n]));
  }

  async existingKeys() {
    const r = await this.pool.query('SELECT game_code, content FROM questions');
    return r.rows;
  }

  async insertMany(list) {
    return this._tx(async (c) => {
      const m = await c.query('SELECT COALESCE(MAX(position), 0)::int AS m FROM questions');
      await this._insertRows(c, list, m.rows[0].m + 1);
      return list.length;
    });
  }

  async replaceAll(list) {
    return this._tx(async (c) => {
      await c.query('DELETE FROM questions');
      await this._insertRows(c, list, 1);
      return list.length;
    });
  }

  async deleteQuestions({ gameCode, all } = {}) {
    const r = all
      ? await this.pool.query('DELETE FROM questions')
      : await this.pool.query('DELETE FROM questions WHERE game_code = $1', [gameCode]);
    return r.rowCount;
  }

  async saveRoom(code, snapshot) {
    await this.pool.query(
      `INSERT INTO rooms (code, snapshot, state) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (code) DO UPDATE SET snapshot = EXCLUDED.snapshot, state = EXCLUDED.state, updated_at = now()`,
      [code, JSON.stringify(snapshot), snapshot.state],
    );
  }

  async loadRooms() {
    const r = await this.pool.query('SELECT code, snapshot, created_at, updated_at FROM rooms ORDER BY created_at');
    return r.rows.map((x) => ({ code: x.code, snapshot: x.snapshot, state: x.snapshot.state, createdAt: x.created_at, updatedAt: x.updated_at }));
  }

  async deleteRoom(code) {
    const r = await this.pool.query('DELETE FROM rooms WHERE code = $1', [code]);
    return r.rowCount;
  }

  async deleteRoomsOlderThan(date) {
    const r = await this.pool.query('DELETE FROM rooms WHERE updated_at < $1', [date]);
    return r.rowCount;
  }

  async exportAll() {
    // Một ảnh chụp nhất quán của cả hai bảng
    return this._tx(async (c) => {
      const q = await c.query(`SELECT ${COLUMNS.join(',')} FROM questions ORDER BY game_code, position, id`);
      const r = await c.query('SELECT code, snapshot, created_at, updated_at FROM rooms ORDER BY created_at, code');
      return {
        questions: q.rows.map((x) => ({ ...x, lesson: Number(x.lesson) })),
        rooms: r.rows.map((x) => ({
          code: x.code, snapshot: x.snapshot,
          createdAt: new Date(x.created_at).toISOString(), updatedAt: new Date(x.updated_at).toISOString(),
        })),
      };
    }, 'ISOLATION LEVEL REPEATABLE READ READ ONLY');
  }

  async importAll({ questions, rooms }) {
    return this._tx(async (c) => {
      await c.query('DELETE FROM rooms');
      await c.query('DELETE FROM questions');
      await this._insertRows(c, questions, 1);
      for (const r of rooms) {
        await c.query(
          'INSERT INTO rooms (code, snapshot, state, created_at, updated_at) VALUES ($1, $2::jsonb, $3, $4, $5)',
          [r.code, JSON.stringify(r.snapshot), r.snapshot.state, r.createdAt, r.updatedAt],
        );
      }
      return { questions: questions.length, rooms: rooms.length };
    });
  }
}

module.exports = { PgStore };
