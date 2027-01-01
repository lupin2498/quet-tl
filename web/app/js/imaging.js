// Giải mã / mã hoá ảnh và thao tác canvas trên luồng chính (tương ứng ImageUtil.java). Thuật toán trên điểm ảnh chạy
// trong Web Worker (js/worker.js); ở đây chỉ có những việc mà trình duyệt làm sẵn: đọc JPEG, thu phóng, xoay, ghi JPEG.

export const MAX_SRC = 4096;
/** A4 ở 300 dpi. */
export const MAX_OUT = 3508;
export const DETECT_DIM = 1024;
export const PREVIEW_MAX = 1500;
/** Giới hạn diện tích canvas của Safari trên iOS (16,7 triệu điểm ảnh). */
const MAX_AREA = 16777216;

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Trả bộ nhớ của canvas ngay (Safari giới hạn tổng bộ nhớ canvas; chờ bộ dọn rác thì có thể không kịp). */
export function release(canvas) {
  if (canvas && 'width' in canvas && canvas.tagName === 'CANVAS') {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export function ctx2d(canvas, readback) {
  const ctx = canvas.getContext('2d', readback ? { willReadFrequently: true } : undefined);
  if (!ctx) throw new Error('thiếu bộ nhớ');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

/**
 * Giải mã ảnh bằng thẻ <img>: hướng EXIF được áp như khi trình duyệt hiển thị ảnh (kích thước trả về là kích thước sau
 * khi xoay). Dùng cho ảnh người dùng đưa vào. Lỗi nếu trình duyệt không đọc được định dạng.
 */
export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) reject(new Error('Không đọc được ảnh'));
      else resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không đọc được ảnh'));
    };
    img.src = url;
  });
}

/** Giải mã ảnh do chính ứng dụng ghi ra (JPEG / PNG không có EXIF): nhanh hơn, ngoài luồng chính khi trình duyệt hỗ trợ. */
export async function decode(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch (e) { /* thử cách kia */ }
  }
  return loadImage(blob);
}

export function sizeOf(img) {
  return [img.naturalWidth || img.width, img.naturalHeight || img.height];
}

export function closeImage(img) {
  if (img && typeof img.close === 'function') img.close();
}

/** Kích thước sau khi thu cho cạnh dài không quá maxLong (không phóng to) và diện tích không quá giới hạn canvas. */
export function fitSize(w, h, maxLong) {
  let k = Math.min(1, maxLong / Math.max(w, h));
  if (w * k * h * k > MAX_AREA) k = Math.sqrt(MAX_AREA / (w * h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** Vẽ ảnh lên canvas mới, cạnh dài không quá maxLong. readback: canvas sẽ được đọc điểm ảnh. */
export function drawScaled(img, maxLong, readback) {
  const [w, h] = sizeOf(img);
  const [cw, ch] = fitSize(w, h, maxLong);
  const c = makeCanvas(cw, ch);
  const ctx = ctx2d(c, readback);
  // ảnh có nền trong suốt (PNG): nền trắng như tờ giấy
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(img, 0, 0, cw, ch);
  return c;
}

/** Điểm ảnh RGBA của canvas: {buf: ArrayBuffer, w, h}. */
export function pixels(canvas) {
  const ctx = ctx2d(canvas, true);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { buf: d.data.buffer, w: canvas.width, h: canvas.height };
}

/** Canvas từ điểm ảnh RGBA (canvas này thường được đọc điểm ảnh lại hoặc mã hoá, không cần tăng tốc đồ hoạ). */
export function fromPixels(buf, w, h) {
  const c = makeCanvas(w, h);
  ctx2d(c, true).putImageData(new ImageData(new Uint8ClampedArray(buf), w, h), 0, 0);
  return c;
}

export function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => {
        if (b && b.size > 0) resolve(b);
        else reject(new Error('thiếu bộ nhớ'));
      }, type, quality);
    } catch (e) {
      reject(e);
    }
  });
}

export function toJpeg(canvas, quality) {
  return toBlob(canvas, 'image/jpeg', quality);
}

/** Xoay canvas một góc bội số 90 độ theo chiều kim đồng hồ; trả về canvas mới (hoặc chính nó nếu góc 0). */
export function rotate(canvas, deg) {
  const r = ((deg % 360) + 360) % 360;
  if (r === 0) return canvas;
  const w = canvas.width, h = canvas.height;
  const out = r === 180 ? makeCanvas(w, h) : makeCanvas(h, w);
  const ctx = ctx2d(out);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.drawImage(canvas, -w / 2, -h / 2);
  return out;
}

/** Bản thu nhỏ của canvas (cạnh dài không quá maxLong); trả về chính nó nếu đã đủ nhỏ. */
export function shrink(canvas, maxLong, readback) {
  if (Math.max(canvas.width, canvas.height) <= maxLong) return canvas;
  return drawScaled(canvas, maxLong, readback);
}

/**
 * Chuẩn hoá ảnh người dùng đưa vào thành ảnh gốc của trang: áp hướng EXIF, cạnh dài không quá MAX_SRC, ghi JPEG.
 * Trả về {blob, w, h, canvas} (canvas để dùng tiếp cho bước tìm mép; người gọi tự release).
 */
export async function normalizeSource(file) {
  const img = await loadImage(file);
  const canvas = drawScaled(img, MAX_SRC, true);
  const blob = await toJpeg(canvas, 0.92);
  return { blob, w: canvas.width, h: canvas.height, canvas };
}

/** Quản lý các URL blob của một màn hình: tạo theo khoá, thu hồi khi không dùng nữa. */
export class Urls {
  constructor() {
    this.map = new Map();
  }

  /** URL cho blob theo khoá (khoá đổi khi nội dung đổi, vd. tên ảnh kết quả). */
  get(key, blob) {
    let u = this.map.get(key);
    if (!u) {
      u = URL.createObjectURL(blob);
      this.map.set(key, u);
    }
    return u;
  }

  has(key) {
    return this.map.has(key);
  }

  peek(key) {
    return this.map.get(key) || null;
  }

  /** Bỏ một URL (nội dung của file cùng tên vừa được dựng lại). */
  drop(key) {
    const u = this.map.get(key);
    if (u) URL.revokeObjectURL(u);
    this.map.delete(key);
  }

  /** Thu hồi mọi URL có khoá không nằm trong tập keep. */
  retain(keep) {
    for (const [k, u] of this.map) {
      if (!keep.has(k)) {
        URL.revokeObjectURL(u);
        this.map.delete(k);
      }
    }
  }

  clear() {
    for (const u of this.map.values()) URL.revokeObjectURL(u);
    this.map.clear();
  }
}
