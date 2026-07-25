const fs = require('fs-extra');
const path = require('path');
const { execFileSync } = require('child_process');
const JavaScriptObfuscator = require('javascript-obfuscator');
const { minify } = require('html-minifier');

const ROOT = __dirname;
const TEMP = path.join(ROOT, 'build-protected-temp');
const OUTPUT = path.join(ROOT, 'release-protected');
const ELECTRON_SOURCE = path.join(ROOT, 'electron');
const PROTECTED_JAR = path.join(ROOT, 'backend', 'build', 'libs', 'bookstore-backend-1.0.32-protected.jar');

function obfuscate(code, strong = true) {
  return JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: strong,
    controlFlowFlatteningThreshold: strong ? 0.55 : 0.2,
    deadCodeInjection: strong,
    deadCodeInjectionThreshold: strong ? 0.15 : 0,
    identifierNamesGenerator: 'hexadecimal',
    numbersToExpressions: true,
    renameGlobals: false,
    selfDefending: strong,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 8,
    stringArray: true,
    stringArrayCallsTransform: true,
    stringArrayEncoding: ['base64'],
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayThreshold: strong ? 0.8 : 0.55,
    transformObjectKeys: true,
    unicodeEscapeSequence: false
  }).getObfuscatedCode();
}

function protectJavaScript(relativePath) {
  const file = path.join(TEMP, relativePath);
  if (!fs.existsSync(file)) return;
  fs.writeFileSync(file, obfuscate(fs.readFileSync(file, 'utf8')));
  console.log(`Protected JS: ${relativePath}`);
}

function protectHtml(relativePath) {
  const file = path.join(TEMP, relativePath);
  const html = fs.readFileSync(file, 'utf8');
  const htmlWithProtectedScripts = html.replace(
    /<script([^>]*)>([\s\S]*?)<\/script>/gi,
    (whole, attributes, code) => {
      if (/\bsrc\s*=/i.test(attributes) || !code.trim()) return whole;
      try {
        return `<script${attributes}>${obfuscate(code, false)}</script>`;
      } catch (error) {
        throw new Error(`Cannot protect inline script in ${relativePath}: ${error.message}`);
      }
    }
  );
  const protectedHtml = minify(htmlWithProtectedScripts, {
    collapseWhitespace: true,
    removeComments: true,
    removeRedundantAttributes: true,
    removeScriptTypeAttributes: true,
    removeStyleLinkTypeAttributes: true,
    useShortDoctype: true,
    minifyCSS: true,
    minifyJS: false
  });
  fs.writeFileSync(file, protectedHtml);
  console.log(`Protected HTML: ${relativePath}`);
}

function run(command, args, cwd = ROOT) {
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)) {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [command, ...args].join(' ')], {
      cwd,
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        PATH: `${path.join(ROOT, 'node_modules', '.bin')};${process.env.PATH || ''}`
      }
    });
    return;
  }
  execFileSync(command, args, { cwd, stdio: 'inherit', windowsHide: true });
}

function main() {
  console.log('Building protected backend...');
  run('gradlew.bat', ['protectedJar', '--console=plain'], path.join(ROOT, 'backend'));
  require('./prepare-jre').ensureEmbeddedJre();

  fs.removeSync(TEMP);
  fs.removeSync(OUTPUT);
  fs.ensureDirSync(TEMP);
  fs.copySync(ELECTRON_SOURCE, TEMP, {
    filter(source) {
      const relative = path.relative(ELECTRON_SOURCE, source);
      return !relative.startsWith('dist') && !relative.startsWith('node_modules');
    }
  });

  ['main.js', 'book-search.js', 'preload.js', 'renderer/translator-functions.js']
    .forEach(protectJavaScript);
  ['renderer/parser.html', 'renderer/search.html', 'renderer/translator.html']
    .forEach(protectHtml);

  fs.copyFileSync(PROTECTED_JAR, path.join(TEMP, 'bookstore-backend-1.0.1.jar'));
  fs.copySync(path.join(ROOT, 'jre'), path.join(TEMP, 'jre'));

  const pkgPath = path.join(TEMP, 'package.json');
  const pkg = fs.readJsonSync(pkgPath);
  pkg.description = 'Bookstore for Windows (protected build)';
  pkg.build = {
    ...pkg.build,
    asar: true,
    directories: { output: OUTPUT },
    files: ['main.js', 'book-search.js', 'preload.js', 'renderer/**/*'],
    extraResources: [
      { from: 'bookstore-backend-1.0.1.jar', to: 'bookstore-backend-1.0.1.jar' },
      { from: 'jre', to: 'jre', filter: ['**/*'] }
    ],
    win: {
      ...pkg.build.win,
      signAndEditExecutable: false,
      artifactName: 'Bookstore-Protected-Setup-${version}.exe'
    },
    nsis: {
      ...pkg.build.nsis,
      artifactName: 'Bookstore-Protected-Setup-${version}.exe'
    }
  };
  fs.writeJsonSync(pkgPath, pkg, { spaces: 2 });

  console.log('Packaging protected Electron application...');
  run('electron-builder.cmd', ['--win', 'nsis'], TEMP);
  console.log(`Protected installer created in ${OUTPUT}`);
}

try {
  main();
} catch (error) {
  console.error(error.stack || error.message);
  process.exitCode = 1;
}
