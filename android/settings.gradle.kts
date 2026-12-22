// holon on Android: the deck's own page in a window of its own, with the
// harness the page talks to carried inside the app.
//
//   engine/   everything that is not Android: the loopback server (the
//             dashboard's routes and the harness's WebSocket), the minds it can
//             be wired to, the tool loop, conversations, memory. Plain Kotlin,
//             so it is tested and driven on any machine with a JVM.
//   app/      the Android part: the window, the service that keeps a turn
//             alive, what the deck may do on the device, the model that can run
//             on it.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "holon-android"
include(":engine")

// The engine needs only a JVM. The app needs the Android SDK; on a machine without
// one it is left out, so that the engine can still be built and tested there.
val sdk: String? = System.getenv("ANDROID_HOME") ?: System.getenv("ANDROID_SDK_ROOT") ?: run {
    val f = file("local.properties")
    if (f.isFile) java.util.Properties().apply { f.inputStream().use { load(it) } }.getProperty("sdk.dir") else null
}
if (sdk != null && file(sdk).isDirectory) include(":app")

// Synthetic UI target for a disposable emulator. Never part of a deck build.
if (providers.gradleProperty("holon.fixture").orNull == "true") include(":fixture")
