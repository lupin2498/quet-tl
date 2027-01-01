#!/bin/bash
# Chạy bộ thử đơn vị của ứng dụng Android (android/app/src/test, JUnit + Robolectric) KHÔNG cần plugin Gradle của Android —
# cho máy không vào được kho Maven của Google (CI chạy cùng bộ thử bằng ./gradlew testDebugUnitTest).
# Cần: JDK 17+, gradle (hoặc android/gradlew), aapt2 + android.jar API 23 (apt-get install -y aapt android-sdk-platform-23).
# Cách dùng: tests/tools/android_unit.sh <repo> <thư-mục-tạm-ngoài-repo> [TênLớpThử...]
#   Lần đầu tải ~300 MB thư viện từ Maven Central vào <thư-mục-tạm>/deps (đặt UNIT_DEPS để dùng chung thư mục đã tải).
#   Các lớp thử chia cho UNIT_JOBS tiến trình chạy song song (mặc định 3). UNIT_LOG=true: in log của Robolectric.
set -euo pipefail
unset JAVA_TOOL_OPTIONS _JAVA_OPTIONS
REPO=$(realpath "$1"); OUT=$(realpath -m "$2"); shift 2
DEPS=$(realpath -m "${UNIT_DEPS:-$OUT/deps}")
TOOLS=$REPO/tests/tools
AJ=/usr/lib/android-sdk/platforms/android-23/android.jar
SDK=14-robolectric-10818077   # API 34
M=$REPO/android/app/src/main
TS=$REPO/android/app/src/test/java

if [ ! -f "$DEPS/.ok" ]; then
  mkdir -p "$DEPS/g" "$DEPS/stubs" "$DEPS/stubs-out"
  cat > "$DEPS/g/settings.gradle" <<'X'
rootProject.name = 'deps'
X
  cat > "$DEPS/g/build.gradle" <<X
plugins { id 'java' }
repositories { maven { url '${MAVEN_CENTRAL:-https://maven-central.storage.googleapis.com/maven2}' } }
configurations { sdk { transitive = false } }
dependencies {
  implementation('org.robolectric:robolectric:4.14.1') { exclude group: 'androidx.test'; exclude group: 'androidx.test.espresso' }
  implementation 'junit:junit:4.13.2'
  sdk 'org.robolectric:android-all-instrumented:$SDK-i7'
}
task fetch(type: Copy) { from configurations.runtimeClasspath; into '../lib' }
task fetchSdk(type: Copy) { from configurations.sdk; into '../sdk' }
X
  G=$(command -v gradle || ls /opt/gradle/bin/gradle 2>/dev/null || echo "$REPO/android/gradlew")
  (cd "$DEPS/g" && "$G" -q --no-daemon fetch fetchSdk)
  # lớp giả của androidx.test
  awk -v d="$DEPS/stubs/" '/^\/\/\/\/ /{f=d $2; n=f; sub(/\/[^\/]*$/,"",n); system("mkdir -p \"" n "\""); next} f{print > f}' "$TOOLS/androidx_test_stubs.txt"
  javac -nowarn -Xlint:-options -encoding UTF-8 -source 8 -target 8 -classpath "$AJ" -d "$DEPS/stubs-out" $(find "$DEPS/stubs" -name '*.java') 2>&1 | grep -v "^Note\|^warning" || true
  (cd "$DEPS/stubs-out" && jar cf "$DEPS/lib/androidx-test-stubs.jar" .)
  # Robolectric hỏi cả bản Android mới nhất nó biết (API 35) chỉ để đọc tài nguyên hệ thống: dùng luôn bản API 34
  ln -sf "android-all-instrumented-$SDK-i7.jar" "$DEPS/sdk/android-all-instrumented-15-robolectric-12650502-i7.jar"
  touch "$DEPS/.ok"
fi
A34=$DEPS/sdk/android-all-instrumented-$SDK-i7.jar

rm -rf "$OUT/app" "$OUT/test" "$OUT/gen" "$OUT/flat"; mkdir -p "$OUT/app" "$OUT/gen" "$OUT/flat" "$OUT/test/com/android/tools"
sed -e 's#<manifest xmlns:android="http://schemas.android.com/apk/res/android"#& package="vn.quettailieu.scanner"#' \
    -e '/tools:node="remove"/d' "$M/AndroidManifest.xml" > "$OUT/AndroidManifest.xml"
aapt2 compile --dir "$M/res" -o "$OUT/flat/res.zip"
aapt2 link -I "$AJ" --manifest "$OUT/AndroidManifest.xml" --min-sdk-version 24 --target-sdk-version 34 \
    --version-code 1 --version-name x -A "$M/assets" --java "$OUT/gen" -o "$OUT/res.apk" "$OUT/flat/res.zip"
quiet() { grep -v "^Note\|^warning" || true; }
javac -nowarn -Xlint:-options -encoding UTF-8 -source 8 -target 8 -bootclasspath "$AJ" -classpath "$AJ" -d "$OUT/app" $(find "$M/java" "$OUT/gen" -name '*.java') 2>&1 | quiet
cat > "$OUT/test/com/android/tools/test_config.properties" <<X
android_merged_manifest=$OUT/AndroidManifest.xml
android_merged_assets=$M/assets
android_resource_apk=$OUT/res.apk
android_custom_package=vn.quettailieu.scanner
X
CP="$OUT/test:$OUT/app:$(ls "$DEPS"/lib/*.jar | tr '\n' ':')"
javac -nowarn -Xlint:-options -encoding UTF-8 -source 8 -target 8 -classpath "$AJ:$CP:$A34" -d "$OUT/test" $(find "$TS" -name '*.java') 2>&1 | quiet

CLS=("$@"); if [ ${#CLS[@]} = 0 ]; then CLS=($(cd "$TS" && find . -name '*Test.java' | sort | sed 's#^\./##;s#/#.#g;s#\.java$##')); fi
OPENS=(); for m in java.lang java.util java.io java.net java.text java.util.concurrent java.util.concurrent.atomic java.lang.reflect java.nio jdk.internal.access; do OPENS+=("--add-opens=java.base/$m=ALL-UNNAMED"); done
run() { # <số> <lớp...>
  local k=$1; shift; mkdir -p "$OUT/tmp-$k"; cd "$OUT"
  java -Xmx2g -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Djava.io.tmpdir="$OUT/tmp-$k" \
    -Drobolectric.offline=true -Drobolectric.dependency.dir="$DEPS/sdk" -Drobolectric.logging.enabled="${UNIT_LOG:-false}" \
    "${OPENS[@]}" --add-opens=java.desktop/java.awt.font=ALL-UNNAMED -cp "$CP:$AJ" org.junit.runner.JUnitCore "$@" > "$OUT/unit-$k.log" 2>&1
}
J=${UNIT_JOBS:-3}; PIDS=(); rc=0
for ((k = 0; k < J; k++)); do
  L=(); for ((i = k; i < ${#CLS[@]}; i += J)); do c=${CLS[i]}; [[ $c == *.* ]] || c=vn.quettailieu.scanner.$c; L+=("$c"); done
  if [ ${#L[@]} -gt 0 ]; then run $k "${L[@]}" & PIDS+=($!); fi
done
for p in "${PIDS[@]}"; do wait "$p" || rc=1; done
for ((k = 0; k < ${#PIDS[@]}; k++)); do
  grep -E "^OK \(|^Tests run|^[0-9]+\) |^(java|org|junit)[A-Za-z.]*(Error|Exception|Failure)" "$OUT/unit-$k.log" | cut -c1-400 || tail -5 "$OUT/unit-$k.log"
done
exit $rc
