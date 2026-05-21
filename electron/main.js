const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let backendProcess;
let mainWindow;
let forumWindow;

// Создаем контекстное меню для копирования/вставки
app.on('browser-window-created', (event, window) => {
  window.webContents.on('context-menu', (e, params) => {
    const menu = Menu.buildFromTemplate([
      { label: 'Копировать', role: 'copy', enabled: params.editFlags.canCopy },
      { label: 'Вставить', role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Вырезать', role: 'cut', enabled: params.editFlags.canCut },
      { label: 'Выделить все', role: 'selectAll' },
      { type: 'separator' },
      { label: 'Исследовать элемент', click: () => window.webContents.inspectElement(params.x, params.y) }
    ]);
    menu.popup();
  });
});

// Запуск Kotlin backend на порту 8080
function startBackend() {
  const isDev = !app.isPackaged;
  const jarPath = isDev
    ? path.join(__dirname, '../backend/build/libs/bookstore-backend-1.0.1.jar')
    : path.join(process.resourcesPath, 'bookstore-backend-1.0.1.jar');

  // Путь к встроенной Java (для релиза используем JRE из папки jre внутри resources)
  const javaPath = isDev
    ? 'java'
    : path.join(process.resourcesPath, 'jre', 'bin', 'java.exe');

  console.log('Starting backend:', jarPath);
  console.log('Java path:', javaPath);

  if (!fs.existsSync(jarPath)) {
    console.error('Backend JAR not found:', jarPath);
    dialog.showErrorBox('Ошибка', 'Backend JAR файл не найден. Пожалуйста, соберите backend проект.');
    return;
  }

  if (!isDev && !fs.existsSync(javaPath)) {
    console.error('Embedded Java not found:', javaPath);
    dialog.showErrorBox(
      'Ошибка',
      `Java Runtime не найден во встроенных ресурсах приложения.\nОжидаемый путь:\n${javaPath}\n\nВозможно, антивирус удалил файл java.exe.`
    );
    return;
  }

  try {
    backendProcess = spawn(javaPath, ['-jar', jarPath, '--port=8080']);
  } catch (err) {
    console.error('Spawn error:', err);
    dialog.showErrorBox('Ошибка запуска', `Сбой при запуске Java: ${err.message}\nПуть: ${javaPath}`);
    return;
  }

  backendProcess.on('error', (err) => {
    console.error('Failed to start backend process:', err);
    dialog.showErrorBox('Ошибка процесса', `Не удалось запустить Java процесс:\n${err.message}\nПуть: ${javaPath}`);
  });

  backendProcess.stdout.on('data', (data) => {
    console.log(`Backend: ${data}`);
  });

  backendProcess.stderr.on('data', (data) => {
    console.error(`Backend error: ${data}`);
  });

  backendProcess.on('close', (code) => {
    console.log(`Backend process exited with code ${code}`);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false
    },
    backgroundColor: '#0f172a',
    icon: path.join(__dirname, 'renderer/assets/logo.png'),
    title: 'Bookstore'
  });

  mainWindow.loadFile('renderer/parser.html');

  // Отключаем кеш и DevTools только в режиме разработки
  if (!app.isPackaged) {
    mainWindow.webContents.session.clearCache();
    mainWindow.webContents.openDevTools();
  }

  // Меню для переключения между парсером и переводчиком
  mainWindow.webContents.on('did-finish-load', () => {
    console.log('Window loaded successfully');
  });
}

app.whenReady().then(() => {
  startBackend();

  // Подождать 2 секунды пока backend запустится
  setTimeout(() => {
    createWindow();
  }, 2000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('quit', () => {
  if (backendProcess) {
    console.log('Stopping backend process...');
    backendProcess.kill();
  }
});

// IPC Handlers
ipcMain.handle('select-files', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Книги', extensions: ['fb2', 'epub', 'pdf', 'zip'] },
      { name: 'Все файлы', extensions: ['*'] }
    ]
  });
  return result.filePaths;
});

ipcMain.handle('select-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory']
  });
  return result.filePaths[0];
});

