// Các bước kiểm thử "chỗ hiểm": thao tác lệch nhịp, dữ liệu hỏng / thiếu, việc nền bị cắt ngang, trình duyệt thu hồi tài
// nguyên… — những tình huống người dùng thật gặp mà luồng chính ở steps.mjs không đi qua. Dùng chung danh sách bước.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { check, jpegSize, readDocx } from './lib.mjs';
import { step } from './steps.mjs';

/** Ứng dụng bỏ mọi cú chạm tới trong ~0,35 giây sau khi màn hình / hộp thoại vừa đổi (chặn chạm đúp): chờ hết quãng đó. */
const touchable = (loc) => loc.evaluate(async () => {
  for (let i = 0; i < 500 && !window.__qtl.tapReady(); i++) await new Promise((done) => setTimeout(done, 20));
});

/**
 * Một cử chỉ bằng con trỏ giả (chạy được trên cả ba trình duyệt): bấm ở điểm đầu, di chuyển qua các điểm giữa và NHẢ ở điểm
 * cuối — không có sự kiện di chuyển nào tới điểm cuối, như khi kéo nhanh rồi nhấc ngón tay trước khung hình kế tiếp.
 * (page.mouse.up() của Playwright luôn nhả đúng chỗ của lần di chuyển cuối nên không thử được việc này.)
 */
async function flick(loc, pts) {
  await touchable(loc);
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
  await s.discard();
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

/**
 * Nhiều con trỏ giả xen kẽ nhau: mỗi phần tử là [loại, mã con trỏ, điểm, kiểu con trỏ ('touch' nếu bỏ trống), các điểm gộp].
 * Dùng cho lòng bàn tay tì lên khung ký, ngón thứ hai chạm giữa lúc kéo, bút cảm ứng, sự kiện di chuyển bị gộp.
 */
async function fingers(loc, seq) {
  await touchable(loc);
  await loc.evaluate((el, list) => {
    for (const [type, id, p, kind, merged] of list) {
      const init = {
        bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: kind || 'touch', isPrimary: id === 91,
        clientX: p[0], clientY: p[1], button: type === 'move' ? -1 : 0, buttons: type === 'up' || type === 'cancel' ? 0 : 1,
      };
      if (merged) {
        init.coalescedEvents = merged.map((q) => new PointerEvent('pointermove', { ...init, clientX: q[0], clientY: q[1] }));
      }
      el.dispatchEvent(new PointerEvent('pointer' + type, init));
    }
  }, seq);
}

/** Khung bao phần mực [trái, trên, phải, dưới] trong một vùng của khung ký (theo tỉ lệ); null khi vùng đó trắng. */
async function padInk(s, pad, u0, v0, u1, v1) {
  await s.painted();
  return pad.evaluate((cv, r) => {
    const c = cv.tagName === 'CANVAS' ? cv : cv.querySelector('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = Math.floor(r[1] * c.height); y < r[3] * c.height; y++) {
      for (let x = Math.floor(r[0] * c.width); x < r[2] * c.width; x++) {
        const i = 4 * (y * c.width + x);
        if (d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] < 420) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
      }
    }
    return x1 < 0 ? null : [x0 / c.width, y0 / c.height, x1 / c.width, y1 / c.height];
  }, [u0, v0, u1, v1]);
}

step('Ngón thứ hai chạm giữa lúc kéo mục: mục trở về chỗ cũ, không thừa bước hoàn tác; khung ký không lẫn hai ngón, không bỏ điểm gộp', async (t) => {
  const s = await t.open();
  const page = s.page;
  const bad = [];
  const ok = (cond, msg) => {
    if (!cond) bad.push(msg);
    return cond;
  };
  await s.importToEditor([t.img('edit_page.jpg')]);
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  const P = await s.mapper();
  const marks = () => page.evaluate(() => window.__qtl.topScreen().debug.marks().map((m) => ({ t: m.type, x: m.x, y: m.y, size: m.size })));
  const stage = page.locator('section.screen:not([aria-hidden="true"])').last().locator('.stage');

  // khung ký: lòng bàn tay chạm xuống giữa nét rồi rời ra; nét bị hệ thống cắt ngang (pointercancel) ở chỗ khác
  await s.tap('Ký tên');
  const pad = page.locator('.pad-layer').getByLabel('Khung ký tên');
  const box = await pad.boundingBox();
  const B = (u, v) => [box.x + u * box.width, box.y + v * box.height];
  await fingers(pad, [
    ['down', 91, B(0.1, 0.3)], ['move', 91, B(0.3, 0.3)], ['down', 92, B(0.8, 0.55)], ['move', 92, B(0.85, 0.58)],
    ['move', 91, B(0.5, 0.3)], ['up', 92, B(0.85, 0.58)], ['cancel', 91, B(0.95, 0.6)],
  ]);
  let ink = await padInk(s, pad, 0, 0, 1, 0.7);
  ok(ink && ink[2] < 0.55 && ink[3] < 0.4, 'Khung ký lẫn điểm của ngón khác / của lần huỷ: mực ở ' + JSON.stringify(ink));
  ok(ink && ink[2] > 0.47, 'Lòng bàn tay chạm vào thì nét đang ký bị cắt: mực ở ' + JSON.stringify(ink));
  // các điểm trình duyệt gộp vào một sự kiện (bút 240 Hz, màn hình 60 Hz): nét đi qua đủ các điểm
  const merges = await page.evaluate(() => {
    const e = new PointerEvent('pointermove', { coalescedEvents: [new PointerEvent('pointermove'), new PointerEvent('pointermove')] });
    return !!e.getCoalescedEvents && e.getCoalescedEvents().length === 2;
  });
  if (merges) {
    await fingers(pad, [
      ['down', 91, B(0.6, 0.15)], ['move', 91, B(0.9, 0.15), 'touch', [B(0.7, 0.4), B(0.8, 0.62), B(0.9, 0.15)]], ['up', 91, B(0.9, 0.15)],
    ]);
    ink = await padInk(s, pad, 0.58, 0, 1, 0.7);
    // (nét được làm trơn qua trung điểm nên không chạm đúng đỉnh 0,62; bỏ các điểm gộp thì cả nét nằm ở 0,15)
    ok(ink && ink[3] > 0.45, 'Khung ký bỏ các điểm gộp giữa hai khung hình: mực ở ' + JSON.stringify(ink));
  } else {
    t.note('trình duyệt không tạo được sự kiện gộp: không thử phần điểm gộp');
  }
  // lòng bàn tay tì xuống TRƯỚC rồi nằm yên, ngón chạm sau mới là ngón ký: nét có đủ, không có chấm ở chỗ lòng bàn tay
  await s.tap(page.locator('.pad-layer').getByRole('button', { name: 'Ký lại' }));
  await fingers(pad, [
    ['down', 92, B(0.85, 0.6)], ['down', 91, B(0.1, 0.25)], ['move', 92, [B(0.85, 0.6)[0] + 2, B(0.85, 0.6)[1] + 1]],
    ['move', 91, B(0.3, 0.25)], ['move', 91, B(0.5, 0.25)], ['up', 91, B(0.5, 0.25)],
    // nét thứ hai trong lúc lòng bàn tay vẫn tì trên khung
    ['down', 93, B(0.1, 0.45)], ['move', 93, B(0.3, 0.45)], ['move', 93, B(0.5, 0.45)], ['up', 93, B(0.5, 0.45)],
    ['up', 92, B(0.85, 0.6)],
  ]);
  ink = await padInk(s, pad, 0, 0, 1, 0.7);
  ok(ink && ink[0] < 0.12 && ink[1] < 0.27 && ink[2] > 0.47 && ink[3] > 0.43, 'Lòng bàn tay tì xuống trước thì ngón ký bị bỏ qua: mực ở ' + JSON.stringify(ink));
  ok(ink && ink[2] < 0.6 && ink[3] < 0.5, 'Khung ký còn chấm của lòng bàn tay: mực ở ' + JSON.stringify(ink));
  await s.tap(page.locator('.pad-layer').getByRole('button', { name: 'Lưu chữ ký' }));
  await page.locator('.pad-layer').waitFor({ state: 'hidden', timeout: 10000 });
  await page.waitForFunction(() => window.__qtl.topScreen().debug.marks().length === 1, null, { timeout: 10000 });

  // kéo chữ ký rồi đặt thêm ngón thứ hai (định phóng to): lần kéo dở không được tính
  const m0 = (await marks())[0];
  const C = (du, dv) => P(m0.x + du, m0.y + dv);
  await fingers(stage, [
    ['down', 91, C(0, 0)], ['move', 91, C(0.05, 0.04)], ['move', 91, C(0.12, 0.1)], ['down', 92, C(0.3, 0.3)],
    ['up', 92, C(0.3, 0.3)], ['up', 91, C(0.12, 0.1)],
  ]);
  let m = (await marks())[0];
  ok(Math.hypot(m.x - m0.x, m.y - m0.y) < 0.002,
    'Kéo dở rồi đặt ngón thứ hai: chữ ký nằm lại ở ' + m.x.toFixed(3) + ', ' + m.y.toFixed(3) + ' thay vì ' + m0.x.toFixed(3) + ', ' + m0.y.toFixed(3));
  // co giãn dở rồi đặt ngón thứ hai
  await s.painted();
  const hd = await page.evaluate(() => {
    const r = document.querySelectorAll('section.screen:not([aria-hidden="true"]) svg.overlay.sel g')[1].getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await fingers(stage, [
    ['down', 91, hd], ['move', 91, [hd[0] + 15, hd[1] + 10]], ['move', 91, [hd[0] + 40, hd[1] + 30]], ['down', 92, C(-0.1, 0.3)],
    ['up', 92, C(-0.1, 0.3)], ['up', 91, [hd[0] + 40, hd[1] + 30]],
  ]);
  m = (await marks())[0];
  ok(Math.abs(m.size - m0.size) < 0.002, 'Co giãn dở rồi đặt ngón thứ hai: cỡ chữ ký còn ' + m.size.toFixed(3) + ' thay vì ' + m0.size.toFixed(3));
  // kéo / co giãn một vòng rồi trả đúng chỗ cũ: không có gì thay đổi nên cũng không thành bước hoàn tác
  await s.painted();
  await fingers(stage, [['down', 91, C(0, 0)], ['move', 91, C(0.12, 0.1)], ['move', 91, C(0, 0)], ['up', 91, C(0, 0)]]);
  await fingers(stage, [['down', 91, hd], ['move', 91, [hd[0] + 40, hd[1] + 30]], ['move', 91, hd], ['up', 91, hd]]);
  m = (await marks())[0];
  ok(m.x === m0.x && m.y === m0.y && m.size === m0.size, 'Kéo rồi trả về đúng chỗ cũ mà mục đã đổi: ' + JSON.stringify([m0, m]));
  await s.tap('Hoàn tác');
  ok((await marks()).length === 0, 'Hoàn tác một lần không gỡ chữ ký: các lần kéo không đổi gì để lại bước hoàn tác thừa');
  while (!(await page.locator('section.screen:not([aria-hidden="true"])').last().getByRole('button', { name: 'Hoàn tác' }).isDisabled())) await s.tap('Hoàn tác');

  // đổi màu hình mờ sang đúng màu đang có: không phải một thay đổi
  await s.tap('Thêm hình mờ');
  const dlg = await s.waitDialog('Nội dung hình mờ');
  await dlg.locator('textarea, input').first().fill('MẬT');
  await s.tap('OK', { scope: dlg });
  await s.noDialog();
  await s.tap('Màu đỏ');
  await s.tap('Màu đỏ');
  await s.tap('Màu đỏ');
  await s.tap('Hoàn tác');
  await s.tap('Hoàn tác');
  ok((await marks()).length === 0, 'Bấm lại đúng màu đang có của hình mờ vẫn tạo bước hoàn tác');
  check(!bad.length, bad.join('; '));
});

/** Gom mọi chỗ sai của một bước rồi mới báo: biết hết trong một lượt chạy. */
function gather() {
  const bad = [];
  const ok = (cond, msg) => {
    if (!cond) {
      bad.push(msg);
      console.log('     sai: ' + msg); // in ngay: bước có thể gãy ở chỗ khác trước khi tới ok.done()
    }
    return !!cond;
  };
  ok.done = () => check(!bad.length, bad.join('; '));
  return ok;
}

/** Từng tài liệu trong danh sách: số trang, số trang mất ảnh gốc, file không trang nào dùng. */
function audit(page) {
  return page.evaluate(async () => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const out = [];
    for (const d of await S.list()) {
      const have = await S.listFiles(d);
      const used = S.referenced(d);
      out.push({ id: d.id, title: d.title, pages: d.pages.length, lost: d.pages.filter((p) => !have.includes(p.src)).length, extra: have.filter((n) => !used.has(n)).length });
    }
    return out;
  });
}

step('Đóng ứng dụng giữa lúc nhập / thay / xoá trang: ảnh đã nhập không mất, file thừa được dọn', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  const files = [t.img('edit_page.jpg'), t.extra('tilted.jpg'), t.extra('hires_page.jpg')];
  check(new Set(files.map((f) => jpegSize(readFileSync(f)).join('x'))).size === 3, 'Ba ảnh thử phải khác cỡ nhau');
  // việc ghi ảnh này "treo" như khi trang bị đóng băng giữa chừng
  const hangAt = (f) => page.evaluate(([w, h]) => {
    const real = HTMLCanvasElement.prototype.toBlob;
    window.__hung = false;
    HTMLCanvasElement.prototype.toBlob = function (...a) {
      if (this.width !== w || this.height !== h) return real.apply(this, a);
      window.__hung = true;
      return undefined;
    };
  }, jpegSize(readFileSync(f)));
  const reopen = async () => {
    await page.waitForFunction(() => window.__hung !== false, null, { timeout: 60000 });
    // tải lại lúc luồng xử lý còn đang nạp core.js thì Firefox in lỗi tải dở: chờ nạp xong
    await page.evaluate(async () => {
      const C = await import(new URL('js/core.js', document.baseURI).href);
      await C.previewCore.start();
    });
    await page.reload();
    await s.screen('Quét tài liệu');
    return audit(page);
  };

  // 1. nhập ba ảnh, đóng ở ảnh thứ ba
  await hangAt(files[2]);
  await s.pick(() => s.tap('Nhập ảnh'), files);
  const first = await reopen();
  ok(first.length === 1 && first[0].pages === 2, 'Đóng ứng dụng ở ảnh thứ ba: còn ' + (first.length ? first[0].pages : 0) + ' trang, cần 2 trang đã nhập xong');

  // 2. thêm hai ảnh vào tài liệu có sẵn, đóng ở ảnh thứ hai
  await s.makeDocument([files[0]]);
  const id = (await audit(page)).map((d) => d.id).find((i) => !first.some((d) => d.id === i));
  const now = (all) => all.find((d) => d.id === id) || { pages: 0, lost: 0, extra: 0 };
  await hangAt(files[2]);
  await s.tap('Thêm');
  await s.waitDialog('Thêm trang');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [files[1], files[2]]);
  let d = now(await reopen());
  ok(d.pages === 2, 'Thêm trang, đóng ở ảnh thứ hai: còn ' + d.pages + ' trang, cần 2');
  ok(d.extra === 0, 'Thêm trang, đóng giữa chừng: ' + d.extra + ' file thừa nằm lại trong kho');

  // 3. hết chỗ lưu đúng lúc ghi danh sách trang, rồi ứng dụng bị đóng
  for (const what of ['thay ảnh', 'xoá trang']) {
    const err = await page.evaluate(async ([docId, op]) => {
      const S = await import(new URL('js/store.js', document.baseURI).href);
      const doc = await S.openDoc(docId);
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
      const store = window.IDBObjectStore.prototype;
      const real = store.put;
      store.put = function (...a) {
        if (this.name === 'docs') throw new DOMException('đầy', 'QuotaExceededError');
        return real.apply(this, a);
      };
      try {
        if (op === 'thay ảnh') await S.replaceSource(doc, doc.pages[0], blob, [64, 64], null, true, -1);
        else await S.removePage(doc, doc.pages[0]);
        await S.save(doc);
        return '';
      } catch (e) {
        return e.name;
      } finally {
        store.put = real;
      }
    }, [id, what]);
    ok(err === 'QuotaExceededError', 'Hết chỗ lưu khi ' + what + ': báo "' + err + '"');
    await page.evaluate(() => {
      window.__hung = true;
    });
    const n = d.pages;
    d = now(await reopen());
    ok(d.pages === n && d.lost === 0, 'Hết chỗ lưu khi ' + what + ' rồi mở lại: ' + d.pages + '/' + n + ' trang, ' + d.lost + ' trang mất ảnh gốc');
    ok(d.extra === 0, 'Hết chỗ lưu khi ' + what + ': ' + d.extra + ' file thừa nằm lại trong kho');
  }
  ok.done();
});

