// Trang chủ (MainActivity của bản Android): tìm kiếm, Quét / Hàng loạt / Nhập ảnh, danh sách tài liệu gần đây.
import {
  h, clear, icon, iconButton, guard, toast, menu, confirm, prompt, pushScreen, closeScreen, dateText, fold, msg, modal, button,
} from '../ui.js';
import * as Store from '../store.js';
import * as Exporter from '../exporter.js';
import { pickImages, imageFiles } from '../capture.js';
import { addImages, replaceImage } from '../importer.js';
import { Urls } from '../imaging.js';
import { openCrop } from './crop.js';
import { openEditor } from './editor.js';
import { openDocument } from './document.js';
import { openAbout, installAvailable, promptInstall } from '../about.js';

export function openHome() {
  const urls = new Urls();
  let docs = [];
  let query = '';
  let loading = false;
  let reloadAgain = false;
  let importing = false;

  const search = h('input', { type: 'search', placeholder: 'Tìm kiếm', 'aria-label': 'Tìm kiếm', autocomplete: 'off', enterkeyhint: 'search' });
  search.addEventListener('input', () => {
    query = search.value;
    renderList();
  });
  const count = h('span.count');
  const listEl = h('div.doc-list', { role: 'list' });
  const emptyEl = h('div.empty');
  const body = h('div.grow.scroll-y.col', listEl, emptyEl);
  const dropHint = h('div.drop-hint', { hidden: true, text: 'Thả ảnh vào đây để quét' });

  const el = h('section.screen', { 'aria-label': 'Quét tài liệu' },
    h('div.home-top',
      h('div.row',
        h('label.search.grow', icon('search', 20), search),
        iconButton('more', 'Tùy chọn khác', moreMenu))),
    h('div.actions',
      action('scan', 'scan', 'Quét', () => scan(false)),
      action('batch', 'batch', 'Hàng loạt', () => scan(true)),
      action('import', 'image', 'Nhập ảnh', importPhotos)),
    h('div.section-head', h('h2', { text: 'Gần đây' }), count),
    body,
    h('button.fab', { type: 'button', 'aria-label': 'Quét tài liệu', title: 'Quét tài liệu', onclick: guard(() => scan(false)) }, icon('camera', 26)),
    dropHint);

  function action(cls, ic, label, fn) {
    return h('button.action.' + cls, { type: 'button', onclick: guard(fn) }, h('span.tile', icon(ic)), h('span', { text: label }));
  }

  // ------------------------------------------------------------ danh sách

  async function reload() {
    if (loading) {
      reloadAgain = true;
      return;
    }
    loading = true;
    try {
      docs = await Store.list();
    } catch (e) {
      docs = [];
      toast('Không mở được nơi lưu tài liệu: ' + msg(e));
    } finally {
      loading = false;
    }
    await renderList();
    if (reloadAgain) {
      reloadAgain = false;
      reload();
    }
  }

  async function renderList() {
    const q = fold(query.trim());
    const shown = q ? docs.filter((d) => fold(d.title).includes(q)) : docs;
    count.textContent = docs.length ? docs.length + ' tài liệu' : '';
    // Danh sách dựng lại từ đầu: tiêu điểm bàn phím đang ở dòng nào thì trả về đúng dòng đó. Dòng bị thay là mất tiêu
    // điểm — người đang Tab qua danh sách bị đưa về đầu trang, phím Enter không mở gì (trang chủ tự nạp lại ngay sau khi
    // trở về từ màn hình khác, máy chậm thì rơi đúng lúc người dùng vừa Tab tới dòng tài liệu).
    const active = document.activeElement;
    const activeRow = active && listEl.contains(active) ? active.closest('.row') : null;
    const focused = activeRow ? { id: activeRow.dataset.id, more: !active.classList.contains('doc-row') } : null;
    clear(listEl);
    clear(emptyEl);
    const keep = new Set();
    if (!shown.length) {
      listEl.hidden = true;
      emptyEl.hidden = false;
      if (q) emptyEl.append(icon('search'), h('b', { text: 'Không tìm thấy kết quả cho “' + query.trim() + '”' }));
      else emptyEl.append(icon('doc'), h('b', { text: 'Chưa có tài liệu nào' }), 'Nhấn nút máy ảnh để quét giấy tờ. Ứng dụng tự tìm mép trang, nắn thẳng và làm rõ chữ.');
      urls.retain(keep);
      return;
    }
    listEl.hidden = false;
    emptyEl.hidden = true;
    for (const d of shown) {
      const thumb = h('span.thumb');
      const row = h('div.row', { role: 'listitem' },
        h('button.doc-row.grow', { type: 'button', 'aria-label': d.title, onclick: guard(() => openDoc(d)) },
          thumb,
          h('span.info',
            h('div.name', { text: d.title }),
            h('div.meta', { text: dateText(d.modified) + '   ▢ ' + d.pages.length }))),
        iconButton('more', 'Tùy chọn tài liệu', () => docMenu(d)));
      row.dataset.id = String(d.id);
      listEl.append(row);
      const p = d.pages[0];
      const name = p && p.out ? Store.thumbName(p.out) : null;
      if (name) {
        const key = d.id + '/' + name;
        keep.add(key);
        loadThumb(d, name, key, thumb);
      }
    }
    urls.retain(keep);
    if (focused) {
      const row = Array.from(listEl.children).find((r) => r.dataset.id === focused.id);
      const target = row && row.querySelector(focused.more ? 'button:not(.doc-row)' : 'button.doc-row');
      if (target) target.focus({ preventScroll: true });
    }
  }

  async function loadThumb(d, name, key, holder) {
    try {
      let u = urls.peek(key);
      if (!u) {
        const b = (await Store.getFile(d, name)) || (await Store.getFile(d, d.pages[0].out));
        if (!b || !holder.isConnected) return;
        u = urls.get(key, b);
      }
      holder.append(h('img', { src: u, alt: '', loading: 'lazy', draggable: 'false' }));
    } catch (e) { /* không có ảnh nhỏ */ }
  }

  async function openDoc(d) {
    const doc = await Store.openDoc(d.id).catch(() => null);
    if (!doc) {
      toast('Không mở được tài liệu');
      reload();
      return;
    }
    openDocument(doc);
  }

  async function docMenu(d) {
    const i = await menu(d.title, ['Đổi tên', 'Chia sẻ PDF', 'Chia sẻ ảnh', 'Xoá']);
    if (i < 0) return;
    const doc = await Store.openDoc(d.id).catch(() => null);
    if (!doc) {
      toast('Không mở được tài liệu');
      reload();
      return;
    }
    if (i === 0) {
      const v = await prompt('Đổi tên tài liệu', doc.title, { okLabel: 'Đổi tên' });
      if (v && v !== doc.title) {
        await Store.rename(doc, v).catch((e) => toast('Không đổi được tên: ' + msg(e)));
        reload();
      }
    } else if (i === 1 || i === 2) {
      if (!Exporter.ready(doc)) {
        toast('Hãy mở tài liệu để hoàn tất xử lý trang');
        return;
      }
      if (i === 1) await Exporter.exportPdf(doc, true);
      else await Exporter.exportImages(doc, true);
    } else if (i === 3) {
      if (await confirm('Xoá tài liệu?', '“' + doc.title + '” sẽ bị xoá vĩnh viễn.', 'Xoá')) {
        await Store.deleteDoc(doc).catch((e) => toast('Không xoá được tài liệu: ' + msg(e)));
        reload();
      }
    }
  }

  async function moreMenu() {
    const items = ['Giới thiệu & giấy phép'];
    if (installAvailable()) items.push('Cài ứng dụng lên máy');
    const i = await menu('Quét Tài Liệu', items);
    if (i === 0) openAbout();
    else if (i === 1) promptInstall();
  }

  // ------------------------------------------------------------ quét / nhập ảnh

  /** Tạo tài liệu mới từ các ảnh; một ảnh thì qua màn hình cắt, nhiều ảnh thì vào thẳng màn hình chỉnh sửa. */
  async function importFiles(files, batch) {
    if (!files.length) return;
    if (importing) {
      // ảnh tới từ "Mở bằng" / kéo thả giữa lượt nhập khác: nói rõ thay vì bỏ im lặng
      toast('Đang nhập ảnh khác, hãy thử lại sau khi xong');
      return;
    }
    importing = true;
    let doc = null;
    try {
      doc = await Store.create(true);
      const r = await addImages(doc, files);
      if (!r.pages.length) {
        await Store.deleteDoc(doc);
        return;
      }
      Store.persist();
      if (batch) {
        await batchLoop(doc);
        return;
      }
      if (r.pages.length === 1) cropNew(doc, r.pages[0], r.found[0]);
      else finishNew(doc);
    } catch (e) {
      toast('Lỗi nhập ảnh: ' + msg(e));
      if (doc && !doc.pages.length) await Store.deleteDoc(doc).catch(() => {});
    } finally {
      importing = false;
    }
  }

  function cropNew(doc, page, found) {
    openCrop({
      doc,
      page,
      mode: 'new',
      found,
      onDone: () => finishNew(doc),
      onCancel: async () => {
        // bỏ ảnh vừa chụp
        try {
          if (doc.pages.length > 1) await Store.removePage(doc, page);
          else await Store.deleteDoc(doc);
        } catch (e) {
          toast('Không bỏ được ảnh vừa chụp: ' + msg(e));
        }
        reload();
      },
      onRetake: async (screen) => {
        const files = await pickImages({ capture: true });
        if (!files.length) return;
        const r = await replaceImage(doc, page, files[0]);
        if (!r.ok) return;
        // dựng lại màn hình cắt cho ảnh mới (đóng màn hình cũ không qua "Quay lại" để không xoá trang)
        closeScreen(screen);
        cropNew(doc, page, r.found);
      },
    });
  }

  /** Tài liệu mới vẫn là bản nháp cho tới khi người dùng bấm ✓ ở màn hình chỉnh sửa (Quay lại = hỏi bỏ). */
  function finishNew(doc) {
    openEditor(doc, 0, { isNew: true });
  }

  /** Hàng loạt: sau mỗi ảnh hỏi chụp tiếp hay xong (trình duyệt chỉ mở máy ảnh khi người dùng bấm). */
  async function batchLoop(doc) {
    for (;;) {
      const more = await new Promise((resolve) => {
        let done = false;
        const end = (v) => {
          if (done) return;
          done = true;
          resolve(v);
        };
        modal((api) => h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Hàng loạt' },
          h('h3', { text: 'Đã chụp ' + doc.pages.length + ' trang' }),
          h('div.body', { text: 'Chụp tiếp trang sau, hoặc bấm Xong để chỉnh sửa và lưu.' }),
          h('div.buttons',
            button('Xong', 'text', () => {
              api.close();
              end(null);
            }),
            button('Chụp tiếp', 'text', async () => {
              // mở máy ảnh ngay trong lúc xử lý cú bấm
              const p = pickImages({ capture: true });
              api.close();
              end(await p);
            }))), { onDismiss: () => end(null) });
      });
      if (!more) break;
      if (more.length) await addImages(doc, more);
    }
    finishNew(doc);
  }

  async function scan(batch) {
    const files = await pickImages({ capture: true, multiple: false });
    await importFiles(files, batch);
  }

  async function importPhotos() {
    const files = await pickImages({ multiple: true });
    await importFiles(files, false);
  }

  // ------------------------------------------------------------ kéo thả / dán ảnh (máy tính)

  let dragDepth = 0;
  el.addEventListener('dragenter', (ev) => {
    if (!ev.dataTransfer || !Array.from(ev.dataTransfer.types || []).includes('Files')) return;
    ev.preventDefault();
    dragDepth++;
    dropHint.hidden = false;
  });
  el.addEventListener('dragover', (ev) => {
    if (dragDepth > 0) ev.preventDefault();
  });
  el.addEventListener('dragleave', () => {
    if (dragDepth > 0 && --dragDepth === 0) dropHint.hidden = true;
  });
  el.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dropHint.hidden = true;
    const files = imageFiles(ev.dataTransfer);
    if (files.length) importFiles(files, false);
    else toast('Không đọc được ảnh');
  });
  const onPaste = (ev) => {
    if (screen.el.getAttribute('aria-hidden') === 'true' || document.querySelector('.modal-layer')) return;
    const files = imageFiles(ev.clipboardData);
    if (files.length) {
      ev.preventDefault();
      importFiles(files, false);
    }
  };
  document.addEventListener('paste', onPaste);

  const screen = {
    el,
    onShow() {
      reload();
    },
    onDestroy() {
      urls.clear();
      document.removeEventListener('paste', onPaste);
    },
    importFiles,
    reload,
  };
  pushScreen(screen);
  return screen;
}