ipcMain.handle('parse-book', async (event, filePath) => {
  try {
    const response = await fetch('http://127.0.0.1:8080/api/parse-book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath })
    });
    return await response.json();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('search-4pda', async (event, params) => {
  try {
    const body = typeof params === 'string' ? { query: params } : params;
    const response = await fetch('http://127.0.0.1:8080/api/search-4pda', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await response.json();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('parse-post', async (event, url) => {
  try {
    const response = await fetch('http://127.0.0.1:8080/api/parse-post', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    return await response.json();
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('get-auth-status', async () => {
  try {
    const response = await fetch('http://127.0.0.1:8080/api/auth-status');
    return await response.json();
  } catch (e) {
    return { isLoggedIn: false, username: '' };
  }
});

ipcMain.handle('logout-4pda', async () => {
  try {
    const response = await fetch('http://127.0.0.1:8080/api/logout-4pda', { method: 'POST' });
    return await response.json();
  } catch (e) {
    return { success: false, message: e.message };
  }
});

ipcMain.handle('save-file', async (event, defaultPath, content) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultPath,
    filters: [
      { name: 'Текст', extensions: ['txt'] },
      { name: 'BB-код', extensions: ['bb'] },
      { name: 'Все файлы', extensions: ['*'] }
    ]
  });

  if (!result.canceled && result.filePath) {
    fs.writeFileSync(result.filePath, content, 'utf-8');
    return result.filePath;
  }
  return null;
});

ipcMain.handle('load-translator', async () => {
  mainWindow.loadFile('renderer/translator.html');
  return true;
});

ipcMain.handle('load-parser', async () => {
  mainWindow.loadFile('renderer/parser.html');
  return true;
});

// Открыть окно авторизации 4PDA
ipcMain.handle('open-login-window', async () => {
  // Проверяем, что backend запущен
  try {
    const healthCheck = await fetch('http://127.0.0.1:8080/health');
    if (!healthCheck.ok) {
      console.error('❌ Backend is not responding');
      return false;
    }
    console.log('✅ Backend is running');
  } catch (e) {
    console.error('❌ Backend is not available:', e.message);
    dialog.showErrorBox('Ошибка', 'Backend не запущен. Перезапустите приложение.');
    return false;
  }

  const loginWindow = new BrowserWindow({
    width: 800,
    height: 600,
    parent: mainWindow,
    modal: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      partition: 'persist:4pda'
    },
    title: 'Вход на 4PDA'
  });

  // Set User-Agent to avoid being blocked by 4PDA or Cloudflare
  loginWindow.webContents.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

  console.log('🌐 Loading 4PDA login page...');
  loginWindow.loadURL('https://4pda.to/forum/index.php?act=login');

  let pollingActive = true;

  const checkAndSaveCookies = async () => {
    try {
      const cookies = await loginWindow.webContents.session.cookies.get({
        url: 'https://4pda.to',
        name: 'member_id'
      });

      if (cookies.length > 0) {
        console.log('✅ Login successful! member_id cookie found:', cookies[0].value);
        pollingActive = false;

        // Получаем все cookies
        const allCookies = await loginWindow.webContents.session.cookies.get({ url: 'https://4pda.to' });
        const cookieString = allCookies.map(c => `${c.name}=${c.value}`).join('; ');

        console.log('📦 Cookies found:', allCookies.length);
        console.log('🔑 Cookie names:', allCookies.map(c => c.name).join(', '));

        // Сохраняем cookies на backend
        try {
          console.log('💾 Saving cookies to backend...');
          const response = await fetch('http://127.0.0.1:8080/api/save-cookies', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cookies: cookieString })
          });

          if (response.ok) {
            const result = await response.json();
            console.log('✅ Cookies saved to backend successfully:', result);

            // Уведомляем главное окно
            mainWindow.webContents.send('login-success');

            // Закрываем окно
            setTimeout(() => {
              if (!loginWindow.isDestroyed()) {
                console.log('🚪 Closing login window');
                loginWindow.close();
              }
            }, 500);
          } else {
            const errorText = await response.text();
            console.error('❌ Failed to save cookies, status:', response.status, 'body:', errorText);
          }
        } catch (e) {
          console.error('❌ Error saving cookies to backend:', e.message);
          console.error('Stack:', e.stack);
        }
      }
    } catch (e) {
      console.error('❌ Error checking cookies:', e);
    }
  };

  // Проверяем cookies каждые 500ms пока окно открыто
  const pollingInterval = setInterval(async () => {
    if (!pollingActive || loginWindow.isDestroyed()) {
      clearInterval(pollingInterval);
      return;
    }
    console.log('🔄 Polling for cookies...');
    await checkAndSaveCookies();
  }, 500);

  // Проверяем при каждой навигации
  loginWindow.webContents.on('did-navigate', async (event, url) => {
    console.log('🧭 Navigated to:', url);
    await checkAndSaveCookies();
  });

  // Проверяем при загрузке страницы
  loginWindow.webContents.on('did-finish-load', async () => {
    const currentUrl = loginWindow.webContents.getURL();
    console.log('📄 Page loaded:', currentUrl);
    await checkAndSaveCookies();
  });

  // Останавливаем polling при закрытии окна
  loginWindow.on('closed', () => {
    pollingActive = false;
    clearInterval(pollingInterval);
  });

  return true;
});

// Глобальные переменные для публикации на форум
let stagedFiles = [];
let pendingBookData = null;

// Открыть окно форума для публикации
ipcMain.handle('open-forum-window', async (event, bookData) => {
  console.log('Opening forum window with book data:', bookData ? 'yes' : 'no');

  pendingBookData = bookData;

  if (forumWindow && !forumWindow.isDestroyed()) {
    forumWindow.focus();
    return true;
  }

  forumWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    parent: mainWindow,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      partition: 'persist:4pda'
    },
    title: 'Публикация на 4PDA'
  });

  // Set User-Agent to avoid being blocked by 4PDA or Cloudflare
  forumWindow.webContents.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

  // Загружаем cookies из backend перед открытием форума
  try {
    const response = await fetch('http://127.0.0.1:8080/api/auth-status');
    const authStatus = await response.json();

    if (!authStatus.isLoggedIn) {
      console.log('User not logged in, cannot open forum');
      if (forumWindow && !forumWindow.isDestroyed()) {
        forumWindow.close();
      }
      return false;
    }

    // Копируем cookies из главного окна в окно форума
    const mainCookies = await mainWindow.webContents.session.cookies.get({ url: 'https://4pda.to' });
    console.log('Copying', mainCookies.length, 'cookies to forum window');

    for (const cookie of mainCookies) {
      await forumWindow.webContents.session.cookies.set({
        url: 'https://4pda.to',
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        expirationDate: cookie.expirationDate
      });
    }
  } catch (e) {
    console.error('Error checking auth status:', e);
  }

  forumWindow.loadURL('https://4pda.to/forum/index.php?act=zfw&f=218');

  // Когда страница загрузилась, заполняем форму
  forumWindow.webContents.on('did-finish-load', async () => {
    console.log('Forum page loaded');

    if (pendingBookData) {
      console.log('Filling form with book data');
      await fillForumForm(forumWindow, pendingBookData);
    }
  });

  forumWindow.on('closed', () => {
    forumWindow = null;
    stagedFiles = [];
    pendingBookData = null;
  });

  forumWindow.webContents.on('did-navigate', (event, url) => {
    if (url.includes('showtopic=')) {
      console.log('Topic created! URL:', url);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('topic-created', url);
      }
    }
  });

  return true;
});

