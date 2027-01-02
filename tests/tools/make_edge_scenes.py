#!/usr/bin/env python3
"""Ảnh chụp giấy tờ TỔNG HỢP cho bộ tìm mép trang (DocDetector): nhiều loại nền x loại giấy x tư thế x ánh sáng, kèm
đáp án 4 góc. Chấm bằng EvalEdges: vùng cắt tự động không được mất nội dung, không thừa nhiều nền.

    make_edge_scenes.py <thư-mục-ra> [số ảnh mỗi nhóm = 6] [hạt giống = 1] [--ppm]

Ghi <nhóm>_<số>.jpg (900 x 1200) và gt.txt (tên + 4 góc trên-trái, trên-phải, dưới-phải, dưới-trái; góc nằm ngoài khung
hình khi trang bị cắt). --ppm: ghi edge_<nhóm>_<số>.ppm (600 x 800) để đối chiếu bản Java với bản Swift (DumpCore).

Nhóm: nen-* mười loại nền (có nền trắng, caro, sọc, nhiều tờ giấy khác nằm dưới), giay-* tám loại giấy (hoá đơn dài, thẻ,
giấy vàng, dải màu tràn mép ở đầu trang, khung viền...), the-* tám tư thế (close: trang gần kín khung; cut: một phần trang
nằm ngoài khung; over: trang lớn hơn khung mọi phía; full: ảnh quét / ảnh chụp màn hình, trang là cả ảnh), sang-* ánh sáng."""
import math
import os
import random
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONTS = "/usr/share/fonts/truetype/dejavu/"
W, H = 900, 1200
PAPERS = ["a4", "a4land", "blank", "receipt", "card", "header", "yellow", "framed"]
TABLES = ["wood", "dark", "gray", "light", "white", "stripes", "checks", "tiles", "papers", "clutter"]
POSES = ["flat", "tilt", "rot", "far", "close", "cut", "over", "full"]
LIGHTS = ["normal", "dim", "shadow", "flash"]
WORDS = ("hôm nay tại văn phòng công ty hai bên tiến hành bàn giao các thiết bị dưới đây bên nhận đã kiểm tra số lượng "
         "chất lượng và đồng ý tiếp nhận theo biên bản đính kèm").split()


