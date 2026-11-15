#!/usr/bin/env python3
"""Sinh dữ liệu đối chiếu bộ sửa chính tả (core/VietSpell.java <-> ios/Sources/VietSpell.swift): <thư-mục>/spell_cases.tsv.

Mỗi dòng là một dòng chữ của bộ nhận dạng (các từ ngăn bằng tab); dòng "=====" ngăn các trang (bộ sửa dùng các từ khác
trên cùng trang làm ngữ cảnh). Nội dung: câu tiếng Việt TỔNG HỢP (lấy từ các trang thử của make_word_pages.py /
make_test_images.py và vài câu hành chính chung chung) bị làm hỏng theo các kiểu lỗi hay gặp của bộ nhận dạng thật — mất /
nhầm dấu thanh, mất dấu mũ / trăng / râu, dấu chồng gộp thành một dấu, đ -> d, i -> l, l đầu từ -> I, m <-> n, ê -> ô,
ư -> r, ký tự rác trước chữ hoa, chữ hoa / thường lẫn lộn, chữ có dấu của ngôn ngữ khác, 0 / O / I / l lẫn trong số, dấu
tổ hợp tách rời, thừa / thiếu một chữ cái — cùng các "từ" rác (ký tự lạ, emoji, ký tự điều khiển, từ rất dài, rỗng).
DumpCore --word và algotest --dump-word sửa từng trang rồi ghi spell.txt; compare_core.py --word so hai file từng byte.
Kết quả sinh ra cố định theo hạt giống.

Cách chạy: python3 tests/tools/make_spell_cases.py <thư-mục> [số-trang=60]
"""
import os
import random
import sys
import unicodedata

OUT = sys.argv[1] if len(sys.argv) > 1 else "out/word-junk"
PAGES = int(sys.argv[2]) if len(sys.argv) > 2 else 60

