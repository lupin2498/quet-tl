// Xuất tài liệu: PDF, ảnh JPG, Word — chia sẻ qua bảng chia sẻ của hệ thống (Web Share) hoặc lưu vào máy (tải về).
// Tương ứng Exporter.java. File được tạo hoàn toàn trên máy; "chia sẻ" là trao file cho ứng dụng người dùng chọn.
import { CoreWorker, Cancelled } from './core.js';
import * as Store from './store.js';
import * as Processor from './processor.js';
import { h, button, modal, progress, toast, msg, fileName, nextFrame, isIos } from './ui.js';

export const SIZE_A4 = 0, SIZE_LETTER = 1, SIZE_FIT = 2;
export const SIZE_NAMES = ['A4 (210 × 297 mm)', 'Letter (216 × 279 mm)', 'Theo kích thước ảnh'];
export const SIZE_SHORT = ['A4', 'Letter', 'Theo ảnh'];

/** Worker cho việc xuất file (PDF, Word): tách khỏi worker dựng ảnh trang để huỷ một việc không ảnh hưởng việc kia. */
export const exportCore = new CoreWorker('xuat-file');

export async function sizeMode() {
  const v = await Store.kvGet('pageSize', SIZE_A4);
  return v === SIZE_LETTER || v === SIZE_FIT ? v : SIZE_A4;
}

export function setSizeMode(v) {
  return Store.kvSet('pageSize', v);
}

// ---------------------------------------------------------------- chạy một việc có hộp thoại chờ

let runningTask = false;
let lastDone = 0;
/** Tác vụ ngắn xong trước khi cú chạm thứ hai của một lần chạm đúp tới: bỏ lần gọi mới trong khoảng này. */
const REPEAT_GUARD_MS = 600;

export { Cancelled };

/**
 * Chạy fn({set(text), signal: {cancelled}}) với hộp thoại chờ. Bỏ lần gọi mới khi tác vụ trước chưa xong hoặc vừa xong
 * (chạm đúp không được xuất hai lần). cancellable: có nút Huỷ. Trả về kết quả của fn; undefined nếu bị bỏ / huỷ / lỗi
 * (lỗi đã được báo cho người dùng).
 */
export async function runWithProgress(label, fn, opts = {}) {
  const now = performance.now();
  if (runningTask || now - lastDone < REPEAT_GUARD_MS) return undefined;
  runningTask = true;
  const signal = { cancelled: false, onCancel: null };
  const wait = progress(label, opts.cancellable ? {
    onCancel() {
      signal.cancelled = true;
      if (signal.onCancel) signal.onCancel();
    },
  } : {});
  try {
    await nextFrame();
    const r = await fn({ set: (t) => wait.set(t), signal });
    if (signal.cancelled) return undefined;
    return r;
  } catch (e) {
    if (!(e instanceof Cancelled) && !signal.cancelled) {
      console.error(e);
      toast((opts.errorPrefix || 'Không xuất được') + ': ' + msg(e));
    }
    return undefined;
  } finally {
    wait.close();
    runningTask = false;
    lastDone = performance.now();
  }
}

// ---------------------------------------------------------------- ảnh các trang

/** File ảnh kết quả đúng với tham số hiện tại của trang; null khi chưa có, mất hoặc hỏng trong kho. */
async function pageBlob(doc, p) {
  const b = Processor.isCurrent(p) ? await Store.getFile(doc, p.out) : null;
  if (!b) return null;
  const v = new Uint8Array(await b.slice(0, 3).arrayBuffer());
  return v[0] === 0xff && v[1] === 0xd8 && v[2] === 0xff ? b : null;
}

/** Ảnh kết quả (JPEG) của mọi trang, theo thứ tự. Lỗi nếu còn trang chưa xử lý xong. */
export async function pageBlobs(doc) {
  const out = [];
  for (let i = 0; i < doc.pages.length; i++) {
    const p = doc.pages[i];
    let b = await pageBlob(doc, p);
    if (!b && Processor.isCurrent(p) && (await Processor.remake(doc, p, true))) {
      // dựng lại từ ảnh gốc rồi xuất tiếp, không đưa file hỏng ra ngoài
      await Processor.whenIdle(doc);
      b = await pageBlob(doc, p);
    }
    if (!b) throw new Error('Trang ' + (i + 1) + ' chưa xử lý xong');
    out.push(b);
  }
  if (!out.length) throw new Error('Tài liệu không có trang');
  return out;
}

/** Mọi trang đã có ảnh kết quả đúng với tham số hiện tại chưa. */
export function ready(doc) {
  return doc.pages.length > 0 && doc.pages.every((p) => Processor.isCurrent(p));
}

/** Như ready(), kèm lời nhắn cho người dùng khi chưa xuất được (và giục xử lý các trang còn dở). */
export function checkReady(doc) {
  if (!doc.pages.length) {
    toast('Tài liệu không có trang');
    return false;
  }
  for (let i = 0; i < doc.pages.length; i++) {
    const p = doc.pages[i];
    if (Processor.isCurrent(p)) continue;
    if (Processor.lastError(doc, p)) {
      toast('Trang ' + (i + 1) + ' không xử lý được — hãy mở Sửa để chụp lại hoặc xoá trang này');
    } else {
      Processor.ensureAll(doc);
      toast('Đang xử lý trang, vui lòng đợi giây lát');
    }
    return false;
  }
  return true;
}

