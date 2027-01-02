plugins {
    id("com.android.application")
}

val robolectricSdk: Configuration by configurations.creating { isTransitive = false }

android {
    namespace = "vn.quettailieu.scanner"
    compileSdk = 34

    defaultConfig {
        applicationId = "vn.quettailieu.scanner"
        minSdk = 24
        targetSdk = 34
        versionCode = 9
        versionName = "1.7.1"
        // Thư viện nhận dạng chữ (ML Kit) có mã máy: chỉ đóng gói cho máy thật (arm) và máy ảo kiểm thử (x86_64)
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    // Lớp nối với ML Kit để riêng: build_apk.sh (không Gradle, không thư viện ngoài) chỉ biên dịch src/main/java
    sourceSets {
        getByName("main") {
            java.srcDir("src/mlkit/java")
        }
    }

    // Khoá ký riêng (không đưa lên GitHub). Có file keystore thì bản release được ký,
    // không có thì tạo APK chưa ký (ký sau bằng apksigner).
    val ks = file("../keystore/quettailieu.jks")
    if (ks.exists()) {
        signingConfigs {
            create("app") {
                storeFile = ks
                storePassword = "quettailieu"
                keyAlias = "quettailieu"
                keyPassword = "quettailieu"
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            if (ks.exists()) signingConfig = signingConfigs.getByName("app")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
        encoding = "UTF-8"
    }

    // Bộ thử đơn vị (src/test) chạy giao diện thật của ứng dụng trên JVM bằng Robolectric
    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            it.maxHeapSize = "2g"
            it.maxParallelForks = 2
        }
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    // nén mã máy trong APK (file cài nhỏ hơn nhiều; hệ thống giải nén khi cài)
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

dependencies {
    // Nhận dạng chữ ngay trên máy cho tính năng chuyển sang Word: mô hình chữ La-tinh (đọc được tiếng Việt) đóng kèm
    // trong ứng dụng, không tải thêm, không cần mạng
    implementation("com.google.mlkit:text-recognition:16.0.1")

    // chỉ dùng khi kiểm thử, không nằm trong ứng dụng
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.14.1")
    robolectricSdk("org.robolectric:android-all-instrumented:14-robolectric-10818077-i7")   // API 34
}

// Hệ điều hành Android mà Robolectric dựng trên JVM (~150 MB): để Gradle tải (có thử lại, có bộ nhớ đệm) rồi chỉ chỗ cho
// Robolectric. Để nó tự tải trong lúc chạy thì máy CI có lúc không tải được và cả bộ thử hỏng.
val robolectricDir = layout.buildDirectory.dir("robolectric")
val fetchRobolectricSdk = tasks.register<Sync>("fetchRobolectricSdk") {
    from(robolectricSdk)
    // Robolectric hỏi cả bản mới nhất nó biết (API 35) chỉ để đọc tài nguyên hệ thống: dùng luôn bản API 34
    from(robolectricSdk) { rename { "android-all-instrumented-15-robolectric-12650502-i7.jar" } }
    into(robolectricDir)
}
tasks.withType<Test>().configureEach {
    dependsOn(fetchRobolectricSdk)
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", robolectricDir.get().asFile.path)
    // Robolectric giả lập việc mở file qua ContentProvider bằng phản chiếu vào java.io: JDK 17 trở lên chặn nếu không mở sẵn
    // (mọi phép thử nhập ảnh / lưu ra nơi người dùng chọn đều quá giờ). Cùng danh sách ở tests/tools/android_unit.sh.
    jvmArgs(listOf("java.lang", "java.util", "java.io", "java.net", "java.text", "java.util.concurrent", "java.util.concurrent.atomic",
        "java.lang.reflect", "java.nio", "jdk.internal.access").map { "--add-opens=java.base/$it=ALL-UNNAMED" })
}
