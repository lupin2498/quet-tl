// Khung xem một trang: vừa khung, chụm / dang hai ngón phóng tới 6 lần, kéo ảnh khi đang phóng, chạm đúp, lăn chuột.
// Dùng cho màn hình chỉnh sửa (PageStripView của bản Android) và làm nền cho các màn hình vẽ lên trang (PageCanvasView).
import { h } from './ui.js';

export const MAX_ZOOM = 6;
/** Mức phóng khi chạm đúp. */
export const TAP_ZOOM = 2.5;

export class PageView {
  /**
   * opts: {pad, onTap(x, y), onSwipe(±1), draw: {down(x, y, ev) -> true nếu bắt đầu vẽ, move(x, y, ev), up(x, y, huỷ)},
   * onChange() gọi sau mỗi lần đổi mức phóng / vị trí}. Toạ độ đưa cho các hàm là toạ độ nội dung (chưa xoay).
   */
  constructor(opts = {}) {
    this.opts = opts;
    this.pad = opts.pad == null ? 16 : opts.pad;
    this.cw = 1;
    this.ch = 1;
    this.rot = 0;
    this.zoom = 1;
    this.tx = 0;
    this.ty = 0;
    this.fit = 1;
    this.content = h('div.content');
    this.content.style.position = 'absolute';
    this.page = h('div.page', this.content);
    this.el = h('div.stage', this.page);
    this.pointers = new Map();
    this.gesture = null;
    this.lastTap = null;
    this.bind();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.el);
  }

  destroy() {
    this.ro.disconnect();
  }

  /** Kích thước nội dung (chưa xoay) theo đơn vị toạ độ của nó, và góc xoay hiển thị (0 / 90 / 180 / 270). */
  setSize(w, h2, rot = 0) {
    const changed = this.cw !== w || this.ch !== h2 || this.rot !== rot;
    this.cw = Math.max(1, w);
    this.ch = Math.max(1, h2);
    this.rot = ((rot % 360) + 360) % 360;
    if (changed) this.layout();
  }

  get dispW() {
    return this.rot % 180 === 0 ? this.cw : this.ch;
  }

  get dispH() {
    return this.rot % 180 === 0 ? this.ch : this.cw;
  }

  /** Số điểm màn hình cho một đơn vị nội dung ở mức phóng hiện tại. */
  get scale() {
    return this.fit * this.zoom;
  }

  resetZoom() {
    this.zoom = 1;
    this.layout();
  }

  layout() {
    const sw = this.el.clientWidth, sh = this.el.clientHeight;
    if (!sw || !sh) return;
    this.fit = Math.max(0.0001, Math.min((sw - 2 * this.pad) / this.dispW, (sh - 2 * this.pad) / this.dispH));
    this.apply();
  }

  /** Bắt đầu chụm / dang từ hai ngón đang chạm (khoảng cách và điểm giữa hiện tại là mốc). */
  startPinch() {
    const [a, b] = Array.from(this.pointers.values());
    this.gesture = {
      type: 'pinch', d0: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), z0: this.zoom,
      ux: ((a[0] + b[0]) / 2 - this.tx) / this.scale, uy: ((a[1] + b[1]) / 2 - this.ty) / this.scale,
    };
  }

  apply() {
    const sw = this.el.clientWidth, sh = this.el.clientHeight;
    const s = this.scale;
    const pw = this.dispW * s, ph = this.dispH * s;
    // trang nhỏ hơn khung thì nằm giữa; lớn hơn thì không để hở mép
    this.tx = pw <= sw ? (sw - pw) / 2 : Math.min(0, Math.max(sw - pw, this.tx));
    this.ty = ph <= sh ? (sh - ph) / 2 : Math.min(0, Math.max(sh - ph, this.ty));
    const st = this.page.style;
    st.left = this.tx + 'px';
    st.top = this.ty + 'px';
    st.width = pw + 'px';
    st.height = ph + 'px';
    const c = this.content.style;
    const w = this.cw * s, hh = this.ch * s;
    c.width = w + 'px';
    c.height = hh + 'px';
    c.left = (pw - w) / 2 + 'px';
    c.top = (ph - hh) / 2 + 'px';
    c.transform = this.rot ? 'rotate(' + this.rot + 'deg)' : '';
    if (this.opts.onChange) this.opts.onChange();
  }

  /** Toạ độ màn hình (clientX / clientY) -> toạ độ nội dung. */
  toContent(clientX, clientY) {
    const r = this.el.getBoundingClientRect();
    const s = this.scale;
    const px = (clientX - r.left - this.tx) / s, py = (clientY - r.top - this.ty) / s;
    switch (this.rot) {
      case 90: return [py, this.ch - px];
      case 180: return [this.cw - px, this.ch - py];
      case 270: return [this.cw - py, px];
      default: return [px, py];
    }
  }

  /** Toạ độ nội dung -> toạ độ trong khung (tính từ góc trên trái của khung). */
  toStage(x, y) {
    const s = this.scale;
    let px, py;
    switch (this.rot) {
      case 90: px = this.ch - y; py = x; break;
      case 180: px = this.cw - x; py = this.ch - y; break;
      case 270: px = y; py = this.cw - x; break;
      default: px = x; py = y;
    }
    return [this.tx + px * s, this.ty + py * s];
  }

  zoomAt(stageX, stageY, zoom) {
    const z = Math.max(1, Math.min(MAX_ZOOM, zoom));
    const s0 = this.scale;
    // điểm nội dung dưới (stageX, stageY) đứng yên
    const ux = (stageX - this.tx) / s0, uy = (stageY - this.ty) / s0;
    this.zoom = z;
    const s1 = this.scale;
    this.tx = stageX - ux * s1;
    this.ty = stageY - uy * s1;
    this.apply();
  }

  bind() {
    const el = this.el;
    const local = (ev) => {
      const r = el.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    };
    el.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      // nút nằm đè trên khung xem (lời nhắc ngón tay, Hoàn tác / Làm lại, So sánh): để nút tự nhận cú bấm — bắt con trỏ
      // ở đây thì sự kiện click bị chuyển về khung xem và nút không bao giờ được bấm
      if (ev.target && ev.target.closest && ev.target.closest('button, a, input, select, textarea, [role="button"]')) return;
      // cùng con trỏ bấm lại khi cử chỉ trước chưa kết thúc = lần nhả trước không tới: kết thúc cử chỉ đó trước đã
      if (this.pointers.has(ev.pointerId)) end(ev, !(this.gesture && this.gesture.type === 'draw'));
      this.pointers.set(ev.pointerId, local(ev));
      try {
        el.setPointerCapture(ev.pointerId);
      } catch (e) { /* con trỏ đã nhả */ }
      const n = this.pointers.size;
      if (n === 1) {
        const [x, y] = this.toContent(ev.clientX, ev.clientY);
        const d = this.opts.draw;
        if (d && d.down && d.down(x, y, ev) === true) {
          this.gesture = { type: 'draw', id: ev.pointerId };
        } else {
          const p = local(ev);
          this.gesture = { type: 'pending', id: ev.pointerId, x0: p[0], y0: p[1], tx0: this.tx, ty0: this.ty, t: performance.now() };
        }
        ev.preventDefault();
      } else if (n === 2) {
        if (this.gesture && this.gesture.type === 'draw') {
          const d = this.opts.draw;
          if (d && d.up) d.up(0, 0, true);
        }
        this.startPinch();
        ev.preventDefault();
      }
    });
    el.addEventListener('pointermove', (ev) => {
      if (!this.pointers.has(ev.pointerId)) return;
      // chuột đã nhả nút mà sự kiện nhả không tới (nhả ngoài cửa sổ trình duyệt): kết thúc cử chỉ — nét đang vẽ thì giữ,
      // còn lại thì bỏ — không để nét vẽ / trang chạy theo con trỏ
      if (ev.pointerType === 'mouse' && ev.buttons === 0) {
        end(ev, !(this.gesture && this.gesture.type === 'draw'));
        return;
      }
      const p = local(ev);
      this.pointers.set(ev.pointerId, p);
      const g = this.gesture;
      if (!g) return;
      if (g.type === 'draw') {
        if (ev.pointerId !== g.id) return;
        const d = this.opts.draw;
        // các điểm trình duyệt gộp giữa hai khung hình: nét vẽ mượt hơn
        const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : null;
        if (evs && evs.length > 1) {
          for (const e of evs) {
            const [x, y] = this.toContent(e.clientX, e.clientY);
            d.move(x, y, e);
          }
        } else {
          const [x, y] = this.toContent(ev.clientX, ev.clientY);
          d.move(x, y, ev);
        }
        ev.preventDefault();
      } else if (g.type === 'pinch') {
        if (this.pointers.size < 2) return;
        const [a, b] = Array.from(this.pointers.values());
        const dist = Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
        this.zoom = Math.max(1, Math.min(MAX_ZOOM, (g.z0 * dist) / g.d0));
        const s = this.scale;
        this.tx = (a[0] + b[0]) / 2 - g.ux * s;
        this.ty = (a[1] + b[1]) / 2 - g.uy * s;
        this.apply();
        ev.preventDefault();
      } else if (ev.pointerId === g.id) {
        const dx = p[0] - g.x0, dy = p[1] - g.y0;
        if (g.type === 'pending' && Math.hypot(dx, dy) > 8) g.type = this.zoom > 1.01 ? 'pan' : 'swipe';
        if (g.type === 'pan') {
          this.tx = g.tx0 + dx;
          this.ty = g.ty0 + dy;
          this.apply();
        }
        g.dx = dx;
        g.dy = dy;
      }
    });
    const end = (ev, cancelled) => {
      if (!this.pointers.has(ev.pointerId)) return;
      const p = this.pointers.get(ev.pointerId);
      this.pointers.delete(ev.pointerId);
      const g = this.gesture;
      if (!g) return;
      if (g.type === 'draw') {
        if (ev.pointerId !== g.id) return;
        this.gesture = null;
        const [x, y] = this.toContent(ev.clientX, ev.clientY);
        const d = this.opts.draw;
        // chỗ NHẤC tay cũng là một điểm của nét: kéo nhanh thì nó cách xa điểm di chuyển cuối cùng (trình duyệt báo di
        // chuyển theo khung hình) — bỏ qua thì khung chữ nhật dừng sớm, nét mất đoạn cuối
        if (!cancelled && ev.type === 'pointerup' && d && d.move) d.move(x, y, ev);
        if (d && d.up) d.up(x, y, cancelled);
      } else if (g.type === 'pinch') {
        if (this.pointers.size === 1) {
          // còn một ngón: kéo ảnh tiếp bằng ngón đó
          const [id, q] = Array.from(this.pointers.entries())[0];
          this.gesture = { type: 'pan', id, x0: q[0], y0: q[1], tx0: this.tx, ty0: this.ty };
        } else if (this.pointers.size === 0) {
          this.gesture = null;
        } else {
          // ba ngón mà nhấc một: hai ngón còn lại là cặp KHÁC, lấy lại mốc — không thì mức phóng nhảy theo cặp mới
          this.startPinch();
        }
      } else if (ev.pointerId === g.id) {
        this.gesture = null;
        if (cancelled) return;
        if (g.type === 'pending') {
          const now = performance.now();
          const lt = this.lastTap;
          if (lt && now - lt.t < 320 && Math.hypot(p[0] - lt.x, p[1] - lt.y) < 36) {
            this.lastTap = null;
            // chạm đúp: về vừa khung; đang vừa khung thì phóng tại chỗ chạm
            if (this.zoom > 1.01) this.resetZoom();
            else this.zoomAt(p[0], p[1], TAP_ZOOM);
          } else {
            this.lastTap = { t: now, x: p[0], y: p[1] };
            if (this.opts.onTap) {
              const [x, y] = this.toContent(ev.clientX, ev.clientY);
              this.opts.onTap(x, y, ev);
            }
          }
        } else if (g.type === 'swipe' && this.opts.onSwipe) {
          const dx = g.dx || 0, dy = g.dy || 0;
          if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) this.opts.onSwipe(dx < 0 ? 1 : -1);
        }
      }
    };
    el.addEventListener('pointerup', (ev) => end(ev, false));
    el.addEventListener('pointercancel', (ev) => end(ev, true));
    el.addEventListener('lostpointercapture', (ev) => end(ev, true));
    el.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const [x, y] = local(ev);
      const k = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0018));
      this.zoomAt(x, y, this.zoom * k);
    }, { passive: false });
  }
}
