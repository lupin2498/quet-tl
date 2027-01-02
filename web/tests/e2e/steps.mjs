// Các bước kiểm thử giao diện bản web. Mỗi bước mở phiên riêng (t.open()) nên không phụ thuộc bước trước.
// Tên bước phỏng theo tests/android/run_tests.py để hai bảng kết quả so được với nhau.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { check, Fail, sleep, fold, readDocx, readPdf, jpegSize } from './lib.mjs';

export const steps = [];
export function step(name, fn, opts = {}) {
  steps.push({ name, fn, ...opts });
}

const GT = (t) => {
  const out = {};
  for (const ln of fs.readFileSync(t.img('gt.txt'), 'utf8').split('\n')) {
    const c = ln.trim().split(/\s+/);
    if (c.length === 9) out[c[0]] = c.slice(1).map(Number);
  }
  return out;
};

/** Sai lệch lớn nhất giữa hai tứ giác, theo tỉ lệ đường chéo ảnh (tiêu chí của EvalSynth: dưới 1%). */
function quadError(q, gt, w, h) {
  let err = 0;
  for (let i = 0; i < 4; i++) err = Math.max(err, Math.hypot(q[2 * i] - gt[2 * i], q[2 * i + 1] - gt[2 * i + 1]));
  return err / Math.hypot(w, h);
}

const A4 = 297 / 210;

// ================================================================== khởi động

step('Mở ứng dụng (trang chủ, manifest, biểu tượng, chính sách nội dung)', async (t) => {
  const s = await t.open();
  const page = s.page;
  check((await page.title()) === 'Quét Tài Liệu', 'Tiêu đề trang là "' + (await page.title()) + '"');
  await s.screen('Quét tài liệu');
  await page.getByText('Chưa có tài liệu nào').waitFor({ timeout: 10000 });
  for (const name of ['Quét', 'Hàng loạt', 'Nhập ảnh']) await page.getByRole('button', { name, exact: true }).waitFor({ timeout: 5000 });
  const info = await page.evaluate(() => ({
    version: window.__qtl.version, build: window.__qtl.build, lang: document.documentElement.lang,
    csp: (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '',
    viewport: (document.querySelector('meta[name=viewport]') || {}).content || '',
    boot: !!document.getElementById('boot'),
  }));
  check(info.version === t.env.version && info.build === t.env.build, 'Phiên bản trên trang (' + info.version + ' / ' + info.build + ') khác bản dựng');
  check(/^[0-9a-f]{10}$/.test(info.build), 'Bản dựng chưa được ghi mã băm: "' + info.build + '"');
  check(info.lang === 'vi', 'Thuộc tính lang của trang là "' + info.lang + '"');
  check(!info.boot, 'Màn hình chờ khởi động chưa được gỡ');
  check(/default-src 'self'/.test(info.csp) && /connect-src 'self'/.test(info.csp) && !/unsafe-inline|unsafe-eval'|https?:/.test(info.csp.replace("'wasm-unsafe-eval'", '')),
    'Chính sách nội dung (CSP) không còn chặt: ' + info.csp);
  check(/width=device-width/.test(info.viewport), 'Thiếu thẻ viewport');
  // manifest + biểu tượng
  const man = await page.evaluate(async () => {
    const l = document.querySelector('link[rel=manifest]');
    if (!l) return null;
    const r = await fetch(l.href);
    const body = await r.json();
    const icons = [];
    for (const ic of body.icons || []) {
      const u = new URL(ic.src, l.href).href;
      const resp = await fetch(u);
      let w = 0, h = 0;
      if (resp.ok && /png/.test(ic.type || '')) {
        const bmp = await createImageBitmap(await resp.blob());
        w = bmp.width;
        h = bmp.height;
      }
      icons.push({ src: ic.src, sizes: ic.sizes, type: ic.type, purpose: ic.purpose || 'any', ok: resp.ok, w, h });
    }
    return { ok: r.ok, body, icons, start: new URL(body.start_url, l.href).href, scope: new URL(body.scope, l.href).href };
  });
  check(man && man.ok, 'Không tải được manifest');
  const m = man.body;
  check(m.name === 'Quét Tài Liệu' && m.short_name && m.display === 'standalone' && m.lang === 'vi', 'Manifest thiếu tên / chế độ hiển thị / ngôn ngữ');
  check(man.start === t.env.url && man.scope === t.env.url, 'start_url / scope của manifest không trỏ về thư mục ứng dụng: ' + man.start + ' ' + man.scope);
  check(m.background_color && m.theme_color, 'Manifest thiếu màu nền / màu chủ đề');
  for (const ic of man.icons) {
    check(ic.ok, 'Không tải được biểu tượng ' + ic.src);
    if (ic.w) check(ic.sizes === ic.w + 'x' + ic.h, 'Biểu tượng ' + ic.src + ' khai ' + ic.sizes + ' nhưng ảnh là ' + ic.w + 'x' + ic.h);
  }
  const has = (size, purpose) => man.icons.some((ic) => ic.sizes === size && ic.purpose.split(' ').includes(purpose));
  check(has('192x192', 'any') && has('512x512', 'any') && has('512x512', 'maskable'), 'Manifest thiếu biểu tượng 192 / 512 / maskable');
  check(m.share_target && m.share_target.method === 'POST' && m.share_target.params.files[0].name === 'images', 'Manifest thiếu share_target');
  const apple = await page.evaluate(() => (document.querySelector('link[rel="apple-touch-icon"]') || {}).href || '');
  check(apple, 'Thiếu apple-touch-icon (biểu tượng khi thêm vào màn hình chính trên iPhone)');
  const ar = await page.evaluate(async (u) => (await fetch(u)).ok, apple);
  check(ar, 'Không tải được apple-touch-icon');
  await t.shot(s, 'home_empty');
});

step('Lưu sẵn để dùng ngoại tuyến (service worker) + mở lại khi máy chủ tắt hẳn', async (t) => {
  // máy chủ riêng cho bước này: tắt hẳn nó là "mất mạng" thật (chế độ ngoại tuyến giả của trình duyệt không chặn các yêu
  // cầu của chính service worker)
  const { startServer } = await import('../serve.mjs');
  const srv = await startServer(t.env.dist);
  let closed = false;
  try {
    const s = await t.open({ url: srv.url });
    const page = s.page;
    check(await page.evaluate(() => 'serviceWorker' in navigator), 'Trình duyệt thử không có service worker');
    await s.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
    const st = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
      const cache = await caches.open('qtl-files-v1');
      const keys = (await cache.keys()).map((r) => r.url);
      let bytes = 0;
      for (const k of keys) bytes += (await (await cache.match(k)).blob()).size;
      const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
      return { scope: reg.scope, active: !!reg.active, controlled: !!navigator.serviceWorker.controller, keys, bytes, simd };
    });
    check(st.active && st.controlled, 'Service worker chưa điều khiển trang (active=' + st.active + ', controlled=' + st.controlled + ')');
    check(st.scope === srv.url, 'Phạm vi service worker: ' + st.scope);
    const M = t.env.manifest;
    const want = [...M.files, ...M.ocr.common, ...(st.simd ? M.ocr.simd : M.ocr.plain)];
    const missing = want.filter(([p, h]) => !st.keys.includes(srv.url + p + '?v=' + h));
    check(!missing.length, 'Bộ nhớ đệm thiếu ' + missing.length + ' file: ' + missing.slice(0, 4).map((x) => x[0]).join(', '));
    check(st.keys.length === want.length, 'Bộ nhớ đệm có ' + st.keys.length + ' mục, cần ' + want.length);
    // lần mở đầu: bộ nhận dạng chữ + dữ liệu chính tả (5 MB) chỉ do service worker tải, mỗi file đúng một lần; lõi thuật
    // toán do trang, worker xem trước và service worker cùng nạp (máy chủ thật có bộ nhớ đệm HTTP thì chỉ tải một lần)
    const gets = new Map();
    for (const r of srv.requests) gets.set(r, (gets.get(r) || 0) + 1);
    const heavy = [...gets].filter(([r, n]) => (/vendor\/tesseract|vispell/.test(r) && n > 1) || n > 3);
    check(!heavy.length, 'File bị tải nhiều lần khi cài: ' + heavy.map(([r, n]) => r + ' x' + n).join(', '));
    t.note('Lưu sẵn ngoại tuyến: ' + st.keys.length + ' file, ' + (st.bytes / 1048576).toFixed(2) + ' MB (lõi nhận dạng chữ ' + (st.simd ? 'có' : 'không') + ' SIMD)');
    // tắt máy chủ: tải lại trang vẫn chạy; nhập ảnh, xuất PDF, chuyển sang Word (nhận dạng chữ) đều làm được
    await srv.close();
    closed = true;
    s.allow(/sw\.js/, /ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|NS_ERROR_CONNECTION_REFUSED|Could not connect|Failed to fetch|Load failed/i);
    await page.reload();
    await s.ready();
    check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'Tải lại khi mất mạng: trang không do service worker phục vụ');
    await s.makeDocument([t.img('doc_1_wood.jpg')]);
    const dir = t.dir('offline');
    const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, dir);
    check(readPdf(pdf.bytes).pages === 1, 'PDF tạo khi mất mạng không có đúng 1 trang');
    await s.toast('Đã lưu');
    await sleep(700);
    await s.tap('Word');
    const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, dir, 240000);
    const stats = await page.evaluate(() => window.__qtlWordStats);
    check(stats && stats.engine === true, 'Mất mạng: bộ nhận dạng chữ không mở được (trang vào Word dạng ảnh)');
    const d = readDocx(docx.bytes);
    check(d.lines.length >= 15, 'Mất mạng: file Word chỉ có ' + d.lines.length + ' dòng chữ');
    // "Giới thiệu & giấy phép" cũng đọc được khi mất mạng
    await s.home();
    await s.tap('Tùy chọn khác');
    await s.menuItem('Giới thiệu & giấy phép');
    await s.tap('Giấy phép', { scope: await s.waitDialog('Giới thiệu') });
    const lic = await s.waitDialog('Giấy phép');
    await lic.locator('.license', { hasText: 'CC BY-SA 4.0' }).waitFor({ timeout: 10000 }).catch(() => {
      throw new Fail('Mất mạng: không đọc được trang giấy phép');
    });
  } finally {
    if (!closed) await srv.close();
  }
});

// WebKit của Playwright: chế độ ngoại tuyến giả chặn cả yêu cầu do service worker trả lời (bước trên thử bằng cách tắt máy chủ)
step('Mất mạng ở đúng địa chỉ đang thử (cả khi đặt ở thư mục con, sau CDN): mở lại, quét, xuất PDF', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
  check(await controlled(s), 'Service worker chưa điều khiển trang');
  check((await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope)) === t.env.url, 'Phạm vi service worker không phải thư mục ứng dụng');
  await page.context().setOffline(true);
  s.allow(/sw\.js/, /ERR_INTERNET_DISCONNECTED|NS_ERROR_OFFLINE|Failed to fetch|Load failed/i);
  await page.goto(t.env.url);
  await s.ready();
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('offline-url'));
  check(readPdf(pdf.bytes).pages === 1, 'PDF tạo khi mất mạng không có đúng 1 trang');
  await page.context().setOffline(false);
}, { browsers: ['chromium', 'firefox'] });

// ================================================================== nhập ảnh + cắt

for (const name of ['doc_1_wood.jpg', 'doc_4_beige.jpg', 'doc_5_blue.jpg']) {
  step('Nhập ảnh ' + name + ' (tự tìm mép so với toạ độ thật, nắn phẳng)', async (t) => {
    const s = await t.open();
    const gt = GT(t)[name];
    await s.pick(() => s.tap('Nhập ảnh'), [t.img(name)]);
    await s.screen('Cắt trang', 60000);
    const quad = await s.page.evaluate(() => window.__qtl.topScreen().debug.quad());
    const err = quadError(quad, gt, 1200, 1600);
    t.note('Tìm mép ' + name + ': lệch lớn nhất ' + (err * 100).toFixed(2) + '% đường chéo');
    check(err < 0.015, 'Vùng trang tự tìm lệch ' + (err * 100).toFixed(2) + '% đường chéo so với toạ độ thật (cho phép 1,5%)');
    check((await s.page.getByRole('radio', { name: 'Tự động cắt' }).getAttribute('aria-checked')) === 'true', '"Tự động cắt" không được bật');
    await t.shot(s, 'crop_' + name.replace('.jpg', ''));
    await s.tap('Tiếp tục');
    await s.screen('Chỉnh sửa');
    const d = await s.idle();
    check(d.pages.length === 1 && d.draft === true, 'Tài liệu mới phải là bản nháp 1 trang');
    const st = await s.pageStats(0);
    // trang A4 nắn phẳng: tỉ lệ khổ giấy, giấy sáng, có chữ
    check(Math.abs(st.h / st.w - A4) < 0.02, 'Ảnh kết quả ' + st.w + ' x ' + st.h + ' không theo tỉ lệ A4');
    // cỡ ảnh kết quả theo cỡ trang đo được trong ảnh chụp (không phóng to): cạnh dài xấp xỉ cạnh dài của vùng cắt
    const side = (i, j) => Math.hypot(quad[2 * i] - quad[2 * j], quad[2 * i + 1] - quad[2 * j + 1]);
    const long = Math.max(side(0, 3), side(1, 2), side(0, 1), side(2, 3));
    check(st.h > long * 0.9 && st.h < long * 1.25, 'Ảnh kết quả ' + st.w + ' x ' + st.h + ' không hợp với vùng cắt (cạnh dài ' + long.toFixed(0) + ')');
    check(st.mean > 190 && st.dark > 0.005 && st.dark < 0.3, 'Ảnh kết quả không giống trang giấy có chữ (sáng ' + st.mean.toFixed(0) + ', tối ' + (st.dark * 100).toFixed(1) + '%)');
    // mép ảnh không còn nền bàn: các ô ở viền phải sáng như giấy
    const edge = [];
    for (let y = 0; y < 10; y++) for (let x = 0; x < 8; x++) if (x === 0 || x === 7 || y === 0 || y === 9) edge.push(st.cells[y * 8 + x]);
    check(Math.min(...edge) > 150, 'Viền ảnh kết quả còn nền bàn (ô tối nhất ' + Math.min(...edge).toFixed(0) + ')');
    await t.shot(s, 'editor_' + name.replace('.jpg', ''));
  });
}

step('Chỉnh vùng cắt bằng tay (kéo góc / cạnh, kính lúp, tắt bật "Tự động cắt")', async (t) => {
  const s = await t.open();
  await s.pick(() => s.tap('Nhập ảnh'), [t.img('doc_1_wood.jpg')]);
  const sc = await s.screen('Cắt trang', 60000);
  const page = s.page;
  const dbg = () => page.evaluate(() => {
    const d = window.__qtl.topScreen().debug;
    return { quad: d.quad(), pts: [0, 1, 2, 3].map((i) => d.toScreen(i)) };
  });
  const a = await dbg();
  // kéo góc trên trái vào trong 40 x 30 điểm màn hình: kính lúp hiện khi đang kéo
  const [x0, y0] = a.pts[0];
  await s.tapReady();
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 20, y0 + 15, { steps: 4 });
  check(await sc.locator('canvas.loupe').isVisible(), 'Kính lúp không hiện khi kéo góc');
  await page.mouse.move(x0 + 40, y0 + 30, { steps: 4 });
  await page.mouse.up();
  check(!(await sc.locator('canvas.loupe').isVisible()), 'Kính lúp không ẩn sau khi nhả');
  const b = await dbg();
  const scale = (a.pts[1][0] - a.pts[0][0]) / (a.quad[2] - a.quad[0]);
  check(Math.abs((b.quad[0] - a.quad[0]) * scale - 40) < 3 && Math.abs((b.quad[1] - a.quad[1]) * scale - 30) < 3, 'Góc không dời đúng theo ngón kéo');
  check(b.quad.slice(2).every((v, i) => v === a.quad[i + 2]), 'Kéo một góc làm đổi góc khác');
  const auto = page.getByRole('radio', { name: 'Tự động cắt' });
  check((await auto.getAttribute('aria-checked')) === 'false', 'Chỉnh tay xong "Tự động cắt" vẫn bật');
  // kéo cạnh phải (giữa góc 1 và 2) sang trái
  const mx = (b.pts[1][0] + b.pts[2][0]) / 2, my = (b.pts[1][1] + b.pts[2][1]) / 2;
  await s.drag([[mx, my], [mx - 30, my]]);
  const c = await dbg();
  check(c.quad[2] < b.quad[2] - 10 && c.quad[4] < b.quad[4] - 10 && c.quad[0] === b.quad[0], 'Kéo cạnh phải không dời hai góc bên phải');
  // kéo góc ra ngoài ảnh: bị giữ trong ảnh; kéo góc chéo qua cạnh đối diện: vùng vẫn lồi
  await s.drag([c.pts[2], [c.pts[2][0] + 500, c.pts[2][1] + 500]]);
  const d = await dbg();
  check(d.quad[4] <= 1200 && d.quad[5] <= 1600, 'Góc bị kéo ra ngoài ảnh');
  await s.drag([d.pts[0], [d.pts[2][0] + 30, d.pts[2][1] + 30]], 12);
  const e = await dbg();
  const cross = (q, i) => {
    const j = (i + 1) % 4, k = (i + 2) % 4;
    return (q[2 * j] - q[2 * i]) * (q[2 * k + 1] - q[2 * j + 1]) - (q[2 * j + 1] - q[2 * i + 1]) * (q[2 * k] - q[2 * j]);
  };
  check([0, 1, 2, 3].every((i) => cross(e.quad, i) > 0), 'Vùng cắt thành hình lõm / tự cắt sau khi kéo góc qua cạnh đối diện');
  // Lần nhả không tới trang (nhả chuột ngoài cửa sổ trình duyệt — Firefox bỏ hẳn sự kiện đó): lượt kéo không được kẹt.
  // Góc không chạy theo con trỏ khi nút chuột đã nhả, kính lúp ẩn, và các nút bên dưới vẫn bấm được.
  await page.evaluate(() => {
    for (const type of ['pointerup', 'lostpointercapture']) {
      window.addEventListener(type, (ev) => ev.stopImmediatePropagation(), { capture: true, once: true });
    }
  });
  // (góc dưới phải đang ở góc ảnh: kéo vào trong 20 điểm vẫn là hình lồi)
  await s.tapReady();
  await page.mouse.move(e.pts[2][0], e.pts[2][1]);
  await page.mouse.down();
  await page.mouse.move(e.pts[2][0] - 20, e.pts[2][1] - 20, { steps: 3 });
  await page.mouse.up();
  const e1 = await dbg();
  check(e1.quad[4] < e.quad[4] - 5 && e1.quad[5] < e.quad[5] - 5, 'Kéo góc dưới phải vào trong không dời góc');
  await page.mouse.move(e.pts[2][0] - 70, e.pts[2][1] - 70, { steps: 4 });
  const e2 = await dbg();
  check(e2.quad.join() === e1.quad.join(), 'Sau lần nhả chuột không tới trang, góc vẫn chạy theo con trỏ');
  check(!(await sc.locator('canvas.loupe').isVisible()), 'Sau lần nhả chuột không tới trang, kính lúp vẫn hiện');
  // bật lại "Tự động cắt": về vùng máy tìm; tắt: cả ảnh
  await s.tap(auto);
  const f = await dbg();
  check(f.quad.every((v, i) => Math.abs(v - a.quad[i]) < 0.01), 'Bật lại "Tự động cắt" không trả về vùng máy tìm');
  await s.tap(auto);
  const g = await dbg();
  check(g.quad.join() === [0, 0, 1200, 0, 1200, 1600, 0, 1600].join(), 'Tắt "Tự động cắt" không chọn cả ảnh: ' + g.quad.join());
  await s.tap(auto);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  const doc = await s.idle();
  check(doc.pages[0].auto === true, 'Trang phải ghi nhận vùng cắt tự động');
});

step('Bỏ ảnh ở màn hình cắt / bỏ tài liệu mới ở màn hình chỉnh sửa', async (t) => {
  const s = await t.open();
  const page = s.page;
  const count = () => page.evaluate(async () => (await window.__qtl.Store.list()).length);
  // Quay lại ở màn hình cắt = bỏ ảnh vừa nhập
  await s.pick(() => s.tap('Nhập ảnh'), [t.img('doc_1_wood.jpg')]);
  await s.screen('Cắt trang', 60000);
  await s.back();
  await s.screen('Quét tài liệu');
  await page.getByText('Chưa có tài liệu nào').waitFor({ timeout: 10000 });
  check((await count()) === 0, 'Bỏ ảnh ở màn hình cắt mà tài liệu vẫn còn');
  // Quay lại ở màn hình chỉnh sửa của tài liệu mới: hỏi bỏ
  await s.importToEditor([t.img('doc_1_wood.jpg')]);
  await s.tap('Quay lại');
  const dlg = await s.waitDialog('Bỏ tài liệu này?');
  await s.tap('Hủy', { scope: dlg });
  await s.noDialog();
  check((await s.top()) === 'Chỉnh sửa', 'Bấm Hủy mà rời màn hình chỉnh sửa');
  await s.back();
  await s.tap('Bỏ', { scope: await s.waitDialog('Bỏ tài liệu này?') });
  await s.screen('Quét tài liệu');
  await page.getByText('Chưa có tài liệu nào').waitFor({ timeout: 10000 });
  check((await count()) === 0, 'Bỏ tài liệu mới mà tài liệu vẫn còn');
  const left = await page.evaluate(async () => {
    const db = await window.__qtl.Store.db();
    return new Promise((res, rej) => {
      const rq = db.transaction('files').objectStore('files').count();
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  });
  check(left === 0, 'Bỏ tài liệu mà còn ' + left + ' file ảnh trong kho');
});

// ================================================================== chỉnh sửa

step('Công cụ chỉnh sửa (lọc, kết hợp bộ lọc, xoay, so sánh, cắt lại)', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.importToEditor([t.img('doc_1_wood.jpg')]);
  const base = await s.pageStats(0);
  const d0 = await s.doc();
  // bảng bộ lọc: đủ 10 bộ lọc, có ảnh mẫu
  await s.tap('Bộ lọc');
  const panel = page.locator('.filter-panel');
  await panel.waitFor({ state: 'visible' });
  const names = await panel.locator('.filter-item span').allTextContents();
  check(names.length === 10, 'Bảng bộ lọc có ' + names.length + ' mục: ' + names.join(', '));
  for (const n of ['Nguyên gốc', 'Thần kỳ', 'Làm phẳng', 'Đen trắng']) check(names.includes(n), 'Thiếu bộ lọc "' + n + '"');
  await page.waitForFunction(() => {
    const cvs = document.querySelectorAll('.filter-panel .filter-item canvas');
    const c = cvs[cvs.length - 1];
    const px = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data;
    return px[3] === 255;
  }, null, { timeout: 60000 }).catch(() => {
    throw new Fail('Ảnh mẫu của các bộ lọc không được vẽ');
  });
  await t.shot(s, 'filter_panel');
  const filterBtn = (n) => panel.locator('.filter-item', { hasText: new RegExp('^' + n + '$') });
  // từng bộ lọc: ảnh kết quả đổi, đúng tính chất
  await s.tap(filterBtn('Nguyên gốc'));
  let d = await s.idle();
  const orig = await s.pageStats(0);
  check(d.pages[0].filter !== d0.pages[0].filter && d.pages[0].out !== d0.pages[0].out, 'Chọn "Nguyên gốc" không đổi ảnh kết quả');
  check(orig.mean < base.mean - 3, '"Nguyên gốc" phải tối hơn bộ lọc mặc định (' + orig.mean.toFixed(0) + ' / ' + base.mean.toFixed(0) + ')');
  await s.tap(filterBtn('Đen trắng'));
  d = await s.idle();
  const bw = await s.pageStats(0);
  check(Math.max(...bw.sat) < 3, '"Đen trắng" còn màu (độ bão hoà ' + Math.max(...bw.sat).toFixed(1) + ')');
  await s.tap(filterBtn('Thang xám'));
  await s.idle();
  const gray = await s.pageStats(0);
  check(Math.max(...gray.sat) < 3, '"Thang xám" còn màu');
  check((await filterBtn('Thang xám').getAttribute('aria-pressed')) === 'true' && (await filterBtn('Đen trắng').getAttribute('aria-pressed')) === 'false', 'Bộ lọc đang chọn không được đánh dấu');
  // kết hợp: Khử nhiễu + Thang xám -> tiêu đề nêu tập bộ lọc; chạm lại để bớt
  await s.tap(page.getByRole('checkbox', { name: 'Kết hợp nhiều bộ lọc' }));
  await s.tap(filterBtn('Khử nhiễu'));
  d = await s.idle();
  const title = await page.getByLabel('Tiêu đề bộ lọc').textContent();
  check(/^Bộ lọc: /.test(title) && /Khử nhiễu/.test(title) && /xám/i.test(title), 'Tiêu đề bảng lọc khi kết hợp: "' + title + '"');
  check((await filterBtn('Thang xám').getAttribute('aria-pressed')) === 'true' && (await filterBtn('Khử nhiễu').getAttribute('aria-pressed')) === 'true', 'Kết hợp: hai bộ lọc phải cùng được đánh dấu');
  const combo = d.pages[0].filter;
  await s.tap(filterBtn('Khử nhiễu'));
  d = await s.idle();
  check(d.pages[0].filter !== combo && (await page.getByLabel('Tiêu đề bộ lọc').textContent()) === 'Bộ lọc', 'Chạm lại không bớt bộ lọc khỏi tập');
  // Hủy bảng lọc: trả về bộ lọc lúc mở
  await s.tap('Hủy bộ lọc');
  d = await s.idle();
  check(d.pages[0].filter === d0.pages[0].filter && d.pages[0].out === d0.pages[0].out, 'Hủy bảng lọc không trả về bộ lọc cũ');
  check(!(await panel.isVisible()), 'Bảng bộ lọc không đóng');
  // xoay trái: ảnh kết quả đổi chiều; bốn lần về như cũ
  await s.tap('Bên trái');
  d = await s.idle();
  const rot = await s.pageStats(0);
  check(d.pages[0].rot === 270 && rot.w === base.h && rot.h === base.w, 'Xoay trái: ảnh ' + rot.w + ' x ' + rot.h + ', góc ' + d.pages[0].rot);
  for (let i = 0; i < 3; i++) await s.tap('Bên trái');
  d = await s.idle();
  check(d.pages[0].rot === 0 && d.pages[0].out === d0.pages[0].out, 'Xoay đủ bốn lần không về ảnh ban đầu');
  // so sánh: nhấn giữ thấy ảnh gốc (chưa cắt), nhả ra về ảnh kết quả
  const img = page.locator('section[aria-label="Chỉnh sửa"] .stage img');
  const srcBefore = await img.getAttribute('src');
  const pill = page.getByRole('button', { name: 'So sánh với ảnh gốc (nhấn giữ)' });
  const pb = await pill.boundingBox();
  await s.tapReady();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.waitForFunction((old) => {
    const im = document.querySelector('section[aria-label="Chỉnh sửa"] .stage img');
    return im.src !== old && im.naturalWidth === 1200 && im.naturalHeight === 1600;
  }, srcBefore, { timeout: 10000 }).catch(() => {
    throw new Fail('Nhấn giữ "So sánh" không hiện ảnh gốc');
  });
  await t.shot(s, 'compare_hold');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('section[aria-label="Chỉnh sửa"] .stage img').naturalWidth !== 1200, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Nhả "So sánh" không về ảnh kết quả');
  });
  // cắt lại: thu vùng cắt -> ảnh kết quả đổi; Hủy -> giữ nguyên
  await s.tap('Cắt');
  let sc = await s.screen('Cắt trang');
  check(await sc.getByRole('button', { name: 'Hủy', exact: true }).isVisible(), 'Cắt lại phải có nút Hủy');
  let pts = await page.evaluate(() => [0, 1, 2, 3].map((i) => window.__qtl.topScreen().debug.toScreen(i)));
  await s.drag([pts[2], [pts[2][0] - 60, pts[2][1] - 80]]);
  await s.tap('Hủy', { scope: sc });
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].quad.join() === d0.pages[0].quad.join(), 'Hủy cắt lại mà vùng cắt vẫn đổi');
  await s.tap('Cắt');
  sc = await s.screen('Cắt trang');
  pts = await page.evaluate(() => [0, 1, 2, 3].map((i) => window.__qtl.topScreen().debug.toScreen(i)));
  await s.drag([pts[2], [pts[2][0] - 60, pts[2][1] - 80]]);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].quad.join() !== d0.pages[0].quad.join() && d.pages[0].out !== d0.pages[0].out && d.pages[0].auto === false, 'Cắt lại không đổi ảnh kết quả');
});

