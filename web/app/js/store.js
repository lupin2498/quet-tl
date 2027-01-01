// Lưu tài liệu trong IndexedDB của trình duyệt (tương ứng DocStore.java: mỗi tài liệu là doc.json + ảnh gốc / ảnh đã xử
// lý của từng trang). Mọi thứ nằm trên máy người dùng — ứng dụng không gửi gì đi đâu.
//
// Kho: docs (khoá id -> nội dung như doc.json của bản Android), files (khoá "<id tài liệu>/<tên>" -> {type, data}),
// signs (chữ ký đã lưu), kv (cài đặt).
// Dữ liệu ảnh lưu dạng ArrayBuffer kèm kiểu nội dung chứ KHÔNG lưu Blob: Safari ở chế độ duyệt riêng tư từ chối mọi Blob /
// File đưa vào IndexedDB (giao dịch hỏng, không lưu được gì), và iOS từng có lỗi Blob lấy từ bộ chọn file đọc lại không
// được sau khi mở lại ứng dụng. ArrayBuffer thì trình duyệt nào cũng nhận. Bên gọi vẫn đưa vào / nhận về Blob.
// openDoc() trả về MỘT đối tượng Doc dùng chung cho mọi màn hình đang mở tài liệu đó; tài liệu đã xoá thì save() bỏ qua.
import { Filter } from './core.js';
import * as Edits from './edits.js';
import { newTitle, isQuota } from './ui.js';

export { isQuota };

const DB_NAME = 'quettailieu';
const DB_VERSION = 1;

let dbPromise = null;

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error || new Error('lỗi lưu trữ'));
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('lỗi lưu trữ'));
    tx.onabort = () => reject(tx.error || new Error('lỗi lưu trữ'));
  });
}

/** Blob -> bản ghi lưu trong kho. */
async function pack(blob) {
  return { type: blob.type || '', data: await blob.arrayBuffer() };
}

/** Bản ghi trong kho -> Blob (null nếu không có / rỗng). Nhận cả Blob lưu thẳng. */
function unpack(v) {
  if (v instanceof Blob) return v.size > 0 ? v : null;
  if (v && v.data instanceof ArrayBuffer && v.data.byteLength > 0) return new Blob([v.data], { type: v.type || '' });
  return null;
}

/** Kết nối đang dùng (để biết kết nối nào vừa bị đóng). */
let conn = null;

