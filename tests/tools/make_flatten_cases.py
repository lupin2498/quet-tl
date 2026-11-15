"""Sinh các ca hồi quy TỔNG HỢP cho bộ lọc "Làm phẳng" (Flatten) — các lỗi đã gặp ở những đợt rà soát trước khi phát hành:

  wv_stampover       con dấu đỏ đè lên các hàng của bảng (giấy gợn nhẹ): con dấu phải giữ màu đỏ, không bị coi là đường kẻ
  wv_flat_stamp      như trên, trang phẳng: không được nắn méo trang (vòng dấu cạnh dòng chữ từng làm cong trang phẳng)
  wv_bluebody        3 dòng tiêu đề in đen + 15 dòng chữ viết bút xanh (giấy gợn): các dòng chữ xanh phải được nắn thẳng
  wv_formblue        biểu mẫu in đen, phần điền viết bút xanh trên cùng dòng (giấy gợn): phải được nắn thẳng
  wv_foldtable       bảng gấp ba: hai nếp gấp sâu nằm ngang cắt giữa hai hàng của bảng (giấy gợn): nếp gấp không được
                     giữ lại thành vạch đậm vắt ngang bảng
  wv_flat_fold       như trên, trang phẳng
  wv_slanttable      bảng chụp nghiêng ~3 độ + giấy cong, góc trên trái in mờ / thiếu sáng (như ảnh người dùng gửi): bản
                     cũ của bộ lọc xoá mất dấu thanh và biến đường kẻ chéo vùng mờ thành nét đứt — đường kẻ / chữ vùng mờ
                     phải còn
  wv_notebook        giấy vở kẻ dòng xanh nhạt + lề đỏ + chữ viết bút xanh (giấy gợn): dòng kẻ in sẵn không được giữ
                     lại nguyên dòng (gt/wv_notebook.rules: x0 x1 của vùng không có chữ, rồi toạ độ dọc các dòng kẻ trên
                     trang phẳng)

  wv_flat_form       biểu mẫu PHẲNG: nhãn + dòng chấm / gạch chân liền để điền ("Họ và tên: ........") + đoạn văn. Dòng
                     chấm, gạch chân nằm ở chân chữ — thấp hơn vị trí dòng chữ đo được của nhãn đứng trước; bản cũ nối
                     nhãn với dòng chấm thành một dòng "bị gãy" rồi nắn cong trang phẳng (dịch tới 3-5 điểm ảnh, hàng
                     lệch trung bình 1,0-1,5 điểm ảnh) — trang phẳng không được nắn méo

  wv_faint           giữa các đoạn in đậm bình thường có một đoạn IN MỜ ĐỀU (hết mực, độ đậm 0,35), dòng ngày tháng nghiêng in
                     mờ và ba dòng chữ BÚT CHÌ (giấy gợn): chữ nhạt đều không có lõi nét đậm nên các bản trước — chỉ giữ
                     những gì nhận ra là nét mực, còn lại thành trắng — xoá mất cả đoạn (36-99% số điểm bộ lọc Thần kỳ còn
                     giữ); các khung "faint" của đáp án phải còn như ở bộ lọc Thần kỳ
  wv_flat_faint      như trên, trang phẳng
  wv_formline        biểu mẫu đã điền (nhãn in đen + chữ viết bút xanh) có GẠCH CHÂN LIỀN MẢNH màu xám dưới mỗi dòng, giấy
                     gợn, gấp tư: nếp dọc giữa trang cắt ngang mọi gạch chân, nếp ngang nằm giữa hai dòng. Các bản trước coi
                     gạch chân mảnh / nhạt trên trang gợn sóng là vệt nếp gấp và xoá (độ liền 61 / 3 / 72% ở cạnh dài 1000 /
                     1400 / 2000); gạch chân (ghi trong đáp án như hrule) phải còn liền, hai nếp gấp phải hết

Định dạng như make_wavy_images.py (dùng chung các hàm vẽ): <tên>.ppm + gt/ (trang phẳng, bản đồ biến dạng, thông tin đáp
án) để chạy EvalFlatten; trang tên bắt đầu bằng wv_flat_ được EvalFlatten kiểm tra như trang phẳng đối chứng.
Cách chạy: python3 tests/tools/make_flatten_cases.py <thư-mục> [cạnh-dài, mặc định 1400]
"""
import os
import random
import sys

