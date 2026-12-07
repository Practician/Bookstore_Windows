package com.bookparser

import com.bookparser.parser.Parser_FB2
import com.bookparser.parser.Fb2Metadata
import com.bookparser.web.AuthManager
import com.bookparser.web.AuthorParam
import com.bookparser.web.FourPDAClient
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.cors.routing.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.http.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import mu.KotlinLogging
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.zip.ZipFile

private val logger = KotlinLogging.logger {}

// Глобальные экземпляры для работы с 4PDA
private val authManager = AuthManager()
private val fourPDAClient = FourPDAClient(authManager)
private val translateHttpClient = OkHttpClient.Builder()
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS)
    .build()
private val lenientJson = Json { ignoreUnknownKeys = true; isLenient = true }

@Serializable
data class ParseBookRequest(val filePath: String)

@Serializable
data class ParseBookResponse(
    val success: Boolean,
    val metadata: BookMetadataResponse? = null,
    val error: String? = null
)

@Serializable
data class BookMetadataResponse(
    val title: String,
    val authors: List<String>,
    val series: String? = null,
    val seriesIndex: Int? = null,
    val genres: List<String>,
    val annotation: String,
    val coverBase64: String? = null
)

@Serializable
data class TranslateRequest(
    val text: String,
    val engine: String,
    val apiKey: String? = null,
    val glossary: Map<String, String>? = null
)

@Serializable
data class TranslateResponse(
    val success: Boolean,
    val translatedText: String? = null,
    val error: String? = null
)

@Serializable
data class SearchRequest(
    val query:       String = "",
    val authors:     List<AuthorParam> = emptyList(),
    val title:       String = "",
    val seriesName:  String = "",
    val seriesIndex: Int?   = null
)

@Serializable
data class SearchResponse(
    val success: Boolean,
    val books: List<SearchResult>? = null,   // новое название поля, как в preload
    val results: List<SearchResult>? = null, // обратная совместимость
    val error: String? = null
)

@Serializable
data class SearchResult(
    val title: String,
    val url:   String,
    val author: String? = null
)

@Serializable
data class AuthStatusResponse(
    val isLoggedIn: Boolean,
    val username: String
)

@Serializable
data class LogoutResponse(
    val success: Boolean,
    val message: String
)

@Serializable
data class SaveCookiesResponse(
    val success: Boolean,
    val message: String
)

/**
 * Базовая функция перевода текста
 */
suspend fun translateText(text: String, engine: String, apiKey: String?): String {
    return when (engine) {
        "google_translate" -> {
            try {
                val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t&q=${java.net.URLEncoder.encode(text, "UTF-8")}"
                val request = Request.Builder()
                    .url(url)
                    .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
                    .build()

                val body = translateHttpClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) return text
                    response.body?.string() ?: ""
                }

                val root = lenientJson.parseToJsonElement(body).jsonArray
                val sentences = root.firstOrNull()?.jsonArray ?: return text
                val translated = buildString {
                    for (item in sentences) {
                        val seg = item.jsonArray.firstOrNull()?.jsonPrimitive?.content
                        if (seg != null) append(seg)
                    }
                }
                translated.ifEmpty { text }
            } catch (e: Exception) {
                logger.error(e) { "Translation error" }
                text
            }
        }
        else -> text
    }
}

