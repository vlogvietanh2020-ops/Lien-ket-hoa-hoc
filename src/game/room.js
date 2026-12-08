'use strict';
/**
 * Phòng chơi. Máy chủ là nơi DUY NHẤT quyết định đồng hồ và việc đóng câu.
 *
 * Trạng thái: lobby → open (câu đang mở; có thể tạm dừng) → closed (đã đóng, công bố đáp án) → open … → finished.
 * - Mỗi học sinh chỉ gửi MỘT đáp án cho mỗi câu; lần gửi thứ hai bị từ chối (already_answered).
 * - Khi câu đang mở, dữ liệu gửi cho thiết bị KHÔNG có đáp án đúng, lời giải hay thống kê lựa chọn.
 * - Phản hồi của submitAnswer không cho biết đúng hay sai.
 * - Điểm: 10/20/30 theo mức độ; không trừ điểm; không loại người chơi.
 * - Toàn bộ trạng thái chuyển được sang JSON (toJSON) và dựng lại (fromJSON) để khôi phục sau khi máy chủ khởi động lại.
 */

const crypto = require('node:crypto');
const { shuffleOptions, seededRng, KEYS } = require('./shuffle');
const { pointsForLevel } = require('./scoring');
const { rankPlayers } = require('./ranking');

const NAME_MAX = 30;
const CLASS_MAX = 20;
const SNAPSHOT_VERSION = 1;
const STATES = ['lobby', 'open', 'closed', 'finished'];

function cleanText(v) {
  return String(v == null ? '' : v)
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')      // bỏ kí tự điều khiển và kí tự định dạng ẩn (vd. đảo chiều chữ)
    .replace(/\s+/g, ' ')
    .trim();
}

const playerKey = (name, cls) => `${name}|${cls}`.toLocaleLowerCase('vi');

class Room {
  /**
   * @param {object} opts
   * @param {string} opts.code mã phòng
   * @param {object[]} opts.questions câu hỏi (định dạng của questions.json)
   * @param {{now:()=>number}} [opts.clock] đồng hồ máy chủ (thay bằng đồng hồ giả khi kiểm thử)
   * @param {number} [opts.questionMs] thời gian mặc định mỗi câu
   * @param {object|null} [opts.timeByLevel] thời gian (ms) theo mức độ, ghi đè questionMs
   * @param {string} [opts.seed] hạt giống xáo trộn, mặc định là mã phòng
   * @param {string} [opts.title] tên phòng
   * @param {string[]} [opts.gameCodes] các trò chơi được chọn
   * @param {boolean} [opts.autoClose] tự đóng câu khi mọi học sinh đã trả lời
   * @param {number} [opts.maxPlayers]
   */
  constructor({
    code, questions, clock = { now: () => Date.now() }, questionMs = 20000, timeByLevel = null,
    seed = code, title = '', gameCodes = [], autoClose = true, maxPlayers = 300, createdAt,
  }) {
    if (!Array.isArray(questions) || questions.length === 0) throw new TypeError('Phòng cần ít nhất một câu hỏi.');
    this.code = code;
    this.clock = clock;
    this.questionMs = questionMs;
    this.timeByLevel = timeByLevel;
    this.seed = String(seed);
    this.title = String(title || '');
    this.gameCodes = Array.isArray(gameCodes) ? gameCodes.slice() : [];
    this.autoClose = !!autoClose;
    this.maxPlayers = maxPlayers;
    this.createdAt = createdAt || clock.now();
    this.finishedAt = null;
    this._questions = questions;
    this._players = new Map();
    this._keys = new Map();          // playerKey → playerId
    this._index = -1;
    this._state = 'lobby';
    this._current = null;
    this._last = null;
  }

  get state() { return this._state; }
  get playerCount() { return this._players.size; }
  get answeredCount() { return this._current ? this._current.answers.size : 0; }
  get total() { return this._questions.length; }
  get index() { return this._index; }
  get paused() { return !!(this._current && this._current.paused); }
  get deadlineAt() { return this._current ? this._current.deadline : null; }
  get allAnswered() { return this._state === 'open' && this._players.size > 0 && this._current.answers.size >= this._players.size; }

