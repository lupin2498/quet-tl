// "Xóa thông minh" (EraseActivity + EraseView của bản Android): Bút (tô nền theo nét), Hình chữ nhật, Thần kỳ (xoá cả vật
// thể dính liền nét tô), Viết tay (xoá nét bút màu trên cả trang), Xóa văn bản (giữ đường kẻ bảng).
// Nét xoá áp lên ảnh TRƯỚC khi lọc nên ảnh xem trước ở đây qua bộ lọc với geometric = false: "Làm phẳng" chỉ làm sạch,
// không nắn — nét vẽ trên màn hình trùng vị trí trên ảnh trước khi lọc. Ảnh của phiên nằm trong worker (worker.js).
import {
  h, icon, svgEl, iconButton, toolButton, toast, pushScreen, closeScreen, goBack, confirmDiscard, msg,
} from '../ui.js';
import { previewCore } from '../core.js';
import * as Processor from '../processor.js';
import * as Edits from '../edits.js';
import { Kind } from '../edits.js';
import { PageView } from '../pageview.js';
import { PREVIEW_MAX, pixels, release, ctx2d } from '../imaging.js';

const TOOLS = [Kind.PEN, Kind.RECT, Kind.MAGIC, Kind.HAND, Kind.TEXT];
const TOOL_NAMES = ['Bút', 'Hình chữ nhật', 'Thần kỳ', 'Viết tay', 'Xóa văn bản'];
const TOOL_ICONS = ['pen', 'rect', 'magic', 'hand', 'text_erase'];
const HINTS = [
  'Tô lên phần muốn xóa',
  'Kéo một hình chữ nhật quanh phần muốn xóa',
  'Tô sơ qua vật thể (vết bẩn, con dấu, chữ ký…) để xóa cả vật thể',
  'Chạm “Viết tay” để xóa nét bút màu trên cả trang',
  'Tô lên chữ muốn xóa — đường kẻ bảng được giữ lại',
];
/** Cỡ nét theo điểm màn hình (như dp của bản Android). */
const SIZES = [12, 22, 38];
const SIZE_NAMES = ['Nét nhỏ', 'Nét vừa', 'Nét lớn'];
const MAX_POINTS = 4096;

