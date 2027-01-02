// Thành phần giao diện dùng chung: dựng phần tử, biểu tượng, hộp thoại, thông báo, chồng màn hình + nút Quay lại.
// Giao diện dựng hoàn toàn bằng mã (như bản Android), chuỗi tiếng Việt đặt trực tiếp trong mã.
import { ICONS } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Dựng phần tử: h('div.cls1.cls2', {thuộc tính / on<sự kiện>}, ...con). Con là phần tử, chuỗi, mảng hoặc null. */
export function h(spec, attrs, ...kids) {
  const parts = spec.split('.');
  const el = document.createElement(parts[0] || 'div');
  if (parts.length > 1) el.className = parts.slice(1).join(' ');
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) {
    kids.unshift(attrs);
    attrs = null;
  }
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'hidden' || k === 'disabled' || k === 'checked' || k === 'multiple') el[k] = !!v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}

export function append(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** Biểu tượng (cùng hình với bản Android — js/icons.js sinh từ các vector drawable). */
export function icon(name, size) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  if (size) {
    svg.style.width = size + 'px';
    svg.style.height = size + 'px';
  }
  // ICONS là dữ liệu sinh sẵn của ứng dụng (không phải dữ liệu người dùng)
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

export function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const k of Object.keys(attrs)) el.setAttribute(k, String(attrs[k]));
  return el;
}

/** Nút chỉ có biểu tượng; label là mô tả cho trình đọc màn hình (và cho kiểm thử). */
export function iconButton(name, label, onClick, cls) {
  return h('button.icon-btn' + (cls ? '.' + cls : ''), { type: 'button', 'aria-label': label, title: label, onclick: guard(onClick) }, icon(name));
}

/** Nút công cụ: biểu tượng trên, nhãn dưới. */
export function toolButton(name, label, onClick, cls) {
  return h('button.' + (cls || 'tool'), { type: 'button', onclick: guard(onClick) }, icon(name), h('span', { text: label }));
}

export function button(label, cls, onClick) {
  return h('button.btn.' + cls, { type: 'button', onclick: guard(onClick) }, label);
}

export function checkbox(label, checked, onChange) {
  const el = h('button.check', { type: 'button', role: 'checkbox', 'aria-checked': checked ? 'true' : 'false' }, h('span.box', icon('check')), h('span', { text: label }));
  el.addEventListener('click', () => {
    const v = el.getAttribute('aria-checked') !== 'true';
    el.setAttribute('aria-checked', v ? 'true' : 'false');
    if (onChange) onChange(v);
  });
  el.setChecked = (v) => el.setAttribute('aria-checked', v ? 'true' : 'false');
  el.isChecked = () => el.getAttribute('aria-checked') === 'true';
  el.setLabel = (t) => {
    el.lastChild.textContent = t;
  };
  return el;
}

// ---------------------------------------------------------------- chặn chạm đúp

let lastAction = 0;
/** Khoảng tối thiểu giữa hai lần bấm nút (chạm đúp không được mở hai hộp thoại / chạy hai lần một việc). */
const TAP_GUARD_MS = 350;
let blockUntil = 0;
/** Số lớp vừa đổi (hộp thoại / màn hình mở, đóng) mà trình duyệt chưa vẽ xong: người dùng còn nhìn thấy lớp cũ. */
let unseen = 0;

/**
 * LÚC người dùng chạm theo đồng hồ của sự kiện, không phải lúc trang xử lý tới nó: máy đang bận thì cú chạm nằm chờ cả nửa
 * giây, tính theo giờ xử lý thì bộ chặn đã hết hạn.
 */
function tapTime(ev) {
  const now = performance.now();
  const at = ev ? ev.timeStamp : now;
  return at > now - 10000 && at < now ? at : now;
}

/** Cú chạm bắt đầu trước khi lớp hiện giờ hiện xong (+ khoảng chặn): thật ra thuộc về lớp vừa đóng / lớp bên dưới. */
function strayTap(ev) {
  return unseen > 0 || tapTime(ev) < blockUntil;
}

/** Bọc hàm xử lý bấm nút: bỏ lần bấm thứ hai tới quá sát lần trước, và mọi lần bấm khi giao diện đang bị khoá. */
export function guard(fn) {
  if (!fn) return null;
  return function guarded(ev) {
    if (strayTap(ev) || tapTime(ev) - lastAction < TAP_GUARD_MS) return;
    lastAction = performance.now();
    fn.call(this, ev);
  };
}

/** Nút bấm lúc này có được nhận không (kiểm thử tự động chờ điều này thay vì ngủ một khoảng cố định). */
export function tapReady() {
  return !strayTap(null) && performance.now() - lastAction >= TAP_GUARD_MS;
}

/**
 * Lớp trên cùng vừa đổi (hộp thoại / màn hình mở hoặc đóng): bỏ mọi cú chạm cho tới TAP_GUARD_MS sau khi lớp mới được VẼ
 * xong — lần thứ hai của một lần chạm đúp không được rơi vào thứ vừa hiện ra đúng chỗ đó.
 */
export function blockTaps() {
  const block = () => {
    blockUntil = performance.now() + TAP_GUARD_MS;
  };
  block();
  unseen++;
  nextFrame().then(() => {
    unseen--;
    block();
  });
}

// ---------------------------------------------------------------- thiết bị

/** iPhone / iPad (iPad đời mới tự xưng là máy Mac nhưng có màn hình chạm). */
export function isIos() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