  msFor(q) {
    const t = this.timeByLevel && this.timeByLevel[q.level];
    return Number.isFinite(t) && t > 0 ? t : this.questionMs;
  }

  hasPlayer(id) { return this._players.has(id); }

  findPlayer(name, className = '') {
    const id = this._keys.get(playerKey(cleanText(name), cleanText(className)));
    return id || null;
  }

  join(name, className = '') {
    const n = cleanText(name);
    const c = cleanText(className);
    if (!n) return { ok: false, reason: 'empty_name' };
    if (n.length > NAME_MAX) return { ok: false, reason: 'name_too_long' };
    if (c.length > CLASS_MAX) return { ok: false, reason: 'class_too_long' };
    if (this._state === 'finished') return { ok: false, reason: 'room_finished' };
    const key = playerKey(n, c);
    if (this._keys.has(key)) return { ok: false, reason: 'name_taken' };
    if (this._players.size >= this.maxPlayers) return { ok: false, reason: 'room_full' };
    const id = crypto.randomUUID();
    this._keys.set(key, id);
    this._players.set(id, { id, name: n, className: c, score: 0, correctCount: 0, correctTimeMs: 0 });
    return { ok: true, playerId: id, name: n, className: c };
  }

  /** Chỉ được xoá người chơi khi phòng còn ở sảnh chờ. */
  removePlayer(id) {
    if (this._state !== 'lobby') return { ok: false, reason: 'not_lobby' };
    const p = this._players.get(id);
    if (!p) return { ok: false, reason: 'unknown_player' };
    this._players.delete(id);
    this._keys.delete(playerKey(p.name, p.className));
    return { ok: true };
  }

  openNext() {
    if (this._state === 'open') return { ok: false, reason: 'question_open' };
    if (this._state === 'finished') return { ok: false, reason: 'finished' };
    this._index += 1;
    if (this._index >= this._questions.length) {
      this._state = 'finished';
      this.finishedAt = this.clock.now();
      this._current = null;
      return { ok: true, finished: true };
    }
    this._openCurrent(this._index);
    return { ok: true, finished: false, index: this._index };
  }

  _openCurrent(index) {
    const q = shuffleOptions(this._questions[index], seededRng(`${this.seed}:${index}`));
    const ms = this.msFor(q);
    const openedAt = this.clock.now();
    this._current = {
      q, ms, openedAt, deadline: openedAt + ms,
      paused: false, pausedAt: 0,
      answers: new Map(), gained: new Map(),
    };
    this._state = 'open';
  }

  pause() {
    if (this._state !== 'open') return { ok: false, reason: 'not_open' };
    if (this._current.paused) return { ok: false, reason: 'already_paused' };
    this._current.paused = true;
    this._current.pausedAt = this.clock.now();
    return { ok: true };
  }

  resume() {
    if (this._state !== 'open' || !this._current.paused) return { ok: false, reason: 'not_paused' };
    const d = Math.max(0, this.clock.now() - this._current.pausedAt);
    this._current.openedAt += d;          // thời gian tạm dừng không tính vào thời gian trả lời
    this._current.deadline += d;
    this._current.paused = false;
    this._current.pausedAt = 0;
    return { ok: true };
  }

  submitAnswer(playerId, choice) {
    if (!this._players.has(playerId)) return { ok: false, reason: 'unknown_player' };
    if (this._state !== 'open') return { ok: false, reason: 'not_open' };
    if (this._current.paused) return { ok: false, reason: 'paused' };
    if (typeof choice !== 'string' || !KEYS.includes(choice)) return { ok: false, reason: 'bad_choice' };
    const now = this.clock.now();
    if (now > this._current.deadline) return { ok: false, reason: 'too_late' };
    if (this._current.answers.has(playerId)) return { ok: false, reason: 'already_answered' };
    this._current.answers.set(playerId, { choice, at: now });   // đồng bộ: không thể chen ngang
    return { ok: true };
  }

