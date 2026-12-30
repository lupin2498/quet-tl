// "Giới thiệu & giấy phép" + cài ứng dụng lên máy (PWA).
import { h, button, modal, toast, isIos } from './ui.js';
import * as Store from './store.js';
import { VERSION, BUILD } from './version.js';
import { licenseSections } from './licensetext.js';

// ---------------------------------------------------------------- cài lên máy

/** Sự kiện beforeinstallprompt mà trình duyệt (Chrome / Edge / Samsung Internet…) trao khi ứng dụng cài được. */
let deferred = null;
const listeners = new Set();

export function initInstall() {
  window.addEventListener('beforeinstallprompt', (ev) => {
    // tự hiện lời mời ở chỗ của mình (thực đơn trang chủ), không để trình duyệt chen dải thông báo
    ev.preventDefault();
    deferred = ev;
    for (const fn of listeners) fn();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    for (const fn of listeners) fn();
  });
}

export function onInstallChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Đang chạy như một ứng dụng đã cài (không có thanh địa chỉ). */
export function isStandalone() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches
      || navigator.standalone === true;
  } catch (e) {
    return false;
  }
}

export function installAvailable() {
  return !!deferred && !isStandalone();
}

export async function promptInstall() {
  const ev = deferred;
  if (!ev) {
    toast(isIos() ? 'Trong Safari: bấm Chia sẻ rồi chọn "Thêm vào Màn hình chính"' : 'Mở thực đơn của trình duyệt rồi chọn "Cài đặt ứng dụng"');
    return false;
  }
  deferred = null;
  try {
    await ev.prompt();
    const r = await ev.userChoice;
    return !!r && r.outcome === 'accepted';
  } catch (e) {
    return false;
  } finally {
    for (const fn of listeners) fn();
  }
}

// ---------------------------------------------------------------- giới thiệu

function mb(n) {
  if (!(n > 0)) return '0 MB';
  const v = n / (1024 * 1024);
  return (v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1) : v.toFixed(2)).toString().replace('.', ',') + ' MB';
}

function para(text) {
  return h('p', { text });
}

export function openAbout() {
  const storage = h('p', { text: 'Dung lượng đang dùng: …' });
  const keep = button('Giữ dữ liệu lâu dài', 'text', async () => {
    const ok = await Store.persist();
    toast(ok ? 'Trình duyệt sẽ không tự xoá dữ liệu của ứng dụng' : 'Trình duyệt chưa cho phép — hãy cài ứng dụng lên máy rồi thử lại');
    refresh();
  });
  keep.hidden = true;
  async function refresh() {
    const est = await Store.estimate();
    let persisted = false;
    try {
      persisted = !!(navigator.storage && navigator.storage.persisted && await navigator.storage.persisted());
    } catch (e) { /* không hỗ trợ */ }
    storage.textContent = (est && est.usage != null ? 'Dung lượng đang dùng: ' + mb(est.usage) + (est.quota ? ' / ' + mb(est.quota) : '') + '. ' : '')
      + (persisted ? 'Dữ liệu được giữ lâu dài.' : 'Trình duyệt có thể tự xoá dữ liệu khi máy thiếu chỗ.');
    keep.hidden = persisted || !(navigator.storage && navigator.storage.persist);
  }
  const install = [];
  if (!isStandalone()) {
    if (installAvailable()) {
      install.push(button('Cài ứng dụng lên máy', 'text', async () => {
        m.close();
        promptInstall();
      }));
    } else if (isIos()) {
      install.push(para('Cài lên iPhone / iPad: mở trang này bằng Safari, bấm nút Chia sẻ rồi chọn "Thêm vào Màn hình chính".'));
    } else {
      install.push(para('Cài lên máy: mở thực đơn của trình duyệt rồi chọn "Cài đặt ứng dụng" / "Thêm vào màn hình chính".'));
    }
  }
  const m = modal((api) => h('div.dialog.about', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Giới thiệu' },
    h('h3', { text: 'Quét Tài Liệu' }),
    h('div.body.scroll-y',
      para('Phiên bản ' + VERSION + ' (bản web' + (BUILD ? ', bản dựng ' + BUILD : '') + ').'),
      para('Chụp hoặc nhập ảnh giấy tờ, tự tìm mép trang, nắn phẳng, làm rõ chữ, rồi lưu / chia sẻ PDF, JPG hoặc chuyển sang Word.'),
      para('Ảnh và tài liệu chỉ nằm trên máy này, trong bộ nhớ của trình duyệt. Ứng dụng không gửi gì lên mạng: xử lý ảnh và nhận dạng chữ đều '
        + 'chạy ngay trên máy, dùng được khi không có mạng.'),
      para('Xoá dữ liệu trình duyệt hoặc gỡ ứng dụng sẽ xoá các tài liệu đã quét — hãy lưu PDF / ảnh quan trọng ra máy.'),
      storage,
      install),
    h('div.buttons',
      keep,
      button('Giấy phép', 'text', () => openLicenses()),
      button('Đóng', 'text', () => api.close()))));
  refresh();
  return m;
}

export function openLicenses() {
  const box = h('div.license', { tabindex: '0' }, h('pre', { text: 'Đang tải…' }));
  const m = modal((api) => h('div.dialog.wide', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Giấy phép' },
    h('h3', { text: 'Giấy phép & nguồn dữ liệu' }),
    h('div.body.scroll-y', box),
    h('div.buttons', button('Đóng', 'text', () => api.close()))));
  fetch(new URL('../licenses.txt', import.meta.url)).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }).then((t) => {
    box.textContent = '';
    for (const s of licenseSections(t)) {
      if (s.title) box.appendChild(h('h4', { text: s.title }));
      box.appendChild(h('pre', { text: s.text }));
    }
  }).catch(() => {
    box.textContent = '';
    box.appendChild(h('pre', { text: 'Không đọc được file giấy phép (licenses.txt) của bản cài này.' }));
  });
  return m;
}
