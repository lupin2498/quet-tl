package vn.quettailieu.scanner.web;

import org.teavm.backend.javascript.spi.InjectedBy;

import vn.quettailieu.scanner.web.build.FloatPlugin;

/**
 * Làm tròn về số thực độ chính xác đơn (`Math.fround` của JavaScript). Không gọi trực tiếp: phần bổ trợ biên dịch
 * {@link FloatPlugin} chèn lời gọi này sau từng phép tính float của lõi để bản web tính đúng như JVM / Android.
 */
public final class F32 {
    private F32() {}

    @InjectedBy(FloatPlugin.Fround.class)
    public static native float round(float x);
}