step('Trình duyệt đóng kết nối kho dữ liệu giữa chừng: ứng dụng tự mở lại và dùng tiếp được', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.makeDocument([t.img('edit_page.jpg')]);
  // iOS: ứng dụng nằm nền lâu thì mọi lệnh gọi sau đó báo "The database connection is closing"
  const cut = () => page.evaluate(async () => (await (await import(new URL('js/store.js', document.baseURI).href)).db()).close());
  await cut();
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await cut();
  await s.tap('Bên trái');
  await s.idle();
  await s.finishToDocument();
  await cut();
  await s.home();
  const all = await audit(page);
  check(all.length === 1 && all[0].pages === 1 && !all[0].lost, 'Sau khi kết nối bị đóng: ' + JSON.stringify(all));
  await page.reload();
  await s.screen('Quét tài liệu');
  const rot = await page.evaluate(async () => (await (await import(new URL('js/store.js', document.baseURI).href)).list())[0].pages[0].rot);
  check(rot === 270, 'Lần xoay sau khi kết nối bị đóng không được lưu (rot = ' + rot + ')');
});

step('Một tài liệu hỏng trong kho không làm mất cả danh sách', async (t) => {
  const s = await t.open();
  const page = s.page;
  await s.makeDocument([t.img('edit_page.jpg')]);
  await page.evaluate(async () => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const tx = (await S.db()).transaction('docs', 'readwrite');
    for (const o of [{ id: 'd_hong1' }, { id: 'd_hong2', pages: null, draft: true }, { id: 'd_hong3', pages: [null], title: 'x' }]) tx.objectStore('docs').put(o);
    await new Promise((r, j) => {
      tx.oncomplete = r;
      tx.onerror = tx.onabort = () => j(tx.error);
    });
  });
  await page.reload();
  await s.screen('Quét tài liệu');
  await page.locator('.screen:not([aria-hidden="true"]) .row, .screen:not([aria-hidden="true"]) li').first().waitFor({ timeout: 10000 });
  const all = await audit(page);
  check(all.some((d) => d.pages === 1 && !d.lost), 'Danh sách không còn tài liệu lành: ' + JSON.stringify(all));
});

step('Ảnh kết quả / ảnh nắn phẳng hỏng trong kho: dựng lại từ ảnh gốc, không để trang trắng, không xuất file hỏng', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.makeDocument([t.img('edit_page.jpg')]);
  // what: 'out' | 'warp'; bytes = null thì xoá hẳn file
  const spoil = (what, bytes) => page.evaluate(async ([w, v]) => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const d = (await S.list())[0];
    const tx = (await S.db()).transaction('files', 'readwrite');
    const key = d.id + '/' + d.pages[0][w];
    if (v) tx.objectStore('files').put({ type: 'image/jpeg', data: new Uint8Array(v).buffer }, key);
    else tx.objectStore('files').delete(key);
    await new Promise((r, j) => {
      tx.oncomplete = r;
      tx.onerror = tx.onabort = () => j(tx.error);
    });
  }, [what, bytes]);
  const shown = (sel, label) => page.waitForFunction((q) => {
    const im = [...document.querySelectorAll(q)].find((e) => e.offsetParent);
    return !!im && im.complete && im.naturalWidth > 50;
  }, sel, { timeout: 20000 }).then(() => true, () => false).then((r) => ok(r, label));
  const junk = [0xff, 0xd8, 0xff, 1, 2, 3];

  // trình chỉnh sửa
  await spoil('out', junk);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await shown('.stage img', 'trình chỉnh sửa: trang trắng khi ảnh kết quả hỏng');
  await s.idle();

  // Xóa thông minh: ảnh nắn phẳng hỏng, rồi mất hẳn
  for (const [bytes, label] of [[junk, 'hỏng'], [null, 'mất']]) {
    await spoil('warp', bytes);
    await s.tap('Xóa thông minh');
    const opened = await s.editReady(20000).then(() => true, () => false);
    ok(opened, 'Xóa thông minh không mở được trang khi ảnh nắn phẳng ' + label);
    if (!opened) break;
    await s.tap('Hủy');
    await s.screen('Chỉnh sửa');
    await s.idle();
  }

  // màn hình tài liệu, sau khi mở lại ứng dụng
  await s.finishToDocument();
  await spoil('out', junk);
  await page.reload();
  await s.screen('Quét tài liệu');
  await s.tap(page.locator('.doc-list .doc-row').first());
  await shown('.page-card img', 'màn hình tài liệu: trang trắng khi ảnh kết quả hỏng');
  await s.idle();

  // xuất file: không đưa file hỏng ra ngoài, lần sau lưu được
  await page.reload();
  await s.screen('Quét tài liệu');
  await s.tap(page.locator('.doc-list .doc-row').first());
  await s.idle();

  // MỘT lần đọc hỏng chưa phải là file hỏng (tải lại trang thì trình duyệt huỷ mọi lần đọc ảnh đang dở của trang cũ):
  // không được xoá file lành, và ảnh phải hiện lại
  await shown('.page-card img', 'màn hình tài liệu: không hiện ảnh trang');
  const record = (mark) => page.evaluate(async (m) => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const d = (await S.list())[0];
    const key = d.id + '/' + d.pages[0].out;
    const run = async (mode, f) => {
      const tx = (await S.db()).transaction('files', mode);
      const q = f(tx.objectStore('files'));
      await new Promise((r, j) => {
        tx.oncomplete = r;
        tx.onerror = tx.onabort = () => j(tx.error);
      });
      return q.result;
    };
    const rec = await run('readonly', (o) => o.get(key));
    if (m && rec) await run('readwrite', (o) => o.put({ ...rec, mark: m }, key));
    return rec ? rec.mark || 'không dấu' : 'mất file';
  }, mark);
  await record('nguyên');
  await page.evaluate(() => {
    const bad = URL.createObjectURL(new Blob([new Uint8Array([1, 2, 3])]));
    const proto = window.HTMLImageElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, 'src');
    const bitmap = window.createImageBitmap;
    const im = [...document.querySelectorAll('.page-card img')].find((e) => e.offsetParent);
    window.__fails = 0;
    window.createImageBitmap = () => {
      window.__fails++;
      window.createImageBitmap = bitmap;
      return Promise.reject(new Error('lần đọc bị huỷ'));
    };
    Object.defineProperty(proto, 'src', { ...src, set() {
      window.__fails++;
      Object.defineProperty(proto, 'src', src);
      src.set.call(this, bad);
    } });
    src.set.call(im, bad);
  });
  await page.waitForFunction(() => window.__fails === 2, null, { timeout: 10000 });
  await shown('.page-card img', 'màn hình tài liệu: một lần đọc hỏng làm trang trắng mãi');
  await s.idle();
  const mark = await record('');
  ok(mark === 'nguyên', 'một lần đọc hỏng làm file ảnh còn tốt bị xoá rồi dựng lại (' + mark + ')');

  await spoil('out', [1, 2, 3]);
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('hong'), 20000).catch(() => []);
  ok(!!pdf && pdf.bytes.length > 20000, 'không lưu được PDF có ảnh trang khi ảnh kết quả hỏng');
  ok.done();
});

step('Cắt dán: mỗi lúc chỉ giữ một ảnh trang trong bộ nhớ, lỗi / đóng giữa chừng không để lại tài liệu dở', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.makeDocument([t.img('edit_page.jpg'), t.extra('tilted.jpg'), t.img('wavy_page.jpg'), t.extra('gray.jpg')]);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  const docs = () => audit(page);
  // kể cả bản nháp và file không thuộc tài liệu nào
  const stored = () => page.evaluate(async () => {
    const db = await (await import(new URL('js/store.js', document.baseURI).href)).db();
    const keys = (name) => new Promise((res, rej) => {
      const r = db.transaction(name).objectStore(name).getAllKeys();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return JSON.stringify([await keys('docs'), await keys('files')]);
  });
  const paste = async () => {
    await s.tap('Cắt dán');
    await s.waitDialog('Cắt dán: ghép 4 trang lên tờ A4');
    await s.menuItem('2 trang mỗi tờ');
  };

  // 1. ảnh đã giải mã chưa đóng, tính từ lúc bắt đầu ghép
  await page.evaluate(() => {
    const real = window.createImageBitmap.bind(window), close = ImageBitmap.prototype.close;
    const live = new Set();
    const m = { peak: 0, made: 0 };
    window.__bm = m;
    window.createImageBitmap = async (...a) => {
      const b = await real(...a);
      live.add(b);
      m.made++;
      m.peak = Math.max(m.peak, live.size);
      return b;
    };
    ImageBitmap.prototype.close = function () {
      live.delete(this);
      return close.call(this);
    };
  });
  await paste();
  await s.toast('Đã tạo tài liệu ghép', 60000);
  const m = await page.evaluate(() => window.__bm);
  check(m.made >= 4, 'Phép đo không thấy trang nào được giải mã');
  ok(m.peak <= 2, 'giữ ' + m.peak + ' ảnh trang cùng lúc khi ghép 4 trang');
  await s.screen('Tài liệu', 60000);
  await s.idle();
  await s.tap('Quay lại');
  await s.screen('Chỉnh sửa');
  ok((await docs()).length === 2, 'ghép xong phải có đúng hai tài liệu');

  // 2. trang thứ ba không dựng lại được (mất cả ảnh gốc): báo lỗi, không có tài liệu ghép thiếu trang
  // Firefox in đối tượng lỗi ra console chỉ còn chữ "Error"
  s.allow(/Không đọc được ảnh/, /Image corrupt or truncated/, /^Error$/);
  const before = await stored();
  const kept = await page.evaluate(async () => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const d = window.__qtl.topScreen().debug.doc, p = d.pages[2];
    const keep = [p.out, await S.getFile(d, p.out)];
    const bad = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4])], { type: 'image/jpeg' });
    await S.putFile(d, p.out, bad);
    window.__keep = keep;
    return keep[0];
  });
  check(!!kept, 'Trang thứ ba chưa có ảnh kết quả');
  await paste();
  const err = await s.page.waitForFunction(() => {
    const e = document.querySelector('.toast');
    return e && e.textContent && !/Đã tạo/.test(e.textContent) ? e.textContent : false;
  }, null, { timeout: 60000 }).then((x) => x.jsonValue(), () => '');
  ok(/Lỗi|không/i.test(err), 'ghép khi một trang hỏng mà không báo lỗi: "' + err + '"');
  ok((await stored()) === before, 'ghép lỗi để lại tài liệu / file dở');
  await page.evaluate(async () => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    await S.putFile(window.__qtl.topScreen().debug.doc, window.__keep[0], window.__keep[1]);
  });

  // 3. đóng ứng dụng khi đang ghi tờ thứ hai
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    let n = 0;
    window.__hung = false;
    HTMLCanvasElement.prototype.toBlob = function (...a) {
      if (Math.max(this.width, this.height) !== 3508 || ++n < 2) return real.apply(this, a);
      window.__hung = true;
      return undefined;
    };
  });
  await paste();
  await page.waitForFunction(() => window.__hung, null, { timeout: 60000 });
  await page.evaluate(async () => { await (await import(new URL('js/core.js', document.baseURI).href)).previewCore.start(); });
  await page.reload();
  await s.screen('Quét tài liệu');
  const after = await docs();
  ok(after.map((d) => d.pages).sort().join() === '2,4', 'đóng giữa lúc ghép: mở lại thấy tài liệu dở, số trang ' + after.map((d) => d.pages).join());
  ok(after.every((d) => !d.lost && !d.extra), 'đóng giữa lúc ghép: còn file thừa / trang mất ảnh');
  ok.done();
});

