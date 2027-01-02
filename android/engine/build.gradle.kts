import java.time.LocalDate
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("org.jetbrains.kotlin.jvm")
    application
}

// Bytecode an Android build can take in, whatever JDK compiles it.
// Compiled against Java 8's library and nothing newer: a method that only a
// later JDK has (StringBuilder.isEmpty, List.removeLast) would compile here
// and fail on a phone.
java {
    sourceCompatibility = JavaVersion.VERSION_1_8
    targetCompatibility = JavaVersion.VERSION_1_8
}
kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_1_8) }
}
// The engine itself keeps to Java 8's library; its tests run on a desk and may use the JDK's own clients.
tasks.named<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>("compileKotlin") {
    compilerOptions.freeCompilerArgs.add("-Xjdk-release=8")
}

dependencies {
    implementation("org.mozilla:rhino:1.7.15.1") // Interpreted, packaged Living Deck rules only.
    implementation("com.squareup.okhttp3:okhttp:4.12.0") // Public reads require a DNS check at connection time.
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")       // its trees are what the engine and the app pass each other
    testImplementation(kotlin("test-junit"))
}

// The page is the deck's own: one copy, in the deck class, carried from there.
val deckPage = rootProject.layout.projectDirectory.dir("../image/classes/deck-container/ambient")
tasks.processResources {
    from(deckPage.file("../holon-cycle.cjs")) { into("holon") }
    from(deckPage.file("../holon-models.json")) { into("holon/page") }
    from(deckPage.file("../holon-curiosity.json")) { into("holon/page") }
    from(rootProject.layout.projectDirectory.file("../app/companion/pilot-dom.js")) { into("holon/page") }
    from(deckPage) {
        include("index.html", "palettes.css", "living.css", "buddy.css","studio.css", "living.js", "continuity.js", "buddy.js","studio.js", "life.js", "native.js", "evolution.js", "skills.js", "social.js", "front.js", "pilot.js", "web.js", "web.css", "instruments.js", "media.css", "media.js", "themes/*.css", "themes/*.js", "icons/holon-32.png", "icons/holon-256.png")
        into("holon/page")
    }
    // A program cannot list a folder inside itself, so the looks are named in a file.
    val looks = deckPage.dir("themes").asFileTree.matching { include("*.css") }
    inputs.files(looks)
    val out = destinationDir
    val names = looks.files.map { it.name.removeSuffix(".css") }.sorted()
    doLast {
        File(out, "holon/page").mkdirs()
        File(out, "holon/page/themes.list").writeText(names.joinToString("\n") + "\n")
    }
}

// The deck's own source goes with it, so that the deck can read what it is made of (Self.kt).
// Each file is carried as text under holon/source, and holon/source/files.list names them all:
// the name the deck shows, the size, and where in the build the text is. The page is already
// carried (above), so it is only named. build.txt says which commit this was built from.
val androidDir = rootProject.layout.projectDirectory
val repoDir = androidDir.dir("..")
tasks.processResources {
    val asText: (String) -> String = { "$it.txt" }      // a build tool may leave out a file it takes for source; text it keeps
    from(deckPage.file("../holon-cycle.cjs")) { into("holon/source/engine"); rename(asText) }
    from(androidDir.dir("engine/src/main/kotlin/holon/engine")) { include("*.kt"); into("holon/source/engine"); rename(asText) }
    from(androidDir.dir("app/src/main/kotlin/org/holon/deck")) { include("*.kt"); into("holon/source/app"); rename(asText) }
    from(androidDir.dir("app/src/main")) { include("AndroidManifest.xml", "res/xml/*.xml", "res/values/*.xml"); into("holon/source/app"); rename(asText) }
    from(androidDir) { include("README.md"); into("holon/source/docs"); rename(asText) }
    from(repoDir.dir("docs")) { include("ANDROID.md", "STUDIO.md", "LIVING-DECK.md", "STACKCHAN.md"); into("holon/source/docs"); rename(asText) }
    from(androidDir) {
        include("build-apk.sh", "install-apk.sh", "settings.gradle.kts", "build.gradle.kts", "engine/build.gradle.kts", "app/build.gradle.kts", "llama/build-llama.sh")
        into("holon/source/build"); rename(asText)
    }
    // Which commit it is cannot be known from the files alone, so this step is always taken.
    outputs.upToDateWhen { false }
    val out = destinationDir
    val repo = repoDir.asFile
    doLast {
        val carried = File(out, "holon/source")
        val lines = ArrayList<String>()
        carried.walkTopDown().filter { it.isFile && it.name.endsWith(".txt") && it.name != "build.txt" }.forEach { f ->
            val rel = f.relativeTo(carried).invariantSeparatorsPath
            lines.add(rel.removeSuffix(".txt") + "\t" + f.length() + "\tholon/source/" + rel)
        }
        val page = File(out, "holon/page")
        page.walkTopDown().filter { it.isFile && (it.name.endsWith(".html") || it.name.endsWith(".css") || it.name.endsWith(".js")) }.forEach { f ->
            val rel = f.relativeTo(page).invariantSeparatorsPath
            lines.add("page/$rel\t" + f.length() + "\tholon/page/$rel")
        }
        for (name in listOf("connections.html", "basic.html", "mobile.js", "mobile.css")) {
            val f = File(out, "holon/$name")
            if (f.isFile) lines.add("page/$name\t" + f.length() + "\tholon/$name")
        }
        carried.mkdirs()
        File(carried, "files.list").writeText(lines.sorted().joinToString("\n") + "\n")

        // HOLON_COMMIT names the commit where the source is not a git checkout (a copy, an archive).
        fun git(vararg args: String): String = try {
            val p = ProcessBuilder(listOf("git") + args).directory(repo).redirectErrorStream(true).start()
            val said = p.inputStream.bufferedReader().readText().trim()
            if (p.waitFor() == 0) said else ""
        } catch (e: Exception) { "" }
        val named = System.getenv("HOLON_COMMIT").orEmpty().trim()
        val commit = named.ifEmpty { git("rev-parse", "--short=12", "HEAD") }.ifEmpty { "unknown" }
        val changed = named.isEmpty() && commit != "unknown" &&
            git("status", "--porcelain", "--", "android", "image/classes/deck-container/ambient", "image/classes/deck-container/holon-cycle.cjs",
                "docs/ANDROID.md", "docs/LIVING-DECK.md", "docs/STUDIO.md").isNotEmpty()
        File(carried, "build.txt").writeText("commit: $commit\nchanged: ${if (changed) "yes" else "no"}\nbuilt: ${LocalDate.now()}\n")
    }
}

application {
    mainClass.set("holon.engine.MainKt")
    applicationName = "holon-engine"
}

tasks.test {
    useJUnit()
    testLogging { events("failed"); showStandardStreams = false }
}
