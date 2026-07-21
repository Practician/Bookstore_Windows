const asar = require('@electron/asar');
const fs = require('fs-extra');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');
const { minify } = require('html-minifier');
const { execSync } = require('child_process');
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
process.env.ELECTRON_BUILDER_ALLOW_HANDLE_NOT_ADMIN = 'true';
process.env.WIN_CODESIGN_DIR = "C:\\Users\\Admistrator\\AppData\\Local\\electron-builder\\Cache\\winCodeSign\\winCodeSign-2.6.0";

const BUILD_DIR = 'build-temp-exe';
const SOURCE_DIR = 'electron';
const BACKEND_JAR = 'backend/build/libs/bookstore-backend-1.0.32.jar';
const JRE_SOURCE = 'jre';

console.log('🚀 Starting final EXE build process...\n');

async function build() {
  try {
    require('./prepare-jre').ensureEmbeddedJre();
    // 0. Increment Version
    console.log('📈 Incrementing version...');
    const mainPkgPath = 'package.json';
    const electronPkgPath = path.join(SOURCE_DIR, 'package.json');
    let currentVersion = '1.0.0';

    if (fs.existsSync(mainPkgPath)) {
        const pkg = fs.readJsonSync(mainPkgPath);
        const parts = pkg.version.split('.');
        parts[2] = parseInt(parts[2]) + 1;
        pkg.version = parts.join('.');
        currentVersion = pkg.version;
        fs.writeJsonSync(mainPkgPath, pkg, { spaces: 2 });
        console.log(`  - Root version updated to: ${currentVersion}`);
    }

    if (fs.existsSync(electronPkgPath)) {
        const pkg = fs.readJsonSync(electronPkgPath);
        pkg.version = currentVersion;
        fs.writeJsonSync(electronPkgPath, pkg, { spaces: 2 });
        console.log(`  - Electron version updated to: ${currentVersion}`);
    }

    // Update version in parser.html source before copying
    const parserPath = path.join(SOURCE_DIR, 'renderer/parser.html');
    if (fs.existsSync(parserPath)) {
        const now = new Date();
        const dateStr = now.toISOString().replace('T', '-').substring(0, 16);
        let content = fs.readFileSync(parserPath, 'utf8');
        content = content.replace(/VERSION \d{4}-\d{2}-\d{2}-\d{2}:\d{2}/g, `VERSION ${dateStr}`);
        content = content.replace(/PARSER_VERSION = '[^']+';/g, `PARSER_VERSION = '${dateStr}';`);
        fs.writeFileSync(parserPath, content);
        console.log(`  - Parser timestamp updated to: ${dateStr}`);
    }

    // 1. Clean up
    if (fs.existsSync(BUILD_DIR)) fs.removeSync(BUILD_DIR);
    fs.mkdirSync(BUILD_DIR);

    // 2. Copy source files
    console.log('📁 Copying source files...');
    fs.copySync(SOURCE_DIR, BUILD_DIR);

    // 3. Obfuscate JS
    console.log('🔒 Obfuscating JavaScript files...');
    const jsFiles = ['main.js', 'book-search.js', 'preload.js', 'renderer/translator-functions.js'];
    jsFiles.forEach(file => {
      const filePath = path.join(BUILD_DIR, file);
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

    // 4. Minify HTML
    console.log('📦 Minifying HTML files...');
    const htmlFiles = ['renderer/parser.html', 'renderer/search.html', 'renderer/translator.html'];
    htmlFiles.forEach(file => {
      const filePath = path.join(BUILD_DIR, file);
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

    // 5. Update package.json for electron-builder
    console.log('📝 Updating build configuration...');
    const pkgPath = path.join(BUILD_DIR, 'package.json');
    const pkg = fs.readJsonSync(pkgPath);
    
    // Copy JAR and JRE into BUILD_DIR so electron-builder handles them safely
    console.log('📦 Copying JAR and JRE to build directory...');
    fs.copySync(BACKEND_JAR, path.join(BUILD_DIR, 'bookstore-backend-1.0.32.jar'));
    if (fs.existsSync(JRE_SOURCE)) {
      fs.copySync(JRE_SOURCE, path.join(BUILD_DIR, 'jre'));
    } else {
      console.error('❌ JRE_SOURCE does not exist:', JRE_SOURCE);
      process.exit(1);
    }
    
    // Add extraResources to include JAR and JRE
    pkg.build = {
      ...pkg.build,
      asar: true,
      extraResources: [
        {
          from: 'bookstore-backend-1.0.32.jar',
          to: 'bookstore-backend-1.0.32.jar'
        },
        {
          from: 'jre',
          to: 'jre',
          filter: ['**/*']
        }
      ],
      win: {
        target: ['nsis'],
        icon: pkg.build.win.icon,
        publish: null,
        cscLink: null
      }
    };
    
    fs.writeJsonSync(pkgPath, pkg, { spaces: 2 });

    // 6. Run electron-builder
    console.log('🛠️ Running electron-builder...');
    // We run it inside the BUILD_DIR
    execSync('npx electron-builder --win', { 
      cwd: BUILD_DIR, 
      stdio: 'inherit' 
    });

    console.log('\n✅ EXE build complete!');
    console.log(`📂 Check ${BUILD_DIR}/dist/ for the installer.`);

  } catch (err) {
    console.error('❌ Build failed:', err);
    process.exit(1);
  }
}

build();
