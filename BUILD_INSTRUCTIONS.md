# Инструкция по сборке защищенного релиза

## Автоматическая сборка

```bash
node build-release.js
```

Скрипт автоматически:
1. Копирует исходники из `electron/`
2. Обфусцирует JavaScript файлы
3. Минифицирует HTML
4. Создает ASAR архив
5. Копирует актуальный backend JAR
6. Копирует Electron runtime
7. Создает готовый релиз в `release-protected/`

## Создание ZIP архива

```powershell
Compress-Archive -Path "release-protected\*" -DestinationPath "Bookstore-v1.0-Protected.zip" -Force
```

## Что защищено

- ✅ main.js - обфусцирован
- ✅ preload.js - обфусцирован  
- ✅ translator-functions.js - обфусцирован
- ✅ parser.html - минифицирован
- ✅ translator.html - минифицирован
- ✅ Все файлы упакованы в app.asar
- ✅ Backend скомпилирован в JAR

## Проверка актуальности backend

Перед сборкой убедитесь что backend JAR актуален:

```bash
# Проверить дату
dir backend\build\libs\bookstore-backend-1.0.0.jar

# Если нужно пересобрать backend
cd backend
gradle build
cd ..
```

## Структура релиза

```
release-protected/
├── Bookstore.exe           # Electron runtime
├── resources/
│   ├── app.asar           # Защищенный код приложения
│   └── bookstore-backend-1.0.0.jar  # Backend
├── locales/               # Локализации Chromium
├── *.dll                  # Библиотеки Electron
└── README.txt             # Документация
```

## Размер релиза

- Распакованный: ~1.2 GB
- ZIP архив: ~530 MB
