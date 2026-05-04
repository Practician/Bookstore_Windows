# Bookstore Windows

Десктопное приложение для парсинга и публикации книг на форуме 4PDA.

## Структура проекта

```
Bookstore_Windows/
├── electron/                      # Electron приложение (UI)
│   ├── main.js                   # Main process
│   ├── preload.js                # Preload script (мосты)
│   ├── package.json              # Зависимости Electron
│   └── renderer/                 # Frontend
│       ├── parser.html           # Интерфейс парсера
│       ├── translator.html       # Интерфейс переводчика
│       └── assets/               # JS библиотеки и ресурсы
│           ├── jszip.min.js
│           ├── pdf.min.js
│           ├── pdf.worker.min.js
│           └── logo.png
│
└── backend/                       # Kotlin/JVM backend
    ├── build.gradle.kts          # Gradle конфигурация
    ├── settings.gradle.kts
    └── src/main/
        ├── kotlin/com/bookparser/
        │   ├── Server.kt         # Ktor HTTP сервер
        │   └── [27 Kotlin файлов из Android проекта]
        └── resources/
            └── logback.xml       # Конфигурация логирования
```

## Требования

- **Node.js** 18+ и npm
- **JDK** 17+
- **Gradle** 8+ (или использовать wrapper)

## Установка и запуск

### 1. Установить зависимости Electron

```bash
cd electron
npm install
```

### 2. Собрать Kotlin backend

```bash
cd ../backend
gradle jar
# или на Windows:
gradlew.bat jar
```

Результат: `backend/build/libs/backend.jar`

### 3. Запустить приложение в режиме разработки

```bash
cd ../electron
npm start
```

Приложение запустится и автоматически стартует backend на порту 8080.

## Сборка .exe

```bash
cd electron
npm run build
```

Результат: `electron/dist/Bookstore Setup 1.0.0.exe`

## Функциональность

### ✅ Реализовано
- Структура проекта
- Electron приложение с UI
- Ktor HTTP сервер (базовый)
- Мосты между Electron и Kotlin
- Файловые диалоги

### ⏳ В разработке
- Парсинг FB2 файлов (портирование Parser_FB2.kt)
- Парсинг EPUB файлов (портирование MetadataExtractor.kt)
- Парсинг PDF файлов
- AI перевод (портирование RuwikiAIClient.kt)
- Автоматизация 4PDA (портирование WebDomAutomation.kt)
- Генерация BB-кода

## API Endpoints

Backend предоставляет следующие endpoints:

- `GET /` - Статус сервера
- `GET /health` - Health check
- `POST /api/parse-book` - Парсинг книги
- `POST /api/translate` - AI перевод
- `POST /api/search-4pda` - Поиск на 4PDA
- `POST /api/parse-post` - Парсинг поста 4PDA
- `POST /api/publish-4pda` - Публикация на 4PDA

## Следующие шаги

1. Портировать `Parser_FB2.kt` для парсинга FB2 файлов
2. Портировать `MetadataExtractor.kt` для EPUB/PDF
3. Адаптировать HTML/JS код под Electron API
4. Протестировать парсинг книг
5. Портировать AI переводчик
6. Портировать автоматизацию 4PDA

## Разработка

### Запуск backend отдельно

```bash
cd backend
gradle run
# или
java -jar build/libs/backend.jar
```

Backend будет доступен на `http://localhost:8080`

### Отладка

- Electron DevTools откроются автоматически в режиме разработки
- Backend логи выводятся в консоль
- Для отладки Kotlin кода используйте IntelliJ IDEA

## Лицензия

MIT

---

**Дата создания**: 2026-04-14  
**Версия**: 1.0.0  
**Статус**: В разработке
