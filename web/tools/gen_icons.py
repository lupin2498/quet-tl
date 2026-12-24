#!/usr/bin/env python3
"""Sinh biểu tượng của bản web từ các vector drawable của bản Android (một nguồn hình duy nhất).

  python3 web/tools/gen_icons.py          # ghi web/app/js/icons.js + web/app/icons/icon.svg, icon-maskable.svg
  node web/tools/gen_icon_png.mjs         # dựng các file PNG từ hai file SVG trên (cần Playwright + Chromium)

icons.js: ICONS[tên] = phần ruột SVG (viewBox 0 0 24 24), màu trắng của drawable đổi thành currentColor để tô theo màu chữ.
Không sửa tay các file sinh ra.
"""
import os
import re
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "..", "android", "app", "src", "main", "res")
OUT_JS = os.path.join(HERE, "..", "app", "js", "icons.js")
OUT_ICONS = os.path.join(HERE, "..", "app", "icons")
A = "{http://schemas.android.com/apk/res/android}"
ACCENT = "#00B596"


def color(v, cur=True):
    """#AARRGGBB của Android -> (màu CSS, độ mờ)."""
    if v is None:
        return None, 1.0
    v = v.strip()
    if len(v) == 9:
        a = int(v[1:3], 16) / 255.0
        rgb = "#" + v[3:].upper()
    else:
        a = 1.0
        rgb = v.upper()
    if a == 0:
        return "none", 1.0
    if cur and rgb == "#FFFFFF":
        rgb = "currentColor"
    return rgb, a


def num(v):
    return re.sub(r"dp$", "", v)


def path_svg(p, cur=True):
    fill, fa = color(p.get(A + "fillColor"), cur)
    stroke, sa = color(p.get(A + "strokeColor"), cur)
    at = ['d="%s"' % p.get(A + "pathData")]
    at.append('fill="%s"' % (fill or "none"))
    fa *= float(p.get(A + "fillAlpha", "1"))
    if fill and fill != "none" and fa < 0.999:
        at.append('fill-opacity="%.3g"' % fa)
    if p.get(A + "fillType") == "evenOdd":
        at.append('fill-rule="evenodd"')
    if stroke and stroke != "none":
        at.append('stroke="%s"' % stroke)
        at.append('stroke-width="%s"' % p.get(A + "strokeWidth", "1"))
        sa *= float(p.get(A + "strokeAlpha", "1"))
        if sa < 0.999:
            at.append('stroke-opacity="%.3g"' % sa)
        if p.get(A + "strokeLineCap"):
            at.append('stroke-linecap="%s"' % p.get(A + "strokeLineCap"))
        if p.get(A + "strokeLineJoin"):
            at.append('stroke-linejoin="%s"' % p.get(A + "strokeLineJoin"))
    return "<path %s/>" % " ".join(at)


def body(node, cur=True):
    out = []
    for c in node:
        tag = c.tag.split("}")[-1]
        if tag == "path":
            out.append(path_svg(c, cur))
        elif tag == "group":
            tf = []
            tx, ty = c.get(A + "translateX"), c.get(A + "translateY")
            if tx or ty:
                tf.append("translate(%s %s)" % (tx or 0, ty or 0))
            rot = c.get(A + "rotation")
            if rot:
                tf.append("rotate(%s %s %s)" % (rot, c.get(A + "pivotX", "0"), c.get(A + "pivotY", "0")))
            sx, sy = c.get(A + "scaleX"), c.get(A + "scaleY")
            if sx or sy:
                tf.append("scale(%s %s)" % (sx or 1, sy or 1))
            out.append('<g transform="%s">%s</g>' % (" ".join(tf), body(c, cur)) if tf else "<g>%s</g>" % body(c, cur))
        else:
            raise SystemExit("thẻ chưa hỗ trợ: " + tag)
    return "".join(out)


def main():
    d = os.path.join(RES, "drawable")
    icons = {}
    for f in sorted(os.listdir(d)):
        if not f.startswith("ic_") or not f.endswith(".xml") or f == "ic_launcher_fg.xml":
            continue
        root = ET.parse(os.path.join(d, f)).getroot()
        if root.get(A + "viewportWidth") != "24" or root.get(A + "viewportHeight") != "24":
            raise SystemExit(f + ": viewport khác 24")
        icons[f[3:-4]] = body(root)
    lines = ["// SINH TỰ ĐỘNG bằng web/tools/gen_icons.py từ android/app/src/main/res/drawable — không sửa tay.",
             "// Phần ruột SVG (viewBox 0 0 24 24) của từng biểu tượng.", "export const ICONS = {"]
    for k in icons:
        lines.append("  %s: '%s'," % (k, icons[k].replace("'", "\\'")))
    lines.append("};")
    lines.append("")
    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    open(OUT_JS, "w", encoding="utf-8").write("\n".join(lines))
    # biểu tượng ứng dụng: nền màu nhấn + hình của ic_launcher_fg (viewport 108, vùng an toàn của adaptive icon ở giữa 66/108)
    fg = body(ET.parse(os.path.join(d, "ic_launcher_fg.xml")).getroot(), cur=False)
    os.makedirs(OUT_ICONS, exist_ok=True)
    # maskable: phủ kín ô vuông, hình nằm trong vùng an toàn (đúng tỉ lệ adaptive icon của Android)
    open(os.path.join(OUT_ICONS, "icon-maskable.svg"), "w", encoding="utf-8").write(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><rect width="108" height="108" fill="%s"/>%s</svg>\n' % (ACCENT, fg))
    # thường: ô bo góc, hình phóng lớn hơn (cắt phần viền an toàn 18/108 mỗi bên còn 12)
    open(os.path.join(OUT_ICONS, "icon.svg"), "w", encoding="utf-8").write(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="12 12 84 84"><rect x="12" y="12" width="84" height="84" rx="18" fill="%s"/>%s</svg>\n'
        % (ACCENT, fg))
    print("đã ghi %d biểu tượng vào %s; icon.svg + icon-maskable.svg vào %s" % (len(icons), os.path.relpath(OUT_JS), os.path.relpath(OUT_ICONS)))


if __name__ == "__main__":
    main()
