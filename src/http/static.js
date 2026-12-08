'use strict';
/** Phục vụ tệp tĩnh trong public/, chống đi ra ngoài thư mục (path traversal) và chặn tệp ẩn. */

const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** @returns {Promise<boolean>} true nếu đã trả lời yêu cầu */
async function serveStatic(req, res, root, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { res.writeHead(400); res.end('Bad request'); return true; }
  if (rel.includes('\0') || rel.includes('\\')) { res.writeHead(400); res.end('Bad request'); return true; }
  if (rel.split('/').some((seg) => seg.startsWith('.'))) { res.writeHead(404); res.end('Not found'); return true; }

  const rootResolved = path.resolve(root);
  let file = path.resolve(rootResolved, '.' + path.posix.normalize('/' + rel));
  if (file !== rootResolved && !file.startsWith(rootResolved + path.sep)) { res.writeHead(404); res.end('Not found'); return true; }

  let st = await fs.promises.stat(file).catch(() => null);
  if (st && st.isDirectory()) { file = path.join(file, 'index.html'); st = await fs.promises.stat(file).catch(() => null); }
  if (!st && !path.extname(file)) { file += '.html'; st = await fs.promises.stat(file).catch(() => null); }   // /play → /play.html
  if (!st || !st.isFile()) return false;

  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: etag, 'Content-Length': st.size };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); res.end(); return true; }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  return true;
}

module.exports = { serveStatic };