ipcMain.handle('publish-to-forum', async (event, bookData) => {
  const publishWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    parent: mainWindow,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      partition: 'persist:4pda'
    },
    title: 'Публикация на 4PDA'
  });

  console.log('🔄 Loading form for publish-to-forum in persist:4pda partition...');

  await fillPublishForm(publishWindow, bookData);
  publishWindow.loadURL('https://4pda.to/forum/index.php?act=zfw&f=218');

  publishWindow.webContents.on('did-navigate', (event, url) => {
    if (url.includes('showtopic=')) {
      console.log('Topic created! URL:', url);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('topic-created', url);
      }
    }
  });

  return true;
});


// Заполнить форму на форуме
async function fillForumForm(window, bookData) {
  try {
    const data = typeof bookData === 'string' ? JSON.parse(bookData) : bookData;

    // Заполняем BB-код если есть
    if (data.bbcode) {
      const bbcode = data.bbcode.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n');

      await window.webContents.executeJavaScript(`
        (function() {
          var text = '${bbcode}';

          // Ищем textarea для BB-кода
          var ta = document.querySelector('textarea[name="Post"]') ||
                   document.querySelector('textarea[name="post"]') ||
                   document.getElementById('ed-0') ||
                   document.getElementById('ed-1');

          if (ta) {
            ta.value = text;
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            ta.dispatchEvent(new Event('change', { bubbles: true }));
            console.log('BB-code filled in textarea');
          }

          // Пробуем заполнить TinyMCE iframe
          var ifr = document.getElementById('ed-0_ifr') || document.getElementById('ed-1_ifr');
          if (ifr && ifr.contentDocument) {
            ifr.contentDocument.body.innerHTML = text.replace(/\\n/g, '<br>');
            console.log('BB-code filled in iframe');
          }
        })();
      `);
    }

    // Заполняем заголовок если есть
    if (data.topicTitle) {
      const title = data.topicTitle.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

      await window.webContents.executeJavaScript(`
        (function() {
          var titleInput = document.querySelector('input[name="title"]') ||
                          document.querySelector('input[name="Title"]');
          if (titleInput) {
            titleInput.value = '${title}';
            titleInput.dispatchEvent(new Event('input', { bubbles: true }));
            console.log('Title filled');
          }
        })();
      `);
    }

    // Прикрепляем файлы если есть
    if (stagedFiles.length > 0) {
      console.log('Attaching', stagedFiles.length, 'files');

      for (let i = 0; i < stagedFiles.length; i++) {
        const file = stagedFiles[i];
        await attachFileToForum(window, file.base64Data, file.fileName, file.mimeType, i === stagedFiles.length - 1);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }

      stagedFiles = [];
    }

    console.log('Forum form filled successfully');
  } catch (e) {
    console.error('Error filling forum form:', e);
  }
}

