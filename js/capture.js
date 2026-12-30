// Lấy ảnh từ máy ảnh / thư viện ảnh của thiết bị qua bộ chọn file của trình duyệt.
// Trên điện thoại, capture = true mở thẳng ứng dụng máy ảnh của hệ thống (ảnh đủ độ phân giải, lấy nét / HDR của máy).

import { reserveBack } from './ui.js';

let active = null;

/**
 * Mở bộ chọn ảnh. Phải gọi trong lúc xử lý một cú bấm của người dùng. Trả về Promise<File[]> (rỗng nếu người dùng huỷ).
 * opts: {capture: mở máy ảnh, multiple: chọn nhiều ảnh}.
 */
export function pickImages(opts = {}) {
  // lần chọn trước chưa xong (trình duyệt không báo huỷ): bỏ
  if (active) {
    active.input.remove();
    active.slot.release();
    active.resolve([]);
    active = null;
  }
  // bộ chọn có thể mở rất lâu và trình duyệt không tính việc chọn ảnh là thao tác: giữ sẵn mục lịch sử cho màn hình sẽ
  // mở ra sau đó, ngay lúc này — đang trong cú chạm của người dùng (xem reserveBack)
  const slot = reserveBack();
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (opts.capture) input.setAttribute('capture', 'environment');
    if (opts.multiple) input.multiple = true;
    input.hidden = true;
    input.setAttribute('aria-hidden', 'true');
    input.dataset.role = opts.capture ? 'camera' : 'gallery';
    const me = { input, resolve, slot };
    const finish = (files) => {
      if (active === me) active = null;
      input.remove();
      slot.release();
      resolve(files);
    };
    input.addEventListener('change', () => finish(Array.from(input.files || [])));
    input.addEventListener('cancel', () => finish([]));
    // Safari trên iOS chỉ mở bộ chọn khi thẻ input nằm trong trang
    document.body.appendChild(input);
    active = me;
    input.click();
  });
}

/** Các file ảnh trong một lần kéo thả / dán. */
export function imageFiles(dataTransfer) {
  const out = [];
  if (!dataTransfer) return out;
  for (const f of Array.from(dataTransfer.files || [])) {
    if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name)) out.push(f);
  }
  return out;
}
