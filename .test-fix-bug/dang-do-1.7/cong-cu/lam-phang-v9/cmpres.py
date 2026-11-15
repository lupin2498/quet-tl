"""cmpres.py <nhãn-a> <nhãn-b> [bộ-chứa...] : so hai bảng kết quả của evalall.sh — các dòng FAIL khác nhau + số đo đổi đáng kể."""
import os, re, sys
W = '/tmp/claude-0/-home-user-quet-tl/1d9535b5-7c27-5db3-b0ae-0abbdb9e5132/scratchpad/wflat/res/'
A, B = sys.argv[1], sys.argv[2]
flt = sys.argv[3:]


def load(tag):
    pages, adv = {}, {}
    d = W + tag
    for fn in sorted(os.listdir(d)):
        if flt and not any(f in fn for f in flt):
            continue
        cur = None
        for line in open(os.path.join(d, fn), encoding='utf-8'):
            line = line.rstrip('\n')
            if fn.endswith('.flat.txt'):
                m = re.match(r'^(\S+/wv_\S+) \|(.*)$', line)
                if m:
                    cur = m.group(1)
                    pages[cur] = {'fail': [], 'row': m.group(2).strip()}
                    continue
                if cur is None:
                    continue
                t = line.strip()
                if t.startswith('FAIL'):
                    # bỏ số trong ngoặc để so loại lỗi
                    pages[cur]['fail'].append(t)
                m = re.search(r'nền bẩn ([\d.]+)% \(vùng nếp/vân tay ([\d.]+)% / (\d+) điểm\), giữ lõi nét ([\d.]+)%', t)
                if m:
                    pages[cur]['dirt'] = float(m.group(1)); pages[cur]['reg'] = float(m.group(2)); pages[cur]['kept'] = float(m.group(4))
                m = re.search(r'đường kẻ bảng liền: thấp nhất ([\d.]+)%', t)
                if m:
                    pages[cur]['rule'] = float(m.group(1))
                m = re.search(r'dòng kẻ in sẵn của giấy vở còn lại.*: (\d+)/(\d+)', t)
                if m:
                    pages[cur]['nb'] = int(m.group(1))
            else:
                m = re.match(r'^(\S+/wv_\S+)\s+(.*)$', line)
                if m:
                    r = {}
                    t = m.group(2)
                    mm = re.search(r'mực mất\s+([\d.]+)%', t); r['lost'] = float(mm.group(1)) if mm else None
                    mm = re.search(r'chữ mờ mất\s+([\d.]+)%', t); r['flost'] = float(mm.group(1)) if mm else None
                    mm = re.search(r'kẻ liền thấp nhất ([\d.]+)%.*TB ([\d.]+)%', t)
                    r['rmin'] = float(mm.group(1)) if mm else None; r['ravg'] = float(mm.group(2)) if mm else None
                    mm = re.search(r'nền bẩn ([\d.]+)% vùng nếp ([\d.]+)%', t); r['dirt'] = float(mm.group(1)); r['reg'] = float(mm.group(2))
                    adv[m.group(1)] = r
    return pages, adv


pa, aa = load(A)
pb, ab = load(B)
strip = lambda s: re.sub(r'[\d.]+', '#', s)
nf_a = sum(len(p['fail']) for p in pa.values()); nf_b = sum(len(p['fail']) for p in pb.values())
print("FAIL: %s %d, %s %d" % (A, nf_a, B, nf_b))
for k in sorted(set(pa) | set(pb)):
    a, b = pa.get(k), pb.get(k)
    if a is None or b is None:
        print("  chỉ có ở một bên:", k); continue
    fa, fb = set(map(strip, a['fail'])), set(map(strip, b['fail']))
    for f in a['fail']:
        if strip(f) not in fb: print("  [%s hết lỗi] %s: %s" % (B, k, f))
    for f in b['fail']:
        if strip(f) not in fa: print("  [%s LỖI MỚI] %s: %s" % (B, k, f))
    msg = []
    for key, name, th in (('dirt', 'nền bẩn', 0.03), ('reg', 'vùng nếp', 0.1), ('kept', 'lõi nét', 0.3), ('rule', 'kẻ liền', 1.0), ('nb', 'dòng vở', 0.5)):
        if key in a and key in b and abs(a[key] - b[key]) >= th:
            msg.append("%s %.2f -> %.2f" % (name, a[key], b[key]))
    if a['row'] != b['row']:
        msg.append("hàng [%s] -> [%s]" % (a['row'], b['row']))
    if msg: print("  %-34s %s" % (k, "; ".join(msg)))
print("--- EvalAdv")
for k in sorted(set(aa) | set(ab)):
    a, b = aa.get(k), ab.get(k)
    if a is None or b is None: continue
    msg = []
    for key, name, th in (('lost', 'mực mất', 0.05), ('flost', 'chữ mờ mất', 0.05), ('rmin', 'kẻ liền min', 0.5), ('ravg', 'kẻ liền TB', 0.5), ('dirt', 'nền bẩn', 0.03), ('reg', 'vùng nếp', 0.1)):
        if a.get(key) is not None and b.get(key) is not None and abs(a[key] - b[key]) >= th:
            msg.append("%s %.2f -> %.2f" % (name, a[key], b[key]))
    if msg: print("  %-34s %s" % (k, "; ".join(msg)))