fun main(args: Array<String>) {
    val port = args.firstOrNull { it.startsWith("--port=") }
        ?.substringAfter("--port=")
        ?.toIntOrNull()
        ?: 8080

    args.firstOrNull { it.startsWith("--data-dir=") }
        ?.substringAfter("--data-dir=")
        ?.takeIf { it.isNotBlank() }
        ?.let { System.setProperty("bookstore.data.dir", it) }

    logger.info { "Starting Bookstore Backend Server on 127.0.0.1:$port..." }

    embeddedServer(Netty, port = port, host = "127.0.0.1") {
        install(ContentNegotiation) {
            json(Json {
                prettyPrint = true
                isLenient = true
                ignoreUnknownKeys = true
            })
        }

        install(CORS) {
            allowOrigins { origin ->
                origin == "null" ||
                    origin.startsWith("http://127.0.0.1") ||
                    origin.startsWith("http://localhost") ||
                    origin.startsWith("file://")
            }
            allowHeader(HttpHeaders.ContentType)
            allowNonSimpleContentTypes = true
            allowMethod(HttpMethod.Options)
            allowMethod(HttpMethod.Post)
            allowMethod(HttpMethod.Get)
        }

        routing {
            get("/") {
                call.respondText("Bookstore Backend API v1.0 - Running", ContentType.Text.Plain)
            }

            get("/health") {
                call.respond(mapOf("status" to "ok", "version" to "1.0.0"))
            }

            post("/api/parse-book") {
                try {
                    val request = call.receive<ParseBookRequest>()
                    logger.info { "Parsing book: ${request.filePath}" }

                    val file = File(request.filePath)

                    if (!file.exists()) {
                        call.respond(HttpStatusCode.BadRequest,
                            ParseBookResponse(false, error = "Файл не найден: ${request.filePath}"))
                        return@post
                    }

                    // Определить тип файла и парсить
                    val metadata = when (file.extension.lowercase()) {
                        "fb2" -> parseFb2(file)
                        "zip" -> parseZip(file)
                        else -> {
                            call.respond(HttpStatusCode.BadRequest,
                                ParseBookResponse(false, error = "Неподдерживаемый формат файла: ${file.extension}"))
                            return@post
                        }
                    }

                    logger.info { "Book parsed successfully: ${metadata.title}" }
                    call.respond(ParseBookResponse(true, metadata = metadata))

                } catch (e: Exception) {
                    logger.error(e) { "Error parsing book" }
                    call.respond(HttpStatusCode.InternalServerError,
                        ParseBookResponse(false, error = e.message ?: "Unknown error"))
                }
            }

            post("/api/translate") {
                try {
                    val request = call.receive<TranslateRequest>()
                    logger.info { "Translating text with engine: ${request.engine}" }

                    // Базовая реализация перевода через Google Translate (без API)
                    val translatedText = withContext(Dispatchers.IO) {
                        translateText(request.text, request.engine, request.apiKey)
                    }

                    call.respond(TranslateResponse(
                        success = true,
                        translatedText = translatedText
                    ))

                } catch (e: Exception) {
                    logger.error(e) { "Error translating" }
                    call.respond(HttpStatusCode.InternalServerError,
                        TranslateResponse(false, error = e.message))
                }
            }

            post("/api/search-4pda") {
                try {
                    val req = call.receive<SearchRequest>()
                    logger.info { "Searching 4PDA: title='${req.title}' query='${req.query}' authors=${req.authors.size}" }

                    val result = withContext(Dispatchers.IO) {
                        if (req.authors.isNotEmpty() || req.title.isNotBlank() || req.seriesName.isNotBlank()) {
                            // Структурированный поиск по автору/названию/серии
                            val authors = req.authors.map { com.bookparser.web.AuthorParam(it.lastName, it.firstName, it.middleName) }
                            fourPDAClient.searchBooksStructured(authors, req.title, req.seriesName, req.seriesIndex)
                        } else {
                            // fallback — простой строковый поиск
                            fourPDAClient.searchBooks(req.query)
                        }
                    }

                    if (result.success) {
                        val list = result.results.map { SearchResult(it.title, it.url, it.author) }
                        call.respond(SearchResponse(success = true, books = list, results = list))
                    } else {
                        call.respond(SearchResponse(success = false, error = result.error ?: "Ошибка поиска"))
                    }

                } catch (e: Exception) {
                    logger.error(e) { "Error searching 4PDA" }
                    call.respond(HttpStatusCode.InternalServerError,
                        SearchResponse(false, error = e.message))
                }
            }

            post("/api/parse-post") {
                try {
                    @Serializable
                    data class ParsePostRequest(val url: String)

                    val request = call.receive<ParsePostRequest>()
                    logger.info { "Parsing 4PDA post: ${request.url}" }

                    val result = withContext(Dispatchers.IO) {
                        fourPDAClient.parseForumPost(request.url)
                    }

                    call.respond(result)

                } catch (e: Exception) {
                    logger.error(e) { "Error parsing post" }
                    call.respond(HttpStatusCode.InternalServerError,
                        ParseBookResponse(false, error = e.message))
                }
            }

            post("/api/download-file") {
                try {
                    @Serializable
                    data class DownloadFileRequest(val url: String)

                    val request = call.receive<DownloadFileRequest>()
                    logger.info { "Downloading file from: ${request.url}" }

                    val result = withContext(Dispatchers.IO) {
                        fourPDAClient.downloadFile(request.url)
                    }

                    call.respond(result)

                } catch (e: Exception) {
                    logger.error(e) { "Error downloading file" }
                    call.respond(HttpStatusCode.InternalServerError,
                        mapOf("success" to false, "error" to e.message))
                }
            }

            post("/api/publish-4pda") {
                try {
                    @Serializable
                    data class PublishRequest(
                        val forumId: Int,
                        val title: String,
                        val content: String
                    )

                    val request = call.receive<PublishRequest>()
                    logger.info { "Publishing to 4PDA forum ${request.forumId}: ${request.title}" }

                    val result = withContext(Dispatchers.IO) {
                        fourPDAClient.createForumPost(request.forumId, request.title, request.content)
                    }

                    call.respond(result)

                } catch (e: Exception) {
                    logger.error(e) { "Error publishing" }
                    call.respond(HttpStatusCode.InternalServerError,
                        ParseBookResponse(false, error = e.message))
                }
            }

            // Endpoints для авторизации на 4PDA
            post("/api/login-4pda") {
                try {
                    @Serializable
                    data class LoginRequest(val username: String, val password: String)

                    val request = call.receive<LoginRequest>()
                    logger.info { "Login attempt for user: ${request.username}" }

                    val result = withContext(Dispatchers.IO) {
                        fourPDAClient.login(request.username, request.password)
                    }

                    call.respond(result)

                } catch (e: Exception) {
                    logger.error(e) { "Error during login" }
                    call.respond(HttpStatusCode.InternalServerError,
                        mapOf("success" to false, "message" to e.message))
                }
            }

            get("/api/auth-status") {
                try {
                    val isLoggedIn = fourPDAClient.isLoggedIn()
                    val userInfo = if (isLoggedIn) {
                        withContext(Dispatchers.IO) {
                            fourPDAClient.getCurrentUser()
                        }
                    } else null

                    call.respond(AuthStatusResponse(
                        isLoggedIn = isLoggedIn,
                        username = userInfo?.username ?: ""
                    ))

                } catch (e: Exception) {
                    logger.error(e) { "Error checking auth status" }
                    call.respond(AuthStatusResponse(
                        isLoggedIn = false,
                        username = ""
                    ))
                }
            }

            post("/api/logout-4pda") {
                try {
                    authManager.clearCookies()
                    logger.info { "User logged out" }
                    call.respond(LogoutResponse(success = true, message = "Вы вышли из системы"))

                } catch (e: Exception) {
                    logger.error(e) { "Error during logout" }
                    call.respond(HttpStatusCode.InternalServerError,
                        LogoutResponse(success = false, message = e.message ?: "Unknown error"))
                }
            }

            post("/api/save-cookies") {
                try {
                    @Serializable
                    data class SaveCookiesRequest(val cookies: String)

                    val request = call.receive<SaveCookiesRequest>()
                    logger.info { "Saving cookies from WebView login" }

                    // Сохраняем cookies в AuthManager
                    authManager.setCookiesFromString(request.cookies)

                    // Проверяем что сохранилось (логируем только имена)
                    val savedCookies = authManager.getCookies("4pda.to")
                    logger.info { "Saved cookies: ${savedCookies.map { it.name }}" }

                    call.respond(SaveCookiesResponse(success = true, message = "Cookies saved"))

                } catch (e: Exception) {
                    logger.error(e) { "Error saving cookies" }
                    call.respond(HttpStatusCode.InternalServerError,
                        SaveCookiesResponse(success = false, message = e.message ?: "Unknown error"))
                }
            }

            post("/api/upload-file") {
                try {
                    @Serializable
                    data class UploadFileRequest(
                        val fileName: String,
                        val base64Data: String,
                        val mimeType: String,
                        val index: Int
                    )

                    val request = call.receive<UploadFileRequest>()
                    logger.info { "Uploading file: ${request.fileName}, index: ${request.index}" }

                    val result = withContext(Dispatchers.IO) {
                        fourPDAClient.uploadFile(request.fileName, request.base64Data, request.index)
                    }

                    call.respond(result)

                } catch (e: Exception) {
                    logger.error(e) { "Error uploading file" }
                    call.respond(HttpStatusCode.InternalServerError,
                        mapOf("success" to false, "error" to e.message))
                }
            }

            // Генерация JavaScript для автоматического заполнения формы 4PDA
            post("/api/generate-fill-form-script") {
                try {
                    val request = call.receive<com.bookparser.web.PublishBookRequest>()
                    logger.info { "Generating fill form script for: ${request.metadata.title}" }

                    @Serializable
                    data class ScriptResponse(
                        val checkFormReadyScript: String,
                        val extractAuthKeyScript: String,
                        val fillFormScript: String,
                        val fillBbCodeScript: String,
                        val attachCoverScripts: List<String>,
                        val attachBookScripts: List<String>
                    )

                    // Генерируем скрипты для заполнения формы
                    val fillFormScript = com.bookparser.web.WebDomAutomation.generateFillFormScript(
                        request.metadata,
                        "" // authKey будет получен на клиенте
                    )

                    val fillBbCodeScript = com.bookparser.web.WebDomAutomation.generateFillBbCodeScript(
                        request.bbcode
                    )

                    // Генерируем скрипты для загрузки обложек
                    val attachCoverScripts = request.coverFiles?.mapIndexed { index, file ->
                        com.bookparser.web.WebDomAutomation.generateAttachFileScript(
                            file.data,
                            file.name,
                            file.mime,
                            inputIndex = 0,
                            dispatchChange = index == (request.coverFiles.size - 1)
                        )
                    } ?: emptyList()

                    // Генерируем скрипты для загрузки книг
                    val attachBookScripts = request.bookFiles?.mapIndexed { index, file ->
                        com.bookparser.web.WebDomAutomation.generateAttachFileScript(
                            file.data,
                            file.name,
                            file.mime,
                            inputIndex = 1,
                            dispatchChange = index == (request.bookFiles.size - 1)
                        )
                    } ?: emptyList()

                    call.respond(ScriptResponse(
                        checkFormReadyScript = com.bookparser.web.WebDomAutomation.generateCheckFormReadyScript(),
                        extractAuthKeyScript = com.bookparser.web.WebDomAutomation.generateExtractAuthKeyScript(),
                        fillFormScript = fillFormScript,
                        fillBbCodeScript = fillBbCodeScript,
                        attachCoverScripts = attachCoverScripts,
                        attachBookScripts = attachBookScripts
                    ))

                } catch (e: Exception) {
                    logger.error(e) { "Error generating fill form script" }
                    call.respond(HttpStatusCode.InternalServerError,
                        mapOf("success" to false, "error" to e.message))
                }
            }
        }
    }.start(wait = true)

    logger.info { "Server started on http://127.0.0.1:8080" }
}

