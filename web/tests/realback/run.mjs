// Kiểm thử nút Quay lại THẬT của trình duyệt: mở trình duyệt CÓ GIAO DIỆN (màn hình ảo Xvfb), điều khiển ứng dụng bằng
// Playwright nhưng bấm nút Quay lại trên THANH CÔNG CỤ bằng xdotool — như người dùng bấm.
//
// Vì sao phải có: page.goBack() của Playwright (bộ kiểm thử e2e) lùi đúng một mục lịch sử, còn nút Quay lại của trình
// duyệt thì BỎ QUA các mục mà trang tạo ra khi người dùng không thao tác (xem ghi chú ở mục chồng "Quay lại" của
// web/app/js/ui.js). Lỗi kiểu "bấm Quay lại ở màn hình chỉnh sửa rồi bấm lần nữa là văng khỏi ứng dụng" chỉ lộ ra ở đây.
//
// QUAN TRỌNG khi viết kịch bản: mọi lệnh Playwright chạy mã trong trang (evaluate, waitForFunction, locator.*, các hàm
// của Session) đều kèm "thao tác người dùng giả" (Chromium: userGesture, WebKit: emulateUserGesture) — trình duyệt gỡ
// dấu "bỏ qua" khỏi các mục lịch sử y như khi người dùng vừa chạm vào trang, lỗi biến mất. Vì vậy TỪ LÚC BẤM QUAY LẠI
// TỚI THAO TÁC THẬT KẾ TIẾP không gọi lệnh nào như thế: trang tự báo trạng thái qua console (reporter() dưới đây), kịch
// bản chỉ đọc bản tin đó (c.wait / c.expect) và địa chỉ trang (page.url()). Bấm nút của ứng dụng (s.tap) là thao tác
// thật nên dùng các hàm của Session được.
//
//   xvfb-run -a -s "-screen 0 1280x900x24" node web/tests/realback/run.mjs --browser chromium --out <thư-mục>
//       [--dist web/dist] [--only <biểu-thức>] [--button x,y] [--strict]
//
// Cần: DISPLAY (Xvfb), xdotool, Playwright + trình duyệt (như bộ e2e). Không tìm ra nút Quay lại trên thanh công cụ
// (giao diện trình duyệt khác đi) thì ghi "không chạy được" và thoát mã 0 — trừ khi có --strict; có kịch bản lỗi thì mã 1.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { playwright, Session, Fail, check, sleep } from '../e2e/lib.mjs';
import { startServer } from '../serve.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', '..');
const REPO = path.resolve(WEB, '..');

function args() {
  const a = { browser: 'chromium', dist: path.join(WEB, 'dist'), out: null, only: null, button: null, strict: false };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '--strict') a.strict = true;
    else if (v[i].startsWith('--') && i + 1 < v.length) a[v[i].slice(2)] = v[++i];
  }
  return a;
}

const A = args();
if (!A.out) {
  console.error('Dùng: node web/tests/realback/run.mjs --browser chromium|firefox|webkit --out <thư-mục> [--dist <thư-mục>] [--only <biểu-thức>] [--button x,y] [--strict]');
  process.exit(2);
}
if (!fs.existsSync(path.join(A.dist, 'index.html'))) {
  console.error('Chưa có bản dựng ở ' + A.dist + ' — chạy web/build.sh trước.');
  process.exit(2);
}
fs.rmSync(A.out, { recursive: true, force: true });
fs.mkdirSync(A.out, { recursive: true });

const lines = [];
const say = (s) => {
  console.log(s);
  lines.push(s);
};
const summary = (status, extra) => {
  fs.writeFileSync(path.join(A.out, 'summary.md'), ['# Nút Quay lại thật của trình duyệt — ' + A.browser, '', status, '', ...extra, ''].join('\n'));
};

function xdo(...a) {
  execFileSync('xdotool', a.map(String), { stdio: 'ignore' });
}

try {
  if (!process.env.DISPLAY) throw new Error('không có DISPLAY');
  xdo('getmouselocation');
} catch (e) {
  const msg = 'KHÔNG CHẠY ĐƯỢC: cần màn hình X (xvfb-run) và xdotool — ' + String(e.message).split('\n')[0];
  say(msg);
  summary(msg, []);
  process.exit(A.strict ? 1 : 0);
}

