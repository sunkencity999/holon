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
    api("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")       // its trees are what the engine and the app pass each other
    testImplementation(kotlin("test-junit"))
}

// The page is the deck's own: one copy, in the deck class, carried from there.
val deckPage = rootProject.layout.projectDirectory.dir("../image/classes/deck-container/ambient")
tasks.processResources {
    from(deckPage) {
        include("index.html", "themes/*.css", "themes/*.js", "icons/holon-32.png", "icons/holon-256.png")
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

application {
    mainClass.set("holon.engine.MainKt")
    applicationName = "holon-engine"
}

tasks.test {
    useJUnit()
    testLogging { events("failed"); showStandardStreams = false }
}