private fun parseFb2(file: File): BookMetadataResponse {
    val parser = Parser_FB2()
    val metadata = parser.parse(file)
    return convertToResponse(metadata)
}

private fun parseZip(file: File): BookMetadataResponse {
    // Попробовать найти FB2 файл внутри ZIP
    ZipFile(file).use { zip ->
        val fb2Entry = zip.entries().asSequence()
            .firstOrNull { it.name.endsWith(".fb2", ignoreCase = true) }

        if (fb2Entry != null) {
            logger.info { "Found FB2 file in ZIP: ${fb2Entry.name}" }
            // Извлечь во временный файл
            val tempFile = File.createTempFile("bookstore_", ".fb2")
            try {
                zip.getInputStream(fb2Entry).use { input ->
                    tempFile.outputStream().use { output ->
                        input.copyTo(output)
                    }
                }
                return parseFb2(tempFile)
            } finally {
                tempFile.delete()
            }
        } else {
            throw Exception("FB2 файл не найден в архиве")
        }
    }
}

private fun convertToResponse(metadata: Fb2Metadata): BookMetadataResponse {
    return BookMetadataResponse(
        title = metadata.title,
        authors = metadata.authors.map { it.toDisplayString() },
        series = metadata.series?.name,
        seriesIndex = metadata.series?.index,
        genres = metadata.genres,
        annotation = metadata.annotation,
        coverBase64 = metadata.coverImageBase64
    )
}