// ---------------------------------------------------------------- thông báo ngắn

let toastEl = null;
let toastTimer = 0;

export function toast(msg, ms = 2600) {
  if (toastEl) toastEl.remove();
  clearTimeout(toastTimer);
  toastEl = h('div.toast', { role: 'status', text: msg });
  document.body.appendChild(toastEl);
  toastTimer = setTimeout(() => {
    if (toastEl) toastEl.remove();
    toastEl = null;
  }, ms);
}

/** Lỗi do trình duyệt hết chỗ lưu dành cho trang (IndexedDB / Cache). */
export function isQuota(e) {
  return !!e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e.message)));
}

let fullAt = 0;

/** Báo (không dồn dập) rằng thay đổi vừa rồi chưa lưu được vì trình duyệt hết chỗ — cho các lần ghi không ai chờ kết quả. */
export function storageFull() {
  const now = performance.now();
  if (fullAt && now - fullAt < 4000) return;
  fullAt = now;
  toast('Chưa lưu được thay đổi: hết dung lượng lưu trữ — hãy xoá bớt tài liệu cũ rồi thử lại', 4000);
}

/** Lời nhắn lỗi gọn cho người dùng. */
export function msg(e) {
  if (!e) return 'không rõ nguyên nhân';
  if (isQuota(e)) return 'hết dung lượng lưu trữ — hãy xoá bớt tài liệu cũ rồi thử lại';
  if (e instanceof RangeError || /out of memory|allocation/i.test(String(e.message))) return 'thiếu bộ nhớ';
  return String(e.message || e) || 'không rõ nguyên nhân';
}

// ---------------------------------------------------------------- chồng "Quay lại"

