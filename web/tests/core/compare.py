#!/usr/bin/env python3
"""So kết quả lõi web (JavaScript do TeaVM sinh, tests/core/dump.mjs) với bản JVM (RefCore, DumpCore --word).

  compare.py img  <kết-quả-jvm (RefCore)> <kết-quả-js>
  compare.py word <kết-quả-jvm (DumpCore --word)> <kết-quả-js>

Hai bản chạy cùng một mã nguồn Java; phần bổ trợ biên dịch FloatPlugin làm tròn mọi phép tính float về độ chính xác đơn
nên bản JavaScript phải cho ĐÚNG kết quả của JVM: ảnh trùng từng điểm ảnh, 4 góc trang trùng tới 1/1000 điểm ảnh, PDF trùng
từng byte, document.xml và chữ đã sửa chính tả trùng từng ký tự, ảnh nhận dạng lại + hình cắt của Word trùng mã băm.
Thoát mã 1 nếu có bất kỳ sai khác nào.
"""
import os
import sys

import numpy as np

bad = 0
checks = 0


def fail(msg):
    global bad
    bad += 1
    print("LỆCH: " + msg)


def ok():
    global checks
    checks += 1


def cmp_raw(a, b, name):
    x = np.fromfile(a, dtype="<u4")
    y = np.fromfile(b, dtype="<u4")
    if x.shape != y.shape:
        fail("%s: kích thước %d khác %d" % (name, x.size, y.size))
        return
    d = np.zeros(x.shape, dtype=np.int16)
    for s in (0, 8, 16, 24):
        d = np.maximum(d, np.abs(((x >> s) & 255).astype(np.int16) - ((y >> s) & 255).astype(np.int16)))
    any_pct = float((d > 0).mean() * 100)
    big_pct = float((d > 16).mean() * 100)
    if any_pct > 0:
        fail("%s: %.3f%% điểm ảnh lệch, %.3f%% lệch quá 16 mức (tối đa %d)" % (name, any_pct, big_pct, int(d.max())))
    else:
        ok()
    return any_pct, big_pct, int(d.max())


def img(jd, sd):
    rj = open(os.path.join(jd, "results.txt"), encoding="utf-8").read().split("\n")
    rs = open(os.path.join(sd, "results.txt"), encoding="utf-8").read().split("\n")
    if len(rj) != len(rs):
        fail("results.txt: %d dòng khác %d" % (len(rj), len(rs)))
    for a, b in zip(rj, rs):
        ta, tb = a.split(), b.split()
        if ta[:1] == ["det"]:
            if len(ta) != len(tb) or ta[:4] != tb[:4]:
                fail("tìm mép: %r khác %r" % (a, b))
                continue
            if ta[4:5] == ["none"] or tb[4:5] == ["none"]:
                if ta[4:] != tb[4:]:
                    fail("tìm mép: %r khác %r" % (a, b))
                else:
                    ok()
                continue
            dmax = max(abs(float(u) - float(v)) for u, v in zip(ta[4:], tb[4:]))
            if dmax > 0.0005:
                fail("tìm mép %s: góc lệch %.3f điểm ảnh" % (ta[1], dmax))
            else:
                ok()
        elif a != b:
            fail("results.txt: %r khác %r" % (a, b))
        else:
            ok()
    worst = (0.0, 0.0, 0, "")
    n = 0
    npdf = 0
    for f in sorted(os.listdir(jd)):
        if f.endswith(".raw"):
            p = os.path.join(sd, f)
            if not os.path.exists(p):
                fail("thiếu " + f)
                continue
            r = cmp_raw(os.path.join(jd, f), p, f)
            n += 1
            if r and r[0] > worst[0]:
                worst = (r[0], r[1], r[2], f)
        elif f.endswith(".pdf"):
            p = os.path.join(sd, f)
            npdf += 1
            if not os.path.exists(p) or open(os.path.join(jd, f), "rb").read() != open(p, "rb").read():
                fail("PDF khác: " + f)
            else:
                ok()
    for f in os.listdir(sd):
        if f.endswith((".raw", ".pdf")) and not os.path.exists(os.path.join(jd, f)):
            fail("bản JS thừa " + f)
    # PDF chỉ được ghi khi thư mục đầu vào có ảnh .jpg: không có file nào để so = phần PDF chưa hề được kiểm
    if n == 0:
        fail("không có ảnh nào để so")
    if npdf == 0:
        fail("không có PDF nào để so (thư mục đầu vào thiếu ảnh .jpg)")
    print("ảnh: %d file; lệch nhiều nhất %s — %.3f%% điểm ảnh, %.3f%% quá 16 mức, tối đa %d mức; PDF: %d file trùng từng byte"
          % (n, worst[3], worst[0], worst[1], worst[2], npdf))


