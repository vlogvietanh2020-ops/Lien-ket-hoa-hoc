'use strict';
/**
 * Quản lý các phòng đang chạy: đồng hồ máy chủ, tự đóng câu khi hết giờ, phát trạng thái qua SSE,
 * lưu phòng vào cơ sở dữ liệu và khôi phục sau khi máy chủ khởi động lại.
 *
 *  - Đóng câu: bộ hẹn giờ phía máy chủ tại deadline (không tin đồng hồ thiết bị); khi mọi học sinh đã trả lời
 *    cũng đóng sớm (nếu phòng bật autoClose).
 *  - Lưu: chuyển trạng thái (mở/đóng/tạm dừng/kết thúc) lưu NGAY; tham gia/trả lời lưu gộp tối đa 1 lần/giây.
 *  - Phát: chuyển trạng thái phát NGAY; tham gia và "đã trả lời bao nhiêu" phát gộp để không quá tải khi lớp đông.
 */

const crypto = require('node:crypto');
const { Room } = require('./room');

const SAVE_MS = 1000;
const BROADCAST_MS = 250;
const PROGRESS_MS = 300;
const GRACE_MS = 25;               // chờ thêm một chút sau deadline rồi mới đóng, để câu trả lời sát giờ kịp vào
const MAINTENANCE_MS = 60 * 60 * 1000;

class RoomManager {
  constructor({ store, config, clock = { now: () => Date.now() }, log = console }) {
    this.store = store;
    this.config = config;
    this.clock = clock;
    this.log = log;
    this.rooms = new Map();
    this._maintenance = null;
  }

  // ───────────── Khởi động / dừng ─────────────

  async load() {
    this._dropAll();
    let n = 0;
    for (const r of await this.store.loadRooms()) {
      try {
        this._register(Room.fromJSON(r.snapshot, this.clock));
        n += 1;
      } catch (e) {
        this.log.warn(`Bỏ qua phòng ${r.code} khi khôi phục: ${e.message}`);
      }
    }
    return n;
  }

  startMaintenance() {
    this._maintenance = setInterval(() => this.purgeOld().catch((e) => this.log.warn(`Dọn phòng cũ lỗi: ${e.message}`)), MAINTENANCE_MS);
    this._maintenance.unref();
    return this.purgeOld().catch((e) => this.log.warn(`Dọn phòng cũ lỗi: ${e.message}`));
  }

  async shutdown() {
    clearInterval(this._maintenance);
    const saves = [];
    for (const rec of this.rooms.values()) {
      clearTimeout(rec.timer); clearTimeout(rec.progressTimer); clearTimeout(rec.bcastTimer);
      if (rec.saveTimer) { clearTimeout(rec.saveTimer); rec.saveTimer = null; saves.push(this._saveNow(rec)); }
      saves.push(rec.saving);
      this._endSubs(rec, 'shutdown');
    }
    await Promise.allSettled(saves);
  }

  _dropAll() {
    for (const rec of this.rooms.values()) {
      clearTimeout(rec.timer); clearTimeout(rec.saveTimer); clearTimeout(rec.progressTimer); clearTimeout(rec.bcastTimer);
      this._endSubs(rec, 'reset');
    }
    this.rooms.clear();
  }

  _register(room) {
    const rec = {
      room, subs: new Set(), timer: null, saveTimer: null, progressTimer: null, bcastTimer: null,
      saving: Promise.resolve(), lastActivity: this.clock.now(),
    };
    this.rooms.set(room.code, rec);
    if (room.state === 'open' && !room.paused && this.clock.now() > room.deadlineAt) {
      room.tickIfExpired();               // hết giờ trong lúc máy chủ tắt: đóng ngay
      this._persist(rec, true);
    } else {
      this._scheduleClose(rec);
    }
    return rec;
  }

  // ───────────── Tạo / tra cứu ─────────────

  get(code) { return this.rooms.get(String(code)) || null; }