TEXT = """CÔNG TY TNHH MẪU
Số: 123/BB-2026
CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc
BIÊN BẢN BÀN GIAO THIẾT BỊ
Hôm nay, ngày 31 tháng 10 năm 2026, tại văn phòng công ty, hai bên tiến hành bàn giao các thiết bị dưới đây.
Bên nhận đã kiểm tra số lượng, chất lượng và đồng ý tiếp nhận.
STT Tên thiết bị Mã hiệu ĐVT Số lượng
Máy in laser
Màn hình 24 inch
Bàn phím
Chuột không dây
Ổ cứng 1TB
Bộ phát Wi-Fi
Máy chiếu
Loa hội nghị
Bộ lưu điện
Cáp mạng
Máy quét
Đèn bàn
BÊN GIAO BÊN NHẬN
CÔNG TY TNHH THIẾT BỊ MẪU
Số: 128/CV-TBM
Hà Nội, ngày 14 tháng 11 năm 2026
V/v kiểm kê thiết bị
Kính gửi: Ban Giám đốc Công ty
Thực hiện kế hoạch kiểm kê tài sản năm 2026 của Công ty, phòng Hành chính đã phối hợp với các bộ phận tiến hành rà soát toàn bộ thiết bị đang sử dụng tại văn phòng.
Kết quả cho thấy phần lớn thiết bị còn hoạt động tốt, một số máy in và bộ lưu điện đã hết thời hạn khấu hao cần được thay thế trong quý tới.
Để bảo đảm công việc không bị gián đoạn, phòng Hành chính đề nghị Ban Giám đốc xem xét phê duyệt danh mục thiết bị cần mua sắm bổ sung theo bảng kê dưới đây.
Phòng Hành chính xin cam đoan số liệu nêu trên là đúng với thực tế kiểm kê và chịu trách nhiệm về tính chính xác của báo cáo này.
Máy in laser khổ A4 Màn hình 24 inch Bộ lưu điện 1000VA Máy quét tài liệu Bộ phát Wi-Fi Tổng cộng
Nơi nhận: GIÁM ĐỐC (Ký, ghi rõ họ tên và đóng dấu) Như trên; Lưu: VT, HC.
Mẫu số 02/KK PHIẾU KIỂM KÊ TÀI SẢN CỐ ĐỊNH (Dùng cho các bộ phận thuộc khối văn phòng)
Bộ phận sử dụng: Người phụ trách: Thời điểm kiểm kê: Hình thức: Định kỳ Đột xuất Bàn giao
Tên tài sản Theo sổ sách Theo kiểm kê Ghi chú Số lượng Giá trị
Bàn làm việc gỗ Ghế xoay lưng lưới Hỏng 01 Tủ hồ sơ sắt 4 ngăn Máy tính để bàn Máy chiếu hội trường
Điều hòa 12000 BTU Bảo trì Máy hủy tài liệu Két sắt chống cháy
Giá trị tính bằng nghìn đồng. Phiếu lập thành 02 bản, mỗi bên giữ 01 bản.
NGƯỜI LẬP PHIẾU TRƯỞNG BỘ PHẬN KẾ TOÁN TRƯỞNG (Ký, họ tên)
QUY ĐỊNH VỀ QUẢN LÝ VÀ SỬ DỤNG THIẾT BỊ VĂN PHÒNG
(Ban hành kèm theo Quyết định số 45/QĐ-TBM ngày 02 tháng 01 năm 2026)
Điều 1. Phạm vi áp dụng
Quy định này áp dụng cho toàn bộ cán bộ, nhân viên đang làm việc tại trụ sở chính và các chi nhánh của Công ty.
Thiết bị văn phòng bao gồm máy tính, máy in, máy quét, máy chiếu, thiết bị mạng và các vật dụng đi kèm.
Điều 2. Trách nhiệm của người sử dụng
Giữ gìn, bảo quản thiết bị được giao; không tự ý tháo lắp, sửa chữa hoặc mang thiết bị ra khỏi cơ quan.
Báo ngay cho phòng Hành chính khi thiết bị hư hỏng, mất mát để lập biên bản và xử lý kịp thời.
Tắt nguồn thiết bị khi hết giờ làm việc nhằm tiết kiệm điện và phòng chống cháy nổ.
Điều 3. Kiểm kê định kỳ
Việc kiểm kê được thực hiện hai lần mỗi năm vào tháng 6 và tháng 12, kết quả được lập thành biên bản có chữ ký của người sử dụng và đại diện phòng Hành chính.
Mọi vướng mắc trong quá trình thực hiện đề nghị phản ánh về phòng Hành chính.
QUÁN CHÁO LÒNG MẪU ĐC: Số 12, đường Mẫu, phường Thử Nghiệm, TP. Mẫu ĐT: 0900.000.000
HÓA ĐƠN BÁN LẺ Tên khách hàng: Bàn 7 Địa chỉ:
Số TT Tên sản phẩm Đơn vị tính Số lượng Giá đơn vị Thành tiền
Lòng heo Thố 2 25.000 50.000 Mắt heo Cái 2 10.000 20.000 Đậu hũ chiên giòn Phần 2 40.000 80.000
Khăn lạnh Cái 2.000 Cháo huyết Tô 2 30.000 60.000 CỘNG: 210.000
Cộng thành tiền (viết bằng chữ): Ngày 24 tháng 8 năm 2026 NGƯỜI NHẬN HÀNG NGƯỜI LẬP PHIẾU
PHIẾU THÔNG TIN HỌC VIÊN
Thông tin cá nhân của học viên ghi theo giấy tờ tùy thân còn hiệu lực:
Họ và tên Ngày sinh Quê quán Trần Thị Bình 12/03/1990 Hà Nam
Tài khoản nhận học bổng (nếu có): Số tài khoản 0123 456 789 Ngân hàng Mẫu Chi nhánh Thành phố Mẫu
Học viên cam kết các thông tin kê khai ở trên là đúng sự thật.
GIẤY ĐỀ NGHỊ Kính gửi phòng Hành chính của công ty về việc cấp văn phòng phẩm.
Bộ phận Kế toán đề nghị cấp thêm giấy in khổ A4 và bút bi cho quý bốn.
Số lượng cụ thể xin xem bảng kê đính kèm theo giấy đề nghị này.
Đồng ý cấp đủ số lượng Chuyển kho xuất ngay trong tuần Lưu ý ghi sổ theo dõi Ký nhận đầy đủ khi lấy hàng
Người đề nghị
Biên bản kiểm kê tài sản số 12/BB ngày tháng năm về việc đề nghị thanh toán hợp đồng
Chuột quang Tổng cộng 1.250.000 đồng người lập biểu ký tên ghi rõ họ
Căn cứ vào tình hình thực tế, đơn vị đề xuất phương án sửa chữa và thay thế vật tư trong tháng tới.
Các phòng ban có trách nhiệm phối hợp thực hiện và báo cáo kết quả trước ngày 30 hằng tháng.
Hồ sơ gồm bản sao giấy chứng nhận, danh sách thành viên và biên bản họp của hội đồng.
Trường hợp có khó khăn, vướng mắc, các đơn vị phản ánh kịp thời để được hướng dẫn giải quyết.
Đơn giá đã bao gồm thuế giá trị gia tăng, chi phí vận chuyển và lắp đặt tại công trình.
Nhiệt độ làm việc cho phép từ 5 đến 40 độ, độ ẩm không quá 80 phần trăm.
Thời gian bảo hành mười hai tháng kể từ ngày nghiệm thu bàn giao đưa vào sử dụng.
Số liệu được tổng hợp từ báo cáo của các xí nghiệp, phân xưởng và tổ đội sản xuất."""