def word(jd, sd):
    exact = 0
    n = 0
    for f in sorted(os.listdir(jd)):
        if not f.endswith(".document.xml"):
            continue
        p = os.path.join(sd, f)
        if not os.path.exists(p):
            fail("thiếu " + f)
            continue
        a = open(os.path.join(jd, f), encoding="utf-8").read()
        b = open(p, encoding="utf-8").read()
        n += 1
        if a == b:
            exact += 1
            ok()
        else:
            i = next((k for k in range(min(len(a), len(b))) if a[k] != b[k]), min(len(a), len(b)))
            fail("%s: document.xml khác (từ ký tự %d): JVM …%s… JS …%s…" % (f, i, a[max(0, i - 60):i + 60], b[max(0, i - 60):i + 60]))
    if n == 0:
        fail("không có document.xml nào để so")
    print("Word: %d document.xml, %d trùng từng ký tự" % (n, exact))
    # ảnh nhận dạng lại + hình cắt: mã băm điểm ảnh (dòng "reread ..." / "pic ..." của word_results.txt)
    def marks(path):
        out = {}
        for line in open(path, encoding="utf-8"):
            t = line.split()
            if t[:1] == ["reread"]:
                out[" ".join(t[:3])] = " ".join(t[3:])
            elif t[:1] == ["pic"]:
                # JVM: pic <tên> <khổ> <i> px0 py0 px1 py1 <số điểm> <băm> <cỡ dữ liệu>; JS: pic <tên> <khổ> <i> <rộng> <cao> <số điểm> <băm>
                if len(t) == 11:
                    out[" ".join(t[:4])] = "%d %d %s %s" % (max(1, int(t[6]) - int(t[4])), max(1, int(t[7]) - int(t[5])), t[8], t[9])
                else:
                    out[" ".join(t[:4])] = " ".join(t[4:8])
        return out
    mj, ms = marks(os.path.join(jd, "word_results.txt")), marks(os.path.join(sd, "word_results.txt"))
    npic = 0
    for k in sorted(set(mj) | set(ms)):
        if mj.get(k) != ms.get(k):
            fail("%s: JVM %r khác JS %r" % (k, mj.get(k), ms.get(k)))
        else:
            ok()
            npic += 1
    print("Word: %d ảnh nhận dạng lại / hình cắt trùng mã băm" % npic)
    sj, ss = os.path.join(jd, "spell.txt"), os.path.join(sd, "spell.txt")
    if os.path.exists(sj):
        if not os.path.exists(ss):
            fail("thiếu spell.txt của bản JS")
        else:
            a = open(sj, encoding="utf-8").read().split("\n")
            b = open(ss, encoding="utf-8").read().split("\n")
            # dòng đầu: "spell <băm> <âm tiết> <trang> <dòng> <đổi> <chưa ổn định>" — so từ trường thứ 3
            if a[0].split()[2:] != b[0].split()[2:]:
                fail("spell.txt: dòng đầu %r khác %r" % (a[0], b[0]))
            diff = [k for k in range(1, max(len(a), len(b))) if k >= len(a) or k >= len(b) or a[k] != b[k]]
            if diff:
                k = diff[0]
                fail("spell.txt: %d dòng khác, đầu tiên dòng %d: %r khác %r" % (len(diff), k + 1, a[k] if k < len(a) else None, b[k] if k < len(b) else None))
            else:
                ok()
            print("sửa chính tả: %d dòng, %s" % (len(a) - 1, "trùng" if not diff else "KHÁC"))
    else:
        print("sửa chính tả: không có spell.txt (không so)")


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in ("img", "word"):
        print(__doc__)
        return 2
    (img if sys.argv[1] == "img" else word)(sys.argv[2], sys.argv[3])
    print("%d phép so đạt, %d lệch" % (checks, bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
