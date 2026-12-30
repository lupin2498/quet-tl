// Service worker: giữ sẵn toàn bộ ứng dụng trên máy để mở được khi không có mạng, và nhận ảnh do ứng dụng khác chia sẻ
// tới. Không có yêu cầu nào đi ra ngoài: chỉ phục vụ các file của chính ứng dụng.
//
// web/build.sh thay dòng MANIFEST bên dưới bằng danh sách file kèm mã băm nội dung: {build, files: [[đường-dẫn, mã-băm]],
// ocr: {common, simd, plain}}. Mỗi file nằm trong bộ nhớ đệm dưới khoá "<đường-dẫn>?v=<mã-băm>": bản cập nhật chỉ tải lại
// file đã đổi (lõi nhận dạng chữ ~3 MB và mô hình tiếng Việt ~1,4 MB không tải lại nếu vẫn như cũ). Bản mới KHÔNG tự chiếm
// chỗ: trang hiện "Có bản cập nhật", người dùng bấm "Tải lại" thì mới đổi (message "skip-waiting").
const MANIFEST = null; // @@MANIFEST@@

const CACHE = 'qtl-files-v1';
const SHARE_CACHE = 'qtl-share';
const SCOPE = new URL('./', self.location.href);

/** WebAssembly SIMD: chỉ lưu sẵn lõi nhận dạng chữ hợp với máy (file kia vẫn tải được khi cần). */
function hasSimd() {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch (e) {
    return false;
  }
}

const M = MANIFEST || { build: 'dev', files: [], ocr: { common: [], simd: [], plain: [] } };
const ALL = [...M.files, ...M.ocr.common, ...M.ocr.simd, ...M.ocr.plain];
const INDEX = new Map(ALL);

function key(path, hash) {
  return new URL(path + '?v=' + hash, SCOPE).href;
}

function precacheList() {
  return [...M.files, ...M.ocr.common, ...(hasSimd() ? M.ocr.simd : M.ocr.plain)];
}

async function fetchFresh(path, cache = 'no-cache') {
  const resp = await fetch(new Request(new URL(path, SCOPE).href, { cache, credentials: 'same-origin' }));
  if (!resp.ok) throw new Error('không tải được ' + path + ' (HTTP ' + resp.status + ')');
  return resp;
}

/** Mã băm của nội dung, cùng cách với bước dựng: 16 chữ số hex đầu của SHA-256. */
async function digest(resp) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', await resp.arrayBuffer()));
  return Array.from(sum.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Tải file và đối chiếu nội dung với mã băm trong danh sách. Trang đặt sau CDN (GitHub Pages đệm 10 phút): vừa đưa bản mới
 * lên thì sw.js có thể đã mới mà file khác vẫn cũ — cất file cũ dưới mã của bản mới là ứng dụng đã cài trộn hai bản tới tận
 * bản sau. Sai mã thì thử lại bằng địa chỉ kèm mã băm (qua được bản đệm); vẫn sai thì báo lỗi: bản mới không được cài, bản
 * đang dùng giữ nguyên, lần mở sau trình duyệt tự thử lại.
 */
async function fetchChecked(path, hash) {
  try {
    const resp = await fetchFresh(path);
    if (await digest(resp.clone()) === hash) return resp;
  } catch (e) { /* thử lại bên dưới */ }
  const resp = await fetchFresh(path + '?v=' + hash, 'reload');
  if (await digest(resp.clone()) !== hash) throw new Error('máy chủ còn phát bản khác của ' + path);
  return resp;
}

async function install() {
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const todo = precacheList().filter(([path, hash]) => !have.has(key(path, hash)));
  // tải lần lượt theo nhóm nhỏ: máy yếu / mạng chậm không bị dồn hàng chục yêu cầu một lúc
  const GROUP = 6;
  for (let i = 0; i < todo.length; i += GROUP) {
    await Promise.all(todo.slice(i, i + GROUP).map(async ([path, hash]) => {
      await cache.put(key(path, hash), await fetchChecked(path, hash));
    }));
  }
}

async function activate() {
  const cache = await caches.open(CACHE);
  const keep = new Set(ALL.map(([path, hash]) => key(path, hash)));
  for (const req of await cache.keys()) {
    if (!keep.has(req.url)) await cache.delete(req);
  }
  for (const name of await caches.keys()) {
    if (name !== CACHE && name !== SHARE_CACHE && name.startsWith('qtl-')) await caches.delete(name);
  }
  await self.clients.claim();
}

self.addEventListener('install', (ev) => {
  ev.waitUntil(install());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(activate());
});

self.addEventListener('message', (ev) => {
  const d = ev.data;
  if (d && d.type === 'skip-waiting') self.skipWaiting();
  else if (d && d.type === 'build' && ev.ports && ev.ports[0]) ev.ports[0].postMessage({ build: M.build });
});

/** File của ứng dụng: lấy từ bộ nhớ đệm; thiếu (file không lưu sẵn, bộ nhớ đệm bị trình duyệt dọn) thì tải rồi lưu lại. */
async function serve(path, hash) {
  const cache = await caches.open(CACHE);
  const k = key(path, hash);
  const hit = await cache.match(k);
  if (hit) return hit;
  let resp;
  try {
    resp = await fetchChecked(path, hash);
  } catch (e) {
    return fetchFresh(path); // máy chủ đã sang bản khác: dùng tạm, không cất
  }
  try {
    await cache.put(k, resp.clone());
  } catch (e) { /* hết chỗ lưu: vẫn trả kết quả */ }
  return resp;
}

/** Ảnh do ứng dụng khác chia sẻ tới (manifest share_target): cất tạm rồi mở ứng dụng, trang chính đọc lại và nhập. */
async function receiveShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('images').filter((f) => f && typeof f === 'object' && 'size' in f && f.size > 0);
    const cache = await caches.open(SHARE_CACHE);
    for (const old of await cache.keys()) await cache.delete(old);
    let i = 0;
    for (const f of files) {
      const headers = { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name || 'anh') };
      await cache.put(new URL('__share__/' + (i++), SCOPE).href, new Response(f, { headers }));
    }
  } catch (e) { /* dữ liệu chia sẻ không đọc được: mở ứng dụng bình thường */ }
  return Response.redirect(new URL('./?share=1', SCOPE).href, 303);
}

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  let rel = url.pathname.slice(SCOPE.pathname.length);
  if (req.method === 'POST' && rel === 'share-target') {
    ev.respondWith(receiveShare(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (rel === '') rel = 'index.html';
  let hash = INDEX.get(rel);
  if (hash == null && req.mode === 'navigate') {
    // mọi địa chỉ khác trong phạm vi ứng dụng (vd. share-target mở bằng GET) đều là trang chính
    rel = 'index.html';
    hash = INDEX.get(rel);
  }
  if (hash == null) return;
  ev.respondWith(serve(rel, hash).catch(() => fetch(req)));
});
