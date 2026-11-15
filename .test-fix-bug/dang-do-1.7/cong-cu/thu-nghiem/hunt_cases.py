"""Ca săn lỗi cho bộ lọc Làm phẳng (NGOÀI repo). Định dạng như make_flatten_cases.py.
python3 hunt_cases.py <repo>/tests/tools <thư-mục-ra> <cạnh-dài>
"""
import os
import random
import sys

import numpy as np

TOOLS, OUT, LONG = sys.argv[1], sys.argv[2], sys.argv[3]
sys.argv = [sys.argv[0], OUT, LONG]
sys.path.insert(0, TOOLS)
import make_wavy_images as mw  # noqa: E402

W, H, s, font = mw.W, mw.H, mw.s, mw.font
INK = mw.INK
BLUE = (30, 58, 170)
FI = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"
FLAT = (np.zeros((H, W)), np.zeros((H, W)))


def mix(c, k):
    """Mực c ở độ đậm k (0..1) trên giấy trắng."""
    return tuple(int(round(255 - (255 - v) * k)) for v in c)


def table2(p, top, cols, rows, rh, outer=True, rule=INK, outer_c=None, lw=None, seed=1, text=True, text_c=INK):
    d = p.d
    lw = lw if lw is not None else max(1, s(2))
    outer_c = outer_c if outer_c is not None else rule
    bot = top + (rows + 1) * rh
    for r in range(rows + 2):
        yy = top + r * rh
        edge = r == 0 or r == rows + 1
        if edge and not outer:
            continue
        d.line([(cols[0], yy), (cols[-1], yy)], fill=outer_c if edge else rule, width=lw)
        p.info.append("hrule %d %d %d" % (yy, cols[0], cols[-1]))
    for i, c in enumerate(cols):
        edge = i == 0 or i == len(cols) - 1
        if edge and not outer:
            continue
        d.line([(c, top), (c, bot)], fill=outer_c if edge else rule, width=lw)
        p.info.append("vrule %d %d %d" % (c, top, bot))
    p.grow(cols[0], top, cols[-1], bot)
    if text:
        heads = ["TT", "Tên thiết bị", "Mã hiệu", "ĐVT", "SL"]
        for i, hd in enumerate(heads[:len(cols) - 1]):
            p.text(cols[i] + s(8), top + s(9), hd, font(mw.FB, 20), text_c)
        names = ["Máy in laser", "Màn hình 24 inch", "Bàn phím", "Chuột không dây", "Ổ cứng 1TB", "Bộ phát Wi-Fi",
                 "Máy chiếu", "Loa hội nghị", "Bộ lưu điện", "Cáp mạng", "Máy quét", "Đèn bàn", "Tủ hồ sơ", "Ghế xoay"]
        f = font(mw.FS, 22)
        for r in range(rows):
            yy = top + (r + 1) * rh + s(9)
            p.text(cols[0] + s(14), yy, str(r + 1), f, text_c)
            p.text(cols[1] + s(8), yy, names[(r + seed) % len(names)], f, text_c)
            if len(cols) > 3:
                p.text(cols[2] + s(8), yy, "MH-%03d" % (r * 7 + 3), f, text_c)
            if len(cols) > 4:
                p.text(cols[3] + s(8), yy, "Cái", f, text_c)
            if len(cols) > 5:
                p.text(cols[4] + s(20), yy, str((r * 3) % 9 + 1), f, text_c)
    return bot


def page_with_table(rows=14, seed=1, **kw):
    p = mw.Page()
    p.text(s(120), s(90), "ĐƠN VỊ MẪU", font(mw.FB, 26))
    p.text(s(430), s(180), "BẢNG KÊ THIẾT BỊ", font(mw.FB, 34))
    y = p.para(s(110), s(260), s(780), 2, seed=seed)
    cols = [s(100), s(170), s(520), s(680), s(800), s(900)]
    yb = table2(p, y + s(24), cols, rows, s(44), seed=seed, **kw) + s(60)
    p.text(s(150), yb, "NGƯỜI LẬP", font(mw.FB, 22))
    p.text(s(640), yb, "THỦ TRƯỞNG", font(mw.FB, 22))
    return p


