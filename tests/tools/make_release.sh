#!/bin/bash
# Xuất bộ cài từ kết quả CI của ĐÚNG commit đang đứng (HEAD):
#   - APK: bản release chưa ký do CI dựng (nhánh ci/android-build) -> zipalign -> ký bằng khoá gốc của ứng dụng;
#   - IPA: bản CI đã ký ad-hoc (nhánh ci/ios);
#   - ghi chú nguồn + giấy phép của dữ liệu đóng kèm (vispell.txt, CC BY-SA 4.0) -> QuetTaiLieu-<phiên-bản>-GIAY-PHEP.txt,
#     GỬI KÈM bộ cài.
# Chỉ xuất khi cả sáu nhánh kết quả ci/* đều ghi "sha=<HEAD> ... status=success" (build Android, máy ảo API 24 / 29 / 34,
# iOS Simulator, thuật toán Swift trên Linux), chứng thư của APK đúng là khoá gốc — ký bằng khoá khác thì máy đã cài
# bản cũ không cập nhật đè được — và file dữ liệu trong cả hai gói còn nguyên ghi chú giấy phép.
#
# Cách dùng: tests/tools/make_release.sh <phiên-bản> <thư-mục-ra> [file-keystore]
#   file-keystore mặc định: android/keystore/quettailieu.jks (không nằm trong repo; mật khẩu / bí danh như build.gradle.kts)
# Cần: git, zipalign, apksigner, aapt (Android build-tools), unzip.
set -euo pipefail
cd "$(dirname "$0")/../.."

VER=${1:?thiếu phiên bản, ví dụ 1.5}
OUT=${2:?thiếu thư mục ra}
KS=${3:-android/keystore/quettailieu.jks}
KS_PASS=quettailieu
ALIAS=quettailieu
# SHA-256 chứng thư của khoá gốc (các bản đã phát hành ký bằng khoá này)
WANT_CERT=c624003cb83bb2b567565dcd273d42d9b738642930867b1732d7a4087379aad5

HEAD=$(git rev-parse HEAD)
git fetch -q origin '+refs/heads/ci/*:refs/remotes/origin/ci/*'
bad=0
for b in android-build android-24 android-29 android-34 ios ios-algo; do
    s=$(git log -1 --format=%s "origin/ci/$b" 2>/dev/null || true)
    case "$s" in
        # lượt dispatch chỉ chạy vài bước (only=...) không đủ để phát hành dù "status=success"
        *" partial"*) echo "ci/$b CHƯA đạt cho $HEAD: lượt CI chỉ chạy một phần bước kiểm thử ($s)"; bad=1 ;;
        *"sha=$HEAD"*"status=success"*) echo "ci/$b: đạt" ;;
        *) echo "ci/$b CHƯA đạt cho $HEAD: ${s:-không có nhánh}"; bad=1 ;;
    esac
done
[ "$bad" = 0 ] || { echo "Chưa đủ kết quả CI cho commit này — không xuất bộ cài."; exit 1; }

[ -f "$KS" ] || { echo "Không có file khoá ký: $KS"; exit 1; }
mkdir -p "$OUT"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

git show origin/ci/android-build:apk/app-release-unsigned.apk > "$TMP/unsigned.apk"
zipalign -f -p 4 "$TMP/unsigned.apk" "$TMP/aligned.apk"
APK="$OUT/QuetTaiLieu-$VER.apk"
apksigner sign --ks "$KS" --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" --ks-key-alias "$ALIAS" --out "$APK" "$TMP/aligned.apk"
rm -f "$APK.idsig"
# (không dùng "| head": head đóng ống sớm làm lệnh trước nhận SIGPIPE, pipefail + set -e dừng cả script)
cert=$(apksigner verify --print-certs "$APK" | sed -n 's/.*certificate SHA-256 digest: //p' | sed -n 1p)
if [ "$cert" != "$WANT_CERT" ]; then
    rm -f "$APK"
    echo "SAI KHOÁ KÝ: chứng thư $cert, cần $WANT_CERT (khoá gốc). Không xuất APK."
    exit 1
