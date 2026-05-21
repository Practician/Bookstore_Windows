package com.bookparser.web

import kotlinx.serialization.Serializable

/**
 * Структурированные данные об авторе для поиска.
 * Соответствует MatchParams.authors из kxSearch.ts.
 */
@Serializable
data class AuthorParam(
    val lastName:   String = "",
    val firstName:  String = "",
    val middleName: String = ""
)