def fade_page(p, fade):
    a = np.asarray(p.im).astype(np.float64)
    a = 255.0 - (255.0 - a) * fade[:, :, None]
    p.im = mw.Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))
    p.d = mw.ImageDraw.Draw(p.im)
    return p


def wav(seed, amp=0.007):
    return mw.waves(np.random.RandomState(seed), amp * H, 0.6 * W)


def c_fadeleft(warp):
    # bảng in mờ nửa trái: độ đậm 0,35 ở mép trái -> 1,0 từ giữa trang
    p = page_with_table(seed=2)
    fade_page(p, 0.35 + 0.65 * np.clip(mw.XX / (0.55 * W), 0.0, 1.0))
    return (p,) + (wav(11) if warp else FLAT) + (None,)


def c_fadebottom(warp):
    p = page_with_table(seed=4)
    fade_page(p, 0.35 + 0.65 * np.clip((H - mw.YY) / (0.6 * H), 0.0, 1.0))
    return (p,) + (wav(12) if warp else FLAT) + (None,)


def c_allfaint(warp):
    # cả trang in nhạt 0,45
    p = page_with_table(seed=6)
    fade_page(p, np.full((H, W), 0.45))
    return (p,) + (wav(13) if warp else FLAT) + (None,)


def c_noborder(warp):
    p = page_with_table(seed=8, outer=False)
    return (p,) + (wav(14) if warp else FLAT) + (None,)


def c_faintborder(warp):
    # viền ngoài mờ gần như không thấy (độ đậm 0,12), kẻ trong bình thường
    p = page_with_table(seed=9, outer_c=mix(INK, 0.12))
    return (p,) + (wav(15) if warp else FLAT) + (None,)


def c_faintrules(warp):
    # mọi đường kẻ mờ (0,3), chữ bình thường
    p = page_with_table(seed=10, rule=mix(INK, 0.3))
    return (p,) + (wav(16) if warp else FLAT) + (None,)


def c_thinrules(warp):
    # đường kẻ 1 điểm ảnh màu xám (0,55)
    p = page_with_table(seed=11, rule=mix(INK, 0.55), lw=1)
    return (p,) + (wav(17) if warp else FLAT) + (None,)


def c_frame(warp):
    # khung trang đơn: 2 ngang + 2 dọc quanh văn bản
    p = mw.text_page(seed=3)
    x0, x1, y0, y1 = s(60), W - s(60), s(60), H - s(70)
    lw = max(1, s(2))
    p.d.line([(x0, y0), (x1, y0)], fill=INK, width=lw)
    p.d.line([(x0, y1), (x1, y1)], fill=INK, width=lw)
    p.d.line([(x0, y0), (x0, y1)], fill=INK, width=lw)
    p.d.line([(x1, y0), (x1, y1)], fill=INK, width=lw)
    p.info += ["hrule %d %d %d" % (y0, x0, x1), "hrule %d %d %d" % (y1, x0, x1),
               "vrule %d %d %d" % (x0, y0, y1), "vrule %d %d %d" % (x1, y0, y1)]
    p.grow(x0, y0, x1, y1)
    return (p,) + (wav(18) if warp else FLAT) + (None,)


def c_dblframe(warp):
    # khung đôi (hai nét sát nhau) như giấy khen / hoá đơn
    p = mw.text_page(seed=5)
    lw = max(1, s(2))
    for off in (0, s(8)):
        x0, x1, y0, y1 = s(50) + off, W - s(50) - off, s(50) + off, H - s(60) - off
        p.d.rectangle([x0, y0, x1, y1], outline=INK, width=lw)
        p.info += ["hrule %d %d %d" % (y0, x0, x1), "hrule %d %d %d" % (y1, x0, x1),
                   "vrule %d %d %d" % (x0, y0, y1), "vrule %d %d %d" % (x1, y0, y1)]
        p.grow(x0, y0, x1, y1)
    return (p,) + (wav(19) if warp else FLAT) + (None,)


VAR = os.environ.get("VAR", "")