step('Ảnh có hướng chụp EXIF 2-8, kể cả các hướng lật gương: vào ứng dụng đúng chiều', async (t) => {
  const s = await t.open();
  const page = s.page;
  // bốn góc bốn màu: đỏ, lục / lam, vàng
  const raw = Buffer.from(await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const g = c.getContext('2d');
    [['#e00000', 0, 0], ['#00c000', 400, 0], ['#0000e0', 0, 300], ['#e0e000', 400, 300]].forEach(([f, x, y]) => {
      g.fillStyle = f;
      g.fillRect(x, y, 400, 300);
    });
    const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }));
  const want = { 2: 'GRYB', 3: 'YBGR', 4: 'BYRG', 5: 'RBGY', 6: 'BRYG', 7: 'YGBR', 8: 'GYRB' };
  const dir = t.dir('exif');
  const files = Object.keys(want).map((o) => {
    const exif = Buffer.from([0xff, 0xe1, 0, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1,
      1, 0x12, 0, 3, 0, 0, 0, 1, 0, Number(o), 0, 0, 0, 0, 0, 0]);
    const f = join(dir, 'huong' + o + '.jpg');
    writeFileSync(f, Buffer.concat([raw.subarray(0, 2), exif, raw.subarray(2)]));
    return f;
  });
  await s.importToEditor(files);
  await s.idle();
  const got = await page.evaluate(async () => {
    const S = await import(new URL('js/store.js', document.baseURI).href);
    const d = window.__qtl.topScreen().debug.doc;
    const out = [];
    for (const p of d.pages) {
      const b = await createImageBitmap(await S.getFile(d, p.src));
      const c = document.createElement('canvas');
      c.width = b.width;
      c.height = b.height;
      const g = c.getContext('2d');
      g.drawImage(b, 0, 0);
      const at = (x, y) => {
        const [r, v, l] = g.getImageData(Math.round(b.width * x), Math.round(b.height * y), 1, 1).data;
        return r > 128 ? (v > 128 ? 'Y' : 'R') : v > 128 ? 'G' : l > 128 ? 'B' : '?';
      };
      out.push(b.width + 'x' + b.height + ' ' + at(0.25, 0.25) + at(0.75, 0.25) + at(0.25, 0.75) + at(0.75, 0.75));
      b.close();
    }
    return out;
  });
  const exp = Object.entries(want).map(([o, c]) => (o >= 5 ? '600x800 ' : '800x600 ') + c);
  check(got.join('|') === exp.join('|'), 'Ảnh EXIF 2-8 sai chiều: ' + got.join(' | ') + ' — phải là ' + exp.join(' | '));
});

step('Thả file ra ngoài trang chủ không làm trình duyệt mở file thay ứng dụng; ảnh tới giữa lượt nhập khác thì báo', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  // [dragover, drop] có bị chặn hành vi mặc định không
  const drop = (sel, kind) => page.evaluate(([q, k]) => {
    const at = document.querySelector(q);
    if (!at) return 'không có ' + q;
    return ['dragover', 'drop'].map((type) => {
      const dt = new DataTransfer();
      if (k === 'file') dt.items.add(new File([new Uint8Array([1, 2, 3])], 'a.pdf', { type: 'application/pdf' }));
      else dt.setData('text/plain', 'chữ');
      const ev = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt });
      at.dispatchEvent(ev);
      return ev.defaultPrevented;
    }).join();
  }, [sel, kind]);
  await s.makeDocument([t.img('edit_page.jpg')]);
  ok((await drop('.page-card', 'file')) === 'true,true', 'thả file ở màn hình Tài liệu: trình duyệt mở file thay ứng dụng');
  await s.tap('Đổi tên');
  await s.waitDialog('Đổi tên tài liệu');
  ok((await drop('.modal-layer', 'file')) === 'true,true', 'thả file lên hộp thoại: trình duyệt mở file thay ứng dụng');
  ok((await drop('.modal-layer input', 'chữ')) === 'false,false', 'kéo chữ vào ô nhập bị chặn');
  await s.tap('Hủy');
  await s.tap('Quay lại');
  await s.screen('Quét tài liệu');

  // ảnh "Mở bằng" tới khi lượt nhập trước chưa xong
  await page.evaluate(async (url) => {
    const b = new Uint8Array(atob(url).split('').map((c) => c.charCodeAt(0)));
    const f = (n) => new File([b], n, { type: 'image/jpeg' });
    const home = window.__qtl.home;
    home.importFiles([f('1.jpg'), f('2.jpg')], false);
    home.importFiles([f('3.jpg')], false);
  }, readFileSync(t.img('edit_page.jpg')).toString('base64'));
  const said = await s.toast('Đang nhập ảnh khác', 5000).then(() => true, () => false);
  ok(said, 'ảnh tới giữa lượt nhập khác bị bỏ mà không báo gì');
  await s.screen('Chỉnh sửa', 60000);
  ok((await s.idle()).pages.length === 2, 'lượt nhập đang chạy bị ảnh hưởng');
  ok.done();
});

step('Cắt lại không lưu được (hết chỗ): nét xoá không bị dời hai lần, bấm Hủy vẫn giữ vùng cắt cũ', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  s.allow(/QuotaExceededError|hết dung lượng lưu trữ/);
  await s.importToEditor([t.img('edit_page.jpg')]);
  await s.idle();
  // một nét xoá ở giữa trang, đặt thẳng vào tài liệu
  await page.evaluate(async () => {
    const Edits = await import(new URL('js/edits.js', document.baseURI).href);
    const Store = await import(new URL('js/store.js', document.baseURI).href);
    const doc = window.__qtl.topScreen().debug.doc;
    doc.pages[0].erase = Edits.canonErase([{ k: Edits.Kind.PEN, w: 3000, p: [40000, 50000, 60000, 55000] }]);
    await Store.save(doc);
  });
  const state = () => page.evaluate(() => {
    const p = window.__test_doc.pages[0];
    return { quad: p.quad.join(), erase: p.erase, auto: p.auto };
  });
  await page.evaluate(() => { window.__test_doc = window.__qtl.topScreen().debug.doc; });
  const before = await state();
  check(before.erase && before.erase.length > 10, 'không đặt được nét xoá: ' + before.erase);
  const full = (on) => page.evaluate((v) => {
    const P = window.IDBObjectStore.prototype;
    if (!window.__put) window.__put = P.put;
    P.put = v ? function put() { throw new DOMException('hết chỗ (giả lập)', 'QuotaExceededError'); } : window.__put;
  }, on);
  const openCut = async () => {
    await s.tap('Cắt');
    await s.screen('Cắt trang');
    const q = await page.evaluate(() => window.__qtl.topScreen().debug.toScreen(2));
    await s.drag([q, [q[0] - 60, q[1] - 80]]);
  };

  // lưu lỗi rồi bấm Hủy: như chưa cắt lại
  await openCut();
  await full(true);
  await s.tap('Tiếp tục');
  ok(await s.toast('dung lượng', 8000).then(() => true, () => false), 'lưu vùng cắt lỗi mà không báo');
  await full(false);
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');
  const cancelled = await state();
  ok(cancelled.quad === before.quad, 'bấm Hủy sau lần lưu lỗi mà vùng cắt vẫn đổi');
  ok(cancelled.erase === before.erase, 'bấm Hủy sau lần lưu lỗi mà nét xoá đã bị dời');

  // lưu lỗi rồi bấm Tiếp tục lần nữa: dời đúng MỘT lần
  await page.evaluate((b) => {
    const p = window.__test_doc.pages[0];
    p.quad = b.quad.split(',').map(Number);
    p.erase = b.erase;
  }, before);
  await openCut();
  await full(true);
  await s.tap('Tiếp tục');
  await s.toast('dung lượng', 8000).catch(() => {});
  await full(false);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa');
  const diff = await page.evaluate(async (b) => {
    const Edits = await import(new URL('js/edits.js', document.baseURI).href);
    const p = window.__test_doc.pages[0];
    const want = { erase: b.erase, marks: null };
    Edits.remap(want, b.quad.split(',').map(Number), p.quad);
    return { moved: p.quad.join() !== b.quad, got: p.erase, want: want.erase };
  }, before);
  ok(diff.moved, 'vùng cắt mới không được áp');
  ok(diff.got === diff.want, 'nét xoá dời sai sau lần lưu lỗi: ' + diff.got + ' thay vì ' + diff.want);
  ok.done();
});

step('Lõi xử lý ảnh chết giữa lúc Xóa thông minh: các nét đã xoá còn nguyên, xoá tiếp / hoàn tác / so sánh được', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg')]);
  await s.idle();
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  await s.tap('Hình chữ nhật');
  const P = await s.mapper();
  const rect = async (a, b) => {
    const el = (await page.evaluateHandle(() => window.__qtl.topScreen().debug.view.el)).asElement();
    await flick(el, [P(...a), P((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), P(...b), P(...b)]);
    await s.editReady();
  };
  const look = () => page.evaluate(() => {
    const d = window.__qtl.topScreen().debug;
    const [w, h] = d.size();
    const ctx = d.view.el.querySelector('canvas').getContext('2d');
    // điểm tối (chữ) còn lại trong từng vùng đã khoanh
    const dark = (x0, y0, x1, y1) => {
      const q = ctx.getImageData(Math.round(x0 * w), Math.round(y0 * h), Math.round((x1 - x0) * w), Math.round((y1 - y0) * h)).data;
      let n = 0;
      for (let i = 0; i < q.length; i += 4) if (q[i] + q[i + 1] + q[i + 2] < 330) n++;
      return n;
    };
    return { ops: d.ops.length, a: dark(0.12, 0.2, 0.55, 0.3), b: dark(0.12, 0.35, 0.55, 0.45), sum: dark(0, 0, 1, 1) };
  });
  // như khi trình duyệt dừng worker vì hết bộ nhớ: mọi lời gọi đang chờ báo lỗi, lần gọi sau khởi động worker mới
  const kill = () => page.evaluate(async () => {
    const { previewCore } = await import(new URL('js/core.js', document.baseURI).href);
    previewCore.worker.dispatchEvent(new window.ErrorEvent('error', { message: 'giả lập hết bộ nhớ' }));
    return previewCore.worker === null;
  });

  const v0 = await look();
  check(v0.a > 200 && v0.b > 200, 'hai vùng thử không có chữ: ' + JSON.stringify(v0));
  await rect([0.1, 0.19], [0.57, 0.31]);
  const v1 = await look();
  check(v1.ops === 1 && v1.a < v0.a / 10, 'khung xoá thứ nhất không có tác dụng: ' + JSON.stringify([v0, v1]));

  check(await kill(), 'không giả lập được worker chết');
  await rect([0.1, 0.34], [0.57, 0.46]);
  const v2 = await look();
  ok(v2.ops === 2, 'thao tác sau khi lõi khởi động lại bị bỏ (' + v2.ops + ' thao tác)');
  ok(v2.a < v0.a / 10, 'nét xoá trước khi lõi khởi động lại hiện lại trên ảnh (' + v2.a + ' điểm tối)');
  ok(v2.b < v0.b / 10, 'nét xoá sau khi lõi khởi động lại không có tác dụng (' + v2.b + ' / ' + v0.b + ')');

  await kill();
  await s.tap('Hoàn tác');
  await s.editReady();
  const v3 = await look();
  ok(v3.ops === 1 && v3.a < v0.a / 10 && v3.b > v0.b / 2, 'hoàn tác sau khi lõi khởi động lại không đúng: ' + JSON.stringify(v3));

  await kill();
  const pill = page.locator('.corner.br .pill').last();
  const bx = await pill.boundingBox();
  await s.tapReady();
  await page.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2);
  await page.mouse.down();
  let seen = false;
  for (let i = 0; i < 40 && !seen; i++) {
    await page.waitForTimeout(100);
    seen = (await look()).a > v0.a / 2;
  }
  await page.mouse.up();
  ok(seen, 'So sánh không hiện được trang gốc sau khi lõi khởi động lại');
  ok.done();
});

