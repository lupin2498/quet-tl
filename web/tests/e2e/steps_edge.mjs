// Các bước kiểm thử "chỗ hiểm": thao tác lệch nhịp, dữ liệu hỏng / thiếu, việc nền bị cắt ngang, trình duyệt thu hồi tài
// nguyên… — những tình huống người dùng thật gặp mà luồng chính ở steps.mjs không đi qua. Dùng chung danh sách bước.
import { check } from './lib.mjs';
import { step } from './steps.mjs';

/**
 * Một cử chỉ bằng con trỏ giả (chạy được trên cả ba trình duyệt): bấm ở điểm đầu, di chuyển qua các điểm giữa và NHẢ ở điểm
 * cuối — không có sự kiện di chuyển nào tới điểm cuối, như khi kéo nhanh rồi nhấc ngón tay trước khung hình kế tiếp.
 * (page.mouse.up() của Playwright luôn nhả đúng chỗ của lần di chuyển cuối nên không thử được việc này.)
 */
async function flick(loc, pts) {
  await loc.evaluate((el, ps) => {
    const fire = (type, p, buttons) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, pointerId: 91, pointerType: 'touch', isPrimary: true,
      clientX: p[0], clientY: p[1], button: type === 'pointermove' ? -1 : 0, buttons,
    }));
    fire('pointerdown', ps[0], 1);
    for (const p of ps.slice(1, -1)) fire('pointermove', p, 1);
    fire('pointerup', ps[ps.length - 1], 0);
  }, pts);
}

