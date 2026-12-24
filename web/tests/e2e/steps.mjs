// Các bước kiểm thử giao diện bản web. Mỗi bước mở phiên riêng (t.open()) nên không phụ thuộc bước trước.
// Tên bước phỏng theo tests/android/run_tests.py để hai bảng kết quả so được với nhau.
import fs from 'node:fs';
import path from 'node:path';
import { check, Fail, sleep, fold, readDocx, readPdf, jpegSize } from './lib.mjs';

export const steps = [];
function step(name, fn, opts = {}) {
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
    await lic.locator('pre.license', { hasText: 'CC BY-SA 4.0' }).waitFor({ timeout: 10000 }).catch(() => {
      throw new Fail('Mất mạng: không đọc được trang giấy phép');
    });
  } finally {
    if (!closed) await srv.close();
  }
});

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
  await page.goBack();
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
  await page.goBack();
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
  await page.goBack();
  await s.screen('Tài liệu');
  await page.goBack();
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
    await s.tap('Huỷ', { scope: wait });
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
  const st = await page.evaluate(() => window.__qtlWordStats);
  check(st.engine === true, 'Bộ nhận dạng chữ không mở được');
  check(st.pages === 2 && st.textPages === 2, 'Chỉ ' + st.textPages + '/' + st.pages + ' trang thành chữ');
  const d = readDocx(docx.bytes);
  check(d.pages === 2, 'File Word có ' + d.pages + ' trang (cần 2)');
  check(Math.abs(d.pageW - 11906) <= 2 && Math.abs(d.pageH - 16838) <= 2, 'Khổ trang Word ' + d.pageW + ' x ' + d.pageH + ' không phải A4');
  const text = fold(d.lines.join(' | '));
  const want = ['bien ban', 'thiet bi', 'may in laser', 'man hinh', 'ban phim', 'chuot khong day', 'mh-003', 'mh-052', 'mh-080', 'ben giao', 'ben nhan', 'cong ty'];
  const hit = want.filter((w) => text.includes(w));
  const exact = ['BIÊN BẢN BÀN GIAO THIẾT BỊ', 'CÔNG TY TNHH MẪU', 'Độc lập - Tự do - Hạnh phúc', 'Tên thiết bị', 'Mã hiệu', 'Số lượng', 'Máy in laser',
    'Màn hình 24 inch', 'Bàn phím', 'Chuột không dây', 'Ổ cứng 1TB', 'Bộ phát Wi-Fi', 'Máy chiếu', 'Loa hội nghị', 'Bộ lưu điện', 'Cáp mạng', 'Máy quét',
    'Đèn bàn', 'BÊN GIAO', 'BÊN NHẬN'];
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

step('Chuyển sang Word khi máy không chạy được bộ nhận dạng chữ (trang vào Word dạng ảnh, có báo)', async (t) => {
  const s = await t.open({ noStart: true });
  // chặn mọi file của bộ nhận dạng: như trình duyệt không tải / không chạy được WebAssembly
  await s.ctx.route('**/vendor/tesseract/**', (r) => r.abort());
  s.allow(/tesseract|nhận dạng chữ|Failed to load resource|net::ERR_FAILED|NetworkError|importScripts|worker/i);
  await s.start();
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  await s.tap('Word');
  const [docx] = await s.download(() => s.menuItem('Lưu file Word vào máy'), 1, t.dir('word/no-ocr'), 120000);
  await s.toast('máy này không chạy được bộ nhận dạng chữ');
  const st = await s.page.evaluate(() => window.__qtlWordStats);
  check(st.engine === false && st.textPages === 0 && st.pages === 1, 'Số liệu lần chuyển: ' + JSON.stringify(st));
  const d = readDocx(docx.bytes);
  check(d.media === 1 && d.tables.length === 0 && d.lines.length === 0, 'Không có bộ nhận dạng: file Word phải là 1 ảnh trang, đang có ' + d.media + ' hình, ' + d.lines.length + ' dòng chữ');
  check(d.pages === 1, 'File Word dạng ảnh có ' + d.pages + ' trang');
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
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');
  d = await s.idle();
  check(d.pages[0].out === out1 && JSON.parse(d.pages[0].erase).length === 5, 'Bấm ✕ ở Xóa thông minh vẫn làm đổi trang');
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  await s.tap('Hoàn tác');
  await s.editReady();
  await page.goBack();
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
  // co giãn bằng tay cầm góc dưới-phải: kéo ra xa tâm -> chữ ký lớn hơn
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
  await page.goBack();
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
  check((await page.locator('section[aria-label="Tài liệu"] .topbar .title').textContent()) === 'Biên bản bàn giao', 'Tiêu đề màn hình tài liệu không đổi theo tên mới');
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
    await page.goBack();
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