fi
badging=$(aapt dump badging "$APK" | sed -n 1p)
case "$badging" in
    *"versionName='$VER'"*) ;;
    *) echo "APK không phải bản $VER: $badging"; exit 1 ;;
esac

IPA="$OUT/QuetTaiLieu-$VER.ipa"
git show origin/ci/ios:QuetTaiLieu-unsigned.ipa > "$IPA"
# Info.plist.txt do CI in ra bằng plutil -p: dòng "CFBundleShortVersionString = 1.5"
plist=$(git show origin/ci/ios:Info.plist.txt)
if ! grep -Eq "CFBundleShortVersionString = \"?$VER\"?\s*\$" <<<"$plist"; then
    echo "IPA không phải bản $VER:"; grep CFBundleShortVersionString <<<"$plist" || true
    rm -f "$IPA"
    exit 1
fi

# Dữ liệu sửa chính tả vispell.txt lấy tần suất từ wordfreq nên mang giấy phép CC BY-SA 4.0: mọi bản phân phối phải kèm
# ghi chú nguồn + phần đã sửa + đường dẫn tới giấy phép. Ghi chú nằm ở đầu chính file dữ liệu (các dòng "# ..." do
# gen_viet_spell.py ghi) nên đi theo cả hai gói — kiểm rằng file TRONG gói đúng là file của commit này (bước đóng gói nào
# đó gọt mất ghi chú là vi phạm giấy phép), rồi xuất ghi chú thành file văn bản để gửi kèm bộ cài.
LIC_URL=https://creativecommons.org/licenses/by-sa/4.0/
NOTICE="$OUT/QuetTaiLieu-$VER-GIAY-PHEP.txt"
no_release() { echo "$1 Không xuất bộ cài."; rm -f "$APK" "$IPA" "$NOTICE"; exit 1; }
git show HEAD:android/app/src/main/assets/vispell.txt > "$TMP/vispell.txt"
unzip -p "$APK" assets/vispell.txt > "$TMP/vispell-apk.txt" 2>/dev/null || no_release "APK không có assets/vispell.txt."
unzip -p "$IPA" 'Payload/*.app/vispell.txt' > "$TMP/vispell-ipa.txt" 2>/dev/null || no_release "IPA không có vispell.txt."
cmp -s "$TMP/vispell.txt" "$TMP/vispell-apk.txt" || no_release "vispell.txt trong APK khác file của commit $HEAD."
cmp -s "$TMP/vispell.txt" "$TMP/vispell-ipa.txt" || no_release "vispell.txt trong IPA khác file của commit $HEAD."
{
    echo "QUÉT TÀI LIỆU $VER — GHI CHÚ NGUỒN VÀ GIẤY PHÉP CỦA DỮ LIỆU ĐÓNG KÈM"
    echo
    echo "Bộ cài QuetTaiLieu-$VER.apk (assets/vispell.txt) và QuetTaiLieu-$VER.ipa (vispell.txt) có đóng kèm file dữ liệu"
    echo "vispell.txt của bộ sửa chính tả (tính năng Chuyển sang Word). File dữ liệu đó được phân phối theo giấy phép"
    echo "CC BY-SA 4.0; dưới đây là nguyên văn ghi chú ở đầu file. Phân phối lại bộ cài thì gửi kèm file này."
    echo
    # các dòng "# ..." ngay sau dòng phiên bản, tới dòng dữ liệu đầu tiên
    awk 'NR == 1 { next } /^#/ { sub(/^# ?/, ""); print; next } { exit }' "$TMP/vispell.txt"
} > "$NOTICE"
for need in "$LIC_URL" "CC BY-SA 4.0" "wordfreq" "Robyn Speer"; do
    grep -qF -- "$need" "$NOTICE" || no_release "Ghi chú giấy phép ở đầu vispell.txt thiếu \"$need\" (xem NOTICE trong tests/tools/gen_viet_spell.py)."
done

echo "$badging"
ls -la "$APK" "$IPA" "$NOTICE"
sha256sum "$APK" "$IPA" "$NOTICE"