  hasAnswered(playerId) {
    return !!this._current && this._current.answers.has(playerId);
  }

  /** Đóng câu nếu đã quá hạn (máy chủ gọi từ bộ hẹn giờ). Không đóng khi đang tạm dừng. */
  tickIfExpired() {
    if (this._state === 'open' && !this._current.paused && this.clock.now() > this._current.deadline) return this.close();
    return { ok: false, reason: 'not_expired' };
  }

  close() {
    if (this._state !== 'open') return { ok: false, reason: 'not_open' };
    const { q, openedAt, answers, gained } = this._current;
    const points = pointsForLevel(q.level);
    const distribution = { A: 0, B: 0, C: 0, D: 0 };
    for (const [pid, a] of answers) {
      distribution[a.choice] += 1;
      if (a.choice === q.correct) {
        const p = this._players.get(pid);
        const elapsed = Math.max(0, a.at - openedAt);
        p.score += points;
        p.correctCount += 1;
        p.correctTimeMs += elapsed;
        gained.set(pid, points);
      }
    }
    this._current.paused = false;
    this._last = { index: this._index, correct: q.correct, distribution, answered: answers.size };
    this._state = 'closed';
    return { ok: true, ...this._last };
  }

  /** Kết thúc sớm: đóng câu đang mở (nếu có, vẫn tính điểm) rồi chuyển sang finished. */
  finish() {
    if (this._state === 'finished') return { ok: false, reason: 'finished' };
    if (this._state === 'open') this.close();
    this._state = 'finished';
    this.finishedAt = this.clock.now();
    this._current = null;
    return { ok: true };
  }

  /** Dữ liệu công khai gửi cho thiết bị học sinh và màn hình trình chiếu. */
  publicView() {
    const base = { state: this._state, code: this.code, title: this.title, players: this._players.size, total: this._questions.length };
    if (this._state === 'open' || this._state === 'closed') {
      const { q, openedAt, deadline, paused, pausedAt } = this._current;
      Object.assign(base, {
        index: this._index,
        level: q.level,
        content: q.content,
        options: { A: q.option_a, B: q.option_b, C: q.option_c, D: q.option_d },
        openedAt,
        deadline,
        paused,
        remainingMs: paused ? Math.max(0, deadline - pausedAt) : null,
        serverNow: this.clock.now(),
      });
      if (this._state === 'closed') {
        base.correct = q.correct;
        base.explanation = q.explanation;
        base.distribution = this._last.distribution;
      }
    }
    return base;
  }

  leaderboard() {
    return rankPlayers([...this._players.values()]);
  }

  /**
   * Dựng một lần các góc nhìn cho mọi thiết bị (tính xếp hạng một lần cho cả lượt phát).
   * @returns {{forHost: () => object, forPlayer: (id: string) => object}}
   */
  buildViews() {
    const common = this.publicView();
    const ranked = this.leaderboard();
    const byId = new Map(ranked.map((p) => [p.id, p]));
    if (this._state === 'closed' || this._state === 'finished') {
      common.top = ranked.slice(0, 10).map((p) => ({
        rank: p.rank, name: p.name, className: p.className, score: p.score, correctCount: p.correctCount,
      }));
    }
    const me = (pid) => {
      const p = this._players.get(pid);
      if (!p) return null;
      const r = byId.get(pid);
      const out = { name: p.name, className: p.className, score: p.score, correctCount: p.correctCount, rank: r ? r.rank : null, answered: false };
      if (this._current) {
        const a = this._current.answers.get(pid);
        if (a) {
          out.answered = true;
          out.choice = a.choice;                       // lựa chọn của chính em (không tiết lộ đúng/sai)
        }
        if (this._state === 'closed') {
          out.correct = !!a && a.choice === this._current.q.correct;
          out.gained = this._current.gained.get(pid) || 0;
        }
      }
      return out;
    };
    return {
      forHost: () => ({
        ...common,
        host: true,
        answered: this.answeredCount,
        playerList: this._state === 'lobby'
          ? [...this._players.values()].map((p) => ({ id: p.id, name: p.name, className: p.className }))
          : undefined,
      }),
      forPlayer: (pid) => ({ ...common, me: me(pid) }),
    };
  }

