// Khởi động ứng dụng: kiểm tra trình duyệt, mở kho lưu trữ, khôi phục bản nháp bỏ dở, mở trang chủ, đăng ký service worker
// (dùng ngoại tuyến + cập nhật), nhận ảnh do ứng dụng khác chia sẻ / mở bằng ứng dụng.
import { setRoot, toast, banner, topScreen, screenCount, tapReady } from './ui.js';
import * as Store from './store.js';
import * as Processor from './processor.js';
import { previewCore } from './core.js';
import { openHome } from './screens/home.js';
import { initInstall } from './about.js';
import { VERSION, BUILD } from './version.js';

/** Cho kiểm thử tự động (web/tests/e2e): trạng thái màn hình, kho tài liệu, hàng đợi xử lý. */
window.__qtl = { version: VERSION, build: BUILD, topScreen, screenCount, tapReady, Store, Processor, ready: false };

const bootEl = document.getElementById('boot');
const bootText = document.getElementById('boot-text');

function fail(text) {
  if (bootEl && bootText) {
    bootEl.hidden = false;
    bootText.className = 'err';
    bootText.textContent = text;
    if (!bootEl.isConnected) document.body.appendChild(bootEl);
  }
}

function supported() {
  return 'indexedDB' in window && typeof Worker === 'function' && typeof WebAssembly === 'object' && typeof Blob === 'function'
    && typeof Promise === 'function' && 'createObjectURL' in URL && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.toBlob === 'function' && typeof ResizeObserver === 'function';
}

// ---------------------------------------------------------------- service worker

function registerServiceWorker() {
  // bản chạy thẳng từ mã nguồn (chưa qua web/build.sh) không có danh sách file: không đăng ký
  if (!BUILD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller;
  let asked = false;
  let reloading = false;
  const offer = (reg) => {
    if (asked || !reg.waiting) return;
    asked = true;
    banner('Có bản cập nhật', 'Tải lại', () => {
      reloading = true;
      if (reg.waiting) reg.waiting.postMessage({ type: 'skip-waiting' });
      else location.reload();
    });
  };
  sw.addEventListener('controllerchange', () => {
    if (reloading) location.reload();
  });
  sw.register(new URL('../sw.js', import.meta.url)).then((reg) => {
    if (reg.waiting && sw.controller) offer(reg);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && sw.controller) offer(reg);
        else if (nw.state === 'activated' && !hadController) toast('Đã sẵn sàng dùng khi không có mạng');
      });
    });
    // ứng dụng mở lâu (đã cài): thỉnh thoảng hỏi bản mới khi quay lại
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch((e) => {
    console.warn('không đăng ký được service worker', e);
  });
}

// ---------------------------------------------------------------- ảnh từ ứng dụng khác

/** Ảnh mà service worker cất tạm khi ứng dụng khác chia sẻ tới (share_target). */
async function takeShared() {
  const out = [];
  try {
    if (!('caches' in window) || !(await caches.has('qtl-share'))) return out;
    const cache = await caches.open('qtl-share');
    for (const req of await cache.keys()) {
      const resp = await cache.match(req);
      if (!resp) continue;
      const blob = await resp.blob();
      let name = 'anh';
      try {
        name = decodeURIComponent(resp.headers.get('x-file-name') || 'anh');
      } catch (e) { /* tên lạ */ }
      out.push(new File([blob], name, { type: resp.headers.get('content-type') || blob.type || 'image/jpeg' }));
    }
    await caches.delete('qtl-share');
  } catch (e) {
    console.warn('không đọc được ảnh được chia sẻ', e);
  }
  return out;
}

async function handleLaunch(home) {
  const url = new URL(location.href);
  if (url.searchParams.has('share')) {
    // bỏ tham số khỏi địa chỉ để tải lại trang không nhập lần nữa
    url.searchParams.delete('share');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    const files = (await takeShared()).filter((f) => /^image\//.test(f.type));
    if (files.length) home.importFiles(files, false);
    else toast('Không nhận được ảnh nào');
  }
  // "Mở bằng" trên máy tính (manifest file_handlers)
  if ('launchQueue' in window && window.launchQueue && typeof window.launchQueue.setConsumer === 'function') {
    window.launchQueue.setConsumer(async (params) => {
      if (!params || !params.files || !params.files.length) return;
      const files = [];
      for (const handle of params.files) {
        try {
          const f = await handle.getFile();
          if (/^image\//.test(f.type)) files.push(f);
        } catch (e) { /* không đọc được file */ }
      }
      if (files.length) home.importFiles(files, false);
    });
  }
}

// ---------------------------------------------------------------- khởi động

async function boot() {
  if (!supported()) {
    fail('Trình duyệt này thiếu tính năng cần thiết để chạy ứng dụng. Hãy cập nhật trình duyệt (Chrome, Edge, Safari hoặc Firefox bản mới) rồi mở lại.');
    return;
  }
  setRoot(document.getElementById('app'));
  initInstall();
  let recovered = 0;
  try {
    await Store.db();
    recovered = await Store.recoverDrafts();
  } catch (e) {
    console.error(e);
    fail('Không mở được bộ nhớ của trình duyệt nên không lưu được tài liệu. Hãy tắt chế độ duyệt riêng tư, hoặc cho phép trang lưu dữ liệu, rồi mở lại.');
    return;
  }
  const home = openHome();
  if (bootEl) bootEl.remove();
  if (recovered > 0) toast('Đã khôi phục ' + recovered + ' tài liệu đang quét dở');
  registerServiceWorker();
  window.__qtl.ready = true;
  window.__qtl.home = home;
  // lõi xử lý ảnh (worker): hỏng thì ứng dụng không làm được gì — báo rõ thay vì để từng thao tác lỗi lẻ tẻ
  previewCore.call('ping').catch((e) => {
    console.error(e);
    fail('Không khởi động được lõi xử lý ảnh trên trình duyệt này. Hãy cập nhật trình duyệt rồi tải lại trang.');
  });
  handleLaunch(home);
}

window.addEventListener('unhandledrejection', (ev) => {
  console.error('lỗi chưa xử lý', ev.reason);
});

boot();
