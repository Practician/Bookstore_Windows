plugins {
    kotlin("jvm") version "1.9.22"
    kotlin("plugin.serialization") version "1.9.22"
    application
}

buildscript {
    repositories {
        mavenCentral()
    }
    dependencies {
        classpath("com.guardsquare:proguard-gradle:7.5.0")
    }
}

group = "com.bookparser"
version = "1.0.38"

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
    archiveFileName.set("bookstore-backend.jar")
    manifest {
        attributes["Main-Class"] = "com.bookparser.ServerKt"
    }
    duplicatesStrategy = DuplicatesStrategy.EXCLUDE
    from(configurations.runtimeClasspath.get().map { if (it.isDirectory) it else zipTree(it) })
}

tasks.register<proguard.gradle.ProGuardTask>("protectedJar") {
    dependsOn(tasks.jar)
    outputs.upToDateWhen { false }

    val inputJar = tasks.jar.get().archiveFile.get().asFile
    val outputJar = layout.buildDirectory.file("libs/bookstore-backend-protected.jar").get().asFile

    injars(inputJar)
    outjars(outputJar)

    // Java 17 runtime classes are supplied by the embedded JRE at run time.
    fileTree("${System.getProperty("java.home")}/jmods") {
        include("*.jmod")
    }.files.forEach { module ->
        libraryjars(
            mapOf("jarfilter" to "!**.jar", "filter" to "!module-info.class"),
            module
        )
    }

    dontshrink()
    dontoptimize()
    dontwarn()
    dontnote()
    adaptclassstrings()
    keepattributes("Exceptions,InnerClasses,Signature,Deprecated,*Annotation*,EnclosingMethod")

    // Entry point and reflection-heavy third-party frameworks must retain their API.
    keep("public class com.bookparser.ServerKt { public static void main(java.lang.String[]); }")
    keep("class io.ktor.** { *; }")
    keep("class io.netty.** { *; }")
    keep("class kotlinx.** { *; }")
    keep("class kotlin.** { *; }")
    keep("class okhttp3.** { *; }")
    keep("class okio.** { *; }")
    keep("class org.slf4j.** { *; }")
    keep("class ch.qos.logback.** { *; }")
    keep("class org.jsoup.** { *; }")
    keep("class org.apache.pdfbox.** { *; }")
    keep("class org.xmlpull.** { *; }")

    // kotlinx.serialization generates companion serializers referenced by name.
    keep("@kotlinx.serialization.Serializable class com.bookparser.** { *; }")
    keep("class com.bookparser.**\$\$serializer { *; }")
    keepclassmembers("class com.bookparser.** { ** Companion; }")
}

tasks.test {
    useJUnitPlatform()
}

kotlin {
    jvmToolchain(17)
}
