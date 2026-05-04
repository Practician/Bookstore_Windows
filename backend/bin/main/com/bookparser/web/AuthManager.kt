package com.bookparser.web

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import java.util.concurrent.ConcurrentHashMap

/**
 * JVM версия AuthManager для работы с 4PDA
 * Использует OkHttp CookieJar вместо Android CookieManager
 */
class AuthManager {

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()

    val cookieJar = object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            val host = url.host
            // Объединяем с существующими cookies вместо перезаписи
            val existingCookies = cookieStore[host]?.toMutableList() ?: mutableListOf()
            val cookieMap = existingCookies.associateBy { it.name }.toMutableMap()

            // Добавляем или обновляем cookies
            cookies.forEach { newCookie ->
                cookieMap[newCookie.name] = newCookie
            }

            cookieStore[host] = cookieMap.values.toMutableList()
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val host = url.host
            val currentTime = System.currentTimeMillis()
            return cookieStore[host]?.filter { it.expiresAt > currentTime } ?: emptyList()
        }
    }

    fun getCookies(domain: String = "4pda.to"): List<Cookie> {
        val currentTime = System.currentTimeMillis()
        return cookieStore[domain]?.filter { it.expiresAt > currentTime } ?: emptyList()
    }

    fun getCookiesString(domain: String = "4pda.to"): String {
        return getCookies(domain).joinToString("; ") { "${it.name}=${it.value}" }
    }

    fun isLoggedIn(domain: String = "4pda.to"): Boolean {
        val cookies = getCookies(domain)
        return cookies.any { it.name == "session_id" || it.name == "member_id" }
    }

    fun clearCookies() {
        cookieStore.clear()
    }

    fun setCookies(domain: String, cookies: List<Cookie>) {
        cookieStore[domain] = cookies.toMutableList()
    }

    fun setCookiesFromString(cookieString: String, domain: String = "4pda.to") {
        val newCookies = cookieString.split("; ").mapNotNull { cookiePair ->
            val parts = cookiePair.split("=", limit = 2)
            if (parts.size == 2) {
                Cookie.Builder()
                    .name(parts[0].trim())
                    .value(parts[1].trim())
                    .domain(domain)
                    .path("/")
                    .expiresAt(System.currentTimeMillis() + 365L * 24 * 60 * 60 * 1000) // 1 год
                    .build()
            } else null
        }

        // Объединяем с существующими cookies (не перезаписываем)
        val existingCookies = cookieStore[domain]?.toMutableList() ?: mutableListOf()
        val cookieMap = existingCookies.associateBy { it.name }.toMutableMap()

        // Добавляем или обновляем cookies
        newCookies.forEach { newCookie ->
            cookieMap[newCookie.name] = newCookie
        }

        cookieStore[domain] = cookieMap.values.toMutableList()
    }
}
