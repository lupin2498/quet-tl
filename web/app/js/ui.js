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

/** Bọc hàm xử lý bấm nút: bỏ lần bấm thứ hai tới quá sát lần trước, và mọi lần bấm khi giao diện đang bị khoá. */
export function guard(fn) {
  if (!fn) return null;
  return function guarded(ev) {
    const now = performance.now();
    if (now < blockUntil || now - lastAction < TAP_GUARD_MS) return;
    lastAction = now;
    fn.call(this, ev);
  };
}

/** Nút bấm lúc này có được nhận không (kiểm thử tự động chờ điều này thay vì ngủ một khoảng cố định). */
export function tapReady() {
  const now = performance.now();
  return now >= blockUntil && now - lastAction >= TAP_GUARD_MS;
}

/** Bỏ mọi lần bấm trong ms mili giây tới (vừa hiện hộp thoại / vừa đổi màn hình: cú chạm đúp không rơi vào nút mới). */
export function blockTaps(ms = TAP_GUARD_MS) {
  blockUntil = Math.max(blockUntil, performance.now() + ms);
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
const backStack = [];
/** Số lần history.back() do ứng dụng gọi mà sự kiện popstate chưa tới. */
let pendingPops = 0;
/** Số mục lịch sử còn nợ: pushState phải chờ các lần history.back() ở trên xong (không thì mục mới bị lùi mất). */
let deferredPushes = 0;
let popTimer = 0;

function statePush() {
  try {
    history.pushState({ qtl: 1 }, '');
  } catch (e) { /* một số trình duyệt giới hạn số lần gọi */ }
}

function flushPushes() {
  pendingPops = 0;
  clearTimeout(popTimer);
  while (deferredPushes > 0) {
    deferredPushes--;
    statePush();
  }
}

function pushBack(entry) {
  backStack.push(entry);
  if (pendingPops > 0) deferredPushes++;
  else statePush();
}

function removeBack(entry, fromPop) {
  const i = backStack.lastIndexOf(entry);
  if (i < 0) return;
  backStack.splice(i, 1);
  if (fromPop) return;
  // mục bị đóng bằng nút trong giao diện: bỏ mục lịch sử tương ứng (mục chưa kịp tạo thì chỉ việc huỷ)
  if (deferredPushes > 0) {
    deferredPushes--;
    return;
  }
  pendingPops++;
  clearTimeout(popTimer);
  // popstate không tới (trình duyệt bỏ qua lệnh lùi): không để các mục đang nợ treo mãi
  popTimer = setTimeout(flushPushes, 700);
  try {
    history.back();
  } catch (e) {
    pendingPops--;
  }
}

window.addEventListener('popstate', () => {
  if (pendingPops > 0) {
    pendingPops--;
    if (pendingPops === 0) flushPushes();
    return;
  }
  const top = backStack[backStack.length - 1];
  if (!top) return;
  // mục lịch sử đã bị lấy ra; nếu mục giao diện từ chối đóng (đang bận / cần hỏi lại) thì đặt lại mục lịch sử
  let closed = false;
  try {
    closed = top.onBack() !== false;
  } catch (e) {
    console.error(e);
    closed = true;
  }
  if (closed) removeBack(top, true);
  else statePush();
});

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
  if (ev.key !== 'Escape' || !modals.length) return;
  ev.preventDefault();
  modals[modals.length - 1].escape();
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
    /** Phím Esc: như chạm ra ngoài hộp thoại. */
    escape() {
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
    if (!fromBack) removeBack(entry, false);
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
      // cú chạm thứ hai của một lần chạm đúp vào nút mở hộp thoại rơi ra ngoài hộp: không được đóng hộp thoại vừa hiện
      if (performance.now() < blockUntil) return;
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
  // bộ chặn chạm đúp tính từ lúc hộp thoại hiện XONG: cú chạm thứ hai của một lần chạm đúp không bấm vào mục trong hộp thoại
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
    opts.onCancel ? h('div.buttons', button('Huỷ', 'text', cancel)) : null), { dismissable: false });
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
 * onDestroy?()}. Màn hình đầu tiên (trang chủ) không có mục "Quay lại".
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
  if (screen.backEntry) removeBack(screen.backEntry, false);
  dropScreen(screen);
}

/** Bấm nút Quay lại trong giao diện: như nút Quay lại của hệ thống (màn hình có thể từ chối). */
export function goBack() {
  if (backStack.length) history.back();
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
  if (s.length > 80) s = s.slice(0, 80).trim();
  return s + '.' + ext;
}

/** Bỏ dấu tiếng Việt + chữ thường (tìm kiếm không phân biệt dấu). */
export function fold(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Nhường luồng chính để trình duyệt kịp vẽ (trước một việc nặng trên luồng chính). */
export function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
