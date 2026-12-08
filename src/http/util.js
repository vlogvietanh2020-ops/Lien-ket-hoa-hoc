'use strict';
/** Tiện ích HTTP dùng chung: phản hồi JSON, đọc thân yêu cầu có giới hạn, cookie, tiêu đề bảo mật. */

class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

function json(res, status, body, headers = {}) {
  const s = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(s),
    ...headers,
  });
  res.end(s);
}

function send(res, status, buf, type, headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...headers });
  res.end(buf);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      reject(new HttpError(413, 'payload_too_large', 'Dữ liệu gửi lên quá lớn.'));
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        req.resume();
        reject(new HttpError(413, 'payload_too_large', 'Dữ liệu gửi lên quá lớn.'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
    req.on('aborted', () => { if (!done) { done = true; reject(new HttpError(400, 'aborted', 'Yêu cầu bị ngắt.')); } });
  });
}

async function readJson(req, limit = 64 * 1024) {
  const buf = await readBody(req, limit);
  if (buf.length === 0) return {};
  const ct = String(req.headers['content-type'] || '');
  if (!/^application\/json\b/i.test(ct)) throw new HttpError(415, 'bad_content_type', 'Cần Content-Type: application/json.');
  try {
    const v = JSON.parse(buf.toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not object');
    return v;
  } catch {
    throw new HttpError(400, 'bad_json', 'Dữ liệu JSON không hợp lệ.');
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function isHttps(req, cfg) {
  if (req.socket && req.socket.encrypted) return true;
  return !!cfg.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function clientIp(req, cfg) {
  if (cfg.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function requestHost(req, cfg) {
  return (cfg.trustProxy && req.headers['x-forwarded-host']) || req.headers.host || '';
}

function baseUrl(req, cfg) {
  if (cfg.publicUrl) return cfg.publicUrl;
  return `${isHttps(req, cfg) ? 'https' : 'http'}://${requestHost(req, cfg)}`;
}

/** Tiêu đề bảo mật: không script nội tuyến, không nhúng khung, không đoán kiểu nội dung. */
function setSecurityHeaders(req, res, cfg) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (isHttps(req, cfg)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
}

module.exports = { HttpError, json, send, readBody, readJson, parseCookies, isHttps, clientIp, requestHost, baseUrl, setSecurityHeaders };