import numpy as np

OUT = sys.argv[1] if len(sys.argv) > 1 else "out/flatten-cases"
LONG = sys.argv[2] if len(sys.argv) > 2 else "1400"
# make_wavy_images đọc thư mục ra + cạnh dài từ sys.argv khi được nạp
sys.argv = [sys.argv[0], OUT, LONG]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_wavy_images as mw  # noqa: E402

W, H, s, font = mw.W, mw.H, mw.s, mw.font
FI = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"
if not os.path.exists(FI):
    FI = mw.FS
BLUE = (30, 58, 170)
FLAT = (np.zeros((H, W)), np.zeros((H, W)))


def stamp_over(warp):
    # table_page(rows=10): đầu bảng ở y ~354 (đơn vị cạnh dài 1400), hàng cao 44 — con dấu phủ hàng 4-9
    p = mw.table_page(rows=10, seed=17)
    mw.stamp(p.d, s(640), s(600), s(80))
    p.info.append("stamp %d %d %d" % (s(640), s(600), s(80)))
    dx, dy = mw.waves(np.random.RandomState(101), 0.006 * H, 0.6 * W) if warp else FLAT
    return p, dx, dy, None


def header(p):
    p.text(s(240), s(70), "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", font(mw.FB, 24))
    p.text(s(330), s(110), "Độc lập - Tự do - Hạnh phúc", font(mw.FB, 22))
    p.text(s(300), s(180), "GIẤY ĐỀ NGHỊ THANH TOÁN", font(mw.FB, 30))


def words(rr, f, width, d):
    out = []
    while True:
        wd = rr.choice(mw.WORDS)
        if d.textlength(" ".join(out + [wd]), font=f) > width:
            return " ".join(out)
        out.append(wd)


