// "Đánh dấu" (MarkupActivity + MarkView của bản Android): Ký tên, Thêm văn bản, Brush (vẽ tay), Khảm (che thông tin), Thêm
// hình mờ. Đánh dấu vẽ SAU bộ lọc nên nền là ảnh đã qua bộ lọc đầy đủ như ảnh kết quả (Processor.markupBase); toạ độ
// chuẩn hoá theo ảnh đã nắn phẳng (chưa xoay), trang hiển thị xoay theo góc của trang.
import {
  h, clear, svgEl, iconButton, toolButton, button, toast, confirm, prompt, pushScreen, closeScreen, goBack, confirmDiscard, blockTaps, msg,
} from '../ui.js';
import * as Store from '../store.js';
import * as Processor from '../processor.js';
import * as Edits from '../edits.js';
import { Mark, colorInt, cssColor } from '../edits.js';
import { MarkRender } from '../markrender.js';
import { PageView } from '../pageview.js';
import { Urls, release, ctx2d, makeCanvas, toBlob } from '../imaging.js';

const SIGN = 0, TEXT = 1, BRUSH = 2, MOSAIC = 3, WM = 4;
const TOOL_OF = { [Mark.SIGN]: SIGN, [Mark.TEXT]: TEXT, [Mark.BRUSH]: BRUSH, [Mark.MOSAIC]: MOSAIC, [Mark.WM]: WM };
const TOOL_NAMES = ['Ký tên', 'Thêm văn bản', 'Brush', 'Khảm', 'Thêm hình mờ'];
const TOOL_ICONS = ['sign', 'text', 'brush', 'mosaic', 'watermark'];
const HINTS = [
  'Chọn chữ ký rồi kéo tới vị trí cần ký',
  'Kéo để di chuyển, kéo nút góc để đổi cỡ, chạm lần nữa để sửa',
  'Vẽ trực tiếp lên trang',
  'Tô lên phần cần che',
  'Hình mờ phủ chéo toàn trang',
];
const COLORS = [0xFF1A1A1A, 0xFFE53935, 0xFF1E50C8, 0xFF1B8E3E, 0xFFF9A825, 0xFFFFFFFF].map(colorInt);
const COLOR_NAMES = ['Màu đen', 'Màu đỏ', 'Màu xanh dương', 'Màu xanh lá', 'Màu vàng', 'Màu trắng'];
const SIZES = [4, 8, 15];
const SIZE_NAMES = ['Nét nhỏ', 'Nét vừa', 'Nét lớn'];
const INKS = ['#111111', '#1e3fae', '#d32f2f'];
const INK_NAMES = ['Mực đen', 'Mực xanh', 'Mực đỏ'];
const MAX_UNDO = 40;
const MAX_POINTS = 4096;
const M_NONE = 0, M_MOVE = 1, M_SCALE = 2, M_DELETE = 3, M_STROKE = 4;

/** Màu hình mờ: màu đã chọn với độ đục ~28%. */
function wmColor(c) {
  return colorInt((c & 0x00FFFFFF) | 0x48000000);
}

function movable(m) {
  return m.type === Mark.TEXT || m.type === Mark.SIGN;
}

