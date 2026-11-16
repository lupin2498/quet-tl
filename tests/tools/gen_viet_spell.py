#!/usr/bin/env python3
"""Sinh dữ liệu cho bộ sửa chính tả chữ nhận dạng (core/VietSpell.java + ios/Sources/VietSpell.swift).

Ghi android/app/src/main/assets/vispell.txt và bản sao y hệt ios/Resources/vispell.txt (UTF-8, dạng dòng):
  VISPELL 1
  # ... (ghi chú nguồn + giấy phép: hằng NOTICE bên dưới — bộ đọc bỏ qua mọi dòng "#" trước dòng "S")
  S <số âm tiết>
  <âm tiết> <chi phí>          chữ thường, dấu thanh đặt theo quy tắc chuẩn của VietSpell; chi phí = -100 log10(tần suất)
                               (số nguyên; âm tiết hay gặp xếp trước, chỉ số = thứ tự dòng)
  P <số cặp>
  <a> <v1> <v2> ...            các cặp âm tiết liền nhau của từ ghép trong từ điển: a, b là chỉ số âm tiết; b tăng dần,
                               vk = (b_k - b_{k-1}) * 2 + (từ ghép hai âm tiết có ở cả hai từ điển ? 1 : 0), b_0 = 0

Nguồn (truyền đường dẫn file .whl tải sẵn, không cần mạng):
  --wordfreq     wordfreq-3.1.1-py3-none-any.whl     (wordfreq/data/small_vi.msgpack.gz: tần suất âm tiết; dữ liệu
                                                       CC BY-SA 4.0, mã Apache-2.0)
  --underthesea  underthesea-9.5.0-py3-none-any.whl  (underthesea/corpus/data/Viet74K.txt: danh sách từ; Apache-2.0)
  --pyvi         pyvi-0.1.1-py2.py3-none-any.whl     (pyvi/models/words.txt: danh sách từ; MIT)
  --hunspell     /usr/share/hunspell/vi_VN.dic       (hunspell-vi: chỉ dùng để LỌC — âm tiết chỉ gặp một lần trong hai
                                                       danh sách từ được nhận khi có trong hunspell hoặc wordfreq; không
                                                       thêm âm tiết nào chỉ có trong hunspell)
Âm tiết = âm tiết của các từ trong Viet74K / pyvi (bỏ từ có gạch nối: phiên âm tiếng nước ngoài) và âm tiết có dấu của
wordfreq, phân tích được theo chính tả tiếng Việt (phụ âm đầu, vần, dấu thanh hợp lệ). Tần suất: cộng mọi cách viết cùng âm tiết trong wordfreq ("hòa"
và "hoà"); không có trong wordfreq -> chi phí MISSING.
Kết quả phải giống hệt nhau giữa các lần chạy (sắp xếp tường minh, không phụ thuộc thứ tự băm).

Cách chạy:
  python3 tests/tools/gen_viet_spell.py --wordfreq <whl> --underthesea <whl> --pyvi <whl> [--hunspell <dic>] [--check]
--check: chỉ so dữ liệu sinh ra với hai file đang có trong repo (mã thoát 1 nếu khác).
"""
import argparse
import gzip
import math
import os
import sys
import unicodedata
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
OUTS = [os.path.join(ROOT, "android", "app", "src", "main", "assets", "vispell.txt"),
        os.path.join(ROOT, "ios", "Resources", "vispell.txt")]
MISSING = 690
MIN_COST, MAX_COST = 150, 700

