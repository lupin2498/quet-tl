// Bộ nhận dạng chữ của bản web: Tesseract.js (lõi Tesseract biên dịch sang WebAssembly) với mô hình tiếng Việt, chạy hoàn
// toàn trên máy trong một worker riêng. Mọi file của nó nằm trong bộ cài (vendor/tesseract/, do web/build.sh chép từ gói
// npm đã ghim phiên bản): mặc định thư viện tải lõi + mô hình từ CDN, ở đây mọi đường dẫn đều trỏ về chính ứng dụng nên
// không có yêu cầu mạng nào ra ngoài và dùng được khi ngoại tuyến.
import { wordsFromTesseract, mergeWords } from './ocrwords.js';

const BASE = new URL('../vendor/tesseract/', import.meta.url).href;

/** WebAssembly SIMD (Chrome 91+, Firefox 89+, Safari 16.4+): lõi nhanh hơn ~2 lần; thiếu thì dùng lõi thường. */
export function hasSimd() {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch (e) {
    return false;
  }
}

/** File lõi Tesseract hợp với máy này (service worker lưu sẵn đúng file đó — xem sw.js). */
export function coreFile() {
  return hasSimd() ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js';
}

let lib = null;

async function library() {
  if (!lib) lib = (await import('../vendor/tesseract/tesseract.esm.min.js')).default;
  return lib;
}

/** Bộ nhận dạng bị đóng (người dùng bấm Huỷ) giữa lúc đang đọc một ảnh. */
export class Closed extends Error {
  constructor() {
    super('bộ nhận dạng đã đóng');
    this.name = 'Closed';
  }
}

/** Có dùng được bộ nhận dạng trên máy này không (cần WebAssembly + Worker). */
export function supported() {
  return typeof WebAssembly === 'object' && typeof Worker === 'function';
}

/**
 * Mở bộ nhận dạng. Trả về {recognize(rgba, w, h, kx, ky), close()}; ném lỗi nếu không nạp được (thiếu file, hết bộ nhớ...)
 * — nơi gọi đưa các trang vào Word dưới dạng ảnh.
 *
 * Worker của Tesseract hỏng ở một trang (hết bộ nhớ, trình duyệt thu hồi) thì chỉ trang đó không có chữ: lần gọi sau mở
 * worker mới.
 */
export async function create() {
  if (!supported()) throw new Error('trình duyệt không hỗ trợ WebAssembly');
  let closed = false;
  // Tesseract.js không kết thúc lời hứa của việc đang chạy khi worker bị dừng (terminate) hay tự chết: mọi lời gọi đang
  // chờ phải đua với "đã đóng" (và "worker chết", xem open) để nơi gọi không treo mãi
  let stop = null;
  const stopped = new Promise((resolve, reject) => {
    stop = () => reject(new Closed());
  });
  stopped.catch(() => {});
  let engine = await open(stopped);
  const ready = async () => {
    if (closed) throw new Closed();
    if (!engine.broken()) return engine;
    await engine.end();
    const opening = open(stopped);
    try {
      engine = await Promise.race([opening, stopped]);
    } catch (e) {
      opening.then((x) => x.end(), () => {}); // mở xong sau khi đã huỷ: đóng lại ngay
      throw e;
    }
    return engine;
  };
  return {
    /**
     * Nhận dạng ảnh RGBA (ArrayBuffer / Uint8Array, w x h). kx, ky: hệ số quy khung các từ về ảnh phân tích.
     * Trả về {texts, boxes, lines, confs} (xem ocrwords.js).
     *
     * sparse = false: cả trang, Tesseract tự phân tích bố cục (AUTO). sparse = true: ảnh của lượt nhận dạng lại, chỉ còn
     * các cụm mực rời rạc (chữ trong ô bảng, chữ viết tay) — ở chế độ tự phân tích các cụm một hai ký tự bị coi là nhiễu
     * và bỏ qua, nên đọc hai lần rồi gộp: "chữ rời" (SPARSE_TEXT) trước, thêm các từ mà chế độ "một khối chữ"
     * (SINGLE_BLOCK: đọc theo hàng ngang, lấy được các ô chỉ có một chữ số) tìm ra ở chỗ lượt trước bỏ trống. Đo trên
     * các trang có đáp án (web/tests/core/ocr_pages.mjs): gộp hai chế độ đúng hơn từng chế độ riêng.
     */
    async recognize(rgba, w, h, kx = 1, ky = 1, sparse = false) {
      const { run, PSM } = await ready();
      const image = ppm(rgba, w, h);
      if (!sparse) return run(image, PSM.AUTO, kx, ky);
      const a = await run(image, PSM.SPARSE_TEXT, kx, ky);
      if (closed) return a;
      return mergeWords(a, await run(image, PSM.SINGLE_BLOCK, kx, ky));
    },
    async close() {
      if (closed) return;
      closed = true;
      stop();
      await engine.end();
    },
  };
}