export function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let r;
      try {
        r = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
        if (!d.objectStoreNames.contains('signs')) d.createObjectStore('signs', { keyPath: 'name' });
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = () => {
        const d = r.result;
        conn = d;
        // trình duyệt tự đóng kết nối (iOS: ứng dụng nằm nền lâu; dữ liệu trang bị dọn): lần dùng sau mở lại
        d.onclose = () => forget(d);
        // bản mới của ứng dụng (ở thẻ khác) cần nâng cấp kho: nhả kết nối để không chặn
        d.onversionchange = () => {
          d.close();
          forget(d);
        };
        resolve(d);
      };
      r.onerror = () => reject(r.error || new Error('không mở được nơi lưu trữ'));
      r.onblocked = () => reject(new Error('nơi lưu trữ đang bị thẻ khác giữ'));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function forget(d) {
  if (conn !== d) return;
  conn = null;
  dbPromise = null;
}

/**
 * Chạy fn trong một giao dịch. Kết nối đã bị trình duyệt đóng (iOS: "Connection to Indexed Database server lost" khi ứng
 * dụng nằm nền lâu) thì mở lại rồi làm lại MỘT lần; mọi việc đọc / ghi / xoá ở file này làm lại không đổi kết quả.
 */
async function work(stores, mode, fn) {
  for (let again = false; ; again = true) {
    const d = await db();
    try {
      return await fn(d.transaction(stores, mode));
    } catch (e) {
      if (again || !e || (e.name !== 'InvalidStateError' && e.name !== 'UnknownError')) throw e;
      forget(d);
      try {
        d.close();
      } catch (x) { /* đã đóng */ }
    }
  }
}

// ---------------------------------------------------------------- mô hình

let idSeq = 0;

export function newId(prefix) {
  idSeq = (idSeq + 1) % 1296;
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0') + idSeq.toString(36).padStart(2, '0');
}

export function newPage() {
  return {
    id: null,
    src: null,        // ảnh gốc (đã xoay theo EXIF, cạnh dài tối đa MAX_SRC)
    srcW: 0, srcH: 0,
    quad: null,       // 4 góc theo toạ độ ảnh gốc
    auto: true,       // tứ giác do máy tự tìm
    focal: -1,
    rot: 0,           // xoay thêm 0/90/180/270
    filter: Filter.MAGIC,
    warp: null,       // ảnh đã nắn phẳng (chưa lọc, chưa xoay)
    out: null,        // ảnh kết quả
    ver: 0,           // tăng mỗi lần ảnh kết quả thay đổi
    erase: null,      // "Xóa thông minh": JSON chuẩn tắc (Edits), null nếu không có
    marks: null,      // "Đánh dấu": JSON chuẩn tắc (Edits), null nếu không có
    hdr: null,        // tiêu đề trang đã điền số trang (save đồng bộ từ Doc.header)
    finger: 0,        // phát hiện ngón tay giữ giấy: 0 chưa kiểm tra, 1 có, 2 không
    fingerKey: null,  // tên ảnh nắn phẳng đã kiểm tra
    fingerOff: false, // người dùng đã tắt lời nhắc
  };
}

export function copyPage(p) {
  return { ...p, quad: p.quad ? p.quad.slice() : null };
}

/** Nhận kết quả từ bản sao đã chạy qua Processor.render (ảnh nắn phẳng, ảnh kết quả, kết quả dò ngón tay). */
export function takeResult(p, snap) {
  p.warp = snap.warp;
  p.out = snap.out;
  p.ver++;
  if (snap.fingerKey != null && snap.fingerKey !== p.fingerKey) {
    p.finger = snap.finger;
    p.fingerKey = snap.fingerKey;
    p.fingerOff = false;
  }
}

/** Xoá mọi chỉnh sửa gắn với ảnh gốc cũ (khi chụp lại). */
export function clearEdits(p) {
  p.erase = null;
  p.marks = null;
  p.finger = 0;
  p.fingerKey = null;
  p.fingerOff = false;
}

export class Doc {
  constructor(id) {
    this.id = id;
    this.title = 'Tài liệu';
    this.created = 0;
    this.modified = 0;
    this.draft = false;
    /** Đã bị xoá: mọi lần lưu sau đó bị bỏ qua. */
    this.deleted = false;
    this.pages = [];
    /** Tiêu đề trang {text, pageNum}; null nếu không dùng. */
    this.header = null;
    this.listeners = new Set();
    this.saving = Promise.resolve();
    /** Số việc xử lý nền (dựng ảnh trang) còn dùng đối tượng này: chưa về 0 thì không nhả. */
    this.jobs = 0;
  }

  page(pid) {
    return this.pages.find((p) => p.id === pid) || null;
  }

  indexOf(pid) {
    return this.pages.findIndex((p) => p.id === pid);
  }

  key(name) {
    return this.id + '/' + name;
  }

  /** Các màn hình đăng ký để biết khi trang được xử lý xong / tài liệu đổi. Trả về hàm huỷ đăng ký. */
  listen(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(ev) {
    for (const fn of Array.from(this.listeners)) {
      try {
        fn(ev);
      } catch (e) {
        console.error(e);
      }
    }
  }
}

function fromJson(o) {
  const d = new Doc(o.id);
  d.title = typeof o.title === 'string' ? o.title : 'Tài liệu';
  d.created = Number(o.created) || Date.now();
  d.modified = Number(o.modified) || d.created;
  d.draft = !!o.draft;
  if (o.header && typeof o.header === 'object') {
    const hd = { text: String(o.header.text || ''), pageNum: !!o.header.num };
    if (!Edits.headerEmpty(hd)) d.header = hd;
  }
  for (const po of Array.isArray(o.pages) ? o.pages : []) {
    if (!po || typeof po.id !== 'string') continue;
    const p = newPage();
    p.id = po.id;
    p.src = typeof po.src === 'string' ? po.src : null;
    p.srcW = Number(po.w) | 0;
    p.srcH = Number(po.h) | 0;
    if (Array.isArray(po.quad) && po.quad.length === 8) p.quad = po.quad.map((v) => (Number.isFinite(v) ? Math.fround(v) : 0));
    p.auto = po.auto !== false;
    p.focal = Number.isFinite(po.focal) ? po.focal : -1;
    p.rot = (((Number(po.rot) | 0) % 360) + 360) % 360;
    p.filter = Number.isInteger(po.filter) ? po.filter : Filter.MAGIC;
    p.warp = typeof po.warp === 'string' ? po.warp : null;
    p.out = typeof po.out === 'string' ? po.out : null;
    p.ver = Number(po.ver) || 0;
    p.erase = Edits.canonErase(po.erase);
    p.marks = Edits.canonMarks(po.marks);
    p.hdr = typeof po.hdr === 'string' ? po.hdr : null;
    p.finger = Number(po.finger) | 0;
    p.fingerKey = typeof po.fingerKey === 'string' ? po.fingerKey : null;
    p.fingerOff = !!po.fingerOff;
    d.pages.push(p);
  }
  return d;
}

function toJson(d) {
  const o = { id: d.id, title: d.title, created: d.created, modified: d.modified, draft: d.draft };
  if (!Edits.headerEmpty(d.header)) o.header = { text: d.header.text || '', num: !!d.header.pageNum };
  o.pages = d.pages.map((p) => {
    const po = { id: p.id, src: p.src, w: p.srcW, h: p.srcH };
    if (p.quad) po.quad = p.quad.map((v) => (Number.isFinite(v) ? v : 0));
    po.auto = p.auto;
    po.focal = Number.isFinite(p.focal) ? p.focal : -1;
    po.rot = p.rot;
    po.filter = p.filter;
    if (p.warp != null) po.warp = p.warp;
    if (p.out != null) po.out = p.out;
    po.ver = p.ver;
    if (p.erase != null) po.erase = JSON.parse(p.erase);
    if (p.marks != null) po.marks = JSON.parse(p.marks);
    if (p.hdr != null) po.hdr = p.hdr;
    if (p.finger) po.finger = p.finger;
    if (p.fingerKey != null) po.fingerKey = p.fingerKey;
    if (p.fingerOff) po.fingerOff = true;
    return po;
  });
  return o;
}

/**
 * Điền tiêu đề trang (kèm số trang) cho từng trang theo Doc.header. Gọi mỗi lần lưu nên khi thêm / xoá trang số trang tự
 * đổi; trang nào đổi tiêu đề thì tên ảnh kết quả đổi theo và được xử lý lại.
 */
export function syncHeader(d) {
  const n = d.pages.length;
  for (let i = 0; i < n; i++) d.pages[i].hdr = d.header ? Edits.headerResolve(d.header, i, n) : null;
}

// ---------------------------------------------------------------- tài liệu

/** Tài liệu đang được các màn hình sử dụng. */
const OPEN = new Map();

// Ứng dụng có thể mở ở nhiều thẻ / cửa sổ cùng lúc. Mỗi tài liệu đang mở giữ một khoá Web Locks (dùng chung), để thẻ
// khác lúc khởi động không coi bản nháp đang quét dở ở thẻ này là "bị bỏ dở" mà khôi phục / dọn đi.
const LOCK = 'qtl-doc-';
const held = new Map();

function hold(id) {
  if (held.has(id) || !navigator.locks || !navigator.locks.request) return;
  let free;
  const until = new Promise((r) => {
    free = r;
  });
  held.set(id, free);
  try {
    navigator.locks.request(LOCK + id, { mode: 'shared' }, () => until).catch(() => {});
  } catch (e) { /* không hỗ trợ */ }
}

function unhold(id) {
  const free = held.get(id);
  if (free) {
    held.delete(id);
    free();
  }
}

/** Id các tài liệu đang mở ở bất kỳ thẻ nào của ứng dụng. */
async function heldIds() {
  const out = new Set();
  try {
    if (navigator.locks && navigator.locks.query) {
      const q = await navigator.locks.query();
      for (const l of q.held || []) if (l.name && l.name.startsWith(LOCK)) out.add(l.name.slice(LOCK.length));
    }
  } catch (e) { /* không hỗ trợ */ }
  return out;
}

export async function create(draft) {
  const d = new Doc(newId('d'));
  d.created = d.modified = Date.now();
  d.title = newTitle(d.created);
  d.draft = !!draft;
  OPEN.set(d.id, d);
  hold(d.id);
  await save(d);
  return d;
}

/** Mở tài liệu để dùng trong màn hình: nếu tài liệu đang được màn hình khác dùng thì trả về chính đối tượng đó. */
export async function openDoc(id) {
  if (!id) return null;
  const cur = OPEN.get(id);
  if (cur && !cur.deleted) return cur;
  const d = await load(id);
  // trong lúc chờ đọc, màn hình khác có thể đã mở xong: dùng chung đối tượng của nó
  const now = OPEN.get(id);
  if (now && !now.deleted) return now;
  if (d) {
    OPEN.set(id, d);
    hold(id);
  } else {
    OPEN.delete(id);
  }
  return d;
}

export function isOpen(id) {
  const d = OPEN.get(id);
  return !!d && !d.deleted;
}

/** Nhả tài liệu khi không còn màn hình nào dùng (để bản nháp bỏ dở lần sau được khôi phục từ nơi lưu). */
export function release(d) {
  if (d && OPEN.get(d.id) === d && d.listeners.size === 0 && d.jobs === 0) {
    OPEN.delete(d.id);
    unhold(d.id);
  }
}

async function load(id) {
  try {
    const o = await work('docs', 'readonly', (tx) => req(tx.objectStore('docs').get(id)));
    return o ? fromJson(o) : null;
  } catch (e) {
    return null;
  }
}

/** Lưu tài liệu. Các lần lưu của cùng một tài liệu chạy lần lượt; tài liệu đã xoá thì bỏ qua. */
export function save(d) {
  if (!d || d.deleted) return Promise.resolve();
  syncHeader(d);
  const run = async () => {
    if (d.deleted) return;
    const o = toJson(d);
    await work('docs', 'readwrite', (tx) => {
      tx.objectStore('docs').put(o);
      return done(tx);
    });
  };
  d.saving = d.saving.then(run, run);
  return d.saving;
}

/** Danh sách tài liệu đã lưu (không gồm bản nháp), mới nhất trước. Tài liệu đang mở trả về đối tượng dùng chung. */
export async function list() {
  const all = await work('docs', 'readonly', (tx) => req(tx.objectStore('docs').getAll()));
  const out = [];
  for (const o of all) {
    const open = OPEN.get(o.id);
    const d = open && !open.deleted ? open : fromJson(o);
    if (!d.draft && d.pages.length) out.push(d);
  }
  out.sort((a, b) => b.modified - a.modified);
  return out;
}

function fileRange(id) {
  return IDBKeyRange.bound(id + '/', id + '/\uffff');
}

/** Đổi tên tài liệu. Không ghi được thì trả lại tên cũ rồi ném lỗi: đối tượng Doc dùng chung cho mọi màn hình. */
export async function rename(d, title) {
  const { title: old, modified } = d;
  d.title = title;
  d.modified = Date.now();
  try {
    await save(d);
  } catch (e) {
    d.title = old;
    d.modified = modified;
    throw e;
  }
}

/** Đặt (null: gỡ) tiêu đề trang. Ném lỗi khi không lưu được; tài liệu khi đó giữ tiêu đề cũ. */
export async function setHeader(d, header) {
  const { header: old, modified } = d;
  d.header = header;
  d.modified = Date.now();
  try {
    await save(d); // điền lại tiêu đề từng trang
  } catch (e) {
    d.header = old;
    d.modified = modified;
    syncHeader(d);
    throw e;
  }
}

/** Xoá tài liệu cùng mọi file. Ném lỗi khi không xoá được; tài liệu khi đó còn nguyên và vẫn lưu tiếp được. */
export async function deleteDoc(d) {
  if (!d) return;
  d.deleted = true;
  const shared = OPEN.get(d.id);
  if (shared) shared.deleted = true;
  OPEN.delete(d.id);
  unhold(d.id);
  // chờ lần lưu đang chạy xong rồi mới xoá, để nó không ghi lại tài liệu
  try {
    await d.saving;
  } catch (e) { /* lần lưu lỗi: vẫn xoá */ }
  try {
    await work(['docs', 'files'], 'readwrite', (tx) => {
      tx.objectStore('docs').delete(d.id);
      tx.objectStore('files').delete(fileRange(d.id));
      return done(tx);
    });
  } catch (e) {
    // tài liệu vẫn còn trong kho: để nguyên dấu "đã xoá" thì mọi lần lưu về sau bị bỏ qua mà không ai biết
    d.deleted = false;
    if (shared) {
      shared.deleted = false;
      if (!OPEN.has(d.id)) OPEN.set(d.id, shared);
      hold(d.id);
    }
    throw e;
  }
  d.emit({ type: 'deleted' });
}

// ---------------------------------------------------------------- file của tài liệu

export async function putFile(d, name, blob) {
  if (d.deleted) return;
  // đọc dữ liệu TRƯỚC khi mở giao dịch: giao dịch IndexedDB tự đóng khi phải chờ việc khác
  const rec = await pack(blob);
  if (d.deleted) return;
  await work('files', 'readwrite', (tx) => {
    tx.objectStore('files').put(rec, d.key(name));
    return done(tx);
  });
}

/** Blob của file, hoặc null. */
export async function getFile(d, name) {
  if (!name) return null;
  return unpack(await work('files', 'readonly', (tx) => req(tx.objectStore('files').get(d.key(name)))));
}

export async function hasFile(d, name) {
  if (!name) return false;
  const n = await work('files', 'readonly', (tx) => req(tx.objectStore('files').count(d.key(name))));
  return n > 0;
}

export async function deleteFiles(d, names) {
  const list = names.filter(Boolean);
  if (!list.length) return;
  await work('files', 'readwrite', (tx) => {
    for (const n of list) tx.objectStore('files').delete(d.key(n));
    return done(tx);
  });
}

export async function listFiles(d) {
  const keys = await work('files', 'readonly', (tx) => req(tx.objectStore('files').getAllKeys(fileRange(d.id))));
  return keys.map((k) => String(k).slice(d.id.length + 1));
}

/** Tên ảnh nhỏ (xem trong danh sách) của một ảnh kết quả. */
export function thumbName(out) {
  return out ? 't' + out : null;
}

/** Các file đang được tham chiếu. */
export function referenced(d) {
  const keep = new Set();
  for (const p of d.pages) {
    if (p.src) keep.add(p.src);
    if (p.warp) keep.add(p.warp);
    if (p.out) {
      keep.add(p.out);
      keep.add(thumbName(p.out));
    }
    for (const m of Edits.marksFromJson(p.marks)) if (m.type === Edits.Mark.SIGN && m.file) keep.add(m.file);
  }
  return keep;
}

/** Xoá ảnh nắn phẳng / ảnh kết quả / ảnh nhỏ không còn được tham chiếu (gọi khi không còn việc xử lý đang chờ). */
export async function gc(d) {
  if (d.deleted) return;
  const keep = referenced(d);
  const names = await listFiles(d);
  const drop = names.filter((n) => !keep.has(n) && (n.startsWith('w_') || n.startsWith('o_') || n.startsWith('to_')));
  await deleteFiles(d, drop);
}

// ---------------------------------------------------------------- trang

/** Thêm trang mới từ ảnh gốc đã chuẩn hoá (Blob JPEG). */
export async function addPage(d, blob, size, quad, auto, focal, at) {
  const p = newPage();
  p.id = newId('p');
  p.src = p.id + '_src.jpg';
  await putFile(d, p.src, blob);
  p.srcW = size[0];
  p.srcH = size[1];
  p.quad = quad;
  p.auto = auto;
  p.focal = focal;
  if (Number.isInteger(at) && at >= 0 && at <= d.pages.length) d.pages.splice(at, 0, p);
  else d.pages.push(p);
  d.modified = Date.now();
  return p;
}

/** Thay ảnh gốc của trang (chụp lại). */
export async function replaceSource(d, p, blob, size, quad, auto, focal) {
  // ghi ảnh mới xong mới xoá ảnh cũ: nếu ghi lỗi (hết dung lượng) thì trang cũ vẫn còn nguyên
  const newSrc = newId('s') + '_src.jpg';
  await putFile(d, newSrc, blob);
  const before = { ...p };
  const { modified } = d;
  const old = [p.src, p.warp, p.out, thumbName(p.out)];
  p.src = newSrc;
  p.srcW = size[0];
  p.srcH = size[1];
  p.quad = quad;
  p.auto = auto;
  p.focal = focal;
  p.rot = 0;
  p.warp = null;
  p.out = null;
  p.ver++;
  // nét xoá / đánh dấu thuộc về ảnh cũ
  clearEdits(p);
  d.modified = Date.now();
  // lưu danh sách trang TRƯỚC khi xoá file: đóng ứng dụng / lưu lỗi giữa hai bước chỉ thừa file (dọn lúc khởi động),
  // không để lại trang trỏ tới ảnh gốc đã mất
  try {
    await save(d);
  } catch (e) {
    // kho vẫn giữ trang cũ: trả trang đang mở về như cũ, nếu không thì lần lưu sau ghi ảnh mới đè lên dù đã báo lỗi
    Object.assign(p, before);
    d.modified = modified;
    await deleteFiles(d, [newSrc]).catch(() => {});
    throw e;
  }
  await deleteFiles(d, old).catch(() => {}); // đã thay xong; file thừa được dọn lúc khởi động
}

/** Xoá một trang. Ném lỗi khi không lưu được; trang khi đó vẫn ở nguyên chỗ cũ trong tài liệu. */
export async function removePage(d, p) {
  const i = d.pages.indexOf(p);
  const { modified } = d;
  if (i >= 0) d.pages.splice(i, 1);
  d.modified = Date.now();
  try {
    await save(d); // trước khi xoá file, như replaceSource
  } catch (e) {
    if (i >= 0) d.pages.splice(Math.min(i, d.pages.length), 0, p);
    d.modified = modified;
    syncHeader(d);
    throw e;
  }
  await deleteFiles(d, [p.src, p.warp, p.out, thumbName(p.out)]).catch(() => {});
}

// ---------------------------------------------------------------- bản nháp bỏ dở

/**
 * Dọn file không trang nào dùng (ảnh gốc ghi xong mà ứng dụng bị đóng trước khi lưu danh sách trang, ảnh cũ của trang vừa
 * thay / xoá, chữ ký đã bỏ). CHỈ chạy lúc khởi động, cho tài liệu không mở ở thẻ nào: ảnh vừa ghi, chữ ký vừa chọn của
 * tài liệu đang mở chưa nằm trong danh sách trang nên trông y như file thừa.
 */
async function sweep(keys, used) {
  if (!(navigator.locks && navigator.locks.query)) return; // không biết thẻ khác đang mở gì: không dọn
  const drop = keys.filter((k) => {
    const t = String(k);
    const i = t.indexOf('/');
    const u = used.get(t.slice(0, i));
    return u && !u.has(t.slice(i + 1));
  });
  if (!drop.length) return;
  await work('files', 'readwrite', (tx) => {
    for (const k of drop) tx.objectStore('files').delete(k);
    return done(tx);
  });
}

/**
 * Dọn rác và khôi phục: bản nháp / tài liệu KHÔNG có trang nào và đã cũ bị xoá; bản nháp còn trang nhưng không màn hình
 * nào đang dùng (ứng dụng bị đóng giữa lúc quét) được đưa trở lại danh sách. Trả về số tài liệu đã khôi phục.
 */
export async function recoverDrafts(olderThanMs = 0) {
  // đọc danh sách file TRƯỚC danh sách tài liệu: file ghi thêm sau đó không nằm trong danh sách nên không bị dọn nhầm
  const keys = await work('files', 'readonly', (tx) => req(tx.objectStore('files').getAllKeys()));
  const all = await work('docs', 'readonly', (tx) => req(tx.objectStore('docs').getAll()));
  const now = Date.now();
  const busy = await heldIds();
  const used = new Map();
  let n = 0;
  for (const o of all) {
    if (isOpen(o.id) || busy.has(o.id)) continue;
    const d = fromJson(o);
    if (!d.pages.length) {
      if (now - d.modified > (d.draft ? olderThanMs : 3600 * 1000)) await deleteDoc(d);
      continue;
    }
    if (d.draft) {
      // bỏ trang mất ảnh gốc (không thể xử lý lại)
      for (let i = d.pages.length - 1; i >= 0; i--) {
        const p = d.pages[i];
        if (!p.src || !(await hasFile(d, p.src))) d.pages.splice(i, 1);
      }
      if (!d.pages.length) {
        await deleteDoc(d);
        continue;
      }
      d.draft = false;
      await save(d);
      n++;
    }
    used.set(o.id, referenced(d));
  }
  await sweep(keys, used).catch((e) => console.warn('Chưa dọn được file thừa', e));
  return n;
}

// ---------------------------------------------------------------- chữ ký đã lưu

/** Các chữ ký đã lưu, mới nhất trước: [{name, blob, time}]. */
export async function signList() {
  const all = await work('signs', 'readonly', (tx) => req(tx.objectStore('signs').getAll()));
  return all.map((s) => s && { name: s.name, time: s.time, blob: unpack(s.blob || s) })
    .filter((s) => s && s.blob).sort((a, b) => b.time - a.time);
}

export async function signAdd(blob) {
  const name = 's' + Date.now().toString(36) + '.png';
  const time = Date.now();
  const rec = await pack(blob);
  await work('signs', 'readwrite', (tx) => {
    tx.objectStore('signs').put({ name, time, type: rec.type, data: rec.data });
    return done(tx);
  });
  return { name, time, blob };
}

export async function signDelete(name) {
  await work('signs', 'readwrite', (tx) => {
    tx.objectStore('signs').delete(name);
    return done(tx);
  });
}

// ---------------------------------------------------------------- cài đặt

export async function kvGet(key, def) {
  try {
    const v = await work('kv', 'readonly', (tx) => req(tx.objectStore('kv').get(key)));
    return v === undefined ? def : v;
  } catch (e) {
    return def;
  }
}

export async function kvSet(key, value) {
  await work('kv', 'readwrite', (tx) => {
    tx.objectStore('kv').put(value, key);
    return done(tx);
  });
}

/** Xin trình duyệt giữ dữ liệu lâu dài (không tự xoá khi máy gần đầy). */
export async function persist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* không hỗ trợ */ }
  return false;
}

/** {usage, quota} theo byte, hoặc null. */
export async function estimate() {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch (e) { /* không hỗ trợ */ }
  return null;
}
