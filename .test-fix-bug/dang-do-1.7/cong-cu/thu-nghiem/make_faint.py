"""Thử nghiệm: trang PHẲNG có chữ in mờ + chữ bút chì — Làm phẳng phải giữ như Thần kỳ.
make_faint.py <repo> <thư-mục-ra> <cạnh-dài>"""
import os, random, sys
import numpy as np
repo, OUT, LONG = sys.argv[1], sys.argv[2], sys.argv[3]
sys.argv = [sys.argv[0], OUT, LONG]
sys.path.insert(0, os.path.join(repo, "tests", "tools"))
import make_wavy_images as mw
W, H, s, font = mw.W, mw.H, mw.s, mw.font
FLAT = (np.zeros((H, W)), np.zeros((H, W)))
FI = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"
if not os.path.exists(FI):
    FI = mw.FS

def faint(level, warp=False, seed=3):
    """level: độ đậm mực của phần in mờ (0..1; 1 = mực thường)."""
    p = mw.Page()
    p.text(s(120), s(80), "ĐƠN VỊ MẪU", font(mw.FB, 26))
    p.text(s(380), s(150), "PHIẾU ĐỀ NGHỊ CẤP VẬT TƯ", font(mw.FB, 30))
    y = p.para(s(110), s(230), s(780), 3, seed=seed)
    g = int(round(255 - (255 - 34) * level))
    gray = (g, g, g + 2)
    # đoạn in mờ (hết mực): cả đoạn nhạt đều
    y = p.para(s(110), y + s(20), s(780), 4, seed=seed + 1, fill=gray)
    # dòng ngày tháng nghiêng in mờ, nằm riêng (không sát chữ đậm)
    f = font(FI, 20)
    p.text(s(520), y + s(30), "Hà Nội, ngày 05 tháng 11 năm 2026", f, gray)
    y += s(90)
    y = p.para(s(110), y, s(780), 2, seed=seed + 2)
    # chữ bút chì: nét mảnh xám, viết tay nghiêng
    pg = int(round(255 - (255 - 90) * level))
    pencil = (pg, pg, pg)
    fh = font(FI, 26)
    rr = random.Random(7)
    yy = y + s(40)
    for t in ("Đã kiểm tra đủ số lượng", "Chuyển phòng kế toán thanh toán", "Ghi chú: thiếu 2 hộp mực in"):
        p.text(s(140) + rr.randint(0, s(60)), yy, t, fh, pencil)
        yy += s(64)
    p.text(s(150), yy + s(60), "NGƯỜI LẬP", font(mw.FB, 22))
    p.text(s(640), yy + s(60), "THỦ TRƯỞNG", font(mw.FB, 22))
    dx, dy = mw.waves(np.random.RandomState(11), 0.008 * H, 0.6 * W) if warp else FLAT
    return p, dx, dy, None

for name, lv, warp in (("wv_flat_faint50", 0.5, False), ("wv_flat_faint35", 0.35, False), ("wv_flat_faint25", 0.25, False), ("wv_faintwave35", 0.35, True)):
    page, dx, dy, shade = faint(lv, warp)
    mw.render(name, page, dx, dy, seed=41)
print("ok", W, H)
