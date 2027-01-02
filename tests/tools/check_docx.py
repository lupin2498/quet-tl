#!/usr/bin/env python3
"""Kiểm tra file Word do lõi DocLayout + DocxWriter xuất ra từ các trang tổng hợp của make_word_pages.py.

  python3 tests/tools/check_docx.py <thư-mục-trang-vào> <thư-mục-docx> [--render] [--keep <thư-mục>] [--content-only]
                                    [--size a4|letter|fit]

Với mỗi <tên>.gt.json có <tên>.docx tương ứng:
  A. gói OOXML hợp lệ: đủ các phần, XML đúng cú pháp, phần tử con đúng thứ tự lược đồ (Word từ chối / "sửa" file sai
     thứ tự), mỗi hàng bảng phủ đúng số cột lưới, ô và hộp chữ kết thúc bằng đoạn, sau bảng có đoạn, thân kết thúc
     bằng sectPr, số đo là số nguyên, id hình không trùng, hình nhúng có đủ quan hệ;
  B. nội dung so với đáp án: bảng (số cột / hàng, ô gộp ngang / dọc, chữ trong từng ô — kể cả chữ viết tay của lượt
     nhận dạng lại), mọi dòng chữ có mặt (dòng chấm / gạch dưới "____" so không kể số dấu), kiểu chữ (đậm / nghiêng / cỡ /
     gạch chân) của từng dòng in (chữ viết tay / dòng chấm không xét kiểu), mỗi trang quét là một section cùng khổ giấy,
     hình (con dấu, chữ ký, logo) được nhúng và KHÔNG hình nào nằm trong bảng (ô bảng chỉ chứa chữ);
  C. (--render, cần LibreOffice + poppler) dựng lại file Word thành PDF: đúng một trang cho mỗi trang quét, không dòng nào
     đè lên dòng khác, vị trí từng từ so với trang gốc (lệch ngang / lệch đường chân chữ, tính bằng point).
--size: khổ giấy đã chọn khi xuất (như EvalWord; mặc định a4) — đáp án được thu phóng vừa trang, đặt giữa trước khi so; trang
quét nằm ngang thì section phải là trang ngang.
--content-only: trang độ phân giải thấp — kiểu chữ (đậm / nghiêng / cỡ) chỉ ghi lại, không tính là lỗi; nội dung, bảng,
cấu trúc vẫn kiểm đầy đủ.
Mã thoát khác 0 nếu có kiểm tra không đạt.
"""
import atexit
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
NS = {
    "w": W,
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
    "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
    "v": "urn:schemas-microsoft-com:vml",
    "w10": "urn:schemas-microsoft-com:office:word",
}
PREFIX = {v: k for k, v in NS.items()}

fails = 0
checks = 0


def check(ok, what):
    global fails, checks
    checks += 1
    if not ok:
        fails += 1
    print(("PASS " if ok else "FAIL ") + what)
    return ok


def q(tag):
    """'{ns}local' -> 'prefix:local'."""
    if tag.startswith("{"):
        ns, local = tag[1:].split("}")
        return PREFIX.get(ns, "?") + ":" + local
    return tag


def wq(local):
    return "{%s}%s" % (W, local)


