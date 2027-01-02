#!/usr/bin/env python3
"""Sinh trang quét TỔNG HỢP để kiểm thử việc chuyển trang quét sang Word (core/DocLayout + DocxWriter).

Mỗi trang là một trang A4 (đứng, trừ wd_ngang) ĐÃ nắn phẳng (như ảnh kết quả trong ứng dụng), ghi dạng PPM, kèm:
  <tên>.words.tsv   kết quả "nhận dạng chữ" giả lập: mỗi dòng  x0 y0 x1 y1 dòng chữ   (toạ độ điểm ảnh, khung theo
                    chiều cao dòng như các bộ nhận dạng thật, xê dịch ngẫu nhiên vài điểm ảnh)
  <tên>.gt.json     đáp án: kích thước, các dòng chữ (nội dung, vị trí, cỡ, đậm), bảng (đường kẻ, ô gộp), hình

Các trang:
  wd_congvan   công văn: tiêu ngữ hai cột, tiêu đề giữa, đoạn văn căn đều hai lề, bảng 5 cột có hàng gộp, khối chữ ký
               có con dấu đỏ + chữ ký bút xanh
  wd_bieumau   biểu mẫu: dòng điền chấm chấm, bảng tiêu đề nhiều tầng (gộp cột + gộp hàng), ô ảnh, ô đánh dấu
  wd_vanban    văn bản thường: đề mục đậm, danh sách đánh số, đoạn thụt dòng, số trang
  wd_hoadon    hoá đơn bán lẻ in đỏ (tên cửa hàng / địa chỉ giả): logo tròn, bảng 6 cột x 12 hàng kẻ đỏ — đường ngang hơi
               võng, mép phải nghiêng (giấy quăn) —, chữ "viết tay" mực xanh đen trong ô đè lên đường kẻ, dòng chấm vẽ
               bằng chấm tròn mà "bộ nhận dạng" không đọc ra. <tên>.words.tsv chỉ có chữ in (lượt nhận dạng đầu bỏ sót
               chữ viết tay); chữ viết tay nằm ở <tên>.words2.tsv (kết quả lượt nhận dạng lại của ứng dụng, độ tin cậy
               thấp hơn). Đáp án: bảng đúng lưới, chữ viết tay trong đúng ô, không hình nào trong bảng.
  wd_ghichu    giấy đề nghị không bảng: chữ in + bút phê viết tay (words2.tsv); góc nghiêng ước lượng theo dòng chữ
  wd_bangthap  phiếu thông tin chữ 14 pt có các bảng THẤP: bảng 2 hàng x 3 cột hàng cao 14 pt (đường kẻ dọc ngắn hơn 4 cỡ chữ
               vắt qua đường ngang giữa — vẫn là đường kẻ của bảng, không phải nét chữ viết tay), bảng 3 hàng x 2 cột
  wd_ngang     bảng tổng hợp trên trang A4 NẰM NGANG: bảng 9 cột x 11 hàng có hàng cộng gộp ô, tiêu ngữ hai cột, khối chữ ký
  wd_maychu    văn bản + bảng có ô nhiều dòng đánh bằng phông máy chữ (rộng hơn Times New Roman), giãn dòng đơn: cỡ chữ tính
               theo bề rộng lớn hơn bước dòng — các dòng trong Word không được đè lên nhau, không dòng nào rơi vào hộp chữ
  wd_tungan    phiếu in phông không chân có ba bảng toàn từ ngắn ("CCCD", "LỄ", "cổ", "VAY"): cỡ chữ / chữ đậm của TỪNG TỪ
  wd_hoadon_gop  hoá đơn như ML Kit thật đọc: chữ viết tay ngay lượt đầu nhưng hai ô liền nhau thành MỘT từ vắt qua đường kẻ
               dọc ("25.00050.000", "Phần2", "2Mắt") -> phải tách lại đúng ô
  wd_congvan_ocr, wd_vanban_ocr  chữ "nhận dạng" có lỗi chính tả kiểu bộ nhận dạng thật (OCR_NOISE: mất / nhầm dấu thanh,
               mất dấu mũ / râu, đ -> d, i -> l, l -> I, ê -> ô, ư -> r, ký tự rác trước chữ hoa, chữ đầu viết thường trong từ
               viết hoa, chữ có dấu của ngôn ngữ khác, I / l / O lẫn trong số); đáp án là chữ đúng — bộ sửa chính tả phải
               sửa hết
Biến thể (hậu tố): _blur (mờ + nhiễu + ánh sáng lệch), _skew (nghiêng 0,5 độ; đáp án ghi skew_deg, EvalWord kiểm góc
nghiêng ước lượng). Số dòng của words2.tsv đếm lại từ 1 như lượt nhận dạng thứ hai của bộ nhận dạng thật.

Cách chạy: python3 tests/tools/make_word_pages.py <thư-mục> [cạnh-dài=2200]
           python3 tests/tools/make_word_pages.py <thư-mục-tạm> 1500 --photo <ảnh.jpg>
             -> chỉ ghi "ảnh chụp" hoá đơn wd_hoadon đặt hơi nghiêng trên mặt bàn (1200 x 1600, như các ảnh thử khác) để
                kiểm thử chuyển sang Word trên máy ảo / Simulator với bộ nhận dạng chữ thật (tests/images/word_invoice.jpg)
"""
import json
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = sys.argv[1] if len(sys.argv) > 1 else "out/word-in"
LONG = int(sys.argv[2]) if len(sys.argv) > 2 else 2200
os.makedirs(OUT, exist_ok=True)
FD = "/usr/share/fonts/truetype/liberation/"
# chữ "viết tay": phông nghiêng không chân, từng ký tự xoay / co giãn / lệch dòng ngẫu nhiên, nét đậm hơn
HAND_FONT = FD + "LiberationSans-Italic.ttf"
RED = (196, 36, 40)
HAND_INK = (34, 42, 112)
FONTS = {(False, False): "LiberationSerif-Regular.ttf", (True, False): "LiberationSerif-Bold.ttf",
         (False, True): "LiberationSerif-Italic.ttf", (True, True): "LiberationSerif-BoldItalic.ttf"}
PAGE_W_PT, PAGE_H_PT = 595.276, 841.89
W, H = int(round(LONG * PAGE_W_PT / PAGE_H_PT)), LONG
K = H / PAGE_H_PT          # điểm ảnh trên một point
INK = (28, 28, 32)
_font_cache = {}


def use_page(w_pt, h_pt):
    """Đổi khổ trang đang vẽ (point); cạnh dài vẫn là LONG điểm ảnh. Gọi trước khi dựng Page, giữ tới khi ghi xong."""
    global PAGE_W_PT, PAGE_H_PT, W, H, K
    PAGE_W_PT, PAGE_H_PT = w_pt, h_pt
    K = LONG / max(w_pt, h_pt)
    W, H = int(round(w_pt * K)), int(round(h_pt * K))


def use_font(family):
    """Đổi họ phông đang vẽ ("LiberationSerif", "LiberationMono"). Gọi trước khi dựng Page, giữ tới lần gọi sau."""
    for (b, i) in list(FONTS):
        FONTS[(b, i)] = "%s-%s.ttf" % (family, {(False, False): "Regular", (True, False): "Bold", (False, True): "Italic",
                                               (True, True): "BoldItalic"}[(b, i)])
    _font_cache.clear()


def font(size_pt, bold=False, italic=False):
    key = (round(size_pt * K, 3), bold, italic)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FD + FONTS[(bold, italic)], size_pt * K)
    return _font_cache[key]


def px(pt):
    return pt * K