step('Lưu tài liệu (✓) + nút Quay lại của trình duyệt qua từng màn hình', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.importToEditor([t.img('doc_1_wood.jpg')]);
  const d = await s.finishToDocument();
  check(d.draft === false && d.pages.length === 1, 'Bấm ✓ xong tài liệu vẫn là bản nháp');
  check(/^Scan \d{2}-\d{2}-\d{4} \d{2}\.\d{2}$/.test(d.title), 'Tên mặc định của tài liệu: "' + d.title + '"');
  await page.locator('.page-card img').first().waitFor({ state: 'visible', timeout: 20000 });
  check((await page.locator('.page-card .badge').first().textContent()) === '1/1', 'Thẻ trang không ghi 1/1');
  await t.shot(s, 'document');
  check((await s.screenCount()) === 2, 'Sau khi lưu phải còn 2 màn hình (trang chủ, tài liệu), đang có ' + (await s.screenCount()));
  // mở trình chỉnh sửa rồi lùi bằng nút Quay lại của trình duyệt: về tài liệu, rồi về trang chủ, không rời ứng dụng
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.back();
  await s.screen('Tài liệu');
  await s.back();
  await s.screen('Quét tài liệu');
  check((await s.screenCount()) === 1, 'Về trang chủ mà còn ' + (await s.screenCount()) + ' màn hình');
  const row = page.locator('.doc-list .doc-row');
  await row.first().waitFor({ state: 'visible', timeout: 10000 });
  check((await row.count()) === 1 && (await row.first().locator('.name').textContent()) === d.title, 'Trang chủ không liệt kê tài liệu vừa lưu');
  await row.first().locator('img').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
    throw new Fail('Tài liệu trong danh sách không có ảnh nhỏ');
  });
  check((await page.locator('.section-head .count').textContent()) === '1 tài liệu', 'Số tài liệu ở trang chủ sai');
  check(new URL(page.url()).href === t.env.url, 'Địa chỉ trang đổi thành ' + page.url());
  await t.shot(s, 'home_list');
  // nút Quay lại của trình duyệt bấm NGAY khi một hộp thoại vừa đóng (ứng dụng chưa kịp lùi mục lịch sử của hộp thoại đó):
  // vẫn đóng đúng mục trên cùng — màn hình tài liệu — không rời ứng dụng; sau đó lịch sử không còn mục thừa nào
  const histDepth = () => page.evaluate(() => (history.state && history.state.qtl) || 0);
  await s.tap(row.first());
  await s.screen('Tài liệu');
  await s.backSettled();
  check((await histDepth()) === 1, 'Mở tài liệu: lịch sử ở mục ' + (await histDepth()) + ' (cần 1)');
  await s.tap('Thêm');
  await s.waitDialog('Thêm trang');
  await s.backSettled();
  check((await histDepth()) === 2, 'Mở hộp thoại: lịch sử ở mục ' + (await histDepth()) + ' (cần 2)');
  await page.keyboard.press('Escape');
  await s.back({ now: true });
  await s.screen('Quét tài liệu');
  await s.noDialog();
  check((await s.screenCount()) === 1, 'Quay lại ngay sau khi đóng hộp thoại: còn ' + (await s.screenCount()) + ' màn hình');
  await s.backSettled();
  check((await histDepth()) === 0, 'Về trang chủ mà lịch sử còn ở mục ' + (await histDepth()));
  // nút Tiến của trình duyệt không mở lại gì (mục lịch sử phía trước không còn ứng với màn hình nào)
  await page.goForward();
  await sleep(400);
  await s.backSettled();
  check((await s.top()) === 'Quét tài liệu' && (await s.screenCount()) === 1 && (await histDepth()) === 0,
    'Bấm Tiến ở trang chủ: đang ở "' + (await s.top()) + '", ' + (await s.screenCount()) + ' màn hình, lịch sử mục ' + (await histDepth()));
  check(new URL(page.url()).href === t.env.url, 'Địa chỉ trang đổi thành ' + page.url());
  // tải lại trang khi đang ở sâu trong ứng dụng (màn hình tài liệu + một hộp thoại = hai mục lịch sử): mở lại ở trang chủ,
  // và các mục lịch sử cũ được lùi qua — nút Quay lại của trình duyệt ở trang chủ rời ứng dụng ngay
  await s.tap(row.first());
  await s.screen('Tài liệu');
  await s.tap('Thêm');
  await s.waitDialog('Thêm trang');
  await s.backSettled();
  const histLen = await page.evaluate(() => history.length);
  await page.reload();
  await s.ready();
  await s.backSettled();
  const st = await page.evaluate(() => ({ state: history.state, len: history.length, top: window.__qtl.topScreen().el.getAttribute('aria-label'), n: window.__qtl.screenCount() }));
  check(st.top === 'Quét tài liệu' && st.n === 1, 'Tải lại ở màn hình tài liệu: mở lại ở "' + st.top + '", ' + st.n + ' màn hình');
  check(st.state === null && st.len === histLen, 'Tải lại khi đang ở mục lịch sử thứ 2: không lùi về mục gốc (state ' + JSON.stringify(st.state) + ', ' + st.len + ' / ' + histLen + ' mục)');
  await page.goBack().catch(() => null);
  await sleep(300);
  if (histLen > 3) {
    // trước ứng dụng còn một trang (about:blank của thẻ mới): bấm Quay lại là tới trang đó
    check(!page.url().startsWith(t.env.url), 'Quay lại ở trang chủ sau khi tải lại mà vẫn ở trong ứng dụng (' + page.url() + ')');
    await page.goto(t.env.url);
    await s.ready();
  } else {
    // thẻ không có trang nào trước ứng dụng (Firefox): bấm Quay lại không đi đâu, ứng dụng vẫn ở trang chủ, đúng mục gốc
    check((await s.top()) === 'Quét tài liệu' && (await page.evaluate(() => history.state)) === null, 'Quay lại ở mục lịch sử gốc làm đổi trạng thái ứng dụng');
  }
  // lịch sử trình duyệt giữ đúng số lớp đang mở qua các chuỗi mở / đóng / Quay lại sát nhau (đóng rồi mở ngay, Quay lại
  // ngay sau khi đóng, hai lần Quay lại liền, 80 thao tác ngẫu nhiên): gọi thẳng ui.js của trang để điều khiển được nhịp
  const hist = await page.evaluate(async () => {
    const ui = await import(new URL('js/ui.js', document.baseURI).href);
    const fails = [];
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const depth = () => (history.state && history.state.qtl) || 0;
    const open = [];
    const count = () => document.querySelectorAll('.modal-layer').length;
    // push / closeTop là thao tác của người dùng (chạm nút): báo cho ứng dụng như một cú chạm thật; pushAuto là lớp ứng
    // dụng tự mở (không có thao tác)
    const pushAuto = (dismissable = true) => {
      const m = ui.modal(() => {
        const box = document.createElement('div');
        box.className = 'dialog';
        box.setAttribute('aria-label', 'thử lịch sử');
        return box;
      }, { dismissable });
      open.push(m);
      return m;
    };
    const push = (dismissable = true) => {
      ui.gesture();
      return pushAuto(dismissable);
    };
    const closeTop = () => {
      ui.gesture();
      const m = open.pop();
      if (m) m.close();
    };
    const prune = () => {
      for (let i = open.length - 1; i >= 0; i--) if (open[i].closed) open.splice(i, 1);
    };
    // lag: số lớp trên cùng đang "đi nhờ" mục lịch sử của lớp dưới (mở ra khi chưa được đẩy mục mới)
    const settle = async (label, lag = 0) => {
      for (let i = 0; i < 400 && !ui.backSettled(); i++) await wait(10);
      prune();
      if (!ui.backSettled()) fails.push(label + ': lịch sử không yên sau 4 giây ' + JSON.stringify(ui.backState()));
      else if (depth() !== count() - lag) fails.push(label + ': lịch sử ở mục ' + depth() + ', đang mở ' + count() + ' lớp' + (lag ? ' (cần thấp hơn ' + lag + ')' : ''));
      if (open.length !== count()) fails.push(label + ': ' + count() + ' lớp trên màn hình, sổ ghi ' + open.length);
      if (location.href !== document.baseURI) fails.push(label + ': địa chỉ đổi thành ' + location.href);
    };
    // người dùng bấm nút Quay lại của trình duyệt; skip > 0: trình duyệt bỏ qua thêm ngần ấy mục "không có thao tác"
    const userBack = async (skip = 0) => {
      const got = new Promise((r) => {
        window.addEventListener('popstate', r, { once: true });
        setTimeout(r, 1500);
      });
      history.go(-1 - skip);
      await got;
      await wait(0);
      prune();
    };
    const len0 = history.length;
    // a. mở rồi đóng
    push();
    await settle('a1');
    closeTop();
    await settle('a2');
    // b. đóng rồi mở ngay: dùng lại mục lịch sử, không lùi rồi đẩy
    push();
    await settle('b1');
    closeTop();
    push();
    await Promise.resolve();
    if (depth() !== 1) fails.push('b: đóng rồi mở ngay mà lịch sử ở mục ' + depth());
    await settle('b2');
    closeTop();
    await settle('b3');
    // c. đóng, chờ tới đúng lúc lệnh lùi chạy, rồi mở
    for (const gap of [100, 112, 118, 121, 124, 130, 150]) {
      push();
      await settle('c' + gap + ' mở');
      closeTop();
      await wait(gap);
      push();
      await settle('c' + gap);
      closeTop();
      await settle('c' + gap + ' đóng');
    }
    // d. hai lớp, đóng lớp trên bằng nút rồi Quay lại ngay: lớp dưới đóng theo, không còn lớp nào
    for (const gap of [0, 40, 119, 200]) {
      push();
      push();
      await settle('d' + gap + ' mở');
      closeTop();
      const t0 = performance.now();
      if (gap) await wait(gap);
      // bấm Quay lại khi mục lịch sử của lớp vừa đóng còn nằm đó (ứng dụng chờ ~0,12 giây mới lùi), hoặc khi mọi thứ đã
      // yên; đúng lúc lệnh lùi của ứng dụng đang chạy thì không bấm — người dùng không bấm trúng quãng vài mili giây đó
      if (performance.now() - t0 < 90 || ui.backSettled()) await userBack();
      else closeTop();
      for (let i = 0; i < 200 && count() > 0; i++) await wait(10);
      await settle('d' + gap);
      if (count() !== 0) fails.push('d' + gap + ': còn ' + count() + ' lớp');
      while (open.length) closeTop();
      await settle('d' + gap + ' dọn');
    }
    // e. lớp không cho đóng bằng Quay lại: vẫn mở; ứng dụng TIẾN lại mục lịch sử cũ chứ không đẩy mục mới (Chromium: mục
    //    đẩy lúc này làm mọi mục của ứng dụng bị nút Quay lại bỏ qua); bấm mấy lần cũng vậy
    const fixed = push(false);
    await settle('e1');
    const lenE = history.length;
    for (let i = 0; i < 3; i++) {
      await userBack();
      await settle('e2.' + i);
      if (fixed.closed || count() !== 1) fails.push('e: lớp không cho đóng mà Quay lại vẫn đóng');
    }
    if (history.length !== lenE) fails.push('e: từ chối Quay lại mà đẩy thêm mục lịch sử (' + lenE + ' -> ' + history.length + ')');
    // ... và lớp ứng dụng tự mở lúc đó (hộp thoại hỏi lại) đi nhờ mục lịch sử của lớp dưới: Quay lại đóng đúng nó
    pushAuto();
    await settle('e3', 1);
    if (ui.backState().pushAllowed) fails.push('e: sau lần Quay lại của người dùng, chưa có thao tác mà vẫn được đẩy mục mới');
    await userBack();
    await settle('e4');
    if (fixed.closed || count() !== 1) fails.push('e: Quay lại khi hộp thoại hỏi lại đang mở: còn ' + count() + ' lớp');
    if (history.length !== lenE) fails.push('e: hộp thoại hỏi lại làm đẩy thêm mục lịch sử');
    // có thao tác của người dùng thì lớp đi nhờ được đẩy bù mục lịch sử
    pushAuto();
    await settle('e5', 1);
    ui.gesture();
    await settle('e6');
    closeTop();
    closeTop();
    await settle('e7');
    // h. người dùng bấm Quay lại đóng một lớp, rồi ứng dụng tự mở lớp khác (không có thao tác): dùng lại mục lịch sử còn
    //    đó ở phía trước, không đẩy mục mới
    push();
    await settle('h1');
    const lenH = history.length;
    await userBack();
    await settle('h2');
    pushAuto();
    await settle('h3');
    if (history.length !== lenH) fails.push('h: lớp tự mở sau lần Quay lại làm đẩy thêm mục lịch sử');
    closeTop();
    await settle('h4');
    // i. trình duyệt bỏ qua mục lịch sử khi người dùng bấm Quay lại (lùi 2, 3 mục một lần): vẫn chỉ đóng MỘT lớp
    for (const skip of [1, 2]) {
      push();
      push();
      push();
      await settle('i' + skip + ' mở');
      await userBack(skip);
      await settle('i' + skip);
      if (count() !== 2) fails.push('i: trình duyệt lùi ' + (1 + skip) + ' mục, còn ' + count() + ' lớp (cần 2)');
      while (open.length) closeTop();
      await settle('i' + skip + ' dọn');
    }
    // j. WebKit: mục lịch sử tạo quá ~10 giây sau thao tác cuối bị nút Quay lại bỏ qua — ứng dụng chỉ đẩy mục mới trong
    //    5 giây sau thao tác (trừ khi nó là trang đầu tiên của thẻ); lớp mở muộn hơn đi nhờ mục của lớp dưới tới thao
    //    tác kế tiếp, và Quay lại vẫn đóng đúng lớp đó
    if (ui.backState().freshOnly && !ui.backState().rootFirst) {
      push();
      await settle('j1');
      await wait(5300);
      pushAuto();
      await settle('j2', 1);
      await userBack();
      await settle('j3');
      if (count() !== 1) fails.push('j: Quay lại ở lớp mở muộn: còn ' + count() + ' lớp (cần 1)');
      pushAuto();
      await settle('j4', 1);
      ui.gesture();
      await settle('j5');
      closeTop();
      closeTop();
      await settle('j6');
    }
    // k. mục lịch sử giữ sẵn cho bộ chọn ảnh (reserveBack, chỉ WebKit khi trước ứng dụng còn trang khác): chạm nút là
    //    có mục riêng; bộ chọn đóng thì lùi khỏi nó; màn hình mở muộn sau đó TIẾN lại đúng mục ấy — không đẩy mục mới,
    //    không đi nhờ mục của lớp dưới; huỷ mà trình duyệt không báo thì lần chạm / lần Quay lại kế tiếp bỏ mục giữ sẵn
    if (ui.backState().freshOnly && !ui.backState().rootFirst) {
      ui.gesture();
      const slot = ui.reserveBack();
      await settle('k1', -1);
      if (ui.backState().reserved !== 1) fails.push('k: không giữ sẵn mục lịch sử lúc mở bộ chọn ảnh');
      const lenK = history.length;
      await wait(5300);
      slot.release();
      await settle('k2');
      pushAuto();
      await settle('k3');
      if (history.length !== lenK) fails.push('k: màn hình mở sau bộ chọn ảnh đẩy mục lịch sử mới thay vì dùng mục giữ sẵn');
      await userBack();
      await settle('k4');
      if (count() !== 0) fails.push('k: Quay lại ở màn hình mở sau bộ chọn ảnh: còn ' + count() + ' lớp');
      ui.gesture();
      ui.reserveBack();
      await settle('k5', -1);
      ui.gesture();
      await settle('k6');
      if (ui.backState().reserved !== 0) fails.push('k: mục giữ sẵn còn lại sau lần chạm kế tiếp');
      ui.gesture();
      ui.reserveBack();
      await settle('k7', -1);
      await userBack();
      await settle('k8');
      if (ui.backState().reserved !== 0) fails.push('k: mục giữ sẵn còn lại sau lần Quay lại');
    } else {
      const slot = ui.reserveBack();
      if (ui.backState().reserved !== 0 || ui.backState().want !== 0) fails.push('k: giữ sẵn mục lịch sử ở trình duyệt không cần');
      slot.release();
    }
    // f. hai lần Quay lại liền nhau (WebKit gộp làm một): số lớp còn lại khớp lịch sử
    push();
    push();
    push();
    await settle('f1');
    history.back();
    history.back();
    await wait(400);
    await settle('f2');
    if (count() > 2 || count() < 1) fails.push('f: sau hai lần Quay lại còn ' + count() + ' lớp');
    while (open.length) closeTop();
    await settle('f3');
    // g. 80 thao tác ngẫu nhiên (hạt giống cố định)
    let seed = 20261224;
    const rnd = () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    const gaps = [0, 0, 0, 1, 4, 15, 60, 119, 125, 180];
    let backs = 0;
    for (let i = 0; i < 80 && fails.length < 5; i++) {
      const r = rnd();
      prune();
      if (r < 0.42 && open.length < 4) push();
      else if (r < 0.75 && open.length) closeTop();
      else if (open.length && ui.backSettled()) {
        const before = count();
        await userBack();
        backs++;
        if (count() !== before - 1) fails.push('g' + i + ': Quay lại khi đang mở ' + before + ' lớp mà còn ' + count());
      }
      const gap = gaps[Math.floor(rnd() * gaps.length)];
      if (gap) await wait(gap);
      if (location.href !== document.baseURI) fails.push('g' + i + ': địa chỉ đổi thành ' + location.href);
    }
    await settle('g');
    while (open.length) closeTop();
    await settle('g dọn');
    return { fails, backs, stats: { ...ui.backStats }, grew: history.length - len0 };
  });
  check(!hist.fails.length, 'Lịch sử trình duyệt lệch khỏi các lớp đang mở: ' + hist.fails.slice(0, 4).join(' | '));
  check(hist.backs >= 5, 'Chuỗi thao tác ngẫu nhiên chỉ bấm Quay lại ' + hist.backs + ' lần');
  check((await s.top()) === 'Quét tài liệu' && (await s.screenCount()) === 1 && (await page.locator('.modal-layer').count()) === 0, 'Sau chuỗi thao tác lịch sử ứng dụng không còn ở trang chủ');
  t.log('lịch sử: ' + hist.backs + ' lần Quay lại ngẫu nhiên, ' + JSON.stringify(hist.stats) + ', history.length ' + (hist.grew >= 0 ? '+' : '') + hist.grew);
  // tải lại trang: tài liệu vẫn còn, không bị coi là bản nháp bỏ dở
  await page.reload();
  await s.ready();
  await row.first().waitFor({ state: 'visible', timeout: 10000 });
  check((await page.locator('.toast').count()) === 0 || !/khôi phục/.test(await page.locator('.toast').textContent()), 'Tài liệu đã lưu bị báo là bản nháp khôi phục');
});

// ================================================================== xuất file

step('Lưu PDF + Lưu ảnh vào máy (kiểm file, khổ giấy, chạm đúp không lưu hai lần)', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg'), t.img('doc_4_beige.jpg')]);
  const dir = t.dir('export');
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, dir);
  await s.toast('Đã lưu ' + pdf.name);
  check(/^Scan .*\.pdf$/.test(pdf.name), 'Tên file PDF: ' + pdf.name);
  let info = readPdf(pdf.bytes);
  check(info.pages === 2 && info.images === 2, 'PDF có ' + info.pages + ' trang, ' + info.images + ' ảnh (cần 2 / 2)');
  check(Math.abs(info.box[0] - 595) < 1.5 && Math.abs(info.box[1] - 842) < 1.5, 'Khổ trang PDF ' + info.box.join(' x ') + ' không phải A4');
  // đổi khổ giấy sang Letter rồi "Theo kích thước ảnh"
  const setSize = async (label) => {
    await s.tap('Tùy chọn khác');
    await s.menuItem('Khổ giấy PDF / Word');
    await s.menuItem(label);
    await s.noDialog();
  };
  await setSize('Letter');
  const letterDir = t.dir('export/letter');
  const [pdf2] = await s.download(() => s.tap('Lưu PDF'), 1, letterDir);
  info = readPdf(pdf2.bytes);
  check(Math.abs(info.box[0] - 612) < 1.5 && Math.abs(info.box[1] - 792) < 1.5, 'Khổ Letter: PDF ' + info.box.join(' x '));
  await setSize('Theo kích thước ảnh');
  const fitDir = t.dir('export/fit');
  const [pdf3] = await s.download(() => s.tap('Lưu PDF'), 1, fitDir);
  info = readPdf(pdf3.bytes);
  check(Math.abs(info.box[1] / info.box[0] - A4) < 0.02, 'Khổ theo ảnh: PDF ' + info.box.join(' x '));
  await setSize('A4');
  // lưu ảnh: mỗi trang một JPG đúng kích thước ảnh kết quả
  await s.toast('Đã lưu').catch(() => {});
  const jpgs = await s.download(() => s.tap('Lưu ảnh'), 2, dir);
  await s.toast('Đã lưu 2 ảnh');
  check(jpgs[0].name.endsWith('_1.jpg') && jpgs[1].name.endsWith('_2.jpg'), 'Tên ảnh xuất: ' + jpgs.map((j) => j.name).join(', '));
  for (let i = 0; i < 2; i++) {
    const [w, h] = jpegSize(jpgs[i].bytes);
    const st = await s.pageStats(i);
    check(w === st.w && h === st.h, 'Ảnh xuất trang ' + (i + 1) + ' cỡ ' + w + ' x ' + h + ' khác ảnh kết quả ' + st.w + ' x ' + st.h);
  }
  // chạm đúp "Lưu ảnh" (hai cú bấm cách nhau ~40 ms): chỉ lưu MỘT lượt
  await sleep(900);
  const n0 = s.downloads.length;
  const btn = page.getByRole('button', { name: 'Lưu ảnh', exact: true });
  await s.tapReady();
  await btn.dblclick({ delay: 40 });
  await sleep(2500);
  check(s.downloads.length - n0 === 2, 'Chạm đúp "Lưu ảnh" tải về ' + (s.downloads.length - n0) + ' file (phải là 2)');
  // bấm lại sau khi lượt trước xong hẳn: lưu được bình thường
  await sleep(700);
  const again = await s.download(() => s.tap('Lưu ảnh'), 2, t.dir('export/again'));
  check(again.length === 2, 'Lưu ảnh lần sau không chạy');
  t.note('PDF 2 trang ' + pdf.bytes.length + ' byte; ảnh ' + jpgs.map((j) => jpegSize(j.bytes).join('x')).join(', '));
});

step('Chia sẻ PDF / JPG / Word (bảng chia sẻ, bị từ chối, không hỗ trợ; iPhone lưu qua bảng chia sẻ)', async (t) => {
  // 1) trình duyệt có bảng chia sẻ file
  let s = await t.open({ share: 'ok' });
  let page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  const shared = () => page.evaluate(() => window.__t.shared);
  await s.tap('Chia sẻ');
  let dlg = await s.waitDialog('Chia sẻ');
  const items = await dlg.locator('button.item').allTextContents();
  check(items.length === 3 && /PDF \(A4\)/.test(items[0]) && /JPG/.test(items[1]) && /Word/.test(items[2]), 'Thực đơn chia sẻ: ' + items.join(' | '));
  await s.menuItem('Chia sẻ PDF');
  await page.waitForFunction(() => window.__t.shared.length === 1, null, { timeout: 60000 });
  let sh = await shared();
  check(sh[0].files.length === 1 && sh[0].files[0].type === 'application/pdf' && sh[0].files[0].size > 10000 && sh[0].title, 'Chia sẻ PDF: ' + JSON.stringify(sh[0]));
  check(s.downloads.length === 0, 'Chia sẻ mà lại tải file về');
  await sleep(700);
  await s.tap('Chia sẻ');
  await s.menuItem('Chia sẻ ảnh JPG');
  await page.waitForFunction(() => window.__t.shared.length === 2, null, { timeout: 60000 });
  sh = await shared();
  check(sh[1].files.length === 1 && sh[1].files[0].type === 'image/jpeg', 'Chia sẻ JPG: ' + JSON.stringify(sh[1]));
  await sleep(700);
  await s.tap('Chia sẻ');
  await s.menuItem('Chia sẻ Word');
  await page.waitForFunction(() => window.__t.shared.length === 3, null, { timeout: 240000 });
  sh = await shared();
  check(/\.docx$/.test(sh[2].files[0].name) && /wordprocessingml/.test(sh[2].files[0].type), 'Chia sẻ Word: ' + JSON.stringify(sh[2]));
  const ex = await s.lastExport();
  check(ex && ex.kind === 'docx' && readDocx(ex.files[0].bytes).lines.length > 10, 'File Word đem chia sẻ không đọc được');
  // từ trang chủ: thực đơn của tài liệu cũng chia sẻ được
  await s.home();
  await sleep(700);
  await s.tap('Tùy chọn tài liệu');
  await s.menuItem('Chia sẻ PDF');
  await page.waitForFunction(() => window.__t.shared.length === 4, null, { timeout: 60000 });
  await s.close();

  // 2) trình duyệt từ chối mở bảng chia sẻ (tạo file lâu quá hạn của cú bấm): hộp thoại cho bấm lại
  s = await t.open({ share: 'deny' });
  page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  await s.tap('Chia sẻ');
  await s.menuItem('Chia sẻ PDF');
  dlg = await s.waitDialog('Đã tạo file');
  check(await dlg.getByRole('button', { name: 'Chia sẻ', exact: true }).isVisible(), 'Hộp thoại "Đã tạo file" thiếu nút Chia sẻ');
  await s.tap('Chia sẻ', { scope: dlg });
  await page.waitForFunction(() => window.__t.shared.length === 1, null, { timeout: 20000 }).catch(() => {
    throw new Fail('Bấm "Chia sẻ" trong hộp thoại không mở bảng chia sẻ');
  });
  await s.noDialog();
  await s.close();

  // 3) người dùng đóng bảng chia sẻ: không báo lỗi, không hộp thoại
  s = await t.open({ share: 'abort' });
  page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  await s.tap('Chia sẻ');
  await s.menuItem('Chia sẻ PDF');
  await page.waitForFunction(() => !!window.__qtlLastExport, null, { timeout: 60000 });
  await sleep(600);
  check((await s.dialogLabel()) === null, 'Đóng bảng chia sẻ mà hiện hộp thoại "' + (await s.dialogLabel()) + '"');
  await s.close();

  // 4) trình duyệt không chia sẻ được file: hộp thoại cho lưu vào máy
  s = await t.open();
  page = s.page;
  const native = await page.evaluate(() => typeof navigator.share === 'function');
  if (!native) {
    await s.makeDocument([t.img('doc_1_wood.jpg')]);
    await s.tap('Chia sẻ');
    await s.menuItem('Chia sẻ PDF');
    dlg = await s.waitDialog('Đã tạo file');
    check(!(await dlg.getByRole('button', { name: 'Chia sẻ', exact: true }).count()), 'Không có bảng chia sẻ mà vẫn hiện nút Chia sẻ');
    const got = await s.download(() => s.tap('Lưu vào máy', { scope: dlg }), 1, t.dir('share'));
    check(readPdf(got[0].bytes).pages === 1, 'File lưu từ hộp thoại "Đã tạo file" hỏng');
  }
  await s.close();

  // 5) iPhone / iPad: "Lưu PDF" / "Lưu ảnh" mở bảng chia sẻ (ở đó có "Lưu vào Tệp" / "Lưu hình ảnh"), không tải về
  s = await t.open({ share: 'ok', ios: true });
  page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  await s.tap('Lưu PDF');
  await page.waitForFunction(() => window.__t.shared.length === 1, null, { timeout: 60000 }).catch(() => {
    throw new Fail('iPhone: "Lưu PDF" không mở bảng chia sẻ');
  });
  await sleep(700);
  await s.tap('Lưu ảnh');
  await page.waitForFunction(() => window.__t.shared.length === 2, null, { timeout: 60000 });
  sh = await page.evaluate(() => window.__t.shared);
  check(sh[1].files[0].type === 'image/jpeg' && s.downloads.length === 0, 'iPhone: "Lưu ảnh" phải đi qua bảng chia sẻ');
});

// ================================================================== chuyển sang Word

/** w có trong text như một từ / số trọn vẹn (text đã bỏ dấu, chữ thường) — như has_token của bộ kiểm thử Android. */
function hasToken(text, w) {
  const t = text.replace(/(?<=[0-9]),(?=[0-9]{3})/g, '.');
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = /^[0-9]/.test(w) ? new RegExp('(?<![0-9.,])' + esc + '(?![0-9])') : new RegExp('(?<![a-z])' + esc + '(?![a-z])');
  return re.test(t);
}

/** Số từ của đáp án có mặt (đúng từng ký tự, kể cả dấu) trong các từ đọc được — mỗi từ đọc được chỉ dùng một lần. */
function countTokens(want, got) {
  const norm = (w) => w.replace(/^[.,:;()]+|[.,:;()]+$/g, '').normalize('NFC');
  const have = new Map();
  for (const w of got) have.set(norm(w), (have.get(norm(w)) || 0) + 1);
  const need = new Map();
  for (const w of want) need.set(w, (need.get(w) || 0) + 1);
  let n = 0;
  for (const [w, c] of need) n += Math.min(c, have.get(w) || 0);
  return n;
}

/** Chữ in của biểu mẫu trong ảnh thử (doc_*.jpg, tilted.jpg). */
const FORM_TEXT = ['BIÊN BẢN BÀN GIAO THIẾT BỊ', 'CÔNG TY TNHH MẪU', 'Độc lập - Tự do - Hạnh phúc', 'Tên thiết bị', 'Mã hiệu', 'Số lượng', 'Máy in laser',
  'Màn hình 24 inch', 'Bàn phím', 'Chuột không dây', 'Ổ cứng 1TB', 'Bộ phát Wi-Fi', 'Máy chiếu', 'Loa hội nghị', 'Bộ lưu điện', 'Cáp mạng', 'Máy quét',
  'Đèn bàn', 'BÊN GIAO', 'BÊN NHẬN'];

/** Các từ của trang mẫu bị bộ nhận dạng đọc dính vào nhau trong file Word ("Mãhiệu", "Sốlượng"). */
function gluedWords(lines) {
  const glued = new Set();
  for (const p of FORM_TEXT) {
    const a = p.split(' ');
    for (let k = 2; k <= 4; k++) for (let i = 0; i + k <= a.length; i++) glued.add(a.slice(i, i + k).join(''));
  }
  return lines.join(' ').split(/[\s|]+/).filter((w) => glued.has(w));
}