/** Mở màn hình Xóa thông minh cho trang (đã có ảnh nắn phẳng). opts.onApply(json chuẩn tắc | null). */
export function openErase(doc, page, opts = {}) {
  const ops = Edits.eraseFromJson(page.erase);
  const opened = Edits.eraseToJson(ops); // để biết đã đổi gì chưa
  const redo = [];
  let tool = Kind.PEN;
  let sizeIndex = 1;
  let loaded = false, destroyed = false, comparing = false;
  let busy = 0;
  let W = 1, H = 1;
  let shown = null, original = null;
  let pts = [];
  let drawing = false;

  const cv = h('canvas', { 'aria-label': 'Trang đang xóa' });
  const overlay = svgEl('svg', { class: 'overlay', 'aria-hidden': 'true' });
  const livePath = svgEl('polyline', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  const liveRect = svgEl('rect', { stroke: 'none' });
  overlay.append(livePath, liveRect);
  const hint = h('div.hint-chip');
  const spinner = h('div.busy', { hidden: true }, h('div.spinner'));
  const undoBtn = iconButton('undo', 'Hoàn tác', undo, 'round');
  const redoBtn = iconButton('redo', 'Làm lại', redoOp, 'round');
  const comparePill = h('button.pill', { type: 'button', 'aria-label': 'So sánh với ảnh chưa xóa (nhấn giữ)' }, icon('compare'), h('span', { text: 'So sánh' }));

  const view = new PageView({
    pad: 14,
    draw: {
      down(x, y) {
        if (!loaded || comparing || tool === Kind.HAND) return false;
        drawing = true;
        pts = [x, y];
        drawLive();
        return true;
      },
      move(x, y) {
        if (!drawing) return;
        if (tool === Kind.RECT) {
          pts[2] = x;
          pts[3] = y;
        } else {
          const n = pts.length;
          const dx = x - pts[n - 2], dy = y - pts[n - 1];
          if (dx * dx + dy * dy < 1.5) return;
          if (n >= MAX_POINTS * 2) {
            // nét quá dài: bỏ bớt một nửa số điểm
            const half = [];
            for (let i = 0; i + 1 < n; i += 4) half.push(pts[i], pts[i + 1]);
            pts = half;
          }
          pts.push(x, y);
        }
        drawLive();
      },
      up(x, y, cancelled) {
        if (!drawing) return;
        drawing = false;
        const p = pts;
        pts = [];
        if (cancelled || !p.length) {
          clearLive();
          return;
        }
        const op = { k: tool, w: 0, p: [] };
        if (tool === Kind.RECT) {
          if (p.length < 4) {
            clearLive();
            return;
          }
          const x0 = Math.min(p[0], p[2]), x1 = Math.max(p[0], p[2]);
          const y0 = Math.min(p[1], p[3]), y1 = Math.max(p[1], p[3]);
          if ((x1 - x0) * view.scale < 6 || (y1 - y0) * view.scale < 6) {
            clearLive();
            return;
          }
          op.p = [x0 / W, y0 / H, x1 / W, y0 / H, x1 / W, y1 / H, x0 / W, y1 / H];
        } else {
          op.w = brushPx() / W;
          for (let i = 0; i + 1 < p.length; i += 2) op.p.push(p[i] / W, p[i + 1] / H);
        }
        addOp(op);
      },
    },
  });
  view.content.append(cv, overlay);
  view.el.append(hint, spinner,
    h('div.corner.bl', undoBtn, redoBtn),
    h('div.corner.br', comparePill));

  const sizeBtns = SIZES.map((s, k) => {
    const d = 8 + k * 6;
    const dot = h('span.size-dot');
    dot.style.width = d + 'px';
    dot.style.height = d + 'px';
    return h('button.size-btn', { type: 'button', 'aria-label': SIZE_NAMES[k], title: SIZE_NAMES[k], onclick: () => {
      sizeIndex = k;
      updateSizes();
    } }, dot);
  });
  const sizeRow = h('div.options', h('span.label', { text: 'Cỡ nét' }), sizeBtns);
  const toolBtns = TOOLS.map((t, k) => toolButton(TOOL_ICONS[k], TOOL_NAMES[k], () => {
    if (t === Kind.HAND) eraseHandwriting();
    else selectTool(t);
  }));

  const el = h('section.screen.dark.s-erase', { 'aria-label': 'Xóa thông minh' },
    view.el,
    sizeRow,
    h('div.tools-row.scroll-x', toolBtns),
    h('div.sheet-bar',
      iconButton('close', 'Hủy', goBack),
      h('div.title', { text: 'Xóa thông minh' }),
      iconButton('check', 'Áp dụng', done, 'ok')));

  /** Bề rộng nét theo điểm ảnh ở mức phóng hiện tại. */
  function brushPx() {
    return Math.max(1, SIZES[sizeIndex] / Math.max(0.01, view.scale));
  }

  function drawLive() {
    const plain = tool === Kind.PEN || tool === Kind.RECT;
    const color = plain ? 'rgba(255,255,255,0.9)' : 'rgba(0,181,150,0.4)';
    if (tool === Kind.RECT) {
      livePath.setAttribute('points', '');
      if (pts.length < 4) return;
      liveRect.setAttribute('x', Math.min(pts[0], pts[2]));
      liveRect.setAttribute('y', Math.min(pts[1], pts[3]));
      liveRect.setAttribute('width', Math.abs(pts[2] - pts[0]));
      liveRect.setAttribute('height', Math.abs(pts[3] - pts[1]));
      liveRect.setAttribute('fill', color);
      return;
    }
    let s = '';
    for (let i = 0; i + 1 < pts.length; i += 2) s += pts[i].toFixed(1) + ',' + pts[i + 1].toFixed(1) + ' ';
    if (pts.length === 2) s += (pts[0] + 0.01).toFixed(2) + ',' + (pts[1] + 0.01).toFixed(2);
    livePath.setAttribute('points', s);
    livePath.setAttribute('stroke', color);
    livePath.setAttribute('stroke-width', brushPx());
  }

  function clearLive() {
    livePath.setAttribute('points', '');
    liveRect.setAttribute('width', 0);
    liveRect.setAttribute('height', 0);
  }

  function selectTool(t) {
    tool = t;
    TOOLS.forEach((x, k) => {
      const sel = x === t;
      toolBtns[k].classList.toggle('on', sel);
      toolBtns[k].setAttribute('aria-pressed', sel ? 'true' : 'false');
      if (sel) hint.textContent = HINTS[k];
    });
    sizeRow.classList.toggle('invisible', t === Kind.RECT);
  }

  function updateSizes() {
    sizeBtns.forEach((b, k) => b.firstChild.classList.toggle('on', k === sizeIndex));
  }

  function updateUndo() {
    undoBtn.disabled = !ops.length;
    redoBtn.disabled = !redo.length;
  }

  function setBusy(d) {
    busy = Math.max(0, busy + d);
    spinner.hidden = busy === 0;
  }

  function paint(data) {
    ctx2d(cv).putImageData(data, 0, 0);
  }

  function show(buf) {
    shown = new ImageData(new Uint8ClampedArray(buf), W, H);
    if (!comparing) paint(shown);
  }

  // ------------------------------------------------------------ xử lý ảnh xem trước

  let sessionWorker = null; // worker đang giữ phiên xoá

  /** Mở phiên xoá trong lõi với các thao tác đang có -> {buf} ảnh xem trước. */
  async function begin() {
    const warp = await Processor.loadWarp(doc, page, PREVIEW_MAX, true);
    if (!warp) throw new Error('không đọc được ảnh trang');
    let px;
    try {
      px = pixels(warp);
    } finally {
      release(warp);
    }
    // màn hình đã đóng trong lúc nạp ảnh: mở phiên lúc này là đè lên phiên của màn hình Xóa thông minh mở sau
    if (destroyed) throw new Error('màn hình đã đóng');
    W = px.w;
    H = px.h;
    const r = await previewCore.call('eraseBegin', { buf: px.buf, w: W, h: H, filter: page.filter, erase: ops }, [px.buf]);
    sessionWorker = previewCore.worker;
    return r;
  }

  /**
   * Gọi một phép của phiên xoá. Phiên nằm trong bộ nhớ của worker: worker chết (hết bộ nhớ, lỗi nặng) thì phiên mất theo và
   * worker mới không biết gì — mở lại phiên với danh sách thao tác đang có (gồm cả thao tác vừa vẽ) rồi trả ảnh của nó.
   */
  async function inSession(op, args) {
    if (previewCore.worker && previewCore.worker === sessionWorker) {
      try {
        return await previewCore.call(op, args);
      } catch (e) {
        if (previewCore.worker === sessionWorker) throw e; // worker còn sống: lỗi của chính phép này
      }
    }
    if (destroyed) throw new Error('màn hình đã đóng');
    const r = await begin();
    return op === 'eraseOriginal' ? previewCore.call(op, args) : { buf: r.buf, changed: true };
  }

  async function load() {
    setBusy(1);
    try {
      const r = await begin();
      if (destroyed) return;
      cv.width = W;
      cv.height = H;
      overlay.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      view.setSize(W, H, page.rot);
      show(r.buf);
      loaded = true;
    } catch (e) {
      if (!destroyed) {
        toast('Không mở được trang để chỉnh sửa');
        closeScreen(screen);
      }
    } finally {
      setBusy(-1);
    }
  }

  /** Người dùng vừa vẽ xong một thao tác: áp thêm lên ảnh đang có rồi lọc lại. */
  async function addOp(op) {
    if (!loaded) {
      clearLive();
      return;
    }
    ops.push(op);
    redo.length = 0;
    updateUndo();
    setBusy(1);
    let r = null;
    try {
      r = await inSession('eraseAdd', { op });
    } catch (e) {
      if (!destroyed) toast('Không xóa được: ' + msg(e));
    }
    if (destroyed) return;
    setBusy(-1);
    clearLive();
    if (!r || !r.changed) {
      // không có gì bị xoá: bỏ thao tác khỏi danh sách
      const i = ops.indexOf(op);
      if (i >= 0) ops.splice(i, 1);
      const j = redo.indexOf(op);
      if (j >= 0) redo.splice(j, 1);
      updateUndo();
      if (r && op.k === Kind.HAND) toast('Không tìm thấy nét bút màu trên trang');
      else if (r && op.k === Kind.TEXT) toast('Không có chữ trong vùng vừa tô');
      return;
    }
    show(r.buf);
  }

  /** Dựng lại từ đầu theo danh sách thao tác hiện tại (sau hoàn tác / làm lại). */
  async function rebuild() {
    if (!loaded) return;
    setBusy(1);
    try {
      const r = await inSession('eraseRebuild', { erase: ops.slice() });
      if (!destroyed) show(r.buf);
    } catch (e) {
      if (!destroyed) toast('Không xử lý được: ' + msg(e));
    } finally {
      setBusy(-1);
    }
  }

  function eraseHandwriting() {
    if (!loaded) return;
    addOp({ k: Kind.HAND, w: 0, p: [] });
  }

  function undo() {
    if (!ops.length || !loaded) return;
    redo.push(ops.pop());
    updateUndo();
    rebuild();
  }

  function redoOp() {
    if (!redo.length || !loaded) return;
    ops.push(redo.pop());
    updateUndo();
    rebuild();
  }

  // so sánh: nhấn giữ để xem trang chưa xoá gì
  comparePill.addEventListener('pointerdown', async (ev) => {
    if (!loaded || comparing) return;
    ev.preventDefault();
    comparing = true;
    comparePill.classList.add('on');
    try {
      comparePill.setPointerCapture(ev.pointerId);
    } catch (e) { /* con trỏ đã nhả */ }
    if (!original) {
      try {
        const r = await inSession('eraseOriginal', {});
        original = new ImageData(new Uint8ClampedArray(r.buf), W, H);
      } catch (e) {
        original = null;
      }
    }
    if (comparing && original && !destroyed) paint(original);
  });
  const endCompare = () => {
    if (!comparing) return;
    comparing = false;
    comparePill.classList.remove('on');
    if (shown) paint(shown);
  };
  comparePill.addEventListener('pointerup', endCompare);
  comparePill.addEventListener('pointercancel', endCompare);
  comparePill.addEventListener('lostpointercapture', endCompare);
  comparePill.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // ------------------------------------------------------------ kết thúc

  function done() {
    if (!loaded) return;
    if (busy > 0) {
      toast('Đang xử lý, chờ một chút…');
      return;
    }
    const json = Edits.eraseToJson(ops);
    closeScreen(screen);
    if (opts.onApply) opts.onApply(json);
  }

  const screen = {
    el,
    onBack: () => Edits.eraseToJson(ops) === opened || confirmDiscard(screen, 'Những gì vừa xoá trên trang sẽ không được lưu.'),
    onDestroy() {
      destroyed = true;
      view.destroy();
      previewCore.call('eraseEnd', {}).catch(() => {});
    },
  };
  /** Cho kiểm thử tự động. */
  screen.debug = { view, ops, size: () => [W, H], loaded: () => loaded, busy: () => busy };
  selectTool(Kind.PEN);
  updateSizes();
  updateUndo();
  pushScreen(screen);
  load();
  return screen;
}