// Mỗi màn hình / hộp thoại đang mở là một mục trong chồng; nút Quay lại của trình duyệt / cử chỉ vuốt của hệ điều hành
// đóng mục trên cùng. Mỗi mục ứng với một mục lịch sử (history.pushState) để nút Quay lại không thoát khỏi ứng dụng.
//
// Lịch sử được ĐỒNG BỘ theo vị trí chứ không đếm từng lệnh: mỗi mục lịch sử của ứng dụng mang số thứ tự (history.state
// = {qtl: k}); sync() so vị trí hiện tại với số mục đang mở rồi đẩy thêm cho đủ, hoặc lùi MỘT lần history.go(-n). Các
// trình duyệt xử lý lệnh lùi khác nhau, đếm từng lệnh thì lệch:
//  - WebKit (Safari) gộp hai lệnh history.back() gọi liền nhau thành một, và bỏ luôn lệnh lùi đang chờ khi một lượt tải
//    file về bắt đầu ngay sau đó — sự kiện popstate không bao giờ tới;
//  - lệnh lùi chạy không đồng bộ: pushState gọi trước khi nó xong thì mục mới bị lùi mất (Chromium, WebKit) hoặc lệnh
//    lùi bị huỷ (Firefox).
// Nút "Quay lại" trong giao diện đóng thẳng mục trên cùng rồi mới chỉnh lịch sử, không đi vòng qua history.back().
// Lệnh lùi chờ POP_DELAY_MS sau khi đóng: đóng một mục rồi mở ngay mục khác (hộp thoại chờ -> màn hình kết quả) thì số
// mục không đổi, mục lịch sử được dùng lại — không có quãng nào màn hình mới đã hiện mà chưa có mục lịch sử (bấm Quay
// lại đúng lúc đó là rời khỏi ứng dụng). Trong lúc chờ, lịch sử chỉ THỪA mục: bấm Quay lại vẫn đóng đúng mục trên cùng.
// Trang được tải lại khi đang ở sâu trong ứng dụng (nút "Tải lại" của bản cập nhật): các mục lịch sử của lần nạp trước
// còn nằm dưới mục hiện tại — về tới trang chủ thì lùi qua chúng về mục gốc (staleDepth), để nút Quay lại ở trang chủ
// rời ứng dụng ngay chứ không phải bấm thêm mấy lần mà không thấy gì xảy ra.
//
// NÚT QUAY LẠI CỦA TRÌNH DUYỆT không lùi đúng một mục: cả ba hãng đều cho nút đó BỎ QUA các mục lịch sử mà trang tự tạo
// khi người dùng không thao tác (chống trang web giữ chân người dùng) — mỗi hãng một kiểu, đo bằng trình duyệt có giao
// diện, bấm nút trên thanh công cụ (web/tests/realback/):
//  - Chromium: sau một lần người dùng bấm Quay lại / Tiến, pushState đầu tiên gọi khi chưa có thao tác mới làm MỌI mục
//    lịch sử của trang thành "bỏ qua" — lần bấm Quay lại kế tiếp rời hẳn ứng dụng. Một thao tác mới gỡ dấu đó. Lệnh
//    history.go() của trang không bị ảnh hưởng và không gây ra chuyện này.
//  - Firefox: mục lịch sử mà người dùng chưa thao tác lúc nó đang hiện bị bỏ qua (mở hai lớp trong một lần chạm: mục của
//    lớp dưới bị bỏ qua).
//  - WebKit (Safari): mục tạo bằng pushState quá ~10 giây sau thao tác cuối bị đánh dấu VĨNH VIỄN (chọn ảnh trong bộ
//    chọn file của hệ điều hành KHÔNG tính là thao tác: màn hình cắt trang mở ra sau khi chọn ảnh là rơi vào đây); bấm
//    Quay lại khi đang đứng ở mục như thế thì lùi qua cả mục đã tạo ra nó — mục gốc của ứng dụng — tức là rời ứng dụng,
//    trừ khi trước ứng dụng không còn trang nào (khi đó dừng ở mục gốc).
// Vì vậy:
//  1. một lần người dùng bấm Quay lại = đóng đúng MỘT lớp, dù trình duyệt đã lùi qua mấy mục;
//  2. cần trở lại mục phía trước (lớp từ chối đóng, trình duyệt lùi quá) thì TIẾN lại bằng history.go(+n) tới mục còn
//     đó (fwdMax) chứ không đẩy mục mới;
//  3. chỉ pushState khi được phép (pushAllowed): sau lần bấm Quay lại của người dùng phải có thao tác mới; riêng WebKit
//     còn phải vừa có thao tác (GESTURE_FRESH_MS) — trừ khi ứng dụng là trang đầu tiên của thẻ (ROOT_FIRST: mở từ biểu
//     tượng trên màn hình chính, thẻ mới), lúc đó mục bị đánh dấu không gây hại. Chưa được phép thì lớp mới mở "đi nhờ"
//     mục lịch sử của lớp dưới (vị trí thấp hơn số lớp): bấm Quay lại vẫn đóng đúng lớp trên cùng rồi tiến lại; có thao
//     tác thì đẩy bù. Lớp đi nhờ mục GỐC thì nút Quay lại rời ứng dụng — như mọi trang web khi người dùng chưa chạm gì;
//  4. việc biết trước là lâu và không được tính là thao tác — chọn ảnh / chụp ảnh bằng bộ chọn của hệ thống — thì giữ sẵn
//     một mục lịch sử ngay lúc người dùng chạm nút (reserveBack), để màn hình mở ra sau đó có mục "sạch" mà tiến tới.
const backStack = [];
/** Mã của lần nạp trang này: mục lịch sử còn lại từ lần nạp trước (trang bị tải lại) không thuộc chồng hiện tại. */
const SESSION = Math.random().toString(36).slice(2, 10);
const POP_DELAY_MS = 120;
/** Chờ popstate của một lệnh lùi tối đa ngần này rồi coi là lệnh đã bị trình duyệt bỏ. */
const TRAVERSAL_MS = 700;
/** Lệnh lùi lịch sử do ứng dụng gọi, đang chờ popstate: {target: vị trí sẽ tới, grace} — hoặc null. */
let traversal = null;
let travTimer = 0;
let popTimer = 0;
/** Số lần liên tiếp lệnh lùi không có kết quả (để không gọi lại mãi). */
let lostCount = 0;
/** Vị trí lịch sử lần cuối ứng dụng biết (để biết người dùng vừa lùi qua mấy mục). */
let lastDepth = 0;
let syncQueued = false;
let pushTimer = 0;
/** Tới thời điểm này, popstate đưa vị trí xuống thấp hơn mong đợi là của lệnh lùi tưởng đã mất, không phải người dùng bấm. */
let lateUntil = 0;
/** Số liệu chẩn đoán (bộ kiểm thử ghi lại): lệnh lùi không có kết quả, popstate tới muộn, pushState bị trình duyệt từ chối. */
export const backStats = { lost: 0, late: 0, pushFail: 0 };
/** Mục lịch sử xa nhất phía trước còn đó của lần nạp trang này (tiến lại được tới đó mà không phải đẩy mục mới). */
let fwdMax = 0;
/** Người dùng vừa lùi / tiến bằng nút của trình duyệt và chưa thao tác lại vào trang: chưa được pushState. */
let userNav = false;
/** Thời điểm thao tác gần nhất của người dùng (chạm / bấm / gõ phím). */
let lastGesture = -Infinity;
/** WebKit: pushState chỉ "sạch" trong ~10 giây sau thao tác cuối — lấy 5 giây cho chắc. */
const FRESH_GESTURE_ONLY = /Apple/.test(navigator.vendor || '');
const GESTURE_FRESH_MS = 5000;
/**
 * Trước ứng dụng không có trang nào trong lịch sử của thẻ. Chỉ biết chắc ở lần mở bằng điều hướng mới (history.length
 * = 1); tải lại / lùi về thì dùng lại điều đã ghi cho thẻ này (sessionStorage), không biết thì coi như có trang trước.
 */
const ROOT_FIRST = (() => {
  const KEY = 'qtl-root-first';
  try {
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav && nav.type === 'navigate') {
      const first = history.length === 1;
      window.sessionStorage.setItem(KEY, first ? '1' : '0');
      return first;
    }
    return window.sessionStorage.getItem(KEY) === '1';
  } catch (e) {
    return false;
  }
})();
/** Chờ ngần này sau một thao tác rồi mới đẩy bù mục lịch sử (sự kiện click của cú chạm tới sau pointerup một nhịp). */
const GESTURE_SYNC_MS = 80;
let gestureTimer = 0;

/** Lúc này pushState có tạo ra mục lịch sử mà nút Quay lại của trình duyệt dùng được không. */
function pushAllowed() {
  if (userNav) return false;
  return !FRESH_GESTURE_ONLY || ROOT_FIRST || performance.now() - lastGesture < GESTURE_FRESH_MS;
}