step('Chuyển sang Word (2 trang có bảng: nhận dạng chữ trên máy, bảng Word, nút Huỷ)', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg'), t.img('doc_4_beige.jpg')]);
  // 1. huỷ giữa chừng — ngay lúc đầu (lõi dàn trang / bộ nhận dạng còn đang khởi động) rồi giữa lúc đang đọc trang 1:
  //    hộp thoại chờ đóng ngay, không file nào được tải về, ứng dụng vẫn dùng được
  for (const phase of ['đầu', 'giữa']) {
    await s.tap('Word');
    const menu = await s.waitDialog('Chuyển sang Word (.docx)');
    check((await menu.locator('button.item').count()) === 2, 'Thực đơn Word phải có 2 mục');
    await s.menuItem('Lưu file Word vào máy');
    const wait = await s.waitDialog('Đang xử lý');
    if (phase === 'giữa') {
      await wait.getByText(/trang 1\/2/).waitFor({ timeout: 60000 });
      await sleep(400);
      await t.shot(s, 'word_progress');
    }
    const t0 = Date.now();
    // lúc đầu bấm nút Huỷ, giữa chừng dùng phím Esc
    if (phase === 'đầu') await s.tap('Huỷ', { scope: wait });
    else await page.keyboard.press('Escape');
    await s.toast('Đã huỷ chuyển sang Word', 8000).catch(() => {
      throw new Fail('Huỷ lúc ' + phase + ' chừng: hộp thoại chờ không đóng (treo ở "Đang huỷ…")');
    });
    check(Date.now() - t0 < 4000, 'Huỷ lúc ' + phase + ' chừng mất ' + ((Date.now() - t0) / 1000).toFixed(1) + ' giây mới dừng');
    await s.noDialog();
    await sleep(1200);
    check(s.downloads.length === 0, 'Huỷ chuyển sang Word mà vẫn có file tải về');
    check((await s.top()) === 'Tài liệu', 'Sau khi huỷ không còn ở màn hình tài liệu');
  }
  // 2. chạy lại tới cùng
  await s.tap('Word');
  const dir = t.dir('word');
  const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, dir, 300000);
  await s.toast('Đã lưu file Word');
  check(/^Scan .*\.docx$/.test(docx.name), 'Tên file Word: ' + docx.name);
  // tên file tính tới phút: bước sau xuất vào cùng thư mục trong cùng phút sẽ ghi đè, file này không được kiểm lại ở ngoài
  fs.renameSync(docx.path, path.join(dir, 'word_2trang.docx'));
  const st = await page.evaluate(() => window.__qtlWordStats);
  check(st.engine === true, 'Bộ nhận dạng chữ không mở được');
  check(st.pages === 2 && st.textPages === 2, 'Chỉ ' + st.textPages + '/' + st.pages + ' trang thành chữ');
  const d = readDocx(docx.bytes);
  check(d.pages === 2, 'File Word có ' + d.pages + ' trang (cần 2)');
  check(Math.abs(d.pageW - 11906) <= 2 && Math.abs(d.pageH - 16838) <= 2, 'Khổ trang Word ' + d.pageW + ' x ' + d.pageH + ' không phải A4');
  const text = fold(d.lines.join(' | '));
  const want = ['bien ban', 'thiet bi', 'may in laser', 'man hinh', 'ban phim', 'chuot khong day', 'mh-003', 'mh-052', 'mh-080', 'ben giao', 'ben nhan', 'cong ty'];
  const hit = want.filter((w) => text.includes(w));
  const exact = FORM_TEXT;
  const joined = d.lines.join(' | ');
  let exactHits = 0;
  for (const w of exact) exactHits += Math.min(2, joined.split(w).length - 1);
  const big = d.tables.reduce((a, b) => (b.rows > a.rows ? b : a), { rows: 0, cols: 0 });
  t.note('Word (2 trang, ' + t.browser + '): ' + d.lines.length + ' dòng chữ, ' + d.tables.length + ' bảng (lớn nhất ' + big.rows + ' x ' + big.cols + '), ' + d.media
    + ' hình, khớp ' + hit.length + '/' + want.length + ' cụm từ mẫu (bỏ dấu), ' + exactHits + '/' + 2 * exact.length + ' lần đúng cả dấu; ' + st.words + ' từ + '
    + st.reread + ' từ nhận dạng lại, ' + (st.ms / 1000).toFixed(1) + ' s');
  check(hit.length >= 8, 'Word: chỉ đọc đúng ' + hit.length + '/' + want.length + ' cụm từ mẫu (' + hit.join(', ') + ')');
  check(d.tables.length >= 2 && big.rows >= 12 && big.cols >= 5, 'Word: bảng không được dựng lại đúng (' + d.tables.length + ' bảng, lớn nhất ' + big.rows + ' hàng x ' + big.cols + ' cột; cần 2 bảng 13 x 5)');
  check(exactHits >= 24, 'Word: chỉ ' + exactHits + '/' + 2 * exact.length + ' lần đúng cả dấu tiếng Việt');
  check(gluedWords(d.lines).length === 0, 'Word: các từ dính vào nhau: ' + gluedWords(d.lines).join(', '));
  // 3. lần xuất gần nhất được ghi lại, tài liệu không bị đổi
  const ex = await s.lastExport();
  check(ex.kind === 'docx' && ex.files[0].bytes.equals(docx.bytes), 'File ghi nhận của lần xuất khác file tải về');
  const doc = await s.doc();
  check(doc.pages.length === 2 && !doc.draft, 'Chuyển sang Word làm đổi tài liệu');
});

step('Chuyển sang Word hoá đơn kẻ đỏ có chữ viết tay (bảng đúng lưới, không ảnh thay cho bảng)', async (t) => {
  const s = await t.open();
  await s.makeDocument([t.img('word_invoice.jpg')]);
  await s.tap('Word');
  const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word'), 300000);
  fs.renameSync(docx.path, path.join(t.dir('word'), 'word_invoice.docx'));
  const st = await s.page.evaluate(() => window.__qtlWordStats);
  const d = readDocx(docx.bytes);
  const big = d.tables.reduce((a, b) => (b.rows > a.rows ? b : a), { rows: 0, cols: 0, text: '' });
  const cells = fold(big.text || '');
  const want = ['heo', 'cai', 'tho', 'phan', 'chao', '25.000', '50.000', '10.000', '20.000', '40.000', '80.000', '30.000', '60.000', '210.000'];
  const hit = want.filter((w) => hasToken(cells, w));
  t.note('Word hoá đơn (' + t.browser + '): bảng ' + big.rows + ' x ' + big.cols + ', ' + d.media + ' hình, chữ viết tay trong ô ' + hit.length + '/' + want.length
    + ' (' + hit.join(', ') + '); ' + st.words + ' từ + ' + st.reread + ' từ nhận dạng lại');
  check(d.pages === 1 && st.textPages === 1, 'Trang hoá đơn không thành chữ');
  check(big.rows >= 11 && big.cols === 6, 'Word hoá đơn: bảng kẻ đỏ không thành bảng Word đúng lưới (lớn nhất ' + big.rows + ' hàng x ' + big.cols + ' cột, cần >= 11 x 6)');
  check(d.media <= 2, 'Word hoá đơn: ' + d.media + ' hình (chỉ được còn logo — không ảnh thay cho bảng / chữ viết tay)');
  // chữ in của hoá đơn: tiêu đề cột phải nằm trong bảng
  const head = ['ten san pham', 'vi tinh', 'so luong', 'gia don vi', 'thanh tien'].filter((w) => cells.includes(w));
  check(head.length >= 4, 'Word hoá đơn: tiêu đề cột trong bảng chỉ đọc được ' + head.length + '/5 (' + head.join(', ') + ')');
  // chữ viết tay trong ô (lượt nhận dạng lại): Chromium đọc 14/14; ngưỡng như bộ kiểm thử Android (ML Kit: 12-14/14)
  check(hit.length >= 10, 'Word hoá đơn: chữ viết tay trong ô chỉ đọc được ' + hit.length + '/' + want.length + ' (' + hit.join(', ') + ')');
});

step('Chuyển sang Word trang lớn (ảnh 3000 x 4000: nhận dạng trên ảnh trang đầy đủ, bảng 25 x 5)', async (t) => {
  const s = await t.open();
  const d0 = await s.makeDocument([t.extra('hires_page.jpg')], { timeout: 180000 });
  const st0 = await s.pageStats(0);
  check(Math.max(st0.w, st0.h) > 2400 + 300, 'Ảnh kết quả của trang lớn chỉ dài ' + Math.max(st0.w, st0.h) + ' điểm ảnh (cần lớn hơn ảnh phân tích 2400)');
  check(Math.max(st0.w, st0.h) <= 3508, 'Ảnh kết quả dài ' + Math.max(st0.w, st0.h) + ' điểm ảnh (tối đa 3508)');
  check(d0.pages.length === 1, 'Trang lớn không nhập được');
  await s.tap('Word');
  const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word'), 480000);
  fs.renameSync(docx.path, path.join(t.dir('word'), 'word_hires.docx'));
  const st = await s.page.evaluate(() => window.__qtlWordStats);
  const d = readDocx(docx.bytes);
  const big = d.tables.reduce((a, b) => (b.rows > a.rows ? b : a), { rows: 0, cols: 0 });
  const want = JSON.parse(fs.readFileSync(t.extra('hires_tokens.json'), 'utf8'));
  const n = countTokens(want, d.lines.join(' ').split(/\s+/));
  t.note('Word trang lớn (' + st0.w + ' x ' + st0.h + ', ' + t.browser + '): bảng ' + big.rows + ' x ' + big.cols + '; từ có dấu đúng trong file Word ' + n + '/' + want.length
    + '; ' + (st.ms / 1000).toFixed(1) + ' s');
  check(big.rows >= 24 && big.cols === 5, 'Word trang lớn: bảng không đúng lưới (lớn nhất ' + big.rows + ' hàng x ' + big.cols + ' cột, cần 25 x 5) — khung từ quy về ảnh phân tích sai?');
  check(n * 100 >= want.length * 88, 'Word trang lớn: file Word chỉ đúng ' + n + '/' + want.length + ' từ có dấu (cần >= 88%)');
});

step('Chuyển sang Word trang chụp lệch 11 độ (trang được nắn thẳng trước khi nhận dạng: có chữ, có bảng)', async (t) => {
  const s = await t.open();
  const page = s.page;
  // tắt "Tự động cắt" để lấy cả ảnh: trang giữ nguyên độ lệch (như khi máy không tìm ra mép giấy)
  await s.makeDocument([t.extra('tilted.jpg')], {
    onCrop: async () => {
      const auto = page.getByRole('radio', { name: 'Tự động cắt' });
      if ((await auto.getAttribute('aria-checked')) === 'true') await s.tap(auto);
      check((await auto.getAttribute('aria-checked')) === 'false', 'Không tắt được "Tự động cắt"');
      await sleep(400);
    },
  });
  await s.tap('Word');
  const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word'), 300000);
  fs.renameSync(docx.path, path.join(t.dir('word'), 'word_tilted.docx'));
  const st = await page.evaluate(() => window.__qtlWordStats);
  const d = readDocx(docx.bytes);
  const big = d.tables.reduce((a, b) => (b.rows > a.rows ? b : a), { rows: 0, cols: 0 });
  const text = fold(d.lines.join(' | '));
  const want = ['bien ban', 'thiet bi', 'may in laser', 'man hinh', 'ban phim', 'chuot khong day', 'mh-003', 'mh-052', 'mh-080', 'ben giao', 'ben nhan', 'cong ty'];
  const hit = want.filter((w) => text.includes(w));
  t.note('Word trang lệch 11 độ (' + t.browser + '): ' + st.words + ' từ + ' + st.reread + ' từ nhận dạng lại, ' + d.lines.length + ' dòng chữ, bảng lớn nhất ' + big.rows + ' x '
    + big.cols + ', khớp ' + hit.length + '/' + want.length + ' cụm từ mẫu');
  check(st.deskewed === 1, 'Trang lệch 11 độ không được nắn thẳng trước khi nhận dạng (' + JSON.stringify(st) + ')');
  check(st.textPages === 1 && st.words >= 100, 'Trang lệch 11 độ: chỉ đọc được ' + st.words + ' từ');
  check(hit.length >= 8, 'Trang lệch 11 độ: chỉ đọc đúng ' + hit.length + '/' + want.length + ' cụm từ mẫu (' + hit.join(', ') + ')');
  check(big.rows >= 12 && big.cols >= 5, 'Trang lệch 11 độ: bảng không được dựng lại (lớn nhất ' + big.rows + ' hàng x ' + big.cols + ' cột)');
  // Tesseract đọc dính tiêu đề cột "Mã hiệu" của trang này: phải được tách lại theo khe trắng trên ảnh (unglue.js)
  check(gluedWords(d.lines).length === 0, 'Trang lệch 11 độ: các từ dính vào nhau: ' + gluedWords(d.lines).join(', '));
  check(text.includes('ma hieu'), 'Trang lệch 11 độ: tiêu đề cột "Mã hiệu" không đọc được');
  // trang thẳng không bị quay: lần chuyển của trang chụp thường không có trang nào được nắn
  await s.home();
  await s.makeDocument([t.img('doc_5_blue.jpg')]);
  await s.tap('Word');
  await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word/thang'), 300000);
  const st2 = await page.evaluate(() => window.__qtlWordStats);
  check(st2.deskewed === 0 && st2.textPages === 1, 'Trang thẳng bị quay trước khi nhận dạng: ' + JSON.stringify(st2));
});

step('Chuyển sang Word khi máy không chạy được bộ nhận dạng chữ (trang vào Word dạng ảnh, có báo)', async (t) => {
  // Máy chủ riêng KHÔNG phát file nào của bộ nhận dạng: như trình duyệt không tải / không chạy được nó (service worker cũng
  // không lưu sẵn được nên trang chạy không có service worker). Chặn bằng route của Playwright chỉ có tác dụng trên
  // Chromium — Firefox không chặn yêu cầu của worker, bộ nhận dạng vẫn chạy.
  const { startServer } = await import('../serve.mjs');
  const srv = await startServer(t.env.dist, 0, '127.0.0.1', { deny: (rel) => rel.startsWith('/vendor/tesseract/') });
  try {
    const s = await t.open({ url: srv.url, noStart: true });
    s.allow(/tesseract|nhận dạng chữ|Failed to load resource|net::ERR_FAILED|NetworkError|importScripts|worker|sw\.js|404/i);
    await s.start(srv.url);
    await s.makeDocument([t.img('doc_1_wood.jpg')]);
    await s.tap('Word');
    const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word/no-ocr'), 120000);
    await s.toast('máy này không chạy được bộ nhận dạng chữ');
    const st = await s.page.evaluate(() => window.__qtlWordStats);
    check(st.engine === false && st.textPages === 0 && st.pages === 1, 'Số liệu lần chuyển: ' + JSON.stringify(st));
    const d = readDocx(docx.bytes);
    check(d.media === 1 && d.tables.length === 0 && d.lines.length === 0, 'Không có bộ nhận dạng: file Word phải là 1 ảnh trang, đang có ' + d.media + ' hình, ' + d.lines.length + ' dòng chữ');
    check(d.pages === 1, 'File Word dạng ảnh có ' + d.pages + ' trang');
    check(srv.requests.some((r) => r.includes('/vendor/tesseract/')), 'Ứng dụng không hề thử nạp bộ nhận dạng chữ');
  } finally {
    await srv.close();
  }
});

// ================================================================== bộ lọc mới, Xóa thông minh, Đánh dấu

/** Mã bộ lọc (Enhancer). */
const F = { ORIGINAL: 0, MAGIC: 1, LIGHTEN: 2, GRAY: 3, BW: 4, PRO: 5, DENOISE: 6, NOSHADOW: 7, NOHAND: 8, FLATTEN: 9, COMBO: 1 << 16 };
/** Các vùng (chuẩn hoá theo ảnh trang) của ảnh thử — như bộ kiểm thử Android. */
const R = {
  FINGER: [0.005, 0.42, 0.05, 0.485],        // đầu ngón tay giữ giấy ở mép trái
  SIGNER: [0.15, 0.775, 0.30, 0.797],        // dòng chữ in "NGƯỜI LẬP"
  STAMP: [0.65, 0.85, 0.81, 0.965],          // con dấu đỏ
  SCRIBBLE: [0.14, 0.87, 0.42, 0.945],       // nét bút xanh góc dưới-trái
  SCRIBBLE_TOP: [0.565, 0.237, 0.868, 0.273], // nét bút xanh vắt qua đầu bảng
  ROW9: [0.18, 0.546, 0.31, 0.562],          // chữ "Bộ lưu điện" trong bảng
  ROW9_LINE: [0.19, 0.533, 0.30, 0.544],     // đường kẻ ngang phía trên dòng đó
  WV_TABLE: [0.12, 0.235, 0.89, 0.625],      // bảng của trang nhàu: dải chứa các đường kẻ ngang
  WV_CLEAN: [0.42, 0.70, 0.58, 0.95],        // giấy trắng giữa chữ ký và con dấu, nếp gấp dọc chạy qua
  WV_STAMP: [0.62, 0.77, 0.80, 0.90],        // con dấu đỏ
  WV_SIGN: [0.14, 0.81, 0.40, 0.88],         // chữ ký bút xanh
  WV_TEXT: [0.185, 0.29, 0.50, 0.59],        // chữ trong cột "Tên thiết bị"
};
const filterItem = (s, name) => s.page.locator('.filter-panel .filter-item', { hasText: new RegExp('^' + name + '$') });

/** Chọn một bộ lọc trong bảng đang mở, chờ ảnh kết quả mới. */
async function pickFilter(s, name, code, timeout = 180000) {
  const before = (await s.doc()).pages[0];
  await s.tap(filterItem(s, name));
  const d = await s.idle(timeout);
  check(d.pages[0].filter === code, 'Chọn "' + name + '": mã bộ lọc ' + d.pages[0].filter + ' (cần ' + code + ')');
  check(d.pages[0].out !== before.out, 'Chọn "' + name + '" không đổi ảnh kết quả');
  return d;
}
/** Số hàng điểm ảnh tối trên >= cover bề ngang vùng: đường kẻ ngang THẲNG cho vài hàng như vậy, đường uốn lượn thì không. */
const straightRows = (rows, cover = 0.6) => rows.filter((c) => c >= cover).length;
/** Tỷ lệ điểm tối của chữ trong vùng, bỏ các hàng là đường kẻ ngang. */
function textDark(rows, rule = 0.5) {
  const r = rows.filter((c) => c < rule);
  return r.reduce((a, b) => a + b, 0) / Math.max(1, r.length);
}
/** Toạ độ dọc chuẩn hoá của tâm từng đường kẻ ngang thẳng trong vùng. */
function ruleRows(rows, box, cover = 0.6) {
  const groups = [];
  rows.forEach((c, i) => {
    if (c < cover) return;
    if (groups.length && i - groups[groups.length - 1][1] <= 1) groups[groups.length - 1][1] = i;
    else groups.push([i, i]);
  });
  const h = rows.length / (box[3] - box[1]);
  return groups.map((g) => box[1] + ((g[0] + g[1]) / 2 + 0.5) / h);
}

step('Lời nhắc ngón tay → Gỡ bỏ (Thần kỳ); Khử nhiễu, Không bóng, Ko viết tay; ✕ trả lại bộ lọc cũ', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.importToEditor([t.img('edit_page.jpg')]);
  check(d.pages[0].finger === 1, 'Không phát hiện ngón tay trên ảnh thử (finger=' + d.pages[0].finger + ')');
  const banner = page.locator('.finger-banner');
  await banner.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
    throw new Fail('Không hiện lời nhắc "Phát hiện ngón tay"');
  });
  check(/Phát hiện ngón tay/.test(await banner.textContent()), 'Lời nhắc ngón tay sai nội dung');
  await t.shot(s, 'finger_banner');
  const [skin0, dark0, blue0] = await s.measure(0, [{ box: R.FINGER, kind: 'skin' }, { box: R.SIGNER, kind: 'dark' }, { box: R.SCRIBBLE, kind: 'blue' }]);
  check(skin0 >= 0.3, 'Ảnh thử không có ngón tay ở vị trí mong đợi (' + skin0.toFixed(3) + ')');
  await s.tap('Gỡ bỏ');
  d = await s.idle();
  check(d.pages[0].filter === F.PRO, 'Bấm "Gỡ bỏ" không chuyển sang bộ lọc Thần kỳ (' + d.pages[0].filter + ')');
  check(!(await banner.isVisible()), 'Lời nhắc ngón tay vẫn còn sau khi đã gỡ');
  const [skin1, dark1] = await s.measure(0, [{ box: R.FINGER, kind: 'skin' }, { box: R.SIGNER, kind: 'dark' }]);
  t.log('ngón tay (tỷ lệ màu da ở mép trái) trước / sau Thần kỳ: ' + skin0.toFixed(3) + ' -> ' + skin1.toFixed(3));
  check(skin1 <= 0.02, 'Bộ lọc Thần kỳ chưa gỡ hết ngón tay (' + skin1.toFixed(3) + ')');
  check(dark1 >= dark0 * 0.5, 'Bộ lọc Thần kỳ làm mất chữ in (' + dark0.toFixed(3) + ' -> ' + dark1.toFixed(3) + ')');
  await t.shot(s, 'finger_removed');
  await s.tap('Bộ lọc');
  await page.locator('.filter-panel').waitFor({ state: 'visible' });
  await pickFilter(s, 'Khử nhiễu', F.DENOISE);
  await pickFilter(s, 'Không bóng', F.NOSHADOW);
  d = await pickFilter(s, 'Ko viết tay', F.NOHAND);
  const [blue2, red2] = await s.measure(0, [{ box: R.SCRIBBLE, kind: 'blue' }, { box: R.STAMP, kind: 'red' }]);
  t.log('Ko viết tay: nét bút xanh ' + blue0.toFixed(4) + ' -> ' + blue2.toFixed(4) + ', con dấu đỏ còn ' + red2.toFixed(3));
  check(blue0 >= 0.01, 'Ảnh thử không có nét bút xanh ở vị trí mong đợi (' + blue0.toFixed(4) + ')');
  check(blue2 <= blue0 * 0.15, 'Bộ lọc "Ko viết tay" chưa xoá nét bút xanh (' + blue0.toFixed(4) + ' -> ' + blue2.toFixed(4) + ')');
  check(red2 >= 0.03, 'Bộ lọc "Ko viết tay" xoá mất con dấu (' + red2.toFixed(3) + ')');
  await s.tap('Đóng bộ lọc');
  // bộ lọc không còn gỡ ngón tay -> lời nhắc hiện lại; bấm ✕ thì tắt hẳn cho trang này
  await banner.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {
    throw new Fail('Lời nhắc ngón tay không hiện lại khi bỏ bộ lọc Thần kỳ');
  });
  await s.tap('Đóng lời nhắc');
  await banner.waitFor({ state: 'hidden', timeout: 5000 });
  check((await s.doc()).pages[0].fingerOff === true, 'Tắt lời nhắc ngón tay không được ghi lại');
  // ✕ ở bảng lọc: trả lại bộ lọc lúc mở bảng
  await s.tap('Bộ lọc');
  const prev = d.pages[0].out;
  await pickFilter(s, 'Đen trắng', F.BW);
  await s.tap('Hủy bộ lọc');
  d = await s.idle();
  check(d.pages[0].filter === F.NOHAND && d.pages[0].out === prev, 'Bấm ✕ ở bảng lọc không trả lại bộ lọc cũ');
  d = await s.finishToDocument();
  check(!d.draft && d.pages[0].filter === F.NOHAND, 'Tài liệu lưu sai bộ lọc: ' + d.pages[0].filter);
});

step('Bộ lọc Làm phẳng (nắn thẳng bảng, xoá nếp gấp, giữ nội dung) + kết hợp bộ lọc + xoá / đánh dấu trên trang đã nắn', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.importToEditor([t.img('wavy_page.jpg')]);
  await s.tap('Bộ lọc');
  await page.locator('.filter-panel').waitFor({ state: 'visible' });
  if (d.pages[0].filter !== F.MAGIC) d = await pickFilter(s, 'Tăng cường', F.MAGIC);
  const regs = [{ box: R.WV_TABLE, kind: 'rows' }, { box: R.WV_CLEAN, kind: 'nonwhite' }, { box: R.WV_STAMP, kind: 'red' }, { box: R.WV_SIGN, kind: 'blue' }, { box: R.WV_TEXT, kind: 'rows' }];
  const m1 = await s.measure(0, regs);
  const rows1 = straightRows(m1[0]), text1 = textDark(m1[4]);
  d = await pickFilter(s, 'Làm phẳng', F.FLATTEN);
  await t.shot(s, 'filter_flatten');
  const m9 = await s.measure(0, regs);
  const rows9 = straightRows(m9[0]), text9 = textDark(m9[4]);
  t.note('Làm phẳng (' + t.browser + '): hàng kẻ thẳng ' + rows1 + ' -> ' + rows9 + ', nếp gấp trên giấy trắng ' + m1[1].toFixed(4) + ' -> ' + m9[1].toFixed(4) + ', con dấu đỏ '
    + m1[2].toFixed(3) + ' -> ' + m9[2].toFixed(3) + ', chữ ký xanh ' + m1[3].toFixed(4) + ' -> ' + m9[3].toFixed(4) + ', chữ trong bảng ' + text1.toFixed(4) + ' -> ' + text9.toFixed(4));
  check(rows1 <= 3 && m1[1] >= 0.006 && m1[2] >= 0.08 && m1[3] >= 0.02 && text1 >= 0.03, 'Ảnh thử không có bảng uốn lượn / nếp gấp / con dấu / chữ ký / chữ ở vị trí mong đợi');
  check(rows9 >= 7 && rows9 > rows1, 'Làm phẳng chưa nắn thẳng đường kẻ bảng (' + rows9 + ' hàng kẻ thẳng, Tăng cường ' + rows1 + ')');
  check(m9[1] <= 0.003, 'Làm phẳng chưa xoá vệt nếp gấp trên giấy trắng (' + m9[1].toFixed(4) + ', Tăng cường ' + m1[1].toFixed(4) + ')');
  check(m9[2] >= m1[2] * 0.5, 'Làm phẳng làm mất con dấu đỏ (' + m1[2].toFixed(3) + ' -> ' + m9[2].toFixed(3) + ')');
  check(m9[3] >= m1[3] * 0.4, 'Làm phẳng làm mất chữ ký bút xanh (' + m1[3].toFixed(4) + ' -> ' + m9[3].toFixed(4) + ')');
  check(text9 >= 0.02, 'Làm phẳng làm mất chữ trong bảng (' + text1.toFixed(4) + ' -> ' + text9.toFixed(4) + ')');
  // kết hợp: Làm phẳng + Thần kỳ (nắn thẳng, tông Thần kỳ); chạm lại Thần kỳ -> về Làm phẳng
  await s.tap(page.getByRole('checkbox', { name: 'Kết hợp nhiều bộ lọc' }));
  d = await pickFilter(s, 'Thần kỳ', F.COMBO | (1 << F.FLATTEN) | (1 << F.PRO));
  check((await page.getByLabel('Tiêu đề bộ lọc').textContent()) === 'Bộ lọc: Làm phẳng + Thần kỳ', 'Tiêu đề bảng lọc: "' + (await page.getByLabel('Tiêu đề bộ lọc').textContent()) + '"');
  const mc = await s.measure(0, regs);
  check(straightRows(mc[0]) >= 7, 'Làm phẳng + Thần kỳ chưa nắn thẳng đường kẻ bảng (' + straightRows(mc[0]) + ' hàng kẻ thẳng)');
  check(mc[2] >= m1[2] * 0.5 && mc[3] >= m1[3] * 0.4 && textDark(mc[4]) >= 0.02, 'Làm phẳng + Thần kỳ làm mất con dấu / chữ ký / chữ');
  d = await pickFilter(s, 'Thần kỳ', F.FLATTEN);
  check((await page.getByLabel('Tiêu đề bộ lọc').textContent()) === 'Bộ lọc', 'Bỏ kết hợp: tiêu đề bảng lọc chưa về lại "Bộ lọc"');
  await s.tap(page.getByRole('checkbox', { name: 'Kết hợp nhiều bộ lọc' }));
  await s.tap('Đóng bộ lọc');
  // --- Xóa thông minh: nét xoá áp lên ảnh TRƯỚC khi lọc nên ảnh xem trước đã làm sạch nhưng CHƯA nắn
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  const e = await s.measure('Trang đang xóa', [{ box: R.WV_TABLE, kind: 'rows' }, { box: R.WV_CLEAN, kind: 'nonwhite' }]);
  check(straightRows(e[0]) <= 3, 'Ảnh xem trước Xóa thông minh của trang Làm phẳng đã bị nắn (' + straightRows(e[0]) + ' hàng kẻ thẳng)');
  check(e[1] <= 0.004, 'Ảnh xem trước Xóa thông minh chưa qua bước làm sạch của Làm phẳng (nếp gấp ' + e[1].toFixed(4) + ')');
  let P = await s.mapper();
  await s.tap('Hình chữ nhật');
  await s.drag([P(0.60, 0.75), P(0.83, 0.93)]);
  await s.editReady();
  await t.shot(s, 'flatten_erase');
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  const a = await s.measure(0, [{ box: R.WV_STAMP, kind: 'red' }, { box: R.WV_SIGN, kind: 'blue' }, { box: R.WV_TABLE, kind: 'rows' }]);
  check(a[0] <= 0.003, 'Chưa xoá được con dấu trên trang Làm phẳng (' + a[0].toFixed(4) + ')');
  check(a[1] >= 0.02 && straightRows(a[2]) >= 7, 'Xoá con dấu làm mất chữ ký / trang không còn được nắn');
  const rules = ruleRows(a[2], R.WV_TABLE);
  check(rules.length > 0, 'Không thấy đường kẻ ngang thẳng nào trên ảnh kết quả Làm phẳng');
  const mid = (R.WV_TABLE[1] + R.WV_TABLE[3]) / 2;
  const yRule = rules.reduce((x, y) => (Math.abs(y - mid) < Math.abs(x - mid) ? y : x));
  // --- Đánh dấu: vẽ SAU bộ lọc nên ảnh xem trước đã nắn thẳng giống hệt ảnh kết quả
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady(120000);
  const k = await s.measure('Trang đang đánh dấu', [{ box: R.WV_TABLE, kind: 'rows' }]);
  const kr = ruleRows(k[0], R.WV_TABLE);
  check(straightRows(k[0]) >= 7, 'Ảnh xem trước Đánh dấu của trang Làm phẳng chưa nắn thẳng (' + straightRows(k[0]) + ' hàng kẻ thẳng)');
  const ySc = kr.reduce((x, y) => (Math.abs(y - yRule) < Math.abs(x - yRule) ? y : x), -1);
  check(Math.abs(ySc - yRule) <= 0.004, 'Đường kẻ bảng ở ảnh xem trước Đánh dấu lệch so với ảnh kết quả (' + ySc.toFixed(4) + ' / ' + yRule.toFixed(4) + ')');
  P = await s.mapper();
  await s.tap('Màu đỏ');
  await s.drag([P(0.25, yRule), P(0.75, yRule)], 10);
  await t.shot(s, 'flatten_markup');
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  const box = [0.30, yRule - 0.03, 0.70, yRule + 0.03];
  const [rr] = await s.measure(0, [{ box, kind: 'redrows' }]);
  let n = 0, sum = 0;
  rr.forEach((c, i) => {
    n += c;
    sum += c * i;
  });
  check(n > 0, 'Ảnh kết quả không có nét brush đỏ');
  const yc = box[1] + ((sum / n + 0.5) / rr.length) * (box[3] - box[1]);
  check(Math.abs(yc - yRule) <= 0.004, 'Nét brush vẽ dọc đường kẻ bảng không nằm trên đường kẻ ở ảnh kết quả (' + yc.toFixed(4) + ' / ' + yRule.toFixed(4) + ')');
  d = await s.finishToDocument();
  const p0 = d.pages[0];
  check(p0.filter === F.FLATTEN && JSON.parse(p0.erase).length === 1 && JSON.parse(p0.marks).length === 1, 'Tài liệu lưu sai: bộ lọc ' + p0.filter + ', xoá ' + p0.erase + ', đánh dấu ' + p0.marks);
});