# Thứ tự phần tử con theo lược đồ (tập con mà ứng dụng ghi ra); phần tử con không có trong danh sách bị báo lỗi.
ORDER = {
    "w:pPr": ["w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr", "w:widowControl", "w:numPr",
              "w:suppressLineNumbers", "w:pBdr", "w:shd", "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap",
              "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd",
              "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
              "w:textDirection", "w:textAlignment", "w:textboxTightWrap", "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr",
              "w:sectPr", "w:pPrChange"],
    "w:rPr": ["w:rStyle", "w:rFonts", "w:b", "w:bCs", "w:i", "w:iCs", "w:caps", "w:smallCaps", "w:strike", "w:dstrike",
              "w:outline", "w:shadow", "w:emboss", "w:imprint", "w:noProof", "w:snapToGrid", "w:vanish", "w:webHidden",
              "w:color", "w:spacing", "w:w", "w:kern", "w:position", "w:sz", "w:szCs", "w:highlight", "w:u", "w:effect",
              "w:bdr", "w:shd", "w:fitText", "w:vertAlign", "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout",
              "w:specVanish", "w:oMath"],
    "w:tblPr": ["w:tblStyle", "w:tblpPr", "w:tblOverlap", "w:bidiVisual", "w:tblStyleRowBandSize", "w:tblStyleColBandSize",
                "w:tblW", "w:jc", "w:tblCellSpacing", "w:tblInd", "w:tblBorders", "w:shd", "w:tblLayout", "w:tblCellMar",
                "w:tblLook", "w:tblCaption", "w:tblDescription"],
    "w:tblCellMar": ["w:top", "w:start", "w:left", "w:bottom", "w:end", "w:right"],
    "w:tcMar": ["w:top", "w:start", "w:left", "w:bottom", "w:end", "w:right"],
    "w:tcBorders": ["w:top", "w:start", "w:left", "w:bottom", "w:end", "w:right", "w:insideH", "w:insideV", "w:tl2br", "w:tr2bl"],
    "w:tcPr": ["w:cnfStyle", "w:tcW", "w:gridSpan", "w:hMerge", "w:vMerge", "w:tcBorders", "w:shd", "w:noWrap", "w:tcMar",
               "w:textDirection", "w:tcFitText", "w:vAlign", "w:hideMark"],
    "w:trPr": ["w:cnfStyle", "w:divId", "w:gridBefore", "w:gridAfter", "w:wBefore", "w:wAfter", "w:cantSplit", "w:trHeight",
               "w:tblHeader", "w:tblCellSpacing", "w:jc", "w:hidden"],
    "w:tbl": ["w:tblPr", "w:tblGrid", "w:tr"],
    "w:tr": ["w:tblPrEx", "w:trPr", "w:tc"],
    "w:tc": ["w:tcPr", "w:p", "w:tbl"],
    "w:sectPr": ["w:headerReference", "w:footerReference", "w:footnotePr", "w:endnotePr", "w:type", "w:pgSz", "w:pgMar",
                 "w:paperSrc", "w:pgBorders", "w:lnNumType", "w:pgNumType", "w:cols", "w:formProt", "w:vAlign", "w:noEndnote",
                 "w:titlePg", "w:textDirection", "w:bidi", "w:rtlGutter", "w:docGrid", "w:printerSettings"],
    "w:p": ["w:pPr", "w:r"],
    "wp:anchor": ["wp:simplePos", "wp:positionH", "wp:positionV", "wp:extent", "wp:effectExtent", "wp:wrapNone", "wp:wrapSquare",
                  "wp:wrapTight", "wp:wrapThrough", "wp:wrapTopAndBottom", "wp:docPr", "wp:cNvGraphicFramePr", "a:graphic"],
    "wps:wsp": ["wps:cNvPr", "wps:cNvSpPr", "wps:cNvCnPr", "wps:spPr", "wps:style", "wps:extLst", "wps:txbx", "wps:linkedTxbx", "wps:bodyPr"],
    "wps:spPr": ["a:xfrm", "a:custGeom", "a:prstGeom", "a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill",
                 "a:ln", "a:effectLst"],
    "pic:spPr": ["a:xfrm", "a:custGeom", "a:prstGeom", "a:noFill", "a:solidFill", "a:ln"],
    "pic:pic": ["pic:nvPicPr", "pic:blipFill", "pic:spPr"],
    "pic:blipFill": ["a:blip", "a:srcRect", "a:stretch", "a:tile"],
    "a:ln": ["a:noFill", "a:solidFill", "a:gradFill", "a:pattFill", "a:prstDash", "a:custDash", "a:round", "a:bevel", "a:miter",
             "a:headEnd", "a:tailEnd"],
    "a:xfrm": ["a:off", "a:ext"],
    "mc:AlternateContent": ["mc:Choice", "mc:Fallback"],
    "w:docDefaults": ["w:rPrDefault", "w:pPrDefault"],
}
INT_ATTRS = {
    "w:spacing": ["before", "after", "line", "val"], "w:ind": ["left", "right"], "w:sz": ["val"], "w:szCs": ["val"],
    "w:gridCol": ["w"], "w:tcW": ["w"], "w:tblW": ["w"], "w:tblInd": ["w"], "w:trHeight": ["val"], "w:gridSpan": ["val"],
    "w:tab": ["pos"], "w:pgSz": ["w", "h"], "w:pgMar": ["top", "right", "bottom", "left"],
}
PLAIN_INT = {"wp:extent": ["cx", "cy"], "a:ext": ["cx", "cy"], "a:off": ["x", "y"]}


def wattr(el, name):
    return el.get("{%s}%s" % (W, name))


def validate_part(xml_bytes, name):
    """Danh sách lỗi cấu trúc của một phần XML WordprocessingML."""
    problems = []
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as e:
        return ["%s không đúng cú pháp XML: %s" % (name, e)]
    ids = set()
    for el in root.iter():
        tag = q(el.tag)
        order = ORDER.get(tag)
        if order:
            last = -1
            for c in el:
                ct = q(c.tag)
                if ct not in order:
                    problems.append("<%s> không được phép trong <%s>" % (ct, tag))
                    continue
                k = order.index(ct)
                if k < last:
                    problems.append("<%s> sai thứ tự trong <%s>" % (ct, tag))
                else:
                    last = k
        for a in INT_ATTRS.get(tag, []):
            v = wattr(el, a)
            if v is not None and not re.match(r"^-?\d+$", v):
                problems.append("%s@w:%s=%r không phải số nguyên" % (tag, a, v))
        for a in PLAIN_INT.get(tag, []):
            v = el.get(a)
            if v is not None and not re.match(r"^-?\d+$", v):
                problems.append("%s@%s=%r không phải số nguyên" % (tag, a, v))
        if tag == "w:tbl":
            grid = el.find("w:tblGrid", NS)
            cols = len(list(grid)) if grid is not None else 0
            for tr in el.findall("w:tr", NS):
                n = 0
                for tc in tr.findall("w:tc", NS):
                    pr = tc.find("w:tcPr", NS)
                    span = pr.find("w:gridSpan", NS) if pr is not None else None
                    n += int(wattr(span, "val")) if span is not None else 1
                    kids = list(tc)
                    if not kids or q(kids[-1].tag) != "w:p":
                        problems.append("ô bảng không kết thúc bằng một đoạn")
                if n != cols:
                    problems.append("một hàng bảng phủ %d / %d cột lưới" % (n, cols))
        if tag == "w:trHeight" and not int(wattr(el, "val") or "0") > 0:
            problems.append("chiều cao hàng không dương")
        if tag == "w:spacing" and wattr(el, "line") is not None and not int(wattr(el, "line")) > 0:
            problems.append("chiều cao dòng không dương")
        if tag == "wp:docPr":
            if el.get("id") in ids:
                problems.append("id hình trùng nhau: %s" % el.get("id"))
            ids.add(el.get("id"))
        if tag == "wp:extent" and (int(el.get("cx")) < 0 or int(el.get("cy")) < 0):
            problems.append("kích thước hình âm")
        if tag == "w:t" and el.text and re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", el.text):
            problems.append("ký tự điều khiển trong chữ")
    body = root.find("w:body", NS)
    if body is not None:
        kids = list(body)
        if not kids or q(kids[-1].tag) != "w:sectPr":
            problems.append("thân tài liệu không kết thúc bằng sectPr")
        for i in range(len(kids) - 1):
            if q(kids[i].tag) == "w:tbl" and q(kids[i + 1].tag) != "w:p":
                problems.append("sau bảng không có đoạn")
    for box in root.iter("{%s}txbxContent" % W):
        kids = list(box)
        if not kids or q(kids[-1].tag) != "w:p":
            problems.append("hộp chữ không kết thúc bằng một đoạn")
    return sorted(set(problems))