step('Ký tên khi máy nằm ngang rồi xoay lại dọc (và ngược lại): chữ ký còn đủ, không bị cắt', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg')]);
  await s.idle();
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  const pad = page.locator('.pad-layer');
  const area = pad.getByLabel('Khung ký tên');
  /** Khung bao nét ký đang NHÌN THẤY trên khung ký (điểm màn hình; bỏ đường kẻ xám), null khi không còn nét nào. */
  const seen = () => area.evaluate((cv) => {
    const k = cv.width / cv.clientWidth;
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let b = null;
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      const i = (y * cv.width + x) * 4;
      if (d[i + 3] < 128 || d[i] + d[i + 1] + d[i + 2] > 330) continue;
      if (!b) b = [x, y, x, y];
      b = [Math.min(b[0], x), b[1], Math.max(b[2], x), y];
    }
    return b && b.map((v) => v / k);
  });
  /** [số chữ ký đã lưu, tỉ lệ rộng / cao của NÉT MỰC trong ảnh chữ ký mới nhất]. */
  const placed = () => page.evaluate(async () => {
    const Store = await import(new URL('js/store.js', document.baseURI).href);
    const all = await Store.signList(); // mới nhất trước
    const bmp = await createImageBitmap(all[0].blob);
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    const c = cv.getContext('2d');
    c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, cv.width, cv.height).data;
    const b = [1e9, 1e9, -1, -1];
    for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
      if (d[(y * cv.width + x) * 4 + 3] < 128) continue;
      b[0] = Math.min(b[0], x);
      b[1] = Math.min(b[1], y);
      b[2] = Math.max(b[2], x);
      b[3] = Math.max(b[3], y);
    }
    return [all.length, (b[2] - b[0]) / (b[3] - b[1])];
  });
  const sizes = { ngang: { width: 860, height: 400 }, dọc: { width: 390, height: 840 } };
  let n = 0;
  for (const [from, to] of [['ngang', 'dọc'], ['dọc', 'ngang']]) {
    await page.setViewportSize(sizes[from]);
    await s.painted();
    // thư viện còn trống thì vào công cụ là mở khung ký ngay, đã có chữ ký mẫu thì bấm "Chữ ký mới"
    await s.tap(n ? '＋ Chữ ký mới' : 'Ký tên');
    await pad.waitFor({ state: 'visible', timeout: 10000 });
    const box = await area.boundingBox();
    const B = (u, v) => [box.x + u * box.width, box.y + v * box.height];
    await flick(area, [B(0.06, 0.9), B(0.2, 0.15), B(0.35, 0.9), B(0.6, 0.12), B(0.94, 0.88), B(0.95, 0.86)]);
    await s.painted();
    const a = await seen();
    check(a && a[2] - a[0] > box.width * 0.7, 'phép thử không ký được khi màn hình ' + from + ' (' + JSON.stringify(a) + ')');
    const ratio = (a[2] - a[0]) / (a[3] - a[1]);
    await page.setViewportSize(sizes[to]);
    await page.waitForTimeout(300);
    await s.painted();
    const b = await seen();
    const now = b ? (b[2] - b[0]) / (b[3] - b[1]) : 0;
    ok(Math.abs(now / ratio - 1) < 0.08, 'xoay từ ' + from + ' sang ' + to + ': chữ ký trên khung méo hoặc bị cắt (rộng / cao ' + now.toFixed(2) +
      ' thay vì ' + ratio.toFixed(2) + ')');
    await t.shot(s, 'xoay_khi_ky_' + (to === 'dọc' ? 'doc' : 'ngang'));
    await s.tap(pad.getByRole('button', { name: 'Lưu chữ ký' }));
    await pad.waitFor({ state: 'hidden', timeout: 15000 });
    n++;
    const [count, kept] = await placed();
    console.log('     ' + from + ' -> ' + to + ': rộng / cao lúc ký ' + ratio.toFixed(2) + ', sau khi xoay ' + now.toFixed(2) + ', ảnh lưu ' + kept.toFixed(2));
    check(count === n, 'chữ ký không được lưu (' + count + ' / ' + n + ')');
    ok(Math.abs(kept / ratio - 1) < 0.08, 'xoay từ ' + from + ' sang ' + to + ': ảnh chữ ký lưu lại bị cắt (rộng / cao ' + kept.toFixed(2) + ' thay vì ' + ratio.toFixed(2) + ')');
  }
  await page.setViewportSize({ width: 412, height: 915 });
  ok.done();
});

step('Khung ký tên trên máy chậm: bấm Lưu hai lần chỉ thêm một chữ ký; không xoá được chữ ký mẫu thì báo', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg')]);
  await s.idle();
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  await s.tap('Ký tên');
  const pad = page.locator('.pad-layer');
  const area = pad.getByLabel('Khung ký tên');
  const box = await area.boundingBox();
  const B = (u, v) => [box.x + u * box.width, box.y + v * box.height];
  await flick(area, [B(0.2, 0.5), B(0.4, 0.3), B(0.7, 0.6)]);
  // máy chậm: mã hoá ảnh PNG của chữ ký mất 1,5 giây (canvas thường hoặc OffscreenCanvas)
  await page.evaluate(() => {
    const a = window.HTMLCanvasElement.prototype;
    const toBlob = a.toBlob;
    window.__calls = 0;
    a.toBlob = function (cb, ...x) {
      window.__calls++;
      setTimeout(() => toBlob.call(this, cb, ...x), 1500);
    };
    const b = window.OffscreenCanvas && window.OffscreenCanvas.prototype;
    const conv = b && b.convertToBlob;
    if (conv) b.convertToBlob = async function (x) {
      window.__calls++;
      await new Promise((done) => setTimeout(done, 1500));
      return conv.call(this, x);
    };
    window.__fast = () => {
      a.toBlob = toBlob;
      if (conv) b.convertToBlob = conv;
    };
  });
  const save = await pad.getByRole('button', { name: 'Lưu chữ ký' }).boundingBox();
  const at = [save.x + save.width / 2, save.y + save.height / 2];
  await s.tap(pad.getByRole('button', { name: 'Lưu chữ ký' }));
  await page.waitForTimeout(700);
  check(await pad.isVisible(), 'phép thử không làm chậm được việc cất chữ ký');
  await page.mouse.click(...at);
  await pad.waitFor({ state: 'hidden', timeout: 15000 });
  await page.waitForTimeout(2500);
  const n = await page.evaluate(async () => {
    window.__fast();
    const Store = await import(new URL('js/store.js', document.baseURI).href);
    return [(await Store.signList()).length, window.__qtl.topScreen().debug.marks().length, window.__calls];
  });
  check(n[2] >= 1, 'phép thử không chạm tới bước mã hoá ảnh chữ ký');
  ok(n[0] === 1, 'bấm Lưu hai lần thì cất ' + n[0] + ' chữ ký giống nhau');
  ok(n[1] === 1, 'bấm Lưu hai lần thì đặt ' + n[1] + ' chữ ký chồng lên nhau trên trang');

  s.allow(/giả lập/, /^Error$/);
  await page.evaluate(() => {
    window.IDBObjectStore.prototype.delete = () => {
      throw new Error('giả lập kho hỏng');
    };
  });
  const th = await page.locator('.sign-thumb').first().boundingBox();
  await s.tapReady();
  await page.mouse.move(th.x + th.width / 2, th.y + th.height / 2);
  await page.mouse.down();
  await s.waitDialog('Xoá chữ ký đã lưu này?');
  await page.mouse.up();
  await page.waitForTimeout(500);
  await s.tap(page.locator('.modal-layer').getByRole('button', { name: 'Xoá' }));
  const said = await page.getByText('Không xoá được chữ ký').first().waitFor({ timeout: 4000 }).then(() => true, () => false);
  ok(said, 'xoá chữ ký mẫu không được mà không báo gì');
  ok.done();
});

