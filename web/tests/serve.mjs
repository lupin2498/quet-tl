// Máy chủ trang tĩnh tối giản cho kiểm thử / chạy thử bản web trên máy: node web/tests/serve.mjs [thư-mục] [cổng]
// (mặc định web/dist, cổng 8080). Chỉ phát file trong thư mục đó, đúng kiểu nội dung (.wasm, .webmanifest), không lưu đệm
// HTTP — để service worker và các lần dựng lại luôn thấy file mới.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8', '.gz': 'application/octet-stream', '.map': 'application/json',
};

/**
 * Phát thư mục root ở cổng port (0 = cổng trống bất kỳ). Trả về {server, port, url, requests, close()}.
 * opts.deny(đường-dẫn): trả về true thì máy chủ coi như không có file đó (404) — kiểm thử dùng để giả lập bản cài thiếu file.
 */
export function startServer(root, port = 0, host = '127.0.0.1', opts = {}) {
  const base = path.resolve(root);
  const requests = [];
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch (e) {
      res.writeHead(400).end();
      return;
    }
    requests.push(req.method + ' ' + rel);
    if (opts.deny && opts.deny(rel)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không có file này');
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(base, '.' + rel);
    if (file !== base && !file.startsWith(base + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không có file này');
        return;
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'content-length': st.size,
        'cache-control': 'no-cache',
      });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const p = server.address().port;
      resolve({
        server, port: p, url: 'http://' + (host === '127.0.0.1' ? 'localhost' : host) + ':' + p + '/', requests,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = process.argv[2] || path.join(here, '..', 'dist');
  const s = await startServer(dir, Number(process.argv[3] || 8080), process.env.HOST || '127.0.0.1');
  console.log('Đang phát ' + path.resolve(dir) + ' tại ' + s.url + ' (Ctrl+C để dừng)');
}