def validate_package(z):
    problems = []
    names = set(z.namelist())
    for need in ("[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/settings.xml",
                 "word/_rels/document.xml.rels", "docProps/core.xml", "docProps/app.xml"):
        if need not in names:
            problems.append("thiếu phần %s" % need)
    for n in names:
        if n.endswith(".xml") or n.endswith(".rels"):
            try:
                ET.fromstring(z.read(n))
            except ET.ParseError as e:
                problems.append("%s không đúng cú pháp XML: %s" % (n, e))
    if "word/document.xml" in names:
        problems += validate_part(z.read("word/document.xml"), "word/document.xml")
        doc = z.read("word/document.xml").decode("utf-8")
        rels = z.read("word/_rels/document.xml.rels").decode("utf-8") if "word/_rels/document.xml.rels" in names else ""
        targets = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))
        used = set(re.findall(r'r:embed="([^"]+)"', doc))
        for rid in used:
            if rid not in targets:
                problems.append("hình %s không có quan hệ" % rid)
            elif "word/" + targets[rid] not in names:
                problems.append("thiếu file hình %s" % targets[rid])
        for rid, t in targets.items():
            if t.startswith("media/") and rid not in used:
                problems.append("hình %s không được dùng" % t)
    return problems


# ---------------------------------------------------------------------- đọc nội dung

def norm(s):
    s = re.sub(r"\s+", " ", s.replace("\t", " ")).strip()
    # dòng chấm / gạch dưới (chỗ điền): số dấu tuỳ cỡ chữ / bề rộng, có hay không có dấu cách hai bên -> một ký hiệu
    return re.sub(r"\s*_{3,}\s*", "\u2017", re.sub(r"\s*\.{3,}\s*", "\u2026", s))


def run_props(r):
    pr = r.find("w:rPr", NS)
    d = {"b": False, "i": False, "sz": None, "u": False, "color": None}
    if pr is not None:
        d["b"] = pr.find("w:b", NS) is not None
        d["i"] = pr.find("w:i", NS) is not None
        d["u"] = pr.find("w:u", NS) is not None
        sz = pr.find("w:sz", NS)
        if sz is not None:
            d["sz"] = int(wattr(sz, "val")) / 2.0
        c = pr.find("w:color", NS)
        if c is not None:
            d["color"] = wattr(c, "val")
    return d


def para_info(p, def_sz):
    """Nội dung một đoạn: chữ (tab -> \t), các mẩu (chữ, đậm, nghiêng, cỡ)."""
    text = ""
    runs = []
    for r in p.findall("w:r", NS):
        if r.find("w:tab", NS) is not None:
            text += "\t"
            continue
        t = r.find("w:t", NS)
        if t is None:
            continue
        d = run_props(r)
        if d["sz"] is None:
            d["sz"] = def_sz
        d["text"] = t.text or ""
        text += d["text"]
        runs.append(d)
    return {"text": text, "runs": runs}


def read_doc(z):
    doc = ET.fromstring(z.read("word/document.xml"))
    styles = ET.fromstring(z.read("word/styles.xml"))
    sz = styles.find(".//w:rPrDefault/w:rPr/w:sz", NS)
    def_sz = int(wattr(sz, "val")) / 2.0 if sz is not None else 12.0
    body = doc.find("w:body", NS)
    paras, tables, sections = [], [], []
    for tbl in doc.iter(wq("tbl")):
        grid = [int(wattr(g, "w")) for g in tbl.find("w:tblGrid", NS)]
        rows = []
        for tr in tbl.findall("w:tr", NS):
            row = []
            col = 0
            for tc in tr.findall("w:tc", NS):
                pr = tc.find("w:tcPr", NS)
                span = pr.find("w:gridSpan", NS)
                vm = pr.find("w:vMerge", NS)
                n = int(wattr(span, "val")) if span is not None else 1
                borders = pr.find("w:tcBorders", NS)
                row.append({"col": col, "span": n, "vmerge": None if vm is None else (wattr(vm, "val") or "continue"),
                            "text": norm(" ".join(para_info(p, def_sz)["text"] for p in tc.findall("w:p", NS))),
                            "paras": [para_info(p, def_sz) for p in tc.findall("w:p", NS)],
                            "borders": [] if borders is None else [q(b.tag) for b in borders]})
                col += n
            rows.append(row)
        tables.append({"cols": len(grid), "rows": len(rows), "grid": grid, "cells": rows})
    in_table = set()
    for tbl in doc.iter(wq("tbl")):
        for p in tbl.iter(wq("p")):
            in_table.add(p)
    seen_fallback = set()
    for fb in doc.iter("{%s}Fallback" % NS["mc"]):
        for p in fb.iter(wq("p")):
            seen_fallback.add(p)
    for p in doc.iter(wq("p")):
        if p in in_table or p in seen_fallback:
            continue
        info = para_info(p, def_sz)
        if info["text"].strip():
            paras.append(info)
    for sp in doc.iter(wq("sectPr")):
        pg = sp.find("w:pgSz", NS)
        sections.append((int(wattr(pg, "w")), int(wattr(pg, "h")), wattr(pg, "orient") or "portrait"))
    pics = len(list(doc.iter("{%s}pic" % NS["pic"])))
    # khung các hình neo theo trang (pt): kiểm không hình nào nằm trong bảng
    boxes = []
    for an in doc.iter("{%s}anchor" % NS["wp"]):
        if not list(an.iter("{%s}pic" % NS["pic"])):
            continue
        ph, pv, ext = an.find("wp:positionH/wp:posOffset", NS), an.find("wp:positionV/wp:posOffset", NS), an.find("wp:extent", NS)
        if ph is None or pv is None or ext is None:
            continue
        boxes.append((int(ph.text) / 12700.0, int(pv.text) / 12700.0, int(ext.get("cx")) / 12700.0, int(ext.get("cy")) / 12700.0))
    return {"paras": paras, "tables": tables, "sections": sections, "pics": pics, "pic_boxes": boxes, "def_sz": def_sz}


