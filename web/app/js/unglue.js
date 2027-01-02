// Tách lại các từ bị Tesseract đọc dính thành một: hai ba từ đứng sát nhau, hay gặp nhất trong ô bảng hẹp và chữ in đậm
// ("Sốlượng", "Tủhồsơ", "Bàn7", "VT,HC.", "-Lưu:"). Bộ sửa chính tả của lõi chỉ xét từng âm tiết nên từ dính đi thẳng vào
// file Word.
//
// Bề rộng khe trắng một mình không đủ: khe giữa hai từ bị đọc dính (0,2-0,5 lần chiều cao dòng) lẫn vào khe giữa hai chữ cái
// của một từ in thưa (tới 0,35). Nên phải có ĐỦ hai bằng chứng: chính tả cho biết chỗ đó là ranh giới hai từ, và trên ảnh
// đúng chỗ đó có khe trắng rộng hơn hẳn các khe khác của từ. Từ viết liền thật ("bêtông", "vắcxin"), mã hiệu ("TB-104", "A4",
// "QĐ12"), số ("1.250.000") vì thế giữ nguyên. Không dùng DOM.

/** Khe trắng giữa hai từ: tối thiểu, và so với khe rộng nhất còn lại trong từ (theo chiều cao dòng / theo tỉ lệ). */
const MIN_GAP = 0.15, GAP_RATIO = 1.5;
/** Tâm khe được lệch khỏi ranh giới hai ký tự (khung ký tự của Tesseract chỉ gần đúng) tối đa chừng này lần chiều cao dòng. */
const REACH = 0.35;
/** Độ nghiêng thử khi chiếu mực xuống trục ngang: chữ đứng, chữ nghiêng. */
const SHEARS = [0, 0.2, 0.27];
const MAX_LETTERS = 24;

const RHYMES = new Set(('a e ê i o ô ơ u ư y ai ao au ay âu ây eo êu ia iu iêu yêu oa oai oay oao oe oeo oi ôi ơi ua uây uê uêu ui uôi uơ uy uya '
  + 'uyu ưa ưi ươi ươu ưu am ăm âm em êm im iêm yêm om ôm ơm um uôm ươm oam oăm an ăn ân en ên in iên yên on ôn ơn un uôn ươn oan oăn oen '
  + 'uân uyên uyn ang ăng âng eng iêng yêng ong oong ông ung uông ưng ương oang oăng uâng anh ênh inh oanh uênh uynh ac ăc âc ec iêc oc ooc '
  + 'ôc uc uôc ưc ươc oac oăc ach êch ich oach uêch uych ap ăp âp ep êp ip iêp op ôp ơp up ươp oap uyp at ăt ât et êt it iêt yêt ot ôt ơt ut '
  + 'uôt ưt ươt oat oăt oet uât uyêt uyt').split(' '));
const ONSET = /^(?:ngh|ng|nh|n|gh|gi|g|kh|k|ch|c|th|tr|t|ph|p|qu|b|d|đ|h|l|m|r|s|v|x)?/;
const TONE = /[\u0300\u0301\u0303\u0309\u0323]/g;
const SHARP = '\u0301', HEAVY = '\u0323';

/** Chữ có đúng hình dạng một âm tiết tiếng Việt (âm đầu + vần + không quá một dấu thanh, âm tắc chỉ với sắc / nặng). */
export function isSyllable(text) {
  const d = text.toLowerCase().normalize('NFD');
  const tones = d.match(TONE) || [];
  if (tones.length > 1) return false;
  const s = d.replace(TONE, '').normalize('NFC');
  if (!/^[a-zăâđêôơư]{1,7}$/.test(s)) return false;
  if (/[^aeiouyăâêôơư](?:c|p|t)$|^(?:c|p|t)$/.test(s)) return false;
  if (/(?:c|ch|p|t)$/.test(s) && tones[0] !== SHARP && tones[0] !== HEAVY) return false;
  const on = ONSET.exec(s)[0];
  const rest = s.slice(on.length);
  // "gi", "qu" gộp luôn nguyên âm đầu của vần: "gì" = g + i, "giếng" = gi + iêng, "quýt" = qu + uyt
  if (on === 'gi') return RHYMES.has(rest) || RHYMES.has('i' + rest);
  if (on === 'qu') return RHYMES.has(rest) || RHYMES.has('u' + rest);
  if (!RHYMES.has(rest)) return false;
  const front = /^[ieêy]/.test(rest);
  if (on === 'c' || on === 'g' || on === 'ng') return !front;
  if (on === 'k' || on === 'gh' || on === 'ngh') return front;
  return true;
}

const isLetter = (ch) => /^\p{L}\p{M}*$/u.test(ch);
const isDigit = (ch) => /^\d$/.test(ch);
/** Chữ có dấu của tiếng Việt (dấu thanh, mũ, trăng, râu, đ). */
const hasMark = (text) => /[\u0300-\u0323\u031b]|đ/i.test(text.normalize('NFD'));