function clampF(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/** Mở màn hình Đánh dấu cho trang với công cụ ban đầu (loại Mark). opts.onApply(json chuẩn tắc | null). */
export function openMarkup(doc, page, startTool, opts = {}) {
  let marks = Edits.marksFromJson(page.marks);
  const opened = Edits.marksToJson(marks); // để biết đã đổi gì chưa
  const undoStack = [], redoStack = [];
  const render = new MarkRender(doc);
  const urls = new Urls();
  let tool = TOOL_OF[startTool] == null ? SIGN : TOOL_OF[startTool];
  let colorIndex = 0, sizeIndex = 1;
  let selected = -1;
  let loaded = false, destroyed = false;
  let base = null;
  let W = 1, H = 1;
  let mode = M_NONE;
  let moved = false, wasSelected = false;
  /** Các mục ngay trước lần kéo đang làm (chuỗi JSON): bước hoàn tác của nó nếu nó được tính. */
  let before = '';
  let down = null;
  let pts = [];
  let dirtyFrame = false;
  let signs = [];
  let padOpen = false;
  let padSaving = false;

  const cv = h('canvas', { 'aria-label': 'Trang đang đánh dấu' });
  const overlay = svgEl('svg', { class: 'overlay sel', 'aria-hidden': 'true' });
  const frame = svgEl('polygon', { fill: 'none', stroke: '#00b596', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' });
  const delHandle = svgEl('g', {});
  delHandle.append(svgEl('circle', { r: 11, fill: '#ff5b4f' }),
    svgEl('path', { d: 'M-4.5 -4.5L4.5 4.5M-4.5 4.5L4.5 -4.5', stroke: '#fff', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  const sclHandle = svgEl('g', {});
  sclHandle.append(svgEl('circle', { r: 11, fill: '#00b596' }),
    svgEl('path', { d: 'M-4.5 -4.5L4.5 4.5M4.5 4.5H0.5M4.5 4.5V0.5M-4.5 -4.5H-0.5M-4.5 -4.5V-0.5', stroke: '#fff', 'stroke-width': 2, 'stroke-linecap': 'round', fill: 'none' }));
  overlay.append(frame, delHandle, sclHandle);
  overlay.style.display = 'none';
  const hint = h('div.hint-chip');
  const spinner = h('div.busy', h('div.spinner'));
  const undoBtn = iconButton('undo', 'Hoàn tác', undo, 'round');
  const redoBtn = iconButton('redo', 'Làm lại', redo, 'round');
  const options = h('div.options.scroll-x');

  const view = new PageView({
    pad: 14,
    onChange: () => drawSelection(),
    draw: { down: onDown, move: onMove, up: onUp },
  });
  view.content.append(cv);
  view.el.append(overlay, hint, spinner, h('div.corner.bl', undoBtn, redoBtn));

  const toolBtns = TOOL_NAMES.map((name, k) => toolButton(TOOL_ICONS[k], name, () => selectTool(k, true)));
  const padLayer = buildPad();
  const el = h('section.screen.dark.s-markup', { 'aria-label': 'Đánh dấu' },
    view.el,
    options,
    h('div.tools-row.scroll-x', toolBtns),
    h('div.sheet-bar',
      iconButton('close', 'Hủy', goBack),
      h('div.title', { text: 'Đánh dấu' }),
      iconButton('check', 'Áp dụng', done, 'ok')),
    padLayer.el);

  // ------------------------------------------------------------ vẽ

  function invalidate() {
    if (dirtyFrame) return;
    dirtyFrame = true;
    requestAnimationFrame(() => {
      dirtyFrame = false;
      if (!destroyed) redraw();
    });
  }

  function brushNorm() {
    return Math.max(1, SIZES[sizeIndex] / Math.max(0.01, view.scale)) / W;
  }

  function liveMark() {
    const m = Edits.newMark(tool === MOSAIC ? Mark.MOSAIC : Mark.BRUSH);
    m.color = COLORS[colorIndex];
    m.width = brushNorm() * (tool === MOSAIC ? 2.2 : 1);
    m.pts = [];
    for (let i = 0; i + 1 < pts.length; i += 2) m.pts.push(pts[i] / W, pts[i + 1] / H);
    return m;
  }

  function redraw() {
    if (!base) return;
    const ctx = ctx2d(cv);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base, 0, 0);
    render.draw(ctx, W, H, marks, base);
    if (mode === M_STROKE && pts.length) render.drawOne(ctx, W, H, liveMark(), base);
    drawSelection();
  }

  function selectedMark() {
    return selected >= 0 && selected < marks.length ? marks[selected] : null;
  }

  function block(m) {
    return m.type === Mark.SIGN ? render.signBlock(m, W) : render.textBlock(m, W);
  }

  /** 4 góc của mục (theo điểm ảnh): trên-trái, trên-phải, dưới-phải, dưới-trái. */
  function cornersOf(m) {
    const b = block(m);
    const k = 4 / Math.max(0.01, view.scale);
    const hw = b[0] / 2 + k, hh = b[1] / 2 + k;
    const a = (m.angle * Math.PI) / 180;
    const cs = Math.cos(a), sn = Math.sin(a);
    const cx = m.x * W, cy = m.y * H;
    const dx = [-hw, hw, hw, -hw], dy = [-hh, -hh, hh, hh];
    const out = [];
    for (let i = 0; i < 4; i++) out.push(cx + dx[i] * cs - dy[i] * sn, cy + dx[i] * sn + dy[i] * cs);
    return out;
  }

  function hit(m, ix, iy) {
    const b = block(m);
    const pad = 10 / Math.max(0.01, view.scale);
    const a = (m.angle * Math.PI) / 180;
    const cs = Math.cos(a), sn = Math.sin(a);
    const px = ix - m.x * W, py = iy - m.y * H;
    const lx = px * cs + py * sn, ly = -px * sn + py * cs;
    return Math.abs(lx) <= b[0] / 2 + pad && Math.abs(ly) <= b[1] / 2 + pad;
  }

  function drawSelection() {
    const sel = selectedMark();
    if (!sel || !movable(sel) || !loaded) {
      overlay.style.display = 'none';
      return;
    }
    const c = cornersOf(sel);
    const s = [];
    for (let i = 0; i < 4; i++) s.push(view.toStage(c[2 * i], c[2 * i + 1]));
    overlay.style.display = '';
    overlay.setAttribute('viewBox', '0 0 ' + view.el.clientWidth + ' ' + view.el.clientHeight);
    frame.setAttribute('points', s.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '));
    // nút xoá (góc trên-trái), nút co giãn (góc dưới-phải)
    delHandle.setAttribute('transform', 'translate(' + s[0][0] + ' ' + s[0][1] + ')');
    sclHandle.setAttribute('transform', 'translate(' + s[2][0] + ' ' + s[2][1] + ')');
  }

  function select(i) {
    if (i >= marks.length) i = -1;
    if (selected === i) return;
    selected = i;
    refreshOptions();
    invalidate();
  }

  /** Thay toàn bộ danh sách (hoàn tác / làm lại). */
  async function setMarks(list) {
    marks = list;
    selected = -1;
    mode = M_NONE;
    moved = false;
    await render.prepare(marks);
    refreshOptions();
    invalidate();
  }

  // ------------------------------------------------------------ cử chỉ

  function stagePoint(ev) {
    const r = view.el.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  function addPoint(x, y) {
    if (pts.length >= MAX_POINTS * 2) {
      const half = [];
      for (let i = 0; i + 1 < pts.length; i += 4) half.push(pts[i], pts[i + 1]);
      pts = half;
    }
    pts.push(x, y);
  }

  function onDown(ix, iy, ev) {
    if (!loaded || padOpen) return false;
    const [sx, sy] = stagePoint(ev);
    down = { ix, iy, sx, sy, startX: 0, startY: 0, startSize: 0, startDist: 1 };
    moved = false;
    wasSelected = false;
    mode = M_NONE;
    if (tool === BRUSH || tool === MOSAIC) {
      mode = M_STROKE;
      pts = [];
      addPoint(ix, iy);
      invalidate();
      return true;
    }
    const sel = selectedMark();
    if (sel && movable(sel)) {
      const c = cornersOf(sel);
      const br = view.toStage(c[4], c[5]);
      if (Math.hypot(sx - br[0], sy - br[1]) <= 26) {
        mode = M_SCALE;
        const ct = view.toStage(sel.x * W, sel.y * H);
        down.startDist = Math.max(8, Math.hypot(sx - ct[0], sy - ct[1]));
        down.startSize = sel.size;
        return true;
      }
      const tl = view.toStage(c[0], c[1]);
      if (Math.hypot(sx - tl[0], sy - tl[1]) <= 24) {
        mode = M_DELETE;
        return true;
      }
    }
    let found = -1;
    for (let i = marks.length - 1; i >= 0; i--) {
      if (movable(marks[i]) && hit(marks[i], ix, iy)) {
        found = i;
        break;
      }
    }
    if (found >= 0) {
      wasSelected = found === selected;
      select(found);
      mode = M_MOVE;
      down.startX = marks[found].x;
      down.startY = marks[found].y;
      return true;
    }
    select(-1);
    // không trúng mục nào: để khung xem xử lý (kéo ảnh khi đang phóng, chạm đúp)
    return false;
  }

  function onMove(ix, iy, ev) {
    if (mode === M_STROKE) {
      const n = pts.length;
      const dx = ix - pts[n - 2], dy = iy - pts[n - 1];
      if (dx * dx + dy * dy >= 1.5) addPoint(ix, iy);
      invalidate();
      return;
    }
    const sel = selectedMark();
    if (!sel || !down) return;
    const [sx, sy] = stagePoint(ev);
    if (!moved) {
      if (Math.hypot(sx - down.sx, sy - down.sy) < 6) return;
      if (mode === M_DELETE) {
        mode = M_NONE;
        return;
      }
      moved = true;
      before = json();
    }
    if (mode === M_MOVE) {
      sel.x = clampF(down.startX + (ix - down.ix) / W, -0.2, 1.2);
      sel.y = clampF(down.startY + (iy - down.iy) / H, -0.2, 1.2);
      invalidate();
    } else if (mode === M_SCALE) {
      const ct = view.toStage(sel.x * W, sel.y * H);
      const d = Math.hypot(sx - ct[0], sy - ct[1]);
      const lo = sel.type === Mark.SIGN ? 0.05 : 0.012, hi = sel.type === Mark.SIGN ? 1.6 : 0.6;
      sel.size = clampF((down.startSize * d) / down.startDist, lo, hi);
      invalidate();
    }
  }

  function onUp(ix, iy, cancelled) {
    const m = mode;
    mode = M_NONE;
    if (m === M_STROKE) {
      const mk = pts.length ? liveMark() : null;
      pts = [];
      invalidate();
      if (cancelled || !mk) return;
      pushUndo();
      marks.push(mk);
      updateUndo();
      return;
    }
    if (m === M_DELETE) {
      if (cancelled || selected < 0 || selected >= marks.length) return;
      pushUndo();
      marks.splice(selected, 1);
      selected = -1;
      refreshOptions();
      updateUndo();
      invalidate();
      return;
    }
    if (moved) {
      moved = false;
      // kéo dở mà ngón thứ hai chạm xuống (định phóng to) hay hệ thống cắt ngang: mục trở về chỗ cũ, cỡ cũ — lần kéo đó
      // không phải một thay đổi nên cũng không thành một bước hoàn tác
      const sel = selectedMark();
      // kéo một vòng rồi trả đúng chỗ cũ: cũng không có gì thay đổi
      const back = sel && (m === M_MOVE ? sel.x === down.startX && sel.y === down.startY : sel.size === down.startSize);
      if (!cancelled) {
        if (!back) pushUndo(before);
      } else if (sel && m === M_MOVE) {
        sel.x = down.startX;
        sel.y = down.startY;
      } else if (sel && m === M_SCALE) {
        sel.size = down.startSize;
      }
      invalidate();
    } else if (m === M_MOVE && wasSelected && !cancelled) {
      const sel = selectedMark();
      if (sel && sel.type === Mark.TEXT) editText(sel);
    }
  }

  // ------------------------------------------------------------ tuỳ chọn công cụ

  function chip(label, fn) {
    return h('button.pill', { type: 'button', text: label, onclick: fn });
  }

  function addColors() {
    COLORS.forEach((c, k) => {
      const sw = h('button.swatch' + (k === colorIndex ? '.on' : ''), { type: 'button', 'aria-label': COLOR_NAMES[k], title: COLOR_NAMES[k], onclick: () => pickColor(k) });
      sw.style.background = cssColor(c);
      options.append(sw);
    });
  }

  function addSizes() {
    SIZES.forEach((s, k) => {
      const d = 8 + 6 * k;
      const dot = h('span.size-dot' + (k === sizeIndex ? '.on' : ''));
      dot.style.width = d + 'px';
      dot.style.height = d + 'px';
      options.append(h('button.size-btn', { type: 'button', 'aria-label': SIZE_NAMES[k], title: SIZE_NAMES[k], onclick: () => {
        sizeIndex = k;
        refreshOptions();
      } }, dot));
    });
  }

  /** Dựng lại hàng tuỳ chọn theo công cụ và mục đang chọn. */
  function refreshOptions() {
    clear(options);
    if (tool === SIGN) {
      options.append(chip('＋ Chữ ký mới', openPad));
      signs.slice(0, 12).forEach((rec, k) => {
        const b = h('button.sign-thumb', { type: 'button', 'aria-label': 'Chữ ký ' + (k + 1) }, h('img', { src: urls.get(rec.name, rec.blob), alt: '', draggable: 'false' }));
        // chạm: đặt chữ ký lên trang; nhấn giữ: xoá khỏi danh sách đã lưu
        let timer = 0, held = false;
        b.addEventListener('pointerdown', () => {
          held = false;
          timer = setTimeout(async () => {
            held = true;
            if (await confirm('Xoá chữ ký đã lưu này?', null, 'Xoá')) {
              try {
                await Store.signDelete(rec.name);
              } catch (e) {
                toast('Không xoá được chữ ký: ' + msg(e));
              }
              await loadSigns();
            }
          }, 600);
        });
        const stop = () => clearTimeout(timer);
        b.addEventListener('pointerup', stop);
        b.addEventListener('pointercancel', stop);
        b.addEventListener('pointerleave', stop);
        b.addEventListener('contextmenu', (ev) => ev.preventDefault());
        b.addEventListener('click', () => {
          if (!held) placeSign(rec);
        });
        options.append(b);
      });
    } else if (tool === TEXT) {
      options.append(chip('＋ Thêm chữ', newText));
      const sel = selectedMark();
      if (sel && sel.type === Mark.TEXT) options.append(chip('Sửa chữ', () => editText(sel)));
      addColors();
    } else if (tool === BRUSH) {
      addColors();
      addSizes();
    } else if (tool === MOSAIC) {
      addSizes();
    } else if (tool === WM) {
      options.append(chip(watermark() ? 'Sửa nội dung' : '＋ Thêm hình mờ', editWatermark));
      if (watermark()) {
        options.append(chip('Gỡ hình mờ', () => {
          const w = watermark();
          if (!w) return;
          pushUndo();
          marks.splice(marks.indexOf(w), 1);
          invalidate();
          updateUndo();
          refreshOptions();
        }));
      }
      addColors();
    }
  }

  function selectTool(t, user) {
    tool = t;
    toolBtns.forEach((b, k) => {
      b.classList.toggle('on', k === t);
      b.setAttribute('aria-pressed', k === t ? 'true' : 'false');
    });
    hint.textContent = HINTS[t];
    if (t === BRUSH || t === MOSAIC) select(-1);
    refreshOptions();
    if (user && loaded) beginTool();
  }

  /** Việc cần làm ngay khi vào một công cụ: mở bảng ký / hỏi nội dung chữ / hỏi nội dung hình mờ. */
  function beginTool() {
    if (tool === SIGN) {
      if (!signs.length) openPad();
    } else if (tool === TEXT) {
      if (!marks.some((m) => m.type === Mark.TEXT)) newText();
    } else if (tool === WM) {
      if (!watermark()) editWatermark();
    }
  }

  function pickColor(idx) {
    colorIndex = idx;
    const sel = selectedMark();
    if (tool === TEXT && sel && sel.type === Mark.TEXT && sel.color !== COLORS[idx]) {
      pushUndo();
      sel.color = COLORS[idx];
      invalidate();
      updateUndo();
    } else if (tool === WM && watermark() && watermark().color !== wmColor(COLORS[idx])) {
      pushUndo();
      watermark().color = wmColor(COLORS[idx]);
      invalidate();
      updateUndo();
    }
    refreshOptions();
  }

  // ------------------------------------------------------------ hoàn tác

  function json() {
    return Edits.marksToJson(marks);
  }

  function pushUndo(state = json()) {
    undoStack.push(state);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack.length = 0;
    updateUndo();
  }

  function updateUndo() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(json());
    setMarks(Edits.marksFromJson(undoStack.pop()));
    updateUndo();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(json());
    setMarks(Edits.marksFromJson(redoStack.pop()));
    updateUndo();
  }

  // ------------------------------------------------------------ chữ, hình mờ

  /** Góc để mục mới nằm thẳng theo chiều trang đang hiển thị. */
  function uprightAngle() {
    return (360 - page.rot) % 360;
  }

  /** Bề ngang trang như đang hiển thị (theo điểm ảnh của ảnh nền). */
  function shownW() {
    return page.rot % 180 === 0 ? W : H;
  }

  async function newText() {
    if (!loaded) return;
    const v = await prompt('Thêm văn bản', '', { multiline: true });
    if (!v || !loaded || destroyed) return;
    const m = Edits.newMark(Mark.TEXT);
    m.text = v;
    m.color = COLORS[colorIndex];
    m.size = (0.042 * shownW()) / W;
    m.angle = uprightAngle();
    // mỗi mục mới lệch xuống một chút để không chồng khít lên mục trước
    const cnt = marks.filter((o) => o.type === Mark.TEXT).length;
    m.x = 0.5;
    m.y = Math.min(0.9, 0.42 + 0.05 * (cnt % 8));
    pushUndo();
    marks.push(m);
    select(marks.length - 1);
    invalidate();
    updateUndo();
    refreshOptions();
  }

  async function editText(m) {
    const v = await prompt('Sửa văn bản', m.text || '', { multiline: true });
    if (!v || destroyed || marks.indexOf(m) < 0 || v === m.text) return;
    pushUndo();
    m.text = v;
    invalidate();
    updateUndo();
  }

  function watermark() {
    return marks.find((m) => m.type === Mark.WM) || null;
  }

  async function editWatermark() {
    if (!loaded) return;
    const cur = watermark();
    const v = await prompt('Nội dung hình mờ', cur ? cur.text : '', {});
    if (!v || !loaded || destroyed) return;
    let w = watermark();
    if (w && v === w.text) return;
    pushUndo();
    if (!w) {
      w = Edits.newMark(Mark.WM);
      w.color = wmColor(COLORS[colorIndex === 5 ? 0 : colorIndex]);
      w.size = 0.036;
      marks.push(w);
    }
    w.text = v;
    invalidate();
    updateUndo();
    refreshOptions();
  }

  // ------------------------------------------------------------ chữ ký

  async function loadSigns() {
    try {
      signs = await Store.signList();
    } catch (e) {
      signs = [];
    }
    urls.retain(new Set(signs.map((s) => s.name)));
    if (!destroyed && tool === SIGN) refreshOptions();
  }

  /** Đặt chữ ký (đã lưu trong thư viện) lên trang; ảnh được chép vào tài liệu. */
  async function placeSign(rec) {
    if (!loaded) return;
    const name = 'sg_' + rec.name;
    try {
      if (!(await Store.hasFile(doc, name))) await Store.putFile(doc, name, rec.blob);
      await render.loadSign(name);
    } catch (e) {
      toast('Không dùng được chữ ký: ' + msg(e));
      return;
    }
    if (destroyed) return;
    const m = Edits.newMark(Mark.SIGN);
    m.file = name;
    m.size = (0.34 * shownW()) / W;
    m.angle = uprightAngle();
    const cnt = marks.filter((o) => o.type === Mark.SIGN).length;
    m.x = Math.min(0.85, 0.5 + 0.04 * (cnt % 6));
    m.y = Math.min(0.9, 0.6 + 0.04 * (cnt % 6));
    pushUndo();
    marks.push(m);
    select(marks.length - 1);
    invalidate();
    updateUndo();
  }

  /** Khung ký tên: vẽ bằng ngón tay / chuột, xuất ảnh PNG nền trong suốt cắt sát nét ký. */
  function buildPad() {
    const pad = h('canvas', { 'aria-label': 'Khung ký tên' });
    const STROKE = 3.2;
    let paths = [];
    let cur = null;
    let ink = INKS[0];
    /** Ngón / bút đang ký (null: không có). Đa chạm: bỏ qua các ngón khác — lòng bàn tay tì vào khung khi đang ký. */
    let pid = null;
    /** Ngón đang ký chưa rời chỗ đặt xuống (mới có một chấm): có thể là lòng bàn tay tì xuống trước khi ký. */
    let still = false;
    /** Chỗ đặt xuống của từng ngón đang chạm. */
    const downs = new Map();
    const begin = (id, p) => {
      pid = id;
      still = true;
      try {
        pad.setPointerCapture(id);
      } catch (e) { /* con trỏ đã nhả */ }
      cur = { ink, pts: [...p] };
      paths.push(cur);
    };
    /** Khung bao mọi nét ký [trái, trên, phải, dưới]; null khi chưa ký gì. */
    const extent = () => {
      let b = null;
      for (const { pts } of paths) {
        for (let i = 0; i < pts.length; i += 2) {
          const x = pts[i], y = pts[i + 1];
          b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y];
        }
      }
      return b;
    };
    /**
     * Khung đổi cỡ giữa lúc ký (xoay máy ngang cho rộng rồi xoay lại): đưa chữ ký vào trọn trong khung mới — dời vừa đủ, chỉ
     * thu nhỏ khi không vừa. Không thì phần nằm ngoài vừa không nhìn thấy vừa bị cắt khỏi ảnh chữ ký.
     */
    const fit = () => {
      const cw = pad.clientWidth, ch = pad.clientHeight;
      const b = extent();
      if (!b || !cw || !ch || (b[0] >= 0 && b[1] >= 0 && b[2] <= cw && b[3] <= ch)) return;
      const edge = STROKE * 1.5;
      const bw = b[2] - b[0], bh = b[3] - b[1];
      const k = Math.min(1, (cw - 2 * edge) / Math.max(1, bw), (ch - 2 * edge) / Math.max(1, bh));
      const x0 = Math.max(edge, Math.min(b[0], cw - edge - bw * k)), y0 = Math.max(edge, Math.min(b[1], ch - edge - bh * k));
      for (const { pts } of paths) {
        for (let i = 0; i < pts.length; i += 2) {
          pts[i] = x0 + (pts[i] - b[0]) * k;
          pts[i + 1] = y0 + (pts[i + 1] - b[1]) * k;
        }
      }
    };
    /** Vẽ một nét: làm mượt bằng đường cong bậc hai qua trung điểm. */
    const trace = (ctx, p) => {
      const q = p.pts;
      ctx.strokeStyle = p.ink;
      ctx.beginPath();
      ctx.moveTo(q[0], q[1]);
      ctx.lineTo(q[0] + 0.01, q[1] + 0.01);
      let lx = q[0], ly = q[1];
      for (let i = 2; i + 1 < q.length; i += 2) {
        ctx.quadraticCurveTo(lx, ly, (q[i] + lx) / 2, (q[i + 1] + ly) / 2);
        lx = q[i];
        ly = q[i + 1];
      }
      ctx.lineTo(lx, ly);
      ctx.stroke();
    };
    const paint = () => {
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const cw = pad.clientWidth, ch = pad.clientHeight;
      if (!cw || !ch) return;
      if (pad.width !== Math.round(cw * dpr) || pad.height !== Math.round(ch * dpr)) {
        pad.width = Math.round(cw * dpr);
        pad.height = Math.round(ch * dpr);
      }
      const ctx = ctx2d(pad);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.strokeStyle = '#bdbdbd';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(20, ch * 0.74);
      ctx.lineTo(cw - 20, ch * 0.74);
      ctx.stroke();
      ctx.lineWidth = STROKE;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const p of paths) trace(ctx, p);
    };
    const local = (ev) => {
      const r = pad.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    };
    pad.addEventListener('pointerdown', (ev) => {
      // cùng con trỏ bấm lại khi nét trước chưa kết thúc = lần nhả trước không tới (nhả ngoài cửa sổ trình duyệt…): nét cũ
      // coi như xong — không thì khung ký không nhận nét nào nữa
      ev.preventDefault();
      downs.set(ev.pointerId, local(ev));
      if (pid != null && ev.pointerId !== pid) return;
      begin(ev.pointerId, local(ev));
      paint();
    });
    pad.addEventListener('pointermove', (ev) => {
      if (pid != null && still) {
        const from = downs.get(ev.pointerId), at = local(ev);
        if (from && Math.hypot(at[0] - from[0], at[1] - from[1]) > 6) {
          if (ev.pointerId !== pid && cur) {
            // lòng bàn tay tì xuống trước rồi nằm yên, ngón chạm sau di chuyển: ngón sau mới là ngón ký — bỏ chấm của lòng bàn tay
            paths.pop();
            begin(ev.pointerId, from);
          }
          still = false;
        }
      }
      if (ev.pointerId !== pid || !cur) return;
      // chuột đã nhả nút mà sự kiện nhả không tới: kết thúc nét, không vẽ theo con trỏ
      if (ev.pointerType === 'mouse' && ev.buttons === 0) {
        end(ev);
        return;
      }
      ev.preventDefault();
      const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [];
      for (const e of evs.length ? evs : [ev]) {
        cur.pts.push(...local(e));
      }
      paint();
    });
    const end = (ev) => {
      downs.delete(ev.pointerId);
      if (ev.pointerId !== pid) return;
      if (cur && ev.type === 'pointerup') {
        // chỗ nhấc tay cũng thuộc nét ký (ký nhanh thì nó cách xa điểm di chuyển cuối cùng)
        const [x, y] = local(ev);
        const n = cur.pts.length;
        if (x !== cur.pts[n - 2] || y !== cur.pts[n - 1]) cur.pts.push(x, y);
      }
      pid = null;
      cur = null;
      paint();
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
    pad.addEventListener('lostpointercapture', end);

    const reset = () => {
      paths = [];
      cur = null;
      pid = null;
      paint();
    };
    /** Ảnh PNG nền trong suốt cắt sát nét ký; null nếu chưa ký gì đáng kể. */
    const exportPng = async () => {
      const bounds = extent();
      if (!bounds) return null;
      const padding = STROKE * 1.5;
      const l = Math.max(0, bounds[0] - padding), t = Math.max(0, bounds[1] - padding);
      const r = Math.min(pad.clientWidth, bounds[2] + padding), b = Math.min(pad.clientHeight, bounds[3] + padding);
      const w = Math.round(r - l), hh = Math.round(b - t);
      if (w < 24 && hh < 24) return null;
      // xuất ở mật độ cao để chữ ký còn nét khi phóng to trên trang
      const k = 3;
      const c = makeCanvas(Math.max(8, w) * k, Math.max(8, hh) * k);
      try {
        const ctx = ctx2d(c);
        ctx.setTransform(k, 0, 0, k, -l * k, -t * k);
        ctx.lineWidth = STROKE;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (const p of paths) trace(ctx, p);
        return await toBlob(c, 'image/png');
      } finally {
        release(c);
      }
    };

    const inkBtns = INKS.map((c, k) => {
      const sw = h('button.swatch', { type: 'button', 'aria-label': INK_NAMES[k], title: INK_NAMES[k], onclick: () => {
        ink = c;
        inkBtns.forEach((b, i) => b.classList.toggle('on', i === k));
      } });
      sw.style.background = c;
      return sw;
    });
    inkBtns[0].classList.add('on');
    const layer = h('div.pad-layer', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ký tên' },
      h('div.cap', { text: 'Ký vào khung bên dưới' }),
      pad,
      h('div.inks', inkBtns),
      h('div.btns',
        button('Đóng', 'plain', () => closePad()),
        button('Ký lại', 'plain', reset),
        button('Lưu chữ ký', 'primary', savePad)));
    let size = '';
    const ro = new ResizeObserver(() => {
      const now = pad.clientWidth + 'x' + pad.clientHeight;
      if (pad.clientWidth && now !== size) {
        if (size) fit();
        size = now;
      }
      paint();
    });
    ro.observe(pad);
    return { el: layer, reset, exportPng, paint, dispose: () => ro.disconnect() };
  }

  function openPad() {
    if (!loaded) return;
    padOpen = true;
    padLayer.reset();
    padLayer.el.hidden = false;
    padLayer.paint();
    blockTaps();
  }

  function closePad() {
    padOpen = false;
    padLayer.el.hidden = true;
    blockTaps();
  }

  async function savePad() {
    // máy chậm mã hoá ảnh lâu hơn khoảng chặn chạm đúp: bấm lần nữa không được thêm một chữ ký y hệt
    if (padSaving) return;
    padSaving = true;
    let rec = null;
    try {
      const blob = await padLayer.exportPng();
      if (!blob) {
        toast('Hãy ký vào khung trước khi lưu');
        return;
      }
      rec = await Store.signAdd(blob);
    } catch (e) {
      toast('Không lưu được chữ ký: ' + msg(e));
      return;
    } finally {
      padSaving = false;
    }
    closePad();
    await loadSigns();
    placeSign(rec);
  }

  // ------------------------------------------------------------ nạp ảnh nền, kết thúc

  async function load() {
    try {
      await loadSigns();
      const b = await Processor.markupBase(doc, page);
      if (!b) throw new Error('không đọc được ảnh trang');
      if (destroyed) {
        release(b);
        return;
      }
      base = b;
      W = b.width;
      H = b.height;
      cv.width = W;
      cv.height = H;
      await render.prepare(marks);
      if (destroyed) return;
      view.setSize(W, H, page.rot);
      loaded = true;
      spinner.hidden = true;
      redraw();
      beginTool();
    } catch (e) {
      if (!destroyed) {
        toast('Không mở được trang để chỉnh sửa');
        closeScreen(screen);
      }
    }
  }

  function done() {
    if (!loaded) return;
    const out = json();
    closeScreen(screen);
    if (opts.onApply) opts.onApply(out);
  }

  const screen = {
    el,
    onBack() {
      if (padOpen) {
        closePad();
        return false;
      }
      return json() === opened || confirmDiscard(screen, 'Những gì vừa đánh dấu sẽ không được lưu.');
    },
    /** Phím Esc đóng khung ký tên (nó không phải hộp thoại của ui.js). */
    onEscape() {
      if (!padOpen) return false;
      closePad();
      return true;
    },
    onDestroy() {
      destroyed = true;
      view.destroy();
      padLayer.dispose();
      render.release();
      urls.clear();
      release(base);
      base = null;
    },
  };
  /** Cho kiểm thử tự động. */
  screen.debug = { view, marks: () => marks, size: () => [W, H], loaded: () => loaded };
  selectTool(tool, false);
  updateUndo();
  pushScreen(screen);
  load();
  return screen;
}
