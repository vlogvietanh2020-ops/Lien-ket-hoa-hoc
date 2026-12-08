'use strict';
/**
 * Đăng nhập giáo viên bằng ADMIN_PASSWORD. Phiên là cookie HttpOnly, SameSite=Strict, ký HMAC-SHA256 bằng
 * SESSION_SECRET, hết hạn sau 8 giờ. Chống dò mật khẩu: tối đa 8 lần sai / 10 phút / địa chỉ IP.
 */

const crypto = require('node:crypto');
const { HttpError, parseCookies, isHttps, requestHost } = require('./util');

const COOKIE = 'pta_admin';
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_FAILS = 8;
const WINDOW_MS = 10 * 60 * 1000;

function createAuth(cfg, clock = { now: () => Date.now() }) {
  const pwHash = crypto.createHash('sha256').update(cfg.adminPassword).digest();
  const fails = new Map();   // ip -> {count, resetAt}

  const sign = (exp) => crypto.createHmac('sha256', cfg.sessionSecret).update(`admin:${exp}`).digest('hex');

  function checkPassword(pw) {
    const h = crypto.createHash('sha256').update(String(pw == null ? '' : pw)).digest();
    return crypto.timingSafeEqual(h, pwHash);        // so sánh thời gian không đổi
  }

  function issue(req) {
    const exp = clock.now() + SESSION_MS;
    const parts = [`${COOKIE}=${exp}.${sign(exp)}`, 'HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${SESSION_MS / 1000}`];
    if (isHttps(req, cfg)) parts.push('Secure');
    return parts.join('; ');
  }

  function clear(req) {
    const parts = [`${COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'];
    if (isHttps(req, cfg)) parts.push('Secure');
    return parts.join('; ');
  }

  function isAdmin(req) {
    const tok = parseCookies(req.headers.cookie)[COOKIE];
    if (!tok) return false;
    const [expStr, sig] = tok.split('.');
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || !sig || exp < clock.now()) return false;
    const want = sign(exp);
    return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  }

  function requireAdmin(req) {
    if (!isAdmin(req)) throw new HttpError(401, 'unauthorized', 'Cần đăng nhập giáo viên.');
  }

  /** Chặn yêu cầu ghi từ trang web khác (CSRF): Origin, nếu có, phải trùng host của máy chủ. */
  function requireSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    let host;
    try { host = new URL(origin).host; } catch { throw new HttpError(403, 'bad_origin', 'Nguồn yêu cầu không hợp lệ.'); }
    if (host !== requestHost(req, cfg)) throw new HttpError(403, 'bad_origin', 'Nguồn yêu cầu không hợp lệ.');
  }

  function throttleCheck(ip) {
    const e = fails.get(ip);
    if (e && e.resetAt > clock.now() && e.count >= MAX_FAILS) {
      throw new HttpError(429, 'too_many_attempts', `Nhập sai quá nhiều lần. Thử lại sau ${Math.ceil((e.resetAt - clock.now()) / 60000)} phút.`);
    }
  }
  function throttleFail(ip) {
    const now = clock.now();
    const e = fails.get(ip);
    if (!e || e.resetAt <= now) fails.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    else e.count += 1;
  }
  function throttleOk(ip) { fails.delete(ip); }
  function sweep() { const now = clock.now(); for (const [k, v] of fails) if (v.resetAt <= now) fails.delete(k); }

  return { checkPassword, issue, clear, isAdmin, requireAdmin, requireSameOrigin, throttleCheck, throttleFail, throttleOk, sweep, COOKIE };
}

module.exports = { createAuth };