TONES = "̣̀́̉̃"
JUNK = ["|", "_", "l", "I", "1", "—", "||", "¦", "'", ".,", "(", "[]", "😀", "👨‍👩‍👧", "中文字", "​", "﻿", "a\u0000b",
        "\u0001", "<&>\"'", "W" * 40, "i" * 120, "Ω≈ç√", "ﬁ", "№5", "x²", "𝔘𝔫𝔦", "Ǻǻ", "ḁḀ", "…", "•", "‰", "0", "00",
        "1.250.000", "́", "̣́", "á́", "ê̂", "đ̛", "ꞌ", "Ŀ", "ŉ", "ǅ", "ΑΒΓ", "Ѐ",
        "ĐĐĐĐĐĐĐĐĐĐĐĐ", "nghiêngg", "aaaaaaaaaaa", "Ỵ", "ỵ", "\r", "x\ry", "­", "Ð", "ð", "ı", "İ", "ǰ", "ﬀ",
        "Ⅻ", "①", "ǈ", "ᵃ", "ä̈", "q", "qu", "gi", "ngh", "gì", "Qu", "QUỐC", "quốc", "gìn", "giữa", "khuya",
        "thuở", "hoà", "hòa", "HOÀ", "thuỷ", "THỦY", "khoẻ", "khỏe", "Ngoài", "uỷ", "ủy", "oà", "òa", "ạ"]
FOREIGN = {"ô": "ö", "ê": "ë", "â": "å", "ă": "ā", "ơ": "ő", "ư": "ü", "Ô": "Ö", "Ê": "Ë", "Â": "Å", "Ă": "Ā", "Ơ": "Ő",
           "Ư": "Ü", "ố": "ő", "ổ": "ö", "ã": "å", "ằ": "ā", "i": "į", "e": "ė", "a": "ä", "u": "û"}


def decompose(ch):
    d = unicodedata.normalize("NFD", ch)
    return d[0], [c for c in d[1:]]


def compose(base, marks):
    return unicodedata.normalize("NFC", base + "".join(marks))