def c_form(warp):
    # biểu mẫu: nhãn + dòng chấm, gạch chân liền, ô vuông đánh dấu; chữ ký đen + xanh
    p = mw.Page()
    p.text(s(240), s(70), "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", font(mw.FB, 24))
    p.text(s(330), s(110), "Độc lập - Tự do - Hạnh phúc", font(mw.FB, 22))
    p.d.line([(s(340), s(146)), (s(650), s(146))], fill=INK, width=max(1, s(2)))
    p.info.append("hrule %d %d %d" % (s(146), s(340), s(650)))
    p.text(s(360), s(190), "ĐƠN XIN NGHỈ PHÉP", font(mw.FB, 30))
    f = font(mw.FS, 22)
    y = s(280)
    labels = ("Kính gửi:", "Họ và tên:", "Ngày sinh:", "Chức vụ:", "Đơn vị công tác:", "Lý do nghỉ:", "Thời gian:",
              "Nơi nghỉ:", "Điện thoại:", "Người thay:", "Ghi chú:")
    for i, lb in enumerate(labels):
        bb = p.text(s(100), y, lb, f)
        x = bb[2] + s(10)
        if "nofill" in VAR:
            pass
        elif (i % 3 == 2 and "nounder" not in VAR) or "alldash" in VAR:
            # gạch chân liền mảnh
            yy = bb[3] + s(2)
            p.d.line([(x, yy), (s(890), yy)], fill=INK, width=max(1, s(1)))
            p.info.append("hrule %d %d %d" % (yy, x, s(890)))
        elif "nodots" not in VAR:
            dots = ""
            while p.d.textlength(dots + ".", font=f) < s(890) - x:
                dots += "."
            b2 = p.text(x, y, dots, f)
            p.info.append("dots %d %d %d %d" % (b2[0], b2[1], b2[2], b2[3]))
        y += s(58)
    # ô vuông đánh dấu
    for k in range(0 if "nobox" in VAR else 3):
        x0 = s(120) + k * s(250)
        p.d.rectangle([x0, y + s(10), x0 + s(26), y + s(36)], outline=INK, width=max(1, s(2)))
        p.text(x0 + s(40), y + s(8), ("Nghỉ phép", "Nghỉ ốm", "Việc riêng")[k], f)
    y += s(90)
    p.text(s(150), y, "NGƯỜI LÀM ĐƠN", font(mw.FB, 22))
    p.text(s(600), y, "THỦ TRƯỞNG ĐƠN VỊ", font(mw.FB, 22))
    if "nosig" not in VAR:
        mw.signature(p.d, s(140), y + s(50), s(230), s(70), INK, 5)
        mw.signature(p.d, s(620), y + s(50), s(230), s(70), (36, 62, 170), 9)
    p.info.append("sign %d %d %d %d" % (s(620), y + s(50), s(850), y + s(120)))
    p.info.append("sigk %d %d %d %d" % (s(140), y + s(50), s(370), y + s(120)))
    p.grow(s(100), s(70), s(890), y + s(120))
    return (p,) + (wav(20) if warp else FLAT) + (None,)


def c_lighttext(warp):
    # chữ nhạt (bút chì / photo mờ 0,38) cỡ nhỏ
    p = mw.Page()
    c = mix(INK, 0.38)
    p.text(s(330), s(100), "THÔNG BÁO KẾT QUẢ", font(mw.FB, 30), c)
    y = s(190)
    for k in range(5):
        y = p.para(s(100), y, s(790), 5, size=18, seed=40 + k, fill=c, gap=30) + s(24)
    return (p,) + (wav(21) if warp else FLAT) + (None,)