/** Một worker Tesseract đã nạp mô hình: {PSM, run(image, mode, kx, ky), broken(), end()}. */
async function open(stopped) {
  const T = await library();
  let broken = false;
  let die = null;
  const died = new Promise((resolve, reject) => {
    die = reject;
  });
  died.catch(() => {});
  const worker = await T.createWorker('vie', T.OEM.LSTM_ONLY, {
    workerPath: BASE + 'worker.min.js',
    corePath: BASE + coreFile(),
    langPath: BASE,
    workerBlobURL: false,
    gzip: true,
    cacheMethod: 'none',
    // không có hàm này thì Tesseract.js ném lỗi ngay trong onmessage; việc bị từ chối vẫn tới `live` qua lời hứa của nó
    errorHandler: () => {},
  });
  // sau khi nạp xong, Tesseract.js không còn báo lỗi không ai bắt của worker cho ai
  worker.worker.addEventListener('error', (ev) => {
    broken = true;
    die(new Error('bộ nhận dạng chữ bị dừng giữa chừng: ' + ((ev && ev.message) || 'không rõ lý do')));
  });
  let psm = null;
  const live = async (p) => {
    try {
      return await Promise.race([p, stopped, died]);
    } catch (e) {
      if (e instanceof Closed) throw e;
      broken = true; // lõi WebAssembly dừng vì lỗi thì không tin được nữa
      throw e instanceof Error ? e : new Error(String((e && e.message) || e));
    }
  };
  const setMode = async (want) => {
    if (psm === want) return;
    await live(worker.setParameters({ tessedit_pageseg_mode: want }));
    psm = want;
  };
  const end = async () => {
    try {
      await worker.terminate();
    } catch (e) { /* worker đã dừng */ }
  };
  const run = async (image, mode, kx, ky) => {
    await setMode(mode);
    const { data } = await live(worker.recognize(image, {}, { blocks: true }));
    return wordsFromTesseract(data, kx, ky, image);
  };
  try {
    await setMode(T.PSM.AUTO);
  } catch (e) {
    await end();
    throw e;
  }
  return { PSM: T.PSM, run, broken: () => broken, end };
}

/**
 * Ảnh RGBA -> file PNM (P6) trong bộ nhớ: định dạng Leptonica đọc trực tiếp, không mất thời gian nén / giải nén PNG và
 * không qua nén JPEG lần nữa.
 */
export function ppm(rgba, w, h) {
  const src = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? rgba : new Uint8Array(rgba);
  const head = 'P6\n' + w + ' ' + h + '\n255\n';
  const out = new Uint8Array(head.length + w * h * 3);
  for (let i = 0; i < head.length; i++) out[i] = head.charCodeAt(i);
  let o = head.length;
  for (let i = 0, n = w * h * 4; i < n; i += 4) {
    out[o++] = src[i];
    out[o++] = src[i + 1];
    out[o++] = src[i + 2];
  }
  return out;
}