  // ───────────── Lưu / khôi phục ─────────────

  toJSON() {
    const cur = this._current;
    return {
      v: SNAPSHOT_VERSION,
      code: this.code, seed: this.seed, title: this.title, gameCodes: this.gameCodes,
      questionMs: this.questionMs, timeByLevel: this.timeByLevel, autoClose: this.autoClose, maxPlayers: this.maxPlayers,
      createdAt: this.createdAt, finishedAt: this.finishedAt,
      state: this._state, index: this._index,
      questions: this._questions,
      players: [...this._players.values()].map((p) => ({ ...p })),
      current: cur ? {
        openedAt: cur.openedAt, deadline: cur.deadline, paused: cur.paused, pausedAt: cur.pausedAt,
        answers: [...cur.answers].map(([pid, a]) => [pid, a.choice, a.at]),
        gained: [...cur.gained],
      } : null,
      last: this._last,
    };
  }

  static fromJSON(d, clock = { now: () => Date.now() }) {
    const bad = (m) => { throw new TypeError(`Bản lưu phòng không hợp lệ: ${m}`); };
    if (!d || typeof d !== 'object') bad('không phải đối tượng');
    if (d.v !== SNAPSHOT_VERSION) bad(`phiên bản ${d.v}`);
    if (typeof d.code !== 'string' || !/^\d{6}$/.test(d.code)) bad('mã phòng');
    if (!STATES.includes(d.state)) bad('trạng thái');
    if (!Array.isArray(d.questions) || d.questions.length === 0) bad('câu hỏi');
    if (!Array.isArray(d.players)) bad('người chơi');
    if (!Number.isInteger(d.index) || d.index < -1 || d.index > d.questions.length) bad('chỉ số câu');
    for (const q of d.questions) {
      if (!q || typeof q.content !== 'string' || !KEYS.includes(q.correct) || KEYS.some((k) => typeof q['option_' + k.toLowerCase()] !== 'string')) bad('một câu hỏi');
      pointsForLevel(q.level);
    }
    const room = new Room({
      code: d.code, questions: d.questions, clock, questionMs: d.questionMs, timeByLevel: d.timeByLevel,
      seed: d.seed, title: d.title, gameCodes: d.gameCodes, autoClose: d.autoClose,
      maxPlayers: d.maxPlayers || 300, createdAt: d.createdAt,
    });
    room.finishedAt = d.finishedAt || null;
    for (const p of d.players) {
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') bad('một người chơi');
      for (const f of ['score', 'correctCount', 'correctTimeMs']) if (!Number.isFinite(p[f])) bad(`người chơi thiếu ${f}`);
      const rec = { id: p.id, name: p.name, className: p.className || '', score: p.score, correctCount: p.correctCount, correctTimeMs: p.correctTimeMs };
      room._players.set(rec.id, rec);
      room._keys.set(playerKey(rec.name, rec.className), rec.id);
    }
    room._state = d.state;
    room._index = d.index;
    room._last = d.last || null;
    if (d.state === 'open' || d.state === 'closed') {
      const c = d.current;
      if (!c || d.index < 0 || d.index >= d.questions.length) bad('thiếu câu hiện tại');
      const q = shuffleOptions(d.questions[d.index], seededRng(`${d.seed}:${d.index}`));
      room._current = {
        q, ms: room.msFor(q), openedAt: c.openedAt, deadline: c.deadline, paused: !!c.paused, pausedAt: c.pausedAt || 0,
        answers: new Map((c.answers || []).map(([pid, choice, at]) => [pid, { choice, at }])),
        gained: new Map(c.gained || []),
      };
      if (d.state === 'closed' && !room._last) bad('thiếu kết quả câu vừa đóng');
    }
    return room;
  }
}

module.exports = { Room, cleanText, NAME_MAX, CLASS_MAX };
