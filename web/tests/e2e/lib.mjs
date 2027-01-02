// Phần dùng chung của bộ kiểm thử giao diện bản web: mở trình duyệt, một "phiên" (ngữ cảnh trình duyệt riêng, kho lưu trữ
// trống) cho mỗi bước, các thao tác hay dùng (bấm nút có chờ bộ chặn chạm đúp, chọn file, chờ xử lý xong, đọc file đã
// xuất), bộ đọc .docx / .pdf tối giản để kiểm nội dung file xuất ra.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);

/** Playwright không nằm trong package.json của web/ (CI và máy phát triển cài riêng, kèm trình duyệt hợp phiên bản). */
export function playwright() {
  try {
    return require('playwright');
  } catch (e) {
    throw new Error('Thiếu Playwright: chạy "npm i --no-save playwright && npx playwright install chromium" trong web/ (hoặc đặt NODE_PATH tới nơi đã cài).');
  }
}

/** Dòng console của trình duyệt không phải lỗi của ứng dụng. */
const NOISE = [
  // Tesseract (wasm) in cảnh báo ra stderr khi nạp mô hình / ước lượng độ phân giải
  /^Warning: Parameter not found/i, /Estimating resolution as/i, /^Detected \d+ diacritics/i, /Empty page!!/i, /^Image too small to scale/i,
  /^Line cannot be recognized/i, /Warning\. Invalid resolution/i,
  // trình duyệt báo việc của nó, không phải của trang
  /Download the React DevTools/i, /\[Violation\]/, /willReadFrequently/,
];

export function isNoise(text) {
  return NOISE.some((re) => re.test(text));
}

export class Fail extends Error {}