const pw = playwright();
const type = pw[A.browser];
if (!type) {
  console.error('Không có trình duyệt "' + A.browser + '"');
  process.exit(2);
}
const srv = await startServer(A.dist);
const env = { url: srv.url, origin: new URL(srv.url).origin, srv, dist: path.resolve(A.dist), browserName: A.browser, pw };
const PREV = env.url + 'licenses.txt'; // trang đứng trước ứng dụng trong lịch sử của thẻ: rời ứng dụng là về đây
const IMG = path.join(REPO, 'tests', 'images', 'doc_1_wood.jpg');
const browser = await type.launch({ headless: false, env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } }).catch((e) => {
  say('Lỗi khi mở trình duyệt: ' + String(e.message).split('\n')[0]);
  return null;
});
if (!browser) {
  const msg = 'KHÔNG CHẠY ĐƯỢC: không mở được ' + A.browser + ' có giao diện trên màn hình ' + process.env.DISPLAY;
  say(msg);
  summary(msg, []);
  await srv.close();
  process.exit(A.strict ? 1 : 0);
}
const version = browser.version();

async function open() {
  const ctx = await browser.newContext({ viewport: null, acceptDownloads: true, locale: 'vi-VN', serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  return { ctx, page };
}

const samePage = (a, b) => {
  try {
    const x = new URL(a), y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch (e) {
    return false;
  }
};

async function until(fn, ms) {
  const t0 = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - t0 > ms) return false;
    await sleep(60);
  }
}

// ---------------------------------------------------------------- tìm nút Quay lại trên thanh công cụ

/** Toạ độ nút Quay lại đo trên trình duyệt của Playwright chạy trong Xvfb không có trình quản lý cửa sổ (cửa sổ ở góc 0,0). */
const KNOWN = { chromium: [33, 73], firefox: [24, 64], webkit: [20, 18] };

async function findButton() {
  const cands = [];
  if (A.button) cands.push(A.button.split(',').map(Number));
  const [kx, ky] = KNOWN[A.browser];
  cands.push([kx, ky]);
  // giao diện lệch vài điểm ảnh (bộ giao diện GTK / phông khác): dò quanh vị trí đã biết, gần trước xa sau
  for (const dy of [0, -6, 6, -12, 12, -18, 18]) for (const dx of [0, -8, 8]) if (dx || dy) cands.push([kx + dx, ky + dy]);
  const { ctx, page } = await open();
  try {
    for (const [x, y] of cands) {
      if (x < 2 || y < 2) continue;
      await page.goto(PREV);
      await page.goto(env.url + 'icons/icon-192.png');
      await sleep(300);
      xdo('mousemove', x, y, 'click', 1);
      if (await until(() => samePage(page.url(), PREV), 1500)) return [x, y];
    }
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

const BTN = await findButton().catch((e) => {
  say('Lỗi khi dò nút Quay lại: ' + String(e.message).split('\n')[0]);
  return null;
});
if (!BTN) {
  const msg = 'KHÔNG CHẠY ĐƯỢC: không tìm thấy nút Quay lại trên thanh công cụ của ' + A.browser + ' ' + version + ' (đo lại toạ độ, truyền --button x,y)';
  say(msg);
  summary(msg, []);
  await browser.close().catch(() => {});
  await srv.close();
  process.exit(A.strict ? 1 : 0);
}

// ---------------------------------------------------------------- kịch bản

/**
 * Chạy TRONG TRANG (addInitScript): cứ 50 mili giây xem trạng thái ứng dụng, đổi thì in một dòng console "[rb]{...}" —
 * bộ kiểm thử theo dõi ứng dụng mà không phải chạy lệnh nào vào trang.
 */
function reporter() {
  let last = '';
  const snap = () => {
    const q = window.__qtl;
    if (!q || q.ready !== true) return null;
    const top = q.topScreen();
    const layers = document.querySelectorAll('.modal-layer');
    const dlg = layers.length ? layers[layers.length - 1].querySelector('.dialog') : null;
    const toast = document.querySelector('.toast');
    const st = history.state;
    return {
      top: top ? top.el.getAttribute('aria-label') : null,
      screens: q.screenCount(),
      modals: layers.length,
      dialog: dlg ? dlg.getAttribute('aria-label') : null,
      depth: (st && st.qtl) || 0,
      settled: q.backSettled(),
      back: q.backState ? q.backState() : null,
      filter: !!document.querySelector('.filter-panel:not([hidden])'),
      toast: toast ? toast.textContent : '',
    };
  };
  setInterval(() => {
    let s = null;
    try {
      s = snap();
    } catch (e) {
      s = { error: String(e) };
    }
    if (!s) return;
    const j = JSON.stringify(s);
    if (j === last) return;
    last = j;
    console.debug('[rb]' + j);
  }, 50);
}

function context(s) {
  const page = s.page;
  const c = {
    s, page, img: IMG, notes: [],
    /** Trạng thái ứng dụng theo bản tin gần nhất của trang (null: trang chưa báo / đã rời ứng dụng). */
    state: null,
    inApp: () => samePage(page.url(), env.url),
    /** Chờ trạng thái thoả điều kiện — KHÔNG chạy lệnh nào vào trang. */
    async wait(pred, what, timeout = 20000) {
      const ok = await until(() => !!c.state && !c.state.error && pred(c.state), timeout);
      if (!ok) {
        const where = c.inApp() ? JSON.stringify(c.state) : 'ngoài ứng dụng: ' + page.url();
        throw new Fail(what + ' — trạng thái: ' + where);
      }
      return c.state;
    },
    /** Lịch sử đã yên và khớp các lớp đang mở (ride = số lớp trên cùng được dùng chung mục lịch sử của lớp dưới). */
    async consistent(label, ride = 0) {
      const st = await c.wait((x) => x.settled, label + ': lịch sử trình duyệt không yên', 8000);
      const want = st.screens - 1 + st.modals;
      check(st.depth === want - ride, label + ': lịch sử ở mục ' + st.depth + ', đang mở ' + want + ' lớp' + (ride ? ' (cần thấp hơn ' + ride + ')' : '') + ' ' + JSON.stringify(st.back));
      return st;
    },
    /** Màn hình trên cùng + hộp thoại trên cùng (null = không có hộp thoại nào). */
    async expect(top, dialog, why, timeout = 20000) {
      return c.wait((x) => x.top === top && x.dialog === (dialog || null), why + ': cần màn hình "' + top + '"' + (dialog ? ' + hộp thoại "' + dialog + '"' : ', không hộp thoại'), timeout);
    },
    /**
     * Bấm nút Quay lại trên thanh công cụ (chờ ứng dụng chỉnh xong lịch sử trước: người dùng không bấm kịp trong ~0,1
     * giây sau khi một lớp đóng). Mặc định ứng dụng phải còn đó; leave = true: lần bấm này phải rời ứng dụng (đang ở
     * trang chủ).
     */
    async back(opts = {}) {
      await c.wait((x) => x.settled, 'Trước khi bấm Quay lại' + (opts.at ? ' (' + opts.at + ')' : '') + ': lịch sử trình duyệt không yên', 8000);
      xdo('mousemove', BTN[0], BTN[1], 'click', 1);
      await sleep(700);
      if (opts.leave) {
        if (!(await until(() => samePage(page.url(), PREV), 3000))) throw new Fail('Ở trang chủ bấm Quay lại mà không rời ứng dụng (còn mục lịch sử thừa?) — đang ở ' + page.url());
        return false;
      }
      if (!c.inApp()) throw new Fail('Bấm Quay lại' + (opts.at ? ' ở ' + opts.at : '') + ': VĂNG KHỎI ỨNG DỤNG, tới ' + page.url());
      return true;
    },
  };
  page.on('console', (m) => {
    const t = m.text();
    if (!t.startsWith('[rb]')) return;
    try {
      c.state = JSON.parse(t.slice(4));
    } catch (e) { /* dòng bị cắt */ }
  });
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame() && !samePage(f.url(), env.url)) c.state = null;
  });
  return c;
}