class Page:
    def __init__(self, name):
        self.name = name
        self.im = Image.new("RGB", (W, H), (255, 255, 255))
        self.d = ImageDraw.Draw(self.im)
        self.words = []      # (x0, y0, x1, y1, line, text) — khung mực thật
        self.lines = []      # đáp án từng dòng
        self.tables = []
        self.pictures = []
        self.rules = []
        self.line_no = 0
        # phông gốc rộng hơn Times New Roman: cỡ chữ trong Word được lớn hơn cỡ gốc tới bấy nhiêu lần (bước dòng / cỡ chữ)
        self.max_size = None
        # chữ viết tay: (x0, y0, x1, y1, dòng, chữ, cỡ, x-gốc, y-gốc, bề-rộng) như words + độ tin cậy giả lập (lượt 2)
        self.hand_words = []
        self.hand_conf = []

    # ------------------------------------------------------------------ chữ
    def text_width(self, s, f):
        return f.getlength(s)

    def line(self, x_pt, base_pt, s, size=13, bold=False, italic=False, color=INK, align="left", width_pt=None,
             justify_to=None, underline=False, same_line=False, again=None):
        """Vẽ một dòng chữ có đường chân chữ tại base_pt. align theo khoảng [x_pt, x_pt + width_pt].
        justify_to: bề rộng (pt) để dãn đều khoảng cách giữa các từ (căn đều hai lề).
        same_line: nối vào dòng vừa vẽ (cùng số dòng của bộ nhận dạng).
        again: lượt nhận dạng đầu bỏ sót, lượt nhận dạng lại mới đọc được, với độ tin cậy này (ghi vào words2.tsv)."""
        f = font(size, bold, italic)
        words = s.split(" ")
        sp = f.getlength(" ")
        natural = sum(f.getlength(w) for w in words) + sp * (len(words) - 1)
        x = px(x_pt)
        extra = 0.0
        if justify_to is not None and len(words) > 1:
            extra = (px(justify_to) - natural) / (len(words) - 1)
            natural = px(justify_to)
        elif width_pt is not None:
            if align == "center":
                x += (px(width_pt) - natural) / 2.0
            elif align == "right":
                x += px(width_pt) - natural
        if not same_line:
            self.line_no += 1
        y = px(base_pt)
        x_start = x
        for w in words:
            if w:
                self.d.text((x, y), w, font=f, fill=color, anchor="ls")
                bb = self.d.textbbox((x, y), w, font=f, anchor="ls")
                (self.words if again is None else self.hand_words).append(
                    (bb[0], bb[1], bb[2], bb[3], self.line_no, w, size, x, y, f.getlength(w)))
                if again is not None:
                    self.hand_conf.append(again)
            x += f.getlength(w) + sp + extra
        x_end = x - sp - extra
        if underline:
            uy = y + px(size * 0.12)
            self.d.line([(x_start, uy), (x_end, uy)], fill=color, width=max(1, int(round(px(size * 0.05)))))
        self.lines.append({"text": s, "x": x_start / K, "x1": x_end / K, "base": base_pt, "size": size, "bold": bold,
                           "italic": italic, "align": align, "line": self.line_no, "underline": underline})
        if self.max_size:
            self.lines[-1]["max_size"] = size * self.max_size
        return x_end / K

    def para(self, x_pt, base_pt, width_pt, s, size=13, lead=1.3, indent=0.0, justify=True, bold=False, italic=False):
        """Đoạn văn tự xuống dòng trong bề rộng width_pt; trả về đường chân chữ của dòng kế tiếp."""
        f = font(size, bold, italic)
        sp = f.getlength(" ")
        words = s.split(" ")
        cur, cur_w, first = [], 0.0, True
        lines = []
        for w in words:
            ww = f.getlength(w)
            avail = px(width_pt - (indent if first else 0.0))
            if cur and cur_w + sp + ww > avail:
                lines.append((cur, first))
                cur, cur_w, first = [w], ww, False
            else:
                cur_w = cur_w + (sp if cur else 0.0) + ww
                cur.append(w)
        if cur:
            lines.append((cur, first))
        y = base_pt
        for i, (ws, fst) in enumerate(lines):
            last = i == len(lines) - 1
            x = x_pt + (indent if fst else 0.0)
            wd = width_pt - (indent if fst else 0.0)
            self.line(x, y, " ".join(ws), size=size, bold=bold, italic=italic,
                      justify_to=wd if (justify and not last) else None)
            y += size * lead
        return y

    def hand(self, x_pt, base_pt, s, size=15, color=HAND_INK, seed=1, conf=0.8, same_line=False):
        """Chữ "viết tay": từng ký tự xoay +-7 độ, co giãn 92-110%, lệch dòng +-6% cỡ chữ, nét dày hơn. Các từ ghi vào
        hand_words (không có trong <tên>.words.tsv: lượt nhận dạng đầu bỏ sót) — kết quả nhận dạng lại ở words2.tsv."""
        rng = random.Random(seed)
        if not same_line:
            self.line_no += 1
        x = px(x_pt)
        y = px(base_pt)
        x_start = x
        sp = font(size).getlength(" ")
        for wi, w in enumerate(s.split(" ")):
            if not w:
                continue
            bx = x
            minx, miny, maxx, maxy = 1e9, 1e9, -1e9, -1e9
            for ch in w:
                sz = size * K * rng.uniform(0.92, 1.1)
                fch = ImageFont.truetype(HAND_FONT, sz)
                l, t, r, b = fch.getbbox(ch, anchor="ls")
                pad = int(sz * 0.35) + 2
                gw, gh = int(r - l) + 2 * pad, int(b - t) + 2 * pad
                glyph = Image.new("L", (max(1, gw), max(1, gh)), 0)
                ImageDraw.Draw(glyph).text((pad - l, pad - t), ch, font=fch, fill=255, anchor="ls")
                if K >= 2.0:
                    glyph = glyph.filter(ImageFilter.MaxFilter(3))
                glyph = glyph.rotate(rng.uniform(-7.0, 7.0), resample=Image.BICUBIC)
                dy = rng.uniform(-0.06, 0.06) * size * K
                ox, oy = int(round(x + l - pad)), int(round(y + t - pad + dy))
                self.im.paste(color, (ox, oy), glyph)
                gb = glyph.getbbox()
                if gb:
                    minx, miny = min(minx, ox + gb[0]), min(miny, oy + gb[1])
                    maxx, maxy = max(maxx, ox + gb[2]), max(maxy, oy + gb[3])
                x += fch.getlength(ch) * rng.uniform(0.98, 1.08)
            self.hand_words.append((minx, miny, maxx, maxy, self.line_no, w, size, bx, y, x - bx))
            self.hand_conf.append(conf if wi % 2 == 0 else max(0.35, conf - 0.25))
            x += sp * rng.uniform(1.0, 1.4)
        x_end = x - sp
        self.lines.append({"text": s, "x": x_start / K, "x1": x_end / K, "base": base_pt, "size": size, "bold": False,
                           "italic": False, "align": "left", "line": self.line_no, "hand": True})
        return x_end / K

    def dots(self, x0_pt, x1_pt, base_pt, size=13, color=INK, same_line=True):
        """Dòng chấm vẽ bằng chấm tròn (như in sẵn trên biểu mẫu) mà "bộ nhận dạng" không đọc ra (không có trong
        words.tsv); đáp án ghi một khúc chữ toàn dấu chấm (check_docx so khớp không kể số dấu chấm)."""
        pitch = size * 0.27
        r = max(0.8, px(size * 0.045))
        n = int((x1_pt - x0_pt) / pitch) + 1
        y = px(base_pt) - r
        for i in range(n):
            cx = px(x0_pt + i * pitch)
            self.d.ellipse([cx - r, y - r, cx + r, y + r], fill=color)
        if not same_line:
            self.line_no += 1
        self.lines.append({"text": "." * n, "x": x0_pt, "x1": x0_pt + (n - 1) * pitch, "base": base_pt, "size": size,
                           "bold": False, "italic": False, "align": "left", "line": self.line_no, "leader": True})

    # ------------------------------------------------------------------ bảng
    def table(self, xs, ys, merges=(), lw=0.75, skip_v=(), skip_h=()):
        """Lưới bảng: xs, ys (pt). merges: [(c0, r0, c1, r1)] ô gộp (không kẻ đường bên trong).
        Trả về hàm cell(c, r) -> (x0, y0, x1, y1) của ô (đã tính gộp)."""
        cols, rows = len(xs) - 1, len(ys) - 1
        owner = {}
        for (c0, r0, c1, r1) in merges:
            for c in range(c0, c1 + 1):
                for r in range(r0, r1 + 1):
                    owner[(c, r)] = (c0, r0, c1, r1)
        wd = max(1, int(round(px(lw))))

        def same(a, b):
            return a in owner and b in owner and owner[a] == owner[b]

        # đường kẻ ngang: từng đoạn giữa hai đường dọc, bỏ đoạn nằm trong ô gộp
        for j in range(rows + 1):
            for i in range(cols):
                if 0 < j < rows and same((i, j - 1), (i, j)):
                    continue
                if (i, j) in skip_h:
                    continue
                self.d.line([(px(xs[i]), px(ys[j])), (px(xs[i + 1]), px(ys[j]))], fill=INK, width=wd)
        for i in range(cols + 1):
            for j in range(rows):
                if 0 < i < cols and same((i - 1, j), (i, j)):
                    continue
                if (i, j) in skip_v:
                    continue
                self.d.line([(px(xs[i]), px(ys[j])), (px(xs[i]), px(ys[j + 1]))], fill=INK, width=wd)
        cells = []
        seen = set()
        for r in range(rows):
            for c in range(cols):
                o = owner.get((c, r), (c, r, c, r))
                if o in seen:
                    continue
                seen.add(o)
                cells.append({"c0": o[0], "r0": o[1], "c1": o[2], "r1": o[3]})
        self.tables.append({"xs": list(xs), "ys": list(ys), "cols": cols, "rows": rows, "cells": cells, "lw": lw})

        def cell(c, r):
            o = owner.get((c, r), (c, r, c, r))
            return xs[o[0]], ys[o[1]], xs[o[2] + 1], ys[o[3] + 1]
        return cell

    def cell_text(self, box, s, size=12, bold=False, align="left", pad=4.0, dy=None, italic=False):
        x0, y0, x1, y1 = box
        base = (y0 + y1) / 2.0 + size * 0.33 if dy is None else y0 + dy
        self.line(x0 + pad, base, s, size=size, bold=bold, italic=italic, align=align, width_pt=x1 - x0 - 2 * pad)

    # ------------------------------------------------------------------ hình
    def stamp(self, cx_pt, cy_pt, r_pt, color=(205, 52, 48)):
        cx, cy, r = px(cx_pt), px(cy_pt), px(r_pt)
        wd = max(2, int(round(px(1.6))))
        self.d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=color, width=wd)
        self.d.ellipse([cx - r * 0.72, cy - r * 0.72, cx + r * 0.72, cy + r * 0.72], outline=color, width=max(1, wd // 2))
        pts = []
        for i in range(10):
            a = -math.pi / 2 + i * math.pi / 5
            rr = r * (0.5 if i % 2 == 0 else 0.2)
            pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
        self.d.polygon(pts, fill=color)
        self.pictures.append({"x": cx_pt - r_pt, "y": cy_pt - r_pt, "w": 2 * r_pt, "h": 2 * r_pt, "kind": "stamp"})

    def scribble(self, x_pt, y_pt, w_pt, h_pt, color=(36, 62, 170), seed=11):
        rng = random.Random(seed)
        pts = []
        n = 30
        for i in range(n):
            t = i / (n - 1.0)
            pts.append((px(x_pt + w_pt * t + rng.uniform(-0.03, 0.03) * w_pt),
                        px(y_pt + h_pt * (0.5 + 0.45 * math.sin(t * 9.0 + seed)) + rng.uniform(-0.05, 0.05) * h_pt)))
        self.d.line(pts, fill=color, width=max(2, int(round(px(1.3)))), joint="curve")
        self.pictures.append({"x": x_pt, "y": y_pt, "w": w_pt, "h": h_pt, "kind": "sign"})

    def rule(self, x0_pt, y_pt, x1_pt, lw=0.75):
        self.d.line([(px(x0_pt), px(y_pt)), (px(x1_pt), px(y_pt))], fill=INK, width=max(1, int(round(px(lw)))))
        self.rules.append({"o": "h", "pos": y_pt, "a": x0_pt, "b": x1_pt})

    def box(self, x0, y0, x1, y1, lw=0.75):
        self.d.rectangle([px(x0), px(y0), px(x1), px(y1)], outline=INK, width=max(1, int(round(px(lw)))))

    # ------------------------------------------------------------------ ghi file
    def save(self, suffix="", im=None, words=None, seed=5, hand=None, skew_deg=0.0):
        im = im if im is not None else self.im.filter(ImageFilter.GaussianBlur(0.5))
        words = words if words is not None else self.words
        hand = hand if hand is not None else self.hand_words
        name = self.name + suffix
        im.convert("RGB").save(os.path.join(OUT, name + ".ppm"))
        rng = random.Random(seed)
        # khung "nhận dạng chữ": cao theo dòng (từ đỉnh chữ hoa tới chân chữ có đuôi), xê dịch +-1,5 điểm ảnh
        with open(os.path.join(OUT, name + ".words.tsv"), "w", encoding="utf-8") as f:
            for (x0, y0, x1, y1, ln, text, size, bx, by, adv) in words:
                j = lambda: rng.uniform(-1.5, 1.5) * max(1.0, K / 2.6)
                top = by - px(size) * 0.74 + j()
                bot = by + px(size) * 0.23 + j()
                f.write("%.1f\t%.1f\t%.1f\t%.1f\t%d\t%s\n" % (x0 - 1 + j(), top, x1 + 1 + j(), bot, ln, text))
        # chữ viết tay: kết quả nhận dạng LẠI (lượt 2 trên ảnh Result.rereadImage): khung theo mực nới vài điểm ảnh,
        # độ tin cậy thấp hơn chữ in; số dòng đếm lại từ 1 như bộ nhận dạng thật (mỗi lượt nhận dạng tự đánh số dòng của
        # nó -> trùng số với dòng chữ in của lượt đầu)
        if hand:
            renum = {}
            with open(os.path.join(OUT, name + ".words2.tsv"), "w", encoding="utf-8") as f:
                for (x0, y0, x1, y1, ln, text, size, bx, by, adv), conf in zip(hand, self.hand_conf):
                    j = lambda: rng.uniform(-2.0, 2.0) * max(1.0, K / 2.6)
                    ln2 = renum.setdefault(ln, len(renum) + 1)
                    f.write("%.1f\t%.1f\t%.1f\t%.1f\t%d\t%s\t%.3f\n" % (x0 - 2 + j(), y0 - 2 + j(), x1 + 2 + j(), y1 + 2 + j(), ln2,
                                                                       text, conf))
        gt = {"name": name, "w": W, "h": H, "pt": K, "lines": self.lines, "tables": self.tables, "pictures": self.pictures,
              "rules": self.rules, "skew_deg": skew_deg}
        with open(os.path.join(OUT, name + ".gt.json"), "w", encoding="utf-8") as f:
            json.dump(gt, f, ensure_ascii=False, indent=1)


def degrade(im, seed=3):
    """Mờ nhẹ + ánh sáng lệch + nhiễu cảm biến (như ảnh chụp bằng điện thoại sau bộ lọc Nguyên gốc)."""
    rng = np.random.RandomState(seed)
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(max(0.8, K * 0.32)))).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    g = 0.84 + 0.14 * (0.6 * xx / W + 0.4 * yy / H)
    a = a * g[:, :, None] * np.array([1.0, 0.985, 0.95], np.float32)[None, None, :] + rng.randn(H, W, 1) * 2.2
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def skew(page, deg):
    """Xoay cả trang quanh tâm một góc nhỏ; trả về (ảnh, danh sách từ với khung đã xoay, chữ viết tay đã xoay)."""
    im = page.im.filter(ImageFilter.GaussianBlur(0.5)).rotate(deg, resample=Image.BICUBIC, fillcolor=(255, 255, 255))
    a = -math.radians(deg)
    cs, sn = math.cos(a), math.sin(a)
    cx, cy = W / 2.0, H / 2.0

    def rot(x, y):
        return cx + (x - cx) * cs - (y - cy) * sn, cy + (x - cx) * sn + (y - cy) * cs
    def turn(words):
        out = []
        for (x0, y0, x1, y1, ln, text, size, bx, by, adv) in words:
            mx, my = rot((x0 + x1) / 2.0, (y0 + y1) / 2.0)
            hw, hh = (x1 - x0) / 2.0, (y1 - y0) / 2.0
            nbx, nby = rot(bx, by)
            # đường chân chữ tại tâm từ
            _, cby = rot((x0 + x1) / 2.0, by)
            out.append((mx - hw, my - hh, mx + hw, my + hh, ln, text, size, nbx, cby, adv))
        return out
    return im, turn(page.words), turn(page.hand_words)