export async function makePdf(doc, mode) {
  const blobs = await pageBlobs(doc);
  const jpegs = [];
  for (const b of blobs) jpegs.push(await b.arrayBuffer());
  const out = await exportCore.call('pdf', { jpegs, sizeMode: mode, title: doc.title }, jpegs);
  return new File([out], fileName(doc.title, 'pdf'), { type: 'application/pdf' });
}

export async function makeImages(doc) {
  const blobs = await pageBlobs(doc);
  const base = fileName(doc.title, 'jpg').slice(0, -4);
  return blobs.map((b, i) => new File([b], blobs.length > 1 ? base + '_' + (i + 1) + '.jpg' : base + '.jpg', { type: 'image/jpeg' }));
}

// ---------------------------------------------------------------- trao file cho người dùng

export function canShare(files) {
  try {
    return !!(navigator.share && navigator.canShare && navigator.canShare({ files }));
  } catch (e) {
    return false;
  }
}

/** Tải file về máy (thư mục Tải về của trình duyệt). */
export function download(file) {
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name, hidden: true });
  document.body.appendChild(a);
  a.click();
  a.remove();
  // trình duyệt cần URL còn sống cho tới khi bắt đầu tải
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function downloadAll(files) {
  for (let i = 0; i < files.length; i++) {
    download(files[i]);
    // nhiều file liên tiếp: giãn ra để trình duyệt không bỏ bớt
    if (i + 1 < files.length) await new Promise((r) => setTimeout(r, 350));
  }
}

/** Ghi nhận file xuất gần nhất (kiểm thử tự động đọc lại để kiểm nội dung). */
function remember(kind, files) {
  window.__qtlLastExport = { kind, files, time: Date.now() };
}

/**
 * Chia sẻ file. Bảng chia sẻ chỉ mở được ngay trong lúc xử lý một cú bấm; việc tạo file có thể lâu hơn thời hạn đó, nên
 * khi trình duyệt từ chối (hoặc không hỗ trợ chia sẻ file) thì hiện hộp thoại có nút để người dùng bấm lại.
 */
export async function share(files, title, kind) {
  remember(kind, files);
  if (!canShare(files)) {
    offer(files, title, false);
    return;
  }
  try {
    await navigator.share(title ? { files, title } : { files });
  } catch (e) {
    if (e && e.name === 'AbortError') return; // người dùng đóng bảng chia sẻ
    offer(files, title, true);
  }
}

function offer(files, title, shareable) {
  const what = files.length > 1 ? files.length + ' file' : files[0].name;
  modal((api) => h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Đã tạo file' },
    h('h3', { text: 'Đã tạo ' + what }),
    h('div.body', { text: shareable ? 'Chọn cách nhận file.' : 'Trình duyệt này không chia sẻ trực tiếp được file — hãy lưu vào máy rồi gửi đi.' }),
    h('div.buttons',
      button('Đóng', 'text', () => api.close()),
      button('Lưu vào máy', 'text', () => {
        api.close();
        downloadAll(files);
      }),
      shareable ? button('Chia sẻ', 'text', async () => {
        api.close();
        try {
          await navigator.share(title ? { files, title } : { files });
        } catch (e) {
          if (!e || e.name !== 'AbortError') toast('Không mở được bảng chia sẻ');
        }
      }) : null)));
}

/**
 * "Lưu vào máy". Trên iPhone / iPad không có thư mục "Tải về" cho ứng dụng web như ở máy khác: ảnh phải vào ứng dụng Ảnh,
 * file vào ứng dụng Tệp — cả hai đều nằm trong bảng chia sẻ của hệ thống ("Lưu hình ảnh", "Lưu vào Tệp"), nên ở đó
 * "Lưu" mở bảng chia sẻ (ứng dụng đã cài lên màn hình chính cũng không tải file về theo kiểu trình duyệt được).
 */
export async function save(files, kind, doneText) {
  if (isIos() && canShare(files)) {
    await share(files, '', kind);
    return;
  }
  remember(kind, files);
  await downloadAll(files);
  toast(doneText);
}

// ---------------------------------------------------------------- các lệnh xuất

export async function exportPdf(doc, toShare) {
  if (!checkReady(doc)) return;
  const mode = await sizeMode();
  const file = await runWithProgress('Đang tạo PDF…', () => makePdf(doc, mode), { errorPrefix: 'Không tạo được PDF' });
  if (!file) return;
  if (toShare) await share([file], doc.title, 'pdf');
  else await save([file], 'pdf', 'Đã lưu ' + file.name);
}

export async function exportImages(doc, toShare) {
  if (!checkReady(doc)) return;
  const files = await runWithProgress('Đang chuẩn bị ảnh…', () => makeImages(doc), { errorPrefix: 'Không xuất được ảnh' });
  if (!files) return;
  if (toShare) await share(files, doc.title, 'jpg');
  else await save(files, 'jpg', files.length > 1 ? 'Đã lưu ' + files.length + ' ảnh' : 'Đã lưu ảnh');
}