def style_of(info, text):
    """Kiểu chữ chủ đạo (theo số ký tự) của các mẩu chứa `text` trong đoạn."""
    b = i = u = n = 0
    szs = {}
    for r in info["runs"]:
        k = len(r["text"].strip())
        if k == 0:
            continue
        n += k
        b += k if r["b"] else 0
        i += k if r["i"] else 0
        u += k if r["u"] else 0
        szs[r["sz"]] = szs.get(r["sz"], 0) + k
    if n == 0:
        return None
    return {"b": b * 2 > n, "i": i * 2 > n, "u": u > 0, "sz": max(szs.items(), key=lambda kv: kv[1])[0]}


# ---------------------------------------------------------------------- so với đáp án

def gt_cell_texts(gt, table):
    """Chữ trong từng ô của bảng đáp án: {(c0, r0): 'chữ'} theo vị trí các dòng."""
    xs, ys = table["xs"], table["ys"]
    out = {}
    for c in table["cells"]:
        x0, x1, y0, y1 = xs[c["c0"]], xs[c["c1"] + 1], ys[c["r0"]], ys[c["r1"] + 1]
        texts = [ln for ln in gt["lines"] if x0 - 1 <= ln["x"] and ln["x1"] <= x1 + 1 and y0 < ln["base"] - 2 and ln["base"] < y1 + 1]
        texts.sort(key=lambda ln: (ln["base"], ln["x"]))
        out[(c["c0"], c["r0"])] = (norm(" ".join(t["text"] for t in texts)), texts)
    return out


def style_check(enabled, ok, what):
    """Kiểm kiểu chữ; với --content-only (trang độ phân giải thấp: chữ cao ~10 điểm ảnh, đậm / nghiêng khó phân biệt) chỉ
    ghi lại để theo dõi, không tính là lỗi."""
    if enabled:
        return check(ok, what)
    print("INFO %s%s" % ("" if ok else "(lệch, không tính) ", what))
    return ok


def place(gt, size):
    """Đưa đáp án (point của trang gốc) về khổ giấy chọn khi xuất: thu phóng vừa trang, đặt giữa (như DocLayout.geometry)."""
    w, h = float(gt["w"]), float(gt["h"])
    if size == "fit":
        pw, ph = w * 842.0 / max(w, h), h * 842.0 / max(w, h)
    else:
        a, b = (612.0, 792.0) if size == "letter" else (595.276, 841.89)
        pw, ph = (b, a) if w > h else (a, b)
    s = min(pw / w, ph / h)
    ox, oy, f = (pw - w * s) / 2.0, (ph - h * s) / 2.0, gt["pt"] * s
    for ln in gt["lines"]:
        ln["x"], ln["x1"], ln["base"], ln["size"] = ox + ln["x"] * f, ox + ln["x1"] * f, oy + ln["base"] * f, ln["size"] * f
        if "max_size" in ln:
            ln["max_size"] *= f
    for t in gt["tables"]:
        t["xs"], t["ys"] = [ox + x * f for x in t["xs"]], [oy + y * f for y in t["ys"]]
    for p in gt["pictures"]:
        p["x"], p["y"], p["w"], p["h"] = ox + p["x"] * f, oy + p["y"] * f, p["w"] * f, p["h"] * f
    gt["page"] = (pw, ph)
    # lõi gom cỡ chữ về số nguyên (lệch tới 0,3 pt): đúng với trang giữ nguyên cỡ, còn trang A4 in sang Letter thì mọi cỡ
    # chữ nhân 0,94 không còn là số nguyên — nới đúng phần làm tròn đó khi so cỡ chữ
    gt["slack"] = 0.3 if abs(f - 1.0) > 0.01 else 0.0
    return gt


def size_ok(ln, sz, tol):
    """Cỡ chữ khớp đáp án. Phông máy chữ (đáp án có max_size): cỡ chữ theo bề rộng, lớn hơn cỡ gốc ở chữ thường nhưng không
    quá bước dòng (làm tròn 0,5 pt), nhỏ hơn ở chữ hoa (chữ hoa máy chữ hẹp hơn chữ hoa Times New Roman)."""
    if "max_size" in ln:
        return 0.75 * ln["size"] - tol <= sz <= ln["max_size"] + 0.26
    return abs(sz - ln["size"]) <= tol