def c_grid(warp):
    # giấy ô li (ô vuông 5 mm xanh nhạt) + chữ viết bút xanh
    p = mw.Page()
    st = s(28)
    for yy in range(s(40), H - s(30), st):
        p.d.line([(0, yy), (W, yy)], fill=(176, 198, 226), width=max(1, s(1)))
    for xx in range(s(40), W - s(20), st):
        p.d.line([(xx, 0), (xx, H)], fill=(176, 198, 226), width=max(1, s(1)))
    rr = random.Random(7)
    f = font(FI, 24)
    y = s(40) + 3 * st
    for i in range(22):
        if i % 7 == 6:
            y += 2 * st
            continue
        out = []
        while True:
            wd = rr.choice(mw.WORDS)
            if p.d.textlength(" ".join(out + [wd]), font=f) > s(rr.uniform(450, 760)):
                break
            out.append(wd)
        bb = p.text(s(110), y - s(30), " ".join(out), f, BLUE)
        p.info.append("text %d %d %d" % ((bb[1] + bb[3]) // 2, bb[0], bb[2]))
        y += 2 * st
    return (p,) + (wav(22) if warp else FLAT) + (None,)


def c_stamptable2(warp):
    # con dấu đỏ + chữ ký đè lên bảng không viền ngoài
    p = page_with_table(rows=10, seed=12, outer=False)
    mw.stamp(p.d, s(640), s(600), s(80))
    p.info.append("stamp %d %d %d" % (s(640), s(600), s(80)))
    mw.signature(p.d, s(560), s(560), s(230), s(70), (36, 62, 170), 3)
    return (p,) + (wav(23) if warp else FLAT) + (None,)


def c_twotables(warp):
    # hai bảng nhỏ (3 hàng) cách nhau + bảng 1 hàng
    p = mw.Page()
    p.text(s(300), s(90), "BIÊN BẢN BÀN GIAO", font(mw.FB, 30))
    y = p.para(s(110), s(170), s(780), 2, seed=3)
    cols = [s(100), s(170), s(520), s(680), s(800), s(900)]
    y = table2(p, y + s(24), cols, 2, s(44), seed=3) + s(40)
    y = p.para(s(110), y, s(780), 3, seed=5) + s(20)
    y = table2(p, y, [s(100), s(400), s(650), s(900)], 1, s(50), seed=5, text=False) + s(40)
    y = p.para(s(110), y, s(780), 2, seed=7) + s(20)
    y = table2(p, y, [s(140), s(330), s(520), s(700), s(860)], 4, s(40), seed=9, text=False)
    return (p,) + (wav(24) if warp else FLAT) + (None,)


CASES = [
    ("wv_h_fadeleft", lambda: c_fadeleft(True), 1), ("wv_flat_h_fadeleft", lambda: c_fadeleft(False), 2),
    ("wv_h_fadebottom", lambda: c_fadebottom(True), 3), ("wv_flat_h_fadebottom", lambda: c_fadebottom(False), 4),
    ("wv_h_allfaint", lambda: c_allfaint(True), 5), ("wv_flat_h_allfaint", lambda: c_allfaint(False), 6),
    ("wv_h_noborder", lambda: c_noborder(True), 7), ("wv_flat_h_noborder", lambda: c_noborder(False), 8),
    ("wv_h_faintborder", lambda: c_faintborder(True), 9), ("wv_flat_h_faintborder", lambda: c_faintborder(False), 10),
    ("wv_h_faintrules", lambda: c_faintrules(True), 11), ("wv_flat_h_faintrules", lambda: c_faintrules(False), 12),
    ("wv_h_thinrules", lambda: c_thinrules(True), 13), ("wv_flat_h_thinrules", lambda: c_thinrules(False), 14),
    ("wv_h_frame", lambda: c_frame(True), 15), ("wv_flat_h_frame", lambda: c_frame(False), 16),
    ("wv_h_dblframe", lambda: c_dblframe(True), 17), ("wv_flat_h_dblframe", lambda: c_dblframe(False), 18),
    ("wv_h_form", lambda: c_form(True), 19), ("wv_flat_h_form", lambda: c_form(False), 20),
    ("wv_h_lighttext", lambda: c_lighttext(True), 21), ("wv_flat_h_lighttext", lambda: c_lighttext(False), 22),
    ("wv_h_grid", lambda: c_grid(True), 23), ("wv_flat_h_grid", lambda: c_grid(False), 24),
    ("wv_h_stamptable2", lambda: c_stamptable2(True), 25), ("wv_flat_h_stamptable2", lambda: c_stamptable2(False), 26),
    ("wv_h_twotables", lambda: c_twotables(True), 27), ("wv_flat_h_twotables", lambda: c_twotables(False), 28),
]
only = os.environ.get("ONLY")
for name, make, seed in CASES:
    if only and only not in name:
        continue
    page, dx, dy, shade = make()
    if shade is None:
        mw.render(name, page, dx, dy, seed=seed)
    else:
        mw.render(name, page, dx, dy, shade=shade, seed=seed)
print("đã ghi %d trang %dx%d vào %s" % (len(CASES), W, H, OUT))
