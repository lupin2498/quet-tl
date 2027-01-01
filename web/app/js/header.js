// Tiêu đề trang: dòng chữ ở lề trên và / hoặc số trang ở lề dưới, áp cho mọi trang của tài liệu.
import { h, modal, button, checkbox, toast, msg } from './ui.js';
import * as Store from './store.js';
import { headerEmpty } from './edits.js';

const MAX_TITLE = 120;

/** Mở hộp thoại tiêu đề trang. Trả về Promise<boolean>: tiêu đề của tài liệu có đổi không (đã lưu). */
export function headerDialog(doc) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const input = h('input', {
      type: 'text', 'aria-label': 'Tiêu đề trang', placeholder: 'Dòng chữ ở lề trên (có thể để trống)', maxlength: MAX_TITLE, autocomplete: 'off',
      enterkeyhint: 'done',
    });
    input.value = doc.header ? doc.header.text || '' : '';
    const num = checkbox('Đánh số trang ở lề dưới (1/' + doc.pages.length + ')', !!(doc.header && doc.header.pageNum));
    const apply = async (hd) => {
      const before = doc.header ? doc.header.text + '|' + doc.header.pageNum : '';
      const after = hd ? hd.text + '|' + hd.pageNum : '';
      if (before === after) {
        end(false);
        return;
      }
      try {
        await Store.setHeader(doc, hd); // trang nào đổi tiêu đề thì dựng lại
      } catch (e) {
        toast('Không lưu được tiêu đề trang: ' + msg(e));
        end(false);
        return;
      }
      toast(hd ? 'Đã áp dụng tiêu đề trang cho ' + doc.pages.length + ' trang' : 'Đã gỡ tiêu đề trang');
      end(true);
    };
    modal((api) => {
      const ok = () => {
        api.close();
        const hd = { text: input.value.trim(), pageNum: num.isChecked() };
        apply(headerEmpty(hd) ? null : hd);
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          ok();
        }
      });
      return h('div.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Tiêu đề trang' },
        h('h3', { text: 'Tiêu đề trang' }),
        h('div.body', input, num),
        h('div.buttons',
          doc.header ? button('Gỡ bỏ', 'text', () => {
            api.close();
            apply(null);
          }) : null,
          doc.header ? h('span.spacer') : null,
          button('Hủy', 'text', () => {
            api.close();
            end(false);
          }),
          button('Áp dụng', 'text', ok)));
    }, { onDismiss: () => end(false) });
    setTimeout(() => {
      try {
        input.focus();
      } catch (e) { /* bỏ qua */ }
    }, 30);
  });
}