// Прикрепить файл к форме форума
async function attachFileToForum(window, base64Data, fileName, mimeType, dispatchChange) {
  try {
    const escapedFileName = fileName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const escapedMimeType = mimeType.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

    // Инжектим base64 по частям
    const chunkSize = 500000;
    const chunks = [];
    for (let i = 0; i < base64Data.length; i += chunkSize) {
      chunks.push(base64Data.substring(i, i + chunkSize));
    }

    await window.webContents.executeJavaScript(`window.__uploadBase64 = '';`);

    for (const chunk of chunks) {
      const escapedChunk = chunk.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      await window.webContents.executeJavaScript(`window.__uploadBase64 += '${escapedChunk}';`);
    }

    // Создаем File и добавляем в input
    const result = await window.webContents.executeJavaScript(`
      (function() {
        try {
          var b64 = window.__uploadBase64;
          if (!b64) return 'ERROR:no_base64_data';

          var raw = atob(b64);
          var bytes = new Uint8Array(raw.length);
          for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          var file = new File([bytes], '${escapedFileName}', {type: '${escapedMimeType}'});
          window.__uploadBase64 = null;

          var fileInputs = document.querySelectorAll('input[type="file"]');
          if (fileInputs.length === 0) return 'ERROR:no_file_inputs_found';

          var fileInput = fileInputs[0];
          fileInput.multiple = true;

          var dt = new DataTransfer();
          if (fileInput.files && fileInput.files.length > 0) {
            for (var i = 0; i < fileInput.files.length; i++) {
              dt.items.add(fileInput.files[i]);
            }
          }
          dt.items.add(file);
          fileInput.files = dt.files;

          if (${dispatchChange}) {
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          }

          return 'SUCCESS:' + fileInput.files.length;
        } catch(e) {
          return 'ERROR:' + e.message;
        }
      })();
    `);

    console.log('File attach result:', result);
    return result.includes('SUCCESS');
  } catch (e) {
    console.error('Error attaching file:', e);
    return false;
  }
}

// Stage book file для последующей отправки
ipcMain.handle('stage-book-file', async (event, fileName, base64Data, mimeType) => {
  console.log('Staging file:', fileName);
  stagedFiles.push({ fileName, base64Data, mimeType });
  return true;
});

ipcMain.handle('clear-staged-files', async () => {
  console.log('Clearing staged files');
  stagedFiles = [];
  return true;
});