def corrupt(w, rng):
    """Một lỗi kiểu bộ nhận dạng trên từ w (có thể không đổi)."""
    if not w:
        return w
    k = rng.randrange(22)
    chars = list(w)
    vowels = [i for i, c in enumerate(chars) if decompose(c)[0].lower() in "aeiouy"]
    marked = [i for i in vowels if decompose(chars[i])[1]]
    if k == 0 and marked:                      # mất dấu thanh
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m not in TONES])
    elif k == 1 and marked:                    # mất dấu mũ / trăng / râu
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m in TONES])
    elif k == 2 and marked:                    # dấu chồng gộp thành một dấu thanh khác
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [rng.choice(TONES[:4])])
    elif k == 3 and marked:                    # đổi dấu thanh
        i = rng.choice(marked)
        b, ms = decompose(chars[i])
        chars[i] = compose(b, [m for m in ms if m not in TONES] + [rng.choice(TONES)])
    elif k == 4 and ("đ" in w or "Đ" in w):    # đ -> d
        chars = list(w.replace("đ", "d").replace("Đ", "D"))
    elif k == 5 and "i" in w[1:]:              # i -> l
        i = w.index("i", 1)
        chars[i] = "l"
    elif k == 6 and w[0] == "l" and len(w) > 1:  # l đầu từ -> I
        chars[0] = "I"
    elif k == 7 and ("m" in w or "n" in w):    # m <-> n
        i = max(w.rfind("m"), w.rfind("n"))
        chars[i] = "n" if chars[i] == "m" else "m"
    elif k == 8 and "iê" in unicodedata.normalize("NFD", w).replace("̂", "ê").lower():
        chars = list(unicodedata.normalize("NFC", unicodedata.normalize("NFD", w).replace("ê", "ô", 1)))
    elif k == 9 and "ư" in w:                  # ư -> r
        chars = list(w.replace("ư", "r", 1))
    elif k == 10 and w[0].isupper() and len(w) > 2:  # ký tự rác trước chữ hoa
        chars = [rng.choice(["i", "l", "į", "s", "ı"])] + chars
    elif k == 11 and w.isupper() and len(w) > 2:     # chữ đầu viết thường trong từ viết hoa
        chars[0] = chars[0].lower()
    elif k == 12:                              # chữ có dấu của ngôn ngữ khác
        cand = [i for i, c in enumerate(chars) if c in FOREIGN]
        if cand:
            i = rng.choice(cand)
            chars[i] = FOREIGN[chars[i]]
    elif k == 13 and "o" in w:                 # 0 thay chữ o
        chars[w.index("o")] = "0"
    elif k == 14 and any(c.isdigit() for c in w):   # I / l / O lẫn trong số
        cand = [i for i, c in enumerate(chars) if c in "10"]
        if cand:
            i = rng.choice(cand)
            chars[i] = rng.choice(["I", "l"]) if chars[i] == "1" else "O"
    elif k == 15:                              # dấu tổ hợp tách rời
        return unicodedata.normalize("NFD", w)
    elif k == 16 and len(w) > 2:               # thiếu một chữ cái
        del chars[rng.randrange(len(chars))]
    elif k == 17 and len(w) > 1:               # thừa một chữ cái
        i = rng.randrange(len(chars))
        chars.insert(i, chars[i])
    elif k == 18:                              # viết hoa / thường cả từ
        return w.upper() if rng.random() < 0.5 else w.lower()
    elif k == 19 and marked:                   # thêm dấu thanh vào chữ i
        if "i" in w:
            chars[w.index("i")] = "í"
    return "".join(chars)


def main():
    rng = random.Random(20261115)
    lines = [ln.split(" ") for ln in TEXT.split("\n") if ln.strip()]
    out = []
    global truth
    truth = []
    for p in range(PAGES):
        rate = [0.0, 0.05, 0.15, 0.3, 0.5][p % 5]
        page = rng.sample(lines, min(len(lines), rng.randint(6, 24)))
        # bảng có hàng lặp lại: chép lại vài dòng (bộ nhớ đệm của trang)
        if p % 3 == 0:
            page += [rng.choice(page) for _ in range(rng.randint(2, 8))]
        for ln in page:
            ws = []
            tr = []
            for w in ln:
                w0 = w
                if rng.random() < rate:
                    w = corrupt(w, rng)
                if rng.random() < 0.01:
                    w = rng.choice(JUNK)
                    w0 = "<SKIP>"
                ws.append(w.replace("\t", " ").replace("\n", " "))
                tr.append(w0)
            out.append("\t".join(ws))
            truth.append("\t".join(tr))
        if p % 10 == 9:
            # dòng rác: ký tự lạ, từ rỗng, từ rất dài, mã Unicode ngẫu nhiên (bỏ nửa cặp thay thế)
            for _ in range(4):
                ws = []
                for _ in range(rng.randint(0, 12)):
                    r = rng.random()
                    if r < 0.4:
                        ws.append(rng.choice(JUNK))
                    elif r < 0.7:
                        s = ""
                        for _ in range(rng.randint(0, 14)):
                            cp = rng.choice([rng.randint(0x20, 0x24F), rng.randint(0x300, 0x36F), rng.randint(0x1E00, 0x1EFF),
                                             rng.randint(0x2000, 0x2BFF), rng.randint(0x1F300, 0x1F6FF)])
                            s += chr(cp)
                        ws.append(s.replace("\t", " ").replace("\n", " "))
                    else:
                        ws.append(corrupt(rng.choice(rng.choice(lines)), rng))
                out.append("\t".join(ws))
        out.append("=====")
        while len(truth) < len(out) - 1:
            truth.append("\t".join("<SKIP>" for _ in out[len(truth)].split("\t")))
        truth.append("=====")
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, "spell_truth.tsv"), "w", encoding="utf-8", newline="\n").write("\n".join(truth) + "\n")
    with open(os.path.join(OUT, "spell_cases.tsv"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(out) + "\n")
    print("đã ghi %d dòng (%d trang) vào %s/spell_cases.tsv" % (sum(1 for x in out if x != "====="), PAGES, OUT))


if __name__ == "__main__":
    main()
