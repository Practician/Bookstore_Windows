const asar = require('@electron/asar');
const fs = require('fs-extra');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');
const { minify } = require('html-minifier');

const TEMP_DIR = 'temp-build';
const SOURCE_DIR = 'electron';
const OUTPUT_DIR = 'release-protected';
const BACKEND_JAR = 'backend/build/libs/bookstore-backend-1.0.32.jar';
const JRE_SOURCE = 'jre';

console.log('🚀 Starting protected release build...\n');

(async () => {
require('./prepare-jre').ensureEmbeddedJre();
// Очистка временных директорий
if (fs.existsSync(TEMP_DIR)) fs.removeSync(TEMP_DIR);
if (fs.existsSync(OUTPUT_DIR)) fs.removeSync(OUTPUT_DIR);

fs.mkdirSync(TEMP_DIR);
fs.mkdirSync(OUTPUT_DIR);

// Копируем исходники
console.log('📁 Copying source files...');
fs.mkdirSync(path.join(TEMP_DIR, 'renderer'));
fs.mkdirSync(path.join(TEMP_DIR, 'renderer/assets'));

// Копируем только нужные файлы
fs.copySync(path.join(SOURCE_DIR, 'main.js'), path.join(TEMP_DIR, 'main.js'));
fs.copySync(path.join(SOURCE_DIR, 'book-search.js'), path.join(TEMP_DIR, 'book-search.js'));
fs.copySync(path.join(SOURCE_DIR, 'preload.js'), path.join(TEMP_DIR, 'preload.js'));
fs.copySync(path.join(SOURCE_DIR, 'package.json'), path.join(TEMP_DIR, 'package.json'));
fs.copySync(path.join(SOURCE_DIR, 'renderer'), path.join(TEMP_DIR, 'renderer'));

// Обфускация JS
console.log('🔒 Obfuscating JavaScript files...');
const jsFiles = ['main.js', 'book-search.js', 'preload.js', 'renderer/translator-functions.js'];

jsFiles.forEach(file => {
  const filePath = path.join(TEMP_DIR, file);
  if (fs.existsSync(filePath)) {
    console.log(`  - ${file}`);
    const code = fs.readFileSync(filePath, 'utf8');
    const obfuscated = JavaScriptObfuscator.obfuscate(code, {
      compact: true,
      controlFlowFlattening: true,
      controlFlowFlatteningThreshold: 0.5,
      deadCodeInjection: true,
      deadCodeInjectionThreshold: 0.2,
      identifierNamesGenerator: 'hexadecimal',
      stringArray: true,
      stringArrayEncoding: ['base64'],
      stringArrayThreshold: 0.75
    });
    fs.writeFileSync(filePath, obfuscated.getObfuscatedCode());
  }
});

// Минификация HTML
console.log('📦 Minifying HTML files...');
const htmlFiles = ['renderer/parser.html', 'renderer/search.html', 'renderer/translator.html'];

htmlFiles.forEach(file => {
  const filePath = path.join(TEMP_DIR, file);
  if (fs.existsSync(filePath)) {
    console.log(`  - ${file}`);
    const html = fs.readFileSync(filePath, 'utf8');
    const minified = minify(html, {
      collapseWhitespace: true,
      removeComments: true,
      minifyCSS: true,
      minifyJS: true
    });
    fs.writeFileSync(filePath, minified);
  }
});

// Создаем ASAR
console.log('📚 Creating ASAR archive...');
const asarPath = path.join(OUTPUT_DIR, 'app.asar');
await asar.createPackage(TEMP_DIR, asarPath);

// Копируем backend JAR
console.log('☕ Copying backend JAR...');
fs.copySync(BACKEND_JAR, path.join(OUTPUT_DIR, 'bookstore-backend-1.0.32.jar'));

// Копируем Electron runtime из release
console.log('⚡ Copying Electron runtime...');
const releaseDir = 'release/win-unpacked';
if (fs.existsSync(releaseDir)) {
  const files = fs.readdirSync(releaseDir);
  files.forEach(file => {
    if (file !== 'resources' && file !== 'jre') {
      fs.copySync(path.join(releaseDir, file), path.join(OUTPUT_DIR, file));
    }
  });
  
  // Создаем resources директорию
  const resourcesDir = path.join(OUTPUT_DIR, 'resources');
  fs.mkdirSync(resourcesDir);
  
  // Копируем app.asar и JAR
  fs.copySync(asarPath, path.join(resourcesDir, 'app.asar'));
  fs.copySync(BACKEND_JAR, path.join(resourcesDir, 'bookstore-backend-1.0.32.jar'));
  
  // Копируем JRE
  if (fs.existsSync(JRE_SOURCE)) {
    console.log('☕ Copying embedded JRE...');
    fs.copySync(JRE_SOURCE, path.join(resourcesDir, 'jre'));
  }
}

// Очистка
console.log('🧹 Cleaning up...');
fs.removeSync(TEMP_DIR);
fs.removeSync(asarPath);

console.log('\n✅ Protected release build complete!');
console.log(`📂 Output: ${OUTPUT_DIR}/`);
})().catch(err => {
  console.error('❌ Build failed:', err);
  process.exit(1);
});