ipcMain.handle('download-file', async (event, url, fileName) => {
  return new Promise((resolve, reject) => {
    try {
      console.log('Downloading file via hidden BrowserWindow:', url);
      const { BrowserWindow, session } = require('electron');
      const pdaSession = session.fromPartition('persist:4pda');
      const fs = require('fs');
      const path = require('path');
      const os = require('os');

      let downloadTriggered = false;
      let retryCount = 0;
      const MAX_RETRIES = 3;
      let resolved = false;

      const cleanup = () => {
        if (!win.isDestroyed()) win.close();
        pdaSession.removeListener('will-download', downloadHandler);
      };

      const safeResolve = (val) => {
        if (!resolved) { resolved = true; resolve(val); cleanup(); }
      };
      const safeReject = (err) => {
        if (!resolved) { resolved = true; reject(err); cleanup(); }
      };

      // Создаем скрытое окно с правильным User-Agent
      const win = new BrowserWindow({
        show: false,
        webPreferences: {
          partition: 'persist:4pda'
        }
      });

      // Устанавливаем User-Agent как у обычного браузера
      win.webContents.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

      // Перехватываем начало скачивания
      const downloadHandler = (e, item, webContents) => {
        // Проверяем, что скачивание идет из нашего скрытого окна
        if (webContents.id !== win.webContents.id) return;
        
        downloadTriggered = true;
        console.log('Download triggered for:', item.getFilename());
        
        const tempPath = path.join(os.tmpdir(), '4pda_dl_' + Date.now() + '_' + item.getFilename());
        item.setSavePath(tempPath);

        item.once('done', (e, state) => {
          if (state === 'completed') {
            try {
              const buffer = fs.readFileSync(tempPath);
              try { fs.unlinkSync(tempPath); } catch(e) {} // Удаляем временный файл
              
              // Проверяем, не является ли скачанный файл HTML-страницей
              const header = buffer.slice(0, 100).toString('utf-8').trim().toLowerCase();
              if (header.startsWith('<!doctype') || header.startsWith('<html')) {
                console.warn('Downloaded file is actually HTML! Size:', buffer.length);
                const htmlContent = buffer.toString('utf-8');
                safeReject(new Error(`HTTP Error 404. Ответ сервера: ${htmlContent.substring(0, 500)}`));
                return;
              }

              const base64Data = buffer.toString('base64');
              console.log('Downloaded file size:', buffer.length, 'bytes');

              safeResolve({
                success: true,
                fileBase64: base64Data,
                fileName: fileName || item.getFilename()
              });
            } catch (err) {
              safeReject(new Error('Ошибка чтения скачанного файла: ' + err.message));
            }
          } else {
            safeReject(new Error('Скачивание прервано или не удалось: ' + state));
          }
        });
      };

      pdaSession.on('will-download', downloadHandler);

      // Если 4PDA возвращает HTML страницу (промежуточная страница скачивания)
      win.webContents.on('did-finish-load', async () => {
        if (downloadTriggered || resolved) return;

        try {
          const pageUrl = win.webContents.getURL();
          const pageTitle = await win.webContents.getTitle();
          console.log(`[download-file] Page loaded (retry ${retryCount}/${MAX_RETRIES}):`, pageUrl);
          console.log('[download-file] Page title:', pageTitle);

          // Ищем ссылку на скачивание на промежуточной странице 4PDA
          const downloadUrl = await win.webContents.executeJavaScript(`
            (() => {
              // Стратегия 1: Ищем прямые ссылки на dl.4pda.to
              const allLinks = Array.from(document.querySelectorAll('a[href]'));
              
              // dl.4pda.to — прямые ссылки на файлы
              let dlLink = allLinks.find(a => a.href.includes('dl.4pda.to'));
              if (dlLink) return dlLink.href;
              
              // Стратегия 2: Ищем ссылки с act=attach
              dlLink = allLinks.find(a => a.href.includes('act=attach') && a.href.includes('code='));
              if (dlLink) return dlLink.href;
              
              // Стратегия 3: Ищем кнопку/ссылку "Скачать"
              dlLink = allLinks.find(a => {
                const text = (a.innerText || a.textContent || '').toLowerCase().trim();
                return text.includes('скачать') || text.includes('download');
              });
              if (dlLink) return dlLink.href;
              
              // Стратегия 4: Ищем ссылки с расширениями файлов
              dlLink = allLinks.find(a => {
                const href = a.href.toLowerCase();
                return href.match(/\\.(fb2|epub|zip|pdf|djvu)(\\?|$)/i);
              });
              if (dlLink) return dlLink.href;
              
              // Стратегия 5: Ищем мета-редирект
              const metaRefresh = document.querySelector('meta[http-equiv="refresh"]');
              if (metaRefresh) {
                const content = metaRefresh.getAttribute('content') || '';
                const urlMatch = content.match(/url=(.+)/i);
                if (urlMatch) return urlMatch[1].trim();
              }
              
              // Стратегия 6: Ищем в onclick обработчиках
              const clickables = Array.from(document.querySelectorAll('[onclick]'));
              for (const el of clickables) {
                const onclick = el.getAttribute('onclick') || '';
                const urlMatch = onclick.match(/(?:location\\.href|window\\.open)\\s*[=(]\\s*['"]([^'"]+)['"]/);
                if (urlMatch && (urlMatch[1].includes('dl.') || urlMatch[1].includes('attach') || urlMatch[1].includes('.fb2') || urlMatch[1].includes('.zip'))) {
                  return urlMatch[1];
                }
              }
              
              // Стратегия 7: Ищем в JavaScript коде страницы
              const scripts = Array.from(document.querySelectorAll('script'));
              for (const script of scripts) {
                const text = script.textContent || '';
                const urlMatch = text.match(/(?:location\\.href|window\\.location|redirect)\\s*=\\s*['"]([^'"]*(?:dl\\.|attach|download)[^'"]*)['"]/i);
                if (urlMatch) return urlMatch[1];
              }
              
              return null;
            })()
          `);

          if (downloadUrl && downloadUrl !== pageUrl) {
            retryCount++;
            console.log(`[download-file] Found download link (attempt ${retryCount}):`, downloadUrl);
            
            // Формируем полный URL если нужно
            let fullUrl = downloadUrl;
            if (downloadUrl.startsWith('//')) {
              fullUrl = 'https:' + downloadUrl;
            } else if (downloadUrl.startsWith('/')) {
              fullUrl = 'https://4pda.to' + downloadUrl;
            }
            
            win.loadURL(fullUrl, {
              httpReferrer: pageUrl,
              userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
            });
            return;
          }

          // Если не нашли ссылку и ещё есть попытки — подождём и попробуем ещё раз
          if (retryCount < MAX_RETRIES) {
            retryCount++;
            console.log(`[download-file] No download link found, retrying (${retryCount}/${MAX_RETRIES})...`);
            
            // Подождем немного и перезагрузим страницу
            await new Promise(r => setTimeout(r, 2000));
            if (!resolved && !downloadTriggered && !win.isDestroyed()) {
              win.loadURL(url, {
                httpReferrer: 'https://4pda.to/forum/index.php',
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
              });
            }
            return;
          }

          // Все попытки исчерпаны
          const html = await win.webContents.executeJavaScript('document.documentElement.outerHTML');
          console.error('[download-file] All retries exhausted. HTML preview:', html.substring(0, 300));
          safeReject(new Error(`HTTP Error 404. Ответ сервера: ${html.substring(0, 500)}`));
        } catch (err) {
          console.error('[download-file] Error in did-finish-load handler:', err);
          safeReject(new Error('Скачивание не началось, сервер вернул HTML страницу: ' + err.message));
        }
      });

      // Обрабатываем навигационные ошибки
      win.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
        if (!downloadTriggered && !resolved) {
          console.error(`[download-file] Navigation failed: ${errorCode} ${errorDescription} for ${validatedURL}`);
          // Некоторые ошибки навигации нормальны (например, -3 = aborted из-за редиректа на скачивание)
          if (errorCode !== -3) {
            safeReject(new Error(`Ошибка загрузки страницы: ${errorDescription} (код ${errorCode})`));
          }
        }
      });

      // Загружаем URL с правильным реферером (эмулируем клик по ссылке на форуме)
      win.loadURL(url, {
        httpReferrer: 'https://4pda.to/forum/index.php',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      });

      // Таймаут безопасности
      setTimeout(() => {
        if (!downloadTriggered && !resolved) {
          safeReject(new Error('Таймаут скачивания файла (90 сек)'));
        }
      }, 90000);

    } catch (e) {
      console.error('Download error:', e);
      resolve({ success: false, error: e.message });
    }
  }).catch(e => {
    return { success: false, error: e.message };
  });
});