# ---------------------------------------------------------------------- nội dung

BODY1 = ("Thực hiện kế hoạch kiểm kê tài sản năm 2026 của Công ty, phòng Hành chính đã phối hợp với các bộ phận "
         "tiến hành rà soát toàn bộ thiết bị đang sử dụng tại văn phòng. Kết quả cho thấy phần lớn thiết bị còn "
         "hoạt động tốt, một số máy in và bộ lưu điện đã hết thời hạn khấu hao cần được thay thế trong quý tới.")
BODY2 = ("Để bảo đảm công việc không bị gián đoạn, phòng Hành chính đề nghị Ban Giám đốc xem xét phê duyệt danh mục "
         "thiết bị cần mua sắm bổ sung theo bảng kê dưới đây, với tổng kinh phí dự kiến không vượt quá ngân sách đã "
         "được giao từ đầu năm.")
BODY3 = ("Phòng Hành chính xin cam đoan số liệu nêu trên là đúng với thực tế kiểm kê và chịu trách nhiệm về tính "
         "chính xác của báo cáo này. Kính đề nghị Ban Giám đốc xem xét, quyết định.")


def congvan():
    p = Page("wd_congvan")
    L, R = 70.0, 538.0          # lề chữ (pt)
    # tiêu ngữ hai cột: mỗi khối căn giữa trong cột của nó
    p.line(L - 10, 62, "CÔNG TY TNHH THIẾT BỊ MẪU", size=12, bold=True, align="center", width_pt=200)
    p.line(260, 62, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", size=12, bold=True, align="center", width_pt=278, same_line=True)
    p.line(L - 10, 79, "Số: 128/CV-TBM", size=13, align="center", width_pt=200)
    p.line(260, 79, "Độc lập - Tự do - Hạnh phúc", size=13, bold=True, align="center", width_pt=278, same_line=True)
    p.rule(323, 84.5, 475)
    p.line(260, 106, "Hà Nội, ngày 14 tháng 11 năm 2026", size=13, italic=True, align="center", width_pt=278)
    p.line(L - 10, 106, "V/v kiểm kê thiết bị", size=12, align="center", width_pt=200, same_line=True)
    p.line(L, 146, "Kính gửi: Ban Giám đốc Công ty", size=14, bold=True, align="center", width_pt=R - L)
    y = 176.0
    for body in (BODY1, BODY2):
        y = p.para(L, y, R - L, body, size=13, lead=1.32, indent=28.0) + 5.0
    # bảng 5 cột, hàng cuối gộp 4 cột đầu
    top = y + 2
    xs = [L, L + 34, L + 246, L + 338, L + 392, R]
    rh = 22.0
    rows = 7
    ys = [top + i * rh for i in range(rows + 1)]
    cell = p.table(xs, ys, merges=[(0, rows - 1, 3, rows - 1)])
    heads = ["TT", "Tên thiết bị", "Mã hiệu", "ĐVT", "Số lượng"]
    for i, hd in enumerate(heads):
        p.cell_text(cell(i, 0), hd, size=12, bold=True, align="center")
    names = ["Máy in laser khổ A4", "Màn hình 24 inch", "Bộ lưu điện 1000VA", "Máy quét tài liệu", "Bộ phát Wi-Fi"]
    qty = [3, 12, 4, 2, 5]
    for r in range(5):
        p.cell_text(cell(0, r + 1), str(r + 1), align="center")
        p.cell_text(cell(1, r + 1), names[r])
        p.cell_text(cell(2, r + 1), "TB-%03d" % (r * 17 + 104), align="center")
        p.cell_text(cell(3, r + 1), "Cái" if r != 2 else "Bộ", align="center")
        p.cell_text(cell(4, r + 1), str(qty[r]), align="right")
    p.cell_text(cell(0, rows - 1), "Tổng cộng", bold=True, align="center")
    p.cell_text(cell(4, rows - 1), str(sum(qty)), bold=True, align="right")
    y = ys[-1] + 26
    y = p.para(L, y, R - L, BODY3, size=13, lead=1.32, indent=28.0) + 18
    # khối chữ ký
    p.line(L, y, "Nơi nhận:", size=11, bold=True, italic=True)
    p.line(330, y, "GIÁM ĐỐC", size=13, bold=True, align="center", width_pt=190, same_line=True)
    p.line(L, y + 14, "- Như trên;", size=11)
    p.line(330, y + 15, "(Ký, ghi rõ họ tên và đóng dấu)", size=12, italic=True, align="center", width_pt=190, same_line=True)
    p.line(L, y + 28, "- Lưu: VT, HC.", size=11)
    p.stamp(392, y + 62, 34)
    p.scribble(412, y + 40, 86, 34)
    p.line(330, y + 112, "Nguyễn Văn An", size=13, bold=True, align="center", width_pt=190)
    return p


def bieumau():
    p = Page("wd_bieumau")
    L, R = 62.0, 540.0
    p.line(L, 58, "Mẫu số 02/KK", size=11, italic=True, align="right", width_pt=R - L)
    p.line(L, 92, "PHIẾU KIỂM KÊ TÀI SẢN CỐ ĐỊNH", size=16, bold=True, align="center", width_pt=R - L)
    p.line(L, 111, "(Dùng cho các bộ phận thuộc khối văn phòng)", size=12, italic=True, align="center", width_pt=R - L)
    # ô ảnh ở góc phải (khung không có chữ bên trong ngoài nhãn nhỏ)
    p.box(470, 126, 540, 212)
    p.line(470, 172, "Ảnh 3x4", size=10, align="center", width_pt=70)
    y = 142.0
    dots = "." * 46
    for label in ("Bộ phận sử dụng:", "Người phụ trách:", "Thời điểm kiểm kê:"):
        x = p.line(L, y, label, size=13)
        p.line(x + 6, y, dots[: int((455 - x - 6) / 3.25)], size=13, same_line=True)
        y += 22
    # ô đánh dấu
    y += 4
    p.line(L, y, "Hình thức:", size=13)
    for i, t in enumerate(("Định kỳ", "Đột xuất", "Bàn giao")):
        bx = L + 78 + i * 118
        p.box(bx, y - 10, bx + 11, y + 1)
        p.line(bx + 17, y, t, size=13, same_line=True)
    # bảng tiêu đề hai tầng
    top = y + 24
    xs = [L, L + 30, L + 190, L + 250, L + 310, L + 370, L + 420, R]
    ys = [top, top + 20, top + 40] + [top + 40 + (i + 1) * 21 for i in range(8)]
    merges = [(0, 0, 0, 1), (1, 0, 1, 1), (2, 0, 3, 0), (4, 0, 5, 0), (6, 0, 6, 1)]
    cell = p.table(xs, ys, merges=merges)
    p.cell_text(cell(0, 0), "TT", size=11, bold=True, align="center")
    p.cell_text(cell(1, 0), "Tên tài sản", size=11, bold=True, align="center")
    p.cell_text(cell(2, 0), "Theo sổ sách", size=11, bold=True, align="center")
    p.cell_text(cell(4, 0), "Theo kiểm kê", size=11, bold=True, align="center")
    p.cell_text(cell(6, 0), "Ghi chú", size=11, bold=True, align="center")
    for c, t in ((2, "Số lượng"), (3, "Giá trị"), (4, "Số lượng"), (5, "Giá trị")):
        p.cell_text(cell(c, 1), t, size=11, bold=True, align="center")
    items = [("Bàn làm việc gỗ", 24, "36.000", 24, "36.000", ""), ("Ghế xoay lưng lưới", 30, "21.000", 29, "20.300", "Hỏng 01"),
             ("Tủ hồ sơ sắt 4 ngăn", 12, "30.000", 12, "30.000", ""), ("Máy tính để bàn", 26, "312.000", 26, "312.000", ""),
             ("Máy chiếu hội trường", 2, "44.000", 2, "44.000", ""), ("Điều hòa 12000 BTU", 8, "96.000", 8, "96.000", "Bảo trì"),
             ("Máy hủy tài liệu", 3, "13.500", 3, "13.500", ""), ("Két sắt chống cháy", 1, "18.000", 1, "18.000", "")]
    for r, it in enumerate(items):
        rr = r + 2
        p.cell_text(cell(0, rr), str(r + 1), size=11, align="center")
        p.cell_text(cell(1, rr), it[0], size=11)
        p.cell_text(cell(2, rr), str(it[1]), size=11, align="center")
        p.cell_text(cell(3, rr), it[2], size=11, align="right")
        p.cell_text(cell(4, rr), str(it[3]), size=11, align="center")
        p.cell_text(cell(5, rr), it[4], size=11, align="right")
        if it[5]:
            p.cell_text(cell(6, rr), it[5], size=11)
    y = ys[-1] + 24
    p.line(L, y, "Giá trị tính bằng nghìn đồng. Phiếu lập thành 02 bản, mỗi bên giữ 01 bản.", size=12, italic=True)
    y += 30
    p.line(L, y, "NGƯỜI LẬP PHIẾU", size=12, bold=True, align="center", width_pt=150)
    p.line(L + 165, y, "TRƯỞNG BỘ PHẬN", size=12, bold=True, align="center", width_pt=150, same_line=True)
    p.line(L + 330, y, "KẾ TOÁN TRƯỞNG", size=12, bold=True, align="center", width_pt=148, same_line=True)
    p.line(L, y + 15, "(Ký, họ tên)", size=11, italic=True, align="center", width_pt=150)
    p.line(L + 165, y + 15, "(Ký, họ tên)", size=11, italic=True, align="center", width_pt=150, same_line=True)
    p.line(L + 330, y + 15, "(Ký, họ tên)", size=11, italic=True, align="center", width_pt=148, same_line=True)
    p.scribble(L + 28, y + 30, 90, 36, seed=7)
    return p


def vanban():
    p = Page("wd_vanban")
    L, R = 78.0, 532.0
    p.line(L, 74, "QUY ĐỊNH VỀ QUẢN LÝ VÀ SỬ DỤNG THIẾT BỊ VĂN PHÒNG", size=15, bold=True, align="center", width_pt=R - L)
    p.line(L, 93, "(Ban hành kèm theo Quyết định số 45/QĐ-TBM ngày 02 tháng 01 năm 2026)", size=12, italic=True, align="center", width_pt=R - L)
    y = 128.0
    sections = [
        ("Điều 1. Phạm vi áp dụng",
         ["Quy định này áp dụng cho toàn bộ cán bộ, nhân viên đang làm việc tại trụ sở chính và các chi nhánh của Công ty.",
          "Thiết bị văn phòng bao gồm máy tính, máy in, máy quét, máy chiếu, thiết bị mạng và các vật dụng đi kèm."]),
        ("Điều 2. Trách nhiệm của người sử dụng",
         ["Giữ gìn, bảo quản thiết bị được giao; không tự ý tháo lắp, sửa chữa hoặc mang thiết bị ra khỏi cơ quan.",
          "Báo ngay cho phòng Hành chính khi thiết bị hư hỏng, mất mát để lập biên bản và xử lý kịp thời.",
          "Tắt nguồn thiết bị khi hết giờ làm việc nhằm tiết kiệm điện và phòng chống cháy nổ."]),
        ("Điều 3. Kiểm kê định kỳ",
         ["Việc kiểm kê được thực hiện hai lần mỗi năm vào tháng 6 và tháng 12, kết quả được lập thành biên bản có chữ ký "
          "của người sử dụng và đại diện phòng Hành chính."]),
    ]
    for head, items in sections:
        p.line(L, y, head, size=13, bold=True)
        y += 19
        for k, it in enumerate(items):
            y = p.para(L, y, R - L, "%d. %s" % (k + 1, it), size=13, lead=1.3, indent=24.0) + 3
        y += 8
    p.line(L, y + 6, "Mọi vướng mắc trong quá trình thực hiện đề nghị phản ánh về phòng Hành chính.", size=13, italic=True)
    p.line(L, 800, "2", size=12, align="center", width_pt=R - L)
    return p


def hoadon():
    """Hoá đơn bán lẻ in đỏ có chữ viết tay (như ảnh chụp hoá đơn quán ăn): kiểm bảng kẻ màu hơi cong / mép nghiêng thành
    bảng Word đúng lưới, chữ viết tay trong ô (đè lên đường kẻ) thành chữ trong đúng ô, dòng chấm thành chữ, logo là hình."""
    p = Page("wd_hoadon")
    L, R = 52.0, 548.0
    # logo tròn (hình) + tên cửa hàng, địa chỉ (in đỏ)
    cx, cy, rr = 98.0, 92.0, 38.0
    wd = max(2, int(round(px(2.2))))
    p.d.ellipse([px(cx - rr), px(cy - rr), px(cx + rr), px(cy + rr)], outline=RED, width=wd)
    p.d.ellipse([px(cx - rr * 0.78), px(cy - rr * 0.78), px(cx + rr * 0.78), px(cy + rr * 0.78)], fill=RED)
    lf = ImageFont.truetype(FD + "LiberationSans-Bold.ttf", px(15))
    p.d.text((px(cx), px(cy)), "QM", font=lf, fill=(255, 255, 255), anchor="mm")
    p.pictures.append({"x": cx - rr, "y": cy - rr, "w": 2 * rr, "h": 2 * rr, "kind": "logo"})
    p.line(160, 74, "QUÁN CHÁO LÒNG MẪU", size=20, bold=True, color=RED, align="center", width_pt=R - 160)
    p.line(160, 98, "ĐC: Số 12, đường Mẫu, phường Thử Nghiệm, TP. Mẫu", size=13, color=RED, align="center", width_pt=R - 160)
    p.line(160, 117, "ĐT: 0900.000.000", size=13, color=RED, align="center", width_pt=R - 160)
    p.line(L, 160, "HÓA ĐƠN BÁN LẺ", size=22, bold=True, color=RED, align="center", width_pt=R - L)
    x = p.line(450, 158, "Số:", size=13, italic=True, color=RED, same_line=True)
    p.dots(x + 2, R, 158, color=RED)
    # tên khách hàng: dòng chấm + chữ viết tay đè lên
    x = p.line(L + 4, 192, "Tên khách hàng:", size=13, color=RED)
    p.dots(x + 3, 260, 192, color=RED)
    xh = p.hand(266, 190, "Bàn 7", size=16, seed=3, conf=0.75, same_line=True)
    p.dots(xh + 6, 400, 192, color=RED)
    x = p.line(404, 192, "ĐT:", size=13, color=RED, same_line=True)
    p.dots(x + 3, R, 192, color=RED)
    x = p.line(L + 4, 214, "Địa chỉ:", size=13, color=RED)
    p.dots(x + 3, R, 214, color=RED)
    # bảng 6 cột x 12 hàng: đường ngang võng nhẹ, mép phải nghiêng (giấy quăn ở góc phải dưới)
    xs = [L, L + 34, L + 214, L + 266, L + 312, L + 386, R]
    top = 228.0
    ys = [top, top + 40] + [top + 40 + (i + 1) * 24 for i in range(11)]
    rows, cols = len(ys) - 1, len(xs) - 1
    slant = -0.025                       # mép phải: x giảm dần theo y (pt / pt)

    def right_x(y):
        return R + slant * (y - top)
    lw = max(2, int(round(px(0.9))))
    for j, y in enumerate(ys):
        bow = (1.4 if j % 3 else -1.1) * (1.0 if j < 8 else 0.6)
        x1 = right_x(y)
        pts = []
        for i in range(61):
            t = i / 60.0
            xx = L + (x1 - L) * t
            pts.append((px(xx), px(y + bow * math.sin(math.pi * t))))
        p.d.line(pts, fill=RED, width=lw)
    for i, xx in enumerate(xs):
        if i == cols:
            p.d.line([(px(right_x(top)), px(top)), (px(right_x(ys[-1])), px(ys[-1]))], fill=RED, width=lw)
        else:
            p.d.line([(px(xx), px(top)), (px(xx), px(ys[-1]))], fill=RED, width=lw)
    cells = [{"c0": c, "r0": r, "c1": c, "r1": r} for r in range(rows) for c in range(cols)]
    p.tables.append({"xs": list(xs), "ys": list(ys), "cols": cols, "rows": rows, "cells": cells, "lw": 0.9})

    def cbox(c, r):
        return xs[c], ys[r], xs[c + 1], ys[r + 1]
    # tiêu đề cột (in đỏ, hai dòng)
    heads = [("Số", "TT"), ("Tên sản phẩm", None), ("Đơn", "vị tính"), ("Số", "lượng"), ("Giá", "đơn vị"), ("Thành tiền", None)]
    for c, (a, b) in enumerate(heads):
        x0, y0, x1, y1 = cbox(c, 0)
        if b is None:
            p.line(x0, y0 + 26, a, size=14, color=RED, align="center", width_pt=x1 - x0)
        else:
            p.line(x0, y0 + 17, a, size=12, color=RED, align="center", width_pt=x1 - x0)
            p.line(x0, y0 + 33, b, size=12, color=RED, align="center", width_pt=x1 - x0)
    for r in range(1, 11):
        x0, y0, x1, y1 = cbox(0, r)
        p.line(x0, y0 + 18, str(r), size=13, color=RED, align="center", width_pt=x1 - x0)
    x0, y0, x1, y1 = cbox(1, 11)
    p.line(x0, y0 + 18, "CỘNG:", size=13, bold=True, color=RED, align="center", width_pt=x1 - x0)
    # chữ viết tay trong ô (đè lên đường kẻ dưới: đuôi chữ, nét dày)
    items = [("Lòng heo", "Thố", "2", "25.000", "50.000"), ("Mắt heo", "Cái", "2", "10.000", "20.000"),
             ("Đậu hũ chiên giòn", "Phần", "2", "40.000", "80.000"), ("Khăn lạnh", "Cái", "-", "2.000", None),
             ("Cháo huyết", "Tô", "2", "30.000", "60.000")]
    seed = 20
    for r, it in enumerate(items):
        row = r + 1
        for c, t in enumerate(it):
            if t is None:
                continue
            x0, y0, x1, y1 = cbox(c + 1, row)
            seed += 1
            p.hand(x0 + 6, y0 + 20.5, t, size=17, seed=seed, conf=0.82 if (r + c) % 3 else 0.45, same_line=c > 0)
    x0, y0, x1, y1 = cbox(5, 7)
    p.hand(x0 + 8, y0 + 20.5, "210.000", size=17, seed=77, conf=0.7)
    # chân hoá đơn
    y = ys[-1] + 26
    x = p.line(L + 4, y, "Cộng thành tiền (viết bằng chữ):", size=13, color=RED)
    p.dots(x + 3, R, y, color=RED)
    y += 22
    p.dots(L + 4, R, y, color=RED, same_line=False)
    y += 24
    x = p.line(330, y, "Ngày", size=13, italic=True, color=RED)
    xh = p.hand(x + 8, y - 1, "24", size=15, seed=91, conf=0.8, same_line=True)
    x = p.line(xh + 8, y, "tháng", size=13, italic=True, color=RED, same_line=True)
    xh = p.hand(x + 8, y - 1, "8", size=15, seed=92, conf=0.8, same_line=True)
    p.line(xh + 8, y, "năm 2026", size=13, italic=True, color=RED, same_line=True)
    y += 26
    p.line(L + 30, y, "NGƯỜI NHẬN HÀNG", size=12, bold=True, color=RED)
    p.line(370, y, "NGƯỜI LẬP PHIẾU", size=12, bold=True, color=RED, same_line=True)
    return p


def bangthap():
    """Phiếu thông tin có bảng thấp: đường kẻ dọc của bảng 2 hàng (hàng cao 14 pt, chữ trang 14 pt) ngắn hơn 4 cỡ chữ và vắt
    qua đường kẻ ngang giữa — trước đây bị coi nhầm là nét chữ viết tay vắt qua đường kẻ (DocLayout.dropStrokes) nên bảng
    3 cột thành bảng 1 cột, chữ tiêu đề cột rơi ra ngoài bảng."""
    p = Page("wd_bangthap")
    L, R = 70.0, 538.0
    p.line(L, 74, "PHIẾU THÔNG TIN HỌC VIÊN", size=16, bold=True, align="center", width_pt=R - L)
    p.line(L, 100, "Thông tin cá nhân của học viên ghi theo giấy tờ tùy thân còn hiệu lực:", size=14)
    xs = [L, L + 170, L + 320, R]
    top = 112.0
    ys = [top, top + 14, top + 28]
    cell = p.table(xs, ys)
    for c, t in enumerate(["Họ và tên", "Ngày sinh", "Quê quán"]):
        p.cell_text(cell(c, 0), t, size=10, bold=True, align="center")
    for c, t in enumerate(["Trần Thị Bình", "12/03/1990", "Hà Nam"]):
        p.cell_text(cell(c, 1), t, size=10, align="center")
    p.line(L, 166, "Tài khoản nhận học bổng (nếu có):", size=14)
    top = 176.0
    xs = [L, L + 200, R]
    ys = [top + 16 * i for i in range(4)]
    cell = p.table(xs, ys)
    for r, (a, b) in enumerate([("Số tài khoản", "0123 456 789"), ("Ngân hàng", "Ngân hàng Mẫu"),
                                ("Chi nhánh", "Thành phố Mẫu")]):
        p.cell_text(cell(0, r), a, size=11)
        p.cell_text(cell(1, r), b, size=11)
    y = 266.0
    for i in range(5):
        p.line(L, y + 21 * i, "Học viên cam kết các thông tin kê khai ở trên là đúng sự thật, mục %d." % (i + 1), size=14)
    return p


def ghichu():
    """Giấy đề nghị không có bảng: vài dòng chữ in + bút phê viết tay (lượt nhận dạng lại). Không có đường kẻ dài nên góc
    nghiêng ước lượng theo dòng chữ của bộ nhận dạng — số dòng của lượt 2 đếm lại từ 1, trước đây trùng số dòng chữ in nên
    trang nghiêng không được khử nghiêng (đầu dòng lệch dần trong Word)."""
    p = Page("wd_ghichu")
    L, R = 70.0, 538.0
    p.line(L, 80, "GIẤY ĐỀ NGHỊ", size=16, bold=True, align="center", width_pt=R - L)
    y = 120.0
    for t in ["Kính gửi phòng Hành chính của công ty về việc cấp văn phòng phẩm.",
              "Bộ phận Kế toán đề nghị cấp thêm giấy in khổ A4 và bút bi cho quý bốn.",
              "Số lượng cụ thể xin xem bảng kê đính kèm theo giấy đề nghị này."]:
        p.line(L, y, t, size=13)
        y += 22
    y += 30
    for i, t in enumerate(["Đồng ý cấp đủ số lượng", "Chuyển kho xuất ngay trong tuần", "Lưu ý ghi sổ theo dõi",
                           "Ký nhận đầy đủ khi lấy hàng"]):
        p.hand(L + 10, y, t, size=17, seed=41 + i, conf=0.8)
        y += 34
    p.line(L, y + 20, "Người đề nghị", size=13, italic=True)
    return p


def ngang():
    """Bảng tổng hợp nhiều cột trên trang nằm ngang."""
    use_page(841.89, 595.276)
    p = Page("wd_ngang")
    L, R = 56.0, 786.0
    p.line(L, 52, "CÔNG TY TNHH THIẾT BỊ MẪU", size=12, bold=True, align="center", width_pt=250)
    p.line(430, 52, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", size=12, bold=True, align="center", width_pt=356, same_line=True)
    p.line(430, 69, "Độc lập - Tự do - Hạnh phúc", size=13, bold=True, align="center", width_pt=356)
    p.rule(532, 74.5, 684)
    p.line(L, 104, "BẢNG TỔNG HỢP THIẾT BỊ NĂM 2026", size=15, bold=True, align="center", width_pt=R - L)
    p.line(L, 122, "(Kèm theo Công văn số 128/CV-TBM ngày 14 tháng 11 năm 2026)", size=12, italic=True, align="center",
           width_pt=R - L)
    xs = [L, L + 32, L + 200, L + 280, L + 330, L + 395, L + 480, L + 575, L + 650, R]
    rows = 11
    ys = [140.0 + i * 24 for i in range(rows + 1)]
    cell = p.table(xs, ys, merges=[(0, rows - 1, 3, rows - 1)])
    heads = ["TT", "Tên thiết bị", "Mã hiệu", "ĐVT", "Số lượng", "Đơn giá", "Thành tiền", "Năm cấp", "Ghi chú"]
    for i, hd in enumerate(heads):
        p.cell_text(cell(i, 0), hd, size=12, bold=True, align="center")
    names = ["Máy in laser khổ A4", "Màn hình 24 inch", "Bộ lưu điện 1000VA", "Máy quét tài liệu", "Bộ phát Wi-Fi",
             "Máy tính để bàn", "Máy chiếu", "Tủ hồ sơ", "Ghế làm việc"]
    for r in range(9):
        p.cell_text(cell(0, r + 1), str(r + 1), align="center")
        p.cell_text(cell(1, r + 1), names[r])
        p.cell_text(cell(2, r + 1), "TB-%03d" % (r * 17 + 104), align="center")
        p.cell_text(cell(3, r + 1), "Cái", align="center")
        p.cell_text(cell(4, r + 1), str(r + 2), align="right")
        p.cell_text(cell(5, r + 1), "%d.500.000" % (r + 1), align="right")
        p.cell_text(cell(6, r + 1), "%d.000.000" % ((r + 1) * (r + 2)), align="right")
        p.cell_text(cell(7, r + 1), str(2018 + r % 7), align="center")
        p.cell_text(cell(8, r + 1), "Đang dùng" if r % 3 else "Chờ sửa chữa")
    p.cell_text(cell(0, rows - 1), "Tổng cộng", bold=True, align="center")
    p.cell_text(cell(6, rows - 1), "330.000.000", bold=True, align="right")
    y = p.para(L, ys[-1] + 24, R - L, BODY3, size=13, lead=1.32, indent=28.0) + 14
    p.line(L, y, "Nơi nhận:", size=11, bold=True, italic=True)
    p.line(540, y, "GIÁM ĐỐC", size=13, bold=True, align="center", width_pt=190, same_line=True)
    p.line(L, y + 14, "- Như trên;", size=11)
    p.line(L, y + 28, "- Lưu: VT, HC.", size=11)
    p.line(540, y + 60, "Nguyễn Văn An", size=13, bold=True, align="center", width_pt=190)
    return p


def maychu():
    """Văn bản đánh bằng phông máy chữ (Courier), giãn dòng đơn (bước dòng = 1,133 cỡ chữ), có bảng với ô hai ba dòng và
    bảng toàn từ ngắn viết HOA in thường (nét chữ hoa vốn dày hơn chữ thường: không được thành chữ đậm)."""
    use_font("LiberationMono")
    p = Page("wd_maychu")
    L, R, lead = 70.0, 538.0, 1.133
    p.max_size = 1.3     # dòng đứng riêng: cỡ chữ theo bề rộng
    p.line(L, 74, "QUY CHẾ QUẢN LÝ TÀI SẢN", size=13, bold=True, align="center", width_pt=R - L)
    p.max_size = lead
    y = 104.0
    for body in (BODY1, BODY2):
        y = p.para(L, y, R - L, body, size=11, lead=lead, indent=28.0) + 6
    xs, ys = [L, L + 150, L + 330, R], [y + i * 46.0 for i in range(4)]
    cell = p.table(xs, ys)
    rows = [("Bộ phận", "Việc phải làm", "Thời hạn"),
            ("Phòng Hành chính", "Lập danh mục, dán nhãn tài sản", "Trước ngày 15 hằng tháng"),
            ("Phòng Kế toán", "Đối chiếu sổ sách, trích khấu hao", "Trước ngày 25 hằng tháng")]
    for r, row in enumerate(rows):
        for c, text in enumerate(row):
            p.para(xs[c] + 5, ys[r] + 15, xs[c + 1] - xs[c] - 10, text, size=10, lead=lead, justify=False, bold=r == 0)
    y = ys[-1] + 24
    for body in (BODY1, BODY3):
        y = p.para(L, y, R - L, body, size=12, lead=lead, indent=28.0) + 6
    y = p.para(L, y, R - L, BODY2, size=11, lead=lead, justify=False) + 4
    p.max_size = 1.3
    xs, ys = [L + i * (R - L) / 6.0 for i in range(7)], [y + i * 20.0 for i in range(5)]
    cell = p.table(xs, ys)
    for r, row in enumerate([("Mã", "Tổ", "Thu", "Chi", "Vay", "Kho"), ("THU", "KV", "XÃ", "MAI", "BA", "VĂN"),
                             ("VAY", "KM", "VÂN", "CHI", "NĂM", "QUÝ"), ("VẬT", "TƯ", "MÁY", "IN", "CÁC", "BỘ")]):
        for c, text in enumerate(row):
            p.cell_text(cell(c, r), text, size=12, bold=r == 0, align="center")
    y = ys[-1] + 24
    p.line(330, y, "GIÁM ĐỐC", size=12, bold=True, align="center", width_pt=200)
    p.line(330, y + 62, "Nguyễn Văn An", size=12, align="center", width_pt=200)
    return p


def tungan():
    """Phiếu in phông không chân (rộng hơn Times New Roman) có bảng toàn TỪ NGẮN ở ba cỡ chữ: chữ "C" hở giữa thân ("CCCD",
    "CCC", "các"), dấu dính liền vào thân ở ảnh nhỏ ("LỄ", "cổ", "cũ"), chữ hoa in thường. Cỡ chữ trước đây đo theo dải thân
    chữ: "CCCD" ra 6,5 pt thay vì 13, "LỄ" to gấp 1,4 lần. Bản wd_tungan_dong: khung từ theo dòng (line_frames)."""
    use_font("LiberationSans")
    p = Page("wd_tungan")
    L, R = 70.0, 538.0
    p.max_size = 1.25
    p.line(L, 74, "PHIẾU KIỂM TRA HỒ SƠ", size=14, bold=True, align="center", width_pt=R - L)
    y = p.para(L, 104, R - L, BODY1, size=12, indent=28.0) + 6
    rows = [("CCCD", "CCC", "CO", "cũ", "LỄ", "cổ"), ("CCC", "CCCD", "COC", "rõ", "DỄ", "vũ"), ("COC", "CO", "CCCD", "sĩ", "HỖ", "cá"),
            ("KV", "VAY", "XÃ", "các", "LỖI", "số"), ("CQ", "CMND", "MST", "sẽ", "TẾ", "về"), ("THU", "CHI", "KM", "ca", "LỆ", "cả"),
            ("Áo", "Ông", "Ảnh", "ẤP", "Ấm", "Ổn")]
    for size in (11, 12, 13):
        xs, ys = [L + i * (R - L) / 6.0 for i in range(7)], [y + i * 20.0 for i in range(len(rows) + 1)]
        cell = p.table(xs, ys)
        for r, row in enumerate(rows):
            for c, text in enumerate(row):
                p.cell_text(cell(c, r), text, size=size, align="center")
        y = p.para(L, ys[-1] + 22, R - L, BODY3, size=12, indent=28.0) + 4
    return p


def dondien():
    """Đơn in sẵn để điền tay: dòng chấm / gạch dưới mà bộ nhận dạng ĐỌC RA thành chữ — đứng riêng ("........", "____"), dính
    vào chữ hai bên ("sinh:......Giới", "việc:____") hay xen giữa dòng ("ngày ..... tháng ..... năm 20....") —, nhãn in cạnh dòng
    chấm chỉ đọc được ở lượt nhận dạng lại, MỘT từ gạch chân (chữ hoa, chữ có đuôi, số), bảng toàn số ở nhiều cỡ chữ, hàng
    cuối toàn ký tự có nét chéo ("7", "/", "V", "A", "Y") in ĐỨNG.
    Cỡ chữ phải đúng ở mọi chỗ: trước đây nhãn đọc lại ra 4 pt, số trong ô 8 pt thay vì 12, gạch chân một từ bị mất, số có
    nhiều "7" thành chữ nghiêng."""
    p = Page("wd_dondien")
    L, R = 70.0, 538.0
    p.line(L, 74, "ĐƠN ĐĂNG KÝ THÀNH VIÊN", size=15, bold=True, align="center", width_pt=R - L)
    y = 104.0
    x = p.line(L, y, "Kính gửi:", size=13, underline=True)
    p.line(x + 5, y, "Ban Quản trị Hợp tác xã Mẫu", size=13, same_line=True)
    for t in ["Họ và tên: ............................................................",
              "Ngày sinh:................Giới tính:..........",
              "Số điện thoại: ____________ Email: ________________",
              "Nơi làm việc:_____________________________",
              "........................................................................................................"]:
        y += 23
        p.line(L, y, t, size=13)
    for label, dots in [("Địa chỉ:", 88), ("Tên người giới thiệu:", 64)]:
        y += 23
        x = p.line(L, y, label, size=13, again=0.8)
        p.line(x + 4, y, "." * dots, size=13, same_line=True)
    y += 27
    x = p.line(L, y, "Lưu", size=13, underline=True)
    p.line(x + 5, y, "một bản tại phòng Hành chính.", size=13, same_line=True)
    y += 23
    x = p.line(L, y, "TỔNG", size=13, bold=True, underline=True)
    p.line(x + 5, y, "số vốn góp từng năm:", size=13, same_line=True)
    y += 23
    x = p.line(L, y, "2026", size=13, underline=True)
    p.line(x + 5, y, "là năm đầu tiên áp dụng mức góp mới.", size=13, same_line=True)
    y += 23
    p.line(L, y, "quy", size=13, underline=True)
    xs = [L, L + 90, L + 180, L + 270, L + 360, R]
    rows = [("2022", "29", "12000", "1.200", "72"), ("2023", "14", "22000", "222.000", "27"), ("1999", "2", "7000", "7.272", "22"),
            ("2677", "77%", "77/77", "7.777", "VAY")]
    sizes = (12, 12, 11, 11, 12)
    ys = [y + 14 + i * 22.0 for i in range(len(rows) + 1)]
    cell = p.table(xs, ys)
    for r, row in enumerate(rows):
        for c, t in enumerate(row):
            p.cell_text(cell(c, r), t, size=sizes[c], align=("center", "left", "right")[c % 3])
    y = ys[-1] + 28
    p.line(L, y, "Số: ......../ĐK-HTX", size=12)
    p.line(300, y, "Hà Nội, ngày ..... tháng ..... năm 20....", size=13, italic=True, align="right", width_pt=R - 300, same_line=True)
    p.line(330, y + 20, "NGƯỜI LÀM ĐƠN", size=13, bold=True, align="center", width_pt=R - 330)
    return p


def shifted_fill(p):
    """Khung từ kiểu Tesseract thật: khung của dòng chấm / gạch dưới đứng riêng bắt đầu lấn vào chữ cuối của từ đứng trước,
    khung của từ đứng trước hẹp lại bấy nhiêu."""
    out = list(p.words)
    for i in range(1, len(out)):
        a, b = out[i - 1], out[i]
        if a[4] == b[4] and not b[5].strip("._") and a[5].strip("._"):
            x = a[2] - 0.35 * px(a[6])
            out[i - 1] = a[:2] + (x,) + a[3:]
            out[i] = (x,) + b[1:]
    return out


def merged_cells(p):
    """Kết quả nhận dạng kiểu ML Kit thật trên hoá đơn: chữ viết tay đọc ngay lượt đầu nhưng hai ô liền nhau bị đọc thành MỘT
    từ vắt qua đường kẻ dọc ("25.00050.000", "Phần2", "2Mắt"): các từ in + chữ viết tay, gộp các cặp đó (khung chung)."""
    pairs = [("25.000", "50.000"), ("10.000", "20.000"), ("Phần", "2"), ("40.000", "80.000"), ("30.000", "60.000"), ("2", "Mắt")]
    words = sorted(p.words + p.hand_words, key=lambda wd: (round(wd[8] / K / 6.0), wd[0]))
    out, i = [], 0
    while i < len(words):
        a = words[i]
        b = words[i + 1] if i + 1 < len(words) else None
        if b is not None and (a[5], b[5]) in pairs and abs(a[8] - b[8]) < px(8):
            out.append((min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]), a[4], a[5] + b[5], a[6], a[7], a[8],
                        b[7] + b[9] - a[7]))
            i += 2
            continue
        out.append(a)
        i += 1
    return out