/** Người dùng vừa thao tác vào trang (bộ kiểm thử gọi trực tiếp khi tự điều khiển chồng "Quay lại"). */
export function gesture() {
  userNav = false;
  lastGesture = performance.now();
  // người dùng chạm được vào trang thì bộ chọn ảnh đã đóng: mục giữ sẵn còn sót (trình duyệt không báo huỷ) hết việc
  dropReserved();
  // lớp đang đi nhờ mục lịch sử của lớp dưới: đẩy bù — sau khi thao tác này được xử lý xong (nó có thể đóng chính lớp đó)
  if (histDepth() < backStack.length && !gestureTimer) {
    gestureTimer = setTimeout(() => {
      gestureTimer = 0;
      changed(true);
    }, GESTURE_SYNC_MS);
  }
}

for (const type of ['click', 'pointerup', 'keydown']) {
  window.addEventListener(type, (ev) => {
    if (!ev.isTrusted) return;
    if (type === 'keydown') {
      // Esc và phím bổ trợ không được trình duyệt tính là thao tác; phím tắt của trình duyệt (Alt+←) cũng vậy
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (['Escape', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'OS'].includes(ev.key)) return;
    }
    gesture();
  }, true);
}

/**
 * Bỏ cả cử chỉ (bấm, kéo, nhả, click) của cú chạm đi lạc — xem strayTap. Chặn ở đây, trước mọi phần tử, vì không chỉ nút
 * bấm: chạm đúp "Ở lại" trong Xóa thông minh thì lần sau rơi đúng vào trang và xoá thêm một chấm.
 */
const strays = new Set();
let strayClick = false;
const swallow = (ev) => {
  ev.stopImmediatePropagation();
  ev.preventDefault();
};
window.addEventListener('pointerdown', (ev) => {
  strayClick = false;
  if (!strayTap(ev)) {
    strays.delete(ev.pointerId);
    return;
  }
  strays.add(ev.pointerId);
  swallow(ev);
}, true);
for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
  window.addEventListener(type, (ev) => {
    if (!strays.has(ev.pointerId)) return;
    if (type !== 'pointermove') {
      strays.delete(ev.pointerId);
      strayClick = type === 'pointerup';
    }
    swallow(ev);
  }, true);
}
window.addEventListener('click', (ev) => {
  // detail = 0: bấm bằng bàn phím hoặc lệnh click() của mã, không phải cú chạm
  if (!strayClick || !ev.detail) return;
  strayClick = false;
  swallow(ev);
}, true);

/** Vị trí hiện tại trong các mục lịch sử của ứng dụng: 0 = mục gốc (trang chủ), k = mục thứ k đã đẩy vào. */
function histDepth() {
  let st = null;
  try {
    st = history.state;
  } catch (e) { /* trang đang bị gỡ */ }
  return st && st.s === SESSION && st.qtl > 0 ? st.qtl : 0;
}

/** Đang đứng ở mục lịch sử của lần nạp trang TRƯỚC: số mục cũ từ đây về mục gốc (0 = không phải). */
function staleDepth() {
  let st = null;
  try {
    st = history.state;
  } catch (e) { /* trang đang bị gỡ */ }
  return st && st.s && st.s !== SESSION && Number.isInteger(st.qtl) && st.qtl > 0 && st.qtl < 100 ? st.qtl : 0;
}

/** Lùi (delta < 0) hoặc tiến (delta > 0) lịch sử delta mục tới vị trí target, chờ popstate. */
function traverse(delta, target) {
  traversal = { target, grace: false, forward: delta > 0 };
  clearTimeout(travTimer);
  travTimer = setTimeout(traversalLost, TRAVERSAL_MS);
  try {
    history.go(delta);
  } catch (e) {
    traversal = null;
    clearTimeout(travTimer);
  }
}

/** Đưa lịch sử trình duyệt về đúng số mục đang mở. */
function sync() {
  syncQueued = false;
  if (traversal) return; // chờ lệnh lùi đang chạy xong (popstate hoặc hết giờ) rồi mới làm tiếp
  const want = backStack.length;
  let have = histDepth();
  if (have > want) {
    // thừa mục lịch sử: lùi sau một nhịp (lostCount: trình duyệt không chịu lùi thì thôi, lần thay đổi sau thử lại)
    if (!popTimer && lostCount < 3) popTimer = setTimeout(popNow, POP_DELAY_MS);
    return;
  }
  clearTimeout(popTimer);
  popTimer = 0;
  if (want === 0 && staleDepth() > 0 && lostCount === 0) {
    traverse(-staleDepth(), 0);
    return;
  }
  let refused = false;
  if (have < want && !pushAllowed()) {
    // chưa được đẩy mục mới: tiến lại tới mục còn đó ở phía trước; không có thì các lớp trên cùng đi nhờ mục hiện tại
    lastDepth = have;
    if (fwdMax > have && lostCount < 3) traverse(Math.min(want, fwdMax) - have, Math.min(want, fwdMax));
    return;
  }
  while (have < want && !refused) {
    try {
      history.pushState({ qtl: have + 1, s: SESSION }, '');
    } catch (e) {
      refused = true; // trình duyệt giới hạn số lần gọi (Safari: 100 lần / 30 giây)
    }
    if (histDepth() === have + 1) {
      have++;
      fwdMax = have; // pushState bỏ hết các mục phía trước
    } else {
      refused = true; // lệnh bị bỏ qua (Chromium chặn khi gọi dồn dập)
    }
  }
  lastDepth = have;
  if (refused) {
    // thiếu mục lịch sử thì nút Quay lại vẫn đóng mục trên cùng; thử đẩy lại sau
    backStats.pushFail++;
    if (!pushTimer) {
      pushTimer = setTimeout(() => {
        pushTimer = 0;
        sync();
      }, 2000);
    }
  }
}