  list() {
    return [...this.rooms.values()]
      .map(({ room }) => ({
        code: room.code, title: room.title, state: room.state, players: room.playerCount,
        index: room.index, total: room.total, gameCodes: room.gameCodes, createdAt: room.createdAt,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async create({ title, gameCodes, questions, timeByLevel, autoClose = true }) {
    if (this.rooms.size >= this.config.maxRooms) return { ok: false, reason: 'too_many_rooms' };
    let code;
    do { code = String(crypto.randomInt(100000, 1000000)); } while (this.rooms.has(code));
    const room = new Room({
      code, questions, clock: this.clock, timeByLevel, title, gameCodes, autoClose,
      maxPlayers: this.config.maxPlayers, seed: `${crypto.randomBytes(8).toString('hex')}:${code}`,
    });
    const rec = this._register(room);
    await this._persist(rec, true);
    return { ok: true, code };
  }

  async remove(code) {
    const rec = this.get(code);
    if (!rec) return { ok: false, reason: 'not_found' };
    clearTimeout(rec.timer); clearTimeout(rec.saveTimer); clearTimeout(rec.progressTimer); clearTimeout(rec.bcastTimer);
    this._endSubs(rec, 'deleted');
    this.rooms.delete(code);
    await rec.saving.catch(() => {});
    await this.store.deleteRoom(code);
    return { ok: true };
  }

  async purgeOld() {
    const cutoffMs = this.clock.now() - this.config.retentionDays * 86400000;
    for (const [code, rec] of this.rooms) {
      const last = Math.max(rec.lastActivity, rec.room.finishedAt || 0);
      const stale = rec.room.state === 'finished' ? last < cutoffMs : rec.room.createdAt < cutoffMs && rec.subs.size === 0;
      if (stale) await this.remove(code);
    }
    return this.store.deleteRoomsOlderThan(new Date(cutoffMs));
  }

  // ───────────── Hành động của học sinh ─────────────

  async join(code, name, className) {
    const rec = this.get(code);
    if (!rec) return { ok: false, reason: 'not_found' };
    const room = rec.room;
    const existing = room.findPlayer(name, className);
    if (existing) {
      // Vào lại sau khi mất kết nối / xoá bộ nhớ trình duyệt: chỉ được khi thiết bị cũ không còn kết nối.
      if (this.isConnected(rec, existing)) return { ok: false, reason: 'name_taken' };
      return { ok: true, playerId: existing, rejoined: true };
    }
    const r = room.join(name, className);
    if (r.ok) { rec.lastActivity = this.clock.now(); this._persist(rec, false); this._scheduleBroadcast(rec); }
    return r;
  }

  async answer(code, playerId, choice) {
    const rec = this.get(code);
    if (!rec) return { ok: false, reason: 'not_found' };
    const r = rec.room.submitAnswer(playerId, choice);
    if (!r.ok) return r;
    rec.lastActivity = this.clock.now();
    if (rec.room.autoClose && rec.room.allAnswered) {
      await this._closeNow(rec);
    } else {
      this._persist(rec, false);
      this._scheduleProgress(rec);
    }
    return { ok: true };
  }

  // ───────────── Điều khiển của giáo viên ─────────────

  async control(code, action, payload = {}) {
    const rec = this.get(code);
    if (!rec) return { ok: false, reason: 'not_found' };
    const room = rec.room;
    let r;
    switch (action) {
      case 'start':
        if (room.state !== 'lobby') return { ok: false, reason: 'bad_state' };
        if (room.playerCount < 1) return { ok: false, reason: 'no_players' };
        r = room.openNext();
        break;
      case 'next':
        if (room.state !== 'closed') return { ok: false, reason: 'bad_state' };
        r = room.openNext();
        break;
      case 'pause': r = room.pause(); break;
      case 'resume': r = room.resume(); break;
      case 'close': r = room.close(); break;
      case 'finish': r = room.finish(); break;
      case 'kick': r = room.removePlayer(String(payload.playerId || '')); break;
      default: return { ok: false, reason: 'bad_action' };
    }
    if (!r.ok) return r;
    rec.lastActivity = this.clock.now();
    this._scheduleClose(rec);
    await this._persist(rec, true);
    this._broadcast(rec);
    return { ok: true, state: room.state };
  }

  // ───────────── SSE ─────────────

  /** @param {{res: import('http').ServerResponse, pid: string|null, host: boolean}} sub */
  subscribe(rec, sub) {
    rec.subs.add(sub);
    this._send(rec, sub, rec.room.buildViews());
    return () => rec.subs.delete(sub);
  }

  isConnected(rec, pid) {
    for (const s of rec.subs) if (s.pid === pid && !s.res.writableEnded && !s.res.destroyed) return true;
    return false;
  }

  _send(rec, sub, views, hostView) {
    const view = sub.host ? (hostView || views.forHost()) : views.forPlayer(sub.pid);
    this._write(sub, 'state', view);
  }

  _write(sub, event, data) {
    try {
      if (sub.res.writableEnded || sub.res.destroyed) return;
      sub.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch { /* kết nối đã đóng: bộ dọn dẹp của route sẽ gỡ */ }
  }

  _broadcast(rec) {
    clearTimeout(rec.bcastTimer); rec.bcastTimer = null;
    if (!rec.subs.size) return;
    const views = rec.room.buildViews();           // tính xếp hạng một lần cho cả lượt phát
    const hostView = views.forHost();
    for (const sub of rec.subs) this._send(rec, sub, views, hostView);
  }

  _scheduleBroadcast(rec) {
    if (!rec.bcastTimer) rec.bcastTimer = setTimeout(() => this._broadcast(rec), BROADCAST_MS);
  }

  _scheduleProgress(rec) {
    if (rec.progressTimer) return;
    rec.progressTimer = setTimeout(() => {
      rec.progressTimer = null;
      const data = { answered: rec.room.answeredCount, players: rec.room.playerCount };
      for (const sub of rec.subs) if (sub.host) this._write(sub, 'progress', data);
    }, PROGRESS_MS);
  }

  _endSubs(rec, reason) {
    for (const sub of rec.subs) {
      this._write(sub, 'end', { reason });
      try { sub.res.end(); } catch { /* bỏ qua */ }
    }
    rec.subs.clear();
  }

  // ───────────── Đồng hồ ─────────────

  _scheduleClose(rec) {
    clearTimeout(rec.timer);
    rec.timer = null;
    const r = rec.room;
    if (r.state !== 'open' || r.paused) return;
    const delay = Math.max(0, r.deadlineAt - this.clock.now()) + GRACE_MS;
    rec.timer = setTimeout(() => this._expire(rec), delay);
  }

  async _expire(rec) {
    rec.timer = null;
    const r = rec.room.tickIfExpired();
    if (r.ok) {
      await this._persist(rec, true);
      this._broadcast(rec);
    } else {
      this._scheduleClose(rec);          // chưa tới hạn (hoặc đang tạm dừng): hẹn lại
    }
  }

  async _closeNow(rec) {
    clearTimeout(rec.timer); rec.timer = null;
    const r = rec.room.close();
    if (r.ok) {
      await this._persist(rec, true);
      this._broadcast(rec);
    }
    return r;
  }

  // ───────────── Lưu ─────────────

  _persist(rec, immediate) {
    if (immediate) {
      clearTimeout(rec.saveTimer); rec.saveTimer = null;
      return this._saveNow(rec);
    }
    if (!rec.saveTimer) rec.saveTimer = setTimeout(() => { rec.saveTimer = null; this._saveNow(rec); }, SAVE_MS);
    return rec.saving;
  }

  _saveNow(rec) {
    // Nối tiếp từng lượt lưu để thứ tự ghi luôn đúng; lượt sau lấy ảnh chụp mới nhất của phòng.
    rec.saving = rec.saving
      .then(() => this.store.saveRoom(rec.room.code, rec.room.toJSON()))
      .catch((e) => this.log.error(`Không lưu được phòng ${rec.room.code}: ${e.message}`));
    return rec.saving;
  }
}

module.exports = { RoomManager };