# Lỗi chính tả kiểu bộ nhận dạng thật (ML Kit / Vision đọc sai dấu tiếng Việt, gặp trên trang thử của máy ảo): chữ đúng ->
# chữ "đọc được", thay cho các lần xuất hiện đầu tiên (số lần) theo thứ tự đọc. Bộ sửa chính tả (VietSpell) phải đưa tất cả
# về đúng chữ của đáp án.
OCR_NOISE = {
    "wd_congvan": [("CỘNG", "cỘNG", 1), ("NGHĨA", "NGHIA", 1), ("Số:", "Sõ:", 1), ("14", "I4", 1), ("11", "1l", 1),
                   ("kiểm", "kiốm", 1), ("thiết", "thlét", 2), ("Công", "iCông", 1), ("hoạch", "hoach", 1),
                   ("tiến", "tiễn", 1), ("lớn", "Iớn", 1), ("Kết", "Kêt", 1), ("được", "đuợc", 1), ("dưới", "duới", 1),
                   ("Tên", "Tön", 1), ("hiệu", "hlệu", 1), ("lượng", "luợng", 1), ("phối", "phôi", 1), ("lưu", "lru", 1),
                   ("2026", "2O26", 1)],
    "wd_vanban": [("THIẾT", "THIÊT", 1), ("Quyết", "Quyêt", 1), ("định", "dịnh", 1), ("nhân", "nhăn", 1), ("chiếu,", "chiéu,", 1),
                  ("thiết", "thiét", 1), ("quét,", "quẻt,", 1), ("hoặc", "hoăc", 1), ("Báo", "iBáo", 1), ("Hành", "Hãnh", 1),
                  ("tiết", "tiêt", 1), ("chống", "chông", 1), ("được", "đươc", 1), ("tháng", "thãng", 1), ("12,", "l2,", 1)],
}