// === НОВЫЕ HANDLERS ДЛЯ СОВМЕСТИМОСТИ С ANDROID ===

// Открыть URL форума в отдельном окне
ipcMain.handle('open-forum-url', async (event, url) => {
  try {
    if (forumWindow && !forumWindow.isDestroyed()) {
      forumWindow.loadURL(url);
      forumWindow.focus();
      return true;
    }

    forumWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      parent: mainWindow,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        partition: 'persist:4pda'
      },
      title: '4PDA Forum'
    });

    // Копируем cookies из главного окна
    try {
      const mainCookies = await mainWindow.webContents.session.cookies.get({ url: 'https://4pda.to' });
      for (const cookie of mainCookies) {
        await forumWindow.webContents.session.cookies.set({
          url: 'https://4pda.to',
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path: cookie.path,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate
        });
      }
    } catch (e) {
      console.error('Error copying cookies:', e);
    }

    forumWindow.loadURL(url);

    forumWindow.on('closed', () => {
      forumWindow = null;
    });

    return true;
  } catch (e) {
    console.error('Error opening forum URL:', e);
    return false;
  }
});

// Показать окно форума
ipcMain.handle('show-forum-view', async () => {
  if (forumWindow && !forumWindow.isDestroyed()) {
    forumWindow.focus();
    return true;
  }
  return false;
});

