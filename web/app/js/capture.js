// Lấy ảnh từ máy ảnh / thư viện ảnh của thiết bị qua bộ chọn file của trình duyệt.
// Trên điện thoại, capture = true mở thẳng ứng dụng máy ảnh của hệ thống (ảnh đủ độ phân giải, lấy nét / HDR của máy).

let active = null;

/**
 * Mở bộ chọn ảnh. Phải gọi trong lúc xử lý một cú bấm của người dùng. Trả về Promise<File[]> (rỗng nếu người dùng huỷ).
 * opts: {capture: mở máy ảnh, multiple: chọn nhiều ảnh}.
 */
export function pickImages(opts = {}) {
  // lần chọn trước chưa xong (trình duyệt không báo huỷ): bỏ
  if (active) {
    active.input.remove();
    active.resolve([]);
    active = null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (opts.capture) input.setAttribute('capture', 'environment');
    if (opts.multiple) input.multiple = true;
    input.hidden = true;
    input.setAttribute('aria-hidden', 'true');
    input.dataset.role = opts.capture ? 'camera' : 'gallery';
    const me = { input, resolve };
    const finish = (files) => {
      if (active === me) active = null;
      input.remove();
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
