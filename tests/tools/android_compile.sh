#!/bin/bash
# Kiểm biên dịch mã ứng dụng Android (src/main, không có src/mlkit) với android-23.jar — không Gradle, không sinh khoá
# (máy không có Gradle / kho Maven của Google; cần aapt2 + /usr/lib/android-sdk/platforms/android-23/android.jar:
# apt-get install -y aapt android-sdk-platform-23). In số lớp biên dịch được và số lambda / method reference (phải là 0).
# Cách dùng: tests/tools/android_compile.sh <repo> <thư-mục-tạm>
set -euo pipefail
REPO=$(realpath "$1"); OUT=$(realpath -m "$2")
AJ=/usr/lib/android-sdk/platforms/android-23/android.jar
rm -rf "$OUT"; mkdir -p "$OUT/flat" "$OUT/gen" "$OUT/classes"
cd "$REPO/android"
sed -e 's#<manifest xmlns:android="http://schemas.android.com/apk/res/android"#& package="vn.quettailieu.scanner"#' \
    -e '/tools:node="remove"/d' app/src/main/AndroidManifest.xml > "$OUT/AndroidManifest.xml"
aapt2 compile --dir app/src/main/res -o "$OUT/flat/res.zip"
ASSETS=(); if [ -d app/src/main/assets ]; then ASSETS=(-A app/src/main/assets); fi
aapt2 link -I "$AJ" --manifest "$OUT/AndroidManifest.xml" --min-sdk-version 24 --target-sdk-version 34 \
    --version-code 1 --version-name x ${ASSETS[@]+"${ASSETS[@]}"} --java "$OUT/gen" -o "$OUT/base.apk" "$OUT/flat/res.zip"
find app/src/main/java "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
javac -nowarn -Xlint:-options -encoding UTF-8 -source 8 -target 8 -bootclasspath "$AJ" -classpath "$AJ" -d "$OUT/classes" @"$OUT/sources.txt" 2>&1 | grep -v "^Picked up" || true
n=$(find "$OUT/classes" -name '*.class' | wc -l)
echo "biên dịch: $n lớp; lambda/method ref: $(grep -rnE --include='*.java' -- '->|::' app/src/main/java app/src/mlkit/java | grep -vE '^\S+:\s*[0-9]+:\s*(//|\*|/\*)' | grep -vE '//.*(->|::)|"[^"]*(->|::)[^"]*"' | wc -l)"
unzip -l "$OUT/base.apk" | grep -i "assets/" || true
