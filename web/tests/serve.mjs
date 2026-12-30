// Máy chủ trang tĩnh tối giản cho kiểm thử / chạy thử bản web trên máy: node web/tests/serve.mjs [thư-mục] [cổng]
// (mặc định web/dist, cổng 8080; PAGES=/quet-tl/ để phát theo cách của GitHub Pages). Chỉ phát file trong thư mục đó, đúng kiểu nội dung (.wasm, .webmanifest), không lưu đệm
// HTTP — để service worker và các lần dựng lại luôn thấy file mới.
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8', '.gz': 'application/octet-stream', '.map': 'application/json',
};

// các kiểu GitHub Pages gửi khác bảng trên, và các kiểu nó nén gzip
const PAGES_TYPES = { '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.gz': 'application/gzip', '.json': 'application/json; charset=utf-8' };
const PAGES_GZIP = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.wasm']);

/**
 * Phát thư mục root ở cổng port (0 = cổng trống bất kỳ). Trả về {server, port, url, requests, close()}.
 * opts.deny(đường-dẫn): trả về true thì máy chủ coi như không có file đó (404) — kiểm thử dùng để giả lập bản cài thiếu file.
 * opts.swap(đường-dẫn, chuỗi-truy-vấn): trả về đường dẫn một file khác thì phát file đó — giả lập CDN còn giữ file bản cũ.
 * opts.pages = '/quet-tl/': phát ở thư mục con đó, theo cách của GitHub Pages: đệm 10 phút (max-age=600), ETag + 304, nén
 * gzip, kiểu nội dung của Pages, thiếu "/" ở cuối thì chuyển hướng, chỉ nhận GET / HEAD.
 */
export function startServer(root, port = 0, host = '127.0.0.1', opts = {}) {
  const base = path.resolve(root);
  const prefix = opts.pages || '/';
  const requests = [];
  const server = http.createServer((req, res) => {
    let rel;
    let query;
    try {
      const u = new URL(req.url, 'http://x');
      rel = decodeURIComponent(u.pathname);
      query = u.search;
    } catch (e) {
      res.writeHead(400).end();
      return;
    }
    requests.push(req.method + ' ' + rel);
    const none = (code, text) => res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
    if (opts.pages) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        none(405, 'Not Allowed');
        return;
      }
      if (rel + '/' === prefix) {
        res.writeHead(301, { location: prefix + query }).end();
        return;
      }
      if (!rel.startsWith(prefix)) {
        none(404, 'Không có file này');
        return;
      }
      rel = rel.slice(prefix.length - 1);
    }
    if (opts.deny && opts.deny(rel)) {
      none(404, 'Không có file này');
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(base, '.' + rel);
    if (file !== base && !file.startsWith(base + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    const from = (opts.swap && opts.swap(rel, query)) || file;
    fs.stat(from, (err, st) => {
      if (err || !st.isFile()) {
        none(404, 'Không có file này');
        return;
      }
      const ext = path.extname(file).toLowerCase();
      if (opts.pages) {
        let data = fs.readFileSync(from);
        const etag = '"' + crypto.createHash('sha256').update(data).digest('hex').slice(0, 20) + '"';
        const head = {
          'content-type': PAGES_TYPES[ext] || TYPES[ext] || 'application/octet-stream', 'cache-control': 'max-age=600', etag,
          'last-modified': st.mtime.toUTCString(), 'access-control-allow-origin': '*', vary: 'Accept-Encoding',
        };
        if ((req.headers['if-none-match'] || '').includes(etag)) {
          res.writeHead(304, head).end();
          return;
        }
        if (PAGES_GZIP.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
          data = zlib.gzipSync(data, { level: 5 });
          head['content-encoding'] = 'gzip';
          head.etag = 'W/' + etag;
        }
        head['content-length'] = data.length;
        res.writeHead(200, head);
        res.end(req.method === 'HEAD' ? undefined : data);
        return;
      }
      res.writeHead(200, {
        'content-type': TYPES[ext] || 'application/octet-stream',
        'content-length': st.size,
        'cache-control': 'no-cache',
      });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(from).pipe(res);
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const p = server.address().port;
      resolve({
        server, port: p, url: 'http://' + (host === '127.0.0.1' ? 'localhost' : host) + ':' + p + prefix, requests,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = process.argv[2] || path.join(here, '..', 'dist');
  const s = await startServer(dir, Number(process.argv[3] || 8080), process.env.HOST || '127.0.0.1', { pages: process.env.PAGES });
  console.log('Đang phát ' + path.resolve(dir) + ' tại ' + s.url + ' (Ctrl+C để dừng)');
}