step('Xóa thông minh (Bút, Hình chữ nhật, Thần kỳ, Xóa văn bản, Viết tay; hoàn tác / làm lại / so sánh; ✕ không đổi gì)', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.importToEditor([t.img('edit_page.jpg')]);
  const before = [{ box: R.SIGNER, kind: 'dark' }, { box: R.STAMP, kind: 'red' }, { box: R.SCRIBBLE, kind: 'blue' }, { box: R.ROW9, kind: 'dark' }, { box: R.SCRIBBLE_TOP, kind: 'blue' }];
  const m0 = await s.measure(0, before);
  const out0 = d.pages[0].out;
  await s.tap('Xóa thông minh');
  const sc = await s.screen('Xóa thông minh');
  await s.editReady();
  const P = await s.mapper();
  const ops = () => page.evaluate(() => window.__qtl.topScreen().debug.ops.map((o) => o.k));
  check((await sc.getByRole('button', { name: 'Hoàn tác' }).isDisabled()) && (await sc.getByRole('button', { name: 'Làm lại' }).isDisabled()), 'Chưa xoá gì mà nút Hoàn tác / Làm lại đã bật');
  // Bút: tô lên dòng "NGƯỜI LẬP"
  await s.drag([P(0.11, 0.786), P(0.34, 0.786)]);
  await s.editReady();
  // Hình chữ nhật quanh con dấu
  await s.tap('Hình chữ nhật');
  await s.drag([P(0.60, 0.838), P(0.86, 0.985)]);
  await s.editReady();
  await t.shot(s, 'erase_pen_rect');
  // Thần kỳ: tô sơ qua một đoạn nét bút xanh -> xoá cả nét
  await s.tap('Thần kỳ');
  await s.drag([P(0.16, 0.885), P(0.24, 0.93)]);
  await s.editReady();
  // Xóa văn bản: tô lên chữ trong bảng, đường kẻ phải còn
  await s.tap('Xóa văn bản');
  await s.drag([P(0.17, 0.554), P(0.33, 0.554)]);
  await s.editReady();
  // Viết tay: một chạm xoá nét bút màu còn lại trên cả trang
  await s.tap('Viết tay');
  await s.editReady();
  check((await ops()).join() === '0,1,2,3,4', 'Danh sách thao tác xoá: ' + (await ops()).join());
  await t.shot(s, 'erase_all');
  // hoàn tác rồi làm lại bước cuối
  const shown = () => s.measure('Trang đang xóa', [{ box: R.SCRIBBLE_TOP, kind: 'blue' }, { box: R.STAMP, kind: 'red' }]);
  const a = await shown();
  await s.tap('Hoàn tác');
  await s.editReady();
  const b = await shown();
  check((await ops()).join() === '0,1,2,3' && b[0] > 0.01 && a[0] < 0.003, 'Hoàn tác không trả lại nét bút xanh (' + a[0].toFixed(4) + ' -> ' + b[0].toFixed(4) + ')');
  await s.tap('Làm lại');
  await s.editReady();
  const c = await shown();
  check((await ops()).join() === '0,1,2,3,4' && c[0] < 0.003, 'Làm lại không xoá lại nét bút xanh (' + c[0].toFixed(4) + ')');
  check(await sc.getByRole('button', { name: 'Làm lại' }).isDisabled(), 'Làm lại hết rồi mà nút vẫn bật');
  // So sánh: nhấn giữ thấy trang chưa xoá (con dấu hiện lại), nhả ra về ảnh đã xoá
  const pill = sc.getByRole('button', { name: 'So sánh với ảnh chưa xóa (nhấn giữ)' });
  const pb = await pill.boundingBox();
  await s.tapReady();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.waitForFunction(() => {
    const cv = document.querySelector('section.screen:not([aria-hidden="true"]) canvas[aria-label="Trang đang xóa"]');
    const w = cv.width, h = cv.height;
    const px = cv.getContext('2d').getImageData(Math.floor(w * 0.65), Math.floor(h * 0.85), Math.floor(w * 0.16), Math.floor(h * 0.115)).data;
    let n = 0;
    for (let o = 0; o < px.length; o += 4) if (px[o] > 140 && px[o + 1] < 115 && px[o + 2] < 115) n++;
    return n / (px.length / 4) > 0.03;
  }, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Nhấn giữ "So sánh" không hiện trang chưa xoá');
  });
  await page.mouse.up();
  await sleep(200);
  check((await shown())[1] < 0.003, 'Nhả "So sánh" không về ảnh đã xoá');
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  const kinds = JSON.parse(d.pages[0].erase).map((o) => o.k);
  check(kinds.join() === '0,1,2,3,4' && d.pages[0].out !== out0, 'Thao tác xoá đã lưu: ' + kinds.join());
  const m1 = await s.measure(0, [...before, { box: R.ROW9_LINE, kind: 'dark' }]);
  const rules = [['chữ "NGƯỜI LẬP" (Bút)', 0.03, 0.01], ['con dấu (Hình chữ nhật)', 0.03, 0.003], ['nét bút xanh dưới (Thần kỳ)', 0.01, 0.002],
    ['chữ trong bảng (Xóa văn bản)', 0.05, 0.02], ['nét bút xanh trên (Viết tay)', 0.01, 0.003]];
  rules.forEach(([label, need, max], i) => {
    t.log('xoá ' + label + ': ' + m0[i].toFixed(4) + ' -> ' + m1[i].toFixed(4));
    check(m0[i] >= need, 'Ảnh thử thiếu ' + label + ' ở vị trí mong đợi (' + m0[i].toFixed(4) + ')');
    check(m1[i] <= max, 'Chưa xoá được ' + label + ' (' + m0[i].toFixed(4) + ' -> ' + m1[i].toFixed(4) + ')');
  });
  check(m1[5] >= 0.06, 'Xóa văn bản làm mất đường kẻ bảng (' + m1[5].toFixed(3) + ')');
  await t.shot(s, 'erase_applied');
  // mở lại: các thao tác cũ được nạp; hoàn tác rồi ✕ (và nút Quay lại của trình duyệt) thì không đổi gì
  const out1 = d.pages[0].out;
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  check((await ops()).join() === '0,1,2,3,4', 'Mở lại Xóa thông minh không nạp các thao tác cũ');
  await s.tap('Hoàn tác');
  await s.editReady();
  await s.discard();
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].out === out1 && JSON.parse(d.pages[0].erase).length === 5, 'Bấm ✕ ở Xóa thông minh vẫn làm đổi trang');
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  await s.tap('Hoàn tác');
  await s.editReady();
  await s.back();
  await s.tap('Bỏ thay đổi', { scope: await s.waitDialog('Bỏ các thay đổi?') });
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].out === out1 && JSON.parse(d.pages[0].erase).length === 5, 'Nút Quay lại ở Xóa thông minh vẫn làm đổi trang');
  // hoàn tác hết rồi áp dụng: trang về như chưa xoá
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  for (let i = 0; i < 5; i++) {
    await s.tap('Hoàn tác');
    await s.editReady();
  }
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].erase == null && d.pages[0].out === out0, 'Hoàn tác hết rồi áp dụng không trả trang về ảnh ban đầu');
});

step('Đánh dấu (Brush, Khảm, Thêm văn bản, hình mờ, Ký tên + kéo / co giãn / xoá mục; hoàn tác; cắt lại + xoay sau khi đánh dấu)', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.importToEditor([t.img('edit_page.jpg')]);
  const out0 = d.pages[0].out;
  await s.tap('Brush');
  let sc = await s.screen('Đánh dấu');
  await s.editReady();
  let P = await s.mapper();
  const marks = () => page.evaluate(() => window.__qtl.topScreen().debug.marks().map((m) => ({ ...m })));
  await s.drag([P(0.2, 0.03), P(0.6, 0.03)]);
  await s.tap('Màu đỏ');
  await s.tap('Nét lớn');
  await s.drag([P(0.2, 0.108), P(0.6, 0.108)]);
  await s.tap('Khảm');
  await s.drag([P(0.2, 0.45), P(0.7, 0.45)]);
  await t.shot(s, 'markup_brush_mosaic');
  // Thêm văn bản (có dấu tiếng Việt, hai dòng): trang chưa có chữ nào nên chọn công cụ là hỏi nội dung ngay
  await s.tap('Thêm văn bản');
  let dlg = await s.waitDialog('Thêm văn bản');
  await dlg.locator('textarea, input').first().fill('Đã kiểm tra\nngày 24/12');
  await s.tap('OK', { scope: dlg });
  await s.noDialog();
  // Hình mờ
  await s.tap('Thêm hình mờ');
  dlg = await s.waitDialog('Nội dung hình mờ');
  await dlg.locator('textarea, input').first().fill('MẬT');
  await s.tap('OK', { scope: dlg });
  await s.noDialog();
  await t.shot(s, 'markup_text_watermark');
  // Ký tên: chưa có chữ ký nào -> bảng ký tự mở
  await s.tap('Ký tên');
  const pad = page.locator('.pad-layer');
  await pad.getByText('Ký vào khung bên dưới').waitFor({ timeout: 5000 }).catch(() => {
    throw new Fail('Chưa có chữ ký nào mà chọn "Ký tên" không mở bảng ký');
  });
  await s.tap(pad.getByRole('button', { name: 'Lưu chữ ký' })).catch(() => {});
  check(await pad.isVisible(), 'Bảng ký đóng dù chưa ký gì');
  await s.tap(pad.getByRole('button', { name: 'Mực xanh' }));
  const cv = pad.getByLabel('Khung ký tên');
  await s.dragIn(cv, [[0.15, 0.6], [0.4, 0.3], [0.6, 0.65], [0.85, 0.35]], 8);
  await t.shot(s, 'markup_sign_pad');
  await s.tap(pad.getByRole('button', { name: 'Lưu chữ ký' }));
  await pad.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {
    throw new Fail('Bảng ký không đóng sau khi lưu chữ ký');
  });
  await page.waitForFunction(() => window.__qtl.topScreen().debug.marks().length === 6, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Lưu chữ ký xong không đặt chữ ký lên trang');
  });
  let ms = await marks();
  check(ms.map((m) => m.type).join() === '0,0,1,2,4,3', 'Danh sách đánh dấu: ' + ms.map((m) => m.type).join());
  // kéo chữ ký vừa đặt xuống góc dưới-phải
  const sg = ms[5];
  await s.drag([P(sg.x, sg.y), P(0.72, 0.9)], 10);
  ms = await marks();
  check(Math.abs(ms[5].x - 0.72) < 0.03 && Math.abs(ms[5].y - 0.9) < 0.03, 'Kéo chữ ký không tới vị trí mong đợi: (' + ms[5].x.toFixed(3) + ', ' + ms[5].y.toFixed(3) + ')');
  // co giãn bằng tay cầm góc dưới-phải: kéo ra xa tâm -> chữ ký lớn hơn (khung chọn theo chữ ký ở khung hình kế tiếp)
  await s.painted();
  const handle = await page.evaluate(() => {
    const g = document.querySelectorAll('section.screen:not([aria-hidden="true"]) svg.overlay.sel g');
    const r = g[1].getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  const size0 = ms[5].size;
  await s.drag([handle, [handle[0] + 30, handle[1] + 20]], 8);
  ms = await marks();
  check(ms[5].size > size0 * 1.1, 'Kéo tay cầm co giãn không làm chữ ký lớn hơn (' + size0.toFixed(3) + ' -> ' + ms[5].size.toFixed(3) + ')');
  await t.shot(s, 'markup_sign_moved');
  // hoàn tác (về cỡ cũ) rồi làm lại
  await s.tap('Hoàn tác');
  await page.waitForFunction((v) => Math.abs(window.__qtl.topScreen().debug.marks()[5].size - v) < 1e-6, size0, { timeout: 5000 }).catch(() => {
    throw new Fail('Hoàn tác không trả lại cỡ chữ ký');
  });
  await s.tap('Làm lại');
  await page.waitForFunction((v) => window.__qtl.topScreen().debug.marks()[5].size > v * 1.1, size0, { timeout: 5000 }).catch(() => {
    throw new Fail('Làm lại không áp lại cỡ chữ ký');
  });
  // sửa chữ: chọn công cụ Thêm văn bản, chạm vào mục chữ rồi chạm lần nữa -> hộp thoại sửa
  await s.tap('Thêm văn bản');
  const tx = (await marks())[3];
  await s.tapReady();
  await page.mouse.click(...P(tx.x, tx.y));
  await sleep(450);
  await page.mouse.click(...P(tx.x, tx.y));
  dlg = await s.waitDialog('Sửa văn bản');
  check((await dlg.locator('textarea, input').first().inputValue()) === 'Đã kiểm tra\nngày 24/12', 'Hộp thoại sửa không nạp chữ cũ');
  await dlg.locator('textarea, input').first().fill('Đã kiểm tra');
  await s.tap('OK', { scope: dlg });
  await s.noDialog();
  check((await marks())[3].text === 'Đã kiểm tra', 'Sửa chữ không được ghi lại');
  // thêm một mục chữ nữa rồi xoá bằng nút ✕ ở góc khung chọn
  await s.tap(sc.getByRole('button', { name: /Thêm chữ/ }));
  dlg = await s.waitDialog('Thêm văn bản');
  await dlg.locator('textarea, input').first().fill('xoá tôi');
  await s.tap('OK', { scope: dlg });
  await s.noDialog();
  check((await marks()).length === 7, 'Thêm mục chữ thứ hai không thành');
  await sleep(400);
  const del = await page.evaluate(() => {
    const g = document.querySelectorAll('section.screen:not([aria-hidden="true"]) svg.overlay.sel g');
    const r = g[0].getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2, getComputedStyle(g[0].ownerSVGElement).display];
  });
  check(del[2] !== 'none', 'Mục chữ vừa thêm không được chọn (không có khung chọn)');
  await s.tapReady();
  await page.mouse.click(del[0], del[1]);
  await page.waitForFunction(() => window.__qtl.topScreen().debug.marks().length === 6, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Nút ✕ ở khung chọn không xoá mục chữ');
  });
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  let saved = JSON.parse(d.pages[0].marks);
  check(saved.map((m) => m.t).join() === '0,0,1,2,4,3' && d.pages[0].out !== out0, 'Đánh dấu đã lưu: ' + saved.map((m) => m.t).join());
  check(saved[3].s === 'Đã kiểm tra' && saved[4].s === 'MẬT', 'Nội dung chữ / hình mờ sai: ' + saved[3].s + ', ' + saved[4].s);
  check(/^sg_/.test(saved[5].f), 'Thiếu file chữ ký của trang: ' + saved[5].f);
  const files = await page.evaluate(async (f) => {
    const dd = window.__qtl.topScreen().debug.doc;
    return { sign: !!(await window.__qtl.Store.getFile(dd, f)), lib: (await window.__qtl.Store.signList()).length };
  }, saved[5].f);
  check(files.sign && files.lib === 1, 'Chữ ký không được lưu vào tài liệu / thư viện');
  const [red, blueSign] = await s.measure(0, [{ box: [0.22, 0.10, 0.58, 0.116], kind: 'red' }, { box: [0.55, 0.8, 0.9, 0.99], kind: 'blue' }]);
  check(red >= 0.5, 'Ảnh kết quả không có nét brush đỏ (' + red.toFixed(3) + ')');
  check(blueSign > 0.002, 'Ảnh kết quả không có chữ ký mực xanh ở góc dưới-phải (' + blueSign.toFixed(4) + ')');
  await t.shot(s, 'markup_applied');
  // cắt lại sau khi đánh dấu: các đánh dấu đi theo vùng cắt mới (không mất, không lỗi)
  const out1 = d.pages[0].out;
  await s.tap('Cắt');
  await s.screen('Cắt trang');
  await s.tap(page.getByRole('radio', { name: 'Tự động cắt' }));
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  check(d.pages[0].out !== out1 && JSON.parse(d.pages[0].marks).map((m) => m.t).join() === '0,0,1,2,4,3', 'Cắt lại làm mất đánh dấu');
  const out2 = d.pages[0].out;
  await s.tap('Bên trái');
  d = await s.idle(180000);
  check(d.pages[0].rot === 270 && d.pages[0].out !== out2, 'Xoay trang đã đánh dấu không dựng lại ảnh');
  // trang đã xoay: chữ ký chọn từ thư viện nằm thẳng theo chiều đang hiển thị (góc 90 trong hệ ảnh chưa xoay)
  await s.tap('Ký tên');
  sc = await s.screen('Đánh dấu');
  await s.editReady(120000);
  check(!(await page.locator('.pad-layer').isVisible()), 'Đã có chữ ký trong thư viện mà vẫn tự mở bảng ký');
  await s.tap('Chữ ký 1');
  await page.waitForFunction(() => window.__qtl.topScreen().debug.marks().length === 7, null, { timeout: 10000 });
  await t.shot(s, 'markup_sign_rotated');
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(180000);
  saved = JSON.parse(d.pages[0].marks);
  check(saved.length === 7 && saved[6].t === 3 && saved[6].a === 90, 'Chữ ký trên trang đã xoay sai góc: ' + JSON.stringify({ t: saved[6] && saved[6].t, a: saved[6] && saved[6].a }));
  d = await s.finishToDocument();
  check(!d.draft && JSON.parse(d.pages[0].marks).length === 7, 'Tài liệu lưu thiếu đánh dấu');
});

// ================================================================== tiêu đề trang, cắt dán, quản lý tài liệu

step('Tiêu đề trang (dòng chữ lề trên + số trang, tự đánh lại khi xoá trang) + Cắt dán (ghép trang lên tờ A4)', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.importToEditor([t.img('doc_2_dark.jpg'), t.img('doc_3_gray.jpg'), t.img('doc_6_clutter.jpg')], { timeout: 180000 });
  check(d.pages.length === 3, 'Nhập 3 ảnh được ' + d.pages.length + ' trang');
  const before = d.pages.map((p) => p.out);
  const bands = [{ box: [0.42, 0.008, 0.58, 0.034], kind: 'dark' }, { box: [0.45, 0.966, 0.55, 0.992], kind: 'dark' }];
  const b0 = await s.measure(0, bands);
  await s.tap('Tiêu đề trang');
  let dlg = await s.waitDialog('Tiêu đề trang');
  check(!(await dlg.getByRole('button', { name: 'Gỡ bỏ' }).count()), 'Chưa có tiêu đề mà đã có nút Gỡ bỏ');
  await dlg.getByLabel('Tiêu đề trang').fill('BB_2026');
  await s.tap(dlg.getByRole('checkbox', { name: 'Đánh số trang ở lề dưới (1/3)' }));
  await t.shot(s, 'header_dialog');
  await s.tap('Áp dụng', { scope: dlg });
  await s.toast('Đã áp dụng tiêu đề trang cho 3 trang');
  d = await s.idle(180000);
  check(d.pages.map((p) => p.hdr).join('|') === 'BB_2026\n1/3|BB_2026\n2/3|BB_2026\n3/3', 'Tiêu đề từng trang: ' + JSON.stringify(d.pages.map((p) => p.hdr)));
  check(d.pages.every((p, i) => p.out !== before[i]), 'Áp tiêu đề mà có trang không được dựng lại');
  check(d.header && d.header.text === 'BB_2026' && d.header.pageNum === true, 'Tiêu đề trang lưu sai: ' + JSON.stringify(d.header));
  const b1 = await s.measure(0, bands);
  t.log('tiêu đề lề trên ' + b0[0].toFixed(3) + ' -> ' + b1[0].toFixed(3) + ', số trang lề dưới ' + b0[1].toFixed(3) + ' -> ' + b1[1].toFixed(3));
  check(b1[0] - b0[0] >= 0.02 && b1[1] - b0[1] >= 0.01, 'Ảnh kết quả không có tiêu đề / số trang');
  await t.shot(s, 'header_applied');
  // xoá trang đang xem: 2 trang còn lại được đánh số lại 1/2, 2/2
  const olds = new Set(d.pages.map((p) => p.out));
  await s.tap('Xoá trang');
  dlg = await s.waitDialog('Xoá trang này?');
  await s.tap('Xoá', { scope: dlg });
  await page.waitForFunction(() => window.__qtl.topScreen().debug.doc.pages.length === 2, null, { timeout: 10000 });
  // (trang bị gỡ khỏi tài liệu trước, số trang của các trang còn lại được đánh lại ngay sau khi ghi xong: chờ tới lúc đó)
  await page.waitForFunction(() => window.__qtl.topScreen().debug.doc.pages.every((p, i) => p.hdr === 'BB_2026\n' + (i + 1) + '/2'), null, { timeout: 30000 }).catch(() => {});
  d = await s.idle(180000);
  check(d.pages.map((p) => p.hdr).join('|') === 'BB_2026\n1/2|BB_2026\n2/2' && d.pages.every((p) => !olds.has(p.out)), 'Xoá trang không đánh lại số trang: ' + JSON.stringify(d.pages.map((p) => p.hdr)));
  // Cắt dán: ghép 2 trang lên một tờ A4 -> tài liệu mới
  const n0 = await page.evaluate(async () => (await window.__qtl.Store.list()).length);
  await s.tap('Cắt dán');
  dlg = await s.waitDialog('Cắt dán: ghép 2 trang lên tờ A4');
  await t.shot(s, 'collage_menu');
  await s.menuItem('2 trang mỗi tờ');
  await s.toast('Đã tạo tài liệu ghép', 60000);
  await s.screen('Tài liệu', 60000);
  const cd = await s.idle();
  check(cd.id !== d.id && cd.pages.length === 1 && !cd.draft && / - ghép$/.test(cd.title), 'Tài liệu ghép sai: ' + cd.title + ', ' + cd.pages.length + ' trang');
  const sheet = await s.pageStats(0);
  check(sheet.w === 3508 && sheet.h === 2480, 'Ghép 2 trang dọc phải cho tờ A4 ngang 3508 x 2480, đang là ' + sheet.w + ' x ' + sheet.h);
  const cells = await s.measure(0, [{ box: [0.08, 0.2, 0.45, 0.8], kind: 'dark' }, { box: [0.55, 0.2, 0.92, 0.8], kind: 'dark' }]);
  check(cells[0] >= 0.005 && cells[1] >= 0.005, 'Tờ ghép trống ở ô ' + (cells[0] < 0.005 ? 'trái' : 'phải'));
  check((await page.evaluate(async () => (await window.__qtl.Store.list()).length)) === n0 + 1, 'Cắt dán không tạo đúng một tài liệu mới');
  await t.shot(s, 'collage_document');
  await s.tap('Quay lại');
  await s.screen('Chỉnh sửa');
  // gỡ tiêu đề
  await s.tap('Tiêu đề trang');
  dlg = await s.waitDialog('Tiêu đề trang');
  check((await dlg.getByLabel('Tiêu đề trang').inputValue()) === 'BB_2026', 'Hộp thoại tiêu đề không nạp dòng chữ đã lưu');
  await s.tap('Gỡ bỏ', { scope: dlg });
  await s.toast('Đã gỡ tiêu đề trang');
  d = await s.idle(180000);
  check(d.pages.every((p) => p.hdr == null) && !d.header, 'Gỡ tiêu đề không xoá tiêu đề của các trang');
  d = await s.finishToDocument();
  check(!d.draft && d.pages.length === 2, 'Tài liệu lưu sai sau Tiêu đề trang / Cắt dán');
});

