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
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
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
}