def ocr_noise(name, words):
    """Các từ của trang (giữ thứ tự) với lỗi chính tả kiểu bộ nhận dạng thật (OCR_NOISE); khung / dòng giữ nguyên."""
    todo = {a: [b, k] for a, b, k in OCR_NOISE[name]}
    out = list(words)
    for i in sorted(range(len(words)), key=lambda i: (words[i][4], words[i][0])):
        t = words[i][5]
        if t in todo and todo[t][1] > 0:
            todo[t][1] -= 1
            out[i] = words[i][:5] + (todo[t][0],) + words[i][6:]
    left = [a for a, (b, k) in todo.items() if k > 0]
    if left:
        raise SystemExit("OCR_NOISE[%s]: không tìm thấy %s" % (name, left))
    return out


def photo(path, seed=8):
    """Ảnh chụp hoá đơn: trang đặt xoay 1,6 độ trên mặt bàn gỗ sẫm, có bóng đổ mềm, ánh sáng lệch, nhiễu, JPEG."""
    rng = np.random.RandomState(seed)
    p = hoadon()
    page = p.im.filter(ImageFilter.GaussianBlur(0.6))
    BW, BH = 1200, 1600
    yy, xx = np.mgrid[0:BH, 0:BW].astype(np.float32)
    grain = np.sin(xx * 0.045 + np.sin(yy * 0.011) * 3.0) * 9.0 + rng.randn(BH, BW) * 5.0
    bg = np.stack([96 + grain, 66 + grain * 0.8, 44 + grain * 0.6], axis=2)
    canvas = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8))
    pw = 1000
    ph = int(round(pw * H / W))
    pg = page.resize((pw, ph), Image.LANCZOS).convert("RGBA")
    pg = pg.rotate(1.6, resample=Image.BICUBIC, expand=True, fillcolor=(0, 0, 0, 0))
    ox, oy = (BW - pg.width) // 2, (BH - pg.height) // 2 + 10
    shadow = Image.new("L", pg.size, 0)
    shadow.paste(pg.split()[3], (0, 0))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    canvas.paste((22, 16, 12), (ox + 10, oy + 14), shadow.point(lambda v: v * 0.55))
    canvas.paste(pg, (ox, oy), pg)
    a = np.asarray(canvas).astype(np.float32)
    light = 0.86 + 0.16 * (0.7 * xx / BW + 0.3 * (1 - yy / BH))
    a = a * light[:, :, None] + rng.randn(BH, BW, 1) * 2.5
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(path, quality=90)
    print("đã ghi ảnh chụp hoá đơn %s (%dx%d)" % (path, BW, BH))


