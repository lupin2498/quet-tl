// Màn hình tài liệu (DocumentActivity của bản Android): các trang đã xử lý, Thêm / Sửa / Chia sẻ / Word / Lưu PDF / Lưu ảnh.
import {
  h, iconButton, toolButton, toast, menu, confirm, prompt, pushScreen, closeScreen, goBack, guard, msg,
} from '../ui.js';
import * as Store from '../store.js';
import * as Processor from '../processor.js';
import * as Exporter from '../exporter.js';
import * as WordExport from '../wordexport.js';
import { Urls } from '../imaging.js';
import { pickImages } from '../capture.js';
import { addImages, replaceImage } from '../importer.js';
import { openCrop } from './crop.js';
import { openEditor } from './editor.js';

export function openDocument(doc) {
  const urls = new Urls();
  let destroyed = false;
  let adding = false;
  const cards = new Map();
  const cardOf = new WeakMap();

  const titleEl = h('div.title', { text: doc.title });
  const pagesEl = h('div.pages');
  const el = h('section.screen', { 'aria-label': 'Tài liệu' },
    h('div.topbar',
      iconButton('back', 'Quay lại', goBack),
      titleEl,
      iconButton('edit', 'Đổi tên', rename),
      iconButton('more', 'Tùy chọn khác', more)),
    h('div.grow.scroll-y', pagesEl),
    h('div.bottom-bar',
      toolButton('add_photo', 'Thêm', add, 'bar-btn'),
      toolButton('edit', 'Sửa', () => edit(firstVisible()), 'bar-btn'),
      toolButton('share', 'Chia sẻ', share, 'bar-btn'),
      toolButton('word', 'Word', word, 'bar-btn'),
      toolButton('pdf', 'Lưu PDF', () => Exporter.exportPdf(doc, false), 'bar-btn'),
      toolButton('download', 'Lưu ảnh', () => Exporter.exportImages(doc, false), 'bar-btn')));

  // ------------------------------------------------------------ các trang

  // Chỉ giữ ảnh của các trang quanh chỗ đang xem: nạp hết một lượt thì tài liệu 300 trang là vài trăm MB, iPhone đóng
  // thẻ ngay khi mở tài liệu. root phải là khung cuộn thì rootMargin mới có tác dụng.
  const watcher = window.IntersectionObserver ? new window.IntersectionObserver((list) => {
    if (destroyed) return;
    for (const e of list) {
      const c = cardOf.get(e.target);
      c.near = e.isIntersecting;
      if (c.near) update(c.page, c, null);
      else letGo(c);
    }
  }, { root: pagesEl.parentElement, rootMargin: '200% 0px' }) : null;

  function render() {
    titleEl.textContent = doc.title;
    const n = doc.pages.length;
    const keep = new Set();
    const order = [];
    for (let i = 0; i < n; i++) {
      const p = doc.pages[i];
      let c = cards.get(p.id);
      if (!c) {
        const img = h('img', { alt: 'Trang ' + (i + 1), draggable: 'false', decoding: 'async', loading: 'lazy', hidden: true });
        const badge = h('span.badge');
        const note = h('div.err', { hidden: true });
        const spin = h('div.spinner', { hidden: true });
        const btn = h('button.page-card', { type: 'button', onclick: guard(() => edit(doc.pages.indexOf(p))) }, img, spin, note, badge);
        c = { page: p, el: btn, img, badge, note, spin, shown: null, near: !watcher };
        cards.set(p.id, c);
        cardOf.set(btn, c);
        // chưa biết cỡ ảnh: chừa chỗ theo khổ A4, lúc ảnh hiện ra các trang bên dưới không bị đẩy đi
        btn.style.aspectRatio = '1 / 1.414';
        if (watcher) watcher.observe(btn);
      }
      c.page = p;
      c.badge.textContent = (i + 1) + '/' + n;
      c.el.setAttribute('aria-label', 'Trang ' + (i + 1));
      order.push(c.el);
      update(p, c, keep);
    }
    for (const [id, c] of cards) {
      if (!doc.page(id)) {
        if (watcher) watcher.unobserve(c.el);
        c.el.remove();
        cards.delete(id);
      }
    }
    // giữ đúng thứ tự trang
    order.forEach((node, i) => {
      if (pagesEl.children[i] !== node) pagesEl.insertBefore(node, pagesEl.children[i] || null);
    });
    urls.retain(keep);
  }

  /** Trang đã ra xa chỗ đang xem: trả ảnh lại, giữ nguyên chiều cao thẻ để vị trí cuộn không nhảy. */
  function letGo(c) {
    if (!c.shown) return;
    if (c.img.naturalWidth) c.el.style.aspectRatio = c.img.naturalWidth + ' / ' + c.img.naturalHeight;
    c.img.onerror = null;
    c.img.removeAttribute('src');
    c.img.hidden = true;
    urls.drop(c.shown);
    c.shown = null;
  }

  function update(p, c, keep) {
    const cur = Processor.isCurrent(p);
    const err = cur ? null : Processor.lastError(doc, p);
    c.spin.hidden = cur || !!err;
    c.note.hidden = !err;
    if (err) c.el.style.aspectRatio = '';
    if (err) c.note.textContent = 'Trang này không xử lý được — hãy mở Sửa để chụp lại hoặc xoá trang.';
    // đang xử lý lại: giữ ảnh cũ trên màn hình
    const name = p.out;
    if (!name) {
      c.img.hidden = true;
      c.shown = null;
      return;
    }
    if (!c.near) return;
    const key = p.id + '/' + name;
    if (keep) keep.add(key);
    if (c.shown === key) return;
    c.shown = key;
    Store.getFile(doc, name).then((b) => {
      if (destroyed || c.shown !== key) return;
      if (!b) {
        if (cur) {
          // ảnh kết quả không còn (nơi lưu bị dọn): dựng lại
          p.out = null;
          c.shown = null;
          Processor.ensure(doc, p);
          render();
        }
        return;
      }
      c.img.onerror = () => {
        if (destroyed || c.shown !== key || p.out !== name) return;
        // file không giải mã được: dựng lại thay vì để trang trắng
        Processor.remake(doc, p).then((ok) => {
          if (!ok || destroyed) return;
          urls.drop(key);
          c.shown = null;
          render();
        }).catch(() => {});
      };
      c.img.onload = () => {
        c.el.style.aspectRatio = '';
      };
      c.img.src = urls.get(key, b);
      c.img.hidden = false;
    }).catch(() => {});
  }

  function firstVisible() {
    const top = pagesEl.parentElement.getBoundingClientRect().top;
    for (let i = 0; i < doc.pages.length; i++) {
      const c = cards.get(doc.pages[i].id);
      if (c && c.el.getBoundingClientRect().bottom > top + 40) return i;
    }
    return 0;
  }

  function edit(i) {
    if (!doc.pages.length) {
      toast('Tài liệu không có trang');
      return;
    }
    openEditor(doc, Math.max(0, i));
  }

  // ------------------------------------------------------------ thêm trang

  async function add() {
    if (adding) return;
    const i = await menu('Thêm trang', ['Chụp ảnh', 'Chọn ảnh từ máy']);
    if (i < 0) return;
    const files = await pickImages(i === 0 ? { capture: true } : { multiple: true });
    if (!files.length || destroyed || doc.deleted) return;
    adding = true;
    try {
      const r = await addImages(doc, files);
      if (!r.pages.length) return;
      Store.persist();
      if (r.pages.length === 1) {
        cropAdded(r.pages[0], r.found[0]);
        return;
      }
      render();
      Processor.ensureAll(doc);
      scrollToEnd();
    } finally {
      adding = false;
    }
  }

  function cropAdded(page, found) {
    openCrop({
      doc,
      page,
      mode: 'new',
      found,
      onDone() {
        Processor.ensureAll(doc);
        render();
        scrollToEnd();
      },
      async onCancel() {
        // bỏ ảnh vừa thêm
        try {
          await Store.removePage(doc, page);
        } catch (e) {
          // ảnh còn trong tài liệu: dựng và hiện nó ra để người dùng thấy, xoá lại được
          toast('Không bỏ được ảnh vừa thêm: ' + msg(e));
          Processor.ensureAll(doc);
        }
        if (!destroyed) render();
      },
      async onRetake(cropScreen) {
        const files = await pickImages({ capture: true });
        if (!files.length || doc.pages.indexOf(page) < 0) return;
        const r = await replaceImage(doc, page, files[0]);
        if (!r.ok) return;
        closeScreen(cropScreen);
        cropAdded(page, r.found);
      },
    });
  }

  function scrollToEnd() {
    requestAnimationFrame(() => {
      const sc = pagesEl.parentElement;
      sc.scrollTop = sc.scrollHeight;
    });
  }

  // ------------------------------------------------------------ xuất

  async function share() {
    if (!Exporter.checkReady(doc)) return;
    const mode = await Exporter.sizeMode();
    const i = await menu('Chia sẻ', ['Chia sẻ PDF (' + Exporter.SIZE_SHORT[mode] + ')', 'Chia sẻ ảnh JPG', 'Chia sẻ Word (.docx)']);
    if (i === 0) Exporter.exportPdf(doc, true);
    else if (i === 1) Exporter.exportImages(doc, true);
    else if (i === 2) WordExport.exportWord(doc, true);
  }

  /** Chuyển sang Word: nhận dạng chữ rồi dàn lại đúng bố cục (chữ, bảng, con dấu / chữ ký dạng hình). */
  async function word() {
    if (!Exporter.checkReady(doc)) return;
    const i = await menu('Chuyển sang Word (.docx)', ['Lưu file Word vào máy', 'Chia sẻ file Word']);
    if (i === 0) WordExport.exportWord(doc, false);
    else if (i === 1) WordExport.exportWord(doc, true);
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
    titleEl.textContent = v;
  }

  async function more() {
    const mode = await Exporter.sizeMode();
    const i = await menu(null, ['Đổi tên', 'Khổ giấy PDF / Word: ' + Exporter.SIZE_SHORT[mode], 'Lưu PDF vào máy', 'Lưu Word vào máy', 'Lưu ảnh vào máy', 'Xoá tài liệu']);
    if (i === 0) {
      rename();
    } else if (i === 1) {
      const k = await menu('Khổ giấy PDF / Word', Exporter.SIZE_NAMES, { selected: mode });
      if (k >= 0 && k !== mode) await Exporter.setSizeMode(k);
    } else if (i === 2) {
      Exporter.exportPdf(doc, false);
    } else if (i === 3) {
      WordExport.exportWord(doc, false);
    } else if (i === 4) {
      Exporter.exportImages(doc, false);
    } else if (i === 5) {
      if (await confirm('Xoá tài liệu?', '“' + doc.title + '” sẽ bị xoá vĩnh viễn.', 'Xoá')) {
        try {
          await Store.deleteDoc(doc);
        } catch (e) {
          toast('Không xoá được tài liệu: ' + msg(e));
          return;
        }
        if (!destroyed) closeScreen(screen);
      }
    }
  }

  const off = doc.listen((ev) => {
    if (destroyed) return;
    if (ev.type === 'deleted') {
      closeScreen(screen);
      return;
    }
    if (ev.type === 'page') {
      const c = cards.get(ev.page.id);
      if (c) update(ev.page, c, null);
    } else if (ev.type === 'idle') {
      render();
    }
  });

  const screen = {
    el,
    onShow() {
      if (doc.deleted || !doc.pages.length) {
        // tài liệu đã bị xoá ở màn hình khác (xoá hết trang)
        setTimeout(() => closeScreen(screen), 0);
        return;
      }
      render();
      Processor.ensureAll(doc);
    },
    onDestroy() {
      destroyed = true;
      off();
      if (watcher) watcher.disconnect();
      urls.clear();
      Store.release(doc);
    },
  };
  screen.debug = { doc };
  pushScreen(screen);
  return screen;
}
