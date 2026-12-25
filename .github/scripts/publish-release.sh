#!/usr/bin/env bash
# Đưa bộ cài lên mục Releases thay cho mục Artifacts (Releases không tính vào hạn mức lưu trữ Actions).
# Mỗi nhánh có một bản phát hành thử nghiệm riêng tên build-<nhánh>; file trùng tên được thay bằng bản mới nhất.
# Cách dùng: bash .github/scripts/publish-release.sh [--zip-dirs] <file|thư mục>...
#   file      : đưa lên nguyên file
#   thư mục   : đưa lên các file cài đặt bên trong (apk, aab, ipa, exe, msi, dmg, .app.zip)
#   --zip-dirs: nén cả thư mục thành một file zip rồi mới đưa lên
set -euo pipefail

ZIP_DIRS=0
if [ "${1:-}" = "--zip-dirs" ]; then ZIP_DIRS=1; shift; fi

BRANCH="${GITHUB_REF_NAME:-local}"
TAG="build-${BRANCH//\//-}"
REPO="${GITHUB_REPOSITORY:?}"

FILES=()
for p in "$@"; do
  if [ -f "$p" ]; then
    FILES+=("$p")
  elif [ -d "$p" ]; then
    if [ "$ZIP_DIRS" = 1 ]; then
      name="$(basename "$p").zip"
      out="$PWD/$name"
      rm -f "$out"
      if command -v 7z >/dev/null 2>&1; then
        (cd "$(dirname "$p")" && 7z a -tzip "$out" "$(basename "$p")" >/dev/null)
      else
        (cd "$(dirname "$p")" && zip -qr "$out" "$(basename "$p")")
      fi
      FILES+=("$out")
    else
      while IFS= read -r f; do FILES+=("$f"); done < <(find "$p" -maxdepth 2 -type f \( -name '*.apk' -o -name '*.aab' -o -name '*.ipa' -o -name '*.exe' -o -name '*.msi' -o -name '*.dmg' -o -name '*.app.zip' \))
    fi
  fi
done

if [ ${#FILES[@]} -eq 0 ]; then
  echo "Không có bộ cài nào để đưa lên Releases."
  exit 0
fi

if ! gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  # Hai bước chạy song song có thể cùng tạo; bước tạo sau lỗi thì chỉ cần bản phát hành đã có.
  gh release create "$TAG" -R "$REPO" --prerelease --target "$GITHUB_SHA" \
    --title "Bản build nhánh $BRANCH" \
    --notes "Bản build tự động từ GitHub Actions. File trùng tên được thay bằng bản mới nhất." \
    || gh release view "$TAG" -R "$REPO" >/dev/null
fi

gh release upload "$TAG" -R "$REPO" "${FILES[@]}" --clobber
echo "Đã đưa ${#FILES[@]} file lên Releases ($TAG):"
printf ' - %s\n' "${FILES[@]}"