def check_page(name, gt, doc, strict_style=True, check_style=True):
    in_tables = set()
    ok_tables = 0
    for ti, t in enumerate(gt["tables"]):
        cand = [d for d in doc["tables"] if d["cols"] == t["cols"] and d["rows"] == t["rows"]]
        if not check(len(cand) >= 1, "%s: bảng %d có %d cột x %d hàng (các bảng trong file: %s)" % (
                name, ti + 1, t["cols"], t["rows"], [(d["cols"], d["rows"]) for d in doc["tables"]])):
            continue
        # nhiều bảng cùng số hàng / số cột trên một trang: so lần lượt theo thứ tự
        nth = sum(1 for o in gt["tables"][:ti] if o["cols"] == t["cols"] and o["rows"] == t["rows"])
        d = cand[min(nth, len(cand) - 1)]
        ok_tables += 1
        texts = gt_cell_texts(gt, t)
        bad_merge, bad_text, bad_style = [], [], []
        n_cells = 0
        for c in t["cells"]:
            n_cells += 1
            key = (c["c0"], c["r0"])
            row = d["cells"][c["r0"]]
            cell = next((x for x in row if x["col"] == c["c0"]), None)
            if cell is None:
                bad_merge.append("%s: không có ô bắt đầu ở cột này" % (key,))
                continue
            if cell["span"] != c["c1"] - c["c0"] + 1:
                bad_merge.append("%s: gộp %d cột, cần %d" % (key, cell["span"], c["c1"] - c["c0"] + 1))
            if c["r1"] > c["r0"]:
                if cell["vmerge"] != "restart":
                    bad_merge.append("%s: thiếu gộp hàng" % (key,))
                for r in range(c["r0"] + 1, c["r1"] + 1):
                    cont = next((x for x in d["cells"][r] if x["col"] == c["c0"]), None)
                    if cont is None or cont["vmerge"] != "continue":
                        bad_merge.append("%s: hàng %d không nối gộp" % (key, r))
            elif cell["vmerge"] is not None:
                bad_merge.append("%s: gộp hàng thừa" % (key,))
            want, lines = texts[key]
            if cell["text"] != want:
                bad_text.append("%s: %r != %r" % (key, cell["text"], want))
            for ln in lines:
                in_tables.add(id(ln))
            # chữ viết tay (lượt nhận dạng lại): cỡ theo chữ chính của trang, không xét kiểu
            if lines and cell["paras"] and not any(ln.get("hand") or ln.get("leader") for ln in lines):
                st = style_of(cell["paras"][0], want)
                g0 = lines[0]
                # chữ nghiêng dưới 3 chữ cái / chữ số không đủ nét để nhận ra (DocLayout.styleRows): không đòi
                lean = st is not None and st["i"] != g0["italic"] and (st["i"] or sum(ch.isalnum() for ch in want) >= 3)
                if st is not None and (st["b"] != g0["bold"] or lean or st["u"] or not size_ok(g0, st["sz"], 1.01 + gt["slack"])):
                    bad_style.append("%s %r: đậm=%s nghiêng=%s cỡ=%s%s, cần đậm=%s nghiêng=%s cỡ=%.1f" % (
                        key, want, st["b"], st["i"], st["sz"], " gạch chân" if st["u"] else "", g0["bold"], g0["italic"], g0["size"]))
            # viền đủ bốn cạnh
            if set(cell["borders"]) < {"w:top", "w:left", "w:right"} and c["r1"] == c["r0"]:
                bad_merge.append("%s: thiếu viền (%s)" % (key, cell["borders"]))
        check(not bad_merge, "%s: bảng %d — ô gộp / viền đúng (%d ô)%s" % (name, ti + 1, n_cells, "" if not bad_merge else ": " + "; ".join(bad_merge[:4])))
        check(not bad_text, "%s: bảng %d — chữ trong từng ô đúng%s" % (name, ti + 1, "" if not bad_text else ": " + "; ".join(bad_text[:4])))
        style_check(check_style, len(bad_style) <= (0 if strict_style else 2), "%s: bảng %d — kiểu chữ trong ô đúng%s" % (
            name, ti + 1, "" if not bad_style else " (%d lệch): " % len(bad_style) + "; ".join(bad_style[:4])))
    # dòng chữ ngoài bảng: gộp theo số dòng của đáp án
    groups = {}
    for ln in gt["lines"]:
        if id(ln) in in_tables:
            continue
        groups.setdefault(ln["line"], []).append(ln)
    ptexts = [norm(p["text"]) for p in doc["paras"]]
    # chữ trong các bảng không thuộc đáp án (khung quanh một dòng chữ) cũng tính là có mặt
    extra = [c["text"] for t in doc["tables"] for row in t["cells"] for c in row if c["text"]]
    missing, style_bad, n_style = [], [], 0
    for no, segs in sorted(groups.items()):
        segs.sort(key=lambda ln: ln["x"])
        want = norm(" ".join(s["text"] for s in segs))
        if want in ptexts:
            p = doc["paras"][ptexts.index(want)]
        elif all(norm(s["text"]) in ptexts or norm(s["text"]) in extra for s in segs):
            p = None
        else:
            missing.append(want)
            continue
        if p is None:
            continue
        # kiểu chữ từng khúc: dò trong các mẩu của đoạn theo thứ tự
        pos = 0
        flat = []
        for r in p["runs"]:
            for ch in r["text"]:
                flat.append((ch, r))
        ftext = "".join(ch for ch, _ in flat)
        for sgm in segs:
            if sgm.get("hand") or sgm.get("leader"):
                continue
            words = sgm["text"].split(" ")
            at = ftext.find(words[0], pos)
            if at < 0:
                continue
            end = at
            b = i = u = n = 0
            szs = {}
            for wd in words:
                k = ftext.find(wd, end)
                if k < 0:
                    break
                for j in range(k, k + len(wd)):
                    r = flat[j][1]
                    n += 1
                    b += 1 if r["b"] else 0
                    i += 1 if r["i"] else 0
                    u += 1 if r["u"] else 0
                    szs[r["sz"]] = szs.get(r["sz"], 0) + 1
                end = k + len(wd)
            pos = end
            if n == 0:
                continue
            n_style += 1
            sz = max(szs.items(), key=lambda kv: kv[1])[0]
            tol = (0.51 if len(sgm["text"]) >= 12 else 1.01) + gt["slack"]
            # gạch chân: cả khúc (đáp án ghi True) hoặc không chữ nào
            under = u == n if sgm["underline"] else u > 0
            if (b * 2 > n) != sgm["bold"] or (i * 2 > n) != sgm["italic"] or under != sgm["underline"] or not size_ok(sgm, sz, tol):
                style_bad.append("%r: đậm=%s nghiêng=%s gạch chân=%s cỡ=%s, cần đậm=%s nghiêng=%s gạch chân=%s cỡ=%.1f" % (
                    sgm["text"][:30], b * 2 > n, i * 2 > n, under, sz, sgm["bold"], sgm["italic"], sgm["underline"], sgm["size"]))
    check(not missing, "%s: mọi dòng chữ ngoài bảng có mặt (%d dòng)%s" % (name, len(groups), "" if not missing else " — thiếu: " + " | ".join(missing[:3])))
    lim = 0 if strict_style else max(2, n_style // 10)
    style_check(check_style, len(style_bad) <= lim, "%s: kiểu chữ (đậm / nghiêng / cỡ) của %d khúc chữ đúng%s" % (
        name, n_style, "" if not style_bad else " — %d lệch: " % len(style_bad) + "; ".join(style_bad[:4])))
    want_pics = len(gt["pictures"])
    check(doc["pics"] >= (1 if want_pics else 0), "%s: hình (con dấu / chữ ký) được nhúng: %d (đáp án có %d)" % (name, doc["pics"], want_pics))
    inside = []
    for t in gt["tables"]:
        x0, x1, y0, y1 = t["xs"][0], t["xs"][-1], t["ys"][0], t["ys"][-1]
        for (bx, by, bw, bh) in doc["pic_boxes"]:
            cx, cy = bx + bw / 2.0, by + bh / 2.0
            if x0 < cx < x1 and y0 < cy < y1:
                inside.append("%.0fx%.0f tại (%.0f, %.0f)" % (bw, bh, bx, by))
    check(not inside, "%s: không hình nào nằm trong bảng%s" % (name, "" if not inside else " — " + "; ".join(inside[:4])))
    pw, ph = gt["page"]
    way = "landscape" if pw > ph else "portrait"
    sec = doc["sections"]
    check(len(sec) == 1 and abs(sec[0][0] - pw * 20) <= 2 and abs(sec[0][1] - ph * 20) <= 60 and sec[0][2] == way,
          "%s: một section đúng khổ %.0f x %.0f pt, %s (%s)" % (name, pw, ph, way, sec))


# ---------------------------------------------------------------------- dựng lại bằng LibreOffice

def have(cmd):
    return shutil.which(cmd) is not None


_PROFILE = {}


def soffice_pdf(docx, outdir):
    soffice([docx], outdir)
    pdf = pdf_of(docx, outdir)
    return pdf if os.path.exists(pdf) else None


def pdf_of(docx, outdir):
    return os.path.join(outdir, os.path.splitext(os.path.basename(docx))[0] + ".pdf")


def soffice(docxs, outdir):
    """Dựng các file Word thành PDF bằng MỘT lần chạy LibreOffice (mở chương trình lâu hơn nhiều so với dựng một trang)."""
    # hồ sơ người dùng riêng cho mỗi lượt kiểm: hai LibreOffice chung một hồ sơ thì bản mở sau thoát ngay, không dựng gì
    if "d" not in _PROFILE:
        _PROFILE["d"] = tempfile.mkdtemp(prefix="docx-check-lo-")
        atexit.register(shutil.rmtree, _PROFILE["d"], ignore_errors=True)
    subprocess.run(["soffice", "-env:UserInstallation=" + pathlib.Path(_PROFILE["d"]).as_uri(), "--headless", "--convert-to", "pdf",
                    "--outdir", outdir] + list(docxs), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180 + 10 * len(docxs))


# Chiều cao hàng bảng "atLeast": Word hiểu là khoảng trống GIỮA hai đường viền (bước hàng = trHeight + bề dày viền; chỉ
# "exact" mới vẽ viền lấn vào trong hàng) và DocxWriter ghi theo đúng nghĩa đó. LibreOffice đời cũ (24.2 trở về trước —
# lỗi tdf#155229) lại coi atLeast như exact nên dựng mỗi hàng thấp đi một bề dày viền. Để phép đo vị trí phản ánh cách
# Word dựng, trước khi dựng bằng một LibreOffice đời cũ thì cộng bề dày viền vào trHeight của bản sao tạm (file gốc
# không đổi); LibreOffice đã sửa lỗi thì dựng nguyên file. Trình dựng thuộc loại nào được dò bằng một bảng mẫu.
_ROW_MODEL = {}

PROBE_DOC = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="%s"><w:body>'
             '<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/>'
             '<w:bottom w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>%s</w:tbl>'
             '<w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" '
             'w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>')