def text_page(rng, w, h, tint=(250, 250, 247), ink=30):
    im = Image.new("RGB", (w, h), tint)
    d = ImageDraw.Draw(im)
    size = max(12, int(min(w, h) * rng.uniform(.018, .028)))
    font = ImageFont.truetype(FONTS + "DejaVuSerif.ttf", size)
    bold = ImageFont.truetype(FONTS + "DejaVuSerif-Bold.ttf", int(size * 1.5))
    black, thin = (ink,) * 3, max(1, size // 12)
    m, y = int(w * rng.uniform(.06, .12)), int(h * .06)
    d.text((w // 2, y + size), "BIÊN BẢN BÀN GIAO", font=bold, fill=black, anchor="ma")
    y += size * 4
    while y < h * .93:
        if rng.random() < .1 and h - y > h * .3:  # bảng kẻ
            rows, rh = rng.randint(4, 9), int(size * 1.9)
            for r in range(rows + 1):
                d.line([(m, y + r * rh), (w - m, y + r * rh)], fill=black, width=thin)
            for c in [m, w - m] + [rng.randint(m + 40, w - m - 40) for _ in range(3)]:
                d.line([(c, y), (c, y + rows * rh)], fill=black, width=thin)
            y += rows * rh + size * 2
            continue
        x, n = m, 0
        while x < w - m - size * 4 and not (n > 3 and rng.random() < .03):
            t = rng.choice(WORDS)
            d.text((x, y), t, font=font, fill=black)
            x += d.textlength(t + " ", font=font)
            n += 1
        y += int(size * (1.6 if rng.random() > .12 else 2.8))
    return im


def paper(kind, rng):
    if kind == "a4land":
        return text_page(rng, 1754, 1240)
    if kind == "receipt":
        return text_page(rng, 620, 1700)
    if kind == "yellow":
        return text_page(rng, 1240, 1754, tint=(238, 222, 178))
    if kind == "blank":  # gần như trắng: vài dòng
        im = Image.new("RGB", (1240, 1754), (248, 248, 246))
        font = ImageFont.truetype(FONTS + "DejaVuSerif.ttf", 34)
        for k in range(rng.randint(2, 6)):
            ImageDraw.Draw(im).text((140, 200 + k * 60), "Ghi chú %d: gọi lại khách hàng" % (k + 1), font=font, fill=(40, 40, 60))
        return im
    if kind == "card":
        im = text_page(rng, 1100, 700, tint=(232, 240, 246))
        ImageDraw.Draw(im).rectangle([40, 160, 330, 560], fill=(150, 160, 175))
        return im
    im = text_page(rng, 1240, 1754)
    if kind == "header":  # dải màu tràn mép ở đầu trang
        ImageDraw.Draw(im).rectangle([0, 0, 1240, rng.randint(140, 420)], fill=tuple(rng.randint(20, 200) for _ in range(3)))
    if kind == "framed":  # khung viền in trong trang
        k = rng.randint(40, 90)
        ImageDraw.Draw(im).rectangle([k, k, 1240 - k, 1754 - k], outline=(40, 40, 40), width=rng.randint(3, 8))
    return im


def noise(rs, cell, amp):
    a = rs.normal(0, 1, (max(2, H // cell + 2), max(2, W // cell + 2))).astype(np.float32)
    return (np.asarray(Image.fromarray(a).resize((W, H), Image.BICUBIC)) * amp)[..., None]


def turned(deg):
    yy, xx = np.mgrid[0:H, 0:W]
    t = math.radians(deg)
    return xx * math.cos(t) + yy * math.sin(t), -xx * math.sin(t) + yy * math.cos(t)


def table(kind, rng, rs):
    a = np.zeros((H, W, 3), np.float32)
    if kind == "wood":
        a[:] = np.array([rng.randint(120, 175), rng.randint(80, 125), rng.randint(45, 85)], np.float32)
        grain = Image.fromarray(rs.normal(0, 1, (H // 3 + 1, 6)).astype(np.float32)).resize((W, H), Image.BICUBIC)
        a += np.asarray(grain)[..., None] * 12 + noise(rs, 5, 4)
        n = rng.randint(2, 6)
        for k in range(1, n):
            x = int(W * k / n + rng.uniform(-24, 24))
            a[:, x:x + 3] *= .55
    elif kind in ("dark", "gray"):
        a[:] = rng.randint(20, 60) if kind == "dark" else rng.randint(105, 165)
        a += noise(rs, 4, 4) if kind == "dark" else noise(rs, 7, 5)
    elif kind == "light":
        a[:] = np.array([1, .985, .96]) * rng.randint(196, 222)
        a += noise(rs, 10, 2.5)
    elif kind == "white":
        a[:] = np.array([1, .995, .985]) * rng.randint(224, 236)
        a += noise(rs, 15, 1.5)
    elif kind == "stripes":
        p = rng.randint(22, 68)
        u, _ = turned(rng.choice([0, 90, 45, rng.uniform(0, 180)]))
        a[:] = np.where((u % (2 * p) < p)[..., None], [rng.randint(30, 200) for _ in range(3)], [rng.randint(60, 230) for _ in range(3)])
    elif kind == "checks":
        p = rng.randint(38, 98)
        u, v = turned(rng.uniform(-20, 20))
        a[:] = np.where((((u // p) + (v // p)) % 2 == 0)[..., None], [rng.randint(120, 200), 40, 50], [225, 222, 215])
    elif kind == "tiles":
        a[:] = rng.randint(170, 205)
        p = rng.randint(195, 390)
        u, v = turned(rng.uniform(-12, 12))
        a[((u % p) < 5) | ((v % p) < 5)] *= .6
        a += noise(rs, 9, 3)
    elif kind == "papers":  # mặt bàn có nhiều tờ giấy in khác nằm dưới / bên cạnh
        a[:] = rng.randint(70, 130)
        im = Image.fromarray(a.astype(np.uint8))
        for _ in range(rng.randint(2, 4)):
            pg = text_page(rng, 675, 952).convert("RGBA").rotate(rng.uniform(-40, 40), expand=True, resample=Image.BICUBIC)
            im.paste(pg, (rng.randint(-450, W - 225), rng.randint(-525, H - 300)), pg)
        a = np.asarray(im).astype(np.float32).copy()
    elif kind == "clutter":  # đồ vật nhiều màu
        a[:] = [rng.randint(90, 150), rng.randint(90, 140), rng.randint(80, 130)]
        im = Image.fromarray(a.astype(np.uint8))
        d = ImageDraw.Draw(im)
        for _ in range(rng.randint(5, 10)):
            x, y, w, h = rng.randint(-75, W), rng.randint(-75, H), rng.randint(45, 315), rng.randint(30, 240)
            shape = d.rectangle if rng.random() < .6 else d.ellipse
            shape([x, y, x + w, y + h], fill=tuple(rng.randint(10, 245) for _ in range(3)))
        a = np.asarray(im.filter(ImageFilter.GaussianBlur(1.5))).astype(np.float32).copy()
    return a


def place(rng, pw, ph, pose):
    """4 góc của trang trong khung hình: nghiêng trong không gian, xoay, phóng theo tư thế."""
    if pose == "full":
        return np.array([[0, 0], [W, 0], [W, H], [0, H]], float)
    tilt = {"flat": 6, "tilt": 28, "rot": 12, "far": 14, "close": 5, "cut": 10, "over": 8}[pose]
    ax, ay = math.radians(rng.uniform(-tilt, tilt)), math.radians(rng.uniform(-tilt, tilt))
    rot = math.radians(rng.choice([-1, 1]) * rng.uniform(15, 43) if pose == "rot" else rng.uniform(-9, 9))
    c = np.array([[-pw, -ph, 0], [pw, -ph, 0], [pw, ph, 0], [-pw, ph, 0]], float) / 2 / max(pw, ph)
    rx = np.array([[1, 0, 0], [0, math.cos(ax), -math.sin(ax)], [0, math.sin(ax), math.cos(ax)]])
    ry = np.array([[math.cos(ay), 0, math.sin(ay)], [0, 1, 0], [-math.sin(ay), 0, math.cos(ay)]])
    rz = np.array([[math.cos(rot), -math.sin(rot), 0], [math.sin(rot), math.cos(rot), 0], [0, 0, 1]])
    p = c @ (rz @ ry @ rx).T
    q = p[:, :2] / (p[:, 2] + 2.2)[:, None]
    bw, bh = np.ptp(q[:, 0]), np.ptp(q[:, 1])
    if pose == "over":
        k = max(W / bw, H / bh) * rng.uniform(1.12, 1.35)
    else:
        k = min(W / bw, H / bh) * rng.uniform(*{"far": (.42, .58), "close": (.95, .985), "cut": (1.02, 1.12)}.get(pose, (.68, .9)))
    q = q * k
    mn, mx = q.min(0), q.max(0)
    free = np.array([W, H]) - (mx - mn)
    return q + np.array([rng.uniform(.15, .85), rng.uniform(.15, .85)]) * free - mn


def perspective(src, dst):
    a = []
    for (x, y), (u, v) in zip(dst, src):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    return np.linalg.solve(np.array(a, float), np.array(src, float).reshape(8))


def lit(a, light, rng):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    t = rng.uniform(0, 2 * math.pi)
    g = (xx / W - .5) * math.cos(t) + (yy / H - .5) * math.sin(t)
    if light == "normal":
        return a * (1 + .18 * g)[..., None]
    if light == "dim":
        return a * (.42 + .12 * g)[..., None]
    if light == "shadow":  # bóng tay / điện thoại vắt qua trang
        m = Image.new("L", (W, H), 0)
        x, y, r = rng.randint(150, W - 150), rng.randint(225, H - 150), rng.randint(190, 450)
        ImageDraw.Draw(m).polygon([(x - r, H), (x - r * .6, y), (x + r * .5, y - 60), (x + r, H)], fill=255)
        m = np.asarray(m.filter(ImageFilter.GaussianBlur(rng.uniform(8, 30)))).astype(np.float32) / 255
        return a * (1 - .42 * m)[..., None]
    cx, cy = rng.uniform(.3, .7) * W, rng.uniform(.3, .7) * H  # đèn chớp
    r2 = ((xx - cx) ** 2 + (yy - cy) ** 2) / (W * .45) ** 2
    return a * (.6 + .55 * np.exp(-r2))[..., None] + 70 * np.exp(-r2 * 6)[..., None]


def scene(job):
    out, ppm, name, kind, desk, pose, light, seed = job
    rng, rs = random.Random(seed), np.random.RandomState(seed)
    pg = paper(kind, rng)
    a = table(desk, rng, rs)
    q = place(rng, pg.width, pg.height, pose)
    corners = [tuple(p) for p in q]
    co = perspective([(0, 0), (pg.width, 0), (pg.width, pg.height), (0, pg.height)], corners)
    # bóng đổ của tờ giấy lên nền
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon(corners, fill=255)
    mask = mask.transform((W, H), Image.AFFINE, (1, 0, -rng.uniform(1.5, 7), 0, 1, -rng.uniform(1.5, 7)))
    a *= (1 - .35 * np.asarray(mask.filter(ImageFilter.GaussianBlur(rng.uniform(3, 9)))).astype(np.float32) / 255)[..., None]
    page = np.asarray(pg.transform((W, H), Image.PERSPECTIVE, co, Image.BICUBIC)).astype(np.float32) * .93
    al = Image.new("L", pg.size, 255).transform((W, H), Image.PERSPECTIVE, co, Image.BICUBIC)
    al = np.asarray(al.filter(ImageFilter.GaussianBlur(.6))).astype(np.float32)[..., None] / 255
    a = lit(a * (1 - al) + page * al, light, rng)
    a += rs.normal(0, rng.uniform(1.5, 6), a.shape)
    im = Image.fromarray(a.clip(0, 255).astype(np.uint8))
    if rng.random() < .5:
        im = im.filter(ImageFilter.GaussianBlur(rng.uniform(.3, 1.7)))
    if ppm:
        name = "edge_%s.ppm" % name
        im.resize((600, 800), Image.BILINEAR).save(os.path.join(out, name))
        q = q * 600 / W
    else:
        name += ".jpg"
        im.save(os.path.join(out, name), quality=rng.randint(70, 92))
    return name + " " + " ".join("%.1f" % v for v in q.reshape(-1))


def main():
    args = [x for x in sys.argv[1:] if not x.startswith("--")]
    if not args:
        sys.exit(__doc__)
    out, n, seed = args[0], int(args[1]) if len(args) > 1 else 6, int(args[2]) if len(args) > 2 else 1
    ppm = "--ppm" in sys.argv
    os.makedirs(out, exist_ok=True)
    r = random.Random(seed)
    jobs = []

    def group(tag, kind=None, desk=None, pose=None, light="normal"):
        for i in range(n):
            jobs.append((out, ppm, "%s_%03d" % (tag, i), kind or "a4", desk or r.choice(TABLES),
                         pose or r.choice(["flat", "flat", "tilt"]), light, r.randrange(1 << 30)))

    for b in TABLES:
        group("nen-" + b, desk=b)
    for p in PAPERS:
        group("giay-" + p, kind=p, desk=r.choice(["wood", "gray", "dark"]))
    for s in POSES:
        group("the-" + s, pose=s)
    for l in LIGHTS:
        group("sang-" + l, light=l)
    with Pool() as pool:
        rows = pool.map(scene, jobs, chunksize=4)
    # --ppm ghi chung thư mục với dữ liệu đối chiếu khác: đáp án để tên riêng
    with open(os.path.join(out, "edge_gt.txt" if ppm else "gt.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(rows) + "\n")
    print("%d ảnh -> %s" % (len(rows), out))


if __name__ == "__main__":
    main()
