// Màn hình chỉnh sửa trang (EditorActivity của bản Android): xem từng trang, phóng to bằng hai ngón, thanh công cụ ba nhóm
// Ảnh / Đánh dấu / Trang, bảng bộ lọc (có kết hợp nhiều bộ lọc), xoay, cắt lại, so sánh, chụp lại, xoá trang.
// Mọi chỉnh sửa lưu ngay vào tài liệu (không phá huỷ); ảnh kết quả do processor.js dựng lại ở nền.
import {
  h, icon, iconButton, toolButton, guard, toast, confirm, prompt, progress, pushScreen, closeScreen, goBack, msg,
} from '../ui.js';
import { Filter } from '../core.js';
import * as Store from '../store.js';
import * as Processor from '../processor.js';
import { PageView } from '../pageview.js';
import { Urls, release, rotate, toJpeg, ctx2d } from '../imaging.js';
import { pickImages } from '../capture.js';
import { replaceImage } from '../importer.js';
import { openCrop } from './crop.js';
import { openErase } from './erase.js';
import { openMarkup } from './markup.js';
import { openDocument } from './document.js';
import { headerDialog } from '../header.js';
import { collageMenu } from '../collage.js';
import { Mark } from '../edits.js';

const TAB_NAMES = ['Ảnh', 'Đánh dấu', 'Trang'];
/** Thứ tự bộ lọc trong bảng (như bản Android). */
const FILTER_MODES = [
  Filter.ORIGINAL, Filter.LIGHTEN, Filter.MAGIC, Filter.MAGIC_PRO, Filter.FLATTEN, Filter.DENOISE, Filter.NO_SHADOW, Filter.NO_HAND,
  Filter.BW, Filter.GRAY,
];
const PREVIEW_DIM = 900;
const THUMB_DIM = 220;

/**
 * Mở màn hình chỉnh sửa. opts.isNew: tài liệu vừa quét (còn là bản nháp) — ✓ thì lưu và mở màn hình tài liệu, Quay lại
 * thì hỏi bỏ.
 */
