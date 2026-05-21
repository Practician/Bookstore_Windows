const { contextBridge, ipcRenderer } = require('electron');

// Создаем AndroidBridge для совместимости с существующим кодом
contextBridge.exposeInMainWorld('AndroidBridge', {
  selectFiles: async () => {
    const files = await ipcRenderer.invoke('select-files');
    if (window.onFilesSelected) {
      window.onFilesSelected(files);
    }
    return files;
  },

  log: (msg) => {
    console.log('[Android Bridge]', msg);
  },

  showToast: (msg) => {
    console.log('[Toast]', msg);
  },

  openTranslator: () => {
    ipcRenderer.invoke('load-translator');
  },

  openParser: () => {
    ipcRenderer.invoke('load-parser');
  },

  saveFile: async (data, fileName, mimeType) => {
    try {
      const result = await ipcRenderer.invoke('save-file', fileName, data);
      console.log('[AndroidBridge] File saved:', fileName);
      return result;
    } catch (error) {
      console.error('[AndroidBridge] Save file error:', error);
      return null;
    }
  },

  getAuthState: async () => {
    try {
      const response = await fetch('http://127.0.0.1:8080/api/auth-status');
      return await response.json();
    } catch (error) {
      return { isLoggedIn: false, username: '' };
    }
  },

  logoutFromForum: async () => {
    try {
      const response = await fetch('http://127.0.0.1:8080/api/logout-4pda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const result = await response.json();
      if (window.onLogoutComplete) {
        window.onLogoutComplete(result);
      }
      return result;
    } catch (error) {
      return { success: false, message: error.message };
    }
  },

  parseForumPost: async (url) => {
    try {
      console.log('[AndroidBridge] parseForumPost called with URL:', url);
      const response = await fetch('http://127.0.0.1:8080/api/parse-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const result = await response.json();
      console.log('[AndroidBridge] parseForumPost result:', result);

      // Вызываем callback напрямую через dispatchEvent
      const event = new CustomEvent('postParsed', { detail: result });
      window.dispatchEvent(event);

      return result;
    } catch (error) {
      console.error('[AndroidBridge] parseForumPost error:', error);
      const errorResult = { success: false, error: error.message };

      const event = new CustomEvent('postParsed', { detail: errorResult });
      window.dispatchEvent(event);

      return errorResult;
    }
  },

  copyToClipboard: (text) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        console.log('[AndroidBridge] Copied to clipboard');
      }).catch(err => {
        console.error('[AndroidBridge] Copy failed:', err);
      });
    }
  },

  stageBookFile: (fileName, base64Data, mimeType) => {
    console.log('[AndroidBridge] Staging book file:', fileName);
    // Сохраняем локально в окне для формирования запроса публикации
    if (!window.stagedFiles) window.stagedFiles = [];
    window.stagedFiles.push({ fileName, base64Data, mimeType });

    ipcRenderer.invoke('stage-book-file', fileName, base64Data, mimeType);
  },

  getStagedFiles: () => {
    return window.stagedFiles || [];
  },

  clearStagedFiles: () => {
    window.stagedFiles = [];
    ipcRenderer.invoke('clear-staged-files');
  },

  sendBookDataToForum: (jsonData) => {
    console.log('[AndroidBridge] Sending book data to forum via publish-to-forum');
    const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
    ipcRenderer.invoke('publish-to-forum', data);
  },

  sendBBCodeToForumWithTitle: (bbCode, title) => {
    console.log('[AndroidBridge] Sending BB code with title:', title);
  },

  sendBBCodeToForum: (bbCode) => {
    console.log('[AndroidBridge] Sending BB code to forum');
  },

  // === НОВЫЕ МЕТОДЫ ДЛЯ СОВМЕСТИМОСТИ С ANDROID ===

  showToast: (message) => {
    console.log('[Toast]', message);
    // TODO: Можно добавить визуальное уведомление через HTML
  },

  loginToForum: async (username, password) => {
    try {
      const response = await fetch('http://127.0.0.1:8080/api/login-4pda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const result = await response.json();

      if (result.success && window.onAuthStateChanged) {
        window.onAuthStateChanged(true, username);
      }

      return result;
    } catch (error) {
      console.error('[AndroidBridge] Login error:', error);
      return { success: false, message: error.message };
    }
  },

  openForumUrl: (url) => {
    console.log('[AndroidBridge] Opening forum URL:', url);
    ipcRenderer.invoke('open-forum-url', url);
  },

  returnToForum: () => {
    console.log('[AndroidBridge] Returning to forum');
    ipcRenderer.invoke('show-forum-view');
  },

  returnToParser: () => {
    console.log('[AndroidBridge] Returning to parser');
    ipcRenderer.invoke('load-parser');
  },

  searchOnForum: async (query) => {
    try {
      console.log('[AndroidBridge] Searching on forum:', query);
      const response = await fetch('http://127.0.0.1:8080/api/search-4pda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query })
      });
      const result = await response.json();

      if (window.onSearchFinished) {
        window.onSearchFinished(result.results || []);
      }

      return result;
    } catch (error) {
      console.error('[AndroidBridge] Search error:', error);
      if (window.onSearchFinished) {
        window.onSearchFinished([]);
      }
      return { success: false, error: error.message };
    }
  },

  goBack: () => {
    console.log('[AndroidBridge] Going back');
    window.history.back();
  },

  // Методы для переводчика
  saveSetting: (key, value) => {
    try {
      localStorage.setItem(`setting_${key}`, value);
      console.log('[AndroidBridge] Setting saved:', key);
    } catch (error) {
      console.error('[AndroidBridge] Save setting error:', error);
    }
  },

  getSetting: (key, defaultVal) => {
    try {
      const value = localStorage.getItem(`setting_${key}`);
      if (value !== null) {
        return value;
      }

      // Дефолтные ключи как в Android
      if (key === 'google_pa_key') {
        return 'AIzaSy' + 'DLEeFI5OtFBwYBIoK_jj5m32rZK5CkCXA';
      }

      return defaultVal;
    } catch (error) {
      console.error('[AndroidBridge] Get setting error:', error);
      return defaultVal;
    }
  },

  nativeRequest: async (url, method, body, headersJson, callbackJsId) => {
    try {
      const headers = headersJson ? JSON.parse(headersJson) : {};

      const options = {
        method: method,
        headers: headers
      };

      if (method.toUpperCase() === 'POST' && body) {
        options.body = body;
      }

      const response = await fetch(url, options);
      const responseText = await response.text();

      if (response.ok) {
        const b64 = btoa(unescape(encodeURIComponent(responseText)));
        if (window.onNativeResponse) {
          window.onNativeResponse(callbackJsId, null, b64);
        }
      } else {
        const errorMsg = `HTTP ${response.status}: ${responseText}`;
        const b64Err = btoa(unescape(encodeURIComponent(errorMsg)));
        if (window.onNativeResponse) {
          window.onNativeResponse(callbackJsId, b64Err, null);
        }
      }
    } catch (error) {
      const b64Err = btoa(unescape(encodeURIComponent(error.message)));
      if (window.onNativeResponse) {
        window.onNativeResponse(callbackJsId, b64Err, null);
      }
    }
  },

  doGeminiAuth: () => {
    console.log('[AndroidBridge] Opening Gemini auth');
    window.open('https://aistudio.google.com/app/apikey', '_blank');
  },

  onAutoExtractedKey: (key) => {
    console.log('[AndroidBridge] Auto extracted key received');
    if (window.onGeminiKeyReceived) {
      window.onGeminiKeyReceived(key);
    }
  }
});