function popNow() {
  popTimer = 0;
  if (traversal) return;
  const want = backStack.length;
  const have = histDepth();
  if (have <= want) {
    sync();
    return;
  }
  traverse(want - have, want);
}

/** Số mục đang mở vừa đổi: đồng bộ lịch sử ở cuối lượt xử lý hiện tại (các lần đóng / mở liền nhau gộp làm một). */
function changed(keepLost) {
  if (!keepLost) lostCount = 0;
  if (syncQueued) return;
  syncQueued = true;
  Promise.resolve().then(sync);
}

/**
 * popstate không tới: lệnh lùi bị trình duyệt bỏ. KHÔNG gọi lại ngay — lệnh cũ có thể chỉ chậm, hai lệnh cùng chạy thì
 * lùi quá (đang ở trang chủ là rời khỏi ứng dụng). Mục lịch sử thừa nằm lại tới lần thay đổi / lần bấm Quay lại sau:
 * bấm Quay lại lúc đó vẫn đóng đúng mục trên cùng.
 */
function traversalLost() {
  if (!traversal) return;
  if (!traversal.grace) {
    // luồng chính vừa bận lâu thì popstate có thể đang xếp hàng ngay sau bộ hẹn giờ này: cho nó thêm một nhịp
    traversal.grace = true;
    travTimer = setTimeout(traversalLost, 60);
    return;
  }
  const forward = traversal.forward;
  traversal = null;
  lostCount++;
  backStats.lost++;
  lastDepth = histDepth();
  if (forward) {
    // không tiến được: coi như phía trước không còn mục nào (lớp trên cùng đi nhờ mục hiện tại tới lần thao tác sau)
    fwdMax = lastDepth;
    return;
  }
  lateUntil = performance.now() + 1500;
  if (lastDepth <= backStack.length) sync(); // trong lúc chờ có mục mới mở: đẩy mục lịch sử cho nó
}

/** Một lần "Quay lại": hỏi mục trên cùng; nó đồng ý thì đóng nó. Trả về false khi không có gì để đóng / mục từ chối. */
function backPressed() {
  const top = backStack[backStack.length - 1];
  if (!top) return false;
  let closed = false;
  try {
    closed = top.onBack() !== false;
  } catch (e) {
    console.error(e);
    closed = true;
  }
  if (closed) {
    const i = backStack.lastIndexOf(top);
    if (i >= 0) backStack.splice(i, 1);
  }
  return closed;
}

function pushBack(entry) {
  backStack.push(entry);
  changed();
}

/** Bỏ một mục đã đóng bằng nút trong giao diện (mục lịch sử tương ứng được lùi đi ở lần đồng bộ tới). */
function removeBack(entry) {
  const i = backStack.lastIndexOf(entry);
  if (i < 0) return;
  backStack.splice(i, 1);
  changed();
}

/**
 * Giữ sẵn một mục lịch sử cho lớp sẽ mở sau một việc mà trình duyệt KHÔNG tính là thao tác — bộ chọn ảnh / máy ảnh của
 * hệ thống. Gọi ngay trong lúc xử lý cú chạm mở bộ chọn; gọi release() khi bộ chọn đóng (có ảnh hay huỷ).
 * Chỉ WebKit khi trước ứng dụng còn trang khác mới cần (xem pushAllowed), nơi khác hàm này không làm gì: ở đó màn hình mở
 * ra sau một lần chọn ảnh lâu không được đẩy mục mới, phải đi nhờ mục của lớp dưới — đi nhờ mục GỐC thì nút Quay lại rời
 * ứng dụng. Mục giữ sẵn được đẩy lúc vừa có thao tác nên trình duyệt không đánh dấu nó; bộ chọn đóng thì ứng dụng lùi
 * khỏi mục đó như đóng một lớp, và màn hình mở ra sau đấy TIẾN lại đúng mục ấy (fwdMax) thay vì đẩy mục mới.
 * Trình duyệt không báo huỷ (Safari trước 16.4): mục giữ sẵn nằm lại tới lần chạm kế tiếp, hoặc một lần bấm Quay lại
 * (lần bấm đó chỉ bỏ mục này, không đóng gì).
 */
export function reserveBack() {
  if (!FRESH_GESTURE_ONLY || ROOT_FIRST) return { release() {} };
  const entry = { reserved: true, onBack: () => true };
  pushBack(entry);
  return { release: () => removeBack(entry) };
}

function dropReserved() {
  let dropped = false;
  for (let i = backStack.length - 1; i >= 0; i--) {
    if (backStack[i].reserved) {
      backStack.splice(i, 1);
      dropped = true;
    }
  }
  if (dropped) changed();
}