def blue_body():
    p = mw.Page()
    header(p)
    rr = random.Random(4)
    f = font(FI, 24)
    y = s(260)
    for _ in range(15):
        bb = p.text(s(100), y, words(rr, f, s(780), p.d), f, BLUE)
        p.info.append("text %d %d %d" % ((bb[1] + bb[3]) // 2, bb[0], bb[2]))
        y += s(50)
    return p, *mw.waves(np.random.RandomState(5), 0.010 * H, 0.6 * W), None


def form_blue():
    p = mw.Page()
    header(p)
    rr = random.Random(3)
    f, fh = font(mw.FS, 22), font(FI, 25)
    y = s(270)
    for lb in ("Kính gửi:", "Họ và tên:", "Bộ phận:", "Nội dung:", "Số tiền:", "Bằng chữ:", "Kèm theo:", "Ghi chú:",
               "Người nhận:", "Địa chỉ:", "Lý do:"):
        bb = p.text(s(100), y, lb, f)
        bb2 = p.text(s(270), y - s(2), words(rr, fh, s(rr.uniform(480, 600)), p.d), fh, BLUE)
        p.info.append("text %d %d %d" % ((bb[1] + bb[3]) // 2, bb[0], bb2[2]))
        y += s(64)
    p.text(s(620), y + s(30), "NGƯỜI ĐỀ NGHỊ", font(mw.FB, 22))
    return p, *mw.waves(np.random.RandomState(5), 0.010 * H, 0.6 * W), None


def fold_table(warp):
    p = mw.table_page(rows=14, seed=3)
    sh = np.ones((H, W))
    # hai nếp gấp ngang sâu (tối 0,48) cắt giữa hàng 5 và hàng 11
    y1, y2 = s(354 + 44 * 5 + 20), s(354 + 44 * 11 + 24)
    mw.crease(sh, p.info, 0, y1, W, y1 + s(4), step=0.87, depth=0.48, width=2.4)
    mw.crease(sh, p.info, 0, y2, W, y2 - s(5), step=0.9, depth=0.48, width=2.4)
    dx, dy = mw.waves(np.random.RandomState(8), 0.007 * H, 0.6 * W) if warp else FLAT
    return p, dx, dy, sh


def slant_table():
    p = mw.table_page(rows=14, seed=5)
    # góc trên trái in mờ: mực nhạt dần tới 0,5 độ đậm (ảnh người dùng: chữ / đường kẻ vùng đó xám nhạt)
    a = np.asarray(p.im).astype(np.float64)
    fade = 0.5 + 0.5 * np.clip(1.5 * mw.XX / W + 1.2 * mw.YY / H - 0.45, 0.0, 1.0)
    a = 255.0 - (255.0 - a) * fade[:, :, None]
    p.im = mw.Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))
    p.d = mw.ImageDraw.Draw(p.im)
    # nghiêng ~2,9 độ (hàng kẻ dốc xuống bên phải) + giấy cong (mép dưới cong lên), co nhẹ theo phối cảnh
    u = (mw.XX - W / 2.0) / W
    v = (mw.YY - H / 2.0) / H
    dy = -0.05 * W * u + 0.035 * H * (u * u - 1.0 / 12) * (0.6 + v)
    dx = 0.02 * W * u * v
    return p, dx, dy, None


def notebook():
    p = mw.Page()
    rules = []
    for i in range(32):
        yy = s(120) + i * s(38)
        p.d.line([(0, yy), (W, yy)], fill=(170, 192, 222), width=max(1, s(2)))
        rules.append(yy)
    p.d.line([(s(110), 0), (s(110), H)], fill=(220, 120, 120), width=max(1, s(2)))
    rr = random.Random(12)
    f = font(FI, 24)
    for i in range(2, 31):
        if i % 6 == 5:
            continue
        bb = p.text(s(130), rules[i] - s(27), words(rr, f, s(rr.uniform(450, 750)), p.d), f, BLUE)
        p.info.append("text %d %d %d" % ((bb[1] + bb[3]) // 2, bb[0], bb[2]))
    with open(os.path.join(mw.GT, "wv_notebook.rules"), "w") as fo:
        fo.write("%d %d\n" % (s(920), W - s(25)))  # vùng không có chữ (chữ dài tối đa tới x = 130 + 750)
        fo.write(" ".join(map(str, rules)) + "\n")
    return p, *mw.waves(np.random.RandomState(31), 0.007 * H, 0.6 * W), None


def flat_form():
    p = mw.Page()
    header(p)
    f = font(mw.FS, 22)
    y = s(270)
    for i, lb in enumerate(("Kính gửi:", "Họ và tên:", "Ngày sinh:", "Chức vụ:", "Đơn vị công tác:", "Lý do nghỉ:",
                            "Thời gian:", "Nơi nghỉ:", "Điện thoại:")):
        bb = p.text(s(100), y, lb, f)
        x = bb[2] + s(10)
        if i % 3 == 2:
            # gạch chân liền, sát dưới chân chữ
            yy = bb[3] + s(2)
            p.d.line([(x, yy), (s(890), yy)], fill=mw.INK, width=max(1, s(2)))
        else:
            dots = ""
            while p.d.textlength(dots + ".", font=f) < s(890) - x:
                dots += "."
            p.text(x, y, dots, f)
        p.grow(s(100), bb[1], s(890), bb[3] + s(4))
        y += s(58)
    y = p.para(s(100), y + s(6), s(790), 5, seed=7) + s(40)
    p.text(s(600), y, "NGƯỜI LÀM ĐƠN", font(mw.FB, 22))
    return p, FLAT[0], FLAT[1], None


def ink(level, base=mw.INK):
    """Mực base in ở độ đậm level (0..1) trên giấy trắng."""
    return tuple(int(round(255 - (255 - v) * level)) for v in base)


def faint_page(warp):
    p = mw.Page()
    p.text(s(120), s(80), "ĐƠN VỊ MẪU", font(mw.FB, 26))
    p.text(s(380), s(150), "PHIẾU ĐỀ NGHỊ CẤP VẬT TƯ", font(mw.FB, 30))
    y = p.para(s(110), s(230), s(780), 3, seed=3)
    # đoạn in mờ (hết mực): cả đoạn nhạt đều
    gray = ink(0.35)
    y0 = y + s(20)
    y = p.para(s(110), y0, s(780), 4, seed=4, fill=gray)
    p.info.append("faint %d %d %d %d" % (s(100), y0 - s(4), s(900), y - s(6)))
    # dòng ngày tháng nghiêng in mờ, nằm riêng (không sát chữ đậm)
    bb = p.text(s(520), y + s(30), "Hà Nội, ngày 05 tháng 11 năm 2026", font(FI, 20), gray)
    p.info.append("faint %d %d %d %d" % (bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2))
    y = p.para(s(110), y + s(90), s(780), 2, seed=5)
    # chữ bút chì: nét mảnh xám nhạt, viết tay nghiêng
    pencil = ink(0.35, (90, 90, 90))
    fh = font(FI, 26)
    rr = random.Random(7)
    yy = y + s(40)
    for t in ("Đã kiểm tra đủ số lượng", "Chuyển phòng kế toán thanh toán", "Ghi chú: thiếu 2 hộp mực in"):
        bb = p.text(s(140) + rr.randint(0, s(60)), yy, t, fh, pencil)
        p.info.append("faint %d %d %d %d" % (bb[0] - 2, bb[1] - 2, bb[2] + 2, bb[3] + 2))
        yy += s(64)
    p.text(s(150), yy + s(60), "NGƯỜI LẬP", font(mw.FB, 22))
    p.text(s(640), yy + s(60), "THỦ TRƯỞNG", font(mw.FB, 22))
    dx, dy = mw.waves(np.random.RandomState(11), 0.008 * H, 0.6 * W) if warp else FLAT
    return p, dx, dy, None


def form_lines():
    p = mw.Page()
    header(p)
    rr = random.Random(3)
    f, fh = font(mw.FS, 22), font(FI, 25)
    uc = ink(0.7)
    y = s(270)
    ys = []
    for lb in ("Kính gửi:", "Họ và tên:", "Bộ phận:", "Nội dung:", "Số tiền:", "Bằng chữ:", "Kèm theo:", "Ghi chú:",
               "Người nhận:", "Địa chỉ:", "Lý do:"):
        bb = p.text(s(100), y, lb, f)
        bb2 = p.text(s(270), y - s(2), words(rr, fh, s(rr.uniform(300, 420)), p.d), fh, BLUE)
        p.info.append("text %d %d %d" % ((bb[1] + bb[3]) // 2, bb[0], bb2[2]))
        # gạch chân liền mảnh từ sau nhãn tới lề phải, sát dưới chân chữ (chữ viết tay chỉ phủ nửa đầu)
        x, yy = bb[2] + s(10), bb[3] + s(3)
        p.d.line([(x, yy), (s(890), yy)], fill=uc, width=max(1, s(1)))
        p.info.append("hrule %d %d %d" % (yy, x, s(890)))
        p.grow(s(100), bb[1], s(890), yy + s(2))
        ys.append(yy)
        y += s(64)
    p.text(s(620), y + s(30), "NGƯỜI ĐỀ NGHỊ", font(mw.FB, 22))
    sh = np.ones((H, W))
    # nếp dọc giữa trang cắt ngang mọi gạch chân; nếp ngang nằm giữa hai dòng (cách gạch chân phía trên ~17 / 1400 cạnh dài)
    yc = ys[6] + s(17)
    mw.crease(sh, p.info, W * 0.5 + s(4), 0, W * 0.5 - s(3), H, step=0.9, depth=0.3)
    mw.crease(sh, p.info, 0, yc, W, yc + s(4), step=0.88, depth=0.32)
    return p, *mw.waves(np.random.RandomState(5), 0.010 * H, 0.6 * W), sh


CASES = [
    ("wv_stampover", lambda: stamp_over(True), 51),
    ("wv_flat_stamp", lambda: stamp_over(False), 51),
    ("wv_bluebody", blue_body, 61),
    ("wv_formblue", form_blue, 61),
    ("wv_foldtable", lambda: fold_table(True), 71),
    ("wv_flat_fold", lambda: fold_table(False), 70),
    ("wv_slanttable", slant_table, 91),
    ("wv_notebook", notebook, 81),
    ("wv_flat_form", flat_form, 95),
    ("wv_faint", lambda: faint_page(True), 41),
    ("wv_flat_faint", lambda: faint_page(False), 41),
    ("wv_formline", form_lines, 97),
]

for name, make, seed in CASES:
    page, dx, dy, shade = make()
    if shade is None:
        mw.render(name, page, dx, dy, seed=seed)
    else:
        mw.render(name, page, dx, dy, shade=shade, seed=seed)
print("đã ghi %d trang %dx%d vào %s" % (len(CASES), W, H, OUT))
