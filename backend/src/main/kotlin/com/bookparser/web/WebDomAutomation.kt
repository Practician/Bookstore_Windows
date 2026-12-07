package com.bookparser.web

import kotlinx.serialization.Serializable
import com.bookparser.app.parser.GenreMapping

@Serializable
data class BookMetadata(
    val title: String,
    val authors: List<String>,
    val genres: List<String>,
    val annotation: String? = null,
    val series: String? = null,
    val seriesBooks: String? = null,
    val authorInfo: String? = null,
    val downloads: Int? = null,
    val originalPostUrl: String? = null,
    val uploader: String? = null,
    val uploaderId: String? = null,
    val publishYear: String? = null,
    val publisher: String? = null,
    val format: String? = null,
    val language: String? = null,
    val quality: String? = null,
    val pages: String? = null,
    val webLink: String? = null,
    val enableSmilies: Boolean = false,
    val enableSignature: Boolean = true,
    val enableEmailNotification: Boolean = false,
    val topicTitle: String? = null
)

@Serializable
data class PublishBookRequest(
    val metadata: BookMetadata,
    val bbcode: String,
    val coverFiles: List<FileData>? = null,
    val bookFiles: List<FileData>? = null
)

@Serializable
data class FileData(
    val name: String,
    val data: String, // base64
    val mime: String
)

/**
 * Генератор JavaScript кода для автоматического заполнения формы 4PDA
 */
object WebDomAutomation {

    /**
     * Генерирует JavaScript код для заполнения формы создания темы на 4PDA
     */
    fun generateFillFormScript(metadata: BookMetadata, authKey: String): String {
        val genreValues = metadata.genres.take(3).mapNotNull {
            GenreMapping.genreToValue[it]
        }

        return """
            (function() {
                var log = [];
                try {
                    // 4PDA forum template fields use name="forum-template-field-N-f218-t0"
                    var FIELD_SUFFIX = '-f218-t0';
                    
                    function setField(index, v) {
                        var name = 'forum-template-field-' + index + FIELD_SUFFIX;
                        var el = document.querySelector('[name="' + name + '"]');
                        if (!el) {
                            // Fallback: try by ID
                            el = document.getElementById(name);
                        }
                        if (!el) {
                            // Fallback: try bracketed name
                            el = document.querySelector('[name="forum-template-field[' + index + ']"]');
                        }
                        if (!el) {
                            // Deep fallback: generic suffix
                            el = document.querySelector('[name="forum-template-field-' + index + '"]');
                        }
                        
                        if (el) {
                            el.value = v;
                            el.dispatchEvent(new Event('input', { bubbles: true }));
                            el.dispatchEvent(new Event('change', { bubbles: true }));
                            log.push('OK:field-' + index + '=[' + v.substring(0, 50) + ']');
                        } else {
                            log.push('MISS:field-' + index);
                        }
                    }

                    // Field 0: Автор(ы)
                    setField(0, '${metadata.authors.joinToString(", ").escapeJs()}');
                    // Field 1: Название книги
                    setField(1, '${metadata.title.escapeJs()}');
                    // Field 2: Выкладываемые книги серии
                    setField(2, '${metadata.seriesBooks?.escapeJs() ?: ""}');

                    // Field 3: Жанр книги (checkboxes)
                    var selectedGenres = ${genreValues.joinToString(",", "[", "]") { genre: String -> "\"$genre\"" }};
                    var genreName = 'forum-template-field-3' + FIELD_SUFFIX;
                    var genreCbs = document.querySelectorAll('input[name="' + genreName + '"]');
                    if (genreCbs.length === 0) {
                        // Fallback: try bracketed format
                        genreCbs = document.querySelectorAll('input[name="forum-template-field[3][]"]');
                    }
                    var matched = 0;
                    genreCbs.forEach(function(cb) {
                        var shouldCheck = selectedGenres.includes(cb.value);
                        if (shouldCheck) matched++;
                        cb.checked = shouldCheck;
                        cb.dispatchEvent(new Event('change', { bubbles: true }));
                    });
                    log.push('genres:' + matched + '/' + selectedGenres.length + ',cbs_found:' + genreCbs.length);

                    // Field 4: Год издания
                    setField(4, '${metadata.publishYear?.escapeJs() ?: ""}');

                    // Field 6: Аннотация (uses rich text editor ed-1)
                    var annotText = '${metadata.annotation?.escapeJs() ?: ""}';
                    if (annotText) {
                        // Try the editor's hidden textarea first
                        var edTa = document.getElementById('ed-1_textarea')
                            || document.querySelector('textarea[name="forum-template-field-6' + FIELD_SUFFIX + '"]');
                        if (edTa) {
                            edTa.value = annotText;
                            edTa.dispatchEvent(new Event('input', { bubbles: true }));
                            edTa.dispatchEvent(new Event('change', { bubbles: true }));
                            log.push('OK:annot_textarea');
                        }
                        // Also try to fill the iframe body (visual editor)
                        var edIfr = document.getElementById('ed-1_ifr');
                        if (edIfr) {
                            try {
                                var body = edIfr.contentDocument ? edIfr.contentDocument.body : null;
                                if (body) {
                                    body.innerHTML = annotText
                                        .replace(/&/g, '&amp;')
                                        .replace(/</g, '&lt;')
                                        .replace(/>/g, '&gt;')
                                        .replace(/\n/g, '<br>');
                                    log.push('OK:annot_iframe');
                                }
                            } catch(e) {
                                log.push('annot_iframe_err:' + e.message);
                            }
                        }
                        if (!edTa && !edIfr) {
                            setField(6, annotText);
                        }
                    }

                    // Topic Title (outside the template, actual post title)
                    var topicTitleText = '${metadata.topicTitle?.escapeJs() ?: ""}';
                    if (topicTitleText) {
                        var titleInput = document.querySelector('input[name="title"]') || 
                                         document.querySelector('input[name="Title"]') ||
                                         document.querySelector('input[name="TopicTitle"]');
                        if (titleInput) {
                            titleInput.value = topicTitleText;
                            titleInput.dispatchEvent(new Event('input', { bubbles: true }));
                            titleInput.dispatchEvent(new Event('change', { bubbles: true }));
                            log.push('OK:topicTitle');
                        } else {
                            log.push('MISS:topicTitle');
                        }
                    }

                    // Field 7: Информация об авторе
                    setField(7, '${metadata.authorInfo?.escapeJs() ?: ""}');

                    // Field 11: Серия книг
                    setField(11, '${metadata.series?.escapeJs() ?: ""}');

                    // Field 13: Число предыдущих скачиваний
                    setField(13, '${metadata.downloads ?: ""}');
                    // Field 14: Ссылка на оригинальный пост
                    setField(14, '${metadata.originalPostUrl?.escapeJs() ?: ""}');
                    // Field 15: Автор релиза
                    setField(15, '${metadata.uploader?.escapeJs() ?: ""}');

                    function setCheckbox(name, checked) {
                        var cb = document.querySelector('input[name="' + name + '"]');
                        if (cb) {
                            cb.checked = checked;
                            cb.dispatchEvent(new Event('change', { bubbles: true }));
                            log.push('CB:' + name + '=' + checked);
                        } else {
                            log.push('CB_MISS:' + name);
                        }
                    }
                    setCheckbox('enableemo', ${metadata.enableSmilies});
                    setCheckbox('enablesig', ${metadata.enableSignature});
                    setCheckbox('enableemail', ${metadata.enableEmailNotification});

                    return 'SUCCESS|' + log.join(';');
                } catch (e) {
                    return 'ERROR:' + e.message + '|' + log.join(';');
                }
            })();
        """.trimIndent()
    }