export function check(cond, message) {
  if (!cond) throw new Fail(message);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Bỏ dấu tiếng Việt, về chữ thường (so chữ nhận dạng không kể dấu). */
export function fold(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

// ---------------------------------------------------------------- phiên làm việc

/** Chạy trong trang trước mọi mã của ứng dụng: ghi vi phạm CSP, lỗi chưa bắt; tuỳ chọn giả lập bảng chia sẻ. */
function initScript(opts) {
  window.__t = { csp: [], shared: [], shareMode: opts.share || 'none' };
  document.addEventListener('securitypolicyviolation', (ev) => {
    window.__t.csp.push(ev.violatedDirective + ' ' + ev.blockedURI);
  });
  if (opts.share && opts.share !== 'none') {
    // 'ok': bảng chia sẻ nhận file; 'deny': trình duyệt từ chối vì hết hạn cú bấm (NotAllowedError) rồi lần sau nhận;
    // 'abort': người dùng đóng bảng chia sẻ
    let denied = false;
    navigator.canShare = (d) => !!(d && d.files && d.files.length);
    navigator.share = async (d) => {
      const mode = window.__t.shareMode;
      if (mode === 'deny' && !denied) {
        denied = true;
        throw new DOMException('hết hạn cú bấm', 'NotAllowedError');
      }
      if (mode === 'abort') throw new DOMException('đã đóng', 'AbortError');
      window.__t.shared.push({ title: d.title || '', files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) });
    };
  }
  if (opts.launch) {
    // "Mở bằng" trên máy tính: giữ hàm nhận của ứng dụng để bước thử gọi như hệ điều hành
    const q = {
      setConsumer(fn) {
        window.__t.launchConsumer = fn;
      },
    };
    try {
      Object.defineProperty(window, 'launchQueue', { value: q, configurable: true });
    } catch (e) { /* trình duyệt không cho thay */ }
  }
  if (opts.ios) {
    // điện thoại iPhone: "Lưu" đi qua bảng chia sẻ (xem exporter.js)
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
  }
}

export class Session {
  constructor(env, ctx, page) {
    this.env = env;
    this.ctx = ctx;
    this.page = page;
    /** Mọi dòng console + lỗi trang (để in khi bước lỗi). */
    this.logs = [];
    /** Lỗi của ứng dụng: console.error / lỗi chưa bắt / yêu cầu hỏng, đã bỏ các dòng nhiễu đã biết. */
    this.errors = [];
    this.requests = [];
    this.downloads = [];
    /** Bước đang cố ý gây lỗi (tệp hỏng, mất mạng...): các dòng khớp không tính là lỗi. */
    this.allowed = [];
    /** Số lượt `page.reload()` đang chạy. */
    this.reloading = 0;
    this.watch(page);
  }

  watch(page) {
    page.on('console', (m) => {
      const text = m.text();
      this.logs.push('[' + m.type() + '] ' + text);
      if (this.cancelled(text)) return;
      if (m.type() === 'error' && !isNoise(text) && !this.allowed.some((re) => re.test(text))) this.errors.push('console.error: ' + text);
    });
    page.on('pageerror', (e) => {
      const text = String((e && (e.stack || e.message)) || e);
      this.logs.push('[pageerror] ' + text);
      if (this.cancelled(text)) return;
      if (!this.allowed.some((re) => re.test(text))) this.errors.push('lỗi chưa bắt: ' + text.split('\n')[0]);
    });
    page.on('requestfailed', (r) => {
      const text = r.url() + ' ' + ((r.failure() && r.failure().errorText) || '');
      this.logs.push('[requestfailed] ' + text);
      if (/blob:|ERR_ABORTED|NS_BINDING_ABORTED|cancelled|Load request cancelled/i.test(text)) return; // tải về / điều hướng bị thay
      if (!this.allowed.some((re) => re.test(text))) this.errors.push('yêu cầu hỏng: ' + text);
    });
    page.on('download', (d) => this.downloads.push(d));
    const reload = page.reload.bind(page);
    page.reload = async (options) => {
      this.reloading++;
      try {
        return await reload(options);
      } finally {
        this.reloading--;
      }
    };
  }

  /**
   * Tải lại trang huỷ các lần đọc ảnh đang dở của trang CŨ; WebKit báo chúng thành lỗi chưa bắt, kể cả khi mã đã bắt.
   * Chỉ bỏ đúng hai lỗi này, chỉ trong lúc đang tải lại — ngoài lúc đó chúng là lỗi thật.
   */
  cancelled(text) {
    return this.reloading > 0 && /Cannot load blob|NotReadableError/.test(text);
  }

  /** Mở trang ứng dụng và chờ khởi động xong. */
  async start(url) {
    await this.page.goto(url || this.env.url);
    await this.ready();
    return this;
  }

  async ready() {
    await this.page.waitForFunction(() => window.__qtl && window.__qtl.ready === true, null, { timeout: 30000 });
  }

  async close() {
    await this.ctx.close().catch(() => {});
  }

  /** Cho phép các dòng lỗi khớp biểu thức (bước cố ý gây lỗi). */
  allow(...res) {
    this.allowed.push(...res);
  }

  // ------------------------------------------------------------ màn hình

  /** Nhãn (aria-label) của màn hình trên cùng. */
  top() {
    return this.page.evaluate(() => {
      const s = window.__qtl.topScreen();
      return s ? s.el.getAttribute('aria-label') : null;
    });
  }

  screenCount() {
    return this.page.evaluate(() => window.__qtl.screenCount());
  }

  /** Chờ màn hình có nhãn này lên trên cùng; trả về locator của nó. */
  async screen(label, timeout = 30000) {
    await this.page.waitForFunction((l) => {
      const s = window.__qtl && window.__qtl.topScreen && window.__qtl.topScreen();
      return !!s && s.el.getAttribute('aria-label') === l;
    }, label, { timeout }).catch(async () => {
      throw new Fail('Không tới màn hình "' + label + '" (đang ở "' + (await this.top().catch(() => '?')) + '")');
    });
    return this.page.locator('section.screen[aria-label="' + label + '"]:not([aria-hidden="true"])').last();
  }

  /** Hộp thoại đang mở trên cùng (null nếu không có). */
  dialog() {
    return this.page.locator('.modal-layer').last().locator('.dialog');
  }

  async dialogLabel() {
    const n = await this.page.locator('.modal-layer').count();
    if (!n) return null;
    return this.dialog().getAttribute('aria-label');
  }

  /** Chờ hộp thoại có nhãn này. */
  async waitDialog(label, timeout = 15000) {
    const loc = this.page.locator('.modal-layer .dialog[aria-label="' + label + '"]');
    await loc.last().waitFor({ state: 'visible', timeout }).catch(() => {
      throw new Fail('Không thấy hộp thoại "' + label + '"');
    });
    return loc.last();
  }

  async noDialog(timeout = 15000) {
    await this.page.waitForFunction(() => !document.querySelector('.modal-layer'), null, { timeout }).catch(() => {
      throw new Fail('Hộp thoại không đóng');
    });
  }

  /** Chờ thông báo ngắn chứa chuỗi này; trả về nguyên văn. */
  async toast(part, timeout = 15000) {
    const h = await this.page.waitForFunction((p) => {
      const t = document.querySelector('.toast');
      return t && t.textContent.includes(p) ? t.textContent : null;
    }, part, { timeout }).catch(() => null);
    if (!h) {
      const cur = await this.page.evaluate(() => {
        const t = document.querySelector('.toast');
        return t ? t.textContent : '(không có)';
      });
      throw new Fail('Không thấy thông báo "' + part + '" (đang hiện: ' + cur + ')');
    }
    return h.jsonValue();
  }

  // ------------------------------------------------------------ thao tác

  /** Chờ bộ chặn chạm đúp của ứng dụng nhả (nút vừa hiện / vừa bấm nút khác thì chưa nhận cú bấm). */
  async tapReady() {
    await this.page.waitForFunction(() => window.__qtl && window.__qtl.tapReady(), null, { timeout: 10000 });
  }

  loc(target, scope) {
    if (typeof target !== 'string') return target;
    const root = scope || this.page;
    return root.getByRole('button', { name: target, exact: true });
  }

  /**
   * Bấm một nút: target là tên nút (đúng nguyên văn) hoặc locator. Nút nằm trong hộp thoại / màn hình trên cùng (phần bị
   * che có thuộc tính inert nên không khớp).
   */
  async tap(target, opts = {}) {
    const l = this.loc(target, opts.scope).first();
    await l.waitFor({ state: 'visible', timeout: opts.timeout || 15000 }).catch(() => {
      throw new Fail('Không thấy nút ' + (typeof target === 'string' ? '"' + target + '"' : String(target).replace(/^locator\('?|'?\)$/g, '').slice(0, 120)));
    });
    await this.tapReady();
    await l.click({ timeout: opts.timeout || 15000 });
  }

  /** Rời Xóa thông minh / Đánh dấu khi đã sửa gì đó: ✕ rồi chọn bỏ các thay đổi. */
  async discard() {
    await this.tap('Hủy');
    await this.tap('Bỏ thay đổi', { scope: await this.waitDialog('Bỏ các thay đổi?') });
  }

  /** Bấm một mục của thực đơn đang mở. */
  async menuItem(text) {
    const d = this.dialog();
    const item = d.locator('button.item', { hasText: text }).first();
    await item.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {
      throw new Fail('Thực đơn không có mục "' + text + '"');
    });
    await this.tapReady();
    await item.click();
  }

  /** Chạy trigger() và trao các file cho bộ chọn file mà nó mở ra. */
  async pick(trigger, files) {
    const [fc] = await Promise.all([
      this.page.waitForEvent('filechooser', { timeout: 15000 }).catch(() => {
        throw new Fail('Bộ chọn ảnh không mở');
      }),
      trigger(),
    ]);
    await fc.setFiles(files);
    return fc;
  }

  /** Kéo chuột qua các điểm (toạ độ màn hình). */
  async drag(points, steps = 6) {
    await this.tapReady();
    const m = this.page.mouse;
    await m.move(points[0][0], points[0][1]);
    await m.down();
    for (let i = 1; i < points.length; i++) await m.move(points[i][0], points[i][1], { steps });
    await m.up();
  }

  /**
   * Cử chỉ chạm thật bằng một / nhiều ngón (chỉ Chromium, phiên mở với touch: true). frames: các khung hình liên tiếp,
   * mỗi khung là mảng điểm [[x, y], ...] (mỗi phần tử một ngón, cùng thứ tự ở mọi khung).
   */
  async touch(frames, stepMs = 16) {
    await this.tapReady();
    if (!this.cdp) this.cdp = await this.ctx.newCDPSession(this.page);
    const pts = (f) => f.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id, radiusX: 4, radiusY: 4, force: 1 }));
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(frames[0]) });
    for (let i = 1; i < frames.length; i++) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(frames[i]) });
      await sleep(stepMs);
    }
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  /** Chụm / dang hai ngón: hai ngón đi từ cặp điểm from tới cặp điểm to. */
  async pinch(from, to, steps = 12) {
    const frames = [];
    for (let i = 0; i <= steps; i++) {
      const k = i / steps;
      frames.push(from.map(([x, y], j) => [x + (to[j][0] - x) * k, y + (to[j][1] - y) * k]));
    }
    await this.touch(frames);
  }

  /** Kéo qua các điểm cho theo tỉ lệ của khung một phần tử. */
  async dragIn(locator, rel, steps = 6) {
    const b = await locator.boundingBox();
    check(b, 'Không thấy vùng để kéo');
    await this.drag(rel.map(([x, y]) => [b.x + b.width * x, b.y + b.height * y]), steps);
  }

  // ------------------------------------------------------------ trạng thái tài liệu

  /** Tài liệu của màn hình trên cùng (chỉnh sửa / tài liệu): tóm tắt các trường cần kiểm. */
  doc() {
    return this.page.evaluate(() => {
      const s = window.__qtl.topScreen();
      const d = s && s.debug && s.debug.doc;
      if (!d) return null;
      const P = window.__qtl.Processor;
      return {
        id: d.id, title: d.title, draft: d.draft, deleted: d.deleted, header: d.header,
        busy: P.busy(d),
        pages: d.pages.map((p) => ({
          id: p.id, filter: p.filter, rot: p.rot, out: p.out, ver: p.ver, quad: p.quad ? Array.from(p.quad) : null, auto: p.auto,
          erase: p.erase, marks: p.marks, finger: p.finger, fingerOff: !!p.fingerOff, src: p.src, srcW: p.srcW, srcH: p.srcH, hdr: p.hdr || null,
          current: P.isCurrent(p), error: P.lastError(d, p) ? String(P.lastError(d, p).message || P.lastError(d, p)) : null,
        })),
      };
    });
  }

  /** Chờ mọi trang của tài liệu trên màn hình được xử lý xong (ảnh kết quả đúng với tham số hiện tại). */
  async idle(timeout = 120000) {
    await this.page.waitForFunction(() => {
      const s = window.__qtl.topScreen();
      const d = s && s.debug && s.debug.doc;
      if (!d) return false;
      const P = window.__qtl.Processor;
      return !P.busy(d) && d.pages.length > 0 && d.pages.every((p) => P.isCurrent(p) || P.lastError(d, p));
    }, null, { timeout }).catch(() => {
      throw new Fail('Xử lý trang không xong trong ' + Math.round(timeout / 1000) + ' giây');
    });
    const d = await this.doc();
    const bad = d.pages.findIndex((p) => p.error);
    check(bad < 0, 'Trang ' + (bad + 1) + ' không xử lý được: ' + (bad >= 0 ? d.pages[bad].error : ''));
    return d;
  }

  /**
   * Số đo của ảnh kết quả trang i: kích thước + độ sáng trung bình của lưới gx x gy ô (0..255) — đủ để biết ảnh có đổi
   * không, đổi ở đâu, mà không phải chép cả ảnh ra khỏi trang.
   */
  pageStats(i, gx = 8, gy = 10, which = 'out') {
    return this.page.evaluate(async ({ i, gx, gy, which }) => {
      const s = window.__qtl.topScreen();
      const d = s.debug.doc;
      const p = d.pages[i];
      const blob = await window.__qtl.Store.getFile(d, p[which]);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      try {
        const im = new Image();
        im.src = url;
        await im.decode();
        const W = im.naturalWidth, H = im.naturalHeight;
        const k = Math.min(1, 800 / Math.max(W, H));
        const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(im, 0, 0, w, h);
        const px = ctx.getImageData(0, 0, w, h).data;
        const cells = [], sat = [];
        let dark = 0;
        for (let cy = 0; cy < gy; cy++) {
          for (let cx = 0; cx < gx; cx++) {
            const x0 = Math.floor((cx * w) / gx), x1 = Math.floor(((cx + 1) * w) / gx);
            const y0 = Math.floor((cy * h) / gy), y1 = Math.floor(((cy + 1) * h) / gy);
            let sum = 0, n = 0, sa = 0;
            for (let y = y0; y < y1; y++) {
              for (let x = x0; x < x1; x++) {
                const o = (y * w + x) * 4;
                const r = px[o], g = px[o + 1], b = px[o + 2];
                const l = (r * 299 + g * 587 + b * 114) / 1000;
                sum += l;
                sa += Math.max(r, g, b) - Math.min(r, g, b);
                if (l < 96) dark++;
                n++;
              }
            }
            cells.push(n ? sum / n : 0);
            sat.push(n ? sa / n : 0);
          }
        }
        return { w: W, h: H, size: blob.size, cells, sat, dark: dark / (w * h), mean: cells.reduce((a, b) => a + b, 0) / cells.length };
      } finally {
        URL.revokeObjectURL(url);
      }
    }, { i, gx, gy, which });
  }

  /**
   * Đo các vùng của ảnh kết quả trang i ở độ phân giải đầy đủ. regions: [{box: [x0, y0, x1, y1] chuẩn hoá, kind}] với
   * kind = dark | red | blue | skin | nonwhite (tỷ lệ điểm ảnh thuộc loại đó — cùng định nghĩa với bộ kiểm thử Android)
   * hoặc rows (tỷ lệ điểm tối của từng hàng điểm ảnh, từ trên xuống), redrows (như rows nhưng đếm điểm đỏ). Trả về mảng
   * kết quả theo thứ tự. i là số thứ tự trang, hoặc aria-label của canvas đang hiển thị (ảnh xem trước của màn hình Xóa
   * thông minh / Đánh dấu).
   */
  measure(i, regions, which = 'out') {
    return this.page.evaluate(async ({ i, regions, which }) => {
      let url = null, c = null, own = false;
      try {
        if (typeof i === 'string') {
          // canvas đang hiển thị (màn hình Xóa thông minh / Đánh dấu), tìm theo aria-label
          c = document.querySelector('section.screen:not([aria-hidden="true"]) canvas[aria-label="' + i + '"]');
          if (!c) throw new Error('không thấy canvas "' + i + '"');
        } else {
          const s = window.__qtl.topScreen();
          const d = s.debug.doc;
          const blob = await window.__qtl.Store.getFile(d, d.pages[i][which]);
          url = URL.createObjectURL(blob);
          const im = new Image();
          im.src = url;
          await im.decode();
          c = document.createElement('canvas');
          own = true;
          c.width = im.naturalWidth;
          c.height = im.naturalHeight;
          c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0);
        }
        const W = c.width, H = c.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        const is = {
          dark: (r, g, b) => r * 299 + g * 587 + b * 114 < 128000,
          red: (r, g, b) => r > 140 && g < 115 && b < 115,
          blue: (r, g, b) => b > r + 40 && b > 90,
          skin: (r, g, b) => r > 120 && r - b > 45,
          nonwhite: (r, g, b) => r * 299 + g * 587 + b * 114 < 200000,
        };
        const out = [];
        for (const rg of regions) {
          const x0 = Math.floor(rg.box[0] * W), y0 = Math.floor(rg.box[1] * H);
          const x1 = Math.max(x0 + 1, Math.floor(rg.box[2] * W)), y1 = Math.max(y0 + 1, Math.floor(rg.box[3] * H));
          const w = x1 - x0, h = y1 - y0;
          const px = ctx.getImageData(x0, y0, w, h).data;
          const byRow = rg.kind === 'rows' || rg.kind === 'redrows';
          const f = is[rg.kind === 'rows' ? 'dark' : rg.kind === 'redrows' ? 'red' : rg.kind];
          if (byRow) {
            const rows = [];
            for (let y = 0; y < h; y++) {
              let n = 0;
              for (let x = 0; x < w; x++) {
                const o = (y * w + x) * 4;
                if (f(px[o], px[o + 1], px[o + 2])) n++;
              }
              rows.push(n / w);
            }
            out.push(rows);
          } else {
            let n = 0;
            for (let o = 0; o < px.length; o += 4) if (f(px[o], px[o + 1], px[o + 2])) n++;
            out.push(n / (w * h));
          }
        }
        if (own) c.width = c.height = 0;
        return out;
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    }, { i, regions, which });
  }

  /**
   * Hàm đổi toạ độ chuẩn hoá của trang (0..1, theo ảnh đang hiển thị ở màn hình Xóa thông minh / Đánh dấu) sang toạ độ
   * màn hình.
   */
  async mapper() {
    const r = await this.page.evaluate(() => {
      const d = window.__qtl.topScreen().debug;
      const [W, H] = d.size();
      const b = d.view.el.getBoundingClientRect();
      const a = d.view.toStage(0, 0), c = d.view.toStage(W, H);
      return { x0: b.left + a[0], y0: b.top + a[1], x1: b.left + c[0], y1: b.top + c[1] };
    });
    return (u, v) => [r.x0 + u * (r.x1 - r.x0), r.y0 + v * (r.y1 - r.y0)];
  }

  /** Chờ màn hình Xóa thông minh / Đánh dấu nạp xong ảnh và hết việc đang chạy. */
  async editReady(timeout = 60000) {
    await this.page.waitForFunction(() => {
      const s = window.__qtl.topScreen();
      const d = s && s.debug;
      return !!d && typeof d.loaded === 'function' && d.loaded() && (!d.busy || d.busy() === 0);
    }, null, { timeout }).catch(() => {
      throw new Fail('Màn hình chỉnh sửa trang không sẵn sàng sau ' + Math.round(timeout / 1000) + ' giây');
    });
  }

  // ------------------------------------------------------------ luồng hay dùng

  /**
   * Từ trang chủ: nhập các ảnh thành tài liệu mới và tới màn hình chỉnh sửa (một ảnh thì qua màn hình cắt, bấm "Tiếp
   * tục"). Trả về tài liệu sau khi mọi trang xử lý xong.
   */
  async importToEditor(files, opts = {}) {
    await this.screen('Quét tài liệu');
    await this.pick(() => this.tap('Nhập ảnh'), files);
    if (files.length === 1) {
      await this.screen('Cắt trang', opts.timeout || 60000);
      if (opts.onCrop) await opts.onCrop();
      await this.tap('Tiếp tục');
    }
    await this.screen('Chỉnh sửa', opts.timeout || 90000);
    return opts.noWait ? null : this.idle(opts.timeout || 120000);
  }

  /** Ở màn hình chỉnh sửa của tài liệu mới: bấm ✓ để lưu, tới màn hình tài liệu. */
  async finishToDocument() {
    await this.tap('Xong');
    await this.screen('Tài liệu', 120000);
    return this.idle();
  }

  /** Nhập ảnh rồi lưu luôn: tới màn hình tài liệu. */
  async makeDocument(files, opts = {}) {
    await this.importToEditor(files, opts);
    return this.finishToDocument();
  }

  /** Chờ trang vẽ xong khung hình kế tiếp (lớp phủ vùng chọn / tay cầm vẽ lại trong requestAnimationFrame). */
  async painted() {
    await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  /** Ứng dụng đã chỉnh xong lịch sử trình duyệt theo các màn hình / hộp thoại đang mở (việc nền, ~0,1 giây sau khi đóng). */
  async backSettled(timeout = 10000) {
    await this.page.waitForFunction(() => window.__qtl && window.__qtl.backSettled(), null, { timeout });
  }

  /**
   * Nút Quay lại của TRÌNH DUYỆT. Mặc định chờ ứng dụng chỉnh xong lịch sử rồi mới bấm (người dùng không bấm được trong
   * vòng 0,1 giây sau khi một hộp thoại đóng); `now` = bấm ngay, để thử đúng quãng đó.
   */
  async back(opts = {}) {
    if (!opts.now) await this.backSettled();
    await this.page.goBack();
  }

  /** Về trang chủ bằng nút Quay lại trong giao diện (qua mọi màn hình đang mở). */
  async home() {
    for (let i = 0; i < 6; i++) {
      if ((await this.screenCount()) <= 1) break;
      const before = await this.screenCount();
      await this.tap(this.page.locator('section.screen:not([aria-hidden="true"])').last().getByRole('button', { name: 'Quay lại', exact: true }));
      await this.page.waitForFunction((n) => window.__qtl.screenCount() < n, before, { timeout: 60000 });
    }
    return this.screen('Quét tài liệu');
  }

  // ------------------------------------------------------------ file xuất ra

  /** File của lần xuất gần nhất (ứng dụng ghi lại ở window.__qtlLastExport): [{name, type, bytes}]. */
  async lastExport() {
    const r = await this.page.evaluate(async () => {
      const e = window.__qtlLastExport;
      if (!e) return null;
      const out = [];
      for (const f of e.files) {
        const b = new Uint8Array(await f.arrayBuffer());
        let s = '';
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
        out.push({ name: f.name, type: f.type, b64: btoa(s) });
      }
      return { kind: e.kind, time: e.time, files: out };
    });
    if (!r) return null;
    return { kind: r.kind, time: r.time, files: r.files.map((f) => ({ name: f.name, type: f.type, bytes: Buffer.from(f.b64, 'base64') })) };
  }

  /** Chạy trigger() và chờ đủ n file tải về; lưu vào dir, trả về [{name, path, bytes}]. */
  async download(trigger, n, dir, timeout = 120000) {
    const start = this.downloads.length;
    await trigger();
    const t0 = Date.now();
    while (this.downloads.length - start < n) {
      if (Date.now() - t0 > timeout) throw new Fail('Chỉ có ' + (this.downloads.length - start) + '/' + n + ' file tải về sau ' + Math.round(timeout / 1000) + ' giây');
      await sleep(100);
    }
    // Tên file ứng dụng yêu cầu (thuộc tính download của thẻ <a>). Bản WebKit của Playwright cho Ubuntu 26.04 đổi dấu
    // cách trong tên file tải về thành "_" (bản cho 24.04 thì không; Safari thật không dùng thư viện đó): tên trả về là
    // tên ứng dụng yêu cầu, tên trình duyệt đặt nằm ở `saved`, số file bị đổi tên cộng vào this.renamed (ghi ở summary.md).
    const asked = await this.page.evaluate(() => (window.__qtlLastExport ? window.__qtlLastExport.files.map((f) => f.name) : [])).catch(() => []);
    const out = [];
    for (const d of this.downloads.slice(start, start + n)) {
      const saved = d.suggestedFilename();
      let name = saved;
      if (!asked.includes(saved)) {
        const want = asked.find((a) => a.replace(/\s/g, '_') === saved);
        if (want) {
          name = want;
          this.renamed = (this.renamed || 0) + 1;
        }
      }
      const file = path.join(dir, name);
      await d.saveAs(file);
      out.push({ name, saved, path: file, bytes: fs.readFileSync(file) });
    }
    return out;
  }
}