window.addEventListener('popstate', () => {
  const have = histDepth();
  let expected = lastDepth;
  if (traversal) {
    // lệnh lùi của chính ứng dụng đã tới nơi
    expected = traversal.target;
    traversal = null;
    clearTimeout(travTimer);
    lostCount = 0;
    // lệnh lùi trước đó tưởng đã mất mà còn chạy thì popstate của nó tới ngay sau cái này
    if (lateUntil) lateUntil = Math.min(lateUntil, performance.now() + 300);
  } else if (have !== expected && performance.now() >= lateUntil) {
    // không phải lệnh của ứng dụng: người dùng lùi / tiến bằng nút của trình duyệt
    userNav = true;
  }
  lastDepth = have;
  if (have > fwdMax) fwdMax = have;
  if (have < expected) {
    if (performance.now() >= lateUntil) userNav = true; // (bấm Quay lại đúng lúc lệnh của ứng dụng đang chạy)
    if (performance.now() < lateUntil) {
      // lệnh lùi tưởng đã mất nay mới tới: không phải người dùng bấm — không đóng gì, sync() xem lại số mục
      lateUntil = 0;
      backStats.late++;
    } else {
      // người dùng bấm Quay lại (nút của trình duyệt, cử chỉ vuốt): đóng MỘT lớp trên cùng, dù trình duyệt đã lùi qua
      // mấy mục (nó bỏ qua các mục "không có thao tác"). Lớp từ chối đóng (đang bận / cần hỏi lại) thì thôi. sync() tiến
      // lại tới mục của lớp trên cùng còn mở.
      backPressed();
    }
  }
  sync();
});

// trang được lấy lại nguyên trạng từ bộ nhớ đệm lùi / tiến của trình duyệt: xem lại vị trí lịch sử
window.addEventListener('pageshow', (ev) => {
  if (!ev.persisted) return;
  traversal = null;
  clearTimeout(travTimer);
  lastDepth = histDepth();
  // người dùng vừa lùi / tiến về lại trang này; các mục phía trước có thể đã bị trang khác thay
  fwdMax = lastDepth;
  userNav = true;
  sync();
});

/** Lịch sử trình duyệt đã khớp với các màn hình / hộp thoại đang mở (kiểm thử tự động chờ điều này). */
export function backSettled() {
  if (traversal || syncQueued || popTimer || pushTimer || gestureTimer) return false;
  const have = histDepth();
  const want = backStack.length;
  // sau một lệnh lùi không có kết quả, mục thừa nằm lại tới lần thay đổi sau: cũng là đã yên
  if (have > want) return lostCount > 0;
  // thiếu mục: lớp trên cùng đang đi nhờ mục hiện tại, chờ thao tác của người dùng
  if (have < want) return !pushAllowed() && (fwdMax <= have || lostCount >= 3);
  return want > 0 || staleDepth() === 0 || lostCount > 0;
}

/** Trạng thái lịch sử (bộ kiểm thử đọc): vị trí, số lớp đang mở, mục xa nhất phía trước, có được đẩy mục mới không. */
export function backState() {
  return {
    have: histDepth(),
    want: backStack.length,
    reserved: backStack.filter((e) => e.reserved).length,
    fwdMax,
    userNav,
    pushAllowed: pushAllowed(),
    freshOnly: FRESH_GESTURE_ONLY,
    rootFirst: ROOT_FIRST,
  };
}

// lúc trang nạp xong: xem có đang đứng ở mục lịch sử của lần nạp trước không
if (document.readyState === 'complete') changed();
else window.addEventListener('load', () => changed(), { once: true });

// ---------------------------------------------------------------- hộp thoại

/** Các lớp hộp thoại đang mở, lớp trên cùng ở cuối. */
const modals = [];

/** Chỉ hộp thoại trên cùng nhận bàn phím / trình đọc màn hình: màn hình bên dưới và các hộp thoại khác bị khoá. */
function syncModals() {
  if (root) root.inert = modals.length > 0;
  for (const b of document.querySelectorAll('.banner')) b.inert = modals.length > 0;
  modals.forEach((m, i) => {
    m.layer.inert = i < modals.length - 1;
  });
}

document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  const top = topScreen();
  if (modals.length) modals[modals.length - 1].escape();
  else if (!top || !top.onEscape || !top.onEscape()) return;
  ev.preventDefault();
});

/**
 * Mở một lớp hộp thoại. build(close) trả về phần tử hộp thoại. Tuỳ chọn: dismissable (chạm ra ngoài / Quay lại đóng,
 * mặc định có), onDismiss. Trả về {close, el}.
 */
export function modal(build, opts = {}) {
  const dismissable = opts.dismissable !== false;
  let closed = false;
  const layer = h('div.modal-layer', { role: 'presentation' });
  const entry = {
    onBack() {
      if (!dismissable) return false;
      finish(true);
      return true;
    },
  };
  const me = {
    layer,
    /** Phím Esc: như chạm ra ngoài hộp thoại; hộp thoại chờ có nút Huỷ thì là Huỷ. */
    escape() {
      if (opts.onEscape) opts.onEscape();
      if (!dismissable) return;
      if (opts.onDismiss) opts.onDismiss();
      api.close();
    },
  };
  function finish(fromBack) {
    if (closed) return;
    closed = true;
    layer.remove();
    const i = modals.indexOf(me);
    if (i >= 0) modals.splice(i, 1);
    syncModals();
    blockTaps();
    if (!fromBack) removeBack(entry);
    if (prevFocus && prevFocus.focus && prevFocus.isConnected) {
      try {
        prevFocus.focus({ preventScroll: true });
      } catch (e) { /* phần tử đã bị gỡ */ }
    }
  }
  const api = {
    close() {
      finish(false);
    },
    get closed() {
      return closed;
    },
  };
  const prevFocus = document.activeElement;
  const box = build(api);
  layer.appendChild(box);
  layer.addEventListener('pointerdown', (ev) => {
    if (ev.target === layer && dismissable) {
      ev.preventDefault();
      if (opts.onDismiss) opts.onDismiss();
      api.close();
    }
  });
  const origOnBack = entry.onBack;
  entry.onBack = () => {
    const r = origOnBack();
    if (r !== false && opts.onDismiss) opts.onDismiss();
    return r;
  };
  document.body.appendChild(layer);
  modals.push(me);
  syncModals();
  // bàn phím / trình đọc màn hình vào trong hộp thoại (ô nhập của hộp thoại tự lấy con trỏ sau đó)
  if (!box.hasAttribute('tabindex')) box.tabIndex = -1;
  try {
    box.focus({ preventScroll: true });
  } catch (e) { /* bỏ qua */ }
  pushBack(entry);
  // cú chạm thứ hai của lần chạm đúp mở ra hộp thoại này không được bấm vào mục trong hộp, cũng không được đóng nó (rơi ra ngoài)
  blockTaps();
  api.el = box;
  return api;
}

