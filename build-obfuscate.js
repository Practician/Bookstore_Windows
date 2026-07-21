const JavaScriptObfuscator = require('javascript-obfuscator');
const minify = require('html-minifier').minify;
const fs = require('fs');
const path = require('path');

const BASE = 'dist/Bookstore-Portable/resources/app';

// Обфускация JS файлов
function obfuscateJS(filePath) {
  console.log(`Obfuscating ${filePath}...`);
  const code = fs.readFileSync(filePath, 'utf8');
  const obfuscated = JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.5,
    deadCodeInjection: true,
    deadCodeInjectionThreshold: 0.2,
    debugProtection: false,
    disableConsoleOutput: false,
    identifierNamesGenerator: 'hexadecimal',
    log: false,
    numbersToExpressions: true,
    renameGlobals: false,
    selfDefending: true,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 5,
    stringArray: true,
    stringArrayCallsTransform: true,
    stringArrayEncoding: ['base64'],
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayWrappersCount: 2,
    stringArrayWrappersChainedCalls: true,
    stringArrayWrappersParametersMaxCount: 4,
    stringArrayWrappersType: 'function',
    stringArrayThreshold: 0.75,
    transformObjectKeys: true,
    unicodeEscapeSequence: false
  });
  
  fs.writeFileSync(filePath, obfuscated.getObfuscatedCode());
}

// Минификация HTML
function minifyHTML(filePath) {
  console.log(`Minifying ${filePath}...`);
  const html = fs.readFileSync(filePath, 'utf8');
  
  // Извлекаем и обфусцируем JS из <script> тегов
  const minified = minify(html, {
    collapseWhitespace: true,
    removeComments: true,
    removeRedundantAttributes: true,
    removeScriptTypeAttributes: true,
    removeStyleLinkTypeAttributes: true,
    useShortDoctype: true,
    minifyCSS: true,
    minifyJS: (code) => {
      try {
        const obfuscated = JavaScriptObfuscator.obfuscate(code, {
          compact: true,
          controlFlowFlattening: false,
          deadCodeInjection: false,
          debugProtection: false,
          disableConsoleOutput: false,
          identifierNamesGenerator: 'hexadecimal',
          log: false,
          renameGlobals: false,
          selfDefending: false,
          stringArray: true,
          stringArrayEncoding: ['base64'],
          stringArrayThreshold: 0.5
        });
        return obfuscated.getObfuscatedCode();
      } catch (e) {
        console.warn(`Failed to obfuscate inline JS: ${e.message}`);
        return code;
      }
    }
  });
  
  fs.writeFileSync(filePath, minified);
}

// Обработка файлов
console.log('Starting obfuscation...');

// Обфусцируем main.js, preload.js и модуль поиска
obfuscateJS(path.join(BASE, 'main.js'));
obfuscateJS(path.join(BASE, 'book-search.js'));
obfuscateJS(path.join(BASE, 'preload.js'));

// Минифицируем HTML файлы
minifyHTML(path.join(BASE, 'renderer/parser.html'));
minifyHTML(path.join(BASE, 'renderer/search.html'));
minifyHTML(path.join(BASE, 'renderer/translator.html'));

// Обфусцируем translator-functions.js если есть
const translatorFuncs = path.join(BASE, 'renderer/translator-functions.js');
if (fs.existsSync(translatorFuncs)) {
  obfuscateJS(translatorFuncs);
}

console.log('Obfuscation complete!');
