// Cầu nối tới lõi thuật toán chạy trong Web Worker (js/worker.js) + bản lõi nạp thẳng trên luồng chính cho các hàm nhẹ
// (tên / tập bộ lọc, kiểm tra tứ giác lồi, dời toạ độ khi cắt lại).
import * as sync from '../core.js';

export { sync };

export const CORE_API = 1;

/** Một worker chạy lõi: gọi tuần tự (worker tự xếp hàng), huỷ việc đang chạy bằng cách dựng lại worker. */
export class CoreWorker {
  constructor(name) {
    this.name = name;
    this.seq = 0;
    this.pending = new Map();
    this.worker = null;
    this.ready = null;
    this.stopReady = null;
    this.onRestart = null;
  }

  start() {
    if (this.worker) return this.ready;
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: this.name });
    this.worker = w;
    this.ready = new Promise((resolve, reject) => {
      // cancelAll() giữa lúc worker đang khởi động: lời gọi đang chờ start() phải được báo huỷ chứ không treo mãi
      this.stopReady = () => reject(new Cancelled());
      const fail = (msg) => {
        if (this.worker !== w) return;
        this.worker = null;
        const err = new Error(msg);
        reject(err);
        for (const p of this.pending.values()) p.reject(err);
        this.pending.clear();
      };
      w.onmessage = (ev) => {
        const m = ev.data;
        if (m && m.ready) {
          if (m.api !== CORE_API) fail('lõi xử lý ảnh không đúng phiên bản — hãy tải lại ứng dụng');
          else resolve();
          return;
        }
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.ok) p.resolve(m.result);
        else p.reject(new Error(m.error));
      };
      w.onerror = (ev) => {
        if (ev && ev.preventDefault) ev.preventDefault();
        try {
          w.terminate();
        } catch (e) { /* đã dừng */ }
        fail('lõi xử lý ảnh gặp lỗi' + (ev && ev.message ? ': ' + ev.message : ''));
      };
      w.onmessageerror = () => fail('lõi xử lý ảnh gặp lỗi (dữ liệu)');
    });
    // lỗi khởi động được báo ở lần gọi kế tiếp
    this.ready.catch(() => {});
    return this.ready;
  }

  /** Gọi một phép của lõi; transfer: các ArrayBuffer chuyển cho worker (không còn dùng được ở đây). */
  async call(op, args, transfer) {
    await this.start();
    const w = this.worker;
    if (!w) throw new Error('lõi xử lý ảnh chưa sẵn sàng');
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject, op });
      try {
        w.postMessage({ id, op, args }, transfer || []);
      } catch (e) {
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  /** Dừng worker (bỏ mọi việc đang chạy / đang chờ — các lời gọi đó báo lỗi Cancelled); lần gọi sau dựng worker mới. */
  cancelAll() {
    const w = this.worker;
    const stop = this.stopReady;
    this.worker = null;
    this.ready = null;
    this.stopReady = null;
    if (stop) stop();
    if (w) {
      try {
        w.terminate();
      } catch (e) { /* đã dừng */ }
    }
    const err = new Cancelled();
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    if (this.onRestart) this.onRestart();
  }

  get busy() {
    return this.pending.size > 0;
  }
}

export class Cancelled extends Error {
  constructor() {
    super('Đã huỷ');
    this.name = 'Cancelled';
  }
}

/**
 * Worker cho ảnh xem trước và các việc ngắn (tìm mép, ảnh mẫu bộ lọc, phiên Xóa thông minh). Việc dài có worker riêng:
 * dựng ảnh kết quả (processor.js), xuất PDF / Word (exporter.js) — để huỷ việc này không làm hỏng việc kia.
 */
export const previewCore = new CoreWorker('xem-truoc');

// ---------------------------------------------------------------- bộ lọc (hàm nhẹ, chạy ngay trên luồng chính)

export const Filter = {
  ORIGINAL: 0, MAGIC: 1, LIGHTEN: 2, GRAY: 3, BW: 4, MAGIC_PRO: 5, DENOISE: 6, NO_SHADOW: 7, NO_HAND: 8, FLATTEN: 9,
  modes: () => Array.from(sync.filterModes()),
  name: (code) => sync.filterName(code),
  toggle: (code, mode) => sync.filterToggle(code, mode),
  has: (code, mode) => sync.filterHas(code, mode),
  isCombo: (code) => sync.filterIsCombo(code),
  members: (code) => Array.from(sync.filterMembers(code)),
  removesFingers: (code) => sync.removesFingers(code),
  movesPixels: (code) => sync.movesPixels(code),
};

export const Geom = {
  isConvex: (q) => sync.isConvex(new Float32Array(q)),
  fullQuad: (w, h) => [0, 0, w, 0, w, h, 0, h],
  /** Dời các điểm chuẩn hoá theo vùng cắt cũ sang vùng cắt mới. */
  remap: (pts, oldQuad, newQuad) => Array.from(sync.remapPts(new Float32Array(pts), new Float32Array(oldQuad), new Float32Array(newQuad))),
  remapScale: (oldQuad, newQuad) => sync.remapScale(new Float32Array(oldQuad), new Float32Array(newQuad)),
};