# Ghi chú nguồn + giấy phép, ghi ở đầu file dữ liệu (mỗi dòng thành một dòng "# ..."). File dữ liệu nằm trong bộ cài (APK /
# IPA) nên ghi chú phải nằm NGAY TRONG file: giấy phép CC BY-SA 4.0 của dữ liệu wordfreq đòi mọi bản phân phối ghi nguồn,
# nêu phần đã sửa, kèm đường dẫn tới giấy phép và giữ cùng giấy phép cho bản đã sửa (mục 3.a, 3.b); giấy phép MIT của pyvi
# đòi kèm nguyên văn. tests/tools/make_release.sh kiểm ghi chú này trong hai gói rồi xuất thành file văn bản gửi kèm bộ
# cài. Thêm / đổi nguồn dữ liệu thì sửa ở đây và ở mục "Dữ liệu bên thứ ba" của README.md.
NOTICE = """\
Dữ liệu bộ sửa chính tả chữ nhận dạng (VietSpell) của ứng dụng Quét Tài Liệu: âm tiết tiếng Việt + chi phí theo tần
suất + cặp âm tiết của từ ghép. Sinh bằng tests/tools/gen_viet_spell.py (https://github.com/lupin2498/quet-tl), không
sửa tay.

GIẤY PHÉP: file này được phân phối theo giấy phép Creative Commons Attribution-ShareAlike 4.0 International
(CC BY-SA 4.0, Ghi công - Chia sẻ tương tự): https://creativecommons.org/licenses/by-sa/4.0/
Bạn được sao chép, phân phối lại và sửa đổi file cho mọi mục đích, với điều kiện ghi nguồn như dưới đây, nêu rõ phần đã
thay đổi và phân phối bản đã sửa theo chính giấy phép này. Dữ liệu được cung cấp nguyên trạng, không kèm bảo đảm nào.
LICENSE: this file is licensed under the Creative Commons Attribution-ShareAlike 4.0 International License (URL above).
It is adapted (modified as described below) from the following sources and comes with no warranties.

NGUỒN / SOURCES:
1. wordfreq 3.1.1, Copyright 2022 Robyn Speer, https://github.com/rspeer/wordfreq — danh sách tần suất từ tiếng Việt
   "small_vi"; dữ liệu của wordfreq theo giấy phép CC BY-SA 4.0. Theo tài liệu của wordfreq, phần tiếng Việt tổng hợp từ
   Wikipedia (https://www.wikipedia.org), phụ đề OPUS OpenSubtitles 2018 (http://opus.nlpl.eu/OpenSubtitles.php, nguồn
   gốc: OpenSubtitles, http://www.opensubtitles.org/) và văn bản web OSCAR.
   Đã thay đổi: chỉ giữ từ là một âm tiết tiếng Việt hợp chính tả; cộng tần suất các cách viết của cùng một âm tiết; đổi
   tần suất thành chi phí nguyên (-100 log10 tần suất, trong khoảng 150-700); âm tiết chỉ có ở wordfreq được nhận khi có
   dấu và không quá hiếm so với âm tiết cùng chữ cái gốc.
2. underthesea 9.5.0, https://github.com/undertheseanlp/underthesea — danh sách từ Viet74K.txt; giấy phép Apache
   License 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
3. pyvi 0.1.1, Copyright (c) 2016 Viet-Trung Tran, https://github.com/trungtv/pyvi — danh sách từ words.txt; giấy phép
   MIT (nguyên văn ở cuối ghi chú này).
   Đã thay đổi (2 và 3): chỉ lấy âm tiết của các từ (bỏ từ có gạch nối) và cặp âm tiết của từ ghép hai âm tiết, ghi cặp
   bằng chỉ số âm tiết kèm cờ "có ở cả hai danh sách".
hunspell-vi (vi_VN.dic, GPL-2) chỉ dùng làm phép lọc: âm tiết chỉ gặp một lần trong hai danh sách từ và không có ở
wordfreq được giữ khi hunspell-vi cũng có; không chép âm tiết nào từ hunspell-vi.

The MIT License (MIT) — pyvi
Copyright (c) 2016 Viet-Trung Tran
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""

# ---------------------------------------------------------------------- chính tả (giống VietSpell.java / .swift)

FAMILIES = [
    ("a", 0, "aàáảãạ"), ("a", 1, "ăằắẳẵặ"), ("a", 2, "âầấẩẫậ"),
    ("e", 0, "eèéẻẽẹ"), ("e", 2, "êềếểễệ"),
    ("i", 0, "iìíỉĩị"),
    ("o", 0, "oòóỏõọ"), ("o", 2, "ôồốổỗộ"), ("o", 3, "ơờớởỡợ"),
    ("u", 0, "uùúủũụ"), ("u", 3, "ưừứửữự"),
    ("y", 0, "yỳýỷỹỵ"),
]
INFO = {}
FORM = {}
for b, m, forms in FAMILIES:
    for t, ch in enumerate(forms):
        INFO[ch] = (b, m, t)
        FORM[(b, m, t)] = ch
for c in "bcdghklmnpqrstvx":
    INFO[c] = (c, 0, 0)
    FORM[(c, 0, 0)] = c
INFO["đ"] = ("d", 4, 0)
FORM[("d", 4, 0)] = "đ"
VOWELS = set("aeiouy")
ONSETS = {"", "b", "c", "ch", "d", "đ", "g", "gh", "gi", "h", "k", "kh", "l", "m", "n", "ng", "ngh", "nh", "p", "ph",
          "qu", "r", "s", "t", "th", "tr", "v", "x"}
CODAS = {"", "c", "ch", "m", "n", "ng", "nh", "p", "t"}


def letters(s):
    """Âm tiết (chữ thường, NFC) -> [(gốc, dấu phụ, thanh)]; None nếu có ký tự ngoài bảng chữ tiếng Việt."""
    out = []
    for ch in s:
        if ch not in INFO:
            return None
        out.append(INFO[ch])
    return out


def spell(ls):
    return "".join(FORM[(b, m, 0)] for b, m, _ in ls)


def parse(ls):
    """(đầu nhóm nguyên âm, cuối nhóm nguyên âm) hoặc None; kiểm phụ âm đầu, âm cuối, quy tắc c/k, g/gh, ng/ngh."""
    n = len(ls)
    i = 0
    while i < n and ls[i][0] not in VOWELS:
        i += 1
    if i == n:
        return None
    on = spell(ls[:i])
    if on == "g" and ls[i][0] == "i" and ls[i][1] == 0 and i + 1 < n and ls[i + 1][0] in VOWELS:
        i += 1
        on = "gi"
    elif on == "q":
        if ls[i][0] != "u" or ls[i][1] != 0 or i + 1 >= n or ls[i + 1][0] not in VOWELS:
            return None
        i += 1
        on = "qu"
    if on not in ONSETS:
        return None
    j = i
    while j < n and ls[j][0] in VOWELS:
        j += 1
    coda = spell(ls[j:])
    if coda not in CODAS:
        return None
    v0 = ls[i][0]
    if on == "k" and v0 not in "eiy":
        return None
    if on == "c" and v0 in "eiy":
        return None
    if on in ("gh", "ngh") and v0 not in "ei":
        return None
    if on in ("g", "ng") and v0 == "e":
        return None
    if on == "ng" and v0 == "i":
        return None
    return i, j


def tone_pos(ls, i, j):
    """Vị trí dấu thanh chuẩn: nguyên âm có dấu phụ cuối cùng; một nguyên âm; có âm cuối -> nguyên âm cuối; ba nguyên âm
    -> giữa; oa / oe / uy -> nguyên âm thứ hai; còn lại -> nguyên âm đầu."""
    mods = [k for k in range(i, j) if ls[k][1] in (1, 2, 3)]
    if mods:
        return mods[-1]
    if j - i == 1:
        return i
    if j < len(ls):
        return j - 1
    if j - i == 3:
        return i + 1
    if ls[i][0] + ls[i + 1][0] in ("oa", "oe", "uy"):
        return i + 1
    return i


def base_key(s):
    """Chữ cái gốc của âm tiết (bỏ dấu, đ -> d)."""
    return "".join(INFO[ch][0] for ch in s)


def canon(s):
    """Âm tiết hợp lệ -> dạng chuẩn (chữ thường, NFC, dấu thanh ở vị trí chuẩn); None nếu không hợp lệ."""
    s = unicodedata.normalize("NFC", s.strip().lower())
    ls = letters(s)
    if not ls:
        return None
    tones = [t for _, _, t in ls if t]
    if len(tones) > 1:
        return None
    p = parse(ls)
    if p is None:
        return None
    i, j = p
    t = tones[0] if tones else 0
    coda = spell(ls[j:])
    # vần kết thúc bằng p, t, c, ch chỉ mang thanh sắc / nặng; ă, â luôn cần âm cuối (bỏ tên chữ cái "ă", "â")
    if coda in ("p", "t", "c", "ch") and t not in (2, 5):
        return None
    if not coda and ls[j - 1][0] == "a" and ls[j - 1][1] in (1, 2):
        return None
    k = tone_pos(ls, i, j)
    return "".join(FORM[(b, m, t if idx == k else 0)] for idx, (b, m, _) in enumerate(ls))


# ---------------------------------------------------------------------- nguồn

def read_zip(path, member):
    with zipfile.ZipFile(path) as z:
        return z.read(member)


def wordfreq_tokens(whl):
    import msgpack  # pip install msgpack
    data = msgpack.unpackb(gzip.decompress(read_zip(whl, "wordfreq/data/small_vi.msgpack.gz")), raw=False)
    if not isinstance(data, list) or not data or data[0].get("format") != "cB":
        raise SystemExit("small_vi.msgpack.gz: định dạng không đúng")
    out = []
    for i, bucket in enumerate(data[1:]):
        for t in bucket or []:
            out.append((t, i))     # tần suất 10^(-i/100)
    return out


def word_list(raw):
    out = []
    for line in raw.decode("utf-8").split("\n"):
        line = unicodedata.normalize("NFC", line.strip())
        if line:
            out.append(line.lower())
    return out


def hunspell_set(path):
    out = set()
    with open(path, encoding="utf-8") as f:
        lines = f.read().split("\n")
    for line in lines[1:]:
        w = line.strip().split("/")[0]
        k = canon(w) if w else None
        if k:
            out.add(k)
    return out


# ---------------------------------------------------------------------- dữ liệu

def build(args):
    wf = wordfreq_tokens(args.wordfreq)
    v74 = word_list(read_zip(args.underthesea, "underthesea/corpus/data/Viet74K.txt"))
    pyvi = word_list(read_zip(args.pyvi, "pyvi/models/words.txt"))
    hs = hunspell_set(args.hunspell) if args.hunspell else set()
    count = {}
    entries = []
    for src, ws in ((1, v74), (2, pyvi)):
        seen = set()
        for e in ws:
            if "-" in e or e in seen:
                continue
            seen.add(e)
            sy = [canon(x) for x in e.split()]
            if any(x is None for x in sy):
                # từ có phần không phải âm tiết tiếng Việt (phiên âm, ký hiệu): vẫn đếm các âm tiết hợp lệ của nó, không
                # lấy cặp
                for x in sy:
                    if x:
                        count[x] = count.get(x, 0) + 1
                continue
            for x in sy:
                count[x] = count.get(x, 0) + 1
            if len(sy) >= 2:
                entries.append((src, sy))
    freq = {}
    for t, i in wf:
        k = canon(t)
        if k:
            freq[k] = freq.get(k, 0.0) + 10.0 ** (-i / 100.0)
    # âm tiết: của các từ trong Viet74K / pyvi (gặp >= 2 lần, hoặc có trong hunspell / wordfreq) + âm tiết CÓ DẤU của wordfreq
    # (tên riêng hay gặp: "nguyễn", "huỳnh"... không có trong hai danh sách từ)
    lex = set(k for k, c in count.items() if c >= 2 or k in hs or k in freq)
    # (bỏ lỗi gõ phổ biến trên mạng: âm tiết hiếm hơn 20 lần âm tiết cùng chữ cái gốc đã có — "đuợc", "nguời", "chổ")
    top = {}
    for k in lex:
        b = base_key(k)
        top[b] = max(top.get(b, 0.0), freq.get(k, 0.0))
    for k in sorted(freq):
        if k not in lex and any(ch not in "abcdeghiklmnopqrstuvxy" for ch in k) and freq[k] >= 0.05 * top.get(base_key(k), 0.0):
            lex.add(k)
    lex = sorted(lex)
    cost = {}
    for k in lex:
        f = freq.get(k, 0.0)
        c = MISSING if f <= 0 else int(math.floor(-100.0 * math.log10(f) + 0.5))
        cost[k] = max(MIN_COST, min(MAX_COST, c))
    order = sorted(lex, key=lambda k: (cost[k], k))
    idx = {k: i for i, k in enumerate(order)}
    # cặp âm tiết: chỉ từ ghép HAI âm tiết (bit nguồn 1 = Viet74K, 2 = pyvi) — cặp bên trong từ / thành ngữ dài hơn thường
    # không phải từ ("chất đồng" trong "chất đồng vị", "đến bàn" trong "bầu dục đâu đến bàn thứ năm")
    pairs = {}
    for src, sy in entries:
        if len(sy) != 2 or not all(x in idx for x in sy):
            continue
        key = (idx[sy[0]], idx[sy[1]])
        pairs[key] = pairs.get(key, 0) | src
    # (dòng ghi chú trống ghi "#": bộ đọc bỏ cả dòng "#" lẫn dòng trắng, nhưng "#" giữ khối ghi chú liền một mạch)
    lines = ["VISPELL 1"] + [("# " + ln).rstrip() for ln in NOTICE.rstrip("\n").split("\n")] + ["S %d" % len(order)]
    for k in order:
        lines.append("%s %d" % (k, cost[k]))
    by_a = {}
    for (a, b), mask in pairs.items():
        by_a.setdefault(a, []).append((b, 1 if mask == 3 else 0))
    lines.append("P %d" % len(pairs))
    for a in sorted(by_a):
        bs = sorted(by_a[a])
        prev = 0
        vals = []
        for b, strong in bs:
            vals.append(str((b - prev) * 2 + strong))
            prev = b
        lines.append("%d %s" % (a, " ".join(vals)))
    text = "\n".join(lines) + "\n"
    stats = "âm tiết %d (có tần suất %d), cặp %d (cả hai từ điển %d), %d byte" % (
        len(order), sum(1 for k in order if k in freq), len(pairs), sum(1 for m in pairs.values() if m == 3),
        len(text.encode("utf-8")))
    return text, stats


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--wordfreq", required=True)
    ap.add_argument("--underthesea", required=True)
    ap.add_argument("--pyvi", required=True)
    ap.add_argument("--hunspell", default="/usr/share/hunspell/vi_VN.dic")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    if args.hunspell and not os.path.exists(args.hunspell):
        raise SystemExit("không có %s (gói hunspell-vi)" % args.hunspell)
    text, stats = build(args)
    data = text.encode("utf-8")
    if args.check:
        bad = [p for p in OUTS if not os.path.exists(p) or open(p, "rb").read() != data]
        print("vispell.txt: %s (%s)" % ("KHÁC: " + ", ".join(bad) if bad else "trùng dữ liệu sinh ra", stats))
        return 1 if bad else 0
    for p in OUTS:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(data)
    print("đã ghi %s: %s" % (", ".join(os.path.relpath(p, ROOT) for p in OUTS), stats))
    return 0


if __name__ == "__main__":
    sys.exit(main())
