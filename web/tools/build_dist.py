#!/usr/bin/env python3
"""Gom bản web thành thư mục phát hành (dist/) và file bộ cài PWA (.zip).

    python3 web/tools/build_dist.py [--out <thư-mục>] [--zip <file.zip> | --no-zip]

Cần có sẵn: web/build/core/js/core.js (lõi Java biên dịch bằng TeaVM: `gradle generateJavaScript`) và web/node_modules
(`npm ci`: bộ nhận dạng chữ Tesseract.js đã ghim phiên bản). web/build.sh chạy cả ba bước.

Thư mục phát hành là một trang tĩnh tự chứa đủ mọi thứ (không nạp gì từ máy chủ khác):
  - web/app/**                  giao diện (HTML / CSS / mô-đun JavaScript, không qua bộ đóng gói)
  - core.js                     lõi thuật toán
  - vispell.txt                 dữ liệu sửa chính tả (bản sao y hệt của bản Android / iOS)
  - vendor/tesseract/*          Tesseract.js + lõi WebAssembly (có SIMD / không SIMD) + mô hình tiếng Việt
  - licenses.txt                giấy phép của các thành phần bên thứ ba
  - js/version.js               ghi mã bản dựng (băm nội dung)
  - sw.js                       ghi danh sách file kèm mã băm để lưu sẵn dùng ngoại tuyến
Kết quả không phụ thuộc thời điểm dựng: cùng mã nguồn -> cùng thư mục, cùng file zip (từng byte).
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile

WEB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(WEB)

TESS = [
    # (file nguồn trong node_modules, tên trong vendor/tesseract, nhóm lưu sẵn)
    ('tesseract.js/dist/tesseract.esm.min.js', 'tesseract.esm.min.js', 'common'),
    ('tesseract.js/dist/worker.min.js', 'worker.min.js', 'common'),
    ('@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz', 'vie.traineddata.gz', 'common'),
    ('tesseract.js-core/tesseract-core-simd-lstm.js', 'tesseract-core-simd-lstm.js', 'simd'),
    ('tesseract.js-core/tesseract-core-simd-lstm.wasm', 'tesseract-core-simd-lstm.wasm', 'simd'),
    ('tesseract.js-core/tesseract-core-lstm.js', 'tesseract-core-lstm.js', 'plain'),
    ('tesseract.js-core/tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm', 'plain'),
]
# file do bước dựng tự đặt vào bản phát hành: nếu ai đó chép / liên kết chúng vào app/ để chạy thử thẳng từ mã nguồn thì
# bản trong app/ bị bỏ qua
GENERATED = {'core.js', 'vispell.txt', 'licenses.txt'}


def die(msg):
    print('LỖI: ' + msg, file=sys.stderr)
    sys.exit(1)


def read(path):
    with open(path, 'rb') as f:
        return f.read()


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def version():
    m = re.search(r"VERSION = '([^']+)'", read(os.path.join(WEB, 'app/js/version.js')).decode('utf-8'))
    if not m:
        die('không đọc được VERSION trong app/js/version.js')
    return m.group(1)


def pinned(name):
    """Phiên bản gói npm đang cài (để ghi vào file giấy phép)."""
    return json.loads(read(os.path.join(WEB, 'node_modules', name, 'package.json')))['version']


def licenses():
    """licenses.txt: ghi chú các thành phần + nguyên văn giấy phép (web/licenses/*.txt) + ghi chú nguồn của vispell.txt."""
    parts = []
    head = read(os.path.join(WEB, 'licenses/00-GHI-CHU.txt')).decode('utf-8')
    head = head.replace('@TESSERACT_JS@', pinned('tesseract.js')).replace('@TESSERACT_CORE@', pinned('tesseract.js-core'))
    head = head.replace('@TESSDATA@', pinned('@tesseract.js-data/vie'))
    teavm = re.search(r"id 'org\.teavm' version '([0-9.]+)'", read(os.path.join(WEB, 'build.gradle')).decode('utf-8'))
    if not teavm:
        die('không đọc được phiên bản TeaVM trong build.gradle')
    head = head.replace('@TEAVM@', teavm.group(1))
    if re.search(r'@[A-Z_]+@', head):
        die('licenses/00-GHI-CHU.txt còn chỗ chưa điền (@...@)')
    parts.append(head.rstrip('\n') + '\n')
    # ghi chú nguồn + giấy phép của dữ liệu sửa chính tả: các dòng "#" ở đầu chính file dữ liệu
    notice = []
    for line in read(os.path.join(REPO, 'android/app/src/main/assets/vispell.txt')).decode('utf-8').split('\n'):
        if not line.startswith('#'):
            # dòng đầu là dấu nhận dạng định dạng ("VISPELL 1"); ghi chú là khối dòng "#" ngay sau đó
            if notice:
                break
            continue
        notice.append(line[1:].strip() if line[1:2] != ' ' else line[2:].rstrip())
        if len(notice) > 400:
            break
    if not any('creativecommons.org/licenses/by-sa/4.0' in x for x in notice):
        die('ghi chú đầu vispell.txt thiếu đường dẫn giấy phép CC BY-SA 4.0')
    parts.append(bar('Dữ liệu sửa chính tả vispell.txt — ghi chú nguồn (nguyên văn đầu file dữ liệu)') + '\n'.join(notice).rstrip('\n') + '\n')
    for name in sorted(os.listdir(os.path.join(WEB, 'licenses'))):
        if name == '00-GHI-CHU.txt' or not name.endswith('.txt'):
            continue
        text = read(os.path.join(WEB, 'licenses', name)).decode('utf-8')
        title, _, body = text.partition('\n')
        parts.append(bar(title.strip()) + body.strip('\n') + '\n')
    out = '\n'.join(parts)
    check_licenses(out)
    return out.encode('utf-8')


# File giấy phép của các gói npm đi vào bộ cài (đường dẫn trong node_modules). Nâng phiên bản mà chữ giấy phép đổi thì bản
# dựng dừng ở đây: xem lại rồi cập nhật web/licenses/.
NPM_LICENSES = [
    'tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE', 'bmp-js/LICENSE', 'idb-keyval/LICENCE', 'is-url/LICENSE-MIT',
    'regenerator-runtime/LICENSE', 'zlibjs/LICENSE',
]
# Các gói được gói trong file dựng sẵn của Tesseract.js (theo "sources" của file .map đi kèm) — mỗi gói phải có mục riêng.
BUNDLED = {
    'worker.min.js': ['base64-js', 'bmp-js', 'buffer', 'idb-keyval', 'ieee754', 'is-url', 'regenerator-runtime', 'wasm-feature-detect', 'zlibjs'],
    'tesseract.esm.min.js': ['regenerator-runtime'],
}


def check_licenses(text):
    """File giấy phép phải chứa nguyên văn giấy phép của các gói npm đang cài và đủ mục cho mọi gói được gói kèm."""
    def norm(s):
        return re.sub(r'\s+', ' ', s).strip()
    whole = norm(text)
    for rel in NPM_LICENSES:
        if norm(read(os.path.join(WEB, 'node_modules', rel)).decode('utf-8')) not in whole:
            die('licenses.txt không chứa nguyên văn node_modules/%s — cập nhật web/licenses/' % rel)
    for name, want in BUNDLED.items():
        srcs = json.loads(read(os.path.join(WEB, 'node_modules/tesseract.js/dist', name + '.map')))['sources']
        got = sorted({m.group(1) for m in (re.search(r'node_modules/((?:@[^/]+/)?[^/]+)', x) for x in srcs) if m})
        if got != sorted(want):
            die('%s gói kèm %s, khác danh sách đã ghi giấy phép %s — cập nhật web/licenses/ và BUNDLED' % (name, got, sorted(want)))
        for pkg in want:
            if not re.search(r'^%s( \(.*\))?\n-+$' % re.escape(pkg), text, re.M):
                die('licenses.txt thiếu mục cho gói %s (gói trong %s)' % (pkg, name))


def bar(title):
    return '=' * 100 + '\n' + title + '\n' + '=' * 100 + '\n\n'


def collect(out):
    """Chép mọi thứ vào out; trả về {đường-dẫn-tương-đối: nội dung} (chưa có version.js đã ghi / sw.js)."""
    files = {}
    app = os.path.join(WEB, 'app')
    for root, dirs, names in os.walk(app):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and not (root == app and d == 'vendor'))
        for n in sorted(names):
            if n.startswith('.'):
                continue
            rel = os.path.relpath(os.path.join(root, n), app).replace(os.sep, '/')
            if rel in GENERATED:
                continue
            files[rel] = read(os.path.join(root, n))
    core = os.path.join(WEB, 'build/core/js/core.js')
    if not os.path.isfile(core):
        die('chưa có ' + core + ' — chạy `gradle generateJavaScript` trong web/ (hoặc web/build.sh)')
    files['core.js'] = read(core)
    files['vispell.txt'] = read(os.path.join(REPO, 'android/app/src/main/assets/vispell.txt'))
    for src, name, _ in TESS:
        p = os.path.join(WEB, 'node_modules', src)
        if not os.path.isfile(p):
            die('thiếu ' + p + ' — chạy `npm ci` trong web/')
        data = read(p)
        if name.endswith('.min.js'):
            # bản phát hành không kèm file .map: bỏ dòng trỏ tới nó (trình duyệt khỏi hỏi một file không có)
            data = re.sub(rb'\n//# sourceMappingURL=[^\n]*\n?$', b'\n', data)
        files['vendor/tesseract/' + name] = data
    files['licenses.txt'] = licenses()
    return files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(WEB, 'dist'))
    ap.add_argument('--zip', default=None)
    ap.add_argument('--no-zip', action='store_true')
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    if os.path.exists(os.path.join(out, 'index.html')) or not os.path.exists(out) or not os.listdir(out):
        shutil.rmtree(out, ignore_errors=True)
    else:
        die(out + ' có sẵn nội dung không phải bản dựng trước — chọn thư mục khác')
    files = collect(out)
    ver = version()
    # mã bản dựng: băm của toàn bộ nội dung (trước khi ghi chính nó vào version.js / sw.js)
    h = hashlib.sha256()
    for rel in sorted(files):
        h.update(rel.encode('utf-8') + b'\0' + sha(files[rel]).encode('ascii') + b'\n')
    build = h.hexdigest()[:10]
    vjs = files['js/version.js'].decode('utf-8')
    if "BUILD = ''" not in vjs:
        die("app/js/version.js phải có dòng BUILD = ''")
    files['js/version.js'] = vjs.replace("BUILD = ''", "BUILD = '" + build + "'").encode('utf-8')
    swjs = files.pop('sw.js').decode('utf-8')
    marker = 'const MANIFEST = null; // @@MANIFEST@@'
    if marker not in swjs:
        die('app/sw.js thiếu dòng đánh dấu MANIFEST')
    ocr = {'common': [], 'simd': [], 'plain': []}
    group = {'vendor/tesseract/' + name: g for _, name, g in TESS}
    shell = []
    for rel in sorted(files):
        entry = [rel, sha(files[rel])[:16]]
        if rel in group:
            ocr[group[rel]].append(entry)
        else:
            shell.append(entry)
    manifest = {'build': build, 'version': ver, 'files': shell, 'ocr': ocr}
    files['sw.js'] = swjs.replace(marker, 'const MANIFEST = ' + json.dumps(manifest, ensure_ascii=False, separators=(',', ':')) + ';').encode('utf-8')
    for rel, data in files.items():
        write(os.path.join(out, rel), data)
    total = sum(len(d) for d in files.values())
    pre = sum(len(files[e[0]]) for e in shell + ocr['common'] + ocr['simd'])
    print('dist: %s — %d file, %.2f MB (lưu sẵn trên máy có SIMD: %.2f MB), phiên bản %s, bản dựng %s'
          % (out, len(files), total / 1048576, pre / 1048576, ver, build))
    if a.no_zip:
        return
    zpath = os.path.abspath(a.zip or os.path.join(WEB, 'build', 'QuetTaiLieu-%s-pwa.zip' % ver))
    top = 'QuetTaiLieu-%s-pwa/' % ver
    guide = read(os.path.join(WEB, 'tools/HUONG-DAN.txt')).decode('utf-8').replace('@VERSION@', ver).replace('@BUILD@', build)
    extra = {'HUONG-DAN.txt': guide.encode('utf-8'), 'GIAY-PHEP.txt': files['licenses.txt']}
    os.makedirs(os.path.dirname(zpath), exist_ok=True)
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        def add(name, data):
            zi = zipfile.ZipInfo(top + name, date_time=(2026, 1, 1, 0, 0, 0))
            zi.external_attr = 0o644 << 16
            # file đã nén sẵn (mô hình .gz, ảnh .png) để nguyên
            zi.compress_type = zipfile.ZIP_STORED if name.endswith(('.gz', '.png')) else zipfile.ZIP_DEFLATED
            z.writestr(zi, data)
        for name in sorted(extra):
            add(name, extra[name])
        for rel in sorted(files):
            add('app/' + rel, files[rel])
    print('zip:  %s — %.2f MB, sha256 %s' % (zpath, os.path.getsize(zpath) / 1048576, sha(read(zpath))))


if __name__ == '__main__':
    main()