/** Nhân số trang của tài liệu đã lưu lên n ngay trong kho dữ liệu (mỗi trang một bộ file riêng), rồi nạp lại ứng dụng. */
async function growTo(page, docId, n) {
  await page.evaluate(async ([id, total]) => {
    // tên ảnh kết quả là mã băm của tham số trang: đặt đúng tên, không thì ứng dụng dựng lại từng trang
    const { warpName, outName } = await import(new URL('js/processor.js', document.baseURI).href);
    const db = await new Promise((ok, no) => {
      const r = window.indexedDB.open('quettailieu');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const tx = db.transaction(['docs', 'files'], 'readwrite');
    const ask = (r) => new Promise((ok, no) => {
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const docs = tx.objectStore('docs'), files = tx.objectStore('files');
    const d = await ask(docs.get(id));
    const from = d.pages.slice();
    for (let i = from.length; i < total; i++) {
      const p = JSON.parse(JSON.stringify(from[i % from.length]));
      p.id = 'n' + i + '_' + p.id;
      const was = { src: p.src, warp: p.warp, out: p.out };
      p.src = 'n' + i + '_' + p.src;
      if (p.warp) p.warp = warpName(p);
      if (p.out) p.out = outName(p);
      for (const k of ['src', 'warp', 'out']) {
        if (was[k]) files.put(await ask(files.get(id + '/' + was[k])), id + '/' + p[k]);
      }
      d.pages.push(p);
    }
    docs.put(d);
    await new Promise((ok, no) => {
      tx.oncomplete = ok;
      tx.onerror = () => no(tx.error);
    });
    db.close();
  }, [docId, n]);
}

const BIG_PAGES = 150;

step('Tài liệu ' + BIG_PAGES + ' trang: mở, cuộn, sửa trang cuối, lưu PDF đủ trang, xoá sạch file', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.makeDocument([t.img('page_flat.jpg'), t.img('doc_3_gray.jpg'), t.img('edit_page.jpg')]);
  const id = (await s.doc()).id;
  await s.home();
  await page.evaluate(async () => {
    const { previewCore } = await import(new URL('js/core.js', document.baseURI).href);
    await previewCore.start();
  });
  await growTo(page, id, BIG_PAGES);
  // đếm địa chỉ ảnh (object URL) đang giữ: trang ngoài tầm nhìn không được giữ ảnh mãi
  await page.addInitScript(() => {
    const live = new Set();
    const make = URL.createObjectURL, drop = URL.revokeObjectURL;
    window.__live = live;
    URL.createObjectURL = function (b) {
      const u = make.call(URL, b);
      live.add(u);
      return u;
    };
    URL.revokeObjectURL = function (u) {
      live.delete(u);
      drop.call(URL, u);
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.__qtl && window.__qtl.home, null, { timeout: 30000 });
  const row = page.locator('.doc-list .doc-row').first();
  await row.waitFor({ timeout: 15000 });
  ok((await row.innerText()).includes('▢ ' + BIG_PAGES), 'trang chủ không ghi đúng số trang: ' + JSON.stringify(await row.innerText()));
  let t0 = Date.now();
  await s.tap(row);
  await page.waitForFunction((n) => document.querySelectorAll('.page-card').length === n, BIG_PAGES, { timeout: 30000 });
  const opened = Date.now() - t0;
  ok(opened < 15000, 'mở tài liệu mất ' + opened + ' ms');
  const last = page.locator('.page-card').last();
  // ảnh đã "complete" mà sự kiện load chưa chạy (WebKit: khoảng 1 trong 8 lần) thì thẻ còn giữ chỗ theo khổ A4: chờ cả
  // lúc ứng dụng bỏ chỗ giữ sẵn, đo chiều cao trước lúc đó là đo nhầm
  const firstShown = () => page.waitForFunction(() => {
    const im = document.querySelector('.page-card img');
    return im && !im.hidden && im.complete && im.naturalWidth > 100 && !im.closest('.page-card').style.aspectRatio;
  }, null, { timeout: 20000 }).then(() => true, () => false);
  const firstHeight = () => page.evaluate(() => document.querySelector('.page-card').offsetHeight);
  ok(await firstShown(), 'mở tài liệu mà ảnh trang đầu không hiện');
  const tall = await firstHeight();
  await last.scrollIntoViewIfNeeded();
  const seen = await page.waitForFunction(() => {
    const im = [...document.querySelectorAll('.page-card')].pop().querySelector('img');
    return im && im.complete && im.naturalWidth > 100;
  }, null, { timeout: 20000 }).then(() => true, () => false);
  ok(seen, 'cuộn tới trang cuối mà ảnh trang không hiện');
  const gone = await firstHeight();
  ok(Math.abs(gone - tall) <= 2, 'trang đầu ra khỏi màn hình thì đổi chiều cao ' + tall + ' -> ' + gone + ' (vị trí cuộn nhảy)');
  await page.locator('.page-card').first().scrollIntoViewIfNeeded();
  const again = await firstShown();
  ok(again, 'cuộn về trang đầu mà ảnh trang không hiện lại');
  const held = await page.evaluate(() => window.__live.size);
  ok(held <= 40, 'giữ ' + held + ' ảnh trang trong bộ nhớ cùng lúc');
  console.log('      mở ' + opened + ' ms, giữ ' + held + ' ảnh trang');

  t0 = Date.now();
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('big'), 120000);
  const text = readFileSync(pdf.path).toString('latin1');
  const n = (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
  ok(n === BIG_PAGES, 'file PDF có ' + n + ' trang, tài liệu có ' + BIG_PAGES);
  console.log('      PDF ' + (pdf.bytes.length / 1e6).toFixed(1) + ' MB trong ' + (Date.now() - t0) + ' ms');

  // sửa trang cuối: không kéo theo các trang khác, không giữ ảnh của mọi trang
  await last.scrollIntoViewIfNeeded();
  t0 = Date.now();
  await s.tap(last);
  await s.screen('Chỉnh sửa', 30000);
  await s.idle();
  await s.tap('Bên trái');
  await s.idle();
  const editHeld = await page.evaluate(() => window.__live.size);
  console.log('      sửa trang cuối ' + (Date.now() - t0) + ' ms, giữ ' + editHeld + ' ảnh');
  ok(editHeld <= 60, 'màn hình chỉnh sửa giữ ' + editHeld + ' ảnh trang cùng lúc');
  await s.finishToDocument();
  const d = await s.doc();
  ok(d.pages.length === BIG_PAGES, 'sửa xong còn ' + d.pages.length + ' trang');
  const turned = d.pages.map((p, i) => (p.rot === 270 ? i + 1 : 0)).filter(Boolean);
  ok(turned.length === 1 && turned[0] === BIG_PAGES, 'trang bị xoay: ' + turned.join(', '));
  const all = await audit(page);
  ok(all.length === 1 && !all[0].lost.length && !all[0].extra.length,
    'file mất / thừa: ' + JSON.stringify(all.map((x) => [x.lost.length, x.extra.length])));
  await s.home();
  const left = await page.evaluate(async (x) => {
    const Store = await import(new URL('js/store.js', document.baseURI).href);
    await Store.deleteDoc(await Store.openDoc(x));
    const db = await new Promise((yes, no) => {
      const r = window.indexedDB.open('quettailieu');
      r.onsuccess = () => yes(r.result);
      r.onerror = () => no(r.error);
    });
    const c = db.transaction('files').objectStore('files').count();
    await new Promise((yes) => {
      c.onsuccess = yes;
    });
    db.close();
    return c.result;
  }, id);
  ok(left === 0, 'xoá tài liệu rồi còn ' + left + ' file trong kho');
  ok.done();
});

step('Tải lại / đóng băng trang giữa lúc chuyển Word: tài liệu còn nguyên, không kẹt hộp thoại, làm lại được', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.makeDocument([t.img('page_flat.jpg'), t.img('doc_4_beige.jpg')]);
  const before = JSON.stringify(await audit(page));
  const start = async () => {
    await s.tap('Word');
    await s.menuItem('Lưu file Word vào máy');
    await page.waitForFunction(() => /Đang (chuyển sang Word|đọc chữ)|[Tt]rang 1/.test(
      [...document.querySelectorAll('.modal-layer')].map((e) => e.textContent).join(' ')), null, { timeout: 60000 });
  };
  await start();
  await page.reload();
  await page.waitForFunction(() => window.__qtl && window.__qtl.home, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  ok(await page.locator('.modal-layer').count() === 0, 'tải lại trang mà vẫn còn hộp thoại');
  const after = JSON.stringify(await audit(page));
  ok(after === before, 'tải lại giữa lúc chuyển Word làm tài liệu đổi: ' + before + ' -> ' + after);
  await s.tap(page.locator('.doc-list .doc-row').first());
  await page.locator('.page-card').nth(1).waitFor({ timeout: 15000 });
  const [pdf] = await s.download(() => s.tap('Lưu PDF'), 1, t.dir('reload'), 60000);
  ok(readFileSync(pdf.path).length > 50000, 'tải lại rồi lưu PDF: file hỏng');
  if (t.browser === 'chromium') {
    // điện thoại khoá màn hình / chuyển ứng dụng: trình duyệt đóng băng trang rồi cho chạy tiếp
    const cdp = await s.ctx.newCDPSession(page);
    const t0 = Date.now();
    const [docx] = await s.download(async () => {
      await start();
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await new Promise((r) => setTimeout(r, 4000));
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
    }, 1, t.dir('reload'), 120000);
    console.log('      đóng băng 4 s: file Word ra sau ' + (Date.now() - t0) + ' ms');
    ok(readFileSync(docx.path).length > 5000, 'đóng băng rồi chạy tiếp: file Word hỏng');
    await page.waitForTimeout(500);
    ok(await page.locator('.modal-layer').count() === 0, 'đóng băng rồi chạy tiếp: hộp thoại chờ bị kẹt');
  }
  ok.done();
});

step('Mở đóng lặp lại các màn hình: không giữ dần ảnh, địa chỉ ảnh, worker', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.makeDocument([t.img('page_flat.jpg'), t.img('doc_4_beige.jpg')]);
  await s.home();
  await page.evaluate(() => {
    const live = { urls: new Set(), bitmaps: 0, workers: 0, made: 0 };
    window.__leak = live;
    const mk = URL.createObjectURL.bind(URL);
    const rv = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (b) => { const u = mk(b); live.urls.add(u); live.made += 1; return u; };
    URL.revokeObjectURL = (u) => { live.urls.delete(u); rv(u); };
    const cib = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (...a) => { const b = await cib(...a); live.bitmaps += 1; live.made += 1; return b; };
    const close = window.ImageBitmap.prototype.close;
    window.ImageBitmap.prototype.close = function () { if (this.width) live.bitmaps -= 1; return close.call(this); };
    const W0 = window.Worker;
    window.Worker = class extends W0 {
      constructor(...a) { super(...a); live.workers += 1; }

      terminate() { live.workers -= 1; super.terminate(); }
    };
  });
  const count = () => page.evaluate(() => ({ urls: window.__leak.urls.size, bitmaps: window.__leak.bitmaps, workers: window.__leak.workers,
    nodes: document.getElementsByTagName('*').length, layers: document.querySelectorAll('.screen').length }));
  const round = async () => {
    await s.tap(page.locator('.doc-list .doc-row').first());
    await page.locator('.page-card img').first().waitFor();
    await s.tap('Sửa');
    await s.screen('Chỉnh sửa', 15000);
    await s.idle();
    for (const [name, title] of [['Xóa thông minh', 'Xóa thông minh'], ['Brush', 'Đánh dấu']]) {
      await s.tap(name);
      await s.screen(title, 15000);
      await s.editReady();
      await s.tap('Hủy');
      await s.screen('Chỉnh sửa', 15000);
    }
    await s.tap('Cắt');
    await s.screen('Cắt trang', 15000);
    await page.locator('.crop-stage').waitFor();
    await page.waitForTimeout(300);
    await s.tap('Hủy');
    await s.screen('Chỉnh sửa', 15000);
    await s.home();
    await page.waitForTimeout(300);
  };
  await round();
  await round();
  const a = await count();
  for (let i = 0; i < 6; i++) await round();
  const b = await count();
  console.log('      sau 2 lượt ' + JSON.stringify(a) + ', sau 8 lượt ' + JSON.stringify(b));
  const made = await page.evaluate(() => window.__leak.made);
  t.note('đã tạo ' + made + ' ảnh / địa chỉ ảnh');
  ok(made >= 16, 'bộ đếm chỉ bắt được ' + made + ' ảnh: phép thử không có giá trị');
  for (const k of ['urls', 'bitmaps', 'workers', 'layers']) ok(b[k] <= a[k], 'mở đóng 6 lượt giữ thêm ' + k + ': ' + a[k] + ' -> ' + b[k]);
  ok(b.nodes <= a.nodes + 20, 'mở đóng 6 lượt thêm phần tử: ' + a.nodes + ' -> ' + b.nodes);
  ok.done();
});

step('Chuyển sang thẻ khác giữa lúc nhập nhiều ảnh: việc nhập vẫn chạy tới hết', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.screen('Quét tài liệu');
  // thẻ đang ẩn thì trình duyệt không gọi requestAnimationFrame nữa (trình duyệt thử không ẩn thẻ thật nên giả lập: ẩn từ
  // lúc hộp thoại chờ hiện lên)
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__held = [];
    window.__back = () => {
      window.requestAnimationFrame = raf;
      for (const f of window.__held) raf(f);
    };
    window.requestAnimationFrame = (f) => (/Đang nhập ảnh/.test(document.body.textContent) ? window.__held.push(f) : raf(f));
  });
  const files = ['page_flat.jpg', 'doc_4_beige.jpg', 'doc_1_wood.jpg', 'doc_5_blue.jpg'].map(t.img);
  await s.pick(() => s.tap('Nhập ảnh'), files);
  let n = 0;
  const t0 = Date.now();
  while (n < files.length && Date.now() - t0 < 45000) {
    await page.waitForTimeout(250);
    // đọc thẳng kho: tài liệu đang nhập còn là bản nháp, không có trong danh sách
    n = await page.evaluate(() => new Promise((res, rej) => {
      const o = window.indexedDB.open('quettailieu');
      o.onerror = () => rej(o.error);
      o.onsuccess = () => {
        const q = o.result.transaction('docs').objectStore('docs').getAll();
        q.onsuccess = () => {
          o.result.close();
          res(q.result.reduce((m, d) => Math.max(m, d.pages.length), 0));
        };
      };
    }));
  }
  const held = await page.evaluate(() => window.__held.length);
  ok(held > 0, 'không giữ lại khung hình nào: phép thử không có giá trị');
  ok(n === files.length, 'thẻ đang ẩn: mới nhập được ' + n + '/' + files.length + ' ảnh sau 45 giây');
  t.note('thẻ ẩn: nhập ' + n + ' ảnh trong ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, giữ lại ' + held + ' khung hình');
  await page.evaluate(() => window.__back());
  await s.screen('Chỉnh sửa', 90000);
  const d = await s.idle(120000);
  ok(d.pages.length === files.length, 'quay lại thẻ: tài liệu có ' + d.pages.length + ' trang');
  ok.done();
});

step('Phóng trang bằng hai ngón rồi chạm thêm ngón thứ ba, nhấc một ngón: mức phóng không nhảy', async (t) => {
  const s = await t.open();
  const ok = gather();
  await s.importToEditor([t.img('page_flat.jpg')]);
  const stage = s.page.locator('section.screen:not([aria-hidden="true"])').last().locator('.stage');
  const box = await stage.boundingBox();
  const B = (u, v) => [box.x + u * box.width, box.y + v * box.height];
  const zoom = () => s.page.evaluate(() => window.__qtl.topScreen().debug.view.zoom);
  await fingers(stage, [
    ['down', 91, B(0.4, 0.5)], ['down', 92, B(0.6, 0.5)], ['move', 92, B(0.7, 0.5)], ['move', 92, B(0.8, 0.5)],
  ]);
  const z1 = await zoom();
  ok(z1 > 1.8 && z1 < 2.2, 'dang gấp đôi: mức phóng ' + z1);
  await fingers(stage, [['down', 93, B(0.75, 0.55)], ['up', 91, B(0.4, 0.5)], ['move', 93, B(0.75, 0.555)], ['move', 92, B(0.805, 0.5)]]);
  const z2 = await zoom();
  ok(Math.abs(z2 / z1 - 1) < 0.15, 'nhấc một trong ba ngón: mức phóng nhảy từ ' + z1.toFixed(2) + ' thành ' + z2.toFixed(2));
  await fingers(stage, [['up', 92, B(0.805, 0.5)], ['up', 93, B(0.75, 0.555)]]);
  ok(Math.abs((await zoom()) / z2 - 1) < 0.01, 'nhấc hết ngón: mức phóng đổi');
  ok.done();
});

step('Tên file tải về: tiêu đề rất dài, có biểu tượng cảm xúc, toàn ký tự cấm', async (t) => {
  const s = await t.open();
  const ok = gather();
  const got = await s.page.evaluate(async () => {
    const { fileName } = await import(new URL('js/ui.js', document.baseURI).href);
    const of = (title) => new File([''], fileName(title, 'pdf')).name;
    return {
      emoji: of('a'.repeat(79) + String.fromCodePoint(0x1F4C4) + ' b'), even: of('a'.repeat(78) + String.fromCodePoint(0x1F4C4) + ' b'),
      banned: of('///\\\\:*?"<>|'), long: of('Giấy chứng nhận '.repeat(20)), empty: of(''), line: of('Hợp\nđồng\tthuê'),
    };
  });
  ok(got.emoji === 'a'.repeat(79) + '.pdf', 'biểu tượng bị cắt đôi: ' + JSON.stringify(got.emoji));
  ok(got.even === 'a'.repeat(78) + String.fromCodePoint(0x1F4C4) + '.pdf', 'biểu tượng vừa đủ chỗ: ' + JSON.stringify(got.even));
  ok(got.banned === 'Tai lieu.pdf' && got.empty === 'Tai lieu.pdf', 'tên trống: ' + got.banned + ' / ' + got.empty);
  ok(new TextEncoder().encode(got.long).length <= 255 && got.long.endsWith('.pdf'), 'tên dài: ' + got.long);
  ok(got.line === 'Hợp đồng thuê.pdf', 'xuống dòng trong tiêu đề: ' + JSON.stringify(got.line));
  ok.done();
});

step('Lõi xuất file chết giữa lúc chuyển Word nhiều trang: không lưu file thiếu trang mà báo đã xong', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.makeDocument([t.img('page_flat.jpg'), t.img('doc_3_gray.jpg'), t.img('doc_1_wood.jpg')]);
  s.allow(/giả lập/, /lõi xử lý ảnh/, /khởi động lại giữa chừng/, /^Error$/);
  // trang đã phân tích nằm trong bộ nhớ của worker: worker chết ở trang 3 là mất trang 1 và 2
  await page.evaluate(async () => {
    window.__qtlLastExport = null;
    const { exportCore } = await import(new URL('js/exporter.js', document.baseURI).href);
    const real = exportCore.call.bind(exportCore);
    let kept = 0, killed = false;
    exportCore.call = (op, args, tr) => {
      const r = real(op, args, tr);
      if (op === 'wordKeep' || op === 'wordPicturePage') kept++;
      if (kept === 2 && !killed && op === 'wordAnalyze') {
        killed = true;
        window.__killed = true;
        exportCore.worker.dispatchEvent(new window.ErrorEvent('error', { message: 'giả lập hết bộ nhớ' }));
      }
      return r;
    };
  });
  await s.tap('Word');
  await s.menuItem('Lưu file Word vào máy');
  await page.waitForFunction(() => window.__killed, null, { timeout: 150000 });
  const said = await (await page.waitForFunction(() => {
    const x = [...document.querySelectorAll('.toast')].map((e) => e.textContent).find((e) => /Word/.test(e));
    return x || null;
  }, null, { timeout: 120000, polling: 50 })).jsonValue();
  t.note('thông báo: ' + said);
  const ex = await s.lastExport();
  const pages = ex ? readDocx(ex.files[0].bytes).pages : 0;
  ok(!/^Đã/.test(said) || pages === 3, 'báo "' + said + '" nhưng file chỉ có ' + pages + '/3 trang');
  ok(/^Đã/.test(said) || (/^Lỗi lưu file Word: .*thử lại/.test(said) && !ex), 'lời báo lỗi không nói phải làm gì: ' + said);
  // lần sau chạy lại bình thường, đủ trang
  await page.waitForFunction(() => !document.querySelector('.modal-layer'), null, { timeout: 20000 });
  await page.waitForTimeout(2000); // bộ chặn chạm đúp bỏ lần xuất tới ngay sau lần trước
  const [docx] = await s.download(async () => {
    await s.tap('Word');
    await s.menuItem('Lưu file Word vào máy');
  }, 1, t.dir('word_chet'), 240000);
  const again = readDocx(docx.bytes).pages;
  ok(again === 3, 'chuyển lại sau khi lõi chết: ' + again + '/3 trang');
  ok.done();
});

