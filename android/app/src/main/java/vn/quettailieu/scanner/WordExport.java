package vn.quettailieu.scanner;

import android.app.Activity;
import android.app.ProgressDialog;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Log;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

import vn.quettailieu.scanner.core.DocLayout;
import vn.quettailieu.scanner.core.DocxWriter;
import vn.quettailieu.scanner.core.VietSpell;
import vn.quettailieu.scanner.core.WordDoc;

/**
 * Chuyển tài liệu đã quét sang Word (.docx) giữ nguyên bố cục: với từng trang (ảnh kết quả đã nắn phẳng + lọc) chạy bộ
 * nhận dạng chữ trên máy rồi core/DocLayout dàn lại — chữ thành chữ Word đúng vị trí và cỡ, bảng kẻ thành bảng Word, con
 * dấu / chữ ký / logo giữ lại dưới dạng hình đúng chỗ; core/DocxWriter ghi file. Phần mực chữ mà lượt nhận dạng đầu bỏ
 * sót (chữ viết tay đè lên đường kẻ ô bảng...) được nhận dạng lại trên ảnh chỉ còn phần mực đó (lượt 2) rồi điền vào
 * đúng ô / dòng — ô bảng không bao giờ chứa hình. Chữ của bộ nhận dạng được sửa chính tả tiếng Việt (core/VietSpell: dấu
 * thanh / dấu mũ đọc sai, đ -> d, I / l, ký tự rác...) trước khi dàn trang. Trang không nhận dạng được (hoặc bản dựng không
 * kèm bộ nhận dạng chữ) được đưa vào nguyên dạng ảnh.
 */
final class WordExport {
    private WordExport() {}

    static final String TAG = "QuetWord";
    static final String MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    /** Cạnh dài tối đa của ảnh trang đem nhận dạng + phân tích (khoảng 200 dpi với trang A4). */
    static final int MAX_LONG = 2400;
    /**
     * Trang độ phân giải thấp (ảnh nhập từ nguồn khác, cạnh dài dưới mức này): chữ chỉ cao 7-10 điểm ảnh, bộ nhận dạng đọc
     * sai dấu và đặt khung lệch -> phóng ảnh lên (tối đa 3 lần, tới cạnh dài MAX_LONG) riêng cho bước nhận dạng; việc dàn
     * trang vẫn dùng ảnh gốc.
     */
    static final int OCR_MIN_LONG = 1600;
    /**
     * Trang lớn hơn ảnh phân tích (ảnh kết quả đầy đủ dài tới Processor.MAX_OUT = 3508, A4 ở 300 dpi): thu về MAX_LONG thì
     * chữ thường cỡ 9-10 pt chỉ còn cao ~14 điểm ảnh, dấu chồng "ấ / ố / ệ" còn 2-3 điểm ảnh — bộ nhận dạng đọc sai dấu
     * (một nguyên nhân sai chính tả của file Word). Bước nhận dạng chạy trên ảnh trang đầy đủ (cạnh dài tới mức này), khung
     * các từ quy về ảnh phân tích; việc dàn trang vẫn dùng ảnh MAX_LONG.
     */
    static final int OCR_FULL_LONG = 3600;
    static final int JPEG_QUALITY = 90;

    /** Số liệu của một lần chuyển (để báo cho người dùng và ghi log). */
    static final class Stats {
        int pages, textPages, words, tables, pictures, reread;
        boolean engine;
        long ms;
    }

    interface Progress {
        /** Bắt đầu trang thứ index (từ 0) trên tổng số total; trả về false để dừng. */
        boolean page(int index, int total);
    }

    static final class Cancelled extends IOException {
        Cancelled() {
            super("Đã huỷ");
        }
    }

