'use strict';
const crypto = require('node:crypto');

function int(v, def, min, max) {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Giá trị cấu hình không hợp lệ: "${v}" (cần số nguyên từ ${min} đến ${max}).`);
  return n;
}

/**
 * Đọc cấu hình từ biến môi trường. Khi chạy production (NODE_ENV=production):
 *  - bắt buộc ADMIN_PASSWORD (≥ 8 kí tự) và SESSION_SECRET (≥ 16 kí tự);
 *  - nên có DATABASE_URL (không có thì dữ liệu mất khi máy chủ khởi động lại).
 * Khi chạy thử (không production) mà thiếu thì tự sinh ngẫu nhiên, không bao giờ dùng mật khẩu mặc định cố định.
 */
function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const cfg = {
    isProd,
    port: int(env.PORT, 3000, 0, 65535),
    host: env.HOST || '0.0.0.0',
    databaseUrl: env.DATABASE_URL || '',
    databaseSsl: String(env.DATABASE_SSL || '').toLowerCase() === 'true',
    adminPassword: env.ADMIN_PASSWORD || '',
    sessionSecret: env.SESSION_SECRET || '',
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''),
    trustProxy: env.TRUST_PROXY ? String(env.TRUST_PROXY).toLowerCase() === 'true' : isProd,
    maxPlayers: int(env.MAX_PLAYERS, 300, 1, 2000),
    maxRooms: int(env.MAX_ROOMS, 30, 1, 500),
    retentionDays: int(env.ROOM_RETENTION_DAYS, 30, 1, 3650),
    seedOnEmpty: String(env.SEED_ON_EMPTY || 'true').toLowerCase() !== 'false',
    logRequests: String(env.LOG_REQUESTS || '').toLowerCase() === 'true',
    adminPasswordGenerated: false,
    sessionSecretGenerated: false,
  };
  const errors = [];
  const warnings = [];

  if (!cfg.adminPassword) {
    if (isProd) errors.push('Thiếu ADMIN_PASSWORD (mật khẩu giáo viên).');
    else { cfg.adminPassword = crypto.randomBytes(9).toString('base64url'); cfg.adminPasswordGenerated = true; }
  } else if (cfg.adminPassword.length < 8) {
    errors.push('ADMIN_PASSWORD phải có ít nhất 8 kí tự.');
  }
  if (!cfg.sessionSecret) {
    if (isProd) errors.push('Thiếu SESSION_SECRET (chuỗi bí mật dùng ký phiên đăng nhập).');
    else { cfg.sessionSecret = crypto.randomBytes(32).toString('hex'); cfg.sessionSecretGenerated = true; }
  } else if (cfg.sessionSecret.length < 16) {
    errors.push('SESSION_SECRET phải có ít nhất 16 kí tự.');
  }
  if (!cfg.databaseUrl) warnings.push('Không có DATABASE_URL: dùng kho dữ liệu trong bộ nhớ, DỮ LIỆU SẼ MẤT KHI TẮT MÁY CHỦ.');
  if (cfg.publicUrl && !/^https?:\/\//.test(cfg.publicUrl)) errors.push('PUBLIC_URL phải bắt đầu bằng http:// hoặc https://');

  return { cfg, errors, warnings };
}

module.exports = { loadConfig };
