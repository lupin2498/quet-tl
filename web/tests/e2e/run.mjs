#!/usr/bin/env node
// Kiểm thử giao diện tự động của bản web (PWA) trên trình duyệt thật (Playwright) — tương ứng tests/android/run_tests.py.
//
//   node web/tests/e2e/run.mjs [--dist web/dist] [--out <thư-mục-kết-quả>] [--browser chromium|firefox|webkit]
//                              [--only <biểu-thức>] [--inputs <thư-mục>] [--headed] [--pages /quet-tl/] [--url <địa-chỉ>]
//
// --pages: phát bản dựng ở thư mục con đó theo cách của GitHub Pages (đệm 10 phút, nén gzip — xem serve.mjs). --url: thử
// trang ĐANG đặt trên mạng thay cho máy chủ tại chỗ (bản dựng ở --dist phải đúng là bản đó; dùng kèm --only, vài bước tự
// mở máy chủ riêng nên không nói gì về trang ấy).
//
// Mỗi bước chạy trong một ngữ cảnh trình duyệt riêng (kho lưu trữ trống) trên bản dựng web/dist phát qua máy chủ tại chỗ.
// Kết quả: <out>/summary.md (bảng các bước + ghi chú), ảnh màn hình, các file xuất ra (PDF / JPG / DOCX — kiểm tiếp bằng
// tests/tools/check_pdfs.py, check_docx_zip.py). Mã thoát khác 0 nếu có bước lỗi. Biến môi trường TEST_ONLY = --only.
// summary.md được ghi lại sau TỪNG bước (dòng đầu ghi "đang chạy"): lượt chạy bị dừng giữa chừng vẫn để lại kết quả các
// bước đã xong. Một bước chạy quá STEP_TIMEOUT_S giây (mặc định 360) bị coi là treo: bước đó lỗi, trình duyệt được mở lại.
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
import './steps_edge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', '..');
const REPO = path.resolve(WEB, '..');

function args() {
  const a = { dist: path.join(WEB, 'dist'), out: path.join(WEB, 'build', 'e2e'), browser: 'chromium', only: process.env.TEST_ONLY || '', inputs: '', pages: '', url: '', from: '', headed: false };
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
if (A.from && !fs.existsSync(path.join(A.from, 'sw.js'))) {
  console.error('--from ' + A.from + ': không phải một bản dựng của ứng dụng (thiếu sw.js).');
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
let browser = await type.launch(launchOpts);
const browserVersion = browser.version();
const STEP_TIMEOUT = Math.max(30, Number(process.env.STEP_TIMEOUT_S) || 360) * 1000;
/** Chờ p tối đa ms mili giây (việc dọn dẹp trên trình duyệt đã treo không được làm treo cả lượt chạy). */
const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
const srv = A.url ? { url: A.url, requests: [], close: async () => {} } : await startServer(A.dist, 0, '127.0.0.1', { pages: A.pages });
const swManifest = (() => {
  const m = /const MANIFEST = (\{.*\});/.exec(fs.readFileSync(path.join(A.dist, 'sw.js'), 'utf8'));
  return m ? JSON.parse(m[1]) : null;
})();

const env = {
  url: srv.url, origin: new URL(srv.url).origin, srv, dist: path.resolve(A.dist), browserName: A.browser, pw,
  /** Bản dựng đang đặt trên mạng (nhánh gh-pages): bước "Cập nhật từ bản đang đặt trên mạng" cài bản này trước. */
  from: A.from ? path.resolve(A.from) : '',
  get browser() {
    return browser;
  },
  images: path.join(REPO, 'tests', 'images'), inputs, out: A.out, repo: REPO, web: WEB, manifest: swManifest,
  version: /VERSION = '([^']*)'/.exec(fs.readFileSync(path.join(A.dist, 'js', 'version.js'), 'utf8'))[1],
  build: /BUILD = '([^']*)'/.exec(fs.readFileSync(path.join(A.dist, 'js', 'version.js'), 'utf8'))[1],
};

const notes = [];
/** Lịch sử trình duyệt (xem ui.js): tổng số lệnh lùi không có kết quả / popstate tới muộn / pushState bị từ chối qua mọi bước. */
const backTotals = { lost: 0, late: 0, pushFail: 0 };
let renamedDownloads = 0;
const results = [];
const foreign = new Set();
const only = A.only ? new RegExp(A.only, 'i') : null;

