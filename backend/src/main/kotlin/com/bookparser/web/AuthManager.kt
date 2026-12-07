package com.bookparser.web

import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import java.util.concurrent.ConcurrentHashMap

/**
 * JVM версия AuthManager для работы с 4PDA.
 * Поддерживает сопоставление поддоменов (например, куки 4pda.to для dl.4pda.to).
 */
class AuthManager {

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()

    private fun normalizeDomain(domain: String): String =
        domain.trim().lowercase().removePrefix(".")

    private fun domainMatches(host: String, cookieDomain: String): Boolean {
        val h = host.lowercase()
        val d = normalizeDomain(cookieDomain)
        return h == d || h.endsWith(".$d")
    }

    val cookieJar = object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            for (newCookie in cookies) {
                val key = normalizeDomain(newCookie.domain.ifBlank { url.host })
                cookieStore.compute(key) { _, existing ->
                    val map = (existing ?: mutableListOf()).associateBy { it.name }.toMutableMap()
                    map[newCookie.name] = newCookie
                    map.values.toMutableList()
                }
            }
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val host = url.host.lowercase()
            val now = System.currentTimeMillis()
            val merged = LinkedHashMap<String, Cookie>()
            for ((storedDomain, list) in cookieStore.entries) {
                if (domainMatches(host, storedDomain)) {
                    for (cookie in list) {
                        if (cookie.expiresAt > now) {
                            merged[cookie.name] = cookie
                        }
                    }
                }
            }
            return merged.values.toList()
        }
    }

    fun getCookies(domain: String = "4pda.to"): List<Cookie> {
        val host = normalizeDomain(domain)
        val now = System.currentTimeMillis()
        val merged = LinkedHashMap<String, Cookie>()
        for ((storedDomain, list) in cookieStore.entries) {
            if (domainMatches(host, storedDomain)) {
                for (cookie in list) {
                    if (cookie.expiresAt > now) {
                        merged[cookie.name] = cookie
                    }
                }
            }
        }
        return merged.values.toList()
    }

    fun getCookiesString(domain: String = "4pda.to"): String {
        return getCookies(domain).joinToString("; ") { "${it.name}=${it.value}" }
    }

    fun isLoggedIn(domain: String = "4pda.to"): Boolean {
        val cookies = getCookies(domain)
        return cookies.any {
            (it.name == "member_id" && it.value.isNotBlank() && it.value != "0") ||
                (it.name == "pass_hash" && it.value.isNotBlank()) ||
                (it.name == "session_id" && it.value.isNotBlank())
        }
    }

    fun clearCookies() {
        cookieStore.clear()
    }

    fun setCookies(domain: String, cookies: List<Cookie>) {
        cookieStore[normalizeDomain(domain)] = cookies.toMutableList()
    }

    fun setCookiesFromString(cookieString: String, domain: String = "4pda.to") {
        val normalized = normalizeDomain(domain)
        val newCookies = cookieString.split(";").mapNotNull { cookiePair ->
            val trimmed = cookiePair.trim()
            val parts = trimmed.split("=", limit = 2)
            if (parts.size == 2 && parts[0].isNotBlank()) {
                Cookie.Builder()
                    .name(parts[0].trim())
                    .value(parts[1].trim())
                    .domain(normalized)
                    .path("/")
                    .expiresAt(System.currentTimeMillis() + 365L * 24 * 60 * 60 * 1000)
                    .build()
            } else null
        }

        cookieStore.compute(normalized) { _, existing ->
            val map = (existing ?: mutableListOf()).associateBy { it.name }.toMutableMap()
            newCookies.forEach { map[it.name] = it }
            map.values.toMutableList()
        }
    }
}