// Вспомогательная функция: копирование cookies 4PDA в окно публикации
async function copyCookiesToWindow(targetWindow) {
  try {
    const mainCookies = await mainWindow.webContents.session.cookies.get({ url: 'https://4pda.to' });
    console.log('📦 Copying', mainCookies.length, 'cookies to publish window');
    console.log('🔑 Cookie names:', mainCookies.map(c => c.name).join(', '));

    for (const cookie of mainCookies) {
      try {
        await targetWindow.webContents.session.cookies.set({
          url: 'https://4pda.to',
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain || '.4pda.to',
          path: cookie.path || '/',
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate
        });
      } catch (e) {
        console.warn('Failed to copy cookie', cookie.name, ':', e.message);
      }
    }

    return mainCookies.length;
  } catch (e) {
    console.error('❌ Error copying cookies:', e);
    return 0;
  }
}

// Вспомогательная функция: заполнение формы публикации
async function fillPublishForm(publishWindow, bookData) {
  let formFilled = false;

  publishWindow.webContents.on('did-finish-load', async () => {
    if (formFilled) return;

    try {
      // Диагностика: какая страница загрузилась
      const pageUrl = publishWindow.webContents.getURL();
      const pageTitle = await publishWindow.webContents.executeJavaScript('document.title');
      console.log('📄 Publish window loaded:', pageUrl);
      console.log('📄 Page title:', pageTitle);

      // Ждем пока форма загрузится
      let formReady = false;
      for (let i = 0; i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        
        formReady = await publishWindow.webContents.executeJavaScript(`
          (function() {
            var f = document.getElementById('forum-template-field-0-f218-t0');
            if (f) return true;
            var g = document.querySelector('[name^="forum-template-field"]');
            return !!g;
          })()
        `);
        
        if (formReady) break;
      }

      if (!formReady) {
        // Дополнительная диагностика
        const diagInfo = await publishWindow.webContents.executeJavaScript(`
          (function() {
            var forms = Array.from(document.forms).map(f => ({ name: f.name, id: f.id }));
            var textareas = Array.from(document.querySelectorAll('textarea')).map(t => ({ name: t.name, id: t.id }));
            var inputs = Array.from(document.querySelectorAll('input')).map(i => ({ 
              type: i.type, 
              name: i.name, 
              id: i.id, 
              accept: i.getAttribute('accept') 
            }));
            var fileInputs = inputs.filter(i => i.type === 'file');
            var body = document.body ? document.body.innerText.substring(0, 300).replace(/\n/g, ' ') : 'no body';
            return JSON.stringify({
              url: window.location.href,
              forms: forms,
              textareas: textareas,
              fileInputs: fileInputs,
              bodySample: body
            });
          })()
        `);
        console.error('❌ Form not ready after 10 seconds. Page diagnostics:', diagInfo);
        mainWindow.webContents.send('publish-error', 'Форма не загрузилась или не соответствует шаблону. Проверьте окно публикации.');
        return;
      }

      console.log('✅ Form is ready, filling...');

      // Получаем скрипты заполнения формы от backend
      const response = await fetch('http://127.0.0.1:8080/api/generate-fill-form-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookData)
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error('Failed to generate fill form script: ' + response.status + ' ' + errText);
      }

      const scripts = await response.json();

      console.log('Scripts received from backend:', {
        hasExtractAuthKeyScript: !!scripts.extractAuthKeyScript,
        hasFillFormScript: !!scripts.fillFormScript,
        hasFillBbCodeScript: !!scripts.fillBbCodeScript,
        attachCoverScriptsCount: scripts.attachCoverScripts?.length || 0,
        attachBookScriptsCount: scripts.attachBookScripts?.length || 0
      });

      // Извлекаем auth_key
      const authKey = await publishWindow.webContents.executeJavaScript(scripts.extractAuthKeyScript);
      console.log('auth_key:', authKey ? 'found' : 'NOT FOUND');

      if (!authKey) {
        console.warn('⚠️ Warning: Failed to extract auth_key, form may still fill');
      }

      // Заполняем форму
      const fillResult = await publishWindow.webContents.executeJavaScript(scripts.fillFormScript);
      console.log('📝 Fill form result:', fillResult);

      // Загружаем обложки
      if (scripts.attachCoverScripts && scripts.attachCoverScripts.length > 0) {
        console.log('🖼 Attaching covers:', scripts.attachCoverScripts.length);
        mainWindow.webContents.send('publish-progress', 'Загружаю обложки...');

        for (let i = 0; i < scripts.attachCoverScripts.length; i++) {
          const coverResult = await publishWindow.webContents.executeJavaScript(scripts.attachCoverScripts[i]);
          console.log('Cover', i + 1, 'result:', coverResult);
          await new Promise(resolve => setTimeout(resolve, 800));
        }
      }

      // Загружаем книги
      if (scripts.attachBookScripts && scripts.attachBookScripts.length > 0) {
        console.log('📚 Attaching books:', scripts.attachBookScripts.length);
        mainWindow.webContents.send('publish-progress', 'Загружаю книги...');

        for (let i = 0; i < scripts.attachBookScripts.length; i++) {
          console.log('Executing book script', i + 1, 'of', scripts.attachBookScripts.length);
          const result = await publishWindow.webContents.executeJavaScript(scripts.attachBookScripts[i]);
          console.log('Book script result:', result);
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      } else {
        console.log('No book scripts to attach');
      }

      // Вставляем BB-код
      const bbResult = await publishWindow.webContents.executeJavaScript(scripts.fillBbCodeScript);
      console.log('📝 BB-code fill result:', bbResult);

      formFilled = true;
      mainWindow.webContents.send('publish-progress', 'Форма заполнена! Проверьте и отправьте.');
      console.log('✅ Form filled successfully');

    } catch (error) {
      console.error('❌ Error filling form:', error);
      mainWindow.webContents.send('publish-error', `Ошибка: ${error.message}`);
    }
  });
}

// Открыть окно публикации на 4PDA с автоматическим заполнением формы
ipcMain.handle('open-publish-window', async (event, bookData) => {
  const publishWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    parent: mainWindow,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      partition: 'persist:4pda'
    },
    title: 'Публикация на 4PDA'
  });

  // В этой конфигурации нам не нужно вручную копировать куки, 
  // так как сессия 'persist:4pda' сохраняется между окнами.
  console.log('🔄 Loading form in persist:4pda partition...');

  // Сначала вешаем обработчик, потом грузим URL
  await fillPublishForm(publishWindow, bookData);
  publishWindow.loadURL('https://4pda.to/forum/index.php?act=zfw&f=218');

  return true;
});

