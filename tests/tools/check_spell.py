#!/usr/bin/env python3
"""Kiểm kết quả bộ sửa chính tả (VietSpell) so với đáp án của tests/tools/make_spell_cases.py.

Cách chạy: python3 tests/tools/check_spell.py <thư-mục-có-spell_expect.tsv> <spell.txt> [<spell.txt>...]
  spell.txt: do `DumpCore --word` (Java) / `algotest --dump-word` (Swift) ghi từ spell_cases.tsv — dòng đầu là tóm tắt, rồi
  từng dòng đã sửa (các từ ngăn bằng tab), "=====" giữa các trang.
Dòng đáp án "?" bỏ qua; dòng khác phải trùng từng ký tự: văn bản đúng có địa danh / họ tên ngoài từ điển không được đổi
("Đắk Lắk" không thành "Đã Là"), lỗi kiểu bộ nhận dạng thật phải được sửa. Mã thoát 1 nếu có dòng lệch.
"""
import os
import sys


def read_lines(path):
    with open(path, encoding="utf-8", newline="") as f:
        lines = f.read().split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return lines


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    expect = read_lines(os.path.join(sys.argv[1], "spell_expect.tsv"))
    cases = read_lines(os.path.join(sys.argv[1], "spell_cases.tsv"))
    if len(expect) != len(cases):
        print("LỖI: spell_expect.tsv (%d dòng) không khớp spell_cases.tsv (%d dòng)" % (len(expect), len(cases)))
        sys.exit(1)
    bad = 0
    for path in sys.argv[2:]:
        got = read_lines(path)[1:]
        n_keep = n_fix = n_bad = 0
        if len(got) != len(expect):
            print("LỖI %s: %d dòng, đáp án %d dòng" % (path, len(got), len(expect)))
            bad += 1
            continue
        for i, (e, g) in enumerate(zip(expect, got)):
            if e == "?" or e == "=====":
                continue
            keep = cases[i] == e
            if keep:
                n_keep += 1
            else:
                n_fix += 1
            if g != e:
                n_bad += 1
                ws = [(a, b, c) for a, b, c in zip(cases[i].split("\t"), g.split("\t"), e.split("\t")) if b != c]
                print("LỖI dòng %d (%s): %s" % (i + 1, "phải giữ nguyên" if keep else "phải sửa",
                                               "; ".join("\"%s\" -> \"%s\" (đúng: \"%s\")" % w for w in ws[:6])))
        print("Sửa chính tả %s: %d dòng giữ nguyên + %d dòng phải sửa, %d dòng lệch đáp án" % (path, n_keep, n_fix, n_bad))
        bad += n_bad
    print("KẾT QUẢ KIỂM TRA SỬA CHÍNH TẢ: %s" % ("ĐẠT" if bad == 0 else "%d LỖI" % bad))
    sys.exit(0 if bad == 0 else 1)


if __name__ == "__main__":
    main()