    /**
     * Генерирует JavaScript код для вставки BB-кода в поле поста
     */
    fun generateFillBbCodeScript(bbCode: String): String {
        val escaped = bbCode.escapeJs()
        return """
            (function() {
                var log = [];
                var text = '$escaped';

                // Вариант 1: textarea с именем Post/post
                var ta = document.querySelector('textarea[name="Post"]')
                    || document.querySelector('textarea[name="post"]')
                    || document.getElementById('ed-0')
                    || document.getElementById('ed-1');

                if (ta) {
                    ta.value = text;
                    ta.dispatchEvent(new Event('input', { bubbles: true }));
                    ta.dispatchEvent(new Event('change', { bubbles: true }));
                    try { if (typeof updateRTE === 'function') updateRTE(ta.id); } catch(e) {}
                    log.push('textarea:' + ta.name + '/' + ta.id);
                }

                // Вариант 2: TinyMCE iframe
                var ifr = document.getElementById('ed-0_ifr')
                    || document.getElementById('ed-1_ifr');
                if (!ifr) {
                    var form = document.querySelector('form[name="REPLIER"]') || document.querySelector('form');
                    if (form) {
                        ifr = form.querySelector('iframe');
                    }
                }
                if (ifr) {
                    try {
                        var body = ifr.contentDocument ? ifr.contentDocument.body : null;
                        if (body) {
                            body.innerHTML = text
                                .replace(/&/g, '&amp;')
                                .replace(/</g, '&lt;')
                                .replace(/>/g, '&gt;')
                                .replace(/\n/g, '<br>');
                            log.push('iframe:' + (ifr.id || 'no-id'));
                        }
                    } catch(e) {
                        log.push('iframe_error:' + e.message);
                    }
                }

                // Вариант 3: contenteditable div
                var ce = document.querySelector('[contenteditable="true"]:not([class*="template"])');
                if (ce) {
                    ce.innerText = text;
                    ce.dispatchEvent(new Event('input', { bubbles: true }));
                    log.push('contenteditable:' + ce.id);
                }

                // Вариант 4: создаём скрытую textarea если ничего не нашли
                if (log.length === 0) {
                    var form = document.querySelector('form[name="REPLIER"]') || document.querySelector('form');
                    if (form) {
                        var newTa = document.createElement('textarea');
                        newTa.name = 'Post';
                        newTa.style.display = 'none';
                        newTa.value = text;
                        form.appendChild(newTa);
                        log.push('created_hidden_textarea');
                    }
                }

                if (log.length === 0) {
                    return 'NOT_FOUND';
                }

                return 'OK|' + log.join(';');
            })();
        """.trimIndent()
    }