PROBE_ROW = ('<w:tr><w:trPr><w:trHeight w:val="600" w:hRule="atLeast"/></w:trPr><w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/>'
             '<w:tcBorders><w:top w:val="single" w:sz="48" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="48" w:space="0" w:color="000000"/>'
             '<w:bottom w:val="single" w:sz="48" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="48" w:space="0" w:color="000000"/>'
             '</w:tcBorders></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="200" w:lineRule="exact"/></w:pPr></w:p></w:tc></w:tr>')


def rule_rows(pdf, dpi=144):
    """Tâm (pt) của các đường kẻ ngang dài trên trang đầu của PDF."""
    import glob
    base = pdf[:-4] + "_probe"
    subprocess.run(["pdftoppm", "-r", str(dpi), "-gray", "-f", "1", "-l", "1", pdf, base], stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, timeout=120)
    files = sorted(glob.glob(base + "*.pgm"))
    if not files:
        return []
    data = open(files[0], "rb").read()
    for f in files:
        os.remove(f)
    m = re.match(rb"P5\s+(\d+)\s+(\d+)\s+(\d+)\s", data)
    if not m:
        return []
    w, h = int(m.group(1)), int(m.group(2))
    px = data[m.end():]
    rows = []
    y = 0
    while y < h:
        row = px[y * w:(y + 1) * w]
        if sum(1 for v in row if v < 128) > 0.2 * w:
            y0 = y
            while y < h and sum(1 for v in px[y * w:(y + 1) * w] if v < 128) > 0.2 * w:
                y += 1
            rows.append((y0 + y - 1) / 2.0 * 72.0 / dpi)
        else:
            y += 1
    return rows


