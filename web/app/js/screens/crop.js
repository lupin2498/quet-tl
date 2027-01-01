// Màn hình chỉnh 4 góc vùng trang (CropActivity + CropView của bản Android): kéo 4 góc hoặc 4 cạnh, kính lúp khi kéo.
import { h, icon, svgEl, button, toast, msg, pushScreen, closeScreen, guard } from '../ui.js';
import { Geom } from '../core.js';
import * as Store from '../store.js';
import * as Edits from '../edits.js';
import * as Processor from '../processor.js';
import { loadImage, drawScaled, release, ctx2d } from '../imaging.js';

const PAD = 26;
const HIT = 34;
const LOUPE = 116;
const LOUPE_ZOOM = 2.2;

/**
 * Mở màn hình cắt cho một trang.
 * opts: {doc, page, mode: 'new' | 'recrop', found (máy đã nhận ra mép giấy), onDone(), onCancel(), onRetake()}.
 */
export function openCrop(opts) {
  const { doc, page } = opts;
  const recrop = opts.mode === 'recrop';
  const W = page.srcW, H = page.srcH;
  const full = Geom.fullQuad(W, H);
  let quad = (page.quad || full).slice();
  const oldQuad = page.quad ? page.quad.slice() : null;
  /** Vùng do máy tìm (để bật lại "Tự động cắt"); null = chưa tìm. */
  let detected = page.auto && opts.found !== false ? quad.slice() : null;
  let auto = !!page.auto && opts.found !== false;
  let img = null;
  let url = null;
  let scale = 1, ox = 0, oy = 0;
  let drag = null;
  let busy = false;
  let destroyed = false;

  const imgEl = h('img', { alt: 'Ảnh vừa chụp', draggable: 'false' });
  const overlay = svgEl('svg', { class: 'overlay', 'aria-hidden': 'true' });
  const mask = svgEl('path', { fill: 'rgba(0,0,0,0.5)', 'fill-rule': 'evenodd' });
  const outline = svgEl('polygon', { fill: 'none', stroke: '#00b596', 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
  overlay.append(mask, outline);
  const edges = [], corners = [];
  for (let i = 0; i < 4; i++) {
    const e = svgEl('rect', { width: 28, height: 8, rx: 4, x: -14, y: -4, fill: '#fff', stroke: '#00b596', 'stroke-width': 1.5 });
    edges.push(e);
    overlay.append(e);
  }
  for (let i = 0; i < 4; i++) {
    const c = svgEl('circle', { r: 9, fill: '#fff', stroke: '#00b596', 'stroke-width': 2.5 });
    corners.push(c);
    overlay.append(c);
  }
  const loupe = h('canvas.loupe', { width: LOUPE * 2, height: LOUPE * 2, hidden: true });
  const stage = h('div.crop-stage', { role: 'application', 'aria-label': 'Vùng cắt: kéo 4 góc hoặc cạnh để chọn đúng vùng trang giấy' }, imgEl, overlay, loupe);

  const autoBtn = h('button.radio', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: guard(toggleAuto) }, h('span.dot'), h('span', { text: 'Tự động cắt' }));
  const hint = h('div.crop-hint', 'Kéo tay cầm trong hình để điều chỉnh phạm vi cắt hoặc sử dụng công cụ cắt ', icon('crop'), ' sau đó để điều chỉnh');
  // hai nút đi thành một nhóm: màn hình hẹp / cỡ chữ lớn không đủ chỗ trên một hàng thì cả nhóm xuống hàng riêng
  const bar = h('div.crop-bar', autoBtn,
    h('div.crop-actions', recrop ? button('Hủy', 'text', cancel) : button('Chụp lại', 'text', retake),
      button('Tiếp tục', 'primary', accept)));

  const screen = {
    el: h('section.screen.black.s-crop', { 'aria-label': 'Cắt trang' }, stage, hint, bar),
    onShow() {
      layout();
    },
    onBack() {
      if (busy) return false;
      // Quay lại = bỏ: trang mới thì bỏ ảnh vừa chụp, cắt lại thì giữ vùng cắt cũ
      if (opts.onCancel) setTimeout(opts.onCancel, 0);
      return true;
    },
    onDestroy() {
      destroyed = true;
      ro.disconnect();
      if (url) URL.revokeObjectURL(url);
    },
  };

  const ro = new ResizeObserver(() => layout());
  ro.observe(stage);

  function setAuto(v) {
    auto = v;
    autoBtn.setAttribute('aria-checked', v ? 'true' : 'false');
  }

  function layout() {
    const sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return;
    scale = Math.min((sw - 2 * PAD) / W, (sh - 2 * PAD) / H);
    if (!(scale > 0)) scale = 0.01;
    ox = (sw - W * scale) / 2;
    oy = (sh - H * scale) / 2;
    imgEl.style.width = W * scale + 'px';
    imgEl.style.height = H * scale + 'px';
    imgEl.style.transform = 'translate(' + ox + 'px,' + oy + 'px)';
    overlay.setAttribute('width', sw);
    overlay.setAttribute('height', sh);
    overlay.setAttribute('viewBox', '0 0 ' + sw + ' ' + sh);
    draw();
  }

  function sx(i) {
    return ox + quad[2 * i] * scale;
  }

  function sy(i) {
    return oy + quad[2 * i + 1] * scale;
  }

  function draw() {
    const sw = stage.clientWidth, sh = stage.clientHeight;
    let d = 'M0 0H' + sw + 'V' + sh + 'H0Z M';
    const pts = [];
    for (let i = 0; i < 4; i++) {
      pts.push(sx(i).toFixed(1) + ',' + sy(i).toFixed(1));
      d += (i ? ' L' : '') + sx(i).toFixed(1) + ' ' + sy(i).toFixed(1);
    }
    mask.setAttribute('d', d + 'Z');
    outline.setAttribute('points', pts.join(' '));
    for (let i = 0; i < 4; i++) {
      corners[i].setAttribute('cx', sx(i));
      corners[i].setAttribute('cy', sy(i));
      const j = (i + 1) % 4;
      const mx = (sx(i) + sx(j)) / 2, my = (sy(i) + sy(j)) / 2;
      const ang = (Math.atan2(sy(j) - sy(i), sx(j) - sx(i)) * 180) / Math.PI;
      edges[i].setAttribute('transform', 'translate(' + mx + ' ' + my + ') rotate(' + ang + ')');
    }
  }

  function pick(px, py) {
    let best = null, bd = HIT * HIT;
    for (let i = 0; i < 4; i++) {
      const d = (sx(i) - px) ** 2 + (sy(i) - py) ** 2;
      if (d < bd) {
        bd = d;
        best = { corner: i };
      }
    }
    if (best) return best;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const d = ((sx(i) + sx(j)) / 2 - px) ** 2 + ((sy(i) + sy(j)) / 2 - py) ** 2;
      if (d < bd) {
        bd = d;
        best = { edge: i };
      }
    }
    return best;
  }

  function clampX(v) {
    return Math.max(0, Math.min(W, v));
  }

  function clampY(v) {
    return Math.max(0, Math.min(H, v));
  }

  function valid(q) {
    if (!Geom.isConvex(q)) return false;
    // không để hai góc kề nhau chập vào nhau
    const min = 24 / scale;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      if (Math.hypot(q[2 * i] - q[2 * j], q[2 * i + 1] - q[2 * j + 1]) < min) return false;
    }
    return true;
  }

  function showLoupe(ix, iy, px) {
    if (!img) return;
    const ctx = ctx2d(loupe);
    const half = LOUPE / (2 * scale * LOUPE_ZOOM);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, loupe.width, loupe.height);
    ctx.drawImage(img, ix - half, iy - half, 2 * half, 2 * half, 0, 0, loupe.width, loupe.height);
    ctx.strokeStyle = '#00b596';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(loupe.width / 2 - 22, loupe.height / 2);
    ctx.lineTo(loupe.width / 2 + 22, loupe.height / 2);
    ctx.moveTo(loupe.width / 2, loupe.height / 2 - 22);
    ctx.lineTo(loupe.width / 2, loupe.height / 2 + 22);
    ctx.stroke();
    // kính lúp nằm ở góc trên, phía không bị ngón tay che
    const left = px > stage.clientWidth / 2;
    loupe.style.left = left ? '12px' : stage.clientWidth - LOUPE - 12 + 'px';
    loupe.style.top = '12px';
    loupe.hidden = false;
  }

  /** Thôi kéo. Cũng gọi khi sự kiện nhả không tới (xem dưới) — không thì lượt kéo kẹt mãi, nút nào cũng không bấm được. */
  const stopDrag = () => {
    if (!drag) return;
    const id = drag.id;
    drag = null;
    loupe.hidden = true;
    try {
      stage.releasePointerCapture(id);
    } catch (e) { /* đã nhả */ }
  };

  stage.addEventListener('pointerdown', (ev) => {
    // cùng con trỏ bấm lại khi lượt kéo trước chưa kết thúc = lần nhả trước không tới (nhả ngoài cửa sổ trình duyệt…)
    if (drag && ev.pointerId === drag.id) stopDrag();
    if (drag || busy || ev.button > 0) return;
    const r = stage.getBoundingClientRect();
    const hit = pick(ev.clientX - r.left, ev.clientY - r.top);
    if (!hit) return;
    ev.preventDefault();
    drag = { ...hit, id: ev.pointerId, x: ev.clientX, y: ev.clientY, start: quad.slice() };
    try {
      stage.setPointerCapture(ev.pointerId);
    } catch (e) { /* con trỏ đã nhả */ }
  });

  stage.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    // chuột đã nhả nút mà sự kiện nhả không tới: thôi kéo, không để góc chạy theo con trỏ
    if (ev.pointerType === 'mouse' && ev.buttons === 0) {
      stopDrag();
      return;
    }
    ev.preventDefault();
    dragTo(ev);
  });

  /** Đưa góc / cạnh đang kéo tới chỗ con trỏ. */
  function dragTo(ev) {
    drag.lx = ev.clientX;
    drag.ly = ev.clientY;
    const dx = (ev.clientX - drag.x) / scale, dy = (ev.clientY - drag.y) / scale;
    const q = drag.start.slice();
    const r = stage.getBoundingClientRect();
    if (drag.corner != null) {
      const i = drag.corner;
      q[2 * i] = clampX(q[2 * i] + dx);
      q[2 * i + 1] = clampY(q[2 * i + 1] + dy);
      if (valid(q)) quad = q;
      showLoupe(quad[2 * i], quad[2 * i + 1], ev.clientX - r.left);
    } else {
      const i = drag.edge, j = (i + 1) % 4;
      // dời cả cạnh; không cho đầu nào ra khỏi ảnh
      let mx = dx, my = dy;
      for (const k of [i, j]) {
        mx = Math.max(-q[2 * k], Math.min(W - q[2 * k], mx));
        my = Math.max(-q[2 * k + 1], Math.min(H - q[2 * k + 1], my));
      }
      for (const k of [i, j]) {
        q[2 * k] += mx;
        q[2 * k + 1] += my;
      }
      if (valid(q)) quad = q;
      showLoupe((quad[2 * i] + quad[2 * j]) / 2, (quad[2 * i + 1] + quad[2 * j + 1]) / 2, ev.clientX - r.left);
    }
    setAuto(false);
    draw();
  }

  const endDrag = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    if (ev.type === 'pointerup') {
      // chỗ NHẤC tay cũng tính: kéo nhanh thì nó cách xa điểm di chuyển cuối cùng; chưa di chuyển lần nào mà chỉ lệch vài
      // điểm là chạm nhẹ vào tay cầm — để góc đứng yên
      const first = drag.lx == null;
      const far = Math.hypot(ev.clientX - (first ? drag.x : drag.lx), ev.clientY - (first ? drag.y : drag.ly));
      if (far > (first ? 6 : 0)) dragTo(ev);
    }
    stopDrag();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('lostpointercapture', endDrag);

  async function toggleAuto() {
    if (busy) return;
    if (auto) {
      setAuto(false);
      quad = full.slice();
      draw();
      return;
    }
    if (!detected && img) {
      busy = true;
      let c = null;
      try {
        c = drawScaled(img, 1024, true);
        const d = await Processor.detect(c, W, H);
        if (d.found) detected = d.quad;
      } finally {
        release(c);
        busy = false;
      }
      if (destroyed) return;
    }
    if (!detected) {
      toast('Chưa nhận ra mép giấy — hãy kéo các góc để chọn vùng');
      return;
    }
    quad = detected.slice();
    setAuto(true);
    draw();
  }

  async function accept() {
    if (busy) return;
    const q = quad.map((v) => Math.fround(v));
    if (!Geom.isConvex(q)) {
      toast('Vùng cắt không hợp lệ — hãy chỉnh lại các góc');
      return;
    }
    busy = true;
    const was = { quad: page.quad, auto: page.auto, erase: page.erase, marks: page.marks };
    const modified = doc.modified;
    try {
      if (recrop && oldQuad) Edits.remap(page, oldQuad, q);
      page.quad = q;
      page.auto = auto;
      doc.modified = Date.now();
      await Store.save(doc);
    } catch (e) {
      // chưa lưu được: trả trang về như cũ — bấm lại không dời nét xoá / đánh dấu lần nữa, bấm Hủy không đổi vùng cắt
      Object.assign(page, was);
      doc.modified = modified;
      console.warn('không lưu được vùng cắt', e);
      toast('Không lưu được vùng cắt: ' + msg(e));
      return;
    } finally {
      busy = false;
    }
    closeScreen(screen);
    if (opts.onDone) opts.onDone();
  }

  function cancel() {
    if (busy) return;
    closeScreen(screen);
    if (opts.onCancel) opts.onCancel();
  }

  function retake() {
    if (busy) return;
    if (opts.onRetake) opts.onRetake(screen);
  }

  (async () => {
    try {
      const blob = await Store.getFile(doc, page.src);
      if (!blob) throw new Error('Không tìm thấy ảnh');
      url = URL.createObjectURL(blob);
      imgEl.src = url;
      img = await loadImage(blob);
    } catch (e) {
      if (!destroyed) toast('Không đọc được ảnh');
    }
  })();

  setAuto(auto);
  pushScreen(screen);
  if (!recrop && opts.found === false) toast('Chưa nhận ra mép giấy — hãy kéo các góc để chọn vùng');
  /** Cho kiểm thử tự động: đọc / đặt vùng cắt theo toạ độ ảnh gốc. */
  screen.debug = {
    quad: () => quad.slice(),
    toScreen: (i) => {
      const r = stage.getBoundingClientRect();
      return [r.left + sx(i), r.top + sy(i)];
    },
  };
  return screen;
}
