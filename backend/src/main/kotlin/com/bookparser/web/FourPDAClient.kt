package com.bookparser.web

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import mu.KotlinLogging
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import org.jsoup.Jsoup
import java.io.File
import java.io.IOException
import java.nio.charset.Charset
import java.util.concurrent.TimeUnit

private val logger = KotlinLogging.logger {}

/**
 * HTTP клиент для работы с 4PDA форумом
 */
class FourPDAClient(private val authManager: AuthManager) {

    private val client = OkHttpClient.Builder()
        .cookieJar(authManager.cookieJar)
        .followRedirects(true)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .build()

    private fun resolveDataDir(): File {
        val configured = System.getProperty("bookstore.data.dir")?.takeIf { it.isNotBlank() }
            ?: System.getenv("BOOKSTORE_DATA_DIR")?.takeIf { it.isNotBlank() }
            ?: System.getenv("APPDATA")?.takeIf { it.isNotBlank() }?.let { File(it, "Bookstore").absolutePath }
            ?: File(System.getProperty("user.home", System.getProperty("java.io.tmpdir")), ".bookstore").absolutePath
        val dir = File(configured)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun readResponseHtml(response: Response, defaultCharset: Charset = Charset.forName("windows-1251")): String {
        val bytes = response.body?.bytes() ?: return ""
        val headerCharset = response.body?.contentType()?.charset()
        if (headerCharset != null) {
            return String(bytes, headerCharset)
        }
        val head = String(bytes, 0, minOf(bytes.size, 2048), Charsets.ISO_8859_1)
        val metaMatch = Regex("""charset\s*=\s*["']?([A-Za-z0-9_\-]+)""", RegexOption.IGNORE_CASE).find(head)
        val detected = metaMatch?.groupValues?.get(1)?.let { name ->
            try { Charset.forName(name) } catch (_: Exception) { null }
        }
        return String(bytes, detected ?: defaultCharset)
    }

    companion object {
        private const val BASE_URL = "https://4pda.to"
        private const val FORUM_URL = "$BASE_URL/forum"
        private const val LOGIN_URL = "$FORUM_URL/index.php?act=Login&CODE=01"
    }

    /**
     * Проверка авторизации
     */
    fun isLoggedIn(): Boolean {
        return authManager.isLoggedIn("4pda.to")
    }

    /**
     * Авторизация на форуме
     */
    suspend fun login(username: String, password: String): LoginResult {
        try {
            logger.info { "Starting login for user: $username" }
            
            // Получаем страницу логина для извлечения auth_key
            val loginPageRequest = Request.Builder()
                .url("$FORUM_URL/index.php?act=auth")
                .build()

            val loginPageHtml = client.newCall(loginPageRequest).execute().use { response ->
                readResponseHtml(response)
            }
            
            logger.debug { "Login page loaded, extracting auth_key" }

            val authKey = extractAuthKey(loginPageHtml)
            if (authKey == null) {
                logger.warn { "Failed to extract auth_key from login page" }
                return LoginResult(false, "Не удалось получить auth_key")
            }
            
            logger.debug { "Auth key extracted" }

            // Отправляем форму логина (используем имена полей как в Android версии)
            val formBody = FormBody.Builder()
                .add("login", username)
                .add("password", password)
                .add("auth_key", authKey)
                .add("remember", "1")
                .build()

            val loginRequest = Request.Builder()
                .url("$FORUM_URL/index.php?act=auth&CODE=01")
                .post(formBody)
                .addHeader("Referer", "$FORUM_URL/index.php?act=auth")
                .build()

            client.newCall(loginRequest).execute().use { loginResponse ->
                loginResponse.body?.close()
                logger.debug { "Login response status: ${loginResponse.code}" }
            }

            // Проверяем cookies после авторизации (без логирования секретных значений)
            val cookies = authManager.getCookies("4pda.to")
            logger.debug { "Cookies after login: ${cookies.map { it.name }}" }

            // Проверяем успешность авторизации
            val success = authManager.isLoggedIn("4pda.to")

            return if (success) {
                logger.info { "Successfully logged in as $username" }
                LoginResult(true, "Успешная авторизация")
            } else {
                logger.warn { "Login failed for $username - no member_id cookie found" }
                LoginResult(false, "Неверный логин или пароль")
            }

        } catch (e: IOException) {
            logger.error(e) { "Login request failed" }
            return LoginResult(false, "Ошибка сети: ${e.message}")
        }
    }


    @Serializable
    private data class KxTopic(
        val id: Int,
        val urlFull: String,
        val titleRaw: String
    )

    private val CACHE_FILE: File by lazy { File(resolveDataDir(), "kh-index.json") }
    private val CACHE_TTL_MS = 24 * 60 * 60 * 1000L

    private fun norm(s: String): String {
        return s.lowercase()
            .replace("ё", "е")
            .replace(Regex("""[‐–—―-]"""), "-")
            .replace(Regex("""[^a-zа-я0-9\- _]"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    private fun tokenize(s: String): List<String> {
        return norm(s).split(" ").filter { it.length >= 2 }
    }

    // =========================================================
    //  Повторяет buildAuthorTokens из kxSearch.ts:
    //  фамилия, имя, отчество, инициалы, «Фамилия И.», «Фамилия И.О.»
    // =========================================================
    private fun buildAuthorTokens(authors: List<AuthorParam>): Set<String> {
        val set = mutableSetOf<String>()
        for (a in authors) {
            val nfn = norm(a.firstName)
            val nln = norm(a.lastName)
            val nmn = norm(a.middleName)

            if (nln.isNotEmpty()) set.add(nln)
            if (nfn.isNotEmpty()) set.add(nfn)
            if (nmn.isNotEmpty()) set.add(nmn)

            val ini = (if (nfn.isNotEmpty()) nfn[0].toString() else "") +
                      (if (nmn.isNotEmpty()) nmn[0].toString() else "")
            if (ini.isNotEmpty()) set.add(ini)
            if (ini.isNotEmpty()) set.add("${ini[0]}.")
            if (ini.length == 2) set.add("${ini[0]}.${ini[1]}.")
            if (nln.isNotEmpty() && nfn.isNotEmpty()) set.add("$nln ${nfn[0]}.")
            if (nln.isNotEmpty() && ini.length == 2) set.add("$nln ${ini[0]}.${ini[1]}.")
            if (nln.isNotEmpty() && nfn.isNotEmpty()) set.add("$nln-${nfn[0]}.")
        }
        return set
    }

    private fun passesFilter(topicTitle: String, authorTokens: Set<String>, nameTokens: List<String>): Boolean {
        val t = " ${norm(topicTitle)} "
        val hasAuthor = authorTokens.isEmpty() || authorTokens.any { tok ->
            t.contains(" $tok ") || t.contains(" $tok-") || t.contains("-$tok ") || t.contains(tok)
        }
        val hasName = nameTokens.isEmpty() || nameTokens.any { tok ->
            t.contains(" $tok ") || t.contains(" $tok-") || t.contains("-$tok ") || t.contains(tok)
        }
        return hasAuthor && hasName
    }

    private fun scoreTopic(
        topicTitle: String,
        authorTokens: Set<String>,
        titleTokens: List<String>,
        seriesTokens: List<String>,
        hasSeriesIndex: Boolean
    ): Int {
        val t = " ${norm(topicTitle)} "
        var score = 0

        for (tok in titleTokens) {
            score += when {
                t.contains(" $tok ") || t.contains(" $tok-") || t.contains("-$tok ") -> 3
                t.contains(tok) -> 1
                else -> 0
            }
        }
        var seriesHit = false
        for (tok in seriesTokens) {
            if (t.contains(" $tok ") || t.contains(" $tok-") || t.contains("-$tok ")) {
                score += 3; seriesHit = true
            } else if (t.contains(tok)) {
                score += 1; seriesHit = true
            }
        }
        for (tok in authorTokens) {
            score += when {
                t.contains(" $tok ") || t.contains(" $tok-") || t.contains("-$tok ") -> 2
                t.contains(tok) -> 1
                else -> 0
            }
        }
        if (authorTokens.isNotEmpty() && (titleTokens.isNotEmpty() || seriesTokens.isNotEmpty())) score += 2
        if (seriesHit && hasSeriesIndex) score += 2
        return score
    }

    private suspend fun getLofiIndex(): List<KxTopic> {
        if (CACHE_FILE.exists() && System.currentTimeMillis() - CACHE_FILE.lastModified() < CACHE_TTL_MS) {
            try {
                val json = CACHE_FILE.readText()
                return Json.decodeFromString<List<KxTopic>>(json)
            } catch (e: Exception) {
                logger.error(e) { "Failed to read cache" }
            }
        }
        return rebuildLofiIndex()
    }

    private suspend fun rebuildLofiIndex(): List<KxTopic> {
        logger.info { "Rebuilding Lo-Fi index..." }
        val out = mutableListOf<KxTopic>()
        
        val html0 = fetchLofiPage(0) ?: return emptyList()
        out.addAll(parseLofiTopics(html0))
        val maxOffset = parseLofiMaxOffset(html0)
        
        var off = 200
        while (off <= maxOffset) {
            val html = fetchLofiPage(off)
            if (html != null) {
                out.addAll(parseLofiTopics(html))
            }
            off += 200
        }
        
        try {
            val json = Json.encodeToString<List<KxTopic>>(out)
            CACHE_FILE.writeText(json)
            logger.info { "Lo-Fi index rebuilt with ${out.size} topics" }
        } catch (e: Exception) {
            logger.error(e) { "Failed to save cache" }
        }
        return out
    }

    private fun fetchLofiPage(offset: Int): String? {
        val url = if (offset == 0) "$BASE_URL/forum/lofiversion/index.php?f218.html"
                  else "$BASE_URL/forum/lofiversion/index.php?f218-$offset.html"
                  
        val request = Request.Builder()
            .url(url)
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8")
            .build()
            
        return try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) null else readResponseHtml(response)
            }
        } catch (e: Exception) {
            logger.error(e) { "Failed to fetch $url" }
            null
        }
    }

    private fun parseLofiTopics(html: String): List<KxTopic> {
        val doc = Jsoup.parse(html)
        val out = mutableListOf<KxTopic>()
        doc.select("div.topicwrap li > a[href*=t][href$=.html]").forEach { el ->
            val href = el.attr("href")
            val match = Regex("""t(\d+)\.html""").find(href)
            if (match != null) {
                val id = match.groupValues[1].toIntOrNull()
                if (id != null) {
                    out.add(KxTopic(id, "https://4pda.to/forum/index.php?showtopic=$id", el.text().trim()))
                }
            }
        }
        return out
    }

    private fun parseLofiMaxOffset(html: String): Int {
        val doc = Jsoup.parse(html)
        var max = 0
        doc.select("div.ipbpagespan a[href*=f218-]").forEach { el ->
            val href = el.attr("href")
            val match = Regex("""f218-(\d+)\.html""").find(href)
            if (match != null) {
                val off = match.groupValues[1].toIntOrNull() ?: 0
                if (off > max) max = off
            }
        }
        return max
    }

    /**
     * Структурированный поиск по автору/названию/серии (по образцу kxSearch.ts: findCandidates)
     */
    suspend fun searchBooksStructured(
        authors: List<AuthorParam>,
        title: String,
        seriesName: String = "",
        seriesIndex: Int? = null
    ): SearchResult {
        try {
            logger.info { "=== STRUCTURED SEARCH: title='$title' series='$seriesName' authors=$authors ===" }
            val index = getLofiIndex()

            val authorTokens = buildAuthorTokens(authors)
            val titleTokens  = tokenize(title)
            val seriesTokens = if (seriesName.isNotBlank()) tokenize(seriesName) else emptyList()
            val hasSeriesIndex = seriesIndex != null
            val nameTokens = titleTokens + seriesTokens

            val rough = index.filter { topic ->
                passesFilter(topic.titleRaw, authorTokens, nameTokens)
            }

            val scored = rough
                .map { topic -> Pair(topic, scoreTopic(topic.titleRaw, authorTokens, titleTokens, seriesTokens, hasSeriesIndex)) }
                .filter { it.second > 0 }
                .sortedByDescending { it.second }
                .take(20)

            val books = scored.map {
                BookSearchResult(
                    title  = it.first.titleRaw,
                    url    = it.first.urlFull,
                    author = "",
                    date   = ""
                )
            }

            logger.info { "Structured search found ${books.size} results" }
            return SearchResult(true, books)

        } catch (e: Exception) {
            logger.error(e) { "Structured search failed" }
            return SearchResult(false, emptyList(), "Ошибка поиска: ${e.message}")
        }
    }

    /**
     * Поиск книг на форуме через локальный Lo-Fi индекс (фоллбак по строке)
     */
    suspend fun searchBooks(query: String): SearchResult {
        try {
            logger.info { "=== SEARCH BOOKS VIA LO-FI INDEX CALLED: $query ===" }
            val index = getLofiIndex()
            
            val tokens = tokenize(query)
            if (tokens.isEmpty()) return SearchResult(true, emptyList())
            
            val scored = index.mapNotNull { topic ->
                val titleNorm = " ${norm(topic.titleRaw)} "
                var score = 0
                for (tok in tokens) {
                    if (titleNorm.contains(" $tok ") || titleNorm.contains(" $tok-") || titleNorm.contains("-$tok ")) {
                        score += 3
                    } else if (titleNorm.contains(tok)) {
                        score += 1
                    }
                }
                
                if (score > 0) Pair(topic, score) else null
            }.sortedByDescending { it.second }
             .take(20)
            
            val books = scored.map { 
                BookSearchResult(
                    title = it.first.titleRaw,
                    url = it.first.urlFull,
                    author = "",
                    date = ""
                )
            }
            
            logger.info { "Found ${books.size} results for query: $query" }
            return SearchResult(true, books)

        } catch (e: Exception) {
            logger.error(e) { "Lo-Fi Search failed" }
            return SearchResult(false, emptyList(), "Ошибка поиска: ${e.message}")
        }
    }

    /**
     * Извлечение auth_key из HTML страницы
     */
    private fun extractAuthKey(html: String): String? {
        val doc = Jsoup.parse(html)
        return doc.select("input[name=auth_key]").attr("value").takeIf { it.isNotEmpty() }
    }

    /**
     * Парсинг результатов поиска
     */
    private fun parseSearchResults(html: String): List<BookSearchResult> {
        val doc = Jsoup.parse(html)
        val results = mutableListOf<BookSearchResult>()

        // Парсим результаты поиска - 4PDA использует разные структуры
        // Вариант 1: таблица с результатами
        doc.select("table.topic_list tr, table.ipbtable tr").forEach { row ->
            try {
                val titleElement = row.select("a.topic-title, td.topic-title a, span.topic-title a").firstOrNull()
                if (titleElement != null) {
                    val title = titleElement.text()
                    val url = titleElement.attr("href")
                    val author = row.select("td.author a, span.author a, .by a").text()
                    val date = row.select("td.date, span.date, .desc").text()

                    if (title.isNotEmpty() && url.isNotEmpty()) {
                        results.add(BookSearchResult(
                            title = title,
                            url = if (url.startsWith("http")) url else "$BASE_URL$url",
                            author = author,
                            date = date
                        ))
                    }
                }
            } catch (e: Exception) {
                logger.warn(e) { "Failed to parse search result row" }
            }
        }

        // Вариант 2: div-ы с результатами
        if (results.isEmpty()) {
            doc.select("div.topic, div.search-result").forEach { element ->
                try {
                    val titleElement = element.select("a.topic-title, a").firstOrNull()
                    if (titleElement != null) {
                        val title = titleElement.text()
                        val url = titleElement.attr("href")
                        val author = element.select(".author, .by").text()
                        val date = element.select(".date, .desc").text()

                        if (title.isNotEmpty() && url.isNotEmpty()) {
                            results.add(BookSearchResult(
                                title = title,
                                url = if (url.startsWith("http")) url else "$BASE_URL$url",
                                author = author,
                                date = date
                            ))
                        }
                    }
                } catch (e: Exception) {
                    logger.warn(e) { "Failed to parse search result element" }
                }
            }
        }

        logger.info { "Parsed ${results.size} search results" }
        return results
    }

    /**
     * Получение информации о текущем пользователе
     */
    suspend fun getCurrentUser(): UserInfo? {
        try {
            val request = Request.Builder()
                .url(FORUM_URL)
                .build()

            val html = client.newCall(request).execute().use { response ->
                readResponseHtml(response)
            }

            val doc = Jsoup.parse(html)
            val username = doc.selectFirst("#userlinks a[href*='showuser='], .username, .member-name")?.text()?.trim()

            return if (!username.isNullOrBlank()) {
                UserInfo(username, true)
            } else {
                null
            }

        } catch (e: IOException) {
            logger.error(e) { "Failed to get current user" }
            return null
        }
    }

    /**
     * Парсинг поста форума для извлечения ссылок на файлы и метаданных
     */
    /**
     * Нормализация URL поста 4PDA к правильному формату
     * Преобразует различные форматы URL в правильный формат
     */
    private fun normalizePostUrl(url: String): String {
        // Проверяем формат с якорем #entry (например: showtopic=8312&st=580#entry69544555)
        val entryRegex = Regex("""#entry(\d+)""")
        val entryMatch = entryRegex.find(url)
        
        if (entryMatch != null) {
            val postId = entryMatch.groupValues[1]
            logger.info { "Extracted post ID from #entry anchor: $postId" }
            // Преобразуем в формат view=findpost&p= для HTTP-запроса
            val topicIdRegex = Regex("""showtopic=(\d+)""")
            val topicIdMatch = topicIdRegex.find(url)
            if (topicIdMatch != null) {
                val topicId = topicIdMatch.groupValues[1]
                return "$BASE_URL/forum/index.php?showtopic=$topicId&view=findpost&p=$postId"
            }
        }
        
        // Проверяем старый формат с параметром p= (например: showtopic=8312&view=findpost&p=69544555)
        val postIdRegex = Regex("""[?&]p=(\d+)""")
        val postIdMatch = postIdRegex.find(url)
        
        if (postIdMatch != null) {
            val postId = postIdMatch.groupValues[1]
            logger.info { "Extracted post ID from p= parameter: $postId" }
            // Если уже есть view=findpost, возвращаем как есть
            if (url.contains("view=findpost")) {
                logger.info { "URL already in correct format with view=findpost" }
                return url
            }
            // Преобразуем в формат view=findpost&p=
            val topicIdRegex = Regex("""showtopic=(\d+)""")
            val topicIdMatch = topicIdRegex.find(url)
            if (topicIdMatch != null) {
                val topicId = topicIdMatch.groupValues[1]
                return "$BASE_URL/forum/index.php?showtopic=$topicId&view=findpost&p=$postId"
            }
        }
        // Если не нашли специальных форматов, возвращаем оригинальный URL
        logger.info { "Using original URL format: $url" }
        return url
    }

    suspend fun parseForumPost(postUrl: String): PostParseResult {
        try {
            // Нормализуем URL к правильному формату
            val normalizedUrl = normalizePostUrl(postUrl)
            logger.info { "Normalized URL: $normalizedUrl" }
            val request = Request.Builder()
                .url(normalizedUrl)
                .addHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                .addHeader("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8")
                .addHeader("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7")
                .addHeader("Upgrade-Insecure-Requests", "1")
                .addHeader("Sec-Fetch-Dest", "document")
                .addHeader("Sec-Fetch-Mode", "navigate")
                .addHeader("Sec-Fetch-Site", "none")
                .addHeader("Sec-Fetch-User", "?1")
                .addHeader("Cache-Control", "max-age=0")
                .build()

            val html = client.newCall(request).execute().use { response ->
                logger.info { "HTTP Response: ${response.code} ${response.message}" }
                if (!response.isSuccessful) {
                    logger.error { "HTTP request failed with code ${response.code}" }
                    return PostParseResult(
                        success = false,
                        error = "Не удалось загрузить страницу поста (HTTP ${response.code}). Возможно, пост удален или недоступен."
                    )
                }
                readResponseHtml(response)
            }
            logger.info { "HTML length: ${html.length} chars" }

            val doc = Jsoup.parse(html, BASE_URL)

            // Извлекаем название темы
            val topicTitle = doc.select("h1.topic-title, .maintitle").first()?.text() ?: ""

            // Проверяем, что это действительно страница поста
            if (topicTitle.isEmpty() && doc.select(".borderwrap").isNotEmpty()) {
                logger.error { "Post not found. Page returned forum index instead of post content." }
                return PostParseResult(
                    success = false,
                    error = "Пост не найден или недоступен. Возможно, пост был удален или находится в закрытом разделе."
                )
            }

            // Извлекаем ID поста из URL
            val postId = Regex("[?&]p=(\\d+)").find(normalizedUrl)?.groupValues?.get(1)
            logger.info { "Looking for post with ID: $postId" }

            // Извлекаем информацию об авторе конкретного поста
            // 4PDA использует разные селекторы для постов
            var postElement = if (postId != null) {
                // Пытаемся найти по разным атрибутам, которые использует 4PDA
                doc.selectFirst("table.ipbtable[data-post='$postId']")
                    ?: doc.selectFirst("div.postcolor[id='post-$postId']")
                    ?: doc.selectFirst("div[data-post='$postId']")
                    ?: doc.selectFirst("article[data-post='$postId']")
                    ?: doc.selectFirst("div#entry$postId")
                    ?: doc.selectFirst("table[id=post$postId]")
                    ?: doc.selectFirst("div[id=post-$postId]")
                    ?: doc.selectFirst("a[name=entry$postId]")?.parent()
                    ?: doc.selectFirst("a[name=entry$postId]")?.closest("div.post_container")
                    ?: doc.selectFirst("a[name=entry$postId]")?.closest("table")
                    // Дополнительные селекторы для старого формата 4PDA
                    ?: doc.selectFirst("div.post-entry[id*='$postId']")
                    ?: doc.selectFirst("div.post_wrap[data-entry-id='$postId']")
                    ?: doc.selectFirst("tr[id*='$postId']")
            } else {
                null
            }

            // Если не нашли по ID, пробуем найти первый пост на странице
            if (postElement == null) {
                logger.warn { "Post element not found by ID, trying to find first post on page" }
                postElement = doc.selectFirst("div.post-entry")
                    ?: doc.selectFirst("div.postcolor")
                    ?: doc.selectFirst("table.ipbtable")
                    ?: doc.selectFirst("div.post_wrap")
            }

            logger.info { "Post element found: ${postElement != null}" }
            if (postElement != null) {
                logger.info { "Post element HTML preview: ${postElement.html().take(200)}" }
            }

            val authorElement = postElement?.selectFirst("span.normalname a, .post-author a[href*='showuser='], a[href*='showuser=']")
                ?: doc.selectFirst("span.normalname a, .post-author a[href*='showuser=']")
            val authorName = authorElement?.text()?.trim() ?: ""
            val authorId = authorElement?.attr("href")?.let { href ->
                Regex("showuser=(\\d+)").find(href)?.groupValues?.get(1)
            } ?: ""

            logger.info { "Found author: $authorName (ID: $authorId)" }

            // Ищем ссылки на файлы (4PDA, Google Drive, Яндекс.Диск и т.д.)
            val fileLinks = mutableListOf<FileLink>()
            val seenUrls = mutableSetOf<String>()

            // Определяем область поиска и исключаем подпись пользователя
            val rawScope = if (postElement != null) {
                logger.info { "Using specific post element as search scope" }
                postElement
            } else {
                logger.warn { "Post element not found, using entire document as search scope" }
                doc.body() ?: doc
            }
            val searchScope = rawScope.clone()
            searchScope.select("div.signature, div.postcolor-sig, td.post-signature, .signature").remove()

            // Извлекаем количество скачиваний - ищем только внутри конкретного поста
            var downloads = 0
            val downloadScope = searchScope.html()
            // Регулярное выражение для поиска количества скачиваний в HTML (поддерживает оба варианта)
            val downloadRegex = Regex("""(?:Скачиваний|Кол-во скачиваний):\s*(\d+)""", RegexOption.IGNORE_CASE)
            val dlMatches = downloadRegex.findAll(downloadScope)
            for (match in dlMatches) {
                downloads += match.groupValues[1].toIntOrNull() ?: 0
            }

            if (downloads == 0) {
                val scopeText = searchScope.text()
                val match = downloadRegex.find(scopeText)
                downloads = match?.groupValues?.get(1)?.toIntOrNull() ?: 0
            }

            // Способ 3: Если это единственный прикрепленный файл в посте, ищем любое число после "скачиваний"
            if (downloads == 0) {
                val attachLinks = searchScope.select("a[href*='index.php?act=attach'], a.ipb-attach")
                if (attachLinks.size == 1) {
                    val linkParent = attachLinks.first()?.parent()
                    val parentText = linkParent?.text() ?: ""
                    if (parentText.contains("скачиваний", ignoreCase = true)) {
                        downloads = Regex("""(\d+)""").findAll(parentText).lastOrNull()?.value?.toIntOrNull() ?: 0
                    }
                }
            }

            // Логируем HTML структуру для отладки
            logger.info { "Search scope HTML preview (first 500 chars): ${searchScope.html().take(500)}" }

            // Ищем все ссылки в области поиска
            val allLinks = searchScope.select("a[href]")
            logger.info { "Total links found in search scope: ${allLinks.size}" }

            // Используем более широкие селекторы как в Android версии
            val attachLinks = searchScope.select(
                "a[href*='dl.4pda.to'], " +
                "a[href*='4pda.to/forum/dl/post/'], " +
                "a[href*='/forum/dl/post/'], " +
                "a[href*='act=attach'], " +
                "a[href*='dl.php'], " +
                "a.ipb-attach"
            )
            logger.info { "Found ${attachLinks.size} attach links" }

            // Логируем первые 10 ссылок для отладки
            allLinks.take(10).forEach { link ->
                logger.info { "Link found: href=${link.attr("href")}, text=${link.text().take(50)}" }
            }

            attachLinks.forEach { link ->
                val href = link.attr("abs:href").ifEmpty { link.attr("href") }
                val text = link.text().trim()
                val textLower = text.lowercase()
                val hrefLower = href.lowercase()

                logger.info { "Checking attach link: href=$href, text=$text" }

                // Проверяем, является ли это изображением (пропускаем)
                val isImage = textLower.contains(".jpg") || textLower.contains(".png") ||
                              textLower.contains(".jpeg") || textLower.contains(".gif") ||
                              textLower.contains(".webp") ||
                              hrefLower.endsWith(".jpg") || hrefLower.endsWith(".png") ||
                              hrefLower.endsWith(".jpeg") || hrefLower.endsWith(".gif") ||
                              hrefLower.endsWith(".webp")

                // Проверяем, является ли это файлом книги
                val isBookFile = !isImage && (
                    textLower.contains(".fb2") || textLower.contains(".epub") ||
                    textLower.contains(".zip") || textLower.contains(".pdf") ||
                    hrefLower.endsWith(".fb2") || hrefLower.endsWith(".epub") ||
                    hrefLower.endsWith(".zip") || hrefLower.endsWith(".pdf") ||
                    hrefLower.contains(".fb2?") || hrefLower.contains(".epub?") ||
                    hrefLower.contains(".zip?") || hrefLower.contains(".pdf?")
                )

                // Если это не изображение и либо файл книги, либо ссылка на вложение 4PDA
                if (!isImage && (isBookFile || href.contains("act=attach") || href.contains("dl.4pda.to") || href.contains("/forum/dl/post/"))) {
                    val fullUrl = when {
                        href.startsWith("//") -> "https:$href"
                        href.startsWith("/") -> "https://4pda.to$href"
                        href.startsWith("http") -> href
                        else -> "$BASE_URL$href"
                    }

                    var fileName = text.ifEmpty { "attachment.fb2.zip" }

                    // Извлекаем имя файла из текста ссылки
                    if (isBookFile) {
                        val extMatch = Regex("(?i)(.*\\.(?:zip|fb2|epub|pdf))").find(fileName)
                        if (extMatch != null) {
                            fileName = extMatch.groupValues[1]
                        }
                    }

                    if (seenUrls.add(fullUrl)) {
                        logger.info { "Adding file link: $fullUrl (name: $fileName)" }
                        fileLinks.add(FileLink(
                            url = fullUrl,
                            fileName = fileName,
                            type = "4pda"
                        ))
                    }
                }
            }

            // Ссылки на внешние хранилища
            searchScope.select("a[href*='drive.google.com'], a[href*='disk.yandex'], a[href*='dropbox.com']").forEach { link ->
                val href = link.attr("href").trim()
                val fileName = link.text().trim()
                if (href.isNotEmpty() && seenUrls.add(href)) {
                    val type = when {
                        href.contains("drive.google.com") -> "google_drive"
                        href.contains("disk.yandex") -> "yandex_disk"
                        href.contains("dropbox.com") -> "dropbox"
                        else -> "external"
                    }
                    fileLinks.add(FileLink(
                        url = href,
                        fileName = fileName.ifEmpty { "book.fb2.zip" },
                        type = type
                    ))
                }
            }

            logger.info { "Parsed post: $topicTitle, found ${fileLinks.size} file links" }
            logger.info { "PostParseResult: downloads=$downloads, originalPostUrl=$postUrl, uploader=$authorName" }

            return PostParseResult(
                success = true,
                topicTitle = topicTitle,
                authorName = authorName,
                authorId = authorId,
                downloads = downloads,
                fileLinks = fileLinks,
                originalPostUrl = postUrl,
                uploader = authorName
            )

        } catch (e: Exception) {
            logger.error(e) { "Failed to parse forum post" }
            return PostParseResult(
                success = false,
                error = "Ошибка парсинга: ${e.message}"
            )
        }
    }

    /**
     * Создание нового поста/темы на форуме
     */
    suspend fun createForumPost(forumId: Int, title: String, content: String): PublishResult {
        try {
            if (!isLoggedIn()) {
                return PublishResult(false, "Необходима авторизация")
            }

            logger.info { "Creating forum post in forum $forumId: $title" }

            // Получаем страницу создания темы для извлечения auth_key
            val newTopicUrl = "$FORUM_URL/index.php?act=Post&CODE=00&f=$forumId"
            val pageRequest = Request.Builder()
                .url(newTopicUrl)
                .build()

            val pageHtml = client.newCall(pageRequest).execute().use { readResponseHtml(it) }

            val authKey = extractAuthKey(pageHtml)
            if (authKey == null) {
                logger.warn { "Failed to extract auth_key from new topic page" }
                return PublishResult(false, "Не удалось получить auth_key")
            }

            // Отправляем форму создания темы
            val formBody = FormBody.Builder()
                .add("act", "Post")
                .add("CODE", "01")
                .add("f", forumId.toString())
                .add("auth_key", authKey)
                .add("TopicTitle", title)
                .add("Post", content)
                .add("enablesig", "yes")
                .add("enableemo", "yes")
                .build()

            val postRequest = Request.Builder()
                .url("$FORUM_URL/index.php?act=Post&CODE=01")
                .post(formBody)
                .build()

            val (isSuccessful, responseBody) = client.newCall(postRequest).execute().use { postResponse ->
                postResponse.isSuccessful to readResponseHtml(postResponse)
            }

            // Проверяем успешность публикации
            val success = isSuccessful && !responseBody.contains("error", ignoreCase = true)

            return if (success) {
                logger.info { "Successfully created forum post: $title" }
                PublishResult(true, "Тема успешно создана")
            } else {
                logger.warn { "Failed to create forum post: $title" }
                PublishResult(false, "Ошибка при создании темы")
            }

        } catch (e: Exception) {
            logger.error(e) { "Failed to create forum post" }
            return PublishResult(false, "Ошибка публикации: ${e.message}")
        }
    }

    private fun String.urlEncode(): String {
        return java.net.URLEncoder.encode(this, "UTF-8")
    }

    /**
     * Загрузка файла на 4PDA через HTTP API (как в Android версии)
     */
    suspend fun uploadFile(fileName: String, base64Data: String, index: Int): UploadFileResult {
        try {
            logger.info { "Uploading file: $fileName, index: $index" }

            if (!isLoggedIn()) {
                return UploadFileResult(false, null, "Необходима авторизация")
            }

            // Проверяем cookies (без секретных значений)
            val cookies = authManager.getCookies("4pda.to")
            logger.info { "Cookies for upload: ${cookies.map { it.name }}" }

            // Декодируем base64
            val fileBytes = java.util.Base64.getDecoder().decode(base64Data)
            val fileSize = fileBytes.size.toLong()

            // Вычисляем MD5
            val md5 = java.security.MessageDigest.getInstance("MD5")
                .digest(fileBytes)
                .joinToString("") { "%02x".format(it) }

            logger.info { "File: $fileName, Size: $fileSize bytes, MD5: $md5" }

            // Определяем allowExt в зависимости от index
            val allowExt = if (index == 1) {
                "jpg,jpeg,gif,png,webp"
            } else {
                "fb2,epub,djvu,zip,rar,doc,docx,rtf,txt,pdf,r00,r01,r02,r03,r04,r05,r06,r07,r08,r09,r10,r11,r12,r13,r14,r15,r16,r17,r18,r19,z00,z01,z02,z03,z04,z05,z06,z07,z08,z09,z10,z11,z12,z13,z14,z15,z16,z17,z18,z19"
            }

            // Шаг 1: Проверка файла (code=check)
            logger.debug { "Step 1: Checking file (code=check)" }
            val checkBody = FormBody.Builder()
                .add("code", "check")
                .add("index", index.toString())
                .add("name", fileName)
                .add("size", fileSize.toString())
                .add("md5", md5)
                .add("allowExt", allowExt)
                .build()

            val checkRequest = Request.Builder()
                .url("https://4pda.to/forum/index.php?act=attach&code=check")
                .post(checkBody)
                .addHeader("User-Agent", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")
                .build()

            client.newCall(checkRequest).execute().use { checkResponse ->
                val checkResponseBody = checkResponse.body?.string() ?: ""
                logger.info { "Check response code: ${checkResponse.code}" }
                if (!checkResponse.isSuccessful) {
                    return UploadFileResult(false, null, "Ошибка проверки файла: ${checkResponse.code}")
                }
                if (checkResponseBody.contains("error", ignoreCase = true)) {
                    logger.warn { "Check response reported error: ${checkResponseBody.take(200)}" }
                }
            }

            // Шаг 2: Загрузка бинарного файла (code=upload)
            logger.debug { "Step 2: Uploading binary file (code=upload)" }
            val uploadBody = MultipartBody.Builder()
                .setType(MultipartBody.FORM)
                .addFormDataPart("code", "upload")
                .addFormDataPart("index", index.toString())
                .addFormDataPart("allowExt", allowExt)
                .addFormDataPart(
                    "FILE_UPLOAD",
                    fileName,
                    fileBytes.toRequestBody("application/octet-stream".toMediaType())
                )
                .build()

            val uploadRequest = Request.Builder()
                .url("https://4pda.to/forum/index.php?act=attach&code=upload")
                .post(uploadBody)
                .addHeader("User-Agent", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")
                .build()

            val uploadResponseBody = client.newCall(uploadRequest).execute().use { uploadResponse ->
                val bodyStr = uploadResponse.body?.string() ?: ""
                logger.info { "Upload response code: ${uploadResponse.code}" }
                if (!uploadResponse.isSuccessful) {
                    return UploadFileResult(false, null, "Ошибка загрузки файла: ${uploadResponse.code}")
                }
                bodyStr
            }

            // Извлекаем file ID из ответа (4PDA возвращает числовой ID)
            val fileId = uploadResponseBody.trim()
            if (fileId.isEmpty() || !fileId.all { it.isDigit() }) {
                logger.warn { "Unexpected upload response for $fileName: ${fileId.take(200)}" }
                return UploadFileResult(false, null, "Сервер отклонил загрузку: ${fileId.take(200)}")
            }

            logger.info { "File uploaded successfully: $fileName, fileId: $fileId" }
            return UploadFileResult(true, fileId, "Файл загружен успешно")

        } catch (e: Exception) {
            logger.error(e) { "Failed to upload file: $fileName" }
            return UploadFileResult(false, null, "Ошибка загрузки: ${e.message}")
        }
    }

    /**
     * Скачивание файла с 4PDA с cookies авторизации
     */
    suspend fun downloadFile(url: String): DownloadFileResult {
        try {
            logger.info { "Downloading file from: $url" }

            return downloadFileWithRetry(url, referer = "$FORUM_URL/index.php", retries = 2)

        } catch (e: Exception) {
            logger.error(e) { "Failed to download file: $url" }
            return DownloadFileResult(false, null, null, "Ошибка скачивания: ${e.message}")
        }
    }

    private fun downloadFileWithRetry(url: String, referer: String, retries: Int): DownloadFileResult {
        logger.info { "Download attempt for: $url (retries left: $retries)" }

        val request = Request.Builder()
            .url(url)
            .addHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .addHeader("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
            .addHeader("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7")
            .addHeader("Referer", referer)
            .addHeader("Sec-Fetch-Dest", "document")
            .addHeader("Sec-Fetch-Mode", "navigate")
            .addHeader("Sec-Fetch-Site", "same-origin")
            .addHeader("Sec-Fetch-User", "?1")
            .addHeader("Upgrade-Insecure-Requests", "1")
            .build()

        val (statusCode, isSuccessful, contentType, contentDisposition, fileBytes) = client.newCall(request).execute().use { response ->
            val bytes = response.body?.bytes()
            DownloadHttpResult(
                code = response.code,
                isSuccessful = response.isSuccessful,
                contentType = response.header("Content-Type") ?: "",
                contentDisposition = response.header("Content-Disposition"),
                bytes = bytes
            )
        }

        if (!isSuccessful) {
            logger.error { "Download failed with status: $statusCode" }
            return DownloadFileResult(false, null, null, "HTTP $statusCode")
        }

        if (fileBytes == null) {
            return DownloadFileResult(false, null, null, "Empty response")
        }

        // Проверяем, не является ли ответ HTML-страницей вместо файла
        val isHtml = contentType.contains("text/html", ignoreCase = true)
        val headerStr = if (fileBytes.size > 50) String(fileBytes, 0, 50, Charsets.UTF_8).trim().lowercase() else ""
        val looksLikeHtml = headerStr.startsWith("<!doctype") || headerStr.startsWith("<html")

        if (isHtml || looksLikeHtml) {
            logger.warn { "Response is HTML instead of file! Content-Type: $contentType, size: ${fileBytes.size}" }

            if (retries > 0) {
                // Пытаемся извлечь реальную ссылку на скачивание из HTML
                val htmlContent = String(fileBytes, Charsets.UTF_8)
                val doc = Jsoup.parse(htmlContent)

                // Стратегия 1: ссылка на dl.4pda.to
                var downloadLink = doc.select("a[href*='dl.4pda.to']").firstOrNull()?.attr("abs:href")

                // Стратегия 2: ссылка с act=attach и code=
                if (downloadLink == null) {
                    downloadLink = doc.select("a[href*='act=attach']").firstOrNull()?.attr("abs:href")
                }

                // Стратегия 3: кнопка "Скачать"
                if (downloadLink == null) {
                    downloadLink = doc.select("a:containsOwn(Скачать), a:containsOwn(скачать), a:containsOwn(Download)").firstOrNull()?.attr("abs:href")
                }

                // Стратегия 4: meta refresh
                if (downloadLink == null) {
                    val metaRefresh = doc.select("meta[http-equiv=refresh]").firstOrNull()?.attr("content")
                    if (metaRefresh != null) {
                        val urlMatch = Regex("url=(.+)", RegexOption.IGNORE_CASE).find(metaRefresh)
                        downloadLink = urlMatch?.groupValues?.get(1)?.trim()
                    }
                }

                if (downloadLink != null && downloadLink != url) {
                    val fullUrl = when {
                        downloadLink.startsWith("//") -> "https:$downloadLink"
                        downloadLink.startsWith("/") -> "$BASE_URL$downloadLink"
                        else -> downloadLink
                    }
                    logger.info { "Found real download link in HTML: $fullUrl" }
                    return downloadFileWithRetry(fullUrl, referer = url, retries = retries - 1)
                }
            }

            val snippet = String(fileBytes, Charsets.UTF_8).take(500)
            logger.error { "HTML response and no download link found. Snippet: $snippet" }
            return DownloadFileResult(false, null, null, "HTTP Error 404. Ответ сервера: $snippet")
        }

        val fileBase64 = java.util.Base64.getEncoder().encodeToString(fileBytes)

        // Извлекаем имя файла из заголовков или URL
        val fileName = contentDisposition?.let { disposition ->
            val regex = Regex("filename=\"?([^\";]+)\"?")
            regex.find(disposition)?.groupValues?.get(1)?.trim()
        } ?: url.substringAfterLast('/').substringBefore('?')

        logger.info { "File downloaded successfully: $fileName, size: ${fileBytes.size} bytes" }
        return DownloadFileResult(true, fileBase64, fileName, "Файл скачан успешно")
    }

    private data class DownloadHttpResult(
        val code: Int,
        val isSuccessful: Boolean,
        val contentType: String,
        val contentDisposition: String?,
        val bytes: ByteArray?
    )
}

@Serializable
data class LoginResult(
    val success: Boolean,
    val message: String
)

@Serializable
data class SearchResult(
    val success: Boolean,
    val results: List<BookSearchResult>,
    val error: String? = null
)

@Serializable
data class BookSearchResult(
    val title: String,
    val url: String,
    val author: String,
    val date: String
)

@Serializable
data class UserInfo(
    val username: String,
    val isLoggedIn: Boolean
)

@Serializable
data class PostParseResult(
    val success: Boolean,
    val topicTitle: String = "",
    val authorName: String = "",
    val authorId: String = "",
    val downloads: Int = 0,
    val fileLinks: List<FileLink> = emptyList(),
    val error: String? = null,
    val originalPostUrl: String = "",
    val uploader: String = ""
)

@Serializable
data class FileLink(
    val url: String,
    val fileName: String,
    val type: String // "4pda", "google_drive", "yandex_disk", "dropbox", "external"
)

@Serializable
data class PublishResult(
    val success: Boolean,
    val message: String
)

@Serializable
data class UploadFileResult(
    val success: Boolean,
    val fileId: String?,
    val message: String
)

@Serializable
data class DownloadFileResult(
    val success: Boolean,
    val fileBase64: String?,
    val fileName: String?,
    val error: String?
)