def line_frames(p):
    """Khung từ kiểu THEO DÒNG (mọi từ của dòng cao như nhau, tính từ đường chân chữ) thay vì sát mực: dấu của chữ hoa ("XÃ",
    "LỖI", "Áo") nằm ngoài khung. Chia chiều cao khung cho chiều cao chữ CÓ dấu thì cỡ chữ nhỏ đi 1/4, chữ thường thành đậm."""
    return [(x0 - 1, y - 0.74 * size * K, x1 + 1, y + 0.23 * size * K) + w[4:]
            for w in p.words for x0, x1, size, y in [(w[0], w[2], w[6], w[8])]]


def main():
    if "--photo" in sys.argv:
        photo(sys.argv[sys.argv.index("--photo") + 1])
        return
    n = 0
    for make in (congvan, bieumau, vanban, hoadon, bangthap, ghichu, ngang, maychu, dondien, tungan):
        use_page(595.276, 841.89)
        use_font("LiberationSerif")
        p = make()
        p.save()
        p.save("_blur", im=degrade(p.im))
        im, words, hand = skew(p, 0.5)
        p.save("_skew", im=im, words=words, hand=hand, skew_deg=0.5)
        n += 3
        if make is hoadon:
            # nhận dạng kiểu ML Kit: chữ viết tay đọc ngay lượt đầu, hai ô liền nhau thành một từ vắt qua đường kẻ dọc
            p.save("_gop", words=merged_cells(p), hand=[])
            n += 1
        if make is dondien:
            p.save("_lech", words=shifted_fill(p))
            n += 1
        if make is tungan:
            p.save("_dong", words=line_frames(p))
            n += 1
        if p.name in OCR_NOISE:
            # chữ đọc sai dấu / nhầm chữ như bộ nhận dạng thật: bộ sửa chính tả phải đưa về đúng đáp án
            p.save("_ocr", words=ocr_noise(p.name, p.words))
            n += 1
    print("đã ghi %d trang cạnh dài %d vào %s" % (n, LONG, OUT))


if __name__ == "__main__":
    main()