def row_model(tmp):
    """'word': trình dựng cộng bề dày viền vào hàng atLeast như Word; 'legacy': coi atLeast như exact; '?': không dò được."""
    if "m" in _ROW_MODEL:
        return _ROW_MODEL["m"]
    model = "?"
    try:
        docx = os.path.join(tmp, "_row_probe.docx")
        with zipfile.ZipFile(docx, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                       '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                       '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                       '<Default Extension="xml" ContentType="application/xml"/>'
                       '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                       '</Types>')
            z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                       '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                       '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
                       '</Relationships>')
            z.writestr("word/document.xml", PROBE_DOC % (W, PROBE_ROW * 8))
        pdf = soffice_pdf(docx, tmp)
        rows = rule_rows(pdf) if pdf else []
        if len(rows) == 9:
            pitch = (rows[-1] - rows[0]) / 8.0   # trHeight 30 pt, viền 6 pt
            if abs(pitch - 36.0) < 1.0:
                model = "word"
            elif abs(pitch - 30.0) < 1.0:
                model = "legacy"
        for f in (docx, pdf):
            if f and os.path.exists(f):
                os.remove(f)
    except Exception as e:  # không dò được thì dựng nguyên file
        print("Không dò được cách trình dựng tính chiều cao hàng bảng: %s" % e)
    _ROW_MODEL["m"] = model
    print("Trình dựng tính chiều cao hàng atLeast: %s" % {"word": "như Word (cộng bề dày viền)", "legacy": "kiểu cũ (coi như exact) — "
          "cộng bề dày viền vào bản sao tạm trước khi dựng", "?": "không dò được"}[model])
    return model


def legacy_rows(xml):
    """Cộng bề dày viền trên của từng hàng vào trHeight (cho trình dựng đời cũ)."""
    out = []
    prev_bottom = 0
    pos = 0
    for m in re.finditer(r"<w:tr>.*?</w:tr>", xml, flags=re.S):
        row = m.group(0)
        tops = [int(v) for v in re.findall(r'<w:top w:val="single" w:sz="(\d+)"', row)]
        bottoms = [int(v) for v in re.findall(r'<w:bottom w:val="single" w:sz="(\d+)"', row)]
        border = max(tops + [prev_bottom])
        prev_bottom = max(bottoms + [0])

        def bump(h, border=border):
            return '<w:trHeight w:val="%d" w:hRule="atLeast"/>' % (int(h.group(1)) + int(border * 2.5 + 0.5))
        row = re.sub(r'<w:trHeight w:val="(\d+)" w:hRule="atLeast"/>', bump, row, count=1)
        out.append(xml[pos:m.start()])
        out.append(row)
        pos = m.end()
        if "</w:tbl>" in xml[m.end():m.end() + 10]:
            prev_bottom = 0
    out.append(xml[pos:])
    return "".join(out)


def render_all(docxs, outdir):
    """Dựng trước mọi file Word; render_pdf lấy lại kết quả (file nào thiếu thì dựng riêng để biết nó hỏng)."""
    for f in docxs:
        if os.path.exists(pdf_of(f, outdir)):
            os.remove(pdf_of(f, outdir))
    if row_model(outdir) != "legacy":
        soffice(docxs, outdir)
        return
    # bản sao tạm cùng tên trong thư mục con để file PDF ra đúng tên
    sub = os.path.join(outdir, "_legacy")
    os.makedirs(sub, exist_ok=True)
    copies = []
    for docx in docxs:
        tmp = os.path.join(sub, os.path.basename(docx))
        with zipfile.ZipFile(docx) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                data = zin.read(item.filename)
                if item.filename == "word/document.xml":
                    data = legacy_rows(data.decode("utf-8")).encode("utf-8")
                zout.writestr(item, data)
        copies.append(tmp)
    soffice(copies, outdir)
    shutil.rmtree(sub, ignore_errors=True)


def render_pdf(docx, outdir):
    if not os.path.exists(pdf_of(docx, outdir)):
        render_all([docx], outdir)
    return pdf_of(docx, outdir) if os.path.exists(pdf_of(docx, outdir)) else None


def pdf_words(pdf):
    """[(trang, chữ, xMin, yMin, xMax, yMax)] theo point."""
    out = subprocess.run(["pdftotext", "-bbox", pdf, "-"], capture_output=True, timeout=120).stdout.decode("utf-8", "replace")
    words = []
    page = -1
    for line in out.splitlines():
        if "<page " in line:
            page += 1
        m = re.search(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>', line)
        if m:
            t = m.group(5).replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'")
            words.append((page, t, float(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4))))
    return words, page + 1


def overlapping(words):
    """Các cặp dòng chữ của trang dựng lại chồng nhau theo chiều ngang mà chân chữ cách nhau dưới 0,95 lần cỡ chữ."""
    rows = []
    for (page, text, x0, y0, x1, y1) in sorted(words, key=lambda wd: (wd[0], wd[5], wd[2])):
        size = (y1 - y0) / 1.107
        base = y0 + 0.891 * size
        for r in rows:
            if r[0] == page and abs(r[1] - base) < 0.25 * size:
                r[2] = max(r[2], size)
                r[3].append((x0, x1, text))
                break
        else:
            rows.append([page, base, size, [(x0, x1, text)]])
    bad = []
    for a in rows:
        for b in rows:
            if a[0] != b[0] or not 0 < b[1] - a[1] < 0.95 * max(a[2], b[2]):
                continue
            over = sum(max(0.0, min(p[1], q[1]) - max(p[0], q[0])) for p in a[3] for q in b[3])
            if over > max(a[2], b[2]):
                bad.append("%r / %r cách %.1f pt, cỡ %.1f" % (" ".join(p[2] for p in sorted(a[3]))[:24],
                                                              " ".join(q[2] for q in sorted(b[3]))[:24], b[1] - a[1], max(a[2], b[2])))
    return bad