// Также создаем Android для совместимости
contextBridge.exposeInMainWorld('Android', {
  selectFiles: async () => {
    const files = await ipcRenderer.invoke('select-files');
    if (window.onFilesSelected) {
      window.onFilesSelected(files);
    }
    return files;
  },
  log: (msg) => console.log('[Android]', msg),
  showToast: (msg) => console.log('[Toast]', msg),
  openTranslator: () => ipcRenderer.invoke('load-translator'),
  openParser: () => ipcRenderer.invoke('load-parser'),
  saveFile: async (data, fileName, mimeType) => {
    try {
      return await ipcRenderer.invoke('save-file', fileName, data);
    } catch (error) {
      console.error('[Android] Save file error:', error);
      return null;
    }
  },

  getStagedFiles: () => {
    return window.stagedFiles || [];
  },

  clearStagedFiles: () => {
    window.stagedFiles = [];
    return ipcRenderer.invoke('clear-staged-files');
  }
});

// Оригинальный electronAPI для дополнительных функций
contextBridge.exposeInMainWorld('electronAPI', {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  saveFile: (defaultPath, content) => ipcRenderer.invoke('save-file', defaultPath, content),
  loadTranslator: () => ipcRenderer.invoke('load-translator'),
  loadParser: () => ipcRenderer.invoke('load-parser'),
  openLoginWindow: () => ipcRenderer.invoke('open-login-window'),
  openForumWindow: (bookData) => ipcRenderer.invoke('open-forum-window', bookData),
  publishToForum: (bookData) => ipcRenderer.invoke('publish-to-forum', bookData),
  stageBookFile: (fileName, base64Data, mimeType) => ipcRenderer.invoke('stage-book-file', fileName, base64Data, mimeType),
  getStagedFiles: () => window.stagedFiles || [],
  clearStagedFiles: () => { window.stagedFiles = []; return ipcRenderer.invoke('clear-staged-files'); },
  parseBook: (filePath) => ipcRenderer.invoke('parse-book', filePath),
  search4pda: (query) => ipcRenderer.invoke('search-4pda', query),
  parsePost: (url) => ipcRenderer.invoke('parse-post', url),
  getAuthStatus: () => ipcRenderer.invoke('get-auth-status'),
  logout4pda: () => ipcRenderer.invoke('logout-4pda'),
  downloadFile: (url, fileName) => ipcRenderer.invoke('download-file', url, fileName),
  onLoginSuccess: (callback) => ipcRenderer.on('login-success', () => callback()),
  onPublishProgress: (callback) => ipcRenderer.on('publish-progress', (event, message) => callback(message)),
  onPublishError: (callback) => ipcRenderer.on('publish-error', (event, message) => callback(message)),
  onTopicCreated: (callback) => ipcRenderer.on('topic-created', (event, url) => callback(url))
});

