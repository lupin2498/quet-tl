"""Ca đối kháng (NGOÀI repo) cho bộ dò vết bẩn của Làm phẳng: nội dung nhạt / mảnh nằm cạnh hoặc cắt qua vệt nếp gấp.
python3 adv_cases.py <repo>/tests/tools <thư-mục-ra> <cạnh-dài>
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
FI = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"
FLAT = (np.zeros((H, W)), np.zeros((H, W)))


def mix(c, k):
    return tuple(int(round(255 - (255 - v) * k)) for v in c)


def wav(seed, amp=0.007):
    return mw.waves(np.random.RandomState(seed), amp * H, 0.6 * W)


def form(p, lw=1, ink=INK):
    """Biểu mẫu: nhãn + gạch chân liền mảnh (mọi dòng) + đường kẻ rời dưới tiêu đề."""
    p.text(s(240), s(70), "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", font(mw.FB, 24))
    p.text(s(330), s(110), "Độc lập - Tự do - Hạnh phúc", font(mw.FB, 22))
    p.d.line([(s(340), s(146)), (s(650), s(146))], fill=ink, width=max(1, s(lw)))
    p.info.append("hrule %d %d %d" % (s(146), s(340), s(650)))
    p.text(s(360), s(190), "ĐƠN XIN NGHỈ PHÉP", font(mw.FB, 30))
    f = font(mw.FS, 22)
    y = s(280)
    for lb in ("Kính gửi:", "Họ và tên:", "Ngày sinh:", "Chức vụ:", "Đơn vị công tác:", "Lý do nghỉ:", "Thời gian:",
               "Nơi nghỉ:", "Điện thoại:", "Người thay:", "Ghi chú:"):
        bb = p.text(s(100), y, lb, f)
        x = bb[2] + s(10)
        yy = bb[3] + s(2)
        p.d.line([(x, yy), (s(890), yy)], fill=ink, width=max(1, s(lw)))
        p.info.append("hrule %d %d %d" % (yy, x, s(890)))
        y += s(58)
    y += s(40)
    p.text(s(150), y, "NGƯỜI LÀM ĐƠN", font(mw.FB, 22))
    p.text(s(600), y, "THỦ TRƯỞNG ĐƠN VỊ", font(mw.FB, 22))
    p.grow(s(100), s(70), s(890), y + s(40))
    return y


def folds(p, vert=True, horiz=True, diag=False):
    sh = np.ones((H, W))
    if vert:
        mw.crease(sh, p.info, W * 0.5 + s(4), 0, W * 0.5 - s(3), H, step=0.9, depth=0.3)
    if horiz:
        mw.crease(sh, p.info, 0, H * 0.52, W, H * 0.52 + s(5), step=0.88, depth=0.32)
    if diag:
        mw.crease(sh, p.info, W * 0.1, 0, W * 0.8, H, step=0.94, depth=0.26)
        mw.crease(sh, p.info, 0, H * 0.3, W, H * 0.12, step=0.95, depth=0.24)
    return sh


def c_foldform(warp, lw=1, ink=INK, diag=False):
    p = mw.Page()
    form(p, lw, ink)
    sh = folds(p, diag=diag)
    return (p,) + (wav(31) if warp else FLAT) + (sh,)


def faint_page(p, level=0.35, seed=3):
    """Như make_faint.py: đoạn in mờ + dòng nghiêng mờ + 3 dòng bút chì; ghi khung 'faint' vào đáp án."""
    p.text(s(120), s(80), "ĐƠN VỊ MẪU", font(mw.FB, 26))
    p.text(s(380), s(150), "PHIẾU ĐỀ NGHỊ CẤP VẬT TƯ", font(mw.FB, 30))
    y = p.para(s(110), s(230), s(780), 3, seed=seed)
    g = int(round(255 - (255 - 34) * level))
    gray = (g, g, g + 2)
    y0 = y + s(20)
    y = p.para(s(110), y0, s(780), 4, seed=seed + 1, fill=gray)
    p.info.append("faint %d %d %d %d" % (s(100), y0 - s(4), s(900), y - s(6)))
    f = font(FI, 20)
    bb = p.text(s(520), y + s(30), "Hà Nội, ngày 05 tháng 11 năm 2026", f, gray)
    p.info.append("faint %d %d %d %d" % (bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2))
    y += s(90)
    y = p.para(s(110), y, s(780), 2, seed=seed + 2)
    pg = int(round(255 - (255 - 90) * level))
    pencil = (pg, pg, pg)
    fh = font(FI, 26)
    rr = random.Random(7)
    yy = y + s(40)
    for t in ("Đã kiểm tra đủ số lượng", "Chuyển phòng kế toán thanh toán", "Ghi chú: thiếu 2 hộp mực in"):
        bb = p.text(s(140) + rr.randint(0, s(60)), yy, t, fh, pencil)
        p.info.append("faint %d %d %d %d" % (bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2))
        yy += s(64)
    p.text(s(150), yy + s(60), "NGƯỜI LẬP", font(mw.FB, 22))
    p.text(s(640), yy + s(60), "THỦ TRƯỞNG", font(mw.FB, 22))


def c_foldfaint(warp, diag=False, level=0.35):
    p = mw.Page()
    faint_page(p, level)
    sh = np.ones((H, W))
    # nếp dọc giữa trang + nếp ngang cắt qua đoạn in mờ + (tuỳ chọn) hai nếp chéo
    mw.crease(sh, p.info, W * 0.5 + s(4), 0, W * 0.5 - s(3), H, step=0.9, depth=0.3)
    mw.crease(sh, p.info, 0, s(395), W, s(401), step=0.88, depth=0.32)
    if diag:
        mw.crease(sh, p.info, W * 0.1, 0, W * 0.8, H, step=0.94, depth=0.26)
        mw.crease(sh, p.info, 0, H * 0.3, W, H * 0.12, step=0.95, depth=0.24)
    return (p,) + (wav(33) if warp else FLAT) + (sh,)


def c_crumplefaint():
    """Trang chữ in mờ + bút chì trên giấy nhàu (như wv_crumple)."""
    p = mw.Page()
    faint_page(p, 0.35)
    rng = np.random.RandomState(77)
    sh = mw.facets(rng, 30, 0.8)
    import math
    for _ in range(18):
        x0, y0 = rng.uniform(0, W), rng.uniform(0, H)
        ang = rng.uniform(0, math.pi)
        ln = rng.uniform(0.1, 0.35) * W
        mw.crease(sh, p.info, x0, y0, x0 + ln * math.cos(ang), y0 + ln * math.sin(ang), step=rng.uniform(0.9, 1.0),
                  depth=rng.uniform(0.12, 0.3), width=rng.uniform(1.6, 3.2))
    bx, by = mw.bumps(rng, 12, 0.010 * H, 0.06, 0.16)
    return p, bx, by, sh


def c_crumpleform():
    p = mw.Page()
    form(p, 1, INK)
    rng = np.random.RandomState(78)
    sh = mw.facets(rng, 30, 0.8)
    import math
    for _ in range(18):
        x0, y0 = rng.uniform(0, W), rng.uniform(0, H)
        ang = rng.uniform(0, math.pi)
        ln = rng.uniform(0.1, 0.35) * W
        mw.crease(sh, p.info, x0, y0, x0 + ln * math.cos(ang), y0 + ln * math.sin(ang), step=rng.uniform(0.9, 1.0),
                  depth=rng.uniform(0.12, 0.3), width=rng.uniform(1.6, 3.2))
    bx, by = mw.bumps(rng, 12, 0.010 * H, 0.06, 0.16)
    return p, bx, by, sh


def c_pencilmarks(warp):
    """Văn bản in đậm + ghi chú bút chì: gạch chân tay, gạch bỏ chéo, mũi tên, dấu tích, khoanh tròn; nếp gấp dọc."""
    p = mw.text_page(seed=12)
    pc = mix((60, 60, 60), 0.45)
    lw = max(1, s(2))
    d = p.d
    marks = []
    # gạch chân tay hơi dốc dưới một dòng
    marks.append([(s(110), s(232)), (s(500), s(228))])
    # gạch bỏ chéo qua khoảng trống giữa hai đoạn
    marks.append([(s(600), s(430)), (s(760), s(395))])
    # mũi tên chéo ở lề
    marks.append([(s(40), s(600)), (s(92), s(560))])
    marks.append([(s(92), s(560)), (s(78), s(563))])
    marks.append([(s(92), s(560)), (s(88), s(574))])
    # dấu tích
    marks.append([(s(30), s(800)), (s(42), s(818))])
    marks.append([(s(42), s(818)), (s(70), s(778))])
    # đường dọc đánh dấu lề (ngoặc)
    marks.append([(s(70), s(900)), (s(70), s(1040))])
    for m in marks:
        d.line(m, fill=pc, width=lw)
        x0, y0, x1, y1 = min(m[0][0], m[1][0]), min(m[0][1], m[1][1]), max(m[0][0], m[1][0]), max(m[0][1], m[1][1])
        p.info.append("faint %d %d %d %d" % (x0 - 3, y0 - 3, x1 + 3, y1 + 3))
    d.ellipse([s(300), s(1180), s(470), s(1230)], outline=pc, width=lw)
    p.info.append("faint %d %d %d %d" % (s(296), s(1176), s(474), s(1234)))
    sh = np.ones((H, W))
    mw.crease(sh, p.info, W * 0.5 + s(4), 0, W * 0.5 - s(3), H, step=0.9, depth=0.3)
    return (p,) + (wav(35) if warp else FLAT) + (sh,)


CASES = [
    ("wv_adv_foldform", lambda: c_foldform(True), 1), ("wv_flat_adv_foldform", lambda: c_foldform(False), 2),
    ("wv_adv_foldform2", lambda: c_foldform(True, lw=2, ink=mix(INK, 0.4)), 3),
    ("wv_adv_diagform", lambda: c_foldform(True, diag=True), 4),
    ("wv_adv_foldfaint", lambda: c_foldfaint(True), 5), ("wv_flat_adv_foldfaint", lambda: c_foldfaint(False), 6),
    ("wv_adv_diagfaint", lambda: c_foldfaint(True, diag=True), 7),
    ("wv_adv_crumplefaint", c_crumplefaint, 8),
    ("wv_adv_crumpleform", c_crumpleform, 9),
    ("wv_adv_pencil", lambda: c_pencilmarks(True), 10), ("wv_flat_adv_pencil", lambda: c_pencilmarks(False), 11),
]
only = os.environ.get("ONLY")
for name, make, seed in CASES:
    if only and only not in name:
        continue
    page, dx, dy, shade = make()
    mw.render(name, page, dx, dy, shade=shade, seed=seed)
print("đã ghi %d trang %dx%d vào %s" % (len(CASES), W, H, OUT))