step('Nhấc tay ở chỗ khác điểm di chuyển cuối (bút xoá, khung chữ nhật, nét đánh dấu, kéo mục, chữ ký, góc cắt): không mất đoạn cuối', async (t) => {
  const s = await t.open();
  const page = s.page;
  // gom mọi chỗ sai rồi mới báo: sáu nơi dùng chung một loại lỗi, biết hết trong một lượt chạy
  const bad = [];
  const ok = (cond, msg) => {
    if (!cond) bad.push(msg);
    return cond;
  };
  const near = (a, b, tol, what) => ok(Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol,
    what + ': dừng ở ' + a.map((v) => v.toFixed(3)).join(', ') + ' thay vì chỗ nhấc tay ' + b.map((v) => v.toFixed(3)).join(', '));
  const top = (name) => page.locator('section.screen[aria-label="' + name + '"]:not([aria-hidden="true"])').last();

  await s.importToEditor([t.img('edit_page.jpg')], {
    onCrop: async () => {
      await s.tapReady();
      const at = () => page.evaluate(() => [0, 1, 2, 3].map((i) => window.__qtl.topScreen().debug.toScreen(i)));
      const c0 = (await at())[0];
      const to = [c0[0] + 46, c0[1] + 38];
      await flick(top('Cắt trang').locator('.crop-stage'), [c0, [c0[0] + 9, c0[1] + 8], to]);
      await s.painted();
      const c1 = (await at())[0];
      ok(Math.hypot(c1[0] - to[0], c1[1] - to[1]) < 2, 'Kéo góc cắt: góc dừng cách chỗ nhấc tay ' + Math.hypot(c1[0] - to[0], c1[1] - to[1]).toFixed(0) + ' điểm ảnh');
      // chạm nhẹ vào tay cầm (tay rung một chút khi nhấc): góc đứng yên
      await flick(top('Cắt trang').locator('.crop-stage'), [c1, [c1[0] + 1.5, c1[1] + 1]]);
      await s.painted();
      const c2 = (await at())[0];
      ok(Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) < 0.5, 'Chạm nhẹ vào tay cầm làm góc cắt dời đi');
    },
  });

  // Xóa thông minh: bút và khung chữ nhật
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  let P = await s.mapper();
  const ops = () => page.evaluate(() => window.__qtl.topScreen().debug.ops.map((o) => ({ k: o.k, p: o.p })));
  const stage = () => page.evaluateHandle(() => window.__qtl.topScreen().debug.view.el).then((x) => x.asElement());
  await flick(await stage(), [P(0.12, 0.786), P(0.15, 0.786), P(0.34, 0.79)]);
  await s.editReady();
  let o = await ops();
  if (ok(o.length === 1, 'Nét xoá bằng bút không được ghi lại (' + o.length + ')')) near(o[0].p.slice(-2), [0.34, 0.79], 0.01, 'Nét xoá bằng bút');
  await s.tap('Hình chữ nhật');
  await flick(await stage(), [P(0.5, 0.60), P(0.52, 0.61), P(0.72, 0.68)]);
  await s.editReady();
  o = await ops();
  if (ok(o.length === 2, 'Khung chữ nhật không được ghi lại (' + o.length + ')')) near([o[1].p[4], o[1].p[5]], [0.72, 0.68], 0.01, 'Khung chữ nhật');
  // quẹt thật nhanh: chưa kịp có sự kiện di chuyển nào đã nhấc tay
  await flick(await stage(), [P(0.2, 0.2), P(0.4, 0.27)]);
  await s.editReady();
  o = await ops();
  if (ok(o.length === 3, 'Quẹt khung chữ nhật thật nhanh (không có sự kiện di chuyển nào) thì mất khung')) near([o[2].p[4], o[2].p[5]], [0.4, 0.27], 0.01, 'Khung chữ nhật quẹt nhanh');
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');

  // Đánh dấu: nét bút, kéo mục; khung ký tên
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  P = await s.mapper();
  const marks = () => page.evaluate(() => window.__qtl.topScreen().debug.marks().map((m) => ({ t: m.type, x: m.x, y: m.y, p: m.pts })));
  await flick(await stage(), [P(0.2, 0.3), P(0.23, 0.31), P(0.6, 0.36)]);
  let ms = await marks();
  check(ms.length === 1, 'Nét đánh dấu không được ghi lại');
  near(ms[0].p.slice(-2), [0.6, 0.36], 0.01, 'Nét đánh dấu');
  await s.tap('Ký tên');
  const pad = page.locator('.pad-layer');
  const box = await pad.getByLabel('Khung ký tên').boundingBox();
  const B = (u, v) => [box.x + u * box.width, box.y + v * box.height];
  await flick(pad.getByLabel('Khung ký tên'), [B(0.1, 0.5), B(0.2, 0.3), B(0.9, 0.62)]);
  // bề rộng nét ký đo trên vùng vẽ: nét phải chạy tới sát chỗ nhấc tay
  await s.painted();
  const right = await pad.getByLabel('Khung ký tên').evaluate((cv) => {
    const c = cv.tagName === 'CANVAS' ? cv : cv.querySelector('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let mx = -1;
    const yMax = Math.floor(c.height * 0.70);
    for (let y = 0; y < yMax; y++) {
      for (let x = c.width - 1; x > mx; x--) {
        const i = 4 * (y * c.width + x);
        if (d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] < 420) mx = x;
      }
    }
    return mx / c.width;
  });
  ok(right > 0.87, 'Chữ ký dừng ở ' + (100 * right).toFixed(0) + ' % bề rộng khung dù nhấc tay ở 90 %');
  await s.tap(pad.getByRole('button', { name: 'Lưu chữ ký' }));
  await pad.waitFor({ state: 'hidden', timeout: 10000 });
  await page.waitForFunction(() => window.__qtl.topScreen().debug.marks().length === 2, null, { timeout: 10000 });
  ms = await marks();
  const m0 = ms[1];
  await flick(await stage(), [P(m0.x, m0.y), P(m0.x + 0.03, m0.y + 0.02), P(m0.x + 0.2, m0.y + 0.15)]);
  ms = await marks();
  near([ms[1].x, ms[1].y], [m0.x + 0.2, m0.y + 0.15], 0.01, 'Kéo chữ ký trên trang');
  check(!bad.length, bad.join('; '));
});