    static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    /** Giải mã ảnh trang ở dạng ARGB, thu nhỏ để cạnh dài không quá maxLong. */
    static Bitmap decodePage(File f, int maxLong) throws IOException {
        int[] b = ImageUtil.bounds(f.getPath());
        if (b[0] <= 0 || b[1] <= 0) throw new IOException("Không đọc được ảnh trang");
        int longSide = Math.max(b[0], b[1]);
        int sample = 1;
        while (longSide / (sample * 2) >= maxLong) sample *= 2;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inSampleSize = sample;
        o.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap bm = BitmapFactory.decodeFile(f.getPath(), o);
        if (bm == null) throw new IOException("Không đọc được ảnh trang");
        if (bm.getConfig() != Bitmap.Config.ARGB_8888) {
            Bitmap c = bm.copy(Bitmap.Config.ARGB_8888, false);
            bm.recycle();
            if (c == null) throw new IOException("Không đọc được ảnh trang");
            bm = c;
        }
        int w = bm.getWidth(), h = bm.getHeight();
        int l = Math.max(w, h);
        if (l > maxLong) {
            int nw = Math.max(1, Math.round(w * (float) maxLong / l)), nh = Math.max(1, Math.round(h * (float) maxLong / l));
            Bitmap s = Bitmap.createScaledBitmap(bm, nw, nh, true);
            if (s != bm) bm.recycle();
            bm = s;
        }
        return bm;
    }