// ---------------------------------------------------------------- đọc file xuất ra

/** Giải nén một file zip trong bộ nhớ: Map tên -> Buffer. Kiểm CRC từng mục. */
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Fail('file zip thiếu mục lục');
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Fail('mục lục zip hỏng');
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Fail('zip: đầu mục "' + name + '" hỏng');
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    if (data.length !== usize) throw new Fail('zip: "' + name + '" sai kích thước');
    if ((zlib.crc32 ? zlib.crc32(data) : crc) !== crc) throw new Fail('zip: "' + name + '" sai CRC');
    out.set(name, data);
    p += 46 + nl + el + cl;
  }
  return out;
}

function xmlText(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/**
 * Đọc nội dung chính của một file Word: {lines: các đoạn có chữ, tables: [{rows, cols, cells: [[chữ]], text}], media: số
 * hình, pages: số trang (ngắt trang + 1), xml}. Lỗi nếu gói thiếu phần bắt buộc.
 */
export function readDocx(buf) {
  const z = unzip(buf);
  for (const need of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']) {
    if (!z.has(need)) throw new Fail('file Word thiếu ' + need);
  }
  const xml = z.get('word/document.xml').toString('utf8');
  if (!/^<\?xml/.test(xml) || !/<w:document[\s>]/.test(xml) || !/<\/w:document>\s*$/.test(xml)) throw new Fail('document.xml không hợp lệ');
  const paraText = (p) => {
    let t = '';
    const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>/g;
    let m;
    while ((m = re.exec(p))) t += m[1] != null ? xmlText(m[1]) : ' ';
    return t;
  };
  const tables = [];
  const tre = /<w:tbl>([\s\S]*?)<\/w:tbl>/g;
  let m;
  while ((m = tre.exec(xml))) {
    const body = m[1];
    const cols = (body.match(/<w:gridCol\b/g) || []).length;
    const rows = [];
    const rre = /<w:tr[\s>]([\s\S]*?)<\/w:tr>/g;
    let r;
    while ((r = rre.exec(body))) {
      const cells = [];
      const cre = /<w:tc>([\s\S]*?)<\/w:tc>/g;
      let c;
      while ((c = cre.exec(r[1]))) {
        const ps = c[1].match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
        cells.push(ps.map(paraText).filter((t) => t.trim()).join(' ').replace(/\s+/g, ' ').trim());
      }
      rows.push(cells);
    }
    tables.push({ rows: rows.length, cols, cells: rows, text: rows.map((x) => x.join(' | ')).join('\n') });
  }
  const lines = [];
  for (const p of xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || []) {
    const t = paraText(p).replace(/\s+/g, ' ').trim();
    if (t) lines.push(t);
  }
  const media = [...z.keys()].filter((k) => k.startsWith('word/media/'));
  for (const k of media) {
    const b = z.get(k);
    const jpg = b[0] === 0xff && b[1] === 0xd8, png = b[0] === 0x89 && b[1] === 0x50;
    if (!jpg && !png) throw new Fail('hình ' + k + ' trong file Word không phải JPEG / PNG');
  }
  const sect = (xml.match(/<w:sectPr\b/g) || []).length;
  const breaks = (xml.match(/<w:br w:type="page"\/>/g) || []).length;
  const pgSz = /<w:pgSz w:w="(\d+)" w:h="(\d+)"/.exec(xml);
  if (!pgSz || +pgSz[1] < 1440 || +pgSz[2] < 1440) throw new Fail('file Word: khổ trang không hợp lệ');
  return { lines, tables, media: media.length, sections: sect, pages: Math.max(sect, breaks + 1), pageW: +pgSz[1], pageH: +pgSz[2], xml, names: [...z.keys()] };
}

/** Kiểm sơ bộ một file PDF: đầu / cuối file, số trang, khổ trang đầu (điểm). */
export function readPdf(buf) {
  const s = buf.toString('latin1');
  if (!s.startsWith('%PDF-1.')) throw new Fail('file PDF thiếu dòng đầu %PDF');
  if (!/%%EOF\s*$/.test(s)) throw new Fail('file PDF thiếu %%EOF');
  const pages = (s.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  const count = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/.exec(s) || /\/Count\s+(\d+)/.exec(s);
  const box = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(s);
  const images = (s.match(/\/Subtype\s*\/Image\b/g) || []).length;
  return { pages, count: count ? +count[1] : -1, box: box ? [+box[3] - +box[1], +box[4] - +box[2]] : null, images };
}

/** Kích thước ảnh JPEG (đọc đoạn SOF). */
export function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Fail('không phải ảnh JPEG');
  let p = 2;
  while (p + 9 < buf.length) {
    if (buf[p] !== 0xff) {
      p++;
      continue;
    }
    const m = buf[p + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [buf.readUInt16BE(p + 7), buf.readUInt16BE(p + 5)];
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      p += 2;
      continue;
    }
    p += 2 + buf.readUInt16BE(p + 2);
  }
  throw new Fail('ảnh JPEG thiếu đoạn kích thước');
}

export { initScript };