/** Hộp thoại thực đơn: tiêu đề + danh sách mục. Trả về Promise<chỉ số | -1>. */
export function menu(title, items, opts = {}) {
  return new Promise((resolve) => {
    let done = false;
    const pick = (i) => {
      if (done) return;
      done = true;
      resolve(i);
    };
    modal((api) => h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Thực đơn' },
      title ? h('h3', { text: title }) : null,
      h('div.items', items.map((it, i) => (it == null ? null : h('button.item' + (opts.selected === i ? '.on' : ''), {
        type: 'button',
        text: it,
        onclick: guard(() => {
          api.close();
          pick(i);
        }),
      }))))), { onDismiss: () => pick(-1) });
  });
}

/** Hỏi xác nhận. Trả về Promise<boolean>. */
export function confirm(title, message, okLabel = 'Đồng ý', cancelLabel = 'Hủy') {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    modal((api) => h('div.dialog', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', { text: title }),
      message ? h('div.body', { text: message }) : null,
      h('div.buttons',
        button(cancelLabel, 'text', () => {
          api.close();
          end(false);
        }),
        button(okLabel, 'text', () => {
          api.close();
          end(true);
        }))), { onDismiss: () => end(false) });
  });
}

/** Thông báo một nút. */
export function alert(title, message, okLabel = 'Đóng') {
  return new Promise((resolve) => {
    modal((api) => h('div.dialog', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', { text: title }),
      message ? h('div.body', { text: message }) : null,
      h('div.buttons', button(okLabel, 'text', () => {
        api.close();
        resolve();
      }))), { onDismiss: resolve });
  });
}

/**
 * Hỏi một dòng chữ. Trả về Promise<chuỗi | null>. opts: {okLabel, hint, allowEmpty, multiline, extra: phần tử thêm dưới ô
 * nhập, neutral: {label, value}}.
 */
export function prompt(title, value, opts = {}) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const input = opts.multiline
      ? h('textarea', { rows: 3, 'aria-label': title, placeholder: opts.hint || '', maxlength: opts.maxLength || 400 })
      : h('input', { type: 'text', 'aria-label': title, placeholder: opts.hint || '', maxlength: opts.maxLength || 200, autocomplete: 'off', enterkeyhint: 'done' });
    input.value = value || '';
    modal((api) => {
      const ok = () => {
        const v = opts.multiline ? input.value.replace(/\s+$/, '') : input.value.trim();
        if (!v && !opts.allowEmpty) return;
        api.close();
        end(v);
      };
      if (!opts.multiline) {
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            ok();
          }
        });
      }
      return h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', { text: title }),
        h('div.body', input, opts.extra || null),
        h('div.buttons',
          opts.neutral ? button(opts.neutral.label, 'text', () => {
            api.close();
            end(opts.neutral.value);
          }) : null,
          opts.neutral ? h('span.spacer') : null,
          button('Hủy', 'text', () => {
            api.close();
            end(null);
          }),
          button(opts.okLabel || 'OK', 'text', ok)));
    }, { onDismiss: () => end(null) });
    setTimeout(() => {
      try {
        input.focus();
        input.select();
      } catch (e) { /* bỏ qua */ }
    }, 30);
  });
}

/**
 * Hộp thoại chờ. opts.onCancel: có nút Huỷ. Trả về {set(text), close()}. Không đóng được bằng Quay lại / chạm ra ngoài
 * (trừ khi có nút Huỷ: Quay lại = Huỷ).
 */
export function progress(text, opts = {}) {
  const label = h('span', { text });
  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    label.textContent = 'Đang huỷ…';
    opts.onCancel();
  };
  const m = modal(() => h('div.dialog', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Đang xử lý', 'aria-busy': 'true' },
    h('div.progress', h('div.spinner'), label),
    opts.onCancel ? h('div.buttons', button('Huỷ', 'text', cancel)) : null), { dismissable: false, onEscape: opts.onCancel ? cancel : null });
  if (opts.onCancel) {
    // Quay lại = Huỷ
    const entry = backStack[backStack.length - 1];
    entry.onBack = () => {
      cancel();
      return false;
    };
  }
  return {
    set(t) {
      if (!cancelled) label.textContent = t;
    },
    close() {
      m.close();
    },
  };
}

/**
 * Dải thông báo có một nút (vd. "Có bản cập nhật — Tải lại") + nút đóng. Dải chiếm chỗ riêng ở trên cùng — màn hình bên
 * dưới thấp đi đúng bằng dải — nên không che nút nào của ứng dụng (đặt nổi ở đáy thì che thanh nút). Chỉ một dải một
 * lúc. Trả về hàm gỡ.
 */