/** Chuyển hai trang có chữ sang Word, bộ nhận dạng hỏng ở trang đầu theo cách `how`: chỉ trang đó được phép thành ảnh. */
async function ocrFails(t, how) {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.makeDocument([t.img('page_flat.jpg'), t.img('page_flat.jpg')]);
  s.allow(/giả lập/, /nhận dạng/, /^Error$/);
  await page.evaluate((kind) => {
    window.__qtlLastExport = null;
    const Real = window.Worker;
    window.Worker = class extends Real {
      postMessage(m, tr) {
        const first = m && m.action === 'recognize' && !window.__ocrFailed;
        if (first) window.__ocrFailed = true;
        if (!first || kind === 'chết') super.postMessage(m, tr);
        if (!first) return;
        setTimeout(() => {
          if (kind === 'chết') {
            // worker dừng hẳn: chỉ có sự kiện "error", không có câu trả lời nào cho việc đang chạy (WebKit bỏ qua sự kiện
            // gửi vào worker đã terminate() nên phải phát trước khi dừng)
            this.dispatchEvent(new window.ErrorEvent('error', { message: 'giả lập hết bộ nhớ' }));
            this.terminate();
          } else {
            const { workerId, jobId, action } = m;
            const data = { workerId, jobId, action, status: 'reject', data: 'RuntimeError: memory access out of bounds (giả lập)' };
            this.dispatchEvent(new window.MessageEvent('message', { data }));
          }
        }, 300);
      }
    };
  }, how);
  await s.tap('Word');
  await s.menuItem('Lưu file Word vào máy');
  await page.waitForFunction(() => window.__ocrFailed, null, { timeout: 60000 });
  const said = await page.waitForFunction(() => {
    const x = [...document.querySelectorAll('.toast')].map((e) => e.textContent).find((e) => /Word/.test(e));
    return x || null;
  }, null, { timeout: 90000, polling: 50 }).then((h) => h.jsonValue()).catch(() => null);
  const waiting = await page.evaluate(() => [...document.querySelectorAll('.dialog')].map((e) => e.textContent).join(' | '));
  ok(said, 'sau 90 giây vẫn chờ: "' + waiting + '"');
  if (said) {
    t.note('thông báo: ' + said);
    const ex = await s.lastExport();
    const doc = ex && readDocx(ex.files[0].bytes);
    ok(doc && doc.pages === 2, 'file Word: ' + (doc ? doc.pages : 0) + '/2 trang');
    ok(doc && doc.lines.length > 5, 'trang sau không có chữ: ' + (doc ? doc.lines.length : 0) + ' dòng');
    ok(/ 1 trang không nhận dạng được chữ/.test(said), 'phải chỉ một trang thành ảnh: ' + said);
  }
  ok.done();
}

step('Bộ nhận dạng chữ chết giữa lúc chuyển Word: không chờ mãi, trang sau vẫn có chữ', (t) => ocrFails(t, 'chết'));

step('Bộ nhận dạng chữ báo lỗi ở một trang: không làm trang sau mất chữ', (t) => ocrFails(t, 'từ chối'));

step('Xóa thông minh đóng lại khi ảnh còn đang nạp, mở ngay trên trang khác: không lẫn ảnh của trang trước', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg'), t.img('doc_3_gray.jpg')]);
  await s.idle();
  // máy chậm: ảnh của trang thứ nhất nạp xong sau khi người dùng đã bỏ đi
  await page.evaluate(() => {
    const real = window.createImageBitmap.bind(window);
    let first = true;
    window.createImageBitmap = async (...a) => {
      const r = await real(...a);
      if (first && window.__qtl.topScreen().el.getAttribute('aria-label') === 'Xóa thông minh') {
        first = false;
        await new Promise((go) => (window.__go = go));
        setTimeout(() => (window.__late = true), 1500);
      }
      return r;
    };
  });
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await page.waitForFunction(() => window.__go, null, { timeout: 20000 });
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await s.tap('Trang sau');
  await s.idle();
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  const look = () => page.evaluate(() => {
    const c = window.__qtl.topScreen().debug.view.el.querySelector('canvas');
    const k = document.createElement('canvas');
    k.width = 24;
    k.height = 32;
    const x = k.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, 24, 32);
    return { size: c.width + 'x' + c.height, px: [...x.getImageData(0, 0, 24, 32).data].filter((v, i) => i % 4 === 1) };
  });
  const v0 = await look();
  await page.evaluate(() => window.__go());
  await page.waitForFunction(() => window.__late, null, { timeout: 20000 });
  await s.tap('Hình chữ nhật');
  const P = await s.mapper();
  const el = (await page.evaluateHandle(() => window.__qtl.topScreen().debug.view.el)).asElement();
  await flick(el, [P(0.1, 0.04), P(0.3, 0.08), P(0.5, 0.12), P(0.5, 0.12)]);
  await s.editReady();
  const v1 = await look();
  // ngoài khung vừa xoá (nửa dưới trang) ảnh phải y như cũ
  let diff = 0;
  for (let i = 24 * 8; i < v0.px.length; i++) diff += Math.abs(v0.px[i] - v1.px[i]);
  diff /= v0.px.length - 24 * 8;
  const said = await page.evaluate(() => [...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' | '));
  t.note('lệch ngoài khung ' + diff.toFixed(2) + (said ? ', thông báo: ' + said : ''));
  ok(v0.size === v1.size && diff < 3, 'xoá xong màn hình hiện ảnh khác: ' + v0.size + ' -> ' + v1.size + ', lệch ' + diff.toFixed(1) + ' mức xám');
  ok(!/Không/.test(said), 'xoá không được: ' + said);
  ok.done();
});

/** PNG xám tổng hợp (depth 1 / 8 / 16 bit): giấy trắng, các "dòng chữ" đen dài ngắn khác nhau. */
function pagePng(w, h, depth, rgb) {
  const ch = rgb ? 3 : 1;
  const bpr = Math.ceil((w * depth * ch) / 8);
  const unit = Math.max(8, Math.round(Math.min(w, h) / 40));
  const row = (y) => {
    const b = Buffer.alloc(bpr + 1, 0xff);
    b[0] = 0;
    const line = Math.floor(y / unit);
    if (y > 3 * unit && y < h - 3 * unit && line % 3 === 0) {
      const from = Math.round(bpr * 0.1), to = Math.round(bpr * (0.55 + 0.1 * (line % 4)));
      b.fill(0x10, from + 1, to + 1);
    }
    return b;
  };
  const crc = (buf) => {
    let c = -1;
    for (const v of buf) {
      c ^= v;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ -1) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4), sum = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = depth;
  head[9] = rgb ? 2 : 0;
  const rows = [];
  for (let y = 0; y < h; y++) rows.push(row(y));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

step('Ảnh rất dài, rất rộng, 16 bit, 48 triệu điểm, HEIC: nhập và dựng được hoặc báo rõ, không treo', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  const dir = t.dir('anh_la');
  const put = (name, buf) => {
    writeFileSync(join(dir, name), buf);
    return join(dir, name);
  };
  const cases = [
    ['ảnh dài 600 x 12000', put('dai.png', pagePng(600, 12000, 8))],
    ['ảnh rộng 12000 x 600', put('rong.png', pagePng(12000, 600, 8))],
    ['xám 16 bit', put('xam16.png', pagePng(1200, 1600, 16))],
    ['màu 16 bit', put('mau16.png', pagePng(1200, 1600, 16, true))],
    ['48 triệu điểm', put('48mp.png', pagePng(6000, 8000, 1))],
  ];
  const heic = put('anh.heic', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(4),
    Buffer.from('mif1heic'), Buffer.alloc(4000, 7)]));
  s.allow(/Image corrupt or truncated/);
  for (const [name, file] of cases) {
    const t0 = Date.now();
    await s.importToEditor([file]);
    await s.idle();
    const ms = Date.now() - t0;
    const st = await s.pageStats(0);
    const [lo, hi] = [Math.min(...st.cells), Math.max(...st.cells)];
    t.note(name + ': ' + ms + ' ms, kết quả ' + st.w + 'x' + st.h + ', độ sáng ' + lo.toFixed(0) + '-' + hi.toFixed(0));
    ok(hi > 200 && lo < hi - 20, name + ': ảnh kết quả trắng trơn / đen (độ sáng ' + lo.toFixed(0) + '-' + hi.toFixed(0) + ')');
    await s.finishToDocument();
    await s.home();
  }
  await s.pick(() => s.tap('Nhập ảnh'), [heic]);
  const said = await (await page.waitForFunction(() => {
    const x = [...document.querySelectorAll('.toast, .dialog')].map((e) => e.textContent).find((e) => /đọc/.test(e));
    return x || null;
  }, null, { timeout: 20000, polling: 50 })).jsonValue();
  t.note('HEIC: ' + said);
  ok(/[Kk]hông đọc được/.test(said), 'HEIC: ' + said);
  ok.done();
});

step('Kho từ chối ghi khi đổi tên / xoá tài liệu: báo rõ, tên cũ còn nguyên, sửa tiếp vẫn lưu được', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  await s.makeDocument([t.img('doc_1_wood.jpg')]);
  s.allow(/giả lập/, /UnknownError/);
  const title = page.locator('section[aria-label="Tài liệu"] .topbar .title');
  const old = await title.textContent();
  const broken = (on) => page.evaluate((v) => {
    const P = window.IDBObjectStore.prototype;
    if (!window.__idb) window.__idb = { put: P.put, delete: P.delete };
    for (const k of ['put', 'delete']) {
      P[k] = !v ? window.__idb[k] : () => {
        throw new window.DOMException('giả lập kho hỏng', 'UnknownError');
      };
    }
  }, on);
  const rename = async (to, open) => {
    await open();
    const dlg = await s.waitDialog('Đổi tên tài liệu');
    await dlg.getByLabel('Đổi tên tài liệu').fill(to);
    await s.tap('Đổi tên', { scope: dlg });
    await s.noDialog();
  };
  const remove = async (open) => {
    await open();
    const dlg = await s.waitDialog('Xoá tài liệu?');
    await s.tap('Xoá', { scope: dlg });
    await s.noDialog();
  };
  const said = (text) => s.toast(text, 4000).then(() => true, () => false);
  const row = (name) => page.locator('button.doc-row[aria-label="' + name + '"]');
  const menuOf = (button, item) => async () => {
    await s.tap(button);
    await s.menuItem(item);
  };
  // 1: màn hình tài liệu
  await broken(true);
  await rename('Tên không lưu được', () => s.tap('Đổi tên'));
  ok(await said('Không đổi được tên'), 'màn hình tài liệu: đổi tên không ghi được mà không báo');
  ok((await title.textContent()) === old, 'màn hình tài liệu: tiêu đề đổi dù không lưu được');
  await remove(menuOf('Tùy chọn khác', 'Xoá tài liệu'));
  ok(await said('Không xoá được tài liệu'), 'màn hình tài liệu: xoá không được mà không báo');
  // kho dùng lại được: tài liệu chưa bị xoá nên đổi tên phải vào kho
  await broken(false);
  await rename('Biên bản sau khi lỗi', () => s.tap('Đổi tên'));
  await s.home();
  // (danh sách cũ còn hiện một nhịp trước khi nạp lại: chờ tên mới, không lấy tên đang thấy)
  const kept = await row('Biên bản sau khi lỗi').waitFor({ timeout: 6000 }).then(() => true, () => false);
  ok(kept, 'sau lần xoá không thành, tên mới không vào kho (danh sách vẫn ghi "' + old + '")');
  // 2: danh sách trang chủ
  const name = kept ? 'Biên bản sau khi lỗi' : old;
  await broken(true);
  await rename('Tên không lưu được', menuOf('Tùy chọn tài liệu', 'Đổi tên'));
  ok(await said('Không đổi được tên'), 'trang chủ: đổi tên không ghi được mà không báo');
  await remove(menuOf('Tùy chọn tài liệu', 'Xoá'));
  ok(await said('Không xoá được tài liệu'), 'trang chủ: xoá không được mà không báo');
  await broken(false);
  await s.tap(row(name));
  await s.screen('Tài liệu', 15000);
  ok((await title.textContent()) === name, 'mở lại tài liệu thấy tên chưa hề được lưu: ' + (await title.textContent()));
  // 3: xoá thật vẫn xoá
  await remove(menuOf('Tùy chọn khác', 'Xoá tài liệu'));
  await page.waitForFunction(() => !document.querySelector('button.doc-row'), null, { timeout: 15000 })
    .catch(() => ok(false, 'kho dùng lại được mà vẫn không xoá được tài liệu'));
  ok.done();
});