// Также добавляем api как алиас для electronAPI
contextBridge.exposeInMainWorld('api', {
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  saveFile: (defaultPath, content) => ipcRenderer.invoke('save-file', defaultPath, content),
  loadTranslator: () => ipcRenderer.invoke('load-translator'),
  loadParser: () => ipcRenderer.invoke('load-parser'),
  openLoginWindow: () => ipcRenderer.invoke('open-login-window'),
  openForumWindow: (bookData) => ipcRenderer.invoke('open-forum-window', bookData),
  publishToForum: (bookData) => ipcRenderer.invoke('publish-to-forum', bookData),
  stageBookFile: (fileName, base64Data, mimeType) => ipcRenderer.invoke('stage-book-file', fileName, base64Data, mimeType),
  getStagedFiles: () => window.stagedFiles || [],
  clearStagedFiles: () => { window.stagedFiles = []; return ipcRenderer.invoke('clear-staged-files'); },
  parseBook: (filePath) => ipcRenderer.invoke('parse-book', filePath),
  search4pda: (query) => ipcRenderer.invoke('search-4pda', query),
  parsePost: (url) => ipcRenderer.invoke('parse-post', url),
  getAuthStatus: () => ipcRenderer.invoke('get-auth-status'),
  logout4pda: () => ipcRenderer.invoke('logout-4pda'),
  downloadFile: (url, fileName) => ipcRenderer.invoke('download-file', url, fileName),
  onLoginSuccess: (callback) => ipcRenderer.on('login-success', () => callback()),
  onPublishProgress: (callback) => ipcRenderer.on('publish-progress', (event, message) => callback(message)),
  onPublishError: (callback) => ipcRenderer.on('publish-error', (event, message) => callback(message)),
  onTopicCreated: (callback) => ipcRenderer.on('topic-created', (event, url) => callback(url))
});

