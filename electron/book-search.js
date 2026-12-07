const { BrowserWindow, session, shell } = require('electron');

const SEARCH_PARTITION = 'persist:book-search';
const SEARCH_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
  'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

const FALLBACK_DOMAINS = {
  annas: ['annas-archive.gs', 'annas-archive.se', 'annas-archive.org', 'annas-archive.gd'],
  zlib: ['z-library.gy', 'z-lib.sk', 'z-lib.fm', 'ru.z-lib.fm', 'z-lib.org', 'z-library.sk', 'z-lib.is']
};

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeOrigin(value, fallbackScheme = 'https:') {
  const raw = String(value || '').trim();
  if (!raw) throw new Error('Не указан адрес библиотеки');
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `${fallbackScheme}//${raw}`);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Поддерживаются только HTTP и HTTPS');
  return url.origin;
}

function uniqueOrigins(primary, fallbacks, fallbackScheme = 'https:') {
  const values = [primary, ...(fallbacks || [])];
  const result = [];
  for (const value of values) {
    try {
      const origin = normalizeOrigin(value, fallbackScheme);
      if (!result.includes(origin)) result.push(origin);
    } catch (_) {}
  }
  return result;
}

function searchUrls(siteId, query, domain) {
  const encoded = encodeURIComponent(query);
  if (siteId === 'flibusta') {
    const origin = normalizeOrigin(domain, 'http:');
    return [`${origin}/booksearch?ask=${encoded}&chb=1`];
  }
  if (siteId === 'annas') {
    return uniqueOrigins(domain, FALLBACK_DOMAINS.annas).map(origin => `${origin}/search?q=${encoded}`);
  }
  if (siteId === 'zlib') {
    return uniqueOrigins(domain, FALLBACK_DOMAINS.zlib).map(origin => `${origin}/s/${encoded}`);
  }
  if (siteId === 'librain') {
    const origin = normalizeOrigin(domain);
    return [`${origin}/search?q=${encoded}`];
  }
  throw new Error(`Неизвестный источник: ${siteId}`);
}

