#!/bin/bash
# Bản sao tại chỗ của các bước kiểm thử thuật toán trong CI (android.yml job build + ios.yml job algo-linux): in một dòng
# cho mỗi bước ([tên] rc=<mã thoát> ... dòng cuối của log), log đầy đủ ở <thư-mục-làm-việc>/log/, cuối cùng "TỔNG: fail=0|1".
# Cách dùng: tests/tools/localtests.sh <repo> <thư-mục-làm-việc> [bước...]
#   bước: synth (tìm mép: 6 ảnh mẫu + 240 cảnh của EvalEdges) retouch flatten keep word fuzz salgo sfuzz cmp cmpword
#   (mặc định: tất cả, ~25 phút trên máy 4 nhân; riêng cmp ~8 phút, biên dịch Swift ~100 giây)
# Cần: Java, python3 + numpy + pillow + pypdf, phông DejaVu ĐỦ BỘ (fonts-dejavu-core + fonts-dejavu-extra — máy CI có
# DejaVuSans-Oblique, thiếu thì số đo các ca Làm phẳng lệch so với CI) + fonts-liberation, LibreOffice + poppler (bước word),
# Swift 5.10 ở /opt/swift510 hoặc trong PATH (các bước salgo sfuzz cmp cmpword). Thư mục làm việc nên nằm NGOÀI repo.
set -u
REPO=$(realpath "$1"); W=$(realpath -m "$2"); shift 2
STEPS=${*:-synth retouch flatten keep word fuzz salgo sfuzz cmp cmpword}
export PATH=/opt/swift510/usr/bin:$PATH
mkdir -p "$W/log"; cd "$REPO"
J="java -Djava.awt.headless=true -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -cp $W/cls"
T=tests/tools
fail=0
run(){ # run <tên> <lệnh...>: ghi log, in mã thoát
    local n=$1; shift
    local t0=$SECONDS
    ( set -o pipefail; "$@" ) > "$W/log/$n.txt" 2>&1; local rc=$?
    echo "[$n] rc=$rc ($((SECONDS-t0))s) :: $(grep -v '^Picked up' "$W/log/$n.txt" | tail -1 | cut -c1-220)"
    [ $rc = 0 ] || fail=1
}
rm -rf "$W/cls"; mkdir -p "$W/cls"
javac -encoding UTF-8 -d "$W/cls" android/app/src/main/java/vn/quettailieu/scanner/core/*.java android/tools/desktop/*.java 2>&1 | grep -v '^Picked up' || true
[ -f "$W/cls/DumpCore.class" ] || { echo "javac LỖI"; exit 1; }
need_swift=0; for s in $STEPS; do case $s in salgo|sfuzz|cmp|cmpword) need_swift=1;; esac; done
if [ $need_swift = 1 ]; then
    t0=$SECONDS
    swiftc -O -o "$W/algotest" ios/Sources/DocDetector.swift ios/Sources/Enhancer.swift ios/Sources/Retouch.swift ios/Sources/Flatten.swift ios/Sources/Geom.swift ios/Sources/PdfWriter.swift ios/Sources/WordFont.swift ios/Sources/WordDoc.swift ios/Sources/DocxWriter.swift ios/Sources/DocLayout.swift $(ls ios/Sources/VietSpell*.swift 2>/dev/null) ios/Tests/linux/main.swift > "$W/log/swiftc.txt" 2>&1 || { echo "swiftc LỖI"; tail -30 "$W/log/swiftc.txt"; exit 1; }
    echo "[swiftc] ok ($((SECONDS-t0))s) cảnh báo: $(grep -c warning: "$W/log/swiftc.txt")"
fi
A="$W/algotest"
for s in $STEPS; do case $s in
synth) run synth $J -DminOk=6 EvalSynth tests/images/gt.txt "$W/core"
    rm -rf "$W/edge-in"; python3 $T/make_edge_scenes.py "$W/edge-in" 8 > /dev/null 2>&1
    run edges $J EvalEdges "$W/edge-in" ;;
retouch) rm -rf "$W/retouch-in"; python3 $T/make_retouch_images.py "$W/retouch-in" 1400 > /dev/null 2>&1
    run retouch $J EvalRetouch "$W/retouch-in" ;;
flatten) rm -rf "$W/wavy-in"; python3 $T/make_wavy_images.py "$W/wavy-in" 1400 > /dev/null 2>&1
    run flatten $J EvalFlatten "$W/wavy-in"
    for L in 1000 1400 2000; do rm -rf "$W/cases-$L"; python3 $T/make_flatten_cases.py "$W/cases-$L" $L > /dev/null 2>&1
        run flatten-cases-$L $J EvalFlatten "$W/cases-$L"; done
    # cỡ ảnh kết quả thật (A4 300 dpi), ~1,3 GB mỗi bộ: dựng, chạy rồi xoá
    for G in wavy_images flatten_cases; do rm -rf "$W/big-$G"; python3 $T/make_$G.py "$W/big-$G" 3508 > /dev/null 2>&1
        run flatten-$G-3508 $J EvalFlatten "$W/big-$G"; rm -rf "$W/big-$G"; done ;;
keep) rm -rf "$W/flat-1500" "$W/flat-3000"; python3 $T/make_retouch_images.py "$W/flat-1500" 1500 > /dev/null 2>&1; python3 $T/make_retouch_images.py "$W/flat-3000" 3000 > /dev/null 2>&1
    run keep $J EvalKeep tests/images "$W/flat-1500" "$W/flat-3000" ;;
word) rm -rf "$W"/word-in "$W"/word-out "$W"/word-rend "$W"/word-letter "$W"/word-in-small "$W"/word-out-small
    python3 $T/make_word_pages.py "$W/word-in" 2200 > /dev/null 2>&1
    run word-eval $J EvalWord "$W/word-in" "$W/word-out"
    run word-check python3 $T/check_docx.py "$W/word-in" "$W/word-out" --render --keep "$W/word-rend"
    run word-eval-letter $J EvalWord "$W/word-in" "$W/word-letter" letter
    run word-check-letter python3 $T/check_docx.py "$W/word-in" "$W/word-letter" --size letter --render
    for G in 1500 2400; do
        rm -rf "$W/word-$G" "$W/word-$G-out"; python3 $T/make_word_pages.py "$W/word-$G" $G > /dev/null 2>&1
        run word-eval-$G $J EvalWord "$W/word-$G" "$W/word-$G-out"
        run word-check-$G python3 $T/check_docx.py "$W/word-$G" "$W/word-$G-out"; done
    python3 $T/make_word_pages.py "$W/word-in-small" 1100 > /dev/null 2>&1
    run word-eval-small $J EvalWord "$W/word-in-small" "$W/word-out-small"
    run word-check-small python3 $T/check_docx.py "$W/word-in-small" "$W/word-out-small" --content-only ;;
fuzz) rm -rf "$W/fuzz"; mkdir -p "$W/fuzz"
    run fuzz $J FuzzCore "$W/fuzz" 60
    run fuzz-pdf python3 $T/check_pdfs.py "$W/fuzz"
    run fuzz-docx python3 $T/check_docx_zip.py "$W/fuzz" ;;
salgo) rm -rf "$W/algo"; mkdir -p "$W/algo"
    python3 - "$W/algo" <<'PY'
from PIL import Image
import glob, os, sys
for f in glob.glob('tests/images/*.jpg'):
    Image.open(f).convert('RGB').save(sys.argv[1] + '/' + os.path.basename(f)[:-4] + '.ppm')
PY
    cp tests/images/doc_1_wood.jpg "$W/algo/sample.jpg"
    run salgo "$A" "$REPO/tests/images/gt.txt" "$W/algo" ;;
sfuzz) rm -rf "$W/sfuzz"; mkdir -p "$W/sfuzz" "$W/algo"; cp tests/images/doc_1_wood.jpg "$W/sfuzz/sample.jpg"
    run sfuzz "$A" --fuzz 60 "$W/sfuzz"
    run sfuzz-pdf python3 $T/check_pdfs.py "$W/sfuzz"
    run sfuzz-docx python3 $T/check_docx_zip.py "$W/sfuzz" ;;
cmp) rm -rf "$W"/core-in "$W"/core-java "$W"/core-swift "$W"/wv-big "$W"/wv-small "$W"/wv-mid
    python3 $T/make_core_inputs.py "$W/core-in" > /dev/null 2>&1
    python3 $T/make_edge_scenes.py "$W/core-in" 2 --ppm > /dev/null 2>&1
    python3 $T/make_retouch_images.py "$W/core-in" 700 > /dev/null 2>&1
    python3 $T/make_wavy_images.py "$W/core-in" 700 > /dev/null 2>&1
    python3 $T/make_wavy_images.py "$W/wv-big" 2700 > /dev/null 2>&1
    python3 $T/make_wavy_images.py "$W/wv-small" 520 > /dev/null 2>&1
    python3 $T/make_wavy_images.py "$W/wv-mid" 1000 > /dev/null 2>&1
    python3 - "$W" <<'PY'
from PIL import Image
import sys
W = sys.argv[1]
for src, names, prefix, rot in ((W + "/wv-big", ("wv_mixed",), "wv_big_", False),
                                (W + "/wv-big", ("wv_curl",), "wv_big_rot_", True),
                                (W + "/core-in", ("wv_waves",), "wv_rot_", True),
                                (W + "/wv-small", ("wv_mixed", "wv_waves"), "wv_small_", False),
                                (W + "/wv-small", ("wv_curl",), "wv_small_rot_", True),
                                (W + "/wv-mid", ("wv_folds", "wv_mixed", "wv_crumple"), "wv_mid_", False)):
    for n in names:
        im = Image.open("%s/%s.ppm" % (src, n))
        if rot:
            im = im.transpose(Image.Transpose.ROTATE_270)
        im.save(W + "/core-in/%s%s.ppm" % (prefix, n[3:]))
for doc, box, s in (("doc_1_wood", (214, 277, 1017, 1425), 1.0), ("doc_4_beige", (271, 333, 1016, 1380), 0.7),
                    ("doc_5_blue", (98, 226, 1000, 1383), 0.6)):
    im = Image.open("tests/images/%s.jpg" % doc).convert("RGB").crop(box)
    if s != 1.0:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.BOX)
    im.save(W + "/core-in/wv_doc_%s.ppm" % doc.split("_")[1])
PY
    rm -rf "$W"/wv-big "$W"/wv-small "$W"/wv-mid
    python3 $T/make_flatten_cases.py "$W/core-in" 1000 > /dev/null 2>&1
    run cmp-java $J DumpCore "$W/core-in" "$W/core-java"
    run cmp-swift "$A" --dump "$W/core-in" "$W/core-swift"
    run cmp python3 $T/compare_core.py "$W/core-in" "$W/core-java" "$W/core-swift"
    run cmp-pdf python3 $T/check_pdfs.py "$W/core-java" "$W/core-swift" ;;
cmpword) rm -rf "$W"/cw-*
    python3 $T/make_word_pages.py "$W/cw-in" 2200 > /dev/null 2>&1
    python3 $T/make_word_pages.py "$W/cw-mid" 1300 > /dev/null 2>&1
    python3 $T/make_word_junk.py "$W/cw-junk" > /dev/null 2>&1
    [ -f $T/make_spell_cases.py ] && python3 $T/make_spell_cases.py "$W/cw-junk" > /dev/null 2>&1
    for d in cw-in cw-mid cw-junk; do
        run $d-java $J DumpCore --word "$W/$d" "$W/$d-java"
        run $d-swift "$A" --dump-word "$W/$d" "$W/$d-swift"
        run $d-cmp python3 $T/compare_core.py --word "$W/$d-java" "$W/$d-swift"
    done
    [ -f $T/check_spell.py ] && run cw-spell python3 $T/check_spell.py "$W/cw-junk" "$W/cw-junk-java/spell.txt" "$W/cw-junk-swift/spell.txt"
    run cw-check python3 $T/check_docx.py "$W/cw-in" "$W/cw-in-swift/docx_a4"
    run cw-zip python3 $T/check_docx_zip.py "$W/cw-junk-swift" "$W/cw-junk-java" ;;
esac; done
echo "TỔNG: fail=$fail"
exit $fail