    /**
     * Генерирует JavaScript код для загрузки файла через DataTransfer API
     */
    fun generateAttachFileScript(
        base64Data: String,
        fileName: String,
        mimeType: String,
        inputIndex: Int = 0,
        dispatchChange: Boolean = true
    ): String {
        val escapedFileName = fileName.escapeJs()
        val escapedMimeType = mimeType.escapeJs()

        // Разбиваем base64 на чанки для избежания лимитов
        val chunkSize = 500_000
        val chunks = base64Data.chunked(chunkSize)

        val chunksJs = chunks.joinToString("\n") { chunk ->
            val escaped = chunk.replace("\\", "\\\\").replace("'", "\\'")
            "window.__uploadBase64 += '$escaped';"
        }

        return """
            (function() {
                try {
                    window.__uploadBase64 = '';
                    $chunksJs

                    var b64 = window.__uploadBase64;
                    if (!b64) return 'ERROR:no_base64_data';

                    var raw = atob(b64);
                    var bytes = new Uint8Array(raw.length);
                    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
                    // Принудительно очищаем тип для ZIP, так как некоторые браузеры/сайты ложно срабатывают на алерты
                    var finalMime = '$escapedMimeType';
                    if (finalMime.includes('zip')) finalMime = '';
                    
                    var file = new File([bytes], '$escapedFileName', {type: finalMime});
                    window.__uploadBase64 = null;

                    var fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
                    if (fileInputs.length === 0) return 'ERROR:no_file_inputs_found';

                    // Используем inputIndex напрямую для выбора поля
                    var fileInput = fileInputs[$inputIndex];
                    if (!fileInput) {
                        return 'ERROR:file_input_at_index_${inputIndex}_not_found,total_inputs:' + fileInputs.length;
                    }

                    console.log('DEBUG: Attaching to field at index $inputIndex:', fileInput.name, 'id:', fileInput.id, 'accept:', fileInput.getAttribute('accept'));

                    fileInput.multiple = true;

                    var dt = new DataTransfer();
                    if (fileInput.files && fileInput.files.length > 0) {
                        for (var i = 0; i < fileInput.files.length; i++) {
                            dt.items.add(fileInput.files[i]);
                        }
                    }
                    dt.items.add(file);

                    fileInput.files = dt.files;

                    if ($dispatchChange) {
                        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
                    }

                    return 'SUCCESS:' + fileInput.name + ':' + fileInput.files.length;
                } catch(e) {
                    return 'ERROR:' + e.message;
                }
            })();
        """.trimIndent()
    }

    /**
     * Генерирует JavaScript для проверки готовности формы
     */
    fun generateCheckFormReadyScript(): String {
        return """
            (function() {
                var field0 = document.getElementById('forum-template-field-0-f218-t0');
                if (field0) return true;
                var genericField0 = document.querySelector('[name^="forum-template-field"]');
                return !!genericField0;
            })();
        """.trimIndent()
    }

    /**
     * Генерирует JavaScript для извлечения auth_key
     */
    fun generateExtractAuthKeyScript(): String {
        return """
            (function() {
                var input = document.querySelector('input[name="auth_key"]');
                return input ? input.value : null;
            })();
        """.trimIndent()
    }

    private fun String.escapeJs(): String {
        return this.replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\"", "\\\"")
            .replace("</", "<\\/")
            .replace("\n", "\\n")
            .replace("\r", "")
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
    }
}