def check_render(name, gt, docx, tmp, skewed=False):
    pdf = render_pdf(docx, tmp)
    if not check(pdf is not None, "%s: LibreOffice dựng được file Word" % name):
        return
    words, pages = pdf_words(pdf)
    check(pages == 1, "%s: dựng lại đúng 1 trang (được %d)" % (name, pages))
    bad = overlapping(words)
    check(not bad, "%s: không dòng nào đè lên dòng khác%s" % (name, "" if not bad else " — %d cặp: " % len(bad) + "; ".join(bad[:3])))
    if skewed:
        return
    # từ của đáp án: đọc lại từ words.tsv không được (khung đã xê dịch) -> dùng dòng của đáp án: vị trí đầu dòng + chân chữ
    k = gt["pt"]
    by_text = {}
    for wd in words:
        by_text.setdefault(wd[1], []).append(wd)
    dxs, dys, n_miss = [], [], 0
    for ln in gt["lines"]:
        first = ln["text"].split(" ")[0]
        cands = by_text.get(first, [])
        if not cands:
            n_miss += 1
            continue
        best = None
        for c in cands:
            hgt = c[5] - c[3]
            size = hgt / 1.107
            base = c[3] + 0.891 * size
            d = abs(c[2] - ln["x"]) + abs(base - ln["base"])
            if best is None or d < best[0]:
                best = (d, c[2] - ln["x"], base - ln["base"])
        dxs.append(abs(best[1]))
        dys.append(abs(best[2]))
    dxs.sort()
    dys.sort()

    def pct(v, p):
        return v[min(len(v) - 1, int(len(v) * p))] if v else 99.0
    print("    %s: lệch đầu dòng — ngang trung vị %.2f pt, P95 %.2f pt; chân chữ trung vị %.2f pt, P95 %.2f pt (%d dòng, %d không dò được)" % (
        name, pct(dxs, 0.5), pct(dxs, 0.95), pct(dys, 0.5), pct(dys, 0.95), len(dxs), n_miss))
    check(len(dxs) >= 0.9 * len(gt["lines"]), "%s: dò được vị trí của >= 90%% số dòng sau khi dựng lại (%d / %d)" % (name, len(dxs), len(gt["lines"])))
    check(pct(dxs, 0.5) <= 1.0 and pct(dxs, 0.95) <= 3.0, "%s: đầu dòng lệch ngang ít (trung vị %.2f <= 1 pt, P95 %.2f <= 3 pt)" % (name, pct(dxs, 0.5), pct(dxs, 0.95)))
    check(pct(dys, 0.5) <= 1.0 and pct(dys, 0.95) <= 2.5, "%s: đường chân chữ lệch ít (trung vị %.2f <= 1 pt, P95 %.2f <= 2,5 pt)" % (name, pct(dys, 0.5), pct(dys, 0.95)))


def main():
    argv = sys.argv[1:]
    size = "a4"
    if "--size" in argv:
        i = argv.index("--size")
        size = argv[i + 1] if i + 1 < len(argv) else ""
        if size not in ("a4", "letter", "fit"):
            print(__doc__)
            return 2
        del argv[i:i + 2]
    args = [a for a in argv if not a.startswith("--")]
    render = "--render" in sys.argv
    content_only = "--content-only" in sys.argv
    if len(args) < 2:
        print(__doc__)
        return 2
    in_dir, out_dir = args[0], args[1]
    keep = None
    if "--keep" in sys.argv:
        keep = sys.argv[sys.argv.index("--keep") + 1]
        os.makedirs(keep, exist_ok=True)
        args = [a for a in args if a != keep]
        in_dir, out_dir = args[0], args[1]
    if render and not (have("soffice") and have("pdftotext")):
        print("Thiếu LibreOffice / poppler: bỏ qua phần dựng lại")
        render = False
    names = sorted(f[:-8] for f in os.listdir(in_dir) if f.endswith(".gt.json"))
    n = 0
    tmp = keep or tempfile.mkdtemp(prefix="docx-check-")
    if render:
        files = [os.path.join(out_dir, name + ".docx") for name in names + ["tat_ca"]]
        render_all([f for f in files if os.path.exists(f) and zipfile.is_zipfile(f)], tmp)
    for name in names:
        docx = os.path.join(out_dir, name + ".docx")
        if not os.path.exists(docx):
            check(False, "%s: không có file Word" % name)
            continue
        n += 1
        gt = place(json.load(open(os.path.join(in_dir, name + ".gt.json"), encoding="utf-8")), size)
        z = zipfile.ZipFile(docx)
        probs = validate_package(z)
        check(not probs, "%s: gói OOXML hợp lệ%s" % (name, "" if not probs else " — " + "; ".join(probs[:5])))
        if probs:
            continue
        doc = read_doc(z)
        degraded = name.endswith("_blur") or name.endswith("_skew")
        # _gop (chữ viết tay đọc ngay lượt đầu như ML Kit thật, hai ô gộp thành một từ): kiểm nội dung / bảng; kiểu chữ chỉ
        # ghi lại — nét viết tay ở lượt đầu không phân biệt được với chữ in khi đo đậm / cỡ (hạn chế đã biết)
        check_page(name, gt, doc, strict_style=not degraded, check_style=not content_only and not name.endswith("_gop"))
        if render:
            check_render(name, gt, docx, tmp, skewed=name.endswith("_skew"))
    # tài liệu nhiều trang
    allp = os.path.join(out_dir, "tat_ca.docx")
    if os.path.exists(allp) and n > 0:
        z = zipfile.ZipFile(allp)
        probs = validate_package(z)
        check(not probs, "tat_ca: gói OOXML hợp lệ%s" % ("" if not probs else " — " + "; ".join(probs[:5])))
        if not probs:
            doc = read_doc(z)
            check(len(doc["sections"]) == n, "tat_ca: %d trang quét -> %d section" % (n, len(doc["sections"])))
            if render:
                pdf = render_pdf(allp, tmp)
                if check(pdf is not None, "tat_ca: LibreOffice dựng được"):
                    _, pages = pdf_words(pdf)
                    check(pages == n, "tat_ca: dựng lại đúng %d trang (được %d)" % (n, pages))
    if keep is None:
        shutil.rmtree(tmp, ignore_errors=True)
    check(n > 0, "có trang để kiểm tra (%d)" % n)
    print("KẾT QUẢ KIỂM TRA WORD: %d kiểm tra, %d lỗi" % (checks, fails))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
