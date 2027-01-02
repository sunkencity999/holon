import java.security.MessageDigest
import java.util.zip.ZipFile
import java.util.Properties

plugins {
    id("com.android.application")
}

// The app is signed with a key of the person's own, kept outside the repo
// (build-apk.sh makes one on first use). Without it a release is not signed here.
val keys = Properties().apply {
    val f = File(System.getenv("HOLON_ANDROID_KEYS") ?: (System.getProperty("user.home") + "/.holon/android/keystore.properties"))
    if (f.isFile) f.inputStream().use { load(it) }
}

// -Pholon.runner=false leaves the on-device model runner out: an app for any processor, wired to a model server.
val runner = (providers.gradleProperty("holon.runner").orNull ?: "true") != "false"

android {
    namespace = "org.holon.deck"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.holon.deck"
        // Android 5.0: the oldest that has the look the deck is drawn in, a web view that is kept up to date
        // apart from the system, and a keystore. (The model runner inside the app needs Android 9; the rest does not.)
        minSdk = 21
        targetSdk = 36
        versionCode = 43
        versionName = "1.21.0"
    }
    signingConfigs {
        if (keys.getProperty("storeFile") != null) {
            create("release") {
                storeFile = file(keys.getProperty("storeFile"))
                storePassword = keys.getProperty("storePassword")
                keyAlias = keys.getProperty("keyAlias")
                keyPassword = keys.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
        // Dates and times as the app writes them (java.time) are part of Android only from 8: below it they are carried in the app.
        isCoreLibraryDesugaringEnabled = true
    }
    packaging {
        // The model server is a program, carried as a library so that Android unpacks it
        // where a program may be run from.
        jniLibs {
            useLegacyPackaging = true
            if (!runner) excludes += "**/libllama-server.so"
        }
        resources { excludes += setOf("META-INF/*.kotlin_module", "META-INF/versions/**", "DebugProbesKt.bin") }
    }
    lint {
        abortOnError = true
        checkReleaseBuilds = true
        // The deck speaks to model servers on the person's own network, by http, on purpose.
        disable += setOf("UsesCleartextTraffic")
    }
}

dependencies {
    implementation(project(":engine"))
    implementation("com.alphacephei:vosk-android:0.3.47@aar")
    implementation("net.java.dev.jna:jna:5.13.0@aar")
    implementation("androidx.webkit:webkit:1.14.0")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")
}

// Android accepts an APK-pinned application for an existing inactive OTA slot.
// Never include or write the bootloader, partition map or wake model on a phone.
val bodyAssets = layout.buildDirectory.dir("generated/body")
val bodyKit = rootProject.file("../install/stackchan-kit")
val prepareBody by tasks.registering {
    inputs.files(bodyKit.resolve("firmware.zip"),bodyKit.resolve("manifest.json"))
    outputs.dir(bodyAssets)
    doLast {
        val archive=bodyKit.resolve("firmware.zip")
        val hash=MessageDigest.getInstance("SHA-256").digest(archive.readBytes()).joinToString(""){"%02x".format(it)}
        check(bodyKit.resolve("manifest.json").readText().contains("\"firmware.zip\": \"$hash\""))
        val file=bodyAssets.get().file("body.bin").asFile
        file.parentFile.mkdirs()
        ZipFile(archive).use { zip ->
            zip.getInputStream(zip.getEntry("pre_buddy_device.bin")).use { file.writeBytes(it.readBytes()) }
        }
    }
}
android.sourceSets.getByName("main").assets.srcDir(bodyAssets.get().asFile)
tasks.named("preBuild").configure { dependsOn(prepareBody) }
