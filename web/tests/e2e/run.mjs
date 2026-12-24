#!/usr/bin/env node
// Kiểm thử giao diện tự động của bản web (PWA) trên trình duyệt thật (Playwright) — tương ứng tests/android/run_tests.py.
//
//   node web/tests/e2e/run.mjs [--dist web/dist] [--out <thư-mục-kết-quả>] [--browser chromium|firefox|webkit]
//                              [--only <biểu-thức>] [--inputs <thư-mục>] [--headed]
//
// Mỗi bước chạy trong một ngữ cảnh trình duyệt riêng (kho lưu trữ trống) trên bản dựng web/dist phát qua máy chủ tại chỗ.
// Kết quả: <out>/summary.md (bảng các bước + ghi chú), ảnh màn hình, các file xuất ra (PDF / JPG / DOCX — kiểm tiếp bằng
// tests/tools/check_pdfs.py, check_docx_zip.py). Mã thoát khác 0 nếu có bước lỗi. Biến môi trường TEST_ONLY = --only.
//
// Ảnh thử: tests/images (ảnh tổng hợp) + các file do make_inputs.py sinh (--inputs; thiếu thì tự chạy python3).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startServer } from '../serve.mjs';
import { playwright, Session, Fail, initScript } from './lib.mjs';
import { steps } from './steps.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', '..');
const REPO = path.resolve(WEB, '..');

function args() {
  const a = { dist: path.join(WEB, 'dist'), out: path.join(WEB, 'build', 'e2e'), browser: 'chromium', only: process.env.TEST_ONLY || '', inputs: '', headed: false };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    const k = v[i];
    if (k === '--headed') a.headed = true;
    else if (k.startsWith('--') && k.slice(2) in a && i + 1 < v.length) a[k.slice(2)] = v[++i];
    else {
      console.error('Tham số lạ: ' + k);
      process.exit(2);
    }
  }
  return a;
}

const A = args();
if (!fs.existsSync(path.join(A.dist, 'index.html')) || !fs.existsSync(path.join(A.dist, 'core.js'))) {
  console.error('Chưa có bản dựng ở ' + A.dist + ' — chạy web/build.sh trước.');
  process.exit(2);
}
fs.rmSync(A.out, { recursive: true, force: true });
fs.mkdirSync(A.out, { recursive: true });

// ảnh thử sinh thêm (EXIF, PNG, WebP, ảnh lớn, tệp hỏng)
let inputs = A.inputs;
if (!inputs) {
  inputs = fs.mkdtempSync(path.join(os.tmpdir(), 'qtl-e2e-in-'));
  execFileSync('python3', [path.join(HERE, 'make_inputs.py'), inputs], { stdio: ['ignore', 'inherit', 'inherit'] });
}

const pw = playwright();
const type = pw[A.browser];
if (!type) {
  console.error('Không có trình duyệt "' + A.browser + '"');
  process.exit(2);
}
// Locale UTF-8: không có thì Chromium trên Linux không giữ được tên file có dấu tiếng Việt khi tải về (thành "download")
const launchOpts = { headless: !A.headed, env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } };
if (A.browser === 'chromium') {
  // máy ảnh / micro giả cho bước xin quyền; không cần GPU
  launchOpts.args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
}
const browser = await type.launch(launchOpts);
const srv = await startServer(A.dist);
const swManifest = (() => {
  const m = /const MANIFEST = (\{.*\});/.exec(fs.readFileSync(path.join(A.dist, 'sw.js'), 'utf8'));
  return m ? JSON.parse(m[1]) : null;
})();

const env = {
  url: srv.url, origin: new URL(srv.url).origin, srv, dist: path.resolve(A.dist), browserName: A.browser, browser, pw,
  images: path.join(REPO, 'tests', 'images'), inputs, out: A.out, repo: REPO, web: WEB, manifest: swManifest,
  version: /VERSION = '([^']*)'/.exec(fs.readFileSync(path.join(A.dist, 'js', 'version.js'), 'utf8'))[1],
  build: /BUILD = '([^']*)'/.exec(fs.readFileSync(path.join(A.dist, 'js', 'version.js'), 'utf8'))[1],
};

const notes = [];
const results = [];
const foreign = new Set();
const only = A.only ? new RegExp(A.only, 'i') : null;

function slug(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase().slice(0, 60);
}

