plugins {
    kotlin("jvm") version "1.9.22"
    kotlin("plugin.serialization") version "1.9.22"
    application
}

group = "com.bookparser"
version = "1.0.1"

repositories {
    mavenCentral()
}

dependencies {
    // Ktor HTTP Server
    implementation("io.ktor:ktor-server-core:2.3.7")
    implementation("io.ktor:ktor-server-netty:2.3.7")
    implementation("io.ktor:ktor-server-content-negotiation:2.3.7")
    implementation("io.ktor:ktor-serialization-kotlinx-json:2.3.7")
    implementation("io.ktor:ktor-server-cors:2.3.7")

    // Kotlin
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.6.2")

    // HTTP Client (для AI и 4PDA)
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // HTML Parsing (для 4PDA)
    implementation("org.jsoup:jsoup:1.15.3")

    // PDF Parsing
    implementation("org.apache.pdfbox:pdfbox:2.0.30")

    // XML Parsing (для FB2)
    implementation("xpp3:xpp3:1.1.4c")

    // Logging
    implementation("io.github.microutils:kotlin-logging-jvm:3.0.5")
    implementation("ch.qos.logback:logback-classic:1.4.14")

    // Testing
    testImplementation(kotlin("test"))
}

application {
    mainClass.set("com.bookparser.ServerKt")
}

tasks.jar {
    manifest {
        attributes["Main-Class"] = "com.bookparser.ServerKt"
    }
    duplicatesStrategy = DuplicatesStrategy.EXCLUDE
    from(configurations.runtimeClasspath.get().map { if (it.isDirectory) it else zipTree(it) })
}

tasks.test {
    useJUnitPlatform()
}

kotlin {
    jvmToolchain(17)
}