/** Tài liệu như đang nằm trong kho (không qua bản đang mở trong bộ nhớ). */
function rawDocs(page) {
  return page.evaluate(() => new Promise((res, rej) => {
    const o = window.indexedDB.open('quettailieu');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const q = o.result.transaction('docs').objectStore('docs').getAll();
      q.onerror = () => rej(q.error);
      q.onsuccess = () => {
        o.result.close();
        res(q.result.map((d) => ({ header: d.header || null, pages: d.pages.map((p) => ({ id: p.id, src: p.src })) })));
      };
    };
  }));
}

step('Kho từ chối ghi khi đặt tiêu đề trang / chụp lại / xoá trang: báo rõ, trang cũ còn nguyên, làm lại vẫn lưu được', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  s.allow(/giả lập/, /UnknownError/);
  await s.makeDocument([t.img('edit_page.jpg'), t.extra('tilted.jpg')]);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  const first = await s.idle();
  const ids = first.pages.map((p) => p.id);
  // danh sách trang không ghi được, file ảnh vẫn ghi được
  const broken = (on) => page.evaluate((v) => {
    const P = window.IDBObjectStore.prototype;
    if (!window.__put) window.__put = P.put;
    P.put = !v ? window.__put : function (...a) {
      if (this.name === 'docs') throw new window.DOMException('giả lập kho hỏng', 'UnknownError');
      return window.__put.apply(this, a);
    };
  }, on);
  const said = (text) => s.toast(text, 4000).then(() => true, () => false);

  // 1: tiêu đề trang
  const setHeader = async (text) => {
    await s.tap('Tiêu đề trang');
    const dlg = await s.waitDialog('Tiêu đề trang');
    const input = dlg.getByLabel('Tiêu đề trang');
    const was = await input.inputValue();
    await input.fill(text);
    await s.tap('Áp dụng', { scope: dlg });
    await s.noDialog();
    return was;
  };
  await broken(true);
  await setHeader('BB thử');
  ok(await said('Không lưu được tiêu đề trang'), 'tiêu đề trang không ghi được mà không báo');
  await broken(false);
  const was = await setHeader('BB thử');
  ok(was === '', 'mở lại hộp thoại thấy tiêu đề chưa hề được lưu: "' + was + '"');
  ok(await said('Đã áp dụng tiêu đề trang'), 'kho dùng lại được mà bấm "Áp dụng" không có tác dụng gì');
  let kept = await rawDocs(page);
  ok(kept[0].header && kept[0].header.text === 'BB thử', 'tiêu đề trang không vào kho: ' + JSON.stringify(kept[0].header));

  // dò lại mép giấy mà lõi xử lý ảnh báo lỗi: phải nói ra, màn hình dùng tiếp được
  await page.evaluate(async () => {
    const { previewCore } = await import(new URL('js/core.js', document.baseURI).href);
    window.__qtl.topScreen().debug.doc.pages[0].auto = false;
    previewCore.call = function (fn, ...a) {
      if (fn !== 'detect') return Object.getPrototypeOf(this).call.call(this, fn, ...a);
      delete this.call;
      return Promise.reject(new Error('giả lập lõi hỏng'));
    };
  });
  await s.tap('Cắt');
  const sc = await s.screen('Cắt trang');
  const auto = sc.getByRole('radio', { name: 'Tự động cắt' });
  await s.tap(auto);
  ok(await said('Chưa nhận ra mép giấy'), 'dò mép giấy lỗi mà không báo');
  await s.tap(auto);
  await page.waitForTimeout(1500);
  ok((await auto.getAttribute('aria-checked')) === 'true', 'bấm lại sau khi lõi chạy lại được: vẫn chưa dò được mép giấy');
  await s.back();
  await s.screen('Chỉnh sửa');

  // 2: chụp lại — ảnh mới ghi được, danh sách trang thì không
  await broken(true);
  await s.pick(() => s.tap('Chụp lại'), [t.img('doc_5_blue.jpg')]);
  ok(await said('Lỗi lưu ảnh'), 'chụp lại không lưu được mà không báo');
  await broken(false);
  let d = await s.doc();
  ok(!!first.pages[0].src && d.pages[0].src === first.pages[0].src,
    'chụp lại báo lỗi mà trang đã đổi sang ảnh mới: ' + first.pages[0].src + ' -> ' + d.pages[0].src);

  // 3: xoá trang — lần đầu không ghi được, bấm lại chỉ được mất đúng trang ấy
  const remove = async () => {
    await s.tap('Xoá trang');
    const dlg = await s.waitDialog('Xoá trang này?');
    await s.tap('Xoá', { scope: dlg });
    await s.noDialog();
  };
  await broken(true);
  await remove();
  ok(await said('Không xoá được trang'), 'xoá trang không ghi được mà không báo');
  d = await s.doc();
  ok(d.pages.length === 2, 'xoá trang không thành mà bản đang mở còn ' + d.pages.length + ' trang');
  await broken(false);
  await remove();
  for (let i = 0; i < 40; i++) {
    kept = await rawDocs(page);
    if (!kept.length || kept[0].pages.length < 2) break;
    await page.waitForTimeout(200);
  }
  await page.waitForTimeout(1000); // xoá nhầm trang cuối cùng thì tài liệu mất sau đó một nhịp
  kept = await rawDocs(page);
  if (!ok(kept.length === 1 && kept[0].pages.length === 1, 'bấm xoá trang thêm một lần làm mất cả tài liệu hai trang')) ok.done();
  ok(kept[0].pages[0].id === ids[1], 'trang còn lại không phải trang 2');

  // 4: thêm một ảnh rồi bỏ ở màn hình cắt
  await s.tap('Xong');
  await s.screen('Tài liệu');
  await s.idle();
  await s.tap('Thêm');
  await s.pick(() => s.menuItem('Chọn ảnh từ máy'), [t.img('doc_5_blue.jpg')]);
  await s.screen('Cắt trang', 60000);
  await broken(true);
  await s.back();
  ok(await said('Không bỏ được ảnh vừa thêm'), 'không bỏ được ảnh vừa thêm mà không báo');
  await broken(false);
  await s.screen('Tài liệu');
  d = await s.idle();
  kept = await rawDocs(page);
  ok(d.pages.length === kept[0].pages.length, 'bản đang mở có ' + d.pages.length + ' trang, trong kho ' + kept[0].pages.length);
  const [end] = await audit(page);
  ok(!end.lost && !end.extra, 'trang mất ảnh gốc: ' + end.lost + ', file thừa: ' + end.extra);
  ok.done();
});