/** Một từ đứng riêng được: âm tiết từ hai chữ cái, hoặc một nguyên âm có dấu ("ở", "ổ", "ý" — không phải "I" đọc nhầm từ "t"). */
const isWord = (texts) => (texts.length > 1 || hasMark(texts[0])) && isSyllable(texts.join(''));

/** Mọi cách cắt dãy chữ cái texts[a, b) thành từ hai âm tiết trở lên: danh sách các tập chỗ cắt (chỉ số ký tự đứng sau). */
function syllableCuts(texts, a, b) {
  const out = [];
  const walk = (from, cuts) => {
    if (out.length > 64) return;
    for (let e = Math.min(b, from + 7); e > from; e--) {
      if (!isWord(texts.slice(from, e))) continue;
      if (e === b) {
        if (cuts.length) out.push(cuts);
      } else {
        walk(e, cuts.concat(e));
      }
    }
  };
  walk(a, []);
  return out;
}

/**
 * Chỗ có thể là ranh giới hai từ theo chính tả: danh sách các nhóm, mỗi nhóm là các phương án (tập chỗ cắt) loại trừ nhau.
 */
function proposals(texts) {
  const n = texts.length;
  const groups = [];
  const runs = [];
  for (let i = 0; i < n;) {
    const kind = isLetter(texts[i]) ? 'L' : isDigit(texts[i]) ? 'D' : 'P';
    let j = i + 1;
    while (j < n && kind !== 'P' && (isLetter(texts[j]) ? 'L' : isDigit(texts[j]) ? 'D' : 'P') === kind) j++;
    runs.push({ kind, a: i, b: j, text: texts.slice(i, j).join('') });
    i = j;
  }
  runs.forEach((r, k) => {
    const next = runs[k + 1], prev = runs[k - 1];
    if (r.kind === 'L') {
      const marked = hasMark(r.text);
      const one = isWord(texts.slice(r.a, r.b));
      // hai âm tiết trở lên viết liền, có dấu tiếng Việt: "Sốlượng"
      if (marked && !one && r.b - r.a <= MAX_LETTERS) {
        const cuts = syllableCuts(texts, r.a, r.b);
        if (cuts.length) groups.push(cuts);
      }
      // âm tiết có dấu đứng sát một số: "Bàn7", "4ngăn"
      if (marked && one) {
        if (next && next.kind === 'D') groups.push([[r.b]]);
        if (prev && prev.kind === 'D') groups.push([[r.a]]);
      }
      // chữ hoa đứng sau chữ thường: "khuB"
      if (!marked) {
        for (let i = r.a + 2; i < r.b; i++) if (/^\p{Lu}/u.test(texts[i]) && /^\p{Ll}/u.test(texts[i - 1])) groups.push([[i]]);
      }
    } else if (r.kind === 'P') {
      // sau dấu phẩy, chấm phẩy, hai chấm giữa từ: "VT,HC.", "Số:12" (không phải "1,5", "12:30")
      if (/^[,;:]$/.test(r.text) && prev && next && prev.kind !== 'P' && next.kind !== 'P' && (next.kind === 'L' || prev.kind === 'L')) groups.push([[r.b]]);
      // gạch đầu dòng dính vào chữ: "-Lưu:"
      if (k === 0 && /^[-–—+•*]$/.test(r.text) && next && next.kind === 'L' && /^\p{Lu}/u.test(next.text)) groups.push([[r.b]]);
    }
  });
  return groups;
}

/** File PNM (P6) trong bộ nhớ -> {data, off, w, h}; null nếu không phải. */
export function pnmView(buf) {
  if (!buf || buf[0] !== 0x50 || buf[1] !== 0x36) return null;
  const nums = [];
  let p = 2;
  while (nums.length < 3 && p < buf.length) {
    while (p < buf.length && buf[p] <= 32) p++;
    let v = 0;
    while (p < buf.length && buf[p] > 32) v = v * 10 + buf[p++] - 48;
    nums.push(v);
  }
  const [w, h] = nums;
  return w > 0 && h > 0 && buf.length - p - 1 >= w * h * 3 ? { data: buf, off: p + 1, w, h } : null;
}

/**
 * Các khe không có mực (cột trống giữa mực đầu và mực cuối) trong khung box: [{a, b}] theo toạ độ ảnh ở giữa chiều cao chữ.
 * Chữ nghiêng thì chiếu xiên; lấy độ nghiêng cho khe rộng nhất.
 */