step('Thêm trang (một ảnh qua màn hình cắt, nhiều ảnh vào thẳng), chuyển trang, bộ lọc cho mọi trang, xoá trang', async (t) => {
  const s = await t.open();
  const page = s.page;
  let d = await s.makeDocument([t.img('doc_1_wood.jpg')]);
  const pages = () => page.evaluate(() => window.__qtl.topScreen().debug.doc.pages.length);
  // thêm một ảnh: qua màn hình cắt
  await s.tap('Thêm');
  const menu = await s.waitDialog('Thêm trang');
  check((await menu.locator('button.item').allTextContents()).join('|') === 'Chụp ảnh|Chọn ảnh từ máy', 'Thực đơn Thêm trang sai');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [t.img('doc_4_beige.jpg')]);
  await s.screen('Cắt trang', 60000);
  await s.tap('Tiếp tục');
  await s.screen('Tài liệu');
  d = await s.idle();
  check(d.pages.length === 2, 'Thêm một ảnh: tài liệu có ' + d.pages.length + ' trang');
  // thêm rồi bỏ ở màn hình cắt (nút Quay lại của trình duyệt): không thêm trang
  await s.tap('Thêm');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [t.img('doc_5_blue.jpg')]);
  await s.screen('Cắt trang', 60000);
  await s.back();
  await s.screen('Tài liệu');
  await page.waitForFunction(() => window.__qtl.topScreen().debug.doc.pages.length === 2, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Bỏ ảnh ở màn hình cắt mà trang vẫn được thêm');
  });
  // "Chụp ảnh" (máy ảnh của hệ thống) + "Chụp lại" ở màn hình cắt: ảnh mới thay ảnh cũ
  await s.tap('Thêm');
  await s.pick(() => s.menuItem('Chụp ảnh'), [t.img('doc_5_blue.jpg')]);
  let sc = await s.screen('Cắt trang', 60000);
  const q1 = await page.evaluate(() => window.__qtl.topScreen().debug.quad());
  await s.pick(() => s.tap('Chụp lại', { scope: sc }), [t.img('doc_2_dark.jpg')]);
  await page.waitForFunction((old) => {
    const top = window.__qtl.topScreen();
    return top && top.debug && top.debug.quad && top.debug.quad().join() !== old;
  }, q1.join(), { timeout: 60000 }).catch(() => {
    throw new Fail('"Chụp lại" không thay ảnh ở màn hình cắt');
  });
  sc = await s.screen('Cắt trang');
  await s.tap('Tiếp tục');
  await s.screen('Tài liệu');
  d = await s.idle();
  check(d.pages.length === 3, 'Sau "Chụp ảnh" + "Chụp lại" tài liệu có ' + d.pages.length + ' trang (cần 3)');
  // thêm hai ảnh một lúc: vào thẳng tài liệu
  await s.tap('Thêm');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [t.img('doc_5_blue.jpg'), t.img('doc_3_gray.jpg')]);
  await page.waitForFunction(() => window.__qtl.topScreen() && window.__qtl.topScreen().debug && window.__qtl.topScreen().debug.doc.pages.length === 5, null, { timeout: 90000 }).catch(() => {
    throw new Fail('Thêm hai ảnh một lúc không được 5 trang');
  });
  d = await s.idle();
  const cards = page.locator('section[aria-label="Tài liệu"] .page-card');
  check((await cards.count()) === 5, 'Màn hình tài liệu có ' + (await cards.count()) + ' thẻ trang');
  check((await cards.nth(4).locator('.badge').textContent()) === '5/5', 'Nhãn thẻ trang cuối: ' + (await cards.nth(4).locator('.badge').textContent()));
  await t.shot(s, 'document_5_pages');
  // chạm thẻ trang 3 -> trình chỉnh sửa mở đúng trang đó
  await s.tap(page.locator('.page-card[aria-label="Trang 3"]'));
  const ed = await s.screen('Chỉnh sửa');
  const ind = ed.locator('.pager span');
  check((await ind.textContent()) === '3/5', 'Mở trang 3 mà chỉ số trang là ' + (await ind.textContent()));
  await s.tap('Trang sau');
  await s.tap('Trang sau');
  check((await ind.textContent()) === '5/5' && (await ed.getByRole('button', { name: 'Trang sau' }).isDisabled()), 'Tới trang cuối: ' + (await ind.textContent()));
  await s.tap('Trang trước');
  check((await ind.textContent()) === '4/5', 'Trang trước: ' + (await ind.textContent()));
  // vuốt ngang trên trang để chuyển trang
  const stage = await ed.locator('.stage').boundingBox();
  const cy = stage.y + stage.height / 2;
  await s.drag([[stage.x + stage.width * 0.8, cy], [stage.x + stage.width * 0.2, cy]], 8);
  await page.waitForFunction(() => window.__qtl.topScreen().debug.index() === 4, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Vuốt sang trái không sang trang sau');
  });
  await s.drag([[stage.x + stage.width * 0.2, cy], [stage.x + stage.width * 0.8, cy]], 8);
  await page.waitForFunction(() => window.__qtl.topScreen().debug.index() === 3, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Vuốt sang phải không về trang trước');
  });
  // bộ lọc cho tất cả trang
  await s.tap('Bộ lọc');
  await s.tap(page.getByRole('checkbox', { name: 'Áp dụng cho tất cả trang' }));
  await s.tap(filterItem(s, 'Đen trắng'));
  d = await s.idle(240000);
  check(d.pages.every((p) => p.filter === F.BW), 'Áp bộ lọc cho mọi trang: ' + d.pages.map((p) => p.filter).join());
  await s.tap('Đóng bộ lọc');
  // xoá trang đang xem (trang 4): Hủy thì còn nguyên
  const id4 = d.pages[3].id;
  await s.tap('Xoá trang');
  await s.tap('Hủy', { scope: await s.waitDialog('Xoá trang này?') });
  await s.noDialog();
  check((await pages()) === 5, 'Bấm Hủy mà trang vẫn bị xoá');
  await s.tap('Xoá trang');
  await s.tap('Xoá', { scope: await s.waitDialog('Xoá trang này?') });
  await page.waitForFunction(() => window.__qtl.topScreen().debug.doc.pages.length === 4, null, { timeout: 10000 });
  // (trang bị gỡ khỏi tài liệu trước; màn hình vẽ lại sau khi việc xoá ghi xong vào kho: chờ chỉ số trang đổi)
  await ind.filter({ hasText: '4/4' }).waitFor({ timeout: 10000 }).catch(() => {});
  d = await s.idle();
  check(!d.pages.some((p) => p.id === id4) && (await ind.textContent()) === '4/4', 'Xoá trang 4: còn ' + d.pages.length + ' trang, chỉ số ' + (await ind.textContent()));
  // file của trang đã xoá không còn trong kho
  const left = await page.evaluate(async (id) => {
    const dd = window.__qtl.topScreen().debug.doc;
    const db = await window.__qtl.Store.db();
    const keys = await new Promise((res, rej) => {
      const rq = db.transaction('files').objectStore('files').getAllKeys();
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    return keys.filter((k) => String(k).includes(dd.id) && String(k).includes(id)).length;
  }, id4);
  check(left === 0, 'Xoá trang mà còn ' + left + ' file của trang đó trong kho');
  await s.tap('Quay lại');
  await s.screen('Tài liệu');
  await page.waitForFunction(() => document.querySelectorAll('section[aria-label="Tài liệu"] .page-card').length === 4, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Màn hình tài liệu không cập nhật sau khi xoá trang');
  });
  // xoá hết trang trong trình chỉnh sửa: tài liệu bị xoá, về trang chủ
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  for (let i = 0; i < 4; i++) {
    await s.tap('Xoá trang');
    await s.tap('Xoá', { scope: await s.waitDialog('Xoá trang này?') });
    await s.noDialog();
    await sleep(300);
  }
  await s.screen('Quét tài liệu');
  await page.getByText('Chưa có tài liệu nào').waitFor({ timeout: 10000 }).catch(() => {
    throw new Fail('Xoá hết trang mà tài liệu vẫn còn trong danh sách');
  });
});

step('Đổi tên, danh sách, tìm kiếm không dấu, tên dài / ký tự lạ, xoá tài liệu', async (t) => {
  const s = await t.open();
  const page = s.page;
  const rename = async (to) => {
    const dlg = await s.waitDialog('Đổi tên tài liệu');
    await dlg.getByLabel('Đổi tên tài liệu').fill(to);
    await s.tap('Đổi tên', { scope: dlg });
    await s.noDialog();
  };
  // 1: đổi tên ở màn hình tài liệu (nút bút chì)
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  await s.tap('Đổi tên');
  await rename('Biên bản bàn giao');
  // (tên mới hiện lên sau khi ghi xong vào kho)
  const docTitle = page.locator('section[aria-label="Tài liệu"] .topbar .title');
  await page.waitForFunction(() => document.querySelector('section[aria-label="Tài liệu"] .topbar .title').textContent === 'Biên bản bàn giao', null, { timeout: 5000 }).catch(() => {});
  check((await docTitle.textContent()) === 'Biên bản bàn giao', 'Tiêu đề màn hình tài liệu không đổi theo tên mới: "' + (await docTitle.textContent()) + '"');
  await s.home();
  // 2: đổi tên trong trình chỉnh sửa (chạm vào tên)
  await s.importToEditor([t.img('doc_4_beige.jpg')]);
  await s.tap('Đổi tên tài liệu');
  await rename('Hợp đồng thuê nhà 2026');
  await s.finishToDocument();
  check((await s.doc()).title === 'Hợp đồng thuê nhà 2026', 'Đổi tên trong trình chỉnh sửa không được lưu');
  await s.home();
  // 3: tên dài có ký tự không dùng được trong tên file, đổi từ thực đơn ở trang chủ
  await s.makeDocument([t.img('doc_5_blue.jpg')]);
  await s.home();
  const rows = page.locator('.doc-list .doc-row');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 3, null, { timeout: 10000 });
  const odd = 'Hoá đơn / tháng 12: "điện + nước" <bản nháp>?*| ' + 'rất dài '.repeat(14) + '🙂';
  await s.tap(page.locator('.doc-list [role=listitem]').first().getByRole('button', { name: 'Tùy chọn tài liệu' }));
  await s.menuItem('Đổi tên');
  await rename(odd);
  await page.locator('.doc-row .name', { hasText: 'Hoá đơn / tháng 12' }).waitFor({ timeout: 10000 });
  const titles = await page.locator('.doc-row .name').allTextContents();
  check(titles.length === 3 && titles[0].startsWith('Hoá đơn / tháng 12') && titles[1] === 'Hợp đồng thuê nhà 2026' && titles[2] === 'Biên bản bàn giao', 'Danh sách (mới nhất trước): ' + titles.join(' | '));
  check((await page.locator('.section-head .count').textContent()) === '3 tài liệu', 'Số tài liệu ở trang chủ sai');
  // dòng tên dài không làm vỡ bố cục: không tràn ngang
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(over <= 0, 'Tên dài làm trang tràn ngang ' + over + ' điểm');
  await t.shot(s, 'home_three_docs');
  // tìm kiếm không phân biệt dấu / hoa thường
  const search = page.getByLabel('Tìm kiếm');
  await search.fill('bien ban');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 1, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Tìm "bien ban" không ra đúng 1 tài liệu');
  });
  check((await rows.first().locator('.name').textContent()) === 'Biên bản bàn giao', 'Tìm "bien ban" ra sai tài liệu');
  await search.fill('HỢP ĐỒNG');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 1 && document.querySelector('.doc-row .name').textContent.startsWith('Hợp'), null, { timeout: 5000 });
  await search.fill('dien + nuoc');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 1 && document.querySelector('.doc-row .name').textContent.startsWith('Hoá'), null, { timeout: 5000 });
  await search.fill('khongcotailieunao');
  await page.getByText('Không tìm thấy kết quả cho “khongcotailieunao”').waitFor({ timeout: 5000 });
  await t.shot(s, 'home_search_empty');
  await search.fill('');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 3, null, { timeout: 5000 });
  // xuất PDF của tài liệu tên lạ: tên file an toàn
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  await s.idle();
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('names'));
  check(!/[\\/:*?"<>|]/.test(pdf.name) && pdf.name.endsWith('.pdf') && pdf.name.length <= 84 && pdf.name.startsWith('Hoá đơn tháng 12 điện + nước bản nháp'), 'Tên file PDF của tài liệu tên lạ: ' + pdf.name);
  check(readPdf(pdf.bytes).pages === 1, 'PDF của tài liệu tên lạ hỏng');
  await s.home();
  // xoá từ thực đơn ở trang chủ: Hủy thì còn, Xoá thì mất cả file
  const id = await page.evaluate(async () => (await window.__qtl.Store.list())[0].id);
  await s.tap(page.locator('.doc-list [role=listitem]').first().getByRole('button', { name: 'Tùy chọn tài liệu' }));
  await s.menuItem('Xoá');
  let dlg = await s.waitDialog('Xoá tài liệu?');
  check((await dlg.textContent()).includes('sẽ bị xoá vĩnh viễn'), 'Hộp thoại xoá thiếu lời cảnh báo');
  await s.tap('Hủy', { scope: dlg });
  await s.noDialog();
  check((await rows.count()) === 3, 'Bấm Hủy mà tài liệu vẫn bị xoá');
  await s.tap(page.locator('.doc-list [role=listitem]').first().getByRole('button', { name: 'Tùy chọn tài liệu' }));
  await s.menuItem('Xoá');
  await s.tap('Xoá', { scope: await s.waitDialog('Xoá tài liệu?') });
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 2, null, { timeout: 10000 });
  const left = await page.evaluate(async (docId) => {
    const db = await window.__qtl.Store.db();
    const keys = await new Promise((res, rej) => {
      const rq = db.transaction('files').objectStore('files').getAllKeys();
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    return keys.filter((k) => String(k).includes(docId)).length;
  }, id);
  check(left === 0, 'Xoá tài liệu mà còn ' + left + ' file của nó trong kho');
  // xoá từ màn hình tài liệu
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  await s.tap('Tùy chọn khác');
  await s.menuItem('Xoá tài liệu');
  await s.tap('Xoá', { scope: await s.waitDialog('Xoá tài liệu?') });
  await s.screen('Quét tài liệu');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 1, null, { timeout: 10000 });
  check((await page.locator('.section-head .count').textContent()) === '1 tài liệu', 'Số tài liệu sau khi xoá sai');
  // tải lại trang: danh sách giữ nguyên
  await page.reload();
  await s.ready();
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 1, null, { timeout: 10000 });
  check((await rows.first().locator('.name').textContent()) === 'Biên bản bàn giao', 'Sau khi tải lại danh sách sai');
});

step('Quét (máy ảnh hệ thống), Hàng loạt (chụp tiếp nhiều trang), nhập nhiều ảnh một lúc', async (t) => {
  const s = await t.open();
  const page = s.page;
  // Quét: nút tròn + ô "Quét" đều mở máy ảnh (thuộc tính capture), một ảnh -> màn hình cắt
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), s.tap('Quét tài liệu')]);
  const attrs = await fc.element().evaluate((e) => ({ accept: e.accept, capture: e.getAttribute('capture'), multiple: e.multiple }));
  check(attrs.accept === 'image/*' && attrs.capture === 'environment' && !attrs.multiple, 'Nút quét phải mở máy ảnh sau: ' + JSON.stringify(attrs));
  await fc.setFiles([t.img('doc_1_wood.jpg')]);
  const sc = await s.screen('Cắt trang', 60000);
  check(await sc.getByRole('button', { name: 'Chụp lại' }).isVisible(), 'Màn hình cắt của ảnh mới chụp phải có nút Chụp lại');
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await s.finishToDocument();
  await s.home();
  // người dùng đóng máy ảnh không chụp: không có gì xảy ra, bấm lại vẫn chạy
  const [fc0] = await Promise.all([page.waitForEvent('filechooser'), s.tap('Quét')]);
  await fc0.setFiles([]);
  await sleep(500);
  check((await s.top()) === 'Quét tài liệu' && (await s.dialogLabel()) === null, 'Đóng máy ảnh không chụp mà giao diện đổi');
  // Hàng loạt: chụp 3 trang liên tiếp
  await s.pick(() => s.tap('Hàng loạt'), [t.img('doc_4_beige.jpg')]);
  let dlg = await s.waitDialog('Hàng loạt', 60000);
  check((await dlg.locator('h3').textContent()) === 'Đã chụp 1 trang', 'Hàng loạt sau ảnh đầu: ' + (await dlg.locator('h3').textContent()));
  await t.shot(s, 'batch_dialog');
  await s.pick(() => s.tap('Chụp tiếp', { scope: dlg }), [t.img('doc_5_blue.jpg')]);
  await page.locator('.modal-layer .dialog[aria-label="Hàng loạt"] h3', { hasText: 'Đã chụp 2 trang' }).waitFor({ timeout: 60000 });
  dlg = await s.waitDialog('Hàng loạt');
  // bấm "Chụp tiếp" rồi đóng máy ảnh không chụp: vẫn hỏi lại, không mất trang
  const [fc1] = await Promise.all([page.waitForEvent('filechooser'), s.tap('Chụp tiếp', { scope: dlg })]);
  await fc1.setFiles([]);
  await page.locator('.modal-layer .dialog[aria-label="Hàng loạt"] h3', { hasText: 'Đã chụp 2 trang' }).waitFor({ timeout: 20000 }).catch(() => {
    throw new Fail('Hàng loạt: đóng máy ảnh không chụp thì mất hộp thoại "Đã chụp 2 trang"');
  });
  dlg = await s.waitDialog('Hàng loạt');
  await s.pick(() => s.tap('Chụp tiếp', { scope: dlg }), [t.img('doc_2_dark.jpg')]);
  await page.locator('.modal-layer .dialog[aria-label="Hàng loạt"] h3', { hasText: 'Đã chụp 3 trang' }).waitFor({ timeout: 60000 });
  dlg = await s.waitDialog('Hàng loạt');
  await s.tap('Xong', { scope: dlg });
  await s.screen('Chỉnh sửa', 60000);
  let d = await s.idle(180000);
  check(d.pages.length === 3 && d.draft, 'Hàng loạt: tài liệu có ' + d.pages.length + ' trang');
  d = await s.finishToDocument();
  check(d.pages.length === 3 && !d.draft, 'Hàng loạt: lưu sai');
  await s.home();
  // nhập 6 ảnh một lúc: vào thẳng trình chỉnh sửa, đúng thứ tự chọn
  const six = ['doc_1_wood.jpg', 'doc_2_dark.jpg', 'doc_3_gray.jpg', 'doc_4_beige.jpg', 'doc_5_blue.jpg', 'doc_6_clutter.jpg'].map((n) => t.img(n));
  const t0 = Date.now();
  d = await s.importToEditor(six, { timeout: 240000 });
  check(d.pages.length === 6 && d.pages.every((p) => p.current && p.auto), 'Nhập 6 ảnh được ' + d.pages.length + ' trang');
  const gt = GT(t);
  const errs = [];
  ['doc_1_wood.jpg', 'doc_2_dark.jpg', 'doc_3_gray.jpg', 'doc_4_beige.jpg', 'doc_5_blue.jpg', 'doc_6_clutter.jpg'].forEach((n, i) => errs.push(quadError(d.pages[i].quad, gt[n], 1200, 1600)));
  t.note('Nhập 6 ảnh (' + t.browser + '): ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s; lệch mép lớn nhất ' + (Math.max(...errs) * 100).toFixed(2) + '% đường chéo');
  check(Math.max(...errs) < 0.015, 'Nhập nhiều ảnh: trang ' + (errs.indexOf(Math.max(...errs)) + 1) + ' lệch mép ' + (Math.max(...errs) * 100).toFixed(2) + '% (sai thứ tự hoặc tìm mép sai)');
  d = await s.finishToDocument();
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('multi'));
  check(readPdf(pdf.bytes).pages === 6, 'PDF của tài liệu 6 trang có ' + readPdf(pdf.bytes).pages + ' trang');
  await s.home();
  check((await page.locator('.doc-list .doc-row').count()) === 3, 'Trang chủ phải có 3 tài liệu');
  check((await page.locator('.doc-list .doc-row .meta').first().textContent()).trim().endsWith('▢ 6'), 'Số trang ghi ở danh sách sai: ' + (await page.locator('.doc-list .doc-row .meta').first().textContent()));
});

// ================================================================== độ bền

/** Số tài liệu trong kho (kể cả bản nháp). */
const docCount = (s) => s.page.evaluate(async () => {
  const db = await window.__qtl.Store.db();
  return new Promise((res, rej) => {
    const rq = db.transaction('docs').objectStore('docs').count();
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
});
const noToast = (s) => s.page.locator('.toast').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});

step('Chạm đúp không mở trùng màn hình / hộp thoại, không xuất hai lần', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.makeDocument([t.img('doc_1_wood.jpg'), t.img('doc_4_beige.jpg')]);
  await s.home();
  /** Chạm đúp (hai cú bấm cách nhau ~50 ms) vào một nút. */
  const dbl = async (target, scope) => {
    const l = s.loc(target, scope).first();
    await l.waitFor({ state: 'visible', timeout: 15000 });
    await s.tapReady();
    await l.dblclick({ delay: 25 });
  };
  const layers = () => page.locator('.modal-layer').count();
  // hàng tài liệu ở trang chủ: chỉ mở MỘT màn hình tài liệu
  await dbl(page.locator('.doc-list .doc-row').first());
  await s.screen('Tài liệu');
  await sleep(700);
  check((await s.screenCount()) === 2 && (await layers()) === 0, 'Chạm đúp hàng tài liệu: ' + (await s.screenCount()) + ' màn hình, ' + (await layers()) + ' hộp thoại');
  // "Sửa": một trình chỉnh sửa
  await dbl('Sửa');
  await s.screen('Chỉnh sửa');
  await sleep(700);
  check((await s.screenCount()) === 3 && (await layers()) === 0, 'Chạm đúp "Sửa": ' + (await s.screenCount()) + ' màn hình, ' + (await layers()) + ' hộp thoại');
  // công cụ mở màn hình con: một màn hình
  for (const [tool, label] of [['Xóa thông minh', 'Xóa thông minh'], ['Brush', 'Đánh dấu'], ['Cắt', 'Cắt trang']]) {
    await dbl(tool);
    await s.screen(label);
    await sleep(700);
    check((await s.screenCount()) === 4 && (await layers()) === 0, 'Chạm đúp "' + tool + '": ' + (await s.screenCount()) + ' màn hình, ' + (await layers()) + ' hộp thoại');
    await s.back();
    await s.screen('Chỉnh sửa');
  }
  // nút mở hộp thoại: một hộp thoại, và cú chạm thứ hai không bấm nhầm nút trong hộp thoại vừa hiện
  await dbl('Xoá trang');
  await s.waitDialog('Xoá trang này?');
  await sleep(600);
  check((await layers()) === 1 && (await s.doc()).pages.length === 2, 'Chạm đúp "Xoá trang": ' + (await layers()) + ' hộp thoại, ' + (await s.doc()).pages.length + ' trang');
  await s.tap('Hủy', { scope: s.dialog() });
  await s.noDialog();
  await dbl('Tiêu đề trang');
  await s.waitDialog('Tiêu đề trang');
  await sleep(600);
  check((await layers()) === 1, 'Chạm đúp "Tiêu đề trang" mở ' + (await layers()) + ' hộp thoại');
  await s.tap('Hủy', { scope: s.dialog() });
  await s.noDialog();
  await dbl('Bên trái');
  let d = await s.idle();
  check(d.pages[0].rot === 270, 'Chạm đúp "Bên trái" xoay ' + ((360 - d.pages[0].rot) % 360) + ' độ (phải là 90)');
  // ✓: về màn hình tài liệu, không mở thêm gì
  await dbl('Xong');
  await s.screen('Tài liệu');
  await sleep(700);
  check((await s.screenCount()) === 2 && (await layers()) === 0, 'Chạm đúp ✓: ' + (await s.screenCount()) + ' màn hình');
  // thực đơn: một thực đơn; chạm đúp vào mục của thực đơn: một việc
  await dbl('Word');
  await s.waitDialog('Chuyển sang Word (.docx)');
  await sleep(600);
  check((await layers()) === 1, 'Chạm đúp "Word" mở ' + (await layers()) + ' lớp hộp thoại');
  await page.keyboard.press('Escape');
  await s.noDialog();
  await dbl('Chia sẻ');
  await s.waitDialog('Chia sẻ');
  await sleep(600);
  check((await layers()) === 1, 'Chạm đúp "Chia sẻ" mở ' + (await layers()) + ' lớp hộp thoại');
  await page.keyboard.press('Escape');
  await s.noDialog();
  // xuất: chạm đúp "Lưu PDF" chỉ tải MỘT file
  const n0 = s.downloads.length;
  await dbl('Lưu PDF');
  await sleep(3000);
  check(s.downloads.length - n0 === 1, 'Chạm đúp "Lưu PDF" tải về ' + (s.downloads.length - n0) + ' file');
  await noToast(s);
  // chạm đúp nút Quay lại: chỉ lùi MỘT màn hình (về trang chủ, không thoát ứng dụng)
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await dbl(page.locator('section[aria-label="Chỉnh sửa"]').getByRole('button', { name: 'Quay lại' }));
  await sleep(900);
  check((await s.top()) === 'Tài liệu' && (await s.screenCount()) === 2, 'Chạm đúp "Quay lại" lùi quá một màn hình: đang ở "' + (await s.top()) + '"');
  // "Nhập ảnh": chỉ mở MỘT bộ chọn file
  await s.home();
  let choosers = 0;
  const onChooser = () => choosers++;
  page.on('filechooser', onChooser);
  await dbl('Nhập ảnh');
  await sleep(1200);
  page.off('filechooser', onChooser);
  check(choosers === 1, 'Chạm đúp "Nhập ảnh" mở ' + choosers + ' bộ chọn file');
  check(new URL(page.url()).href === t.env.url, 'Sau các lần chạm đúp địa chỉ trang đổi thành ' + page.url());
});

step('Tệp hỏng / không phải ảnh (báo rõ, không tạo tài liệu rỗng, không treo)', async (t) => {
  const s = await t.open();
  const page = s.page;
  // Firefox tự ghi một dòng lỗi vào bảng điều khiển cho mỗi ảnh hỏng / cụt được đưa cho nó (lời của trình duyệt, không
  // phải lỗi của ứng dụng)
  s.allow(/Image corrupt or truncated/);
  for (const f of ['corrupt.jpg', 'text.jpg', 'empty.jpg', 'note.txt', 'clip.pdf']) {
    await s.pick(() => s.tap('Nhập ảnh'), [t.extra(f)]);
    await s.toast('1 ảnh không đọc được').catch(() => {
      throw new Fail('Nhập ' + f + ': không báo "ảnh không đọc được"');
    });
    await s.noDialog();
    check((await s.top()) === 'Quét tài liệu', 'Nhập ' + f + ': rời trang chủ sang "' + (await s.top()) + '"');
    check((await docCount(s)) === 0, 'Nhập ' + f + ': để lại tài liệu rỗng trong kho');
    await noToast(s);
  }
  // lẫn ảnh tốt và tệp hỏng: nhập các ảnh tốt, báo số tệp hỏng
  await s.pick(() => s.tap('Nhập ảnh'), [t.extra('corrupt.jpg'), t.img('doc_1_wood.jpg'), t.extra('text.jpg'), t.img('doc_4_beige.jpg'), t.extra('empty.jpg')]);
  await s.toast('3 ảnh không đọc được', 60000);
  await s.screen('Chỉnh sửa', 60000);
  let d = await s.idle();
  check(d.pages.length === 2, 'Lẫn ảnh tốt và tệp hỏng: được ' + d.pages.length + ' trang (cần 2)');
  await s.finishToDocument();
  // thêm trang bằng tệp hỏng: tài liệu giữ nguyên
  await noToast(s);
  await s.tap('Thêm');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [t.extra('corrupt.jpg')]);
  await s.toast('1 ảnh không đọc được');
  check((await s.top()) === 'Tài liệu' && (await s.doc()).pages.length === 2, 'Thêm tệp hỏng làm đổi tài liệu');
  // chụp lại bằng tệp hỏng trong trình chỉnh sửa: trang giữ nguyên
  await noToast(s);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  const out = d.pages[0].out;
  await s.pick(() => s.tap('Chụp lại'), [t.extra('text.jpg')]);
  await s.toast('Không đọc được ảnh');
  d = await s.idle();
  check(d.pages[0].out === out && (await s.top()) === 'Chỉnh sửa', '"Chụp lại" bằng tệp hỏng làm đổi trang');
  // chụp lại bằng ảnh tốt: trang đổi sang ảnh mới (qua màn hình cắt)
  await noToast(s);
  await s.pick(() => s.tap('Chụp lại'), [t.img('doc_5_blue.jpg')]);
  await s.screen('Cắt trang', 60000);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].out !== out && d.pages.length === 2, '"Chụp lại" bằng ảnh tốt không đổi trang');
  check(quadError(d.pages[0].quad, GT(t)['doc_5_blue.jpg'], 1200, 1600) < 0.015, '"Chụp lại": vùng cắt không theo ảnh mới');
  await s.home();
  // ảnh JPEG cụt và ảnh rất nhỏ: nhập được hay từ chối đều được, nhưng không treo và không để lại rác
  for (const f of ['truncated.jpg', 'tiny.png']) {
    await noToast(s);
    const before = await docCount(s);
    await s.pick(() => s.tap('Nhập ảnh'), [t.extra(f)]);
    await page.waitForFunction(() => window.__qtl.topScreen().el.getAttribute('aria-label') === 'Cắt trang' || !!document.querySelector('.toast'), null, { timeout: 60000 }).catch(() => {
      throw new Fail('Nhập ' + f + ': không vào màn hình cắt mà cũng không báo gì');
    });
    if ((await s.top()) === 'Cắt trang') {
      await s.tap('Tiếp tục');
      await s.screen('Chỉnh sửa');
      d = await s.idle();
      const st = await s.pageStats(0);
      check(st && st.w > 0 && st.h > 0, 'Nhập ' + f + ': không có ảnh kết quả');
      t.note('Nhập ' + f + ' (' + t.browser + '): nhận, ảnh kết quả ' + st.w + ' x ' + st.h);
      await s.finishToDocument();
      const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('odd'));
      check(readPdf(pdf.bytes).pages === 1, 'PDF của ' + f + ' hỏng');
      await s.home();
      check((await docCount(s)) === before + 1, 'Nhập ' + f + ': số tài liệu không tăng 1');
    } else {
      t.note('Nhập ' + f + ' (' + t.browser + '): từ chối (' + (await page.locator('.toast').textContent()) + ')');
      check((await docCount(s)) === before && (await s.top()) === 'Quét tài liệu', 'Nhập ' + f + ' bị từ chối mà để lại rác');
    }
  }
});

