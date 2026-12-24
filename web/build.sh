#!/usr/bin/env bash
# Dựng bản web (PWA): lõi Java -> JavaScript (TeaVM), lấy bộ nhận dạng chữ đã ghim phiên bản (npm ci), gom thành
# web/dist/ và file bộ cài web/build/QuetTaiLieu-<phiên-bản>-pwa.zip.
#
#   web/build.sh [--out <thư-mục>] [--zip <file.zip> | --no-zip]
#
# Cần: JDK 17+, Gradle (hoặc dùng ../android/gradlew), Node 18+ (npm), Python 3. Biến môi trường:
#   SKIP_CORE=1   không biên dịch lại lõi (đã có web/build/core/js/core.js)
#   GRADLE=<lệnh> lệnh Gradle (mặc định: `gradle` nếu có, không thì ../android/gradlew)
set -euo pipefail
cd "$(dirname "$0")"

if [ "${SKIP_CORE:-0}" != 1 ] || [ ! -f build/core/js/core.js ]; then
  G="${GRADLE:-}"
  if [ -z "$G" ]; then
    if command -v gradle >/dev/null 2>&1; then G=gradle; else G=../android/gradlew; fi
  fi
  echo "== biên dịch lõi sang JavaScript ($G)"
  "$G" --no-daemon -q -p . generateJavaScript
fi

if [ ! -f node_modules/tesseract.js/package.json ] || [ ! -f node_modules/tesseract.js-core/package.json ] \
   || [ ! -f node_modules/@tesseract.js-data/vie/package.json ]; then
  echo "== lấy bộ nhận dạng chữ (npm ci)"
  npm ci --no-audit --no-fund --ignore-scripts
fi

python3 tools/build_dist.py "$@"