function parserScript(siteId) {
  const common = `
    const absolute = value => {
      try { return new URL(value, location.href).href; } catch (_) { return ''; }
    };
    const clean = value => String(value || '').replace(/\\s+/g, ' ').trim();
    const take = (items, limit = 30) => Array.from(items).slice(0, limit);
  `;

  if (siteId === 'flibusta') {
    return `(() => { ${common}
      const seen = new Set();
      const results = [];
      for (const row of document.querySelectorAll('#main ul li, ul li')) {
        const book = row.querySelector('a[href*="/b/"]');
        const match = book && book.getAttribute('href')?.match(/\\/b\\/(\\d+)/);
        if (!match) continue;
        const pageUrl = new URL('/b/' + match[1], location.origin).href;
        if (seen.has(pageUrl)) continue;
        const title = clean(book.textContent);
        if (!title) continue;
        seen.add(pageUrl);
        const author = clean(row.querySelector('a[href*="/a/"]')?.textContent);
        results.push({ title, author, pageUrl, formats: [
          { label: 'FB2', url: pageUrl + '/fb2' },
          { label: 'EPUB', url: pageUrl + '/epub' }
        ]});
        if (results.length >= 30) break;
      }
      return results;
    })()`;
  }

  if (siteId === 'annas') {
    return `(() => { ${common}
      const seen = new Set();
      const results = [];
      for (const link of document.querySelectorAll('a[href*="/md5/"]')) {
        const match = link.getAttribute('href')?.match(/\\/md5\\/([a-f0-9]{32})/i);
        if (!match) continue;
        const pageUrl = new URL('/md5/' + match[1], location.origin).href;
        if (seen.has(pageUrl)) continue;
        const title = clean(link.textContent).split('  ')[0];
        if (title.length < 2) continue;
        seen.add(pageUrl);
        const parent = link.parentElement;
        const author = clean(parent?.querySelector('a[href*="/search?q="]')?.textContent);
        const format = (clean(parent?.textContent).match(/\\b(pdf|epub|fb2|mobi|djvu|azw3|txt)\\b/i)?.[1] || '').toUpperCase();
        results.push({ title, author, pageUrl, formatBadge: format, formats: [] });
        if (results.length >= 30) break;
      }
      return results;
    })()`;
  }

  if (siteId === 'zlib') {
    return `(() => { ${common}
      const bodyText = clean(document.body?.innerText);
      if (/On your request nothing has been found|По вашему запросу ничего не найдено/i.test(bodyText)) return [];
      const seen = new Set();
      const results = [];
      const cards = document.querySelectorAll('z-bookcard, .book-card, .book-item, article');
      for (const card of cards) {
        const href = card.getAttribute('href') || card.querySelector('a[href]')?.getAttribute('href');
        const pageUrl = absolute(href);
        if (!pageUrl || seen.has(pageUrl)) continue;
        const title = clean(card.querySelector('[slot="title"], h3, h2, [class*="title"]')?.textContent || card.textContent);
        if (title.length < 2) continue;
        seen.add(pageUrl);
        const author = clean(card.querySelector('[slot="author"], .authors, .author, [class*="author"]')?.textContent).replace(/;/g, ',');
        const downloadUrl = absolute(card.getAttribute('download'));
        const formats = [];
        if (downloadUrl) formats.push({ label: 'Скачать', url: downloadUrl });
        results.push({ title, author, pageUrl, formats });
        if (results.length >= 30) break;
      }
      return results;
    })()`;
  }

  return `(() => { ${common}
    const seen = new Set();
    const results = [];
    for (const card of document.querySelectorAll('.search-results-list .card')) {
      const link = card.querySelector('p.fw-bold a, a.fw-bold');
      const pageUrl = absolute(link?.getAttribute('href'));
      const title = clean(link?.textContent);
      if (!pageUrl || !title || seen.has(pageUrl)) continue;
      seen.add(pageUrl);
      const author = clean(card.querySelector('p.text-muted.small, .text-muted')?.textContent);
      results.push({ title, author, pageUrl, formats: [] });
      if (results.length >= 30) break;
    }
    return results;
  })()`;
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:0*39|x0*27);/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function absoluteUrl(value, baseUrl) {
  try { return new URL(String(value || '').replace(/\\?"/g, '').trim(), baseUrl).href; } catch (_) { return ''; }
}

function parseLibrainHtml(html, baseUrl) {
  const results = [];
  const seen = new Set();
  const cardPattern = /<p\s+class=["'][^"']*fw-bold[^"']*["'][^>]*>[\s\S]*?<a\s+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<p\s+class=["'][^"']*text-muted[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi;
  for (const match of html.matchAll(cardPattern)) {
    const pageUrl = absoluteUrl(match[1], baseUrl);
    const title = decodeEntities(match[2]);
    const author = decodeEntities(match[3]).replace(/^\s*[-–—]\s*/, '');
    if (!pageUrl || !title || seen.has(pageUrl)) continue;
    seen.add(pageUrl);
    results.push({ title, author, pageUrl, formats: [] });
    if (results.length >= 30) break;
  }
  return results;
}

function parseZlibHtml(html, baseUrl) {
  if (/On your request nothing has been found|По вашему запросу ничего не найдено/i.test(decodeEntities(html))) {
    return [];
  }
  const results = [];
  const seen = new Set();
  const cardPattern = /<z-bookcard\b([^>]*)>([\s\S]*?)<\/z-bookcard>/gi;
  for (const match of html.matchAll(cardPattern)) {
    const attributes = match[1];
    const body = match[2];
    const href = attributes.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const download = attributes.match(/\bdownload=["']([^"']+)["']/i)?.[1];
    const pageUrl = absoluteUrl(href, baseUrl);
    const title = decodeEntities(body.match(/<[^>]*\bslot=["']title["'][^>]*>([\s\S]*?)<\/[^>]+>/i)?.[1]);
    const author = decodeEntities(body.match(/<[^>]*\bslot=["']author["'][^>]*>([\s\S]*?)<\/[^>]+>/i)?.[1]).replace(/;/g, ',');
    if (!pageUrl || title.length < 2 || seen.has(pageUrl)) continue;
    seen.add(pageUrl);
    const formats = [];
    const downloadUrl = absoluteUrl(download, baseUrl);
    if (downloadUrl) formats.push({ label: 'Скачать', url: downloadUrl });
    results.push({ title, author, pageUrl, formats });
    if (results.length >= 30) break;
  }
  return results;
}

async function fetchHtmlDirect(url, timeoutMs, fetchFn = fetch) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': SEARCH_USER_AGENT,
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'ru-RU,ru;q=0.9,en;q=0.7'
      }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    if (html.length < 500) throw new Error('Пустой ответ сервера');
    return { html, finalUrl: response.url || url };
  } finally {
    clearTimeout(timeout);
  }
}

class BookSearchService {
  constructor() {
    this.activeWindows = new Set();
  }

  stopAll() {
    for (const win of this.activeWindows) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.activeWindows.clear();
  }

  async search(siteId, query, domain) {
    const cleanQuery = String(query || '').trim();
    if (!cleanQuery) throw new Error('Введите название книги или автора');

    const urls = searchUrls(siteId, cleanQuery, domain);
    const deadline = Date.now() + (siteId === 'zlib' ? 35000 : 20000);
    let lastError = null;
    for (const url of urls) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 1000) break;
      try {
        if (siteId === 'librain' || siteId === 'zlib') {
          try {
            const direct = await this.searchDirectUrl(siteId, url, Math.min(7000, remainingMs));
            if (direct.results.length || direct.definitive) return direct.results;
          } catch (error) {
            lastError = error;
          }
        }

        const afterDirectMs = deadline - Date.now();
        if (afterDirectMs < 1000) break;
        const perDomainMs = siteId === 'zlib' ? Math.min(8000, afterDirectMs) : afterDirectMs;
        const results = await this.searchUrl(siteId, url, perDomainMs);
        if (results.length || siteId === 'flibusta' || siteId === 'librain') return results;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) {
      const source = siteId === 'zlib' ? 'Z-Library' : siteId === 'librain' ? 'Librain' : siteId;
      throw new Error(`${source} временно недоступен. Проверьте домен в настройках поиска или повторите позже.`);
    }
    return [];
  }

  async searchDirectUrl(siteId, url, timeoutMs) {
    const sessionFetch = (u, opts) => this.getSession().fetch(u, opts);
    const { html, finalUrl } = await fetchHtmlDirect(url, timeoutMs, sessionFetch);
    if (siteId === 'librain') {
      const results = parseLibrainHtml(html, finalUrl);
      const definitive = /Результаты поиска|search-results-list|По вашему запросу ничего не найдено/i.test(html);
      return { results, definitive };
    }

    if (siteId === 'zlib') {
      const definitive = /On your request nothing has been found|По вашему запросу ничего не найдено/i.test(decodeEntities(html));
      const results = definitive ? [] : parseZlibHtml(html, finalUrl);
      return { results, definitive };
    }

    return { results: [], definitive: false };
  }

  async searchUrl(siteId, url, timeoutMs) {
    const win = new BrowserWindow({
      show: false,
      width: 1100,
      height: 850,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: SEARCH_PARTITION
      }
    });
    this.activeWindows.add(win);
    try {
      let navigationError = null;
      let domSeen = false;
      const startedAt = Date.now();
      const minimumWaitMs = siteId === 'zlib' ? 4500 : 700;

      win.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
        // ERR_ABORTED is expected while a site redirects to another page.
        if (isMainFrame && code !== -3) {
          navigationError = new Error(`${description || 'Ошибка загрузки'} (${code}) ${failedUrl || url}`);
        }
      });

      // Some sites keep analytics or anti-bot requests alive after the useful DOM
      // is ready. Poll the DOM instead of waiting for the load event forever.
      win.loadURL(url, { userAgent: SEARCH_USER_AGENT }).catch(error => {
        navigationError = error;
      });

      while (Date.now() - startedAt < timeoutMs) {
        await delay(350);
        if (win.isDestroyed()) throw new Error('Поиск остановлен');

        try {
          const snapshotPromise = win.webContents.executeJavaScript(`(() => {
            const parsed = ${parserScript(siteId)};
            const text = String(document.body?.innerText || '');
            return {
              ready: document.readyState === 'interactive' || document.readyState === 'complete',
              bodyLength: document.body?.innerHTML?.length || 0,
              noResults: /On your request nothing has been found|По вашему запросу ничего не найдено/i.test(text),
              results: Array.isArray(parsed) ? parsed : []
            };
          })()`, true).catch(() => null);
          const snapshot = await Promise.race([
            snapshotPromise,
            delay(900).then(() => null)
          ]);

          if (!snapshot) continue;

          if (snapshot?.bodyLength > 0) domSeen = true;
          if (snapshot?.results?.length) return snapshot.results;
          if (snapshot?.noResults) return [];

          const elapsed = Date.now() - startedAt;
          if (siteId !== 'zlib' && snapshot?.ready && elapsed >= minimumWaitMs) return [];
          if (siteId === 'zlib' && snapshot?.ready && domSeen && elapsed >= minimumWaitMs) return [];
        } catch (_) {
          // A redirect replaces the JavaScript context; retry on the new page.
        }

        if (navigationError && !domSeen && Date.now() - startedAt > 1500) throw navigationError;
      }

      if (navigationError) throw navigationError;
      throw new Error('Превышено время ожидания ответа');
    } finally {
      this.activeWindows.delete(win);
      if (!win.isDestroyed()) win.destroy();
    }
  }

  openPage(url, parent) {
    const target = new URL(url);
    if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Недопустимая ссылка');
    const win = new BrowserWindow({
      width: 1200,
      height: 850,
      parent,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: SEARCH_PARTITION
      }
    });
    win.loadURL(target.href, { userAgent: SEARCH_USER_AGENT });
    return true;
  }

  async openZlibAccess(configuredDomain, parent) {
    const origins = uniqueOrigins(configuredDomain, [
      'z-lib.sk',
      'z-library.gy',
      'z-lib.fm',
      'ru.z-lib.fm',
      'z-lib.org',
      'z-library.sk',
      'z-lib.is'
    ]);
    const win = new BrowserWindow({
      width: 1200,
      height: 850,
      parent,
      show: true,
      title: 'Доступ к Z-Library',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        partition: SEARCH_PARTITION
      }
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });

    const loadingHtml = encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:#0f172a;color:#e2e8f0;font:16px system-ui;display:grid;place-items:center;height:100vh}
      div{text-align:center}b{display:block;font-size:22px;margin-bottom:12px}.spin{font-size:34px;animation:r 1s linear infinite}@keyframes r{to{transform:rotate(360deg)}}
    </style><div><span class="spin">◌</span><b>Подбираем доступное зеркало Z-Library</b><span>Пустые и недоступные адреса будут пропущены автоматически.</span></div>`);
    await win.loadURL(`data:text/html;charset=utf-8,${loadingHtml}`);

    for (const origin of origins) {
      if (win.isDestroyed()) return { success: false, canceled: true };
      let navigationFinished = false;
      let navigationFailed = false;
      const navigationPromise = win.loadURL(origin, { userAgent: SEARCH_USER_AGENT })
        .then(() => { navigationFinished = true; })
        .catch(() => { navigationFailed = true; });

      const startedAt = Date.now();
      while (!win.isDestroyed() && Date.now() - startedAt < 6500) {
        await delay(450);
        try {
          const snapshot = await Promise.race([
            win.webContents.executeJavaScript(`(() => ({
              href: location.href,
              title: document.title || '',
              textLength: (document.body?.innerText || '').trim().length,
              htmlLength: (document.body?.innerHTML || '').length
            }))()`, true).catch(() => null),
            delay(800).then(() => null)
          ]);
          if (snapshot && /^https?:/i.test(snapshot.href) &&
              (snapshot.textLength > 60 || snapshot.htmlLength > 1200)) {
            return { success: true, url: snapshot.href };
          }
        } catch (_) {}
        if (navigationFailed) break;
        if (navigationFinished && Date.now() - startedAt > 1800) break;
      }

      if (!win.isDestroyed()) {
        win.webContents.stop();
        await Promise.race([navigationPromise, delay(700)]);
        await delay(150);
      }
    }

    if (win.isDestroyed()) return { success: false, canceled: true };
    const fallbackUrl = 'https://go-to-library.sk/';
    const errorHtml = encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:#0f172a;color:#e2e8f0;font:16px system-ui;display:grid;place-items:center;height:100vh}
      div{max-width:620px;text-align:center;padding:30px}h2{color:#f8fafc}p{color:#94a3b8;line-height:1.6}
      a{display:inline-block;margin-top:14px;padding:12px 20px;border-radius:10px;background:#6366f1;color:white;text-decoration:none;font-weight:700}
    </style><div><h2>Z-Library не открылась внутри приложения</h2><p>Доступ к зеркалам ограничен сетью или защитой сайта. Откройте страницу доступа в обычном браузере, затем укажите рабочий адрес в настройках поиска.</p><a href="${fallbackUrl}" target="_blank">Открыть во внешнем браузере</a></div>`);
    win.webContents.stop();
    await delay(200);
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${errorHtml}`);
    } catch (_) {
      win.webContents.stop();
      await delay(250);
      await win.loadURL(`data:text/html;charset=utf-8,${errorHtml}`);
    }
    return { success: false, externalUrl: fallbackUrl };
  }

  getSession() {
    return session.fromPartition(SEARCH_PARTITION);
  }
}

module.exports = {
  BookSearchService,
  SEARCH_USER_AGENT,
  parseLibrainHtml,
  parseZlibHtml,
  fetchHtmlDirect
};