step('Định dạng ảnh (PNG, WebP, BMP, GIF), hướng EXIF, nền trong suốt, JPEG xám / CMYK', async (t) => {
  const s = await t.open();
  const gt = GT(t);
  const discard = async () => {
    await s.tap('Quay lại');
    await s.tap('Bỏ', { scope: await s.waitDialog('Bỏ tài liệu này?') });
    await s.screen('Quét tài liệu');
  };
  const notes = [];
  // hướng EXIF: ảnh lưu nằm ngang / lộn ngược phải vào đúng chiều (1200 x 1600) và tìm mép như ảnh gốc
  for (const f of ['exif6.jpg', 'exif3.jpg', 'exif8.jpg']) {
    const d = await s.importToEditor([t.extra(f)]);
    const p = d.pages[0];
    check(p.srcW === 1200 && p.srcH === 1600, f + ': ảnh gốc sau khi áp hướng EXIF là ' + p.srcW + ' x ' + p.srcH + ' (cần 1200 x 1600)');
    const e = quadError(p.quad, gt['doc_1_wood.jpg'], 1200, 1600);
    notes.push(f + ' ' + (e * 100).toFixed(2) + '%');
    check(e < 0.02, f + ': vùng trang lệch ' + (e * 100).toFixed(2) + '% (ảnh chưa được xoay đúng theo EXIF?)');
    const st = await s.pageStats(0);
    check(st.h > st.w && st.mean > 190, f + ': ảnh kết quả ' + st.w + ' x ' + st.h + ', sáng ' + st.mean.toFixed(0));
    await discard();
  }
  // các định dạng khác của cùng một trang
  for (const f of ['page.png', 'page.webp', 'page.bmp', 'page.gif']) {
    const d = await s.importToEditor([t.extra(f)]);
    const p = d.pages[0];
    check(p.srcW === 1200 && p.srcH === 1600, f + ': ảnh gốc ' + p.srcW + ' x ' + p.srcH);
    const e = quadError(p.quad, gt['doc_4_beige.jpg'], 1200, 1600);
    notes.push(f + ' ' + (e * 100).toFixed(2) + '%');
    check(e < 0.02, f + ': vùng trang lệch ' + (e * 100).toFixed(2) + '%');
    await discard();
  }
  for (const f of ['gray.jpg', 'cmyk.jpg']) {
    const d = await s.importToEditor([t.extra(f)]);
    const e = quadError(d.pages[0].quad, gt['doc_1_wood.jpg'], 1200, 1600);
    notes.push(f + ' ' + (e * 100).toFixed(2) + '%');
    check(e < 0.03, f + ': vùng trang lệch ' + (e * 100).toFixed(2) + '%');
    const st = await s.pageStats(0);
    check(st.mean > 190 && st.dark > 0.005, f + ': ảnh kết quả không giống trang giấy (sáng ' + st.mean.toFixed(0) + ')');
    await discard();
  }
  t.note('Lệch mép theo định dạng (' + t.browser + '): ' + notes.join(', '));
  // nền trong suốt -> nền trắng (không phải nền đen)
  let d = await s.importToEditor([t.extra('alpha.png')]);
  const src = await s.pageStats(0, 8, 10, 'src');
  check(src.mean > 200, 'PNG nền trong suốt: ảnh gốc lưu lại có nền tối (sáng ' + src.mean.toFixed(0) + ') — phải đặt lên nền trắng');
  const st = await s.pageStats(0);
  check(st.mean > 200 && st.dark > 0.005 && st.dark < 0.3, 'PNG nền trong suốt: ảnh kết quả sáng ' + st.mean.toFixed(0) + ', tối ' + (st.dark * 100).toFixed(1) + '%');
  await discard();
  // nhập lẫn nhiều định dạng một lúc rồi xuất PDF + ảnh
  d = await s.importToEditor([t.extra('page.png'), t.extra('exif6.jpg'), t.extra('page.webp'), t.extra('alpha.png')], { timeout: 180000 });
  check(d.pages.length === 4, 'Nhập lẫn 4 định dạng được ' + d.pages.length + ' trang');
  await s.finishToDocument();
  const dir = t.dir('formats');
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, dir);
  const info = readPdf(pdf.bytes);
  check(info.pages === 4 && info.images === 4, 'PDF từ 4 định dạng: ' + info.pages + ' trang, ' + info.images + ' ảnh');
  await noToast(s);
  await sleep(700);
  const jpgs = await s.download(() => s.tap('Lưu ảnh'), 4, dir);
  for (let i = 0; i < 4; i++) {
    const [w, h] = jpegSize(jpgs[i].bytes);
    const st2 = await s.pageStats(i);
    check(w === st2.w && h === st2.h, 'Ảnh xuất ' + jpgs[i].name + ' cỡ ' + w + ' x ' + h + ' khác ảnh kết quả ' + st2.w + ' x ' + st2.h);
    // ba trang đầu là ảnh chụp tờ giấy đứng trên bàn (trang thứ tư không có mép giấy: vùng cắt tự động là khung bảng)
    if (i < 3) check(h > w, 'Ảnh xuất ' + jpgs[i].name + ' nằm ngang: ' + w + ' x ' + h);
  }
});

step('Ảnh lớn 12 MP và 24 MP (thu ảnh gốc về cỡ tối đa, ảnh kết quả không quá 3508, xuất được)', async (t) => {
  const s = await t.open();
  const gt = GT(t)['doc_1_wood.jpg'];
  const scaled = (w, h) => gt.map((v, i) => v * (i % 2 === 0 ? w / 1200 : h / 1600));
  // 12 MP: giữ nguyên cỡ
  let t0 = Date.now();
  let d = await s.importToEditor([t.extra('big12mp.jpg')], { timeout: 240000 });
  let p = d.pages[0];
  const sec12 = (Date.now() - t0) / 1000;
  check(p.srcW === 3000 && p.srcH === 4000, 'Ảnh 12 MP: ảnh gốc lưu ' + p.srcW + ' x ' + p.srcH + ' (cần 3000 x 4000)');
  let e = quadError(p.quad, scaled(3000, 4000), 3000, 4000);
  check(e < 0.015, 'Ảnh 12 MP: vùng trang lệch ' + (e * 100).toFixed(2) + '%');
  let st = await s.pageStats(0);
  check(Math.max(st.w, st.h) <= 3508 && Math.max(st.w, st.h) >= 2600, 'Ảnh 12 MP: ảnh kết quả ' + st.w + ' x ' + st.h);
  check(st.mean > 190 && st.dark > 0.005, 'Ảnh 12 MP: ảnh kết quả không giống trang giấy');
  const size12 = st.w + ' x ' + st.h;
  await s.finishToDocument();
  const dir = t.dir('big');
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, dir, 240000);
  check(readPdf(pdf.bytes).pages === 1, 'PDF của ảnh 12 MP hỏng');
  await noToast(s);
  await sleep(700);
  const [jpg] = await s.download(() => s.tap('Lưu ảnh'), 1, dir, 240000);
  const [jw, jh] = jpegSize(jpg.bytes);
  check(jw === st.w && jh === st.h, 'Ảnh xuất của trang 12 MP cỡ ' + jw + ' x ' + jh + ' khác ảnh kết quả ' + size12);
  await s.home();
  // 24 MP: ảnh gốc thu về cạnh dài 4096
  t0 = Date.now();
  d = await s.importToEditor([t.extra('big24mp.jpg')], { timeout: 300000 });
  p = d.pages[0];
  const sec24 = (Date.now() - t0) / 1000;
  check(Math.max(p.srcW, p.srcH) === 4096 && Math.abs(p.srcW / p.srcH - 4000 / 6000) < 0.002, 'Ảnh 24 MP: ảnh gốc lưu ' + p.srcW + ' x ' + p.srcH + ' (cần cạnh dài 4096, tỉ lệ 2:3)');
  e = quadError(p.quad, scaled(p.srcW, p.srcH), p.srcW, p.srcH);
  check(e < 0.02, 'Ảnh 24 MP: vùng trang lệch ' + (e * 100).toFixed(2) + '%');
  st = await s.pageStats(0);
  check(Math.max(st.w, st.h) <= 3508 && st.mean > 190, 'Ảnh 24 MP: ảnh kết quả ' + st.w + ' x ' + st.h + ', sáng ' + st.mean.toFixed(0));
  // các công cụ nặng vẫn chạy trên ảnh lớn: Làm phẳng + Xóa thông minh
  await s.tap('Bộ lọc');
  await pickFilter(s, 'Làm phẳng', F.FLATTEN, 300000);
  await s.tap('Đóng bộ lọc');
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady(120000);
  const P = await s.mapper();
  await s.tap('Hình chữ nhật');
  await s.drag([P(0.3, 0.3), P(0.6, 0.45)]);
  await s.editReady(120000);
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  d = await s.idle(300000);
  const [hole] = await s.measure(0, [{ box: [0.33, 0.32, 0.57, 0.43], kind: 'dark' }]);
  check(hole < 0.003, 'Ảnh 24 MP: vùng đã xoá vẫn còn chữ (' + hole.toFixed(4) + ')');
  await s.finishToDocument();
  t.note('Ảnh lớn (' + t.browser + '): 12 MP nhập + xử lý ' + sec12.toFixed(1) + ' s, ảnh kết quả ' + size12 + '; 24 MP ' + sec24.toFixed(1) + ' s, ảnh gốc ' + p.srcW + ' x ' + p.srcH
    + ', ảnh kết quả ' + st.w + ' x ' + st.h);
});

step('Khôi phục tài liệu đang quét dở khi tải lại trang (ở màn hình cắt, ở trình chỉnh sửa)', async (t) => {
  const s = await t.open();
  const page = s.page;
  // 1. đang ở trình chỉnh sửa của tài liệu mới (đã đổi bộ lọc, chưa bấm ✓) thì tải lại trang
  let d = await s.importToEditor([t.img('doc_1_wood.jpg'), t.img('doc_4_beige.jpg')]);
  await s.tap('Bộ lọc');
  d = await pickFilter(s, 'Đen trắng', F.BW);
  check(d.draft === true, 'Tài liệu mới chưa bấm ✓ phải là bản nháp');
  const id = d.id;
  await page.reload();
  await s.ready();
  await s.toast('Đã khôi phục 1 tài liệu đang quét dở');
  const rows = page.locator('.doc-list .doc-row');
  await rows.first().waitFor({ state: 'visible', timeout: 10000 });
  check((await rows.count()) === 1, 'Sau khi khôi phục trang chủ có ' + (await rows.count()) + ' tài liệu');
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  d = await s.idle();
  check(d.id === id && d.pages.length === 2 && !d.draft && d.pages[0].filter === F.BW, 'Tài liệu khôi phục sai: ' + d.pages.length + ' trang, bộ lọc ' + d.pages[0].filter + ', nháp ' + d.draft);
  await s.home();
  // 2. đang ở màn hình cắt của ảnh đầu tiên thì tải lại trang
  await noToast(s);
  await s.pick(() => s.tap('Nhập ảnh'), [t.img('doc_5_blue.jpg')]);
  await s.screen('Cắt trang', 60000);
  await page.reload();
  await s.ready();
  await s.toast('Đã khôi phục 1 tài liệu đang quét dở');
  await page.waitForFunction(() => document.querySelectorAll('.doc-list .doc-row').length === 2, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Tài liệu bỏ dở ở màn hình cắt không được khôi phục');
  });
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  d = await s.idle();
  check(d.pages.length === 1 && d.pages[0].current, 'Tài liệu khôi phục từ màn hình cắt không xử lý được trang');
  check(quadError(d.pages[0].quad, GT(t)['doc_5_blue.jpg'], 1200, 1600) < 0.015, 'Tài liệu khôi phục: vùng cắt tự động sai');
  await s.home();
  // 3. tải lại lần nữa: không báo khôi phục gì thêm, không nhân đôi
  await noToast(s);
  await page.reload();
  await s.ready();
  await sleep(800);
  check(!(await page.locator('.toast', { hasText: 'khôi phục' }).count()), 'Tải lại lần nữa vẫn báo khôi phục');
  check((await rows.count()) === 2 && (await docCount(s)) === 2, 'Tải lại làm đổi số tài liệu');
  // 4. tài liệu đã lưu đang mở trong trình chỉnh sửa (không phải bản nháp): tải lại không báo khôi phục, thay đổi vẫn còn
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.tap('Bên trái');
  d = await s.idle();
  await page.reload();
  await s.ready();
  await sleep(600);
  check(!(await page.locator('.toast', { hasText: 'khôi phục' }).count()), 'Tài liệu đã lưu bị báo là bản nháp khôi phục');
  await s.tap(rows.first());
  await s.screen('Tài liệu');
  d = await s.idle();
  check(d.pages[0].rot === 270, 'Thay đổi (xoay trang) mất sau khi tải lại');
});

// ================================================================== vỏ PWA: cập nhật, nhận ảnh từ ứng dụng khác, nhiều thẻ

/** Chờ ứng dụng khởi động xong sau một lần trang tự tải lại (ngữ cảnh cũ có thể bị huỷ giữa chừng). */
async function settled(s, want = null, timeout = 40000) {
  const t0 = Date.now();
  for (;;) {
    const st = await s.page.evaluate(() => (window.__qtl && window.__qtl.ready ? window.__qtl.build : null)).catch(() => null);
    if (st != null && (want == null || st === want)) return st;
    if (Date.now() - t0 > timeout) throw new Fail('Ứng dụng không khởi động lại' + (want ? ' với bản ' + want : '') + ' (đang là ' + st + ')');
    await sleep(100);
  }
}

/** Giả lập bản mới trên máy chủ (cùng địa chỉ): đổi css/app.css + mã bản dựng, ghi lại danh sách file trong sw.js. */
function stampUpdate(dir, build) {
  const swPath = path.join(dir, 'sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');
  const m = /const MANIFEST = (\{.*\});/.exec(sw);
  if (!m) throw new Fail('sw.js của bản dựng không có danh sách file');
  const man = JSON.parse(m[1]);
  const old = man.build;
  man.build = build;
  fs.appendFileSync(path.join(dir, 'css/app.css'), '\n/* ' + build + ' */\n');
  const vp = path.join(dir, 'js/version.js');
  fs.writeFileSync(vp, fs.readFileSync(vp, 'utf8').replace("'" + old + "'", "'" + build + "'"));
  // mã băm thật của nội dung mới, như bước dựng ghi: service worker đối chiếu nội dung tải về với mã này
  const tags = {};
  for (const e of man.files) {
    if (e[0] !== 'css/app.css' && e[0] !== 'js/version.js') continue;
    e[1] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, e[0]))).digest('hex').slice(0, 16);
    tags[e[0]] = e[1];
  }
  fs.writeFileSync(swPath, sw.replace(m[1], JSON.stringify(man)));
  return tags;
}

const controlled = (s) => s.page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  for (let i = 0; i < 150 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
  return !!navigator.serviceWorker.controller;
});

step('Cập nhật phiên bản ("Có bản cập nhật" → Tải lại; chưa bấm thì vẫn bản cũ; dữ liệu giữ nguyên; chỉ tải file đã đổi)', async (t) => {
  const { startServer } = await import('../serve.mjs');
  const dir = path.join(t.dir('tmp'), 'update');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(t.env.dist, dir, { recursive: true });
  const srv = await startServer(dir);
  try {
    const s = await t.open({ url: srv.url });
    const page = s.page;
    await s.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
    check(await controlled(s), 'Service worker chưa điều khiển trang');
    const v1 = await page.evaluate(() => window.__qtl.build);
    check(v1 === t.env.build, 'Mã bản dựng của trang (' + v1 + ') khác bản dựng đang thử (' + t.env.build + ')');
    const d = await s.makeDocument([t.img('doc_1_wood.jpg')]);
    await s.home();
    const banner = page.locator('.banner', { hasText: 'Có bản cập nhật' });
    check(!(await banner.count()), 'Chưa có bản mới mà đã hiện "Có bản cập nhật"');
    // bản mới được đưa lên máy chủ; ứng dụng hỏi bản mới khi người dùng quay lại (ở đây gọi thẳng)
    const V2 = 'capnhat002';
    const n0 = srv.requests.length;
    const tags = stampUpdate(dir, V2);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await banner.waitFor({ state: 'visible', timeout: 60000 }).catch(() => {
      throw new Fail('Có bản mới trên máy chủ mà không hiện "Có bản cập nhật"');
    });
    await t.shot(s, 'update_banner');
    const got = srv.requests.slice(n0).filter((r) => r.startsWith('GET ')).map((r) => r.slice(4));
    check(got.includes('/css/app.css') && got.includes('/js/version.js'), 'Bản cập nhật không tải file đã đổi: ' + got.join(', '));
    const extra = got.filter((r) => !['/sw.js', '/css/app.css', '/js/version.js'].includes(r));
    check(!extra.length, 'Bản cập nhật tải lại cả file không đổi: ' + extra.slice(0, 6).join(', '));
    // chưa bấm "Tải lại": vẫn là bản cũ, kể cả khi tải lại trang; lời mời hiện lại
    check((await page.evaluate(() => window.__qtl.build)) === v1, 'Chưa bấm "Tải lại" mà trang đã đổi bản');
    await page.reload();
    await settled(s, v1);
    await banner.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {
      throw new Fail('Tải lại trang khi bản mới đang chờ: không hiện lại "Có bản cập nhật"');
    });
    // lời mời đang hiện mà vẫn dùng ứng dụng: dải thông báo chiếm chỗ riêng ở trên cùng, không che nút nào ở mọi cỡ màn
    // hình (trước đây dải nổi ở đáy, che thanh nút của màn hình tài liệu / chỉnh sửa và nút máy ảnh)
    const problems = [];
    await sweepViews(t, s, 'Trang chủ khi có bản cập nhật', problems, ['điện thoại ngang']);
    await s.tap(page.locator('.doc-list .doc-row').first());
    await s.screen('Tài liệu');
    await s.idle();
    await sweepViews(t, s, 'Tài liệu khi có bản cập nhật', problems, ['điện thoại']);
    await s.tap('Sửa');
    await s.screen('Chỉnh sửa');
    await s.idle();
    await sweepViews(t, s, 'Chỉnh sửa khi có bản cập nhật', problems, ['điện thoại', 'điện thoại ngang']);
    await s.tap('Bộ lọc');
    await page.locator('.filter-panel').waitFor({ state: 'visible' });
    await sweepViews(t, s, 'Bảng bộ lọc khi có bản cập nhật', problems, ['điện thoại ngang']);
    await s.tap('Đóng bộ lọc');
    check(!problems.length, 'Bố cục khi đang hiện "Có bản cập nhật": ' + problems.slice(0, 6).join('; '));
    await s.tap('Xong');
    await s.screen('Tài liệu');
    await s.home();
    // đóng lời mời (✕): màn hình lấy lại chỗ của dải; dùng tiếp bản cũ bình thường
    await s.tap('Đóng thông báo');
    await banner.waitFor({ state: 'detached', timeout: 5000 });
    check((await page.evaluate(() => document.getElementById('app').getBoundingClientRect().top)) === 0, 'Đóng dải thông báo mà màn hình không lấy lại chỗ');
    await s.tap(page.locator('.doc-list .doc-row').first());
    await s.screen('Tài liệu');
    await s.idle();
    const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('update'));
    check(readPdf(pdf.bytes).pages === 1, 'Bản cũ không xuất được PDF khi bản mới đang chờ');
    // mở lại ứng dụng -> lời mời -> "Tải lại": sang bản mới
    await page.reload();
    await settled(s, v1);
    await banner.waitFor({ state: 'visible', timeout: 20000 });
    await s.tap(banner.getByRole('button', { name: 'Tải lại' }));
    await settled(s, V2).catch((e) => {
      throw new Fail('Bấm "Tải lại" không sang bản mới: ' + e.message);
    });
    await sleep(600);
    check(!(await banner.count()), 'Đã sang bản mới mà vẫn hiện "Có bản cập nhật"');
    check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'Sau khi cập nhật trang không do service worker phục vụ');
    // dữ liệu giữ nguyên
    const rows = page.locator('.doc-list .doc-row');
    await rows.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
      throw new Fail('Sau khi cập nhật tài liệu biến mất');
    });
    await s.tap(rows.first());
    await s.screen('Tài liệu');
    const d2 = await s.idle();
    check(d2.id === d.id && d2.pages.length === 1 && d2.pages[0].out === d.pages[0].out, 'Sau khi cập nhật tài liệu bị đổi');
    const st = await s.pageStats(0);
    check(st && st.w > 0, 'Sau khi cập nhật ảnh trang không đọc được');
    // bộ nhớ đệm: file đổi mang khoá mới, khoá cũ đã dọn, số file như trước
    const keys = await page.evaluate(async () => (await (await caches.open('qtl-files-v1')).keys()).map((r) => r.url));
    const now = Object.entries(tags).map(([p, h]) => srv.url + p + '?v=' + h);
    check(now.length === 2 && now.every((k) => keys.includes(k)), 'Bộ nhớ đệm thiếu file của bản mới');
    const stale = keys.filter((k) => /\/(css\/app\.css|js\/version\.js)\?v=/.test(k) && !now.includes(k));
    check(!stale.length, 'Bộ nhớ đệm còn file của bản cũ: ' + stale.join(', '));
    const css = await page.evaluate(async () => (await (await fetch('css/app.css')).text()).slice(-40));
    check(css.includes(V2), 'Trang sau cập nhật vẫn nhận css của bản cũ');
    // tải lại lần nữa: không còn lời mời
    await page.reload();
    await settled(s, V2);
    await sleep(800);
    check(!(await banner.count()), 'Tải lại sau khi cập nhật vẫn hiện "Có bản cập nhật"');
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

step('Cập nhật từ bản đang đặt trên mạng lên bản này (tài liệu có xoá, đánh dấu, tiêu đề giữ nguyên; sửa tiếp, xuất, mở khi mất mạng)', async (t) => {
  // Người dùng đã cài bản đang công khai sẽ sang thẳng bản này với tài liệu do bản CŨ ghi: bước "Cập nhật phiên bản" ở trên
  // chỉ đổi mã bản dựng nên không thấy được lỗi khi định dạng lưu / tên file trong kho đổi giữa hai bản. Các nút bấm ở nửa
  // đầu là của bản cũ: đổi nhãn một nút thì nhận cả nhãn cũ cho tới khi bản mới được đưa lên.
  const build = (dir) => /BUILD = '([^']*)'/.exec(fs.readFileSync(path.join(dir, 'js/version.js'), 'utf8'))[1];
  const old = build(t.env.from);
  if (old === t.env.build) {
    t.note('Bản đang đặt trên mạng chính là bản đang thử (' + old + '): không có gì để cập nhật');
    return;
  }
  const { startServer } = await import('../serve.mjs');
  const dir = path.join(t.dir('tmp'), 'from');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(t.env.from, dir, { recursive: true });
  const srv = await startServer(dir, 0, '127.0.0.1', { pages: '/quet-tl/' });
  let up = true;
  try {
    const s = await t.open({ url: srv.url });
    const page = s.page;
    await settled(s, old);
    check(await controlled(s), 'Service worker của bản cũ chưa điều khiển trang');
    await s.importToEditor([t.img('edit_page.jpg'), t.img('doc_1_wood.jpg')]);
    await s.tap('Xóa thông minh');
    await s.screen('Xóa thông minh');
    await s.editReady();
    let P = await s.mapper();
    await s.tap('Hình chữ nhật');
    await s.drag([P(0.60, 0.838), P(0.86, 0.985)]);
    await s.editReady();
    await s.tap('Áp dụng');
    await s.screen('Chỉnh sửa');
    await s.idle();
    await s.tap('Brush');
    await s.screen('Đánh dấu');
    await s.editReady();
    P = await s.mapper();
    await s.tap('Màu đỏ');
    await s.drag([P(0.2, 0.108), P(0.6, 0.108)]);
    await s.tap('Áp dụng');
    await s.screen('Chỉnh sửa');
    await s.idle();
    await s.tap('Tiêu đề trang');
    const dlg = await s.waitDialog('Tiêu đề trang');
    await dlg.getByLabel('Tiêu đề trang').fill('BB_2026');
    await s.tap(dlg.getByRole('checkbox', { name: /Đánh số trang ở lề dưới/ }));
    await s.tap('Áp dụng', { scope: dlg });
    await s.idle();
    await s.finishToDocument();
    const snap = async () => {
      const d = await s.doc();
      return JSON.stringify({ id: d.id, title: d.title, header: d.header, pages: d.pages.map((p) => ({ ...p, current: null })) });
    };
    const before = await snap();
    const marks = [{ box: R.STAMP, kind: 'red' }, { box: [0.2, 0.1, 0.6, 0.116], kind: 'red' }];
    const m0 = await s.measure(0, marks);
    await s.home();
    // máy chủ chuyển sang bản này
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    fs.cpSync(t.env.dist, dir, { recursive: true });
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const banner = page.locator('.banner', { hasText: 'Có bản cập nhật' });
    await banner.waitFor({ state: 'visible', timeout: 90000 }).catch(() => {
      throw new Fail('Bản đang đặt trên mạng (' + old + ') không nhận ra bản mới');
    });
    await s.tap(banner.getByRole('button', { name: 'Tải lại' }));
    await settled(s, t.env.build).catch((e) => {
      throw new Fail('Bản ' + old + ' không sang được bản này: ' + e.message);
    });
    // tài liệu của bản cũ: còn đủ, không đổi, ảnh trang hiện đúng
    await s.tap(page.locator('.doc-list .doc-row').first());
    await s.screen('Tài liệu');
    await s.idle();
    const after = await snap();
    check(after === before, 'Tài liệu của bản ' + old + ' bị đổi sau khi cập nhật: ' + before.slice(0, 300) + ' -> ' + after.slice(0, 300));
    const m1 = await s.measure(0, marks);
    check(Math.abs(m1[0] - m0[0]) < 0.002 && Math.abs(m1[1] - m0[1]) < 0.01 && m1[0] < 0.003 && m1[1] > 0.2, 'Ảnh trang sau khi cập nhật khác trước: ' + m0.map((v) => v.toFixed(4)) + ' -> ' + m1.map((v) => v.toFixed(4)));
    // sửa tiếp bằng bản này: đổi bộ lọc thì ảnh dựng lại từ dữ liệu bản cũ, con dấu đã xoá và nét vẽ vẫn đúng chỗ
    await s.tap('Sửa');
    await s.screen('Chỉnh sửa');
    await s.idle();
    await s.tap('Bộ lọc');
    await page.locator('.filter-panel').waitFor({ state: 'visible' });
    await s.tap(filterItem(s, 'Làm phẳng'));
    await s.idle(180000);
    await s.tap('Đóng bộ lọc');
    await s.tap('Xong');
    await s.screen('Tài liệu');
    await s.idle();
    const m2 = await s.measure(0, marks);
    check(m2[0] < 0.003 && m2[1] > 0.2, 'Sửa tiếp bằng bản này làm mất phần xoá / nét vẽ của bản cũ: ' + m2.map((v) => v.toFixed(4)));
    const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('from'));
    check(readPdf(pdf.bytes).pages === 2, 'Xuất PDF tài liệu của bản cũ được ' + readPdf(pdf.bytes).pages + ' trang');
    // mất mạng ngay sau khi cập nhật: mở lại đúng bản này (không thiếu file, không trộn file của hai bản)
    up = false;
    await srv.close();
    s.allow(/sw\.js/, /ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|NS_ERROR_CONNECTION_REFUSED|Could not connect|Failed to fetch|Load failed/i);
    await page.reload();
    await settled(s, t.env.build);
    await page.locator('.doc-list .doc-row').first().waitFor({ state: 'visible', timeout: 15000 });
    t.note('Cập nhật từ bản đang đặt trên mạng ' + old + ': tài liệu giữ nguyên');
  } finally {
    if (up) await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, { needs: 'from' });

