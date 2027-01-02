#!/bin/bash
# Các bước kiểm thử lõi của bản web (không cần trình duyệt) — dùng chung cho CI (.github/workflows/web.yml) và máy tại chỗ:
# in một dòng cho mỗi bước ([tên] rc=<mã thoát> ... dòng cuối của log), log đầy đủ ở <thư-mục-làm-việc>/log/, cuối cùng
# "TỔNG: fail=0|1" (mã thoát 1 nếu có bước lỗi).
#
#   web/tests/coretests.sh <thư-mục-làm-việc-ngoài-repo> [bước...]
#
#   img       lõi JavaScript (web/build/core/js/core.js do TeaVM sinh) cho ĐÚNG kết quả của JVM trên ảnh tổng hợp: tìm mép,
#             nắn phẳng, mọi bộ lọc (+ tập kết hợp), xoá thông minh, dò ngón tay, PDF — trùng từng điểm ảnh / từng byte
#   word      như trên cho lõi chuyển sang Word + sửa chính tả (document.xml, chữ đã sửa, ảnh nhận dạng lại, hình cắt) trên
#             các trang có đáp án, trang rác và các ca chính tả; kiểm đáp án chính tả trên kết quả của bản JavaScript
#   deskew    ước lượng góc nghiêng trước khi nhận dạng chữ (app/js/deskew.js) trên các trang xoay -17..17 độ
#   unglue    tách các từ bị bộ nhận dạng đọc dính ("Sốlượng", app/js/unglue.js) trên từ vẽ sẵn có khe cho trước
#   licenses  file giấy phép của bản dựng (web/dist/licenses.txt) qua phần chuẩn bị hiển thị không mất chữ nào
#   ocr       chuyển các trang có đáp án sang Word bằng bộ nhận dạng THẬT (Tesseract.js) + lõi JavaScript trong Node:
#             mọi trang phải ra chữ (không trang nào thành ảnh), file .docx hợp lệ, không còn từ dính nhau / bị tách đôi;
#             chất lượng so với đáp án chỉ ghi lại
#   (mặc định: tất cả, ~6 phút trên máy 4 nhân)
#
# Cần: web/build.sh đã chạy (core.js, dist/, node_modules), Java 17+, Node 18+, python3 + numpy + pillow, phông DejaVu +
# fonts-liberation (các bộ sinh trang thử).
set -u
HERE=$(cd "$(dirname "$0")" && pwd); WEB=$(dirname "$HERE"); REPO=$(dirname "$WEB")
[ $# -ge 1 ] || { echo "Cách dùng: web/tests/coretests.sh <thư-mục-làm-việc> [img word deskew unglue licenses ocr]"; exit 2; }
W=$(realpath -m "$1"); shift
STEPS=${*:-img word deskew unglue licenses ocr}
CORE="$WEB/build/core/js/core.js"
SPELL="$REPO/android/app/src/main/assets/vispell.txt"
[ -f "$CORE" ] || { echo "Chưa có $CORE — chạy web/build.sh trước."; exit 2; }
mkdir -p "$W/log"; cd "$REPO"
J="java -Djava.awt.headless=true -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp $W/cls"
T=tests/tools
C=web/tests/core
fail=0
run(){ # run <tên> <lệnh...>: ghi log, in mã thoát
    local n=$1; shift
    local t0=$SECONDS
    ( set -o pipefail; "$@" ) > "$W/log/$n.txt" 2>&1; local rc=$?
    echo "[$n] rc=$rc ($((SECONDS-t0))s) :: $(grep -v '^Picked up' "$W/log/$n.txt" | grep -v '^[[:space:]]*$' | tail -1 | cut -c1-220)"
    [ $rc = 0 ] || fail=1
}
gen(){ # gen <lệnh sinh dữ liệu...>: lỗi thì dừng hẳn (thiếu numpy / pillow / phông)
    "$@" > "$W/log/gen.txt" 2>&1 || { echo "Sinh dữ liệu thử LỖI: $*"; tail -5 "$W/log/gen.txt"; exit 1; }
}
need_java=0; for s in $STEPS; do case $s in img|word) need_java=1;; esac; done
if [ $need_java = 1 ]; then
    rm -rf "$W/cls"; mkdir -p "$W/cls"
    javac -encoding UTF-8 -d "$W/cls" android/app/src/main/java/vn/quettailieu/scanner/core/*.java android/tools/desktop/*.java \
        $C/RefCore.java 2>&1 | grep -v '^Picked up' || true
    [ -f "$W/cls/RefCore.class" ] || { echo "javac LỖI"; exit 1; }
fi
pages(){ # các trang có đáp án của make_word_pages.py (dùng chung cho deskew và ocr)
    [ -f "$W/wd/wd_congvan.ppm" ] || { rm -rf "$W/wd"; gen python3 $T/make_word_pages.py "$W/wd" 2200; }
}
for s in $STEPS; do case $s in
img)
    rm -rf "$W/img-in" "$W/img-jvm" "$W/img-js"
    gen python3 $T/make_core_inputs.py "$W/img-in"
    gen python3 $T/make_retouch_images.py "$W/img-in" 700
    gen python3 $T/make_wavy_images.py "$W/img-in" 700
    gen python3 $T/make_edge_scenes.py "$W/img-in" 1 --ppm
    # ảnh JPEG để ghi PDF (PdfWriter nhúng nguyên byte JPEG): không có file .jpg thì phần PDF không được so
    cp tests/images/doc_1_wood.jpg tests/images/edit_page.jpg "$W/img-in/"
    run img-jvm $J RefCore "$W/img-in" "$W/img-jvm"
    run img-js node $C/dump.mjs "$CORE" img "$W/img-in" "$W/img-js"
    run img-cmp python3 $C/compare.py img "$W/img-jvm" "$W/img-js" ;;
word)
    rm -rf "$W/word-in" "$W/word-jvm" "$W/word-js"
    gen python3 $T/make_word_pages.py "$W/word-in" 2200
    gen python3 $T/make_word_junk.py "$W/word-in"
    gen python3 $T/make_spell_cases.py "$W/word-in"
    run word-jvm $J DumpCore --word "$W/word-in" "$W/word-jvm"
    run word-js node $C/dump.mjs "$CORE" word "$W/word-in" "$W/word-js" "$SPELL"
    run word-cmp python3 $C/compare.py word "$W/word-jvm" "$W/word-js"
    run word-spell python3 $T/check_spell.py "$W/word-in" "$W/word-jvm/spell.txt" "$W/word-js/spell.txt" ;;
deskew)
    pages
    run deskew node $C/deskew_test.mjs "$W/wd" ;;
unglue)
    run unglue node $C/unglue_test.mjs "$SPELL" ;;
licenses)
    run licenses node $C/licensetext_test.mjs "$WEB/dist/licenses.txt" ;;
ocr)
    pages
    rm -rf "$W/ocr-out"
    run ocr node $C/ocr_pages.mjs "$CORE" "$W/wd" "$W/ocr-out" "$SPELL"
    # trang có chữ mà không ra dòng nào = bộ nhận dạng không đọc được (trang vào Word dạng ảnh)
    if grep -q -- '-> 0 dòng' "$W/log/ocr.txt"; then
        echo "[ocr-text] rc=1 :: trang không đọc được chữ: $(grep -- '-> 0 dòng' "$W/log/ocr.txt" | cut -d' ' -f1 | tr '\n' ' ')"; fail=1
    else
        echo "[ocr-text] rc=0 :: $(grep -c -- '-> [0-9]* dòng' "$W/log/ocr.txt") trang đều ra chữ"
    fi
    run ocr-zip python3 $T/check_docx_zip.py "$W/ocr-out"
    run ocr-glue node $C/unglue_test.mjs "$SPELL" "$W/wd" "$W/ocr-out"
    # chất lượng so với đáp án (bộ nhận dạng thật có lỗi đọc: chỉ ghi lại, không tính đạt / không đạt)
    python3 $T/check_docx.py "$W/wd" "$W/ocr-out" --content-only > "$W/log/ocr-quality.txt" 2>&1
    echo "[ocr-quality] (chỉ ghi lại) :: $(tail -1 "$W/log/ocr-quality.txt" | cut -c1-220)" ;;
*) echo "Bước lạ: $s"; fail=1 ;;
esac; done
echo "TỔNG: fail=$fail"
exit $fail
