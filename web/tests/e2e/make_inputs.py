#!/usr/bin/env python3
"""Sinh các file thử bổ sung cho kiểm thử giao diện bản web (ngoài các ảnh tổng hợp có sẵn ở tests/images):

    python3 web/tests/e2e/make_inputs.py <thư-mục-ra>

  exif6.jpg / exif3.jpg / exif8.jpg  ảnh trang lưu xoay ngang / lộn ngược kèm thẻ EXIF Orientation (máy ảnh điện thoại)
  page.png, page.webp, page.bmp, page.gif  cùng một trang ở các định dạng khác
  alpha.png                          trang nền TRONG SUỐT (ảnh chụp màn hình / xuất từ phần mềm): nền phải thành trắng
  gray.jpg, cmyk.jpg                 JPEG một kênh xám / bốn kênh CMYK
  big12mp.jpg                        ảnh chụp 3000 x 4000 (12 MP) của một trang
  big24mp.jpg                        ảnh 4000 x 6000 (24 MP): ảnh gốc phải được thu về cỡ tối đa của ứng dụng
  hires_page.jpg + hires_tokens.json trang A4 300 dpi chữ 9,5 pt chụp 3000 x 4000 và các từ có dấu của nó (đáp án) — dùng
                                     chung bộ sinh với kiểm thử Android (tests/android/run_tests.py)
  tilted.jpg                         trang chụp lệch 11 độ, không có mép giấy để cắt (chuyển sang Word phải nắn thẳng trước)
  tiny.png                           ảnh 24 x 30 điểm ảnh
  corrupt.jpg, text.jpg, empty.jpg   không phải ảnh (byte ngẫu nhiên / văn bản / rỗng) mang đuôi .jpg
  truncated.jpg                      ảnh JPEG bị cắt cụt còn 35%
  note.txt, clip.pdf                 file không phải ảnh (kéo thả / chia sẻ nhầm)
Mọi ảnh đều là ảnh TỔNG HỢP. Kết quả không phụ thuộc thời điểm chạy.
"""
import importlib.util
import json
import os
import random
import sys
import tempfile

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
IMAGES = os.path.join(REPO, 'tests', 'images')


def exif_orientation(value):
    ex = Image.Exif()
    ex[0x0112] = value
    return ex.tobytes()


def android_tests():
    """Nạp tests/android/run_tests.py như một thư viện (nó tạo thư mục kết quả theo sys.argv khi nạp: trỏ vào thư mục tạm)."""
    tmp = tempfile.mkdtemp(prefix='qtl-rt-')
    old = sys.argv
    sys.argv = ['run_tests.py', 'none.apk', tmp]
    try:
        spec = importlib.util.spec_from_file_location('qtl_android_tests', os.path.join(REPO, 'tests', 'android', 'run_tests.py'))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod
    finally:
        sys.argv = old


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    p = lambda n: os.path.join(out, n)

    wood = Image.open(os.path.join(IMAGES, 'doc_1_wood.jpg')).convert('RGB')
    beige = Image.open(os.path.join(IMAGES, 'doc_4_beige.jpg')).convert('RGB')
    flat = Image.open(os.path.join(IMAGES, 'page_flat.jpg')).convert('RGB')

    # thẻ Orientation: 6 = phải xoay 90 độ theo chiều kim đồng hồ mới đúng chiều, 3 = 180 độ, 8 = 270 độ
    wood.transpose(Image.ROTATE_90).save(p('exif6.jpg'), quality=90, exif=exif_orientation(6))
    wood.transpose(Image.ROTATE_180).save(p('exif3.jpg'), quality=90, exif=exif_orientation(3))
    wood.transpose(Image.ROTATE_270).save(p('exif8.jpg'), quality=90, exif=exif_orientation(8))

    beige.save(p('page.png'), optimize=False, compress_level=6)
    beige.save(p('page.webp'), quality=88, method=4)
    beige.save(p('page.bmp'))
    beige.convert('P', palette=Image.ADAPTIVE, colors=128).save(p('page.gif'))
    wood.convert('L').save(p('gray.jpg'), quality=90)
    wood.convert('CMYK').save(p('cmyk.jpg'), quality=90)

    # trang nền trong suốt: chữ đen trên nền alpha = 0 (ứng dụng phải đặt lên nền trắng, không phải nền đen)
    g = flat.convert('L')
    alpha = g.point(lambda v: 255 if v < 150 else 0)
    rgba = Image.new('RGBA', flat.size, (0, 0, 0, 0))
    rgba.paste(Image.new('RGBA', flat.size, (20, 20, 24, 255)), (0, 0), alpha)
    rgba.save(p('alpha.png'))

    # trang lệch 11 độ theo chiều kim đồng hồ trên nền trắng
    flat.rotate(-11, resample=Image.BICUBIC, fillcolor=(255, 255, 255)).save(p('tilted.jpg'), quality=90)

    wood.resize((3000, 4000), Image.BICUBIC).save(p('big12mp.jpg'), quality=88)
    wood.resize((4000, 6000), Image.BICUBIC).crop((0, 0, 4000, 6000)).save(p('big24mp.jpg'), quality=80)
    wood.resize((24, 30), Image.BICUBIC).save(p('tiny.png'))

    rnd = random.Random(20261224)
    with open(p('corrupt.jpg'), 'wb') as f:
        f.write(bytes(rnd.getrandbits(8) for _ in range(40000)))
    with open(p('text.jpg'), 'w', encoding='utf-8') as f:
        f.write('Đây không phải là ảnh.\n' * 200)
    open(p('empty.jpg'), 'wb').close()
    data = open(os.path.join(IMAGES, 'doc_5_blue.jpg'), 'rb').read()
    with open(p('truncated.jpg'), 'wb') as f:
        f.write(data[:int(len(data) * 0.35)])
    with open(p('note.txt'), 'w', encoding='utf-8') as f:
        f.write('ghi chú\n')
    with open(p('clip.pdf'), 'wb') as f:
        f.write(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')

    rt = android_tests()
    if not rt.make_hires_photo(p('hires_page.jpg')):
        print('LỖI: không sinh được hires_page.jpg (thiếu phông Liberation Serif / DejaVu Serif)', file=sys.stderr)
        sys.exit(1)
    with open(p('hires_tokens.json'), 'w', encoding='utf-8') as f:
        json.dump(rt.hires_tokens(), f, ensure_ascii=False)
    print('Đã sinh %d file thử vào %s' % (len(os.listdir(out)), out))


if __name__ == '__main__':
    main()