step('Cập nhật khi máy chủ còn phát file bản cũ (CDN chưa đổi hết): không bao giờ trộn hai bản, tự cập nhật được sau đó', async (t) => {
  // GitHub Pages phát qua CDN có đệm 10 phút: ngay sau khi đưa bản mới lên, sw.js có thể đã mới mà file khác vẫn cũ. File cũ
  // bị cất dưới mã của bản mới thì ứng dụng đã cài hỏng tới tận bản sau — mà xoá dữ liệu trang để chữa là mất tài liệu.
  const { startServer } = await import('../serve.mjs');
  const dir = path.join(t.dir('tmp'), 'stale');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(t.env.dist, dir, { recursive: true });
  let mode = '';
  const srv = await startServer(dir, 0, '127.0.0.1', {
    pages: '/quet-tl/',
    swap: (rel, query) => (rel === '/css/app.css' && (mode === 'all' || (mode === 'plain' && !query)) ? path.join(t.env.dist, 'css/app.css') : null),
  });
  try {
    const s = await t.open({ url: srv.url });
    const page = s.page;
    await s.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
    check(await controlled(s), 'Service worker chưa điều khiển trang');
    const v1 = await page.evaluate(() => window.__qtl.build);
    const banner = page.locator('.banner', { hasText: 'Có bản cập nhật' });
    /** Hỏi bản mới rồi chờ service worker mới cài xong hoặc bị bỏ. */
    const update = () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update().catch(() => {});
      for (let i = 0; i < 300 && reg.installing; i++) await new Promise((r) => setTimeout(r, 100));
      return reg.waiting ? 'waiting' : reg.installing ? 'installing' : 'none';
    });
    const cached = (tags) => page.evaluate(async ([p, h]) => {
      const hit = await (await caches.open('qtl-files-v1')).match(new URL(p + '?v=' + h, location.href).href);
      return hit ? (await hit.text()).slice(-40) : null;
    }, ['css/app.css', tags['css/app.css']]);

    // mọi lần tải đều ra file cũ: bản mới không được cài, bản đang dùng vẫn nguyên
    const A2 = 'cdncu00002';
    mode = 'all';
    const tags2 = stampUpdate(dir, A2);
    check((await update()) === 'none', 'Máy chủ còn phát css của bản cũ mà bản mới vẫn được cài (trộn hai bản)');
    check((await cached(tags2)) === null, 'File của bản cũ bị cất dưới mã của bản mới');
    check(!(await banner.count()), 'Bản mới chưa tải đủ mà đã mời "Tải lại"');
    await page.reload();
    await settled(s, v1);
    // CDN đã đổi xong: lần hỏi sau cài được, đúng nội dung mới
    mode = '';
    check((await update()) === 'waiting', 'Máy chủ đã phát đủ bản mới mà ứng dụng vẫn không cập nhật được');
    check(((await cached(tags2)) || '').includes(A2), 'Bộ nhớ đệm không có css của bản mới');
    await banner.waitFor({ state: 'visible', timeout: 20000 });
    await s.tap(banner.getByRole('button', { name: 'Tải lại' }));
    await settled(s, A2);

    // chỉ địa chỉ thường còn cũ: tải lại bằng địa chỉ kèm mã băm thì qua được bản đệm, cập nhật ngay
    const A3 = 'cdncu00003';
    mode = 'plain';
    const tags3 = stampUpdate(dir, A3);
    check((await update()) === 'waiting', 'Địa chỉ kèm mã băm ra file mới mà ứng dụng không cập nhật được');
    check(((await cached(tags3)) || '').includes(A3), 'Bộ nhớ đệm giữ css cũ dưới mã của bản mới');
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Ảnh trong máy -> danh sách {name, type, b64} để dựng File / DataTransfer trong trang. */
const MIME = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.txt': 'text/plain', '.pdf': 'application/pdf' };
const fileItems = (files) => files.map((f) => ({ name: path.basename(f), type: MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', b64: fs.readFileSync(f).toString('base64') }));

step('Nhận ảnh do ứng dụng khác chia sẻ tới (share target) + "Mở bằng" trên máy tính', async (t) => {
  const s = await t.open({ launch: true });
  const page = s.page;
  check(await controlled(s), 'Service worker chưa điều khiển trang');
  check(t.env.manifest && true, 'thiếu danh sách file');
  const man = JSON.parse(fs.readFileSync(path.join(t.env.dist, 'manifest.webmanifest'), 'utf8'));
  check(man.share_target && man.share_target.action === 'share-target' && man.share_target.method === 'POST' && man.share_target.enctype === 'multipart/form-data'
    && man.share_target.params.files[0].name === 'images', 'manifest thiếu share_target nhận ảnh');
  /** Hệ điều hành gửi ảnh tới ứng dụng đã cài: POST multipart tới share-target (service worker nhận). */
  const share = async (files) => {
    await page.evaluate(() => {
      const f = document.createElement('form');
      f.method = 'post';
      f.enctype = 'multipart/form-data';
      f.action = 'share-target';
      f.id = 'tshare';
      f.hidden = true;
      const i = document.createElement('input');
      i.type = 'file';
      i.name = 'images';
      i.multiple = true;
      f.append(i);
      document.body.append(f);
    });
    await page.setInputFiles('#tshare input', files);
    await Promise.all([page.waitForEvent('load', { timeout: 30000 }), page.evaluate(() => document.getElementById('tshare').submit())]);
    await settled(s);
  };
  // một ảnh -> màn hình cắt
  await share([t.img('doc_1_wood.jpg')]);
  await s.screen('Cắt trang', 60000).catch(() => {
    throw new Fail('Chia sẻ một ảnh tới ứng dụng: không mở màn hình cắt');
  });
  check(!/share/.test(page.url()), 'Địa chỉ trang còn tham số share: ' + page.url());
  check(!(await page.evaluate(() => caches.has('qtl-share'))), 'Ảnh được chia sẻ còn nằm lại trong bộ nhớ đệm tạm');
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  let d = await s.idle();
  check(quadError(d.pages[0].quad, GT(t)['doc_1_wood.jpg'], 1200, 1600) < 0.015, 'Ảnh được chia sẻ: vùng cắt tự động sai');
  await s.finishToDocument();
  // tải lại trang: không nhập lại lần nữa
  await page.reload();
  await settled(s);
  await sleep(800);
  check((await s.top()) === 'Quét tài liệu' && (await docCount(s)) === 1, 'Tải lại sau khi nhận ảnh chia sẻ thì nhập thêm lần nữa');
  // hai ảnh -> vào thẳng trình chỉnh sửa
  await share([t.img('doc_4_beige.jpg'), t.img('doc_5_blue.jpg')]);
  await s.screen('Chỉnh sửa', 90000).catch(() => {
    throw new Fail('Chia sẻ hai ảnh tới ứng dụng: không mở trình chỉnh sửa');
  });
  d = await s.idle(120000);
  check(d.pages.length === 2, 'Chia sẻ hai ảnh được ' + d.pages.length + ' trang');
  await s.finishToDocument();
  await s.home();
  // chia sẻ thứ không phải ảnh: báo, không tạo gì
  await share([t.extra('note.txt')]);
  await s.toast('Không nhận được ảnh nào');
  check((await s.top()) === 'Quét tài liệu' && (await docCount(s)) === 2, 'Chia sẻ file không phải ảnh mà tạo tài liệu');
  // ảnh hỏng lẫn ảnh tốt
  await noToast(s);
  await share([t.extra('corrupt.jpg'), t.img('doc_2_dark.jpg')]);
  await s.toast('1 ảnh không đọc được', 60000);
  await s.screen('Cắt trang', 60000);
  await s.back();
  await s.screen('Quét tài liệu');
  // mở thẳng địa chỉ share-target (GET): vào ứng dụng bình thường
  await noToast(s);
  await page.goto(t.env.url + 'share-target');
  await settled(s);
  await sleep(600);
  check((await s.top()) === 'Quét tài liệu' && !(await page.locator('.toast').count()), 'Mở địa chỉ share-target bằng GET không vào trang chủ bình thường');
  await page.goto(t.env.url);
  await settled(s);
  // "Mở bằng" (máy tính, manifest file_handlers): hệ điều hành trao file qua launchQueue
  check(Array.isArray(man.file_handlers) && man.file_handlers[0].accept['image/*'].includes('.jpg'), 'manifest thiếu file_handlers cho ảnh');
  const has = await page.evaluate(() => typeof window.__t.launchConsumer === 'function');
  if (!has) {
    t.note('"Mở bằng" (launchQueue): trình duyệt ' + t.browser + ' không cho giả lập — không thử');
    return;
  }
  await page.evaluate(async (items) => {
    const files = items.map((it) => {
      const bin = atob(it.b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new File([u8], it.name, { type: it.type });
    });
    await window.__t.launchConsumer({ files: files.map((f) => ({ getFile: async () => f })) });
  }, fileItems([t.img('doc_3_gray.jpg'), t.extra('note.txt')]));
  await s.screen('Cắt trang', 60000).catch(() => {
    throw new Fail('"Mở bằng" một ảnh: không mở màn hình cắt');
  });
});

step('Giới thiệu & giấy phép, cài ứng dụng lên máy, giữ dữ liệu lâu dài; dùng bằng bàn phím (Tab / Enter / Esc)', async (t) => {
  const s = await t.open();
  const page = s.page;
  const active = () => page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return null;
    // ô tìm kiếm vẽ viền báo ở khung bao quanh nó
    const cs = getComputedStyle(a.closest('.search') || a);
    return {
      tag: a.tagName, label: a.getAttribute('aria-label') || a.getAttribute('placeholder') || a.textContent.trim().slice(0, 40),
      inModal: !!a.closest('.modal-layer'), inTop: a.closest('.modal-layer') === [...document.querySelectorAll('.modal-layer')].pop(),
      ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2,
    };
  });
  // phím Enter trên nút cũng qua bộ chặn bấm đúp như cú chạm: chờ bộ chặn mở (người dùng không gõ nhanh tới mức đó)
  const enter = async () => {
    await s.tapReady();
    await page.keyboard.press('Enter');
  };
  // 1. Giới thiệu: phiên bản, lời cam kết dữ liệu ở trên máy, dung lượng, cách cài
  await s.tap('Tùy chọn khác');
  check((await s.dialogLabel()) === 'Quét Tài Liệu', 'Thực đơn trang chủ không mở');
  check((await s.dialog().locator('button.item').allTextContents()).join('|') === 'Giới thiệu & giấy phép',
    'Chưa có lời mời cài mà thực đơn đã có mục cài: ' + (await s.dialog().locator('button.item').allTextContents()).join('|'));
  await s.menuItem('Giới thiệu & giấy phép');
  const about = await s.waitDialog('Giới thiệu');
  const body = await about.innerText();
  check(body.includes('Phiên bản ' + t.env.version + ' (bản web, bản dựng ' + t.env.build + ')'), 'Giới thiệu không ghi đúng phiên bản / bản dựng: ' + body.slice(0, 120));
  check(/chỉ nằm trên máy này/.test(body) && /không gửi gì lên mạng/.test(body), 'Giới thiệu thiếu lời nói rõ dữ liệu chỉ ở trên máy');
  check(/Cài lên máy: mở thực đơn của trình duyệt/.test(body), 'Giới thiệu không chỉ cách cài khi trình duyệt chưa mời cài');
  await page.waitForFunction(() => /Dung lượng đang dùng: [\d,]+ MB/.test([...document.querySelectorAll('.modal-layer .dialog')].pop().innerText), null, { timeout: 10000 }).catch(() => {
    throw new Fail('Giới thiệu không hiện dung lượng đang dùng');
  });
  await t.shot(s, 'about');
  // 2. giữ dữ liệu lâu dài: trình duyệt từ chối -> báo; cho phép -> ghi nhận, nút ẩn đi
  // (thay hàm ở nguyên mẫu: WebKit dọn đối tượng navigator.storage khi không ai giữ, thuộc tính gán thẳng vào nó mất theo)
  await page.evaluate(() => {
    const proto = Object.getPrototypeOf(navigator.storage);
    window.__t.persist = false;
    proto.persist = async () => window.__t.persist;
    proto.persisted = async () => window.__t.persisted === true;
  });
  const keep = about.getByRole('button', { name: 'Giữ dữ liệu lâu dài' });
  if (await keep.isVisible()) {
    await s.tap(keep);
    await s.toast('Trình duyệt chưa cho phép');
    check(await keep.isVisible(), 'Bị từ chối mà nút "Giữ dữ liệu lâu dài" biến mất');
    await page.evaluate(() => {
      window.__t.persist = true;
      Object.getPrototypeOf(navigator.storage).persist = async () => {
        window.__t.persisted = true;
        return true;
      };
    });
    await sleep(700);
    await s.tap(keep);
    await s.toast('Trình duyệt sẽ không tự xoá dữ liệu');
    await page.waitForFunction(() => /Dữ liệu được giữ lâu dài/.test([...document.querySelectorAll('.modal-layer .dialog')].pop().innerText), null, { timeout: 8000 }).catch(() => {
      throw new Fail('Được phép giữ dữ liệu mà phần Giới thiệu không ghi nhận');
    });
    check(!(await keep.isVisible()), 'Đã được giữ dữ liệu lâu dài mà nút vẫn còn');
  } else {
    t.log('trình duyệt này đã giữ dữ liệu lâu dài sẵn / không có navigator.storage.persist: bỏ qua phần bấm nút');
  }
  // 3. giấy phép: nội dung đi kèm bản cài, đọc được khi không có mạng (file nằm trong bộ lưu sẵn — chờ bộ lưu sẵn xong,
  // tức service worker đã nhận trang, rồi mới ngắt mạng)
  const controlled = await page.evaluate(async () => {
    for (let i = 0; i < 300 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
    return !!navigator.serviceWorker.controller;
  });
  check(controlled, 'Service worker chưa nhận trang sau 30 giây (bộ lưu sẵn chưa xong)');
  // WebKit của Playwright: setOffline chặn luôn cả yêu cầu mà service worker trả lời từ bộ lưu sẵn (máy chủ tắt thật thì
  // WebKit vẫn đọc được — bước "Lưu sẵn để dùng ngoại tuyến" thử đúng điều đó), nên ở WebKit chỉ kiểm file không lấy từ mạng
  const emulateOffline = t.env.browserName !== 'webkit';
  const reqs0 = t.env.srv.requests.length;
  if (emulateOffline) await s.ctx.setOffline(true);
  await s.tap('Giấy phép', { scope: about });
  const lic = await s.waitDialog('Giấy phép');
  await page.waitForFunction(() => {
    const p = [...document.querySelectorAll('.modal-layer .license')].pop();
    return p && p.textContent.length > 2000;
  }, null, { timeout: 10000 }).catch(() => {
    throw new Fail('Hộp thoại Giấy phép không nạp được nội dung khi không có mạng');
  });
  if (emulateOffline) await s.ctx.setOffline(false);
  const fromNet = t.env.srv.requests.slice(reqs0).filter((r) => /licenses\.txt/.test(r));
  check(!fromNet.length, 'Giấy phép được lấy từ máy chủ chứ không phải từ bộ lưu sẵn: ' + fromNet.join(', '));
  const text = await lic.locator('.license').textContent();
  for (const w of ['CC BY-SA 4.0', 'creativecommons.org/licenses/by-sa/4.0', 'wordfreq', 'underthesea', 'pyvi', 'TeaVM', 'Tesseract', 'Apache License']) {
    check(text.includes(w), 'Giấy phép thiếu "' + w + '"');
  }
  check(!/Không đọc được file giấy phép/.test(text), 'Hộp thoại Giấy phép báo không đọc được file');
  // cuộn được bằng bàn phím: vùng chữ nhận tiêu điểm
  check((await lic.locator('.license').getAttribute('tabindex')) === '0', 'Vùng chữ giấy phép không nhận được tiêu điểm bàn phím');
  await t.shot(s, 'licenses');
  // Esc đóng từng lớp một: Giấy phép trước, Giới thiệu sau; tiêu điểm trở về nút đã mở
  await page.keyboard.press('Escape');
  await sleep(500);
  check((await s.dialogLabel()) === 'Giới thiệu', 'Esc ở hộp thoại Giấy phép không trở về hộp thoại Giới thiệu (đang ở: ' + (await s.dialogLabel()) + ')');
  // Tab chỉ đi trong hộp thoại trên cùng, không lọt xuống màn hình phía sau
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    const a = await active();
    check(!a || a.inTop, 'Tab ở hộp thoại Giới thiệu lọt ra ngoài hộp thoại: ' + JSON.stringify(a));
    if (a && a.tag === 'BUTTON') check(a.ring, 'Nút "' + a.label + '" nhận tiêu điểm bàn phím mà không có viền báo');
  }
  await page.keyboard.press('Escape');
  await s.noDialog();
  let a = await active();
  check(a && a.label === 'Tùy chọn khác', 'Đóng hộp thoại xong tiêu điểm không trở về nút "Tùy chọn khác": ' + JSON.stringify(a));
  // 4. bàn phím: Enter mở thực đơn, Tab + Enter chọn mục, Esc đóng
  await enter();
  await s.waitDialog('Quét Tài Liệu');
  await page.keyboard.press('Tab');
  a = await active();
  check(a && a.label === 'Giới thiệu & giấy phép' && a.ring, 'Tab trong thực đơn không tới mục đầu tiên: ' + JSON.stringify(a));
  await enter();
  await s.waitDialog('Giới thiệu');
  await s.tapReady();
  await page.keyboard.press('Escape');
  await s.noDialog();
  // 5. trình duyệt mời cài (beforeinstallprompt): ứng dụng tự giữ lời mời, đưa vào thực đơn + Giới thiệu
  const prevented = await page.evaluate(() => {
    const ev = new Event('beforeinstallprompt', { cancelable: true });
    window.__t.prompts = 0;
    ev.prompt = async () => {
      window.__t.prompts++;
    };
    ev.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  check(prevented, 'Ứng dụng không chặn dải mời cài mặc định của trình duyệt');
  await s.tap('Tùy chọn khác');
  await s.waitDialog('Quét Tài Liệu');
  check((await s.dialog().locator('button.item').allTextContents()).join('|') === 'Giới thiệu & giấy phép|Cài ứng dụng lên máy', 'Có lời mời cài mà thực đơn không có mục "Cài ứng dụng lên máy"');
  await s.menuItem('Giới thiệu & giấy phép');
  const about2 = await s.waitDialog('Giới thiệu');
  check(await about2.getByRole('button', { name: 'Cài ứng dụng lên máy' }).isVisible(), 'Có lời mời cài mà Giới thiệu không có nút cài');
  await s.tap('Cài ứng dụng lên máy', { scope: about2 });
  await s.noDialog();
  await page.waitForFunction(() => window.__t.prompts === 1, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Bấm "Cài ứng dụng lên máy" không gọi hộp thoại cài của trình duyệt');
  });
  // lời mời chỉ dùng được một lần: mục cài biến mất
  await sleep(500);
  await s.tap('Tùy chọn khác');
  await s.waitDialog('Quét Tài Liệu');
  check((await s.dialog().locator('button.item').allTextContents()).join('|') === 'Giới thiệu & giấy phép', 'Đã dùng lời mời cài mà mục cài vẫn còn');
  await page.keyboard.press('Escape');
  await s.noDialog();
  // đã cài (appinstalled) rồi được mời lại: lời mời mới vẫn dùng được
  await page.evaluate(() => {
    window.dispatchEvent(new Event('appinstalled'));
  });
  // 6. bàn phím ở trang chủ: Tab đi qua các nút chính theo thứ tự nhìn thấy, đều có viền báo
  await s.makeDocument([t.img('doc_4_beige.jpg')]);
  await s.home();
  await page.evaluate(() => {
    if (document.activeElement) document.activeElement.blur();
  });
  const seen = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    a = await active();
    if (!a) continue;
    check(!a.inModal, 'Không có hộp thoại mà tiêu điểm nằm trong lớp hộp thoại');
    check(a.ring, 'Phần tử "' + a.label + '" nhận tiêu điểm bàn phím mà không có viền báo');
    seen.push(a.label);
  }
  for (const w of ['Tùy chọn khác', 'Nhập ảnh', 'Quét tài liệu', 'Tùy chọn tài liệu']) check(seen.some((x) => x.includes(w)), 'Tab ở trang chủ không tới được "' + w + '" (đã qua: ' + seen.join(', ') + ')');
  // Enter trên dòng tài liệu mở tài liệu
  const title = await page.locator('button.doc-row').first().getAttribute('aria-label');
  await page.locator('button.doc-row').first().focus();
  // danh sách được dựng lại từ đầu mỗi lần trang chủ nạp lại (vừa trở về trang chủ, vừa đổi tên / xoá...): tiêu điểm bàn
  // phím phải ở lại đúng dòng — mất tiêu điểm thì phím Enter không mở gì (máy chậm: lần nạp lại rơi đúng vào lúc người
  // dùng vừa Tab tới dòng tài liệu)
  for (const more of [false, true]) {
    const sel = more ? '.doc-list .row button:not(.doc-row)' : 'button.doc-row';
    await page.locator(sel).first().focus();
    const kept = await page.evaluate(async (m) => {
      const before = document.activeElement;
      await window.__qtl.home.reload();
      const a = document.activeElement;
      return {
        replaced: a !== before,
        inList: !!(a && a.closest('.doc-list')),
        row: !!(a && a.classList.contains('doc-row')),
        label: a ? a.getAttribute('aria-label') : null,
        first: !!(a && a.closest('.row') === document.querySelector('.doc-list .row')),
      };
    }, more);
    check(kept.inList && kept.first && kept.row === !more, 'Danh sách trang chủ nạp lại làm mất tiêu điểm bàn phím ở ' + (more ? 'nút "Tùy chọn tài liệu"' : 'dòng tài liệu') + ': ' + JSON.stringify(kept));
    check(kept.label === (more ? 'Tùy chọn tài liệu' : title), 'Danh sách nạp lại đưa tiêu điểm sang phần tử khác: ' + JSON.stringify(kept));
  }
  await page.locator('button.doc-row').first().focus();
  a = await active();
  check(a && a.label === title && a.ring, 'Dòng tài liệu nhận tiêu điểm bàn phím mà không có viền báo: ' + JSON.stringify(a));
  // nạp lại đúng lúc người dùng sắp gõ Enter: vẫn mở tài liệu
  await s.tapReady();
  await page.evaluate(() => window.__qtl.home.reload());
  await page.keyboard.press('Enter');
  await s.screen('Tài liệu');
  check((await page.locator('section.screen:not([aria-hidden="true"])').last().locator('.topbar .title').textContent()) === title, 'Enter trên dòng tài liệu mở sai tài liệu');
  // màn hình phía sau không còn nhận tiêu điểm bàn phím
  await page.evaluate(() => {
    if (document.activeElement) document.activeElement.blur();
  });
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const sc = el.closest('section.screen');
      return sc ? sc.getAttribute('aria-label') : '(ngoài màn hình)';
    });
    check(where === null || where === 'Tài liệu', 'Tab ở màn hình Tài liệu lọt xuống màn hình "' + where + '" phía sau');
  }
});

step('Trình duyệt hết chỗ lưu (hạn mức nhỏ): báo rõ, không mất tài liệu cũ, xoá bớt thì dùng tiếp được', async (t) => {
  if (t.browser !== 'chromium') {
    t.note('Hết chỗ lưu: chỉ thử trên Chromium (cần lệnh đặt hạn mức lưu trữ của trình duyệt).');
    return;
  }
  const MB = 1024 * 1024;
  // 1. đo chỗ mà bộ lưu sẵn (dùng ngoại tuyến) chiếm, trên một phiên không giới hạn
  const s0 = await t.open();
  await s0.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
  const base = await s0.page.evaluate(async () => (await navigator.storage.estimate()).usage);
  await s0.close();
  check(base > 3 * MB, 'Bộ lưu sẵn chỉ chiếm ' + base + ' byte — chưa lưu xong mà đã báo sẵn sàng?');
  // 2. phiên mới, hạn mức = bộ lưu sẵn + 2,4 MB: đủ cho hai tài liệu nhỏ, không đủ thêm một trang 12 MP (ảnh gốc + ảnh
  //    kết quả ~2,2 MB). Đặt hạn mức TRƯỚC khi trang ghi gì: IndexedDB nhớ tạm chỗ còn trống, đặt sau thì chưa có tác dụng
  const s = await t.open({ noStart: true });
  const page = s.page;
  const cdp = await s.ctx.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(t.env.url).origin, quotaSize: Math.round(base + 2.4 * MB) });
  await s.start();
  await s.toast('Đã sẵn sàng dùng khi không có mạng', 60000);
  await page.evaluate(() => {
    window.__t.toasts = [];
    let last = null;
    new MutationObserver(() => {
      const el = document.querySelector('.toast');
      if (el && el !== last) {
        last = el;
        window.__t.toasts.push(el.textContent);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  const full = async () => (await page.evaluate(() => window.__t.toasts)).filter((x) => x.includes('hết dung lượng lưu trữ'));
  await s.makeDocument([t.img('doc_4_beige.jpg')]);
  await s.home();
  await s.makeDocument([t.img('doc_5_blue.jpg')]);
  await s.home();
  check((await full()).length === 0, 'Hai tài liệu nhỏ đã báo hết chỗ — hạn mức thử đặt quá thấp: ' + (await full())[0]);
  check((await docCount(s)) === 2, 'Không tạo được hai tài liệu nhỏ trong hạn mức');
  // 3. nhập trang lớn: tới bước nào đó (lưu ảnh gốc, dựng ảnh kết quả, bấm ✓) phải báo hết chỗ, không được im lặng
  let where = null;
  for (let round = 0; round < 3 && !where; round++) {
    await s.pick(() => s.tap('Nhập ảnh'), [t.extra('big12mp.jpg')]);
    const reached = async (label, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if ((await full()).length) return 'full';
        if ((await s.top()) === label) return 'screen';
        await sleep(200);
      }
      return 'timeout';
    };
    let r = await reached('Cắt trang', 60000);
    if (r === 'full') {
      where = 'lúc lưu ảnh gốc';
      break;
    }
    check(r === 'screen', 'Nhập trang lớn: không tới màn hình cắt, cũng không báo gì');
    await s.tap('Tiếp tục');
    r = await reached('Chỉnh sửa', 60000);
    check(r !== 'timeout', 'Nhập trang lớn: bấm Tiếp tục xong không tới màn hình chỉnh sửa, cũng không báo gì');
    // chờ ảnh kết quả dựng xong (hoặc báo hết chỗ)
    const end = Date.now() + 90000;
    while (Date.now() < end && !(await full()).length) {
      const st = await page.evaluate(() => {
        const sc = window.__qtl.topScreen();
        const d = sc.debug && sc.debug.doc;
        return d ? { busy: window.__qtl.Processor.busy(d), current: d.pages.every((p) => window.__qtl.Processor.isCurrent(p)) } : null;
      });
      if (st && !st.busy && st.current) break;
      await sleep(300);
    }
    if ((await full()).length) {
      where = 'lúc dựng ảnh kết quả';
      break;
    }
    await s.tap('Xong');
    r = await reached('Tài liệu', 60000);
    if (r === 'full') {
      where = 'lúc bấm ✓';
      break;
    }
    check(r === 'screen', 'Bấm ✓ xong không tới màn hình tài liệu, cũng không báo gì');
    await s.home();
  }
  check(where, 'Nhập ba trang 12 MP vượt hạn mức lưu trữ mà ứng dụng không báo hết chỗ lần nào (đã lưu ' + (await docCount(s)) + ' tài liệu)');
  const said = (await full())[0];
  t.note('Hết chỗ lưu (' + t.browser + ', hạn mức = bộ lưu sẵn ' + (base / MB).toFixed(2) + ' MB + 2,4 MB): báo "' + said + '" ' + where);
  check(/hãy xoá bớt tài liệu cũ/.test(said), 'Lời báo hết chỗ không chỉ cách xử lý: ' + said);
  await t.shot(s, 'quota_full');
  // ở màn hình chỉnh sửa: bấm ✓ khi không lưu được thì ở lại, có báo (không đóng im lặng với tài liệu hỏng)
  if ((await s.top()) === 'Chỉnh sửa') {
    await noToast(s);
    await s.tap('Xong');
    await sleep(3000);
    const top = await s.top();
    check(top === 'Tài liệu' || (await full()).length >= 2, 'Bấm ✓ lúc hết chỗ: không lưu được mà cũng không báo gì (đang ở "' + top + '")');
  }
  // 4. về trang chủ (tài liệu đang quét dở thì bỏ): hai tài liệu cũ còn nguyên, mở và xuất PDF được
  for (let i = 0; i < 5 && (await s.top()) !== 'Quét tài liệu'; i++) {
    // nút Quay lại của trình duyệt: ở màn hình cắt là bỏ ảnh vừa nhập, ở trình chỉnh sửa của tài liệu mới thì hỏi có bỏ không
    await s.tapReady();
    await s.back();
    await sleep(700);
    if ((await s.dialogLabel()) === 'Bỏ tài liệu này?') await s.tap('Bỏ', { scope: s.dialog() });
    await sleep(700);
  }
  await s.screen('Quét tài liệu');
  const rows = page.locator('.doc-list .doc-row');
  const n0 = await rows.count();
  check(n0 >= 2, 'Sau khi hết chỗ chỉ còn ' + n0 + ' tài liệu (hai tài liệu cũ phải còn)');
  await s.tap(rows.last());
  await s.screen('Tài liệu');
  await s.idle();
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('quota'), 120000);
  const info = readPdf(pdf.bytes);
  check(info.pages === 1, 'Tài liệu cũ xuất PDF lúc hết chỗ: ' + info.pages + ' trang (cần 1)');
  await s.home();
  // 5. xoá một tài liệu cũ: có chỗ lại, nhập ảnh nhỏ được (trình duyệt dọn file đã xoá chậm vài giây: thử lại vài lần)
  await s.tap(page.locator('.doc-list [role=listitem]').first().getByRole('button', { name: 'Tùy chọn tài liệu' }));
  await s.menuItem('Xoá');
  await s.tap('Xoá', { scope: await s.waitDialog('Xoá tài liệu?') });
  await page.waitForFunction((n) => document.querySelectorAll('.doc-list .doc-row').length === n - 1, n0, { timeout: 10000 });
  let ok = false;
  for (let i = 0; i < 6 && !ok; i++) {
    const before = (await full()).length;
    await noToast(s);
    await s.pick(() => s.tap('Nhập ảnh'), [t.img('doc_1_wood.jpg')]);
    const end = Date.now() + 30000;
    while (Date.now() < end && (await s.top()) !== 'Cắt trang' && (await full()).length === before) await sleep(200);
    if ((await s.top()) === 'Cắt trang') {
      await s.tap('Tiếp tục');
      await s.screen('Chỉnh sửa', 60000);
      await s.idle();
      if ((await full()).length === before) {
        await s.tap('Xong');
        await s.screen('Tài liệu', 60000);
        ok = (await full()).length === before;
        await s.home();
      } else {
        await s.tap(page.locator('section.screen:not([aria-hidden="true"])').last().getByRole('button', { name: 'Quay lại', exact: true }));
        await s.tap('Bỏ', { scope: await s.waitDialog('Bỏ tài liệu này?') });
        await s.screen('Quét tài liệu');
      }
    }
    if (!ok) await sleep(4000);
  }
  check(ok, 'Đã xoá bớt một tài liệu mà vẫn không nhập được ảnh nhỏ (vẫn báo hết chỗ)');
  check((await rows.count()) === n0, 'Sau khi xoá một và thêm một, danh sách có ' + (await rows.count()) + ' tài liệu (cần ' + n0 + ')');
  // lỗi hết chỗ được ghi ở mức cảnh báo (đã báo cho người dùng), không phải lỗi chương trình
  s.allow(/QuotaExceededError|hết dung lượng lưu trữ/);
});

step('Kéo thả và dán ảnh vào trang chủ (máy tính)', async (t) => {
  const s = await t.open({ viewport: { width: 1280, height: 800 } });
  const page = s.page;
  const home = 'section[aria-label="Quét tài liệu"]';
  const transfer = (files) => page.evaluateHandle((items) => {
    const dt = new DataTransfer();
    for (const it of items) {
      const bin = atob(it.b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      dt.items.add(new File([u8], it.name, { type: it.type }));
    }
    return dt;
  }, fileItems(files));
  const hint = page.getByText('Thả ảnh vào đây để quét');
  // kéo file vào: hiện gợi ý; kéo ra: ẩn
  let dt = await transfer([t.img('doc_1_wood.jpg')]);
  await page.dispatchEvent(home, 'dragenter', { dataTransfer: dt });
  await hint.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {
    throw new Fail('Kéo ảnh vào trang chủ không hiện gợi ý thả');
  });
  await t.shot(s, 'desktop_drop_hint');
  await page.dispatchEvent(home, 'dragleave', { dataTransfer: dt });
  await hint.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {
    throw new Fail('Kéo ảnh ra khỏi trang chủ mà gợi ý thả vẫn còn');
  });
  // thả một ảnh -> màn hình cắt
  await page.dispatchEvent(home, 'dragenter', { dataTransfer: dt });
  await page.dispatchEvent(home, 'dragover', { dataTransfer: dt });
  await page.dispatchEvent(home, 'drop', { dataTransfer: dt });
  await s.screen('Cắt trang', 60000).catch(() => {
    throw new Fail('Thả một ảnh vào trang chủ: không mở màn hình cắt');
  });
  check(await hint.isHidden(), 'Sau khi thả gợi ý vẫn còn');
  await t.shot(s, 'desktop_crop');
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await t.shot(s, 'desktop_editor');
  await s.finishToDocument();
  await t.shot(s, 'desktop_document');
  await s.home();
  await t.shot(s, 'desktop_home');
  // thả hai ảnh + một file văn bản: nhập hai ảnh
  dt = await transfer([t.img('doc_4_beige.jpg'), t.extra('note.txt'), t.img('doc_5_blue.jpg')]);
  await page.dispatchEvent(home, 'drop', { dataTransfer: dt });
  await s.screen('Chỉnh sửa', 90000);
  let d = await s.idle(120000);
  check(d.pages.length === 2, 'Thả hai ảnh + một file văn bản được ' + d.pages.length + ' trang');
  await s.finishToDocument();
  await s.home();
  // thả thứ không phải ảnh
  await noToast(s);
  dt = await transfer([t.extra('note.txt'), t.extra('clip.pdf')]);
  await page.dispatchEvent(home, 'drop', { dataTransfer: dt });
  await s.toast('Không đọc được ảnh');
  check((await s.top()) === 'Quét tài liệu' && (await docCount(s)) === 2, 'Thả file không phải ảnh mà tạo tài liệu');
  // dán ảnh (Ctrl+V) ở trang chủ
  await noToast(s);
  const paste = async (files) => {
    const h = await transfer(files);
    await page.evaluate((x) => {
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: x, bubbles: true, cancelable: true }));
    }, h);
  };
  const pasteWorks = await page.evaluate(() => {
    try {
      const x = new DataTransfer();
      return new ClipboardEvent('paste', { clipboardData: x }).clipboardData === x;
    } catch (e) {
      return false;
    }
  });
  if (!pasteWorks) {
    t.note('Dán ảnh: trình duyệt ' + t.browser + ' không cho tạo sự kiện dán có dữ liệu — không thử');
    return;
  }
  await paste([t.img('doc_2_dark.jpg')]);
  await s.screen('Cắt trang', 60000).catch(() => {
    throw new Fail('Dán một ảnh ở trang chủ: không mở màn hình cắt');
  });
  // dán khi không ở trang chủ: bỏ qua
  await paste([t.img('doc_3_gray.jpg')]);
  await sleep(800);
  check((await s.top()) === 'Cắt trang' && (await s.screenCount()) === 2, 'Dán ảnh ở màn hình cắt mà vẫn nhập');
  await s.back();
  await s.screen('Quét tài liệu');
  // dán khi đang mở hộp thoại: bỏ qua
  await s.tap('Tùy chọn khác');
  await s.waitDialog('Quét Tài Liệu');
  await paste([t.img('doc_3_gray.jpg')]);
  await sleep(800);
  check((await s.top()) === 'Quét tài liệu' && (await s.dialogLabel()) === 'Quét Tài Liệu', 'Dán ảnh khi đang mở thực đơn mà vẫn nhập');
  await page.keyboard.press('Escape');
  await s.noDialog();
  // dán chữ vào ô tìm kiếm vẫn như thường
  await page.getByLabel('Tìm kiếm').focus();
  await page.keyboard.insertText('scan');
  check((await page.getByLabel('Tìm kiếm').inputValue()) === 'scan', 'Ô tìm kiếm không nhận chữ');
  check((await docCount(s)) === 2, 'Số tài liệu đổi sau các lần dán bị bỏ qua');
});

