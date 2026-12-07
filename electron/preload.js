const { contextBridge, ipcRenderer } = require('electron');

let stagedFiles = [];

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  return response.json();
}

function parseHeaders(headersJson) {
  if (!headersJson) return {};
  if (typeof headersJson === 'object') return headersJson;
  try { return JSON.parse(headersJson); } catch (_) { return {}; }
}

async function nativeHttp(url, method, body, headersJson, proxy = {}) {
  const result = await ipcRenderer.invoke('translator-http-request', {
    url,
    method,
    body,
    headers: parseHeaders(headersJson),
    proxy
  });
  if (!result.success) throw new Error(result.error || 'Сетевая ошибка');
  return result.text;
}

const androidBridge = {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  log: message => console.log('[Bookstore]', message),
  showToast: message => console.log('[Bookstore]', message),
  openTranslator: (fileBase64, fileName) =>
    ipcRenderer.invoke('load-translator', fileBase64 ? { fileBase64, fileName } : null),
  consumePendingTranslatorFile: () => ipcRenderer.invoke('consume-pending-translator-file'),
  openSearchTab: initialQuery => ipcRenderer.invoke('load-search', initialQuery || ''),
  openParser: () => ipcRenderer.invoke('load-parser'),
  goBack: () => ipcRenderer.invoke('load-parser'),

  saveFile: (base64Data, fileName, mimeType) =>
    ipcRenderer.invoke('save-base64-file', fileName, base64Data, mimeType),

  getAuthState: async () => {
    try { return await requestJson('http://127.0.0.1:8080/api/auth-status'); }
    catch (_) { return { isLoggedIn: false, username: '' }; }
  },

  logoutFromForum: () => ipcRenderer.invoke('logout-4pda'),

  parseForumPost: async url => {
    try {
      return await requestJson('http://127.0.0.1:8080/api/parse-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
    } catch (error) {
      return { success: false, error: error.message };
    }
  },

  copyToClipboard: text => ipcRenderer.invoke('copy-to-clipboard', text),

  stageBookFile: (fileName, base64Data, mimeType) => {
    stagedFiles.push({ fileName, base64Data, mimeType });
    return ipcRenderer.invoke('stage-book-file', fileName, base64Data, mimeType);
  },
  getStagedFiles: () => stagedFiles.slice(),
  clearStagedFiles: () => {
    stagedFiles = [];
    return ipcRenderer.invoke('clear-staged-files');
  },

  sendBookDataToForum: jsonData => {
    const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
    return ipcRenderer.invoke('publish-to-forum', data);
  },
  sendBBCodeToForumWithTitle: () => undefined,
  sendBBCodeToForum: () => undefined,
  openForumUrl: url => ipcRenderer.invoke('open-forum-url', url),
  returnToForum: () => ipcRenderer.invoke('show-forum-view'),
  returnToParser: () => ipcRenderer.invoke('load-parser'),

  searchOnForum: async query => {
    try {
      return await requestJson('http://127.0.0.1:8080/api/search-4pda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query })
      });
    } catch (error) {
      return { success: false, error: error.message, results: [] };
    }
  },

  downloadFile: (url, fileName) => ipcRenderer.invoke('download-file', url, fileName),
  saveSetting: (key, value) => localStorage.setItem(`setting_${key}`, value),
  getSetting: (key, defaultValue) => localStorage.getItem(`setting_${key}`) ?? defaultValue,

  nativeRequest: (url, method, body, headersJson) =>
    nativeHttp(url, method, body, headersJson),
  nativeRequestWithProxy: (url, method, body, headersJson, callbackId, proxyType, proxyHost, proxyPort) =>
    nativeHttp(url, method, body, headersJson, {
      type: proxyType,
      host: proxyHost,
      port: Number(proxyPort) || 0
    }),
  doGeminiAuth: () => ipcRenderer.invoke('open-external-url', 'https://aistudio.google.com/app/apikey'),
  setKeepScreenOn: () => undefined,
  vibrate: () => undefined
};

const electronApi = {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  saveFile: (defaultPath, content) => ipcRenderer.invoke('save-file', defaultPath, content),
  saveBase64File: (fileName, content, mimeType) => ipcRenderer.invoke('save-base64-file', fileName, content, mimeType),
  loadTranslator: (fileBase64, fileName) =>
    ipcRenderer.invoke('load-translator', fileBase64 ? { fileBase64, fileName } : null),
  consumePendingTranslatorFile: () => ipcRenderer.invoke('consume-pending-translator-file'),
  loadSearch: initialQuery => ipcRenderer.invoke('load-search', initialQuery || ''),
  loadParser: () => ipcRenderer.invoke('load-parser'),
  openLoginWindow: () => ipcRenderer.invoke('open-login-window'),
  openForumWindow: bookData => ipcRenderer.invoke('open-forum-window', bookData),
  publishToForum: bookData => ipcRenderer.invoke('publish-to-forum', bookData),
  stageBookFile: (fileName, base64Data, mimeType) => androidBridge.stageBookFile(fileName, base64Data, mimeType),
  getStagedFiles: () => stagedFiles.slice(),
  clearStagedFiles: () => androidBridge.clearStagedFiles(),
  parseBook: filePath => ipcRenderer.invoke('parse-book', filePath),
  search4pda: query => ipcRenderer.invoke('search-4pda', query),
  parsePost: url => ipcRenderer.invoke('parse-post', url),
  parseForumPost: url => ipcRenderer.invoke('parse-post', url),
  getAuthStatus: () => ipcRenderer.invoke('get-auth-status'),
  logout4pda: () => ipcRenderer.invoke('logout-4pda'),
  downloadFile: (url, fileName) => ipcRenderer.invoke('download-file', url, fileName),
  nativeRequest: (url, method, body, headers, proxy) => nativeHttp(url, method, body, headers, proxy),
  onLoginSuccess: callback => {
    ipcRenderer.removeAllListeners('login-success');
    ipcRenderer.on('login-success', () => callback());
  },
  onPublishProgress: callback => {
    ipcRenderer.removeAllListeners('publish-progress');
    ipcRenderer.on('publish-progress', (event, message) => callback(message));
  },
  onPublishError: callback => {
    ipcRenderer.removeAllListeners('publish-error');
    ipcRenderer.on('publish-error', (event, message) => callback(message));
  },
  onTopicCreated: callback => {
    ipcRenderer.removeAllListeners('topic-created');
    ipcRenderer.on('topic-created', (event, url) => callback(url));
  }
};

const searchBridge = {
  getInitialQuery: () => ipcRenderer.sendSync('get-search-query'),
  returnToParser: () => ipcRenderer.invoke('load-parser'),
  searchOnSite: (siteId, query, domain) => ipcRenderer.invoke('search-books-on-site', siteId, query, domain),
  stopSearch: () => ipcRenderer.invoke('stop-book-search'),
  downloadFile: (url, label, fileName) => ipcRenderer.invoke('download-search-book', url, fileName),
  openInBrowser: url => ipcRenderer.invoke('open-book-search-url', url),
  openZlibAccess: domain => ipcRenderer.invoke('open-zlib-access', domain),
  getDomains: () => ipcRenderer.sendSync('get-search-domains'),
  setDomains: json => ipcRenderer.sendSync('set-search-domains', json)
};

contextBridge.exposeInMainWorld('AndroidBridge', androidBridge);
contextBridge.exposeInMainWorld('Android', androidBridge);
contextBridge.exposeInMainWorld('electronAPI', electronApi);
contextBridge.exposeInMainWorld('api', electronApi);
contextBridge.exposeInMainWorld('SearchBridge', searchBridge);