export function banner(text, actionLabel, onAction) {
  for (const old of document.querySelectorAll('.banner')) old.remove();
  const close = () => {
    el.remove();
    document.body.classList.toggle('has-banner', !!document.querySelector('.banner'));
  };
  const el = h('div.banner', { role: 'status' }, h('span', { text }),
    button(actionLabel, 'text', onAction),
    iconButton('close', 'Đóng thông báo', close));
  el.inert = modals.length > 0;
  document.body.appendChild(el);
  document.body.classList.add('has-banner');
  return close;
}

// ---------------------------------------------------------------- chồng màn hình

const screens = [];
let root = null;

export function setRoot(el) {
  root = el;
}

/**
 * Đưa một màn hình lên trên cùng. Màn hình là đối tượng {el, onShow?(), onHide?(), onBack?() -> false để từ chối,
 * onDestroy?(), onEscape?() -> true khi đã dùng phím Esc}. Màn hình đầu tiên (trang chủ) không có mục "Quay lại".
 */
export function pushScreen(screen) {
  const prev = screens[screens.length - 1];
  if (prev) {
    prev.el.setAttribute('aria-hidden', 'true');
    prev.el.inert = true;
    if (prev.onHide) prev.onHide();
  }
  screens.push(screen);
  root.appendChild(screen.el);
  if (screens.length > 1) {
    screen.backEntry = {
      onBack() {
        if (screen.onBack && screen.onBack() === false) return false;
        dropScreen(screen);
        return true;
      },
    };
    pushBack(screen.backEntry);
  }
  blockTaps();
  if (screen.onShow) screen.onShow();
  return screen;
}

function dropScreen(screen) {
  const i = screens.indexOf(screen);
  if (i < 0) return;
  const wasTop = i === screens.length - 1;
  screens.splice(i, 1);
  screen.el.remove();
  if (wasTop && screen.onHide) screen.onHide();
  if (screen.onDestroy) screen.onDestroy();
  const top = screens[screens.length - 1];
  if (wasTop && top) {
    top.el.removeAttribute('aria-hidden');
    top.el.inert = false;
    blockTaps();
    if (top.onShow) top.onShow();
  }
}

/** Đóng màn hình (không hỏi lại onBack). Màn hình không ở trên cùng cũng gỡ được (vd. bỏ màn hình cắt khi đã xong). */
export function closeScreen(screen) {
  if (screens.indexOf(screen) < 0) return;
  if (screen.backEntry) removeBack(screen.backEntry);
  dropScreen(screen);
}

/**
 * Bấm nút Quay lại trong giao diện: như nút Quay lại của hệ thống (màn hình có thể từ chối). Đóng thẳng mục trên cùng
 * rồi mới chỉnh lịch sử — không đi vòng qua history.back() + popstate (WebKit có thể bỏ lệnh lùi: nút bấm mà không đóng).
 */
export function goBack() {
  if (!backStack.length) return;
  backPressed();
  changed();
}

/**
 * onBack của màn hình có thứ chưa lưu: hỏi trước khi bỏ (vuốt nhầm từ mép màn hình cũng là Quay lại), chỉ đóng khi người
 * dùng chọn bỏ. Luôn trả về false: lần bấm Quay lại này không đóng màn hình.
 */
export function confirmDiscard(screen, message) {
  confirm('Bỏ các thay đổi?', message, 'Bỏ thay đổi', 'Ở lại').then((yes) => {
    if (yes) closeScreen(screen);
  });
  return false;
}

export function topScreen() {
  return screens[screens.length - 1] || null;
}

export function screenCount() {
  return screens.length;
}

// ---------------------------------------------------------------- tiện ích

export function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

/** "Scan dd-MM-yyyy HH.mm" như Ui.newTitle của bản Android. */
export function newTitle(ms) {
  const d = new Date(ms);
  return 'Scan ' + pad2(d.getDate()) + '-' + pad2(d.getMonth() + 1) + '-' + d.getFullYear() + ' ' + pad2(d.getHours()) + '.' + pad2(d.getMinutes());
}

/** "dd/MM/yyyy HH:mm". */
export function dateText(ms) {
  const d = new Date(ms);
  return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** Tên file an toàn từ tiêu đề tài liệu. */
export function fileName(title, ext) {
  let s = (title || 'Tai lieu').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) s = 'Tai lieu';
  // cắt giữa một ký tự ngoài BMP (biểu tượng cảm xúc) thì bỏ nốt nửa còn lại: nửa đó thành "\uFFFD" trong tên file
  if (s.length > 80) s = s.slice(0, 80).replace(/[\uD800-\uDBFF]$/, '').trim();
  return s + '.' + ext;
}

/** Bỏ dấu tiếng Việt + chữ thường (tìm kiếm không phân biệt dấu). */
export function fold(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Nhường luồng chính để trình duyệt kịp vẽ (trước một việc nặng trên luồng chính). Thẻ đang ẩn / màn hình đã khoá thì
 * trình duyệt KHÔNG gọi requestAnimationFrame: quá hạn thì chạy tiếp, lượt nhập nhiều ảnh không đứng lại chờ quay về.
 */
export function nextFrame() {
  return new Promise((r) => {
    const late = setTimeout(r, 250);
    requestAnimationFrame(() => {
      clearTimeout(late);
      setTimeout(r, 0);
    });
  });
}