step('Hai thẻ cùng lúc: thẻ mở sau chờ; "Dùng ở đây" thì thẻ kia nhường; đóng thẻ đang chạy thì thẻ chờ tự chạy', async (t) => {
  const a = await t.open();
  if (!(await a.page.evaluate(() => !!(navigator.locks && navigator.locks.request)))) {
    t.note('Hai thẻ: trình duyệt ' + t.browser + ' không có Web Locks — không có lớp bảo vệ, không thử');
    return;
  }
  // thẻ A đang quét dở một tài liệu mới (chưa bấm ✓)
  let d = await a.importToEditor([t.img('doc_1_wood.jpg')]);
  const id = d.id;
  const waitingText = 'đang mở ở một thẻ hoặc cửa sổ khác';
  // thẻ B mở sau: không khởi động, không đụng tới bản nháp của A
  const b = await t.tab(a, { noStart: true });
  await b.page.locator('#boot').getByText(waitingText).waitFor({ timeout: 20000 }).catch(() => {
    throw new Fail('Thẻ thứ hai không báo ứng dụng đang mở ở thẻ khác');
  });
  await sleep(500);
  check(await b.page.evaluate(() => window.__qtl.ready === false && !document.querySelector('section.screen')), 'Thẻ thứ hai vẫn khởi động khi thẻ đầu đang chạy');
  await t.shot(b, 'second_tab_waiting');
  await a.tap('Bên trái');
  d = await a.idle();
  check(d.draft === true && d.pages[0].rot === 270, 'Thẻ đầu không còn làm việc bình thường khi thẻ thứ hai mở');
  // "Dùng ở đây": A nhường (thành thẻ chờ), B chạy và khôi phục tài liệu A đang quét dở
  await b.page.getByRole('button', { name: 'Dùng ở đây' }).click();
  await settled(b);
  await b.toast('Đã khôi phục 1 tài liệu đang quét dở');
  await a.page.locator('#boot').getByText(waitingText).waitFor({ timeout: 20000 }).catch(() => {
    throw new Fail('Bấm "Dùng ở đây" mà thẻ kia không nhường');
  });
  check(await a.page.evaluate(() => !document.querySelector('section.screen')), 'Thẻ đã nhường vẫn còn màn hình của ứng dụng');
  const rowsB = b.page.locator('.doc-list .doc-row');
  await rowsB.first().waitFor({ state: 'visible', timeout: 10000 });
  check((await rowsB.count()) === 1, 'Thẻ B thấy ' + (await rowsB.count()) + ' tài liệu');
  await b.tap(rowsB.first());
  await b.screen('Tài liệu');
  d = await b.idle();
  check(d.id === id && !d.draft && d.pages[0].rot === 270, 'Tài liệu chuyển sang thẻ B bị sai (xoay ' + d.pages[0].rot + ', nháp ' + d.draft + ')');
  // đóng thẻ B: thẻ A tự chạy tiếp, thấy đúng tài liệu đó, không báo khôi phục lần nữa
  await b.page.close();
  await settled(a);
  const rowsA = a.page.locator('.doc-list .doc-row');
  await rowsA.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
    throw new Fail('Thẻ chờ chạy lại mà không thấy tài liệu');
  });
  check((await rowsA.count()) === 1 && !(await a.page.locator('.toast', { hasText: 'khôi phục' }).count()), 'Thẻ A chạy lại: danh sách / thông báo sai');
  check(await a.page.locator('#boot').count() === 0 || await a.page.locator('#boot').isHidden(), 'Thẻ A chạy lại mà lời báo chờ vẫn còn');
  // thẻ C mở khi A đang chạy, rồi A đóng: C tự chạy
  const c = await t.tab(a, { noStart: true });
  await c.page.locator('#boot').getByText(waitingText).waitFor({ timeout: 20000 });
  await a.page.close();
  await settled(c);
  await c.page.locator('.doc-list .doc-row').first().waitFor({ state: 'visible', timeout: 10000 });
  check((await docCount(c)) === 1, 'Thẻ C thấy ' + (await docCount(c)) + ' tài liệu');
});

// ================================================================== cỡ màn hình, phóng to, bàn phím

/** Lỗi bố cục của màn hình / hộp thoại trên cùng ở cỡ cửa sổ hiện tại (mảng rỗng = không có). */
const layoutIssues = (s) => s.page.evaluate(() => {
  const out = [];
  const W = window.innerWidth, H = window.innerHeight;
  const de = document.documentElement;
  if (de.scrollWidth > W + 1) out.push('trang tràn ngang ' + (de.scrollWidth - W) + ' px');
  if (de.scrollHeight > H + 1) out.push('trang tràn dọc ' + (de.scrollHeight - H) + ' px');
  const layers = document.querySelectorAll('.modal-layer');
  const pad = document.querySelector('.pad-layer:not([hidden])');
  const top = layers.length ? layers[layers.length - 1] : pad || window.__qtl.topScreen().el;
  const scrolls = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
      if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1) return true;
    }
    return false;
  };
  const name = (b) => b.getAttribute('aria-label') || b.textContent.trim().slice(0, 24) || b.className;
  const seen = [];
  for (const b of top.querySelectorAll('button, input, textarea, [role=checkbox], [role=radio]')) {
    if (b.closest('[hidden]') || b.closest('[inert]') || b.type === 'file') continue;
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    if (cs.visibility === 'hidden' || cs.display === 'none' || !r.width || !r.height) continue;
    const inScroll = scrolls(b);
    if ((r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) && !inScroll) out.push('"' + name(b) + '" nằm ngoài màn hình');
    if ((r.width < 24 || r.height < 24) && b.tagName === 'BUTTON') out.push('nút "' + name(b) + '" quá nhỏ để chạm (' + Math.round(r.width) + ' x ' + Math.round(r.height) + ')');
    if (!inScroll) seen.push([b, r]);
  }
  // hai nút không nằm trong vùng cuộn đè lên nhau
  for (let i = 0; i < seen.length; i++) {
    for (let j = i + 1; j < seen.length; j++) {
      const [a, ra] = seen[i], [b, rb] = seen[j];
      if (a.contains(b) || b.contains(a)) continue;
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w > 6 && h > 6) out.push('"' + name(a) + '" đè lên "' + name(b) + '"');
    }
  }
  // dải thông báo ("Có bản cập nhật") chiếm chỗ riêng: không che nút nào của màn hình, nút của nó đủ lớn và nằm trong màn hình
  const banner = document.querySelector('.banner');
  if (banner) {
    const rb = banner.getBoundingClientRect();
    if (!layers.length && !pad) {
      for (const [b, r] of seen) {
        if (r.left < rb.right - 1 && r.right > rb.left + 1 && r.top < rb.bottom - 1 && r.bottom > rb.top + 1) out.push('"' + name(b) + '" bị dải thông báo che');
      }
      const ra = document.getElementById('app').getBoundingClientRect();
      if (Math.abs(ra.top - rb.bottom) > 1 || Math.abs(ra.bottom - H) > 1) out.push('màn hình không nằm ngay dưới dải thông báo (' + Math.round(ra.top) + '-' + Math.round(ra.bottom) + ', dải tới ' + Math.round(rb.bottom) + ')');
    }
    for (const b of banner.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) out.push('nút "' + name(b) + '" của dải thông báo nằm ngoài màn hình');
      if (r.width < 24 || r.height < 24) out.push('nút "' + name(b) + '" của dải thông báo quá nhỏ để chạm');
    }
  }
  // hộp thoại nằm trọn trong màn hình
  const dlg = layers.length ? top.querySelector('.dialog') : null;
  if (dlg) {
    const r = dlg.getBoundingClientRect();
    if (r.left < -1 || r.right > W + 1 || r.top < -1 || r.bottom > H + 1) out.push('hộp thoại "' + dlg.getAttribute('aria-label') + '" tràn màn hình');
  }
  // trang đang xem phải thấy được
  if (!layers.length && !pad) {
    const img = top.querySelector('.stage .page');
    if (img) {
      const r = img.getBoundingClientRect();
      const vw = Math.min(r.right, W) - Math.max(r.left, 0), vh = Math.min(r.bottom, H) - Math.max(r.top, 0);
      if (vw < 60 || vh < 60) out.push('trang chỉ còn thấy ' + Math.round(vw) + ' x ' + Math.round(vh) + ' điểm');
    }
  }
  return out;
});

const VIEWS = [['điện thoại nhỏ', 320, 568], ['điện thoại ngang', 740, 360], ['máy tính bảng', 768, 1024], ['máy tính', 1366, 768], ['điện thoại', 412, 915]];

/** Kiểm bố cục của trạng thái hiện tại ở mọi cỡ màn hình (kết thúc ở cỡ điện thoại dọc); lỗi dồn vào problems. */
async function sweepViews(t, s, label, problems, shots = []) {
  for (const [vn, w, h] of VIEWS) {
    await s.page.setViewportSize({ width: w, height: h });
    await sleep(250);
    for (const x of await layoutIssues(s)) problems.push(label + ' @ ' + vn + ' ' + w + 'x' + h + ': ' + x);
    if (shots.includes(vn)) await t.shot(s, 'view_' + fold(label).replace(/[^a-z0-9]+/g, '_') + '_' + w + 'x' + h);
  }
}

step('Xoay ngang / dọc và các cỡ màn hình (320 px, ngang, máy tính bảng, máy tính): bố cục không vỡ, thao tác vẫn đúng chỗ', async (t) => {
  const s = await t.open();
  const page = s.page;
  const problems = [];
  const sweep = (label, shots = []) => sweepViews(t, s, label, problems, shots);
  await s.makeDocument([t.img('doc_1_wood.jpg'), t.img('doc_4_beige.jpg')]);
  await s.home();
  await sweep('Trang chủ', ['điện thoại nhỏ', 'điện thoại ngang']);
  await s.tap('Tùy chọn khác');
  await s.waitDialog('Quét Tài Liệu');
  await sweep('Thực đơn trang chủ');
  await s.menuItem('Giới thiệu & giấy phép');
  await s.waitDialog('Giới thiệu');
  await sweep('Giới thiệu', ['điện thoại nhỏ', 'điện thoại ngang']);
  await s.tap('Giấy phép', { scope: s.dialog() });
  await s.waitDialog('Giấy phép');
  await sweep('Giấy phép', ['điện thoại ngang']);
  await page.keyboard.press('Escape');
  await s.waitDialog('Giới thiệu');
  await page.keyboard.press('Escape');
  await s.noDialog();
  // màn hình cắt
  await s.pick(() => s.tap('Nhập ảnh'), [t.img('doc_5_blue.jpg')]);
  await s.screen('Cắt trang', 60000);
  await sweep('Cắt trang', ['điện thoại nhỏ', 'điện thoại ngang']);
  // ở màn hình ngang: các tay cầm nằm trong khung, kéo góc vẫn đúng chỗ
  await page.setViewportSize({ width: 740, height: 360 });
  await sleep(300);
  const q0 = await page.evaluate(() => window.__qtl.topScreen().debug.quad());
  const p0 = await page.evaluate(() => {
    const d = window.__qtl.topScreen().debug;
    return [0, 1, 2, 3].map((i) => d.toScreen(i));
  });
  for (const [x, y] of p0) check(x >= 0 && x <= 740 && y >= 0 && y <= 360, 'Màn hình cắt nằm ngang: tay cầm góc nằm ngoài màn hình (' + Math.round(x) + ', ' + Math.round(y) + ')');
  await s.drag([p0[0], [p0[0][0] + 30, p0[0][1] + 20]], 6);
  const q1 = await page.evaluate(() => window.__qtl.topScreen().debug.quad());
  check(q1[0] > q0[0] + 20 && q1[1] > q0[1] + 20 && Math.abs(q1[4] - q0[4]) < 1 && Math.abs(q1[5] - q0[5]) < 1, 'Màn hình cắt nằm ngang: kéo góc trên trái không đổi đúng góc đó: ' + q0.map(Math.round) + ' -> ' + q1.map(Math.round));
  // xoay về dọc: vùng cắt giữ nguyên
  await page.setViewportSize({ width: 412, height: 915 });
  await sleep(300);
  const q2 = await page.evaluate(() => window.__qtl.topScreen().debug.quad());
  check(q2.every((v, i) => Math.abs(v - q1[i]) < 0.5), 'Xoay màn hình làm đổi vùng cắt');
  // trả về vùng máy tìm: ở màn hình ngang ảnh rất nhỏ, kéo 30 điểm đã làm méo cả trang — các bước sau cần trang không méo
  await s.tap(page.getByRole('radio', { name: 'Tự động cắt' }));
  const q3 = await page.evaluate(() => window.__qtl.topScreen().debug.quad());
  check(q3.every((v, i) => Math.abs(v - q0[i]) < 0.5), 'Bật lại "Tự động cắt" không trả về vùng máy tìm: ' + q3.map(Math.round));
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await sweep('Chỉnh sửa', ['điện thoại nhỏ', 'điện thoại ngang', 'máy tính bảng']);
  await s.tap('Bộ lọc');
  await page.locator('.filter-panel').waitFor({ state: 'visible' });
  await sweep('Bảng bộ lọc', ['điện thoại nhỏ', 'điện thoại ngang']);
  await s.tap('Đóng bộ lọc');
  await s.tap('Tiêu đề trang');
  await s.waitDialog('Tiêu đề trang');
  await sweep('Hộp thoại tiêu đề trang', ['điện thoại ngang']);
  await page.keyboard.press('Escape');
  await s.noDialog();
  // Xóa thông minh ở màn hình ngang: vẽ đúng chỗ
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  await sweep('Xóa thông minh', ['điện thoại nhỏ', 'điện thoại ngang']);
  await page.setViewportSize({ width: 740, height: 360 });
  await sleep(300);
  let P = await s.mapper();
  await s.tap('Hình chữ nhật');
  await s.drag([P(0.2, 0.3), P(0.8, 0.5)]);
  await s.editReady();
  const op = await page.evaluate(() => {
    const d = window.__qtl.topScreen().debug;
    const o = d.ops;
    return { n: o.length, last: o[o.length - 1], size: d.size() };
  });
  check(op.n === 1 && op.last.k === 1, 'Màn hình ngang: không ghi được nét xoá hình chữ nhật: ' + JSON.stringify(op.last));
  await page.setViewportSize({ width: 412, height: 915 });
  await sleep(300);
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  await s.idle();
  const [hole, keep] = await s.measure(0, [{ box: [0.24, 0.33, 0.76, 0.47], kind: 'dark' }, { box: [0.2, 0.55, 0.8, 0.7], kind: 'dark' }]);
  check(hole < 0.003 && keep > 0.01, 'Vẽ ở màn hình ngang xoá sai chỗ (trong vùng ' + hole.toFixed(4) + ', ngoài vùng ' + keep.toFixed(4) + ')');
  // Đánh dấu + khung ký tên
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  await sweep('Đánh dấu', ['điện thoại nhỏ', 'điện thoại ngang']);
  await s.tap('Ký tên');
  await page.locator('.pad-layer:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });
  await sweep('Khung ký tên', ['điện thoại nhỏ', 'điện thoại ngang']);
  // ký ở màn hình ngang rồi lưu: chữ ký vào trang
  await page.setViewportSize({ width: 740, height: 360 });
  await sleep(300);
  await s.dragIn(page.getByLabel('Khung ký tên'), [[0.2, 0.6], [0.4, 0.3], [0.6, 0.7], [0.8, 0.4]], 8);
  await s.tap('Lưu chữ ký');
  await page.locator('.pad-layer').waitFor({ state: 'hidden', timeout: 10000 });
  await page.setViewportSize({ width: 412, height: 915 });
  await sleep(300);
  const marks = await page.evaluate(() => window.__qtl.topScreen().debug.marks());
  check(marks.length === 1 && marks[0].type === 3 && /^sg_/.test(marks[0].file || ''), 'Ký ở màn hình ngang không tạo chữ ký trên trang: ' + JSON.stringify(marks).slice(0, 120));
  await s.tap('Áp dụng');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await s.finishToDocument();
  await sweep('Tài liệu', ['điện thoại nhỏ', 'điện thoại ngang', 'máy tính bảng']);
  await s.tap('Tùy chọn khác');
  await page.locator('.modal-layer .dialog').waitFor({ state: 'visible', timeout: 10000 });
  await sweep('Thực đơn tài liệu', ['điện thoại ngang']);
  await page.keyboard.press('Escape');
  await s.noDialog();
  // xoay màn hình giữa lúc đang chuyển sang Word: hộp thoại chờ còn nguyên, kết quả vẫn ra
  await s.tap('Word');
  const [docx] = await Promise.all([
    s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('views'), 240000),
    (async () => {
      await page.locator('.dialog[aria-label="Đang xử lý"]').waitFor({ state: 'visible', timeout: 30000 });
      await sweep('Hộp thoại chờ');
    })(),
  ]);
  const wd = readDocx(docx[0].bytes);
  const stats = await page.evaluate(() => window.__qtlWordStats);
  t.log('Word khi xoay màn hình: ' + wd.lines.length + ' dòng, ' + wd.tables.length + ' bảng, ' + JSON.stringify(stats));
  check(stats.engine === true && stats.textPages === 1 && stats.words >= 40, 'Xoay màn hình khi đang chuyển sang Word: file Word thiếu chữ (' + stats.words + ' từ)');
  if (problems.length) {
    for (const x of problems.slice(0, 40)) t.log(x);
    throw new Fail(problems.length + ' lỗi bố cục, vd.: ' + problems.slice(0, 3).join(' | '));
  }
});

step('Phóng to trang (lăn chuột, chạm đúp, chụm / dang hai ngón tới 6 lần; giữ mức phóng khi đổi bộ lọc; vẽ đúng chỗ khi đang phóng)', async (t) => {
  const s = await t.open({ touch: t.browser === 'chromium' });
  const page = s.page;
  await s.importToEditor([t.img('edit_page.jpg'), t.img('doc_4_beige.jpg')], { timeout: 120000 });
  const view = () => page.evaluate(() => {
    const v = window.__qtl.topScreen().debug.view;
    const b = v.el.getBoundingClientRect();
    return { zoom: v.zoom, tx: v.tx, ty: v.ty, x: b.left, y: b.top, w: b.width, h: b.height };
  });
  let v = await view();
  check(Math.abs(v.zoom - 1) < 1e-6, 'Trang mới mở phải vừa khung (mức phóng ' + v.zoom + ')');
  const cx = v.x + v.w / 2, cy = v.y + v.h / 2;
  // lăn chuột: phóng tại chỗ con trỏ, tối đa 6 lần, không nhỏ hơn vừa khung
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -300);
  await sleep(200);
  v = await view();
  check(v.zoom > 1.3 && v.zoom <= 6, 'Lăn chuột không phóng to trang (mức phóng ' + v.zoom.toFixed(2) + ')');
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -600);
  await sleep(200);
  v = await view();
  check(Math.abs(v.zoom - 6) < 1e-6, 'Phóng tối đa phải là 6 lần, đang là ' + v.zoom.toFixed(2));
  await t.shot(s, 'zoom_max');
  // đang phóng: kéo là dời ảnh, không sang trang khác
  const tx0 = v.tx;
  await s.drag([[cx + 60, cy], [cx - 90, cy]], 6);
  v = await view();
  check(Math.abs(v.tx - tx0 + 150) < 3, 'Kéo khi đang phóng không dời ảnh đúng 150 điểm (' + (v.tx - tx0).toFixed(1) + ')');
  check((await page.evaluate(() => window.__qtl.topScreen().debug.index())) === 0, 'Kéo khi đang phóng lại sang trang khác');
  // đổi bộ lọc: giữ mức phóng và vị trí
  const before = await view();
  await s.tap('Bộ lọc');
  await pickFilter(s, 'Thần kỳ', F.PRO);
  await sleep(300);
  v = await view();
  check(Math.abs(v.zoom - before.zoom) < 1e-6, 'Đổi bộ lọc làm mất mức phóng (' + before.zoom.toFixed(2) + ' -> ' + v.zoom.toFixed(2) + ')');
  await s.tap('Đóng bộ lọc');
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 600);
  await sleep(200);
  v = await view();
  check(Math.abs(v.zoom - 1) < 1e-6, 'Lăn chuột thu nhỏ phải dừng ở vừa khung, đang là ' + v.zoom.toFixed(3));
  // chạm đúp: phóng 2,5 lần tại chỗ chạm; chạm đúp lần nữa: về vừa khung
  await s.tapReady();
  await page.mouse.dblclick(cx, cy);
  await sleep(250);
  v = await view();
  check(Math.abs(v.zoom - 2.5) < 1e-6, 'Chạm đúp phải phóng 2,5 lần, đang là ' + v.zoom.toFixed(2));
  await sleep(450);
  await page.mouse.dblclick(cx, cy);
  await sleep(250);
  v = await view();
  check(Math.abs(v.zoom - 1) < 1e-6, 'Chạm đúp lần hai phải về vừa khung, đang là ' + v.zoom.toFixed(2));
  // sang trang khác rồi quay lại: vừa khung
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -300);
  await s.tap('Trang sau');
  await sleep(300);
  v = await view();
  check(Math.abs(v.zoom - 1) < 1e-6, 'Sang trang khác phải về vừa khung, đang là ' + v.zoom.toFixed(2));
  await s.tap('Trang trước');
  // Xóa thông minh khi đang phóng: nét vẽ rơi đúng chỗ trên trang
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  const ev = await view();
  await page.mouse.move(ev.x + ev.w * 0.6, ev.y + ev.h * 0.55);
  await page.mouse.wheel(0, -350);
  await sleep(250);
  check((await view()).zoom > 1.5, 'Màn hình Xóa thông minh không phóng được bằng lăn chuột');
  await s.tap('Hình chữ nhật');
  const P = await s.mapper();
  const a = P(0.5, 0.5), b = P(0.62, 0.58);
  await s.drag([a, b]);
  await s.editReady();
  const op = await page.evaluate(() => {
    const dd = window.__qtl.topScreen().debug;
    const o = dd.ops;
    return { n: o.length, p: o.length ? o[o.length - 1].p : null };
  });
  check(op.n === 1 && op.p && op.p.length >= 4, 'Đang phóng: không ghi được nét xoá');
  /** Khung bao các điểm của một nét (toạ độ chuẩn hoá theo trang): [x nhỏ nhất, y nhỏ nhất, x lớn nhất, y lớn nhất]. */
  const bounds = (p) => {
    const xs = p.filter((_, i) => i % 2 === 0), ys = p.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const near = (got, want) => got.every((g, i) => Math.abs(g - want[i]) < 0.012);
  check(near(bounds(op.p), [0.5, 0.5, 0.62, 0.58]), 'Đang phóng: nét xoá lệch chỗ: ' + bounds(op.p).map((x) => x.toFixed(3)) + ' (cần 0,50 0,50 0,62 0,58)');
  if (t.browser !== 'chromium') {
    t.note('Chụm / dang hai ngón: chỉ thử trên Chromium (cần giả lập cảm ứng nhiều ngón)');
    await s.discard();
    return;
  }
  // chụm hai ngón về vừa khung rồi dang ra: mức phóng theo khoảng cách hai ngón
  const m = { x: ev.x + ev.w / 2, y: ev.y + ev.h / 2 };
  await s.pinch([[m.x - 150, m.y], [m.x + 150, m.y]], [[m.x - 20, m.y], [m.x + 20, m.y]]);
  await sleep(200);
  v = await view();
  check(Math.abs(v.zoom - 1) < 1e-6, 'Chụm hai ngón phải thu về vừa khung, đang là ' + v.zoom.toFixed(2));
  const nOps = await page.evaluate(() => window.__qtl.topScreen().debug.ops.length);
  check(nOps === 1, 'Chụm hai ngón ở màn hình Xóa thông minh lại vẽ thêm nét (' + nOps + ' nét)');
  await s.pinch([[m.x - 40, m.y], [m.x + 40, m.y]], [[m.x - 120, m.y], [m.x + 120, m.y]]);
  await sleep(200);
  v = await view();
  check(Math.abs(v.zoom - 3) < 0.25, 'Dang hai ngón ra 3 lần khoảng cách phải phóng ~3 lần, đang là ' + v.zoom.toFixed(2));
  check((await page.evaluate(() => window.__qtl.topScreen().debug.ops.length)) === 1, 'Dang hai ngón lại vẽ thêm nét xoá');
  // một ngón khi đang phóng ở màn hình vẽ: vẽ (không dời ảnh)
  const P2 = await s.mapper();
  const c1 = P2(0.45, 0.45), c2 = P2(0.55, 0.5);
  const tx1 = v.tx;
  await s.touch([c1, [(c1[0] + c2[0]) / 2, (c1[1] + c2[1]) / 2], c2].map((p) => [p]));
  await s.editReady();
  v = await view();
  check(Math.abs(v.tx - tx1) < 1, 'Vẽ một ngón khi đang phóng lại dời ảnh');
  const op2 = await page.evaluate(() => {
    const o = window.__qtl.topScreen().debug.ops;
    return { n: o.length, p: o[o.length - 1].p };
  });
  check(op2.n === 2, 'Vẽ một ngón khi đang phóng không ghi nét (' + op2.n + ' nét)');
  check(near(bounds(op2.p), [0.45, 0.45, 0.55, 0.5]), 'Vẽ bằng ngón tay khi đang phóng lệch chỗ: ' + bounds(op2.p).map((x) => x.toFixed(3)) + ' (cần 0,45 0,45 0,55 0,50)');
  await s.discard();
  await s.screen('Chỉnh sửa');
  // trình chỉnh sửa: dang hai ngón phóng tới tối đa 6 lần; vuốt một ngón khi vừa khung thì sang trang
  const e2 = await view();
  const n = { x: e2.x + e2.w / 2, y: e2.y + e2.h / 2 };
  await s.pinch([[n.x - 15, n.y], [n.x + 15, n.y]], [[n.x - 160, n.y], [n.x + 160, n.y]]);
  await sleep(200);
  v = await view();
  check(Math.abs(v.zoom - 6) < 1e-6, 'Dang hai ngón quá mức phải dừng ở 6 lần, đang là ' + v.zoom.toFixed(2));
  await s.pinch([[n.x - 160, n.y], [n.x + 160, n.y]], [[n.x - 10, n.y], [n.x + 10, n.y]]);
  await sleep(200);
  check(Math.abs((await view()).zoom - 1) < 1e-6, 'Chụm hai ngón ở trình chỉnh sửa không về vừa khung');
  await s.touch([[n.x + 120, n.y], [n.x + 40, n.y], [n.x - 40, n.y], [n.x - 120, n.y]].map((p) => [p]));
  await page.waitForFunction(() => window.__qtl.topScreen().debug.index() === 1, null, { timeout: 5000 }).catch(() => {
    throw new Fail('Vuốt một ngón sang trái (khi vừa khung) không sang trang sau');
  });
});