/** Nút / ô nhập đang hiện mà trình đọc màn hình không có tên để đọc; chữ quá nhạt so với nền. */
function a11y(page) {
  return page.evaluate(() => {
    const top = [...document.querySelectorAll('.modal-layer, .pad-layer, section.screen:not([aria-hidden="true"])')].pop();
    const shown = (e) => e.getClientRects().length > 0 && window.getComputedStyle(e).visibility !== 'hidden';
    const out = [];
    for (const e of top.querySelectorAll('button, a[href], input, textarea, select, [role="button"], [tabindex="0"]')) {
      if (!shown(e)) continue;
      const ids = (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      const name = e.getAttribute('aria-label') || ids.map((i) => (document.getElementById(i) || {}).textContent || '').join(' ')
        || e.innerText || e.title || (e.labels && e.labels[0] && e.labels[0].innerText) || (e.querySelector('img[alt]') || {}).alt || '';
      if (!name.trim()) out.push('không có tên: ' + e.outerHTML.slice(0, 90));
    }
    const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((a, k, i) => {
      const v = c[i] / 255;
      return a + k * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const walk = document.createTreeWalker(top, window.NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (!walk.currentNode.textContent.trim() || !shown(el) || el.closest('[disabled], .disabled, [aria-disabled="true"]')) continue;
      let bg = null;
      for (let e = el; e && !bg; e = e.parentElement) {
        const st = window.getComputedStyle(e);
        if (st.backgroundImage !== 'none' || Number(st.opacity) < 1) break;
        const c = rgb(st.backgroundColor);
        if (c.length === 3 || c[3] === 1) bg = c;
      }
      // chữ trắng trên nút màu chủ đạo (#00B596) chỉ đạt 2,6:1 — màu chung của ba bản Android, iOS, web, không đổi riêng ở đây
      if (!bg || bg.slice(0, 3).join() === '0,181,150') continue;
      const st = window.getComputedStyle(el);
      const [a, b] = [lum(rgb(st.color)), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < (parseFloat(st.fontSize) >= 18.66 ? 3 : 4.5)) {
        out.push('chữ nhạt ' + ratio.toFixed(2) + ': "' + walk.currentNode.textContent.trim().slice(0, 30) + '" ' + st.color + ' trên ' + bg.slice(0, 3).join(','));
      }
    }
    return [...new Set(out)];
  });
}

step('Cú chạm thứ hai của lần chạm đúp quanh hộp thoại: không rơi xuống trang bên dưới, không bấm vào hộp thoại vừa hiện dù máy bận', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg')]);
  /** Chạm đúp thật (hai cú bấm sát nhau) vào giữa một nút. */
  const twice = async (button) => {
    await s.tapReady();
    const b = await button.boundingBox();
    const at = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.click(...at);
    await page.mouse.click(...at);
  };
  // hộp thoại đóng ở lần chạm đầu: lần sau rơi đúng vào trang đang sửa
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  let P = await s.mapper();
  const ops = () => page.evaluate(() => window.__qtl.topScreen().debug.ops.length);
  await s.drag([P(0.25, 0.3), P(0.5, 0.32)]);
  await s.editReady();
  check((await ops()) === 1, 'nét vẽ của phép thử không được ghi');
  await s.tap('Hủy');
  await twice((await s.waitDialog('Bỏ các thay đổi?')).getByRole('button', { name: 'Ở lại', exact: true }));
  await s.noDialog();
  await s.editReady();
  ok((await ops()) === 1, 'chạm đúp "Ở lại" xoá thêm một chấm trên trang (' + (await ops()) + ' thao tác)');
  await s.discard();
  await s.screen('Chỉnh sửa');
  await s.idle();
  // khung ký tên đóng ở lần chạm đầu: lần sau không để lại dấu trên trang
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  const marks = () => page.evaluate(() => window.__qtl.topScreen().debug.marks().length);
  await s.tap('Ký tên');
  await twice(page.locator('.pad-layer').getByRole('button', { name: 'Đóng', exact: true }));
  await page.locator('.pad-layer').waitFor({ state: 'hidden', timeout: 10000 });
  await s.editReady();
  ok((await marks()) === 0 && (await s.top()) === 'Đánh dấu', 'chạm đúp "Đóng" của khung ký: ' + (await marks()) + ' mục đánh dấu, đang ở "' + (await s.top()) + '"');
  // phím Esc: đóng khung ký, không rời màn hình Đánh dấu
  await s.tap('Ký tên');
  await page.locator('.pad-layer').waitFor({ state: 'visible', timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  if (!ok(!(await page.locator('.pad-layer').isVisible()), 'phím Esc không đóng khung ký tên')) {
    await s.tap(page.locator('.pad-layer').getByRole('button', { name: 'Đóng', exact: true }));
  }
  ok((await s.top()) === 'Đánh dấu', 'phím Esc ở khung ký tên rời luôn màn hình Đánh dấu');
  // vẽ bình thường ngay sau đó vẫn nhận
  await s.tap('Brush');
  P = await s.mapper();
  await s.drag([P(0.25, 0.5), P(0.6, 0.56)]);
  ok((await marks()) === 1, 'nét vẽ sau khi khung ký đóng không được ghi');

  // máy bận: hộp thoại mở xong thì trang đứng 0,6 giây; cú chạm thứ hai (chạm 0,15 giây sau cú đầu) tới sau quãng đó
  for (const [what, inside] of [['mục của thực đơn vừa hiện', true], ['chỗ trống ngoài thực đơn', false]]) {
    await s.tapReady();
    const r = await page.evaluate(async (hit) => {
      const ui = await import(new URL('js/ui.js', document.baseURI).href);
      const tap = (x, y, stamp) => {
        for (const type of ['pointerdown', 'pointerup', 'click']) {
          const el = document.elementFromPoint(x, y);
          const e = new (type === 'click' ? MouseEvent : PointerEvent)(type, {
            bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, detail: type === 'click' ? 1 : 0, pointerId: 91, pointerType: 'touch',
          });
          if (stamp) Object.defineProperty(e, 'timeStamp', { value: stamp });
          el.dispatchEvent(e);
        }
      };
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      ui.gesture();
      let got = null;
      const t0 = performance.now();
      ui.menu('Thử chạm đúp', [{ label: 'Một' }, { label: 'Hai' }]).then((i) => { got = i; });
      while (performance.now() - t0 < 600);
      const b = [...document.querySelectorAll('.modal-layer button.item')].pop().getBoundingClientRect();
      const at = hit ? [b.left + b.width / 2, b.top + b.height / 2] : [6, 6];
      tap(at[0], at[1], t0 + 150);
      await wait(300);
      const late = got;
      await wait(500);
      if (got === null) tap(b.left + b.width / 2, b.top + b.height / 2, 0);
      await wait(100);
      return { late, got };
    }, inside);
    ok(r.late === null, 'máy bận: cú chạm thứ hai bấm trúng ' + what + ' (kết quả ' + r.late + ')');
    ok(r.got === 1 || r.late !== null, 'máy bận: chạm lại vào mục của thực đơn thì không nhận (kết quả ' + r.got + ')');
    await s.noDialog();
  }
  await s.discard();
  ok.done();
});

step('Xóa thông minh, Đánh dấu: chưa sửa gì thì ✕ / Quay lại ra ngay; đã sửa thì hỏi trước, "Ở lại" giữ nguyên, "Bỏ thay đổi" không đổi trang', async (t) => {
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  await s.importToEditor([t.img('edit_page.jpg')]);
  const d0 = (await s.idle()).pages[0];
  for (const [tool, title, count, line] of [
    ['Xóa thông minh', 'Xóa thông minh', () => page.evaluate(() => window.__qtl.topScreen().debug.ops.length), [[0.25, 0.3], [0.5, 0.32]]],
    ['Brush', 'Đánh dấu', () => page.evaluate(() => window.__qtl.topScreen().debug.marks().length), [[0.25, 0.5], [0.6, 0.56]]],
  ]) {
    const enter = async () => {
      await s.tap(tool);
      await s.screen(title);
      await s.editReady();
    };
    const change = async () => {
      const P = await s.mapper();
      await s.drag(line.map(([u, v]) => P(u, v)));
      await s.editReady();
      check((await count()) === 1, title + ': nét vẽ của phép thử không được ghi');
    };
    const here = async (what) => {
      await s.noDialog();
      check((await s.top()) === title, title + ': ' + what + ' mà rời màn hình (đang ở "' + (await s.top()) + '")');
      ok((await count()) === 1, title + ': ' + what + ' mà mất thay đổi');
    };
    // chưa sửa gì: ra ngay, không hỏi
    await enter();
    await s.tap('Hủy');
    await s.screen('Chỉnh sửa');
    await enter();
    await s.back();
    await s.screen('Chỉnh sửa');
    // đã sửa: ✕ hỏi, "Ở lại" giữ nguyên
    await enter();
    await change();
    await s.tap('Hủy');
    await s.tap('Ở lại', { scope: await s.waitDialog('Bỏ các thay đổi?') });
    await here('chọn Ở lại');
    // nút Quay lại của trình duyệt: lần một hỏi, lần hai đóng câu hỏi
    await s.back();
    await s.waitDialog('Bỏ các thay đổi?');
    await s.back();
    await here('Quay lại đóng câu hỏi');
    // Esc đóng câu hỏi, không bỏ thay đổi
    await s.tap('Hủy');
    await s.waitDialog('Bỏ các thay đổi?');
    await page.keyboard.press('Escape');
    await here('bấm Esc ở câu hỏi');
    // hoàn tác về như lúc mở: không còn gì để hỏi
    await s.tap('Hoàn tác');
    await s.editReady();
    await s.back();
    await s.screen('Chỉnh sửa');
    await s.noDialog();
    // bỏ thật: trang như cũ
    await enter();
    await change();
    await s.back();
    await s.tap('Bỏ thay đổi', { scope: await s.waitDialog('Bỏ các thay đổi?') });
    await s.screen('Chỉnh sửa');
    const d = (await s.idle()).pages[0];
    ok(d.out === d0.out && d.erase == null && d.marks == null, title + ': chọn Bỏ thay đổi mà trang vẫn đổi');
  }
  ok.done();
});

step('Trợ năng: mọi nút có tên để đọc, chữ đủ tương phản ở các màn hình và hộp thoại', async (t) => {
  const s = await t.open();
  const { page } = s;
  const ok = gather();
  const look = async (where) => {
    for (const m of await a11y(page)) ok(false, where + ' — ' + m);
  };
  await look('trang chủ trống');
  await s.importToEditor([t.img('page_flat.jpg'), t.img('doc_4_beige.jpg')]);
  await look('chỉnh sửa');
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  await look('xóa thông minh');
  await s.tap('Hủy');
  await s.tap('Brush');
  await s.screen('Đánh dấu');
  await s.editReady();
  await look('đánh dấu');
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');
  await s.tap('Cắt');
  await s.screen('Cắt trang');
  await page.waitForTimeout(400);
  await look('cắt trang');
  await s.tap('Hủy');
  await s.screen('Chỉnh sửa');
  await s.finishToDocument();
  await page.locator('.page-card img').first().waitFor();
  await look('tài liệu');
  for (const b of ['Thêm', 'Chia sẻ', 'Word']) {
    await s.tap(b);
    await page.locator('.modal-layer').waitFor();
    await look('hộp thoại ' + b);
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await page.locator('.modal-layer').waitFor({ state: 'detached' });
  }
  await s.home();
  await page.locator('.doc-list .doc-row').first().waitFor();
  await look('trang chủ');
  ok.done();
});

/** Bộ sinh số giả ngẫu nhiên có hạt giống (mulberry32): cùng hạt giống cho cùng dãy thao tác. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Người dùng bấm lung tung: mỗi bước chọn ngẫu nhiên một nút đang bấm được (có lúc chạm đúp), kéo trên trang, Esc, nút Quay
 * lại, gõ tên lạ, chọn ảnh tốt lẫn hỏng. Chạy dài hơn: MONKEY_SEED=<số> MONKEY_ACTIONS=<số bước>.
 */
step('Bấm ngẫu nhiên khắp ứng dụng (hạt giống cố định): không lỗi, không kẹt hộp thoại, không mất / thừa file', async (t) => {
  const seed = Number(process.env.MONKEY_SEED || 7);
  const total = Number(process.env.MONKEY_ACTIONS || 120);
  const rnd = rng(seed);
  const pickOne = (a) => a[Math.floor(rnd() * a.length)];
  const s = await t.open();
  const page = s.page;
  const ok = gather();
  const trail = [];
  const good = ['doc_1_wood.jpg', 'edit_page.jpg', 'page_flat.jpg'].map((n) => t.img(n));
  await s.makeDocument([t.img('doc_1_wood.jpg'), t.img('edit_page.jpg')]);
  page.on('filechooser', (fc) => {
    const r = rnd();
    const files = r < 0.15 ? [] : r < 0.3 ? [t.extra('text.jpg')] : r < 0.6 && fc.isMultiple() ? [pickOne(good), pickOne(good)] : [pickOne(good)];
    trail.push('  chọn ' + files.length + ' file');
    fc.setFiles(files).catch(() => {});
  });
  page.on('download', (d) => d.delete().catch(() => {}));
  await page.evaluate(() => {
    window.__said = [];
    new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.textContent) window.__said.push(n.textContent.slice(0, 160));
    }).observe(document.body, { childList: true, subtree: true });
  });
  const look = () => page.evaluate(() => {
    const top = window.__qtl.topScreen();
    const layers = [...document.querySelectorAll('.modal-layer')];
    const layer = layers.length ? layers[layers.length - 1] : top.el;
    const out = [];
    for (const el of layer.querySelectorAll('button, [role="button"], .doc-row')) {
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2;
      const y = b.top + b.height / 2;
      if (el.disabled || b.width < 4 || b.height < 4 || x < 1 || y < 1 || x > window.innerWidth - 1 || y > window.innerHeight - 1) continue;
      const at = document.elementFromPoint(x, y);
      if (!at || !(el === at || el.contains(at))) continue;
      out.push({ x, y, name: (el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0, 40) });
    }
    const st = layers.length ? null : layer.querySelector('.stage, .crop-stage');
    const b = st && st.getBoundingClientRect();
    const input = layer.querySelector('input[type="text"], textarea');
    return {
      title: (layer.querySelector('h1, h2, .title, .modal-title') || layer).textContent.trim().slice(0, 30),
      home: !layers.length && top === window.__qtl.home,
      modal: layers.length > 0,
      out,
      stage: b && b.width > 50 ? [b.left, b.top, b.width, b.height] : null,
      input: !!input && input.getBoundingClientRect().width > 4,
    };
  });
  for (let i = 0; i < total; i++) {
    const v = await look();
    const r = rnd();
    let did;
    if (v.input && r < 0.5) {
      did = 'gõ tên';
      await page.keyboard.type(pickOne(['Hoá đơn / tháng 1', 'a😀b', '  ', 'x'.repeat(90), '..\\con:"?*', 'Ảnh chụp']));
    } else if (v.stage && r < 0.3) {
      const [x, y, w, h] = v.stage;
      did = 'kéo trên trang';
      await page.mouse.move(x + rnd() * w, y + rnd() * h);
      await page.mouse.down();
      await page.mouse.move(x + rnd() * w, y + rnd() * h, { steps: 3 });
      if (rnd() < 0.1) await page.keyboard.press('Escape');
      await page.mouse.up();
    } else if (r < 0.06) {
      did = 'Esc';
      await page.keyboard.press('Escape');
    } else if (r < 0.14 && !v.home) {
      did = 'Quay lại';
      await page.evaluate(() => window.history.back());
    } else if (v.out.length) {
      const b = pickOne(v.out);
      const twice = rnd() < 0.2;
      did = (twice ? 'chạm đúp ' : 'bấm ') + b.name;
      await page.mouse.click(b.x, b.y);
      if (twice) await page.mouse.click(b.x, b.y);
    } else {
      did = 'chờ';
    }
    trail.push((i + 1) + '. [' + v.title + '] ' + did);
    await page.waitForTimeout(rnd() < 0.5 ? 20 : Math.round(rnd() * 500));
  }

  // hết bấm: mọi việc đang chạy phải kết thúc (không kẹt hộp thoại chờ), đóng dần về trang chủ
  const end = Date.now() + 90000;
  let v = await look();
  while (!v.home && Date.now() < end) {
    const close = v.out.find((b) => /^Bỏ( thay đổi)?$/.test(b.name)) || v.out.find((b) => /^(Hủy|Huỷ|Đóng|Quay lại|Xong|OK)/.test(b.name));
    // Esc chỉ đóng hộp thoại; màn hình không có nút đóng (Cắt trang) thì rời đi bằng nút Quay lại của trình duyệt
    if (close) await page.mouse.click(close.x, close.y);
    else if (v.modal) await page.keyboard.press('Escape');
    else await page.evaluate(() => window.history.back());
    trail.push('đóng [' + v.title + '] ' + (close ? close.name : v.modal ? 'Esc' : 'nút Quay lại'));
    await page.waitForTimeout(900); // dài hơn khoảng chặn chạm đúp
    v = await look();
  }
  writeFileSync(join(t.out, 'monkey-' + seed + '.txt'), trail.join('\n') + '\n');
  ok(v.home, 'không về được trang chủ, kẹt ở "' + v.title + '" — các nút: ' + v.out.map((b) => b.name).join(', '));
  const said = await page.evaluate(() => window.__said);
  const odd = said.filter((x) => /undefined|\bnull\b|NaN|\[object/.test(x));
  ok(!odd.length, 'lời nhắn lộ lỗi bên trong: ' + odd.slice(0, 3).join(' | '));
  const docs = () => page.evaluate(async () => {
    const Store = await import(new URL('js/store.js', document.baseURI).href);
    return (await Store.list()).map((d) => d.title + ':' + d.pages.length).sort();
  });
  await page.waitForTimeout(1500);
  const before = await docs();
  await page.reload();
  await s.home();
  const after = await docs();
  ok(before.every((d) => after.includes(d)), 'tải lại trang thì mất tài liệu: ' + JSON.stringify(before) + ' -> ' + JSON.stringify(after));
  await page.waitForTimeout(1500);
  for (const d of await audit(page)) {
    ok(!d.lost.length && !d.extra.length, 'tài liệu "' + d.title + '" ' + d.pages + ' trang: thiếu ' + d.lost.length + ', thừa ' + d.extra.length + ' file');
  }
  ok.done();
});