    static byte[] jpeg(Bitmap b) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(Math.max(1024, b.getWidth() * b.getHeight() / 6));
        if (!b.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, bo)) throw new IOException("Không nén được hình");
        return bo.toByteArray();
    }

    /** Trang chỉ gồm ảnh trang. */
    static WordDoc.Page picturePage(Bitmap bmp, int sizeMode) throws IOException {
        WordDoc.Page page = DocLayout.picturePage(bmp.getWidth(), bmp.getHeight(), sizeMode);
        for (WordDoc.Pic pic : page.pics) {
            pic.data = jpeg(bmp);
            pic.ext = "jpeg";
        }
        return page;
    }

    /** Nhận dạng chữ; ảnh độ phân giải thấp được phóng lên trước, khung các từ quy về điểm ảnh của `bmp`. */
    static List<DocLayout.Word> recognize(Ocr.Engine eng, Bitmap bmp) throws Exception {
        int w = bmp.getWidth(), h = bmp.getHeight();
        int l = Math.max(w, h);
        if (l >= OCR_MIN_LONG) return eng.recognize(bmp);
        float k = Math.min(3f, (float) MAX_LONG / l);
        Bitmap big = null;
        try {
            big = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
        } catch (OutOfMemoryError e) {
            big = null;
        }
        if (big == null || big == bmp) return eng.recognize(bmp);
        try {
            List<DocLayout.Word> words = eng.recognize(big);
            float kx = (float) w / big.getWidth(), ky = (float) h / big.getHeight();
            for (DocLayout.Word wd : words) {
                wd.x0 *= kx;
                wd.x1 *= kx;
                wd.y0 *= ky;
                wd.y1 *= ky;
            }
            return words;
        } finally {
            big.recycle();
        }
    }

    /**
     * Nhận dạng chữ của trang f. File trang lớn hơn hẳn ảnh phân tích bmp: nhận dạng trên ảnh trang đầy đủ (OCR_FULL_LONG)
     * rồi quy khung các từ về điểm ảnh của bmp; thiếu bộ nhớ / lỗi ở bước đó thì nhận dạng trên bmp như trang thường.
     * sizeOut (có thể null): {bề rộng, bề cao} của ảnh đã đem nhận dạng (để ghi log).
     */
    static List<DocLayout.Word> recognizePage(Ocr.Engine eng, File f, Bitmap bmp, int[] sizeOut) throws Exception {
        int w = bmp.getWidth(), h = bmp.getHeight();
        int l = Math.max(w, h);
        if (sizeOut != null) {
            sizeOut[0] = w;
            sizeOut[1] = h;
        }
        int[] b = ImageUtil.bounds(f.getPath());
        // file không lớn hơn ảnh phân tích đáng kể (dưới 1/8): không có gì để lấy thêm
        if (Math.max(b[0], b[1]) < l + l / 8) return recognize(eng, bmp);
        Bitmap big = null;
        List<DocLayout.Word> words = null;
        try {
            big = decodePage(f, OCR_FULL_LONG);
            if (Math.max(big.getWidth(), big.getHeight()) >= l + l / 8) {
                words = eng.recognize(big);
                float kx = (float) w / big.getWidth(), ky = (float) h / big.getHeight();
                for (DocLayout.Word wd : words) {
                    wd.x0 *= kx;
                    wd.x1 *= kx;
                    wd.y0 *= ky;
                    wd.y1 *= ky;
                }
                if (sizeOut != null) {
                    sizeOut[0] = big.getWidth();
                    sizeOut[1] = big.getHeight();
                }
            }
        } catch (Throwable t) {
            // thiếu bộ nhớ khi giải mã ảnh đầy đủ / bộ nhận dạng lỗi với ảnh lớn: dùng ảnh phân tích
            Log.w(TAG, "nhận dạng trên ảnh trang đầy đủ lỗi, dùng ảnh " + w + "x" + h, t);
            words = null;
        } finally {
            if (big != null) big.recycle();
        }
        return words != null ? words : recognize(eng, bmp);
    }

    /**
     * Thư mục ghi dữ liệu gỡ lỗi (chỉ bản debug; null ở bản phát hành): ảnh trang đem phân tích + các từ nhận dạng được,
     * đúng định dạng của android/tools/desktop/EvalWord để tái hiện việc dàn trang trên máy tính.
     */
    static File debugDir(Context c) {
        if ((c.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0) return null;
        File d = new File(c.getCacheDir(), "word_debug");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static void dumpDebug(File dir, int index, Bitmap bmp, List<DocLayout.Word> words) {
        dumpDebug(dir, "p" + index, bmp, words);
    }

    /** Ảnh + các từ (tên tệp: <stem>.jpg, <stem>.words.tsv; lượt 2: p<i>.reread.jpg, p<i>.words2.tsv). */
    private static void dumpDebug(File dir, String stem, Bitmap bmp, List<DocLayout.Word> words) {
        try {
            if (bmp != null) ImageUtil.saveJpeg(bmp, new File(dir, stem + ".jpg"), 95);
            String tsv = stem.endsWith(".reread") ? stem.substring(0, stem.length() - 7) + ".words2.tsv" : stem + ".words.tsv";
            Writer wr = new OutputStreamWriter(new FileOutputStream(new File(dir, tsv)), "UTF-8");
            try {
                if (words != null) {
                    for (DocLayout.Word wd : words) {
                        wr.write(wd.x0 + "\t" + wd.y0 + "\t" + wd.x1 + "\t" + wd.y1 + "\t" + wd.line + "\t"
                                + wd.text.replace('\t', ' ').replace('\n', ' ') + "\t" + wd.conf + "\n");
                    }
                }
            } finally {
                wr.close();
            }
        } catch (Throwable t) {
            Log.w(TAG, "không ghi được dữ liệu gỡ lỗi", t);
        }
    }

    /**
     * Một trang: nhận dạng chữ -> dàn trang; lỗi ở bước nào thì trang đó vào Word dưới dạng ảnh. pr (có thể null): hỏi lại
     * nút Huỷ trước lượt nhận dạng lại (một lượt nhận dạng nữa trên máy chậm mất vài giây) -> ném Cancelled.
     */
    static WordDoc.Page convertPage(File f, int sizeMode, Ocr.Engine eng, Stats st, int index, File debugDir, Progress pr, int total)
            throws IOException {
        long t0 = System.currentTimeMillis();
        Bitmap bmp;
        try {
            bmp = decodePage(f, MAX_LONG);
        } catch (OutOfMemoryError e) {
            bmp = decodePage(f, MAX_LONG / 2);
        }
        try {
            int w = bmp.getWidth(), h = bmp.getHeight();
            List<DocLayout.Word> words = null;
            int[] ocrSize = {w, h};
            if (eng != null && w >= 32 && h >= 32) {
                try {
                    words = recognizePage(eng, f, bmp, ocrSize);
                } catch (Throwable t) {
                    Log.w(TAG, "trang " + (index + 1) + ": nhận dạng chữ lỗi", t);
                }
            }
            if (debugDir != null) {
                dumpDebug(debugDir, index, bmp, words);
                // kiểm thử máy ảo (có file mốc "ab2400"): nhận dạng thêm trên ảnh phân tích như bản trước để so chất lượng
                if (eng != null && (ocrSize[0] != w || ocrSize[1] != h) && new File(debugDir, "ab2400").exists()) {
                    try {
                        dumpDebug(debugDir, "p" + index + ".ocr2400", null, recognize(eng, bmp));
                    } catch (Throwable t) {
                        Log.w(TAG, "trang " + (index + 1) + ": nhận dạng đối chứng lỗi", t);
                    }
                }
            }
            long t1 = System.currentTimeMillis();
            WordDoc.Page page = null;
            int tables = 0;
            if (words != null && !words.isEmpty()) {
                try {
                    int[] px = new int[w * h];
                    bmp.getPixels(px, 0, w, 0, 0, w, h);
                    DocLayout.Result r = DocLayout.analyze(px, w, h, words, sizeMode);
                    // người dùng đã bấm Huỷ trong lúc nhận dạng lượt đầu: dừng ngay, không chạy thêm lượt nhận dạng lại
                    if (r.rereadN > 0 && pr != null && !pr.page(index, total)) throw new Cancelled();
                    // lượt 2: nhận dạng lại phần mực chữ chưa đọc được (chữ viết tay trong ô bảng...) trên ảnh chỉ còn phần
                    // mực đó, đường kẻ đã xoá; các từ đọc được điền vào đúng ô / dòng khi phân tích lại
                    List<DocLayout.Word> words2 = reread(eng, r, w, h, index, debugDir);
                    if (words2 != null && !words2.isEmpty()) {
                        ArrayList<DocLayout.Word> both = new ArrayList<>(words);
                        both.addAll(words2);
                        r.release();
                        r = DocLayout.analyze(px, w, h, both, sizeMode);
                        st.reread += words2.size();
                    }
                    for (WordDoc.Pic pic : r.page.pics) {
                        int pw = Math.max(1, pic.px1 - pic.px0), ph = Math.max(1, pic.py1 - pic.py0);
                        Bitmap crop = Bitmap.createBitmap(r.picture(pic), pw, ph, Bitmap.Config.ARGB_8888);
                        try {
                            pic.data = jpeg(crop);
                            pic.ext = "jpeg";
                        } finally {
                            crop.recycle();
                        }
                    }
                    r.release();
                    for (WordDoc.Block b : r.page.blocks) if (b.table != null) tables++;
                    if (r.lines > 0) {
                        page = r.page;
                        st.textPages++;
                        st.tables += tables;
                        st.pictures += r.page.pics.size();
                    }
                } catch (Cancelled c) {
                    throw c;
                } catch (Throwable t) {
                    // thiếu bộ nhớ / dữ liệu bất thường: trang này vào Word dưới dạng ảnh
                    Log.w(TAG, "trang " + (index + 1) + ": dàn trang lỗi", t);
                    page = null;
                }
            }
            if (page == null) page = picturePage(bmp, sizeMode);
            st.pages++;
            if (words != null) st.words += words.size();
            Log.i(TAG, "trang " + (index + 1) + ": " + w + "x" + h + ", " + (words == null ? -1 : words.size()) + " từ, " + tables + " bảng, "
                    + page.pics.size() + " hình, nhận dạng (ảnh " + ocrSize[0] + "x" + ocrSize[1] + ") " + (t1 - t0) + " ms, dàn trang "
                    + (System.currentTimeMillis() - t1) + " ms");
            return page;
        } finally {
            bmp.recycle();
        }
    }

    /**
     * Lượt nhận dạng thứ hai trên Result.rereadImage() (null nếu không còn mực chữ chưa đọc, không có bộ nhận dạng hoặc lỗi
     * — trang vẫn dùng kết quả lượt đầu). Các từ trả về mang Word.pass = 1, khung theo điểm ảnh của trang.
     */
    static List<DocLayout.Word> reread(Ocr.Engine eng, DocLayout.Result r, int w, int h, int index, File debugDir) {
        if (eng == null || r.rereadN == 0) return null;
        Bitmap b2 = null;
        try {
            int[] img = r.rereadImage();
            if (img == null) return null;
            b2 = Bitmap.createBitmap(img, w, h, Bitmap.Config.ARGB_8888);
            img = null;
            List<DocLayout.Word> words2 = recognize(eng, b2);
            for (DocLayout.Word wd : words2) wd.pass = 1;
            if (debugDir != null) dumpDebug(debugDir, "p" + index + ".reread", b2, words2);
            Log.i(TAG, "trang " + (index + 1) + ": nhận dạng lại " + r.rereadN + " cụm mực chữ -> " + words2.size() + " từ");
            return words2;
        } catch (Throwable t) {
            // thiếu bộ nhớ / bộ nhận dạng lỗi ở lượt 2: giữ kết quả lượt đầu
            Log.w(TAG, "trang " + (index + 1) + ": nhận dạng lại lỗi", t);
            return null;
        } finally {
            if (b2 != null) b2.recycle();
        }
    }

    /** Chuyển các trang rồi ghi DOCX vào os (không đóng os). Gọi trên luồng nền. */
    static Stats write(List<File> pageFiles, int sizeMode, String title, OutputStream os, Progress pr, File debugDir) throws IOException {
        long t0 = System.currentTimeMillis();
        Stats st = new Stats();
        Ocr.Engine eng = Ocr.create();
        st.engine = eng != null;
        ArrayList<WordDoc.Page> pages = new ArrayList<>();
        try {
            for (int i = 0; i < pageFiles.size(); i++) {
                if (pr != null && !pr.page(i, pageFiles.size())) throw new Cancelled();
                pages.add(convertPage(pageFiles.get(i), sizeMode, eng, st, i, debugDir, pr, pageFiles.size()));
            }
        } finally {
            if (eng != null) eng.close();
        }
        if (pr != null && !pr.page(pageFiles.size(), pageFiles.size())) throw new Cancelled();
        DocxWriter.write(os, pages, title, isoNow());
        st.ms = System.currentTimeMillis() - t0;
        Log.i(TAG, "xong: " + st.pages + " trang (" + st.textPages + " trang có chữ), " + st.words + " từ (+" + st.reread + " từ nhận dạng lại), "
                + st.tables + " bảng, " + st.pictures + " hình, " + st.ms + " ms, bộ nhận dạng: " + (st.engine ? "có" : "không"));
        return st;
    }

    static File buildFile(Context c, List<File> pageFiles, int sizeMode, String title, Progress pr, Stats[] out) throws IOException {
        return buildFile(c, new File(ShareProvider.shareDir(c), Ui.safeName(title) + ".docx"), pageFiles, sizeMode, title, pr, out);
    }

    private static VietSpell spellCache;
    private static boolean spellTried;

    /**
     * Bộ sửa chính tả chữ nhận dạng (dữ liệu assets/vispell.txt, ~300 KB), nạp một lần rồi giữ lại; null nếu bản dựng không
     * kèm dữ liệu hoặc đọc lỗi (chữ vào Word đúng như bộ nhận dạng trả về). Gọi trên luồng nền.
     */
    static synchronized VietSpell speller(Context c) {
        if (!spellTried) {
            spellTried = true;
            InputStream in = null;
            long t0 = System.currentTimeMillis();
            try {
                in = c.getAssets().open("vispell.txt");
                spellCache = VietSpell.load(in);
                Log.i(TAG, "dữ liệu sửa chính tả: " + spellCache.size() + " âm tiết, " + (System.currentTimeMillis() - t0) + " ms");
            } catch (Throwable t) {
                Log.w(TAG, "không nạp được dữ liệu sửa chính tả", t);
                spellCache = null;
            } finally {
                if (in != null) {
                    try {
                        in.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
        return spellCache;
    }

    /** Chuyển các trang rồi ghi file Word f (ghi vào f.part rồi đổi tên: huỷ / lỗi giữa chừng không để lại file dở). */
    static File buildFile(Context c, File f, List<File> pageFiles, int sizeMode, String title, Progress pr, Stats[] out) throws IOException {
        // chữ của bộ nhận dạng được sửa chính tả trong DocLayout.analyze (trước khi đo / dàn trang)
        DocLayout.setSpeller(speller(c));
        File tmp = new File(f.getPath() + ".part");
        boolean ok = false;
        OutputStream os = new BufferedOutputStream(new FileOutputStream(tmp), 256 * 1024);
        try {
            out[0] = write(pageFiles, sizeMode, title, os, pr, debugDir(c));
            ok = true;
        } finally {
            try {
                os.close();
            } catch (IOException e) {
                ok = false;
            }
            if (!ok) tmp.delete();
        }
        if (!tmp.renameTo(f)) {
            f.delete();
            if (!tmp.renameTo(f)) {
                tmp.delete();
                throw new IOException("Không tạo được file Word");
            }
        }
        return f;
    }

    /** Ghi chú kèm thông báo kết quả khi có trang không chuyển được thành chữ. */
    static String note(Stats st) {
        if (st == null) return "";
        if (!st.engine) return " — bản cài này không kèm bộ nhận dạng chữ nên các trang được đưa vào dưới dạng ảnh";
        if (st.textPages == 0) return " — không nhận dạng được chữ nên các trang được đưa vào dưới dạng ảnh";
        if (st.textPages < st.pages) return " — " + (st.pages - st.textPages) + " trang không nhận dạng được chữ, giữ dạng ảnh";
        return "";
    }

    interface Job {
        void run(Progress pr) throws Exception;
    }

    /** Việc làm khi lần chuyển kết thúc, trên màn hình đang hiển thị tài liệu đó (có thể không còn là màn hình đã bắt đầu). */
    interface Finish {
        /** cancelled: người dùng đã bấm Huỷ (kể cả khi việc chuyển vẫn kịp xong). */
        void run(Activity a, Throwable error, boolean cancelled);
    }

    /**
     * Lần chuyển sang Word đang chạy (hoặc đã xong mà chưa báo được cho người dùng). Việc chuyển kéo dài từ vài giây tới vài
     * phút; trong lúc đó màn hình tài liệu có thể bị huỷ rồi dựng lại (đổi cỡ chữ / giao diện tối, "Không giữ hoạt động",
     * hệ thống thu hồi màn hình đang ở nền). Màn hình mới gắn lại (attach): hộp thoại chờ hiện lại đúng số trang, kết quả
     * (bảng chia sẻ / thông báo đã lưu) được báo trên màn hình mới thay vì bị bỏ mất. Chỉ dùng trên luồng chính, trừ cờ huỷ.
     */
    static final class Task {
        final String docId;
        final Finish finish;
        volatile boolean cancelled;
        int index = -1, total;
        boolean finished;
        Throwable error;
        Activity host;
        ProgressDialog pd;

        Task(String docId, Finish finish) {
            this.docId = docId;
            this.finish = finish;
        }

        String message() {
            if (index < 0) return "Đang chuyển sang Word…";
            return index < total ? "Đang chuyển sang Word… (trang " + (index + 1) + "/" + total + ")" : "Đang ghi file Word…";
        }
    }

    private static Task task;

    /** Màn hình của tài liệu docId vừa hiện (onResume): gắn vào lần chuyển của tài liệu đó nếu có. */
    static void attach(Activity a, String docId) {
        Task t = task;
        if (t == null || docId == null || !docId.equals(t.docId) || !Ui.alive(a)) return;
        if (t.host != a) {
            dismiss(t);
            t.host = a;
        }
        if (t.finished) deliver(t);
        else if (!t.cancelled && (t.pd == null || !t.pd.isShowing())) showDialog(t);
    }

    /** Màn hình bị huỷ (onDestroy): gỡ hộp thoại chờ khỏi màn hình đó (không rò cửa sổ); việc chuyển vẫn chạy tiếp. */
    static void detach(Activity a) {
        Task t = task;
        if (t != null && t.host == a) {
            dismiss(t);
            t.host = null;
        }
    }

    /** Có lần chuyển đang chạy / chờ báo kết quả cho tài liệu này (kiểm thử, chặn bắt đầu lần thứ hai). */
    static boolean busy(String docId) {
        Task t = task;
        return t != null && !t.cancelled && docId != null && docId.equals(t.docId);
    }

    @SuppressWarnings("deprecation")
    private static void showDialog(final Task t) {
        Activity a = t.host;
        if (a == null || !Ui.alive(a)) return;
        ProgressDialog pd = new ProgressDialog(a, android.R.style.Theme_Material_Dialog_Alert);
        pd.setMessage(t.message());
        pd.setCancelable(false);
        pd.setButton(DialogInterface.BUTTON_NEGATIVE, "Huỷ", new DialogInterface.OnClickListener() {
            @Override
            public void onClick(DialogInterface d, int which) {
                t.cancelled = true;
            }
        });
        try {
            pd.show();
            Ui.waitShown();
            t.pd = pd;
        } catch (RuntimeException ignored) {
            // màn hình vừa đóng: việc chuyển vẫn chạy, kết quả báo khi màn hình của tài liệu hiện lại
        }
    }

    private static void dismiss(Task t) {
        ProgressDialog pd = t.pd;
        t.pd = null;
        if (pd != null) {
            try {
                pd.dismiss();
            } catch (Throwable ignored) {
            }
        }
    }

    /** Báo kết quả trên màn hình đang gắn; chưa có màn hình nào thì chờ attach (lần đã huỷ thì bỏ qua). */
    private static void deliver(Task t) {
        Activity a = t.host;
        if (a != null && !Ui.alive(a)) a = null;
        if (a == null && !t.cancelled) return;
        dismiss(t);
        t.host = null;
        if (task == t) task = null;
        if (a != null) t.finish.run(a, t.error, t.cancelled);
    }

    /** Chạy việc chuyển đổi ở nền kèm hộp thoại chờ có số trang và nút Huỷ (sống qua việc dựng lại màn hình: Task). */
    static void runWithProgress(Activity a, String docId, final Job job, Finish finish) {
        final Task t = new Task(docId, finish);
        Task old = task;
        if (old != null) {
            // lần trước (đã huỷ, đang chờ xong trang dở; hoặc kết quả của tài liệu khác chưa báo được) -> bỏ
            old.cancelled = true;
            dismiss(old);
            old.host = null;
        }
        task = t;
        t.host = a;
        showDialog(t);
        final Progress pr = new Progress() {
            @Override
            public boolean page(final int index, final int total) {
                if (t.cancelled) return false;
                Ui.MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        t.index = index;
                        t.total = total;
                        try {
                            if (t.pd != null && t.pd.isShowing()) t.pd.setMessage(t.message());
                        } catch (Throwable ignored) {
                        }
                    }
                });
                return true;
            }
        };
        Processor.EXEC.execute(new Runnable() {
            @Override
            public void run() {
                Throwable err = null;
                try {
                    job.run(pr);
                } catch (Throwable x) {
                    err = x;
                }
                final Throwable e = err;
                Ui.MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        t.finished = true;
                        t.error = e;
                        deliver(t);
                    }
                });
            }
        });
    }

    private static String errorText(Throwable t) {
        if (t instanceof OutOfMemoryError) return "không đủ bộ nhớ";
        return Ui.msg(t);
    }

    /** Chuyển sang Word rồi mở bảng chia sẻ. */
    static void share(Activity act, final DocStore.Doc d) {
        final ArrayList<File> pages;
        try {
            if (busy(d.id)) throw new IOException("đang chuyển tài liệu này sang Word, vui lòng đợi");
            pages = Exporter.pageFiles(d);
        } catch (IOException e) {
            Ui.toast(act, "Lỗi tạo file Word: " + Ui.msg(e));
            return;
        }
        final String title = d.title;
        final int sizeMode = Exporter.pdfSize(act);
        // việc nền chỉ giữ Context của ứng dụng: màn hình có thể bị huỷ / dựng lại trong lúc chuyển
        final Context app = act.getApplicationContext();
        final File[] holder = new File[1];
        final Stats[] stats = new Stats[1];
        runWithProgress(act, d.id, new Job() {
            @Override
            public void run(Progress pr) throws Exception {
                holder[0] = buildFile(app, pages, sizeMode, title, pr, stats);
            }
        }, new Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                if (error instanceof Cancelled || cancelled) {
                    // bấm Huỷ đúng lúc file vừa ghi xong: không mở bảng chia sẻ, không để lại file
                    if (holder[0] != null) holder[0].delete();
                    return;
                }
                if (error != null) {
                    Ui.toast(a, "Lỗi tạo file Word: " + errorText(error));
                    return;
                }
                String note = note(stats[0]);
                if (note.length() > 0) Ui.toast(a, "Đã tạo file Word" + note);
                Uri u = ShareProvider.uriFor(holder[0]);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(MIME);
                send.putExtra(Intent.EXTRA_STREAM, u);
                send.putExtra(Intent.EXTRA_SUBJECT, title);
                send.setClipData(ClipData.newRawUri(title, u));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Exporter.startChooser(a, send, "Chia sẻ file Word");
            }
        });
    }

    /** Chuyển sang Word rồi ghi vào Uri do người dùng chọn (ACTION_CREATE_DOCUMENT). */
    static void saveTo(Activity act, final DocStore.Doc d, final Uri target) {
        final ContentResolver cr = act.getContentResolver();
        final ArrayList<File> pages;
        try {
            if (busy(d.id)) throw new IOException("đang chuyển tài liệu này sang Word, vui lòng đợi");
            pages = Exporter.pageFiles(d);
        } catch (IOException e) {
            Exporter.deleteTarget(cr, target);
            Ui.toast(act, "Lỗi lưu file Word: " + Ui.msg(e));
            return;
        }
        final String title = d.title;
        final int sizeMode = Exporter.pdfSize(act);
        final Context app = act.getApplicationContext();
        final Stats[] stats = new Stats[1];
        runWithProgress(act, d.id, new Job() {
            @Override
            public void run(Progress pr) throws Exception {
                boolean ok = false;
                File tmp = null;
                try {
                    // chuyển xong (vào file tạm, không giữ cả file Word trong bộ nhớ) mới mở file đích: huỷ / lỗi giữa
                    // chừng không để lại file dở ở nơi người dùng chọn
                    // tên riêng (không trùng file của "Chia sẻ" mà ứng dụng khác có thể còn đang đọc)
                    File dst = new File(app.getCacheDir(), "word_save_" + System.currentTimeMillis() + ".docx");
                    Stats[] st = new Stats[1];
                    tmp = buildFile(app, dst, pages, sizeMode, title, pr, st);
                    stats[0] = st[0];
                    InputStream in = new FileInputStream(tmp);
                    try {
                        OutputStream os = cr.openOutputStream(target, "w");
                        if (os == null) throw new IOException("Không ghi được file");
                        try {
                            byte[] buf = new byte[64 * 1024];
                            int n;
                            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                        } finally {
                            os.close();
                        }
                    } finally {
                        in.close();
                    }
                    ok = true;
                } finally {
                    if (tmp != null) tmp.delete();
                    // ghi dở / huỷ -> xoá file rỗng vừa tạo ở nơi người dùng chọn
                    if (!ok) Exporter.deleteTarget(cr, target);
                }
            }
        }, new Finish() {
            @Override
            public void run(Activity a, Throwable error, boolean cancelled) {
                if (error instanceof Cancelled) {
                    Ui.toast(a, "Đã huỷ chuyển sang Word");
                    return;
                }
                Ui.toast(a, error == null ? "Đã lưu file Word" + note(stats[0]) : "Lỗi lưu file Word: " + errorText(error));
            }
        });
    }
}
