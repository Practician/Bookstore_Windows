package com.bookparser.parser

import mu.KotlinLogging
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserFactory
import java.io.File
import java.io.InputStreamReader
import java.nio.charset.Charset

private val logger = KotlinLogging.logger {}

data class Fb2Author(
    val firstName: String? = null,
    val lastName: String? = null,
    val middleName: String? = null
) {
    fun toDisplayString(): String {
        val parts = listOfNotNull(lastName, firstName, middleName).filter { it.isNotBlank() }
        return parts.joinToString(" ")
    }
}

data class Fb2Series(
    val name: String? = null,
    val index: Int? = null
)

data class Fb2Metadata(
    val authors: List<Fb2Author> = emptyList(),
    val title: String = "Без названия",
    val annotation: String = "",
    val genres: List<String> = emptyList(),
    val series: Fb2Series? = null,
    val coverImageBase64: String? = null
)

class Parser_FB2 {

    fun parse(file: File): Fb2Metadata {
        try {
            logger.info { "Parsing FB2 file: ${file.name}" }

            if (!file.exists()) {
                throw Exception("Файл не найден: ${file.absolutePath}")
            }

            val encoding = detectEncoding(file)
            logger.debug { "Detected encoding: $encoding" }

            val charset = try {
                Charset.forName(encoding)
            } catch (_: Exception) {
                Charsets.UTF_8
            }

            val authors = mutableListOf<Fb2Author>()
            var currentAuthor = Fb2Author()
            var title = "Без названия"
            val annotationBuilder = StringBuilder()
            val genres = mutableListOf<String>()
            var series: Fb2Series? = null
            var coverHref: String? = null
            val binaryImages = mutableMapOf<String, StringBuilder>()

            InputStreamReader(file.inputStream(), charset).use { reader ->
                val factory = XmlPullParserFactory.newInstance()
                val parser = factory.newPullParser()
                parser.setInput(reader)

                var eventType = parser.eventType
                var insideDescription = false
                var insideTitleInfo = false
                var insideAuthor = false
                var insideAnnotation = false
                var insideAnnotationP = false
                var insideCoverpage = false
                var insideBinary = false
                var currentBinaryId: String? = null

                while (eventType != XmlPullParser.END_DOCUMENT) {
                    when (eventType) {
                        XmlPullParser.START_TAG -> {
                            when (parser.name) {
                                "description" -> insideDescription = true
                                "title-info" -> if (insideDescription) insideTitleInfo = true
                                "author" -> if (insideTitleInfo) {
                                    insideAuthor = true
                                    currentAuthor = Fb2Author()
                                }
                                "first-name" -> if (insideAuthor) {
                                    currentAuthor = currentAuthor.copy(firstName = safeNextText(parser))
                                }
                                "last-name" -> if (insideAuthor) {
                                    currentAuthor = currentAuthor.copy(lastName = safeNextText(parser))
                                }
                                "middle-name" -> if (insideAuthor) {
                                    currentAuthor = currentAuthor.copy(middleName = safeNextText(parser))
                                }
                                "book-title" -> if (insideTitleInfo) {
                                    title = safeNextText(parser).ifBlank { title }
                                }
                                "genre" -> if (insideTitleInfo) {
                                    val g = safeNextText(parser).trim()
                                    if (g.isNotEmpty()) genres.add(g)
                                }
                                "annotation" -> if (insideTitleInfo) {
                                    insideAnnotation = true
                                }
                                "p" -> if (insideAnnotation) {
                                    insideAnnotationP = true
                                }
                                "sequence" -> if (insideTitleInfo && series == null) {
                                    val name = parser.getAttributeValue(null, "name")
                                    val number = parser.getAttributeValue(null, "number")?.toIntOrNull()
                                    if (!name.isNullOrBlank()) {
                                        series = Fb2Series(name, number)
                                    }
                                }
                                "coverpage" -> if (insideTitleInfo) {
                                    insideCoverpage = true
                                }
                                "image" -> if (insideCoverpage && coverHref == null) {
                                    coverHref = parser.getAttributeValue(null, "l:href")
                                        ?: parser.getAttributeValue(null, "xlink:href")
                                        ?: parser.getAttributeValue(null, "href")
                                        ?: parser.getAttributeValue("http://www.w3.org/1999/xlink", "href")
                                }
                                "binary" -> {
                                    insideBinary = true
                                    val binId = parser.getAttributeValue(null, "id")
                                    currentBinaryId = binId
                                    if (binId != null) {
                                        binaryImages.putIfAbsent(binId, StringBuilder())
                                    }
                                }
                            }
                        }
                        XmlPullParser.END_TAG -> {
                            when (parser.name) {
                                "description" -> insideDescription = false
                                "title-info" -> insideTitleInfo = false
                                "author" -> {
                                    if (insideAuthor) {
                                        authors.add(currentAuthor)
                                        insideAuthor = false
                                    }
                                }
                                "p" -> if (insideAnnotationP) {
                                    insideAnnotationP = false
                                    annotationBuilder.append("\n")
                                }
                                "annotation" -> {
                                    insideAnnotation = false
                                    insideAnnotationP = false
                                }
                                "coverpage" -> insideCoverpage = false
                                "binary" -> {
                                    insideBinary = false
                                    currentBinaryId = null
                                }
                            }
                        }
                        XmlPullParser.TEXT -> {
                            val binId = currentBinaryId
                            if (insideAnnotationP) {
                                val t = parser.text
                                if (!t.isNullOrEmpty()) annotationBuilder.append(t)
                            } else if (insideBinary && binId != null) {
                                val t = parser.text
                                if (!t.isNullOrEmpty()) {
                                    binaryImages[binId]?.append(t)
                                }
                            }
                        }
                    }
                    eventType = parser.next()
                }
            }

            val coverBase64 = coverHref?.let { href ->
                val cleanHref = href.removePrefix("#")
                binaryImages[cleanHref]?.toString()?.replace(Regex("\\s+"), "")
            }

            val metadata = Fb2Metadata(
                authors = authors,
                title = title.trim(),
                annotation = annotationBuilder.toString().trim(),
                genres = genres,
                series = series,
                coverImageBase64 = coverBase64
            )

            logger.info { "Successfully parsed FB2: ${metadata.title} by ${authors.joinToString { it.toDisplayString() }}" }
            return metadata

        } catch (e: Exception) {
            logger.error(e) { "Failed to parse FB2 file: ${file.name}" }
            throw Exception("Не удалось прочитать метаданные из FB2: ${e.message}")
        }
    }

    private fun safeNextText(parser: XmlPullParser): String {
        val sb = StringBuilder()
        var depth = 1
        while (depth > 0) {
            when (parser.next()) {
                XmlPullParser.TEXT -> sb.append(parser.text ?: "")
                XmlPullParser.START_TAG -> depth++
                XmlPullParser.END_TAG -> depth--
                XmlPullParser.END_DOCUMENT -> break
            }
        }
        return sb.toString().trim()
    }

    private fun detectEncoding(file: File): String {
        val buffer = ByteArray(256)
        val bytesRead = file.inputStream().use { it.read(buffer) }

        if (bytesRead > 0) {
            val header = String(buffer, 0, bytesRead, Charsets.ISO_8859_1)
            val encodingRegex = Regex("""encoding=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
            val match = encodingRegex.find(header)
            if (match != null) {
                return match.groupValues[1].uppercase()
            }
        }
        return "UTF-8"
    }
}