const scenarios = [];
/** opts: {only: [trình duyệt...], popup: mở ứng dụng trong cửa sổ mới — ứng dụng là trang ĐẦU TIÊN của lịch sử thẻ}. */
const scenario = (name, fn, opts = {}) => scenarios.push({ name, fn, opts });

scenario('Sửa rồi Quay lại hai lần: về màn hình tài liệu, rồi về trang chủ — không văng khỏi ứng dụng', async (c) => {
  const { s } = c;
  await s.makeDocument([c.img]);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await sleep(300);
  await c.consistent('Mở màn hình chỉnh sửa');
  // màn hình chỉnh sửa tự xử lý Quay lại (lưu rồi mới đóng): ứng dụng phải trở lại mục lịch sử cũ mà không tạo mục mới
  await c.back({ at: 'màn hình chỉnh sửa' });
  await c.expect('Tài liệu', null, 'Quay lại ở màn hình chỉnh sửa');
  await c.consistent('Về màn hình tài liệu');
  // KHÔNG chạm gì vào trang giữa hai lần bấm
  await c.back({ at: 'màn hình tài liệu, ngay sau lần Quay lại trước' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  const st = await c.consistent('Về trang chủ');
  check(st.screens === 1 && st.modals === 0, 'Về trang chủ mà còn ' + st.screens + ' màn hình, ' + st.modals + ' hộp thoại');
  await c.back({ leave: true });
});

scenario('Bản quét mới: Quay lại hỏi "Bỏ tài liệu này?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ" về trang chủ', async (c) => {
  const { s } = c;
  const ask = 'Bỏ tài liệu này?';
  await s.importToEditor([c.img]);
  await sleep(300);
  await c.back({ at: 'màn hình chỉnh sửa của bản quét mới' });
  await c.expect('Chỉnh sửa', ask, 'Quay lại ở bản quét mới');
  // hộp thoại mở ra khi chưa có thao tác nào sau lần Quay lại: nó dùng chung mục lịch sử của màn hình chỉnh sửa
  await c.back({ at: 'hộp thoại hỏi bỏ tài liệu' });
  await c.expect('Chỉnh sửa', null, 'Quay lại ở hộp thoại hỏi (chỉ được đóng hộp thoại)');
  await c.consistent('Đóng hộp thoại hỏi bằng Quay lại');
  await c.back({ at: 'màn hình chỉnh sửa, lần hai' });
  await c.expect('Chỉnh sửa', ask, 'Quay lại lần hai ở bản quét mới');
  await s.tap('Hủy', { scope: s.dialog() });
  await c.expect('Chỉnh sửa', null, 'Bấm Hủy');
  await c.consistent('Bấm Hủy');
  await c.back({ at: 'màn hình chỉnh sửa, lần ba' });
  await c.expect('Chỉnh sửa', ask, 'Quay lại lần ba ở bản quét mới');
  await s.tap('Bỏ', { scope: s.dialog() });
  await c.expect('Quét tài liệu', null, 'Bấm Bỏ');
  const st = await c.consistent('Bỏ bản quét');
  check(st.screens === 1 && st.modals === 0, 'Về trang chủ mà còn ' + st.screens + ' màn hình, ' + st.modals + ' hộp thoại');
  await c.back({ leave: true });
});

scenario('Xóa thông minh đã sửa: Quay lại hỏi "Bỏ các thay đổi?", Quay lại lần nữa đóng câu hỏi, bấm "Bỏ thay đổi" về màn hình chỉnh sửa', async (c) => {
  const { s } = c;
  const ask = 'Bỏ các thay đổi?';
  await s.makeDocument([c.img]);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await s.tap('Xóa thông minh');
  await s.screen('Xóa thông minh');
  await s.editReady();
  const P = await s.mapper();
  await s.drag([P(0.3, 0.4), P(0.6, 0.42)]);
  await s.editReady();
  await c.back({ at: 'Xóa thông minh đã sửa' });
  await c.expect('Xóa thông minh', ask, 'Quay lại ở Xóa thông minh đã sửa');
  await c.back({ at: 'câu hỏi bỏ thay đổi' });
  await c.expect('Xóa thông minh', null, 'Quay lại ở câu hỏi (chỉ được đóng câu hỏi)');
  await c.consistent('Đóng câu hỏi bằng Quay lại');
  await c.back({ at: 'Xóa thông minh đã sửa, lần hai' });
  await c.expect('Xóa thông minh', ask, 'Quay lại lần hai');
  await s.tap('Bỏ thay đổi', { scope: s.dialog() });
  await c.expect('Chỉnh sửa', null, 'Bấm Bỏ thay đổi');
  await c.consistent('Bỏ thay đổi');
  await c.back({ at: 'màn hình chỉnh sửa' });
  await c.expect('Tài liệu', null, 'Quay lại ở màn hình chỉnh sửa');
  await c.back({ at: 'màn hình tài liệu' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

scenario('Hộp thoại "Thêm trang": Quay lại đóng hộp thoại, Quay lại lần nữa về trang chủ', async (c) => {
  const { s } = c;
  await s.makeDocument([c.img]);
  await s.tap('Thêm');
  await c.expect('Tài liệu', 'Thêm trang', 'Bấm Thêm');
  await c.back({ at: 'hộp thoại Thêm trang' });
  await c.expect('Tài liệu', null, 'Quay lại ở hộp thoại Thêm trang (chỉ được đóng hộp thoại)');
  await c.consistent('Đóng hộp thoại');
  await c.back({ at: 'màn hình tài liệu' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

scenario('Bảng bộ lọc: Quay lại đóng bảng, lần hai về tài liệu, lần ba về trang chủ', async (c) => {
  const { s } = c;
  await s.makeDocument([c.img]);
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await s.tap('Bộ lọc');
  await c.wait((x) => x.filter, 'Bảng bộ lọc không mở', 10000);
  await c.back({ at: 'bảng bộ lọc' });
  await c.wait((x) => !x.filter && x.top === 'Chỉnh sửa', 'Quay lại ở bảng bộ lọc: bảng phải đóng, màn hình chỉnh sửa còn nguyên', 10000);
  await c.consistent('Đóng bảng bộ lọc');
  await c.back({ at: 'màn hình chỉnh sửa' });
  await c.expect('Tài liệu', null, 'Quay lại ở màn hình chỉnh sửa');
  await c.back({ at: 'màn hình tài liệu' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

scenario('Đang chuyển sang Word: Quay lại = Huỷ, vẫn ở màn hình tài liệu; lần nữa về trang chủ', async (c) => {
  const { s } = c;
  await s.makeDocument([c.img]);
  await s.tap('Word');
  await s.waitDialog('Chuyển sang Word (.docx)');
  await s.menuItem('Lưu file Word vào máy');
  await c.expect('Tài liệu', 'Đang xử lý', 'Chọn "Lưu file Word vào máy"');
  await c.back({ at: 'hộp thoại chờ chuyển sang Word' });
  await c.wait((x) => x.toast.includes('Đã huỷ chuyển sang Word'), 'Quay lại ở hộp thoại chờ không huỷ việc chuyển sang Word', 15000);
  await c.expect('Tài liệu', null, 'Huỷ chuyển sang Word bằng Quay lại');
  await c.consistent('Huỷ chuyển sang Word');
  await c.back({ at: 'màn hình tài liệu' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

/**
 * Chọn ảnh sau khi để bộ chọn ảnh mở 11,5 giây: màn hình cắt trang mở ra khi người dùng đã lâu không chạm vào trang.
 * Với WebKit phép thử này NHẸ HƠN thực tế: lệnh trao file của Playwright kèm một "thao tác giả" ngay lúc trao nên WebKit
 * coi mục lịch sử tạo sau đó là có thao tác, còn ngoài đời chọn file không tính là thao tác (mục bị đánh dấu). Hộp thoại
 * chọn file thật không mở được dưới Playwright; trường hợp thật đã thử tay: chạy thẳng `minibrowser-gtk/MiniBrowser
 * <địa-chỉ>/licenses.txt` của Playwright trong Xvfb, gõ địa chỉ ứng dụng vào thanh địa chỉ (để trước ứng dụng còn một
 * trang), bấm "Nhập ảnh" bằng xdotool, để hộp thoại GTK "Select File" mở hơn 10 giây, gõ đường dẫn ảnh (Ctrl+L, Enter),
 * rồi bấm nút Quay lại trên thanh công cụ: bản không giữ sẵn mục lịch sử văng về licenses.txt, bản này về trang chủ.
 * Ứng dụng tự theo dõi thao tác thật (ui.js: lastGesture) nên ở đây nó vẫn đi đúng nhánh "chưa có thao tác" như ngoài đời.
 */
async function slowImport(c) {
  const { s, page } = c;
  await s.screen('Quét tài liệu');
  const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), s.tap('Nhập ảnh')]);
  await sleep(11500);
  await fc.setFiles([c.img]);
  await c.expect('Cắt trang', null, 'Chọn ảnh xong', 60000);
}

scenario('Chọn ảnh chậm (bộ chọn ảnh mở hơn 10 giây) rồi làm tiếp tới màn hình tài liệu: Quay lại về trang chủ', async (c) => {
  const { s } = c;
  await slowImport(c);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa', 90000);
  await s.idle();
  await s.tap('Xong');
  await s.screen('Tài liệu', 120000);
  await s.idle();
  await sleep(300);
  await c.consistent('Tới màn hình tài liệu');
  // WebKit: mục lịch sử tạo quá 10 giây sau thao tác cuối bị đánh dấu vĩnh viễn — bấm Quay lại ở mục đó là lùi qua cả
  // trang chủ. Màn hình cắt trang dùng mục giữ sẵn từ lúc chạm "Nhập ảnh", các màn hình sau có thao tác riêng của chúng.
  await c.back({ at: 'màn hình tài liệu sau khi chọn ảnh chậm' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

scenario('Chọn ảnh chậm rồi bấm Quay lại ngay ở màn hình cắt trang, chưa chạm gì: đóng màn hình cắt, không rời ứng dụng', async (c) => {
  await slowImport(c);
  const st = await c.wait((x) => x.settled, 'Lịch sử không yên ở màn hình cắt trang', 8000);
  // WebKit: màn hình này mở ra khi đã lâu không có thao tác nên không được đẩy mục lịch sử mới — nó phải dùng mục đã giữ
  // sẵn từ lúc người dùng chạm "Nhập ảnh" (ui.js: reserveBack). Thiếu mục đó thì nó đi nhờ mục gốc: Quay lại rời ứng dụng.
  check(st.depth === 1, 'Màn hình cắt trang phải có mục lịch sử riêng (đang ở mục ' + st.depth + ')');
  await c.back({ at: 'màn hình cắt trang, chưa chạm gì sau khi chọn ảnh' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình cắt trang');
  await c.consistent('Về trang chủ');
  await c.back({ leave: true });
});

scenario('WebKit, ứng dụng là trang đầu tiên của thẻ (như mở từ màn hình chính): chọn ảnh chậm, Quay lại ngay ở màn hình cắt trang — đóng màn hình cắt, không rời ứng dụng', async (c) => {
  await c.wait((x) => !!x.back, 'Trang không báo trạng thái lịch sử', 8000);
  check(c.state.back.rootFirst === true, 'Cửa sổ mới mà ứng dụng không phải trang đầu tiên của lịch sử (rootFirst = ' + c.state.back.rootFirst + ')');
  await slowImport(c);
  const st = await c.wait((x) => x.settled, 'Lịch sử không yên ở màn hình cắt trang', 8000);
  check(st.depth === 1, 'Ứng dụng là trang đầu tiên: màn hình cắt trang phải có mục lịch sử riêng (đang ở mục ' + st.depth + ')');
  await c.back({ at: 'màn hình cắt trang' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình cắt trang');
  await c.consistent('Về trang chủ');
  // ở trang chủ, trước ứng dụng không có trang nào: bấm Quay lại không đi đâu, ứng dụng vẫn nguyên
  await c.back({ at: 'trang chủ (không có trang nào trước ứng dụng)' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở trang chủ');
}, { only: ['webkit'], popup: true });

scenario('WebKit, ứng dụng là trang đầu tiên của thẻ: chọn ảnh chậm rồi làm tiếp tới màn hình tài liệu, Sửa, Quay lại ba lần về trang chủ', async (c) => {
  const { s } = c;
  await slowImport(c);
  await s.tap('Tiếp tục');
  await s.screen('Chỉnh sửa', 90000);
  await s.idle();
  // màn hình chỉnh sửa của bản quét mới nằm ở mục lịch sử tạo ra lúc chưa có thao tác (bị WebKit đánh dấu)
  await sleep(300);
  await c.back({ at: 'màn hình chỉnh sửa của bản quét mới' });
  await c.expect('Chỉnh sửa', 'Bỏ tài liệu này?', 'Quay lại ở bản quét mới');
  await c.back({ at: 'hộp thoại hỏi bỏ tài liệu' });
  await c.expect('Chỉnh sửa', null, 'Quay lại ở hộp thoại hỏi (chỉ được đóng hộp thoại)');
  await s.tap('Xong');
  await s.screen('Tài liệu', 120000);
  await s.idle();
  await s.tap('Sửa');
  await s.screen('Chỉnh sửa');
  await s.idle();
  await sleep(300);
  await c.consistent('Mở màn hình chỉnh sửa');
  await c.back({ at: 'màn hình chỉnh sửa' });
  await c.expect('Tài liệu', null, 'Quay lại ở màn hình chỉnh sửa');
  await c.back({ at: 'màn hình tài liệu' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở màn hình tài liệu');
  await c.consistent('Về trang chủ');
  await c.back({ at: 'trang chủ (không có trang nào trước ứng dụng)' });
  await c.expect('Quét tài liệu', null, 'Quay lại ở trang chủ');
}, { only: ['webkit'], popup: true });

// ---------------------------------------------------------------- chạy

const only = A.only ? new RegExp(A.only, 'i') : null;
const results = [];
say('Trình duyệt: ' + A.browser + ' ' + version + ', nút Quay lại ở (' + BTN.join(', ') + '), bản dựng ' + path.resolve(A.dist));
for (const sc of scenarios) {
  if (only && !only.test(sc.name)) continue;
  if (sc.opts.only && !sc.opts.only.includes(A.browser)) continue;
  const first = await open();
  const ctx = first.ctx;
  let page = first.page;
  await ctx.addInitScript(reporter);
  let s = null, c = { notes: [] };
  const t0 = Date.now();
  let error = null;
  try {
    await page.goto(PREV);
    if (sc.opts.popup) {
      // cửa sổ mới mở thẳng vào ứng dụng: lịch sử của nó chỉ có ứng dụng (history.length = 1)
      const [popup] = await Promise.all([
        ctx.waitForEvent('page', { timeout: 15000 }),
        page.evaluate((u) => {
          window.open(u, '_blank', 'noopener');
        }, env.url),
      ]);
      page = popup;
      s = new Session(env, ctx, page);
      c = context(s);
      await s.ready();
    } else {
      s = new Session(env, ctx, page);
      c = context(s);
      await s.start(env.url);
    }
    await Promise.race([
      sc.fn(c),
      new Promise((_, rej) => setTimeout(() => rej(new Fail('Quá 240 giây')), 240000)),
    ]);
    if (s.errors.length) throw new Fail('Lỗi của ứng dụng: ' + s.errors.slice(0, 3).join(' | '));
    if (sc.opts.popup) c.notes.push('lịch sử của thẻ: ' + JSON.stringify(c.state && c.state.back));
  } catch (e) {
    error = e instanceof Fail ? e.message : String((e && e.message) || e).split('\n')[0];
    await page.screenshot({ path: path.join(A.out, 'fail_' + (results.length + 1) + '.png') }).catch(() => {});
    try {
      execFileSync('import', ['-window', 'root', path.join(A.out, 'fail_' + (results.length + 1) + '_screen.png')], { stdio: 'ignore' });
    } catch (e2) { /* không có ImageMagick */ }
  }
  await ctx.close().catch(() => {});
  results.push({ name: sc.name, error, notes: c.notes, ms: Date.now() - t0 });
  say((error ? 'LỖI  ' : 'đạt  ') + sc.name + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + ' giây)' + (error ? '\n      ' + error : '') + c.notes.map((n) => '\n      ghi nhận: ' + n).join(''));
}
await browser.close().catch(() => {});
await srv.close();

const failed = results.filter((r) => r.error);
const status = '**' + (results.length - failed.length) + '/' + results.length + ' kịch bản đạt** — ' + A.browser + ' ' + version + ', nút Quay lại trên thanh công cụ ở (' + BTN.join(', ') + ')';
summary(status, results.map((r) => '- ' + (r.error ? '❌' : '✅') + ' ' + r.name + ' (' + (r.ms / 1000).toFixed(1) + ' giây)' + (r.error ? '\n  - ' + r.error : '') + r.notes.map((n) => '\n  - ghi nhận: ' + n).join('')));
say(status);
process.exit(failed.length ? 1 : 0);