export function openEditor(doc, index, opts = {}) {
  const isNew = !!opts.isNew;
  const urls = new Urls();
  let idx = Math.max(0, Math.min(doc.pages.length - 1, index | 0));
  let dirty = false;
  let destroyed = false;
  let finishing = false;
  let filterOpen = false, combine = false, applyAll = false;
  let filterBackup = null;
  let showSeq = 0, thumbSeq = 0;
  let comparing = false;
  /** Góc xoay mà từng ảnh kết quả đã được dựng (để xoay tạm ảnh cũ trong lúc chờ ảnh mới). */
  const outRot = new Map();
  /** Trang đã báo lỗi (không báo lại mỗi lần vẽ). */
  const reported = new Set();

  // ------------------------------------------------------------ khung

  const titleBtn = h('button.title.link', { type: 'button', 'aria-label': 'Đổi tên tài liệu', onclick: guard(rename) });
  const imgEl = h('img', { alt: 'Trang đang sửa', draggable: 'false', decoding: 'async' });
  const busyEl = h('div.busy', { hidden: true }, h('div.spinner'));
  const view = new PageView({
    onSwipe(dir) {
      if (!filterOpen) go(idx + dir);
    },
  });
  view.content.appendChild(imgEl);
  const bannerEl = h('div.finger-banner', { hidden: true },
    h('span', { text: 'Phát hiện ngón tay. Thử bộ lọc Thần kỳ.' }),
    h('button.go', { type: 'button', text: 'Gỡ bỏ', onclick: guard(removeFinger) }),
    iconButton('close', 'Đóng lời nhắc', closeBanner));
  view.el.append(busyEl, bannerEl);

  const comparePill = h('button.pill', { type: 'button', 'aria-label': 'So sánh với ảnh gốc (nhấn giữ)' }, icon('compare'), h('span', { text: 'So sánh' }));
  const indicator = h('span', { 'aria-live': 'polite' });
  const prevBtn = iconButton('chevron_left', 'Trang trước', () => go(idx - 1));
  const nextBtn = iconButton('chevron_right', 'Trang sau', () => go(idx + 1));

  const tabEls = TAB_NAMES.map((name, i) => h('button.tab', { type: 'button', role: 'tab', text: name, onclick: () => selectTab(i, true) }));
  const tools = h('div.tools.scroll-x');
  const anchors = [];
  const group = (i, list) => {
    list.forEach(([ic, label, fn], k) => {
      const b = toolButton(ic, label, fn, k === 0 && i > 0 ? 'tool.sep' : 'tool');
      if (k === 0) anchors[i] = b;
      tools.append(b);
    });
  };
  group(0, [
    ['crop', 'Cắt', recrop],
    ['rotate_left', 'Bên trái', rotateLeft],
    ['filter', 'Bộ lọc', toggleFilter],
    ['erase', 'Xóa thông minh', erase],
    ['camera', 'Chụp lại', retake],
  ]);
  group(1, [
    ['sign', 'Ký tên', () => markup(Mark.SIGN)],
    ['text', 'Thêm văn bản', () => markup(Mark.TEXT)],
    ['brush', 'Brush', () => markup(Mark.BRUSH)],
    ['mosaic', 'Khảm', () => markup(Mark.MOSAIC)],
    ['watermark', 'Thêm hình mờ', () => markup(Mark.WM)],
  ]);
  group(2, [
    ['collage', 'Cắt dán', collage],
    ['header', 'Tiêu đề trang', header],
  ]);
  tools.addEventListener('scroll', () => {
    // nhóm đang nằm ở mép trái của dải công cụ
    let on = 0;
    for (let i = 0; i < anchors.length; i++) if (anchors[i].offsetLeft - 48 <= tools.scrollLeft) on = i;
    if (tools.scrollLeft + tools.clientWidth >= tools.scrollWidth - 2 && tools.scrollLeft > 0) on = anchors.length - 1;
    selectTab(on, false);
  }, { passive: true });
  const toolArea = h('div.col',
    h('div.tabs', { role: 'tablist' }, tabEls),
    h('div.toolbar', tools, h('button.done', { type: 'button', 'aria-label': 'Xong', title: 'Xong', onclick: guard(() => finish()) }, icon('check'))));

  // bảng bộ lọc
  const filterItems = FILTER_MODES.map((mode) => {
    const cv = h('canvas', { width: 128, height: 160 });
    const item = h('button.filter-item', { type: 'button', onclick: guard(() => filterTapped(mode)) }, cv, h('span', { text: Filter.name(mode) }));
    item.cv = cv;
    return item;
  });
  const combineBtn = checkRow('Kết hợp nhiều bộ lọc', () => {
    combine = !combine;
    updateChecks();
  });
  const applyAllBtn = checkRow('Áp dụng cho tất cả trang', () => {
    applyAll = !applyAll;
    updateChecks();
    const p = current();
    if (applyAll && p) applyFilter(p.filter);
  });
  const filterTitle = h('div.title', { 'aria-label': 'Tiêu đề bộ lọc', text: 'Bộ lọc' });
  const filterPanel = h('div.filter-panel', { hidden: true },
    h('div.filter-strip.scroll-x', filterItems),
    combineBtn, applyAllBtn,
    h('div.sheet-bar',
      iconButton('close', 'Hủy bộ lọc', () => closeFilter(false)),
      filterTitle,
      iconButton('check', 'Đóng bộ lọc', () => closeFilter(true), 'ok')));

  const el = h('section.screen.dark.s-editor', { 'aria-label': 'Chỉnh sửa' },
    h('div.topbar',
      iconButton('back', 'Quay lại', goBack),
      titleBtn,
      iconButton('delete', 'Xoá trang', deleteCurrent)),
    h('div.editor-sub', h('span.spacer'), comparePill),
    view.el,
    h('div.pager', prevBtn, indicator, nextBtn),
    toolArea,
    filterPanel);

  function checkRow(label, fn) {
    return h('button.check', { type: 'button', role: 'checkbox', 'aria-checked': 'false', onclick: fn }, h('span.box', icon('check')), h('span', { text: label }));
  }

  function updateChecks() {
    combineBtn.setAttribute('aria-checked', combine ? 'true' : 'false');
    applyAllBtn.setAttribute('aria-checked', applyAll ? 'true' : 'false');
  }

  function selectTab(i, scroll) {
    tabEls.forEach((t, k) => t.setAttribute('aria-selected', k === i ? 'true' : 'false'));
    if (scroll) tools.scrollTo({ left: Math.max(0, anchors[i].offsetLeft - 8), behavior: 'smooth' });
  }

  function current() {
    return doc.pages[idx] || null;
  }

  // ------------------------------------------------------------ hiển thị

  function updateIndicator() {
    const n = doc.pages.length;
    indicator.textContent = (idx + 1) + '/' + n;
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx >= n - 1;
    titleBtn.textContent = doc.title;
  }

  function updateBanner() {
    const p = current();
    // bộ lọc đã gỡ ngón tay (Thần kỳ, Làm phẳng): không cần nhắc
    bannerEl.hidden = !(p && p.finger === 1 && !p.fingerOff && !Filter.removesFingers(p.filter) && !filterOpen);
  }

  async function setImage(url, rot, token) {
    const im = new Image();
    im.src = url;
    try {
      await im.decode();
    } catch (e) {
      return false;
    }
    if (token !== showSeq || destroyed) return false;
    imgEl.src = url;
    view.setSize(im.naturalWidth, im.naturalHeight, rot);
    return true;
  }

  /** Vẽ trang hiện tại: ảnh kết quả nếu đã đúng tham số; không thì ảnh cũ (xoay tạm) hoặc ảnh nắn nhanh, kèm vòng chờ. */
  async function show() {
    const p = current();
    if (!p || destroyed || comparing) return;
    const token = ++showSeq;
    const cur = Processor.isCurrent(p);
    const err = cur ? null : Processor.lastError(doc, p);
    busyEl.hidden = cur || !!err;
    if (err && !reported.has(p.id + '/' + Processor.outName(p))) {
      reported.add(p.id + '/' + Processor.outName(p));
      toast('Lỗi xử lý trang: ' + msg(err));
    }
    try {
      if (cur) {
        outRot.set(p.out, p.rot);
        const b = await Store.getFile(doc, p.out);
        if (token !== showSeq || destroyed) return;
        if (!b) {
          // ảnh kết quả không còn (nơi lưu bị dọn): dựng lại
          p.out = null;
          Processor.ensure(doc, p, true);
          show();
          return;
        }
        if (!(await setImage(urls.get('o/' + p.out, b), 0, token))) {
          const key = 'o/' + p.out;
          // file không giải mã được: dựng lại thay vì để trang trắng
          if (token === showSeq && !destroyed && (await Processor.remake(doc, p, true))) {
            urls.drop(key);
            show();
          }
          return;
        }
        urls.retain(new Set(['o/' + p.out]));
        return;
      }
      // ảnh kết quả cũ (khác bộ lọc / góc xoay): giữ trên màn hình, xoay tạm cho đúng hướng
      if (p.out && outRot.has(p.out)) {
        const b = await Store.getFile(doc, p.out);
        if (token !== showSeq || destroyed) return;
        if (b && (await setImage(urls.get('o/' + p.out, b), (p.rot - outRot.get(p.out) + 360) % 360, token))) return;
      }
      const key = 'pv/' + Processor.warpName(p);
      if (!urls.has(key)) {
        const c = await Processor.quickWarp(doc, p, PREVIEW_DIM, false);
        if (!c) return;
        let blob;
        try {
          blob = await toJpeg(c, 0.85);
        } finally {
          release(c);
        }
        if (token !== showSeq || destroyed) return;
        urls.get(key, blob);
      }
      await setImage(urls.peek(key), p.rot, token);
    } catch (e) {
      if (!destroyed && e && e.name !== 'Cancelled') console.error(e);
    }
  }

  function go(i) {
    if (i < 0 || i >= doc.pages.length || i === idx) return;
    idx = i;
    view.resetZoom();
    refresh();
    if (filterOpen) refreshFilterPanel();
  }

  function refresh() {
    updateIndicator();
    updateBanner();
    show();
  }

  function schedule(p) {
    dirty = true;
    Processor.ensure(doc, p, p === current());
    if (p === current()) show();
  }

  // so sánh: nhấn giữ để xem ảnh gốc
  comparePill.addEventListener('pointerdown', async (ev) => {
    const p = current();
    if (!p || comparing) return;
    ev.preventDefault();
    comparing = true;
    comparePill.classList.add('on');
    try {
      comparePill.setPointerCapture(ev.pointerId);
    } catch (e) { /* con trỏ đã nhả */ }
    const token = ++showSeq;
    const b = await Store.getFile(doc, p.src);
    if (!comparing || token !== showSeq || !b) return;
    busyEl.hidden = true;
    await setImage(urls.get('s/' + p.src, b), 0, token);
  });
  const endCompare = () => {
    if (!comparing) return;
    comparing = false;
    comparePill.classList.remove('on');
    show();
  };
  comparePill.addEventListener('pointerup', endCompare);
  comparePill.addEventListener('pointercancel', endCompare);
  comparePill.addEventListener('lostpointercapture', endCompare);
  comparePill.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // ------------------------------------------------------------ bộ lọc

  function toggleFilter() {
    if (filterOpen) {
      closeFilter(true);
      return;
    }
    filterBackup = new Map(doc.pages.map((p) => [p.id, p.filter]));
    // trang đang dùng bộ lọc kết hợp: mở sẵn chế độ kết hợp (chạm tiếp là thêm / bớt, không thay cả tập)
    const p = current();
    if (p && Filter.isCombo(p.filter)) combine = true;
    updateChecks();
    filterOpen = true;
    filterPanel.hidden = false;
    toolArea.hidden = true;
    updateBanner();
    refreshFilterPanel();
  }

  /** keep = false: trả các trang về bộ lọc lúc mở bảng. */
  function closeFilter(keep) {
    if (!filterOpen) return;
    if (!keep && filterBackup) {
      let any = false;
      for (const p of doc.pages) {
        const old = filterBackup.get(p.id);
        if (old != null && old !== p.filter) {
          p.filter = old;
          any = true;
          schedule(p);
        }
      }
      if (any) Store.save(doc);
    }
    filterBackup = null;
    filterOpen = false;
    filterPanel.hidden = true;
    toolArea.hidden = false;
    thumbSeq++;
    updateBanner();
  }

  function refreshSelection() {
    const p = current();
    if (!p) return;
    FILTER_MODES.forEach((m, k) => {
      // bộ lọc kết hợp: mọi bộ lọc trong tập đều được đánh dấu
      const sel = m === Filter.ORIGINAL ? p.filter === Filter.ORIGINAL : Filter.has(p.filter, m);
      filterItems[k].classList.toggle('on', sel);
      filterItems[k].setAttribute('aria-pressed', sel ? 'true' : 'false');
    });
    filterTitle.textContent = Filter.isCombo(p.filter) ? 'Bộ lọc: ' + Filter.name(p.filter) : 'Bộ lọc';
  }

  /** Vẽ ảnh mẫu của từng bộ lọc cho trang hiện tại. */
  async function refreshFilterPanel() {
    refreshSelection();
    const p = current();
    if (!p) return;
    const token = ++thumbSeq;
    const rot = p.rot;
    let base = null;
    try {
      base = await Processor.quickWarp(doc, p, THUMB_DIM, true);
      if (!base) return;
      for (let k = 0; k < FILTER_MODES.length; k++) {
        if (token !== thumbSeq || destroyed) return;
        const c = await Processor.process(base, null, FILTER_MODES[k], true);
        const r = rotate(c, rot);
        try {
          if (token !== thumbSeq || destroyed) return;
          const cv = filterItems[k].cv;
          const ctx = ctx2d(cv);
          // lấp đầy khung, cắt phần thừa
          const s = Math.max(cv.width / r.width, cv.height / r.height);
          const dw = r.width * s, dh = r.height * s;
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.drawImage(r, (cv.width - dw) / 2, (cv.height - dh) / 2, dw, dh);
        } finally {
          if (r !== c) release(r);
          release(c);
        }
      }
    } catch (e) {
      // thiếu bộ nhớ khi dựng ảnh mẫu: bỏ qua
    } finally {
      release(base);
    }
  }

  function applyFilter(mode) {
    const cur = current();
    if (!cur) return;
    if (applyAll) {
      for (const p of doc.pages) {
        if (p.filter !== mode) {
          p.filter = mode;
          schedule(p);
        }
      }
    } else if (cur.filter !== mode) {
      cur.filter = mode;
      schedule(cur);
    }
    Store.save(doc);
    refreshSelection();
    updateBanner();
  }

  /** Chạm một bộ lọc: chế độ thường thay bộ lọc của trang; chế độ kết hợp thêm / bớt bộ lọc đó (Nguyên gốc: bỏ hết). */
  function filterTapped(mode) {
    const cur = current();
    if (!cur) return;
    if (!combine || mode === Filter.ORIGINAL) applyFilter(mode);
    else applyFilter(Filter.toggle(cur.filter, mode));
  }

  function removeFinger() {
    const p = current();
    if (!p) return;
    if (!Filter.removesFingers(p.filter)) {
      p.filter = Filter.MAGIC_PRO;
      Store.save(doc);
      schedule(p);
    }
    updateBanner();
  }

  function closeBanner() {
    const p = current();
    if (!p) return;
    p.fingerOff = true;
    Store.save(doc);
    updateBanner();
  }

  // ------------------------------------------------------------ thao tác

  function rotateLeft() {
    const p = current();
    if (!p) return;
    // trang xoay thì vùng đang xem không còn ý nghĩa -> về vừa khung
    view.resetZoom();
    p.rot = (p.rot + 270) % 360;
    Store.save(doc);
    schedule(p);
    if (filterOpen) refreshFilterPanel();
  }

  function recrop() {
    const p = current();
    if (!p) return;
    openCrop({
      doc,
      page: p,
      mode: 'recrop',
      onDone() {
        view.resetZoom();
        schedule(p);
      },
    });
  }

  async function retake() {
    const p = current();
    if (!p) return;
    const files = await pickImages({ capture: true });
    if (!files.length || destroyed || doc.pages.indexOf(p) < 0) return;
    const r = await replaceImage(doc, p, files[0]);
    if (!r.ok || destroyed) return;
    reported.clear();
    view.resetZoom();
    cropAfterRetake(p, r.found);
  }

  function cropAfterRetake(p, found) {
    openCrop({
      doc,
      page: p,
      mode: 'new',
      found,
      onDone: () => schedule(p),
      // ảnh cũ đã được thay: bỏ màn hình cắt thì dùng vùng do máy tìm
      onCancel: () => schedule(p),
      async onRetake(cropScreen) {
        const files = await pickImages({ capture: true });
        if (!files.length || doc.pages.indexOf(p) < 0) return;
        const r = await replaceImage(doc, p, files[0]);
        if (!r.ok) return;
        closeScreen(cropScreen);
        cropAfterRetake(p, r.found);
      },
    });
  }

  /**
   * Chạy fn(trang) khi trang hiện tại đã có ảnh nắn phẳng đúng với vùng cắt (Xóa thông minh / Đánh dấu vẽ trên ảnh đó);
   * trang còn đang xử lý thì hiện hộp thoại chờ.
   */
  async function whenReady(fn) {
    const p = current();
    if (!p) return;
    const ok = () => Processor.isCurrent(p) && p.warp === Processor.warpName(p);
    if (!ok()) {
      const wait = progress('Đang xử lý ảnh…');
      try {
        Processor.ensure(doc, p, true);
        await new Promise((resolve) => {
          if (!Processor.isPending(doc, p)) {
            resolve();
            return;
          }
          const off = doc.listen((ev) => {
            if (ev.type === 'deleted' || (ev.type === 'page' && ev.page === p) || !Processor.isPending(doc, p)) {
              off();
              resolve();
            }
          });
        });
      } finally {
        wait.close();
      }
      if (destroyed || doc.deleted || doc.pages.indexOf(p) < 0) return;
      if (!ok()) {
        const e = Processor.lastError(doc, p);
        toast('Lỗi xử lý trang: ' + msg(e));
        return;
      }
    }
    fn(p);
  }

  function erase() {
    whenReady((p) => openErase(doc, p, {
      onApply(json) {
        if (json === p.erase) return;
        p.erase = json;
        Store.save(doc);
        schedule(p);
      },
    }));
  }

  function markup(tool) {
    whenReady((p) => openMarkup(doc, p, tool, {
      onApply(json) {
        if (json === p.marks) return;
        p.marks = json;
        Store.save(doc);
        schedule(p);
      },
    }));
  }

  async function header() {
    const changed = await headerDialog(doc);
    if (!changed || destroyed) return;
    dirty = true;
    // tiêu đề in trên mọi trang: trang nào đổi thì dựng lại
    for (const p of doc.pages) Processor.ensure(doc, p, p === current());
    show();
  }

  function collage() {
    collageMenu(doc, {
      onCreated(newDoc) {
        // tài liệu ghép là tài liệu riêng: mở ra để xem / xuất
        openDocument(newDoc);
      },
    });
  }

  async function deleteCurrent() {
    const p = current();
    if (!p) return;
    if (!(await confirm('Xoá trang này?', null, 'Xoá'))) return;
    if (doc.pages.indexOf(p) < 0 || destroyed) return; // đã xoá (bấm xoá hai lần)
    const last = doc.pages.length === 1;
    try {
      if (last) await Store.deleteDoc(doc);
      else await Store.removePage(doc, p);
    } catch (e) {
      toast('Không xoá được trang: ' + msg(e));
      Processor.ensureAll(doc, idx); // việc dựng ảnh của trang này có thể đã bị bỏ giữa chừng
      return;
    }
    dirty = true;
    if (last) {
      if (!destroyed) closeScreen(screen);
      return;
    }
    idx = Math.min(idx, doc.pages.length - 1);
    view.resetZoom();
    refresh();
    if (filterOpen) refreshFilterPanel();
    // số trang đổi -> tiêu đề trang (nếu có đánh số) của các trang còn lại đổi theo
    Processor.ensureAll(doc, idx);
  }

  async function rename() {
    const v = await prompt('Đổi tên tài liệu', doc.title, { okLabel: 'Đổi tên' });
    if (!v || v === doc.title || destroyed) return;
    try {
      await Store.rename(doc, v);
    } catch (e) {
      toast('Không đổi được tên: ' + msg(e));
      return;
    }
    dirty = true;
    updateIndicator();
  }

  /** ✓: chờ xử lý xong, lưu tài liệu (hết là bản nháp), về / mở màn hình tài liệu. */
  async function finish() {
    if (finishing || destroyed) return;
    finishing = true;
    try {
      if (filterOpen) closeFilter(true);
      if (Processor.busy(doc) || doc.pages.some((p) => !Processor.isCurrent(p))) {
        const wait = progress('Đang xử lý ảnh…');
        try {
          await Processor.whenIdle(doc);
        } finally {
          wait.close();
        }
      }
      if (destroyed || doc.deleted) return;
      // chỉ xem mà không sửa gì thì giữ nguyên thời điểm sửa (không đẩy tài liệu lên đầu danh sách)
      const was = [doc.draft, doc.modified];
      if (doc.draft || dirty) doc.modified = Date.now();
      doc.draft = false;
      try {
        await Store.save(doc);
      } catch (e) {
        // không ghi được (trình duyệt hết chỗ…): ở lại màn hình này, tài liệu vẫn là bản đang quét dở như trên đĩa
        [doc.draft, doc.modified] = was;
        if (!destroyed) toast('Không lưu được tài liệu: ' + msg(e), 4000);
        return;
      }
      closeScreen(screen);
      if (isNew) openDocument(doc);
    } finally {
      finishing = false;
    }
  }

  async function discard() {
    if (!(await confirm('Bỏ tài liệu này?', 'Các trang vừa nhập sẽ không được lưu.', 'Bỏ'))) return;
    if (destroyed) return;
    try {
      await Store.deleteDoc(doc);
    } catch (e) {
      toast('Không bỏ được tài liệu: ' + msg(e));
      return;
    }
    if (!destroyed) closeScreen(screen);
  }

  const off = doc.listen((ev) => {
    if (destroyed) return;
    if (ev.type === 'deleted') {
      closeScreen(screen);
      return;
    }
    if (ev.type === 'page') {
      if (ev.page === current()) {
        updateBanner();
        show();
      } else if (ev.error) {
        toast('Lỗi xử lý trang ' + (doc.pages.indexOf(ev.page) + 1) + ': ' + msg(ev.error));
      }
    }
  });

  const onKey = (ev) => {
    if (el.getAttribute('aria-hidden') === 'true' || document.querySelector('.modal-layer')) return;
    if (ev.key === 'ArrowLeft') go(idx - 1);
    else if (ev.key === 'ArrowRight') go(idx + 1);
  };
  document.addEventListener('keydown', onKey);

  const screen = {
    el,
    onShow() {
      if (doc.deleted || !doc.pages.length) {
        setTimeout(() => closeScreen(screen), 0);
        return;
      }
      idx = Math.min(idx, doc.pages.length - 1);
      refresh();
      Processor.ensureAll(doc, idx);
    },
    onBack() {
      if (finishing) return false;
      if (filterOpen) {
        closeFilter(true);
        return false;
      }
      if (isNew && doc.draft) {
        discard();
        return false;
      }
      finish();
      return false;
    },
    onDestroy() {
      destroyed = true;
      off();
      document.removeEventListener('keydown', onKey);
      view.destroy();
      urls.clear();
      Store.release(doc);
    },
  };
  /** Cho kiểm thử tự động. */
  screen.debug = { view, index: () => idx, doc };
  selectTab(0, false);
  updateChecks();
  pushScreen(screen);
  return screen;
}