async function runStep(st, index) {
  const sessions = [];
  const id = String(index + 1).padStart(2, '0') + '_' + slug(st.name);
  const t = {
    env,
    name: st.name,
    browser: A.browser,
    out: A.out,
    img: (n) => path.join(env.images, n),
    extra: (n) => path.join(env.inputs, n),
    note: (text) => notes.push(text),
    log: (text) => console.log('     ' + text),
    /** Lưu một file kết quả vào thư mục out (theo thư mục con). */
    save(rel, bytes) {
      const f = path.join(A.out, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, bytes);
      return f;
    },
    dir(rel) {
      const d = path.join(A.out, rel);
      fs.mkdirSync(d, { recursive: true });
      return d;
    },
    async shot(s, name) {
      await s.page.screenshot({ path: path.join(A.out, 'shots', name + '.png') }).catch(() => {});
    },
    /**
     * Mở một phiên mới (ngữ cảnh trình duyệt riêng). opts: {viewport, touch, dpr, share: 'ok' | 'deny' | 'abort', ios,
     * launch: giả lập "Mở bằng" (launchQueue), url, noStart, context: tuỳ chọn thêm của Playwright}.
     */
    async open(opts = {}) {
      const ctx = await browser.newContext({
        viewport: opts.viewport || { width: 412, height: 915 },
        deviceScaleFactor: opts.dpr || 1,
        hasTouch: !!opts.touch,
        isMobile: A.browser !== 'firefox' && !!opts.mobile,
        acceptDownloads: true,
        locale: 'vi-VN',
        serviceWorkers: 'allow',
        ...(opts.context || {}),
      });
      await ctx.addInitScript(initScript, { share: opts.share || 'none', ios: !!opts.ios, launch: !!opts.launch });
      const page = await ctx.newPage();
      const s = new Session(env, ctx, page);
      ctx.on('request', (r) => {
        const u = r.url();
        s.requests.push(u);
        if (!/^(blob:|data:|about:)/.test(u) && new URL(u).origin !== new URL(opts.url || env.url).origin) foreign.add(u);
      });
      sessions.push(s);
      if (!opts.noStart) await s.start(opts.url);
      return s;
    },
    /** Mở thêm một thẻ trong cùng ngữ cảnh với phiên s (chung kho lưu trữ + service worker). opts: {url, noStart}. */
    async tab(s, opts = {}) {
      const page = await s.ctx.newPage();
      const s2 = new Session(env, s.ctx, page);
      s2.requests = s.requests;
      sessions.push(s2);
      if (opts.noStart) await page.goto(opts.url || s.page.url());
      else await s2.start(opts.url || s.page.url());
      return s2;
    },
  };
  fs.mkdirSync(path.join(A.out, 'shots'), { recursive: true });
  const t0 = Date.now();
  let error = null;
  try {
    await st.fn(t);
    // lỗi âm thầm: console.error, lỗi chưa bắt, vi phạm chính sách nội dung
    for (const s of sessions) {
      const csp = await s.page.evaluate(() => (window.__t ? window.__t.csp : [])).catch(() => []);
      if (csp.length) throw new Fail('Vi phạm CSP: ' + csp.slice(0, 3).join('; '));
      if (s.errors.length) throw new Fail('Lỗi trong trình duyệt: ' + s.errors.slice(0, 3).join(' | '));
    }
  } catch (e) {
    error = e;
    let k = 0;
    for (const s of sessions) {
      await s.page.screenshot({ path: path.join(A.out, 'fail_' + id + (k ? '_' + k : '') + '.png') }).catch(() => {});
      fs.writeFileSync(path.join(A.out, 'fail_' + id + (k ? '_' + k : '') + '.log'), s.logs.slice(-200).join('\n') + '\n');
      k++;
    }
  }
  for (const s of sessions) await s.close();
  const sec = (Date.now() - t0) / 1000;
  const message = error ? (error instanceof Fail ? error.message : String(error.stack || error.message || error)).split('\n').slice(0, error instanceof Fail ? 1 : 6).join('\n') : '';
  results.push({ name: st.name, ok: !error, sec, message });
  console.log((error ? 'LỖI  ' : 'đạt  ') + st.name + ' (' + sec.toFixed(1) + ' s)' + (error ? '\n     ' + message.replace(/\n/g, '\n     ') : ''));
}

let ran = 0;
for (let i = 0; i < steps.length; i++) {
  const st = steps[i];
  if (only && !only.test(st.name)) continue;
  if (st.browsers && !st.browsers.includes(A.browser)) {
    results.push({ name: st.name, ok: true, sec: 0, skipped: 'chỉ chạy trên ' + st.browsers.join(', ') });
    continue;
  }
  ran++;
  await runStep(st, i);
}

// không yêu cầu nào đi ra ngoài máy chủ của ứng dụng
if (foreign.size) {
  results.push({ name: 'Không gửi gì ra ngoài', ok: false, sec: 0, message: 'Có yêu cầu tới máy chủ khác: ' + [...foreign].slice(0, 5).join(', ') });
} else if (ran) {
  results.push({ name: 'Không gửi gì ra ngoài (mọi yêu cầu chỉ tới máy chủ của ứng dụng)', ok: true, sec: 0 });
}

await browser.close();
await srv.close();

const done = results.filter((r) => !r.skipped);
const ok = done.filter((r) => r.ok).length;
const lines = ['# Kết quả kiểm thử bản web (PWA)', '', 'Trình duyệt: ' + A.browser + ' ' + browser.version() + ' — bản ' + env.version + ' (' + env.build + ')' + (only ? ' — CHỈ các bước khớp `' + A.only + '`' : ''), '',
  '**' + ok + '/' + done.length + ' bước đạt**', '', '| Bước | Kết quả | Giây |', '|---|---|---|'];
for (const r of results) lines.push('| ' + r.name + ' | ' + (r.skipped ? '➖ ' + r.skipped : r.ok ? '✅' : '❌ ' + r.message.split('\n')[0].replace(/\|/g, '\\|')) + ' | ' + (r.skipped ? '' : r.sec.toFixed(1)) + ' |');
if (notes.length) lines.push('', 'Ghi chú:', ...notes.map((n) => '- ' + n));
fs.writeFileSync(path.join(A.out, 'summary.md'), lines.join('\n') + '\n');
console.log('\n' + ok + '/' + done.length + ' bước đạt — ' + path.join(A.out, 'summary.md'));
process.exit(ok === done.length && done.length > 0 ? 0 : 1);