/** Ghi summary.md theo các kết quả đang có; running = tên bước đang chạy (lượt chạy chưa xong). */
function writeSummary(running) {
  const done = results.filter((r) => !r.skipped);
  const ok = done.filter((r) => r.ok).length;
  const lines = ['# Kết quả kiểm thử bản web (PWA)', '', 'Trình duyệt: ' + A.browser + ' ' + browserVersion + ' — bản ' + env.version + ' (' + env.build + ')' + (only ? ' — CHỈ các bước khớp `' + A.only + '`' : ''), ''];
  if (running != null) lines.push('**LƯỢT CHẠY CHƯA XONG** — đang ở bước: ' + (running || '(kết thúc)'), '');
  lines.push('**' + ok + '/' + done.length + ' bước đạt**', '', '| Bước | Kết quả | Giây |', '|---|---|---|');
  for (const r of results) lines.push('| ' + r.name + ' | ' + (r.skipped ? '➖ ' + r.skipped : r.ok ? '✅' : '❌ ' + r.message.split('\n')[0].replace(/\|/g, '\\|')) + ' | ' + (r.skipped ? '' : r.sec.toFixed(1)) + ' |');
  const all = notes.slice();
  if (backTotals.lost || backTotals.late || backTotals.pushFail) {
    all.push('Lịch sử trình duyệt: ' + backTotals.lost + ' lệnh lùi không có kết quả, ' + backTotals.late + ' popstate tới muộn, ' + backTotals.pushFail + ' lần pushState bị từ chối (ứng dụng tự chỉnh lại)');
  }
  if (renamedDownloads) all.push('Trình duyệt đổi tên ' + renamedDownloads + ' file tải về (dấu cách thành "_"); bộ kiểm thử so theo tên ứng dụng yêu cầu');
  if (all.length) lines.push('', 'Ghi chú:', ...all.map((n) => '- ' + n));
  fs.writeFileSync(path.join(A.out, 'summary.md'), lines.join('\n') + '\n');
  return { ok, total: done.length };
}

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
      // WebKit: khi chụp, Playwright chèn tạm một thẻ <style> vào trang (để đồng bộ hoạt ảnh) -> trình duyệt báo vi phạm CSP
      // và ghi một dòng console.error. Đó là việc của công cụ thử, không phải của trang: bỏ các dòng sinh ra trong lúc chụp.
      const wk = A.browser === 'webkit';
      const nCsp = wk ? await s.page.evaluate(() => (window.__t ? window.__t.csp.length : 0)).catch(() => 0) : 0;
      const nErr = s.errors.length;
      await s.page.screenshot({ path: path.join(A.out, 'shots', name + '.png') }).catch(() => {});
      if (!wk) return;
      await s.page.evaluate((n) => new Promise((done) => setTimeout(() => {
        const c = window.__t ? window.__t.csp : [];
        for (let i = c.length - 1; i >= n; i--) if (/^style-src(-elem)? inline$/.test(c[i])) c.splice(i, 1);
        done();
      }, 60)), nCsp).catch(() => {});
      for (let i = s.errors.length - 1; i >= nErr; i--) if (/Refused to apply a stylesheet/.test(s.errors[i])) s.errors.splice(i, 1);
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
  writeSummary(st.name);
  const t0 = Date.now();
  let error = null;
  let hung = false;
  let timer = null;
  try {
    if (!browser.isConnected()) browser = await type.launch(launchOpts);
    const run = st.fn(t);
    run.catch(() => {}); // bước bị dừng vì quá giờ còn kết thúc sau (khi phiên của nó bị đóng): lỗi đó không tính nữa
    try {
      await Promise.race([run, new Promise((_, reject) => {
        timer = setTimeout(() => {
          hung = true;
          reject(new Fail('Bước chạy quá ' + Math.round(STEP_TIMEOUT / 1000) + ' giây — coi là treo, dừng bước'));
        }, STEP_TIMEOUT);
      })]);
    } finally {
      clearTimeout(timer);
    }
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
      fs.writeFileSync(path.join(A.out, 'fail_' + id + (k ? '_' + k : '') + '.log'), s.logs.slice(-200).join('\n') + '\n');
      await within(s.page.screenshot({ path: path.join(A.out, 'fail_' + id + (k ? '_' + k : '') + '.png'), timeout: 15000 }), 20000);
      k++;
    }
  }
  for (const s of sessions) {
    const bs = await within(s.page.evaluate(() => (window.__qtl && window.__qtl.backStats ? { ...window.__qtl.backStats } : null)).catch(() => null), 5000);
    if (bs) for (const k of Object.keys(backTotals)) backTotals[k] += bs[k] || 0;
    renamedDownloads += s.renamed || 0;
  }
  for (const s of sessions) await within(s.close(), 20000);
  if (hung) {
    // trang treo có thể giữ luôn cả trình duyệt: mở trình duyệt mới cho các bước sau
    await within(browser.close(), 20000);
    browser = await type.launch(launchOpts);
  }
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
  if (st.needs && !env[st.needs]) {
    results.push({ name: st.name, ok: true, sec: 0, skipped: 'cần --' + st.needs });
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

await within(browser.close(), 20000);
await srv.close();

const { ok, total } = writeSummary(null);
console.log('\n' + ok + '/' + total + ' bước đạt — ' + path.join(A.out, 'summary.md'));
process.exit(ok === total && total > 0 ? 0 : 1);