function inkGaps(img, box) {
  const x0 = Math.max(0, Math.floor(box.x0)), y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(img.w, Math.ceil(box.x1)), y1 = Math.min(img.h, Math.ceil(box.y1));
  const w = x1 - x0, h = y1 - y0;
  if (w < 6 || h < 5 || w > 6000 || h > 1000) return [];
  const lum = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let y = 0, o = 0; y < h; y++) {
    let p = img.off + ((y0 + y) * img.w + x0) * 3;
    for (let x = 0; x < w; x++, p += 3, o++) {
      const v = (img.data[p] * 77 + img.data[p + 1] * 150 + img.data[p + 2] * 29) >> 8;
      lum[o] = v;
      hist[v]++;
    }
  }
  const pct = (q) => {
    let c = 0;
    const want = q * w * h;
    for (let v = 0; v < 256; v++) {
      c += hist[v];
      if (c >= want) return v;
    }
    return 255;
  };
  const dark = pct(0.03), light = pct(0.9);
  if (light - dark < 30) return [];
  const mid = (dark + light) / 2;
  // hàng gần như toàn mực: gạch chân / đường kẻ ngang của bảng lọt vào khung
  const rows = [];
  for (let y = 0; y < h; y++) {
    let c = 0;
    for (let x = 0; x < w; x++) if (lum[y * w + x] < mid) c++;
    if (c <= 0.7 * w) rows.push(y);
  }
  if (rows.length < 4) return [];
  let best = [], bestW = -1;
  for (const sh of SHEARS) {
    const cols = new Uint8Array(w + Math.ceil(sh * h) + 2);
    for (const y of rows) {
      const d = Math.round(sh * y);
      for (let x = 0; x < w; x++) if (lum[y * w + x] < mid) cols[x + d] = 1;
    }
    const gaps = [];
    let last = -1, wide = 0;
    for (let x = 0; x < cols.length; x++) {
      if (!cols[x]) continue;
      if (last >= 0 && x - last > 1) {
        gaps.push({ a: x0 + last + 1 - (sh * h) / 2, b: x0 + x - (sh * h) / 2 });
        wide = Math.max(wide, x - last - 1);
      }
      last = x;
    }
    if (wide > bestW) {
      bestW = wide;
      best = gaps;
    }
  }
  return best;
}

/**
 * syms: các ký tự của MỘT từ ({text, bbox}); rowH: chiều cao dòng; img: ảnh đã nhận dạng (pnmView). Trả về các chỗ cắt
 * [{at, a, b}] tăng dần — at: chỉ số ký tự đứng sau chỗ cắt, [a, b): khe trắng trên ảnh; rỗng = giữ nguyên.
 */
export function glueCuts(syms, rowH, img) {
  if (!img || !(rowH > 4) || syms.length < 2 || syms.some((s) => !s.bbox)) return [];
  const groups = proposals(syms.map((s) => s.text));
  if (!groups.length) return [];
  const box = {
    x0: Math.min(...syms.map((s) => s.bbox.x0)), y0: Math.min(...syms.map((s) => s.bbox.y0)),
    x1: Math.max(...syms.map((s) => s.bbox.x1)), y1: Math.max(...syms.map((s) => s.bbox.y1)),
  };
  const gaps = inkGaps(img, box);
  if (!gaps.length) return [];
  const edge = (i) => (syms[i - 1].bbox.x1 + syms[i].bbox.x0) / 2;
  /** Khe rộng nhất quanh ranh giới trước ký tự i. */
  const gapAt = (i) => {
    const x = edge(i);
    let g = null;
    for (const q of gaps) if (Math.abs((q.a + q.b) / 2 - x) <= REACH * rowH && (!g || q.b - q.a > g.b - g.a)) g = q;
    return g;
  };
  const width = (g) => (g ? g.b - g.a : 0);
  const chosen = [];
  for (const options of groups) {
    let best = null, bestMin = 0, bestOff = 0;
    for (const cuts of options) {
      const found = cuts.map((at) => ({ at, g: gapAt(at) }));
      // mỗi chỗ cắt một khe riêng
      if (found.some((c, k) => !c.g || found.some((o, q) => q < k && o.g === c.g))) continue;
      const m = Math.min(...found.map((c) => width(c.g)));
      // cùng một khe mà hai cách cắt đều thành âm tiết ("Giá|trị", "Giát|rị"): lấy cách có ranh giới ký tự gần khe hơn
      const off = found.reduce((t, c) => t + Math.abs((c.g.a + c.g.b) / 2 - edge(c.at)), 0) / found.length;
      if (m > bestMin || (m === bestMin && off < bestOff)) {
        bestMin = m;
        bestOff = off;
        best = found;
      }
    }
    if (best) chosen.push(...best);
  }
  const used = new Set(chosen.map((c) => c.g));
  const other = Math.max(0, ...gaps.filter((g) => !used.has(g)).map(width));
  const seen = new Set();
  return chosen
    .filter((c) => width(c.g) >= MIN_GAP * rowH && width(c.g) >= GAP_RATIO * other)
    .sort((p, q) => p.at - q.at)
    .filter((c) => !seen.has(c.g) && seen.add(c.g))
    .map((c) => ({ at: c.at, a: c.g.a, b: c.g.b }));
}
