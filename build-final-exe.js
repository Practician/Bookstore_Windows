const fs = require('fs-extra');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');
const { minify } = require('html-minifier');
const { execSync } = require('child_process');

process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

const BUILD_DIR = 'build-temp-exe';
const SOURCE_DIR = 'electron';
const BACKEND_JAR = 'backend/build/libs/bookstore-backend.jar';
const JRE_SOURCE = 'jre';
const SHOULD_BUMP = process.argv.includes('--bump');

console.log('🚀 Starting final EXE build process...\n');

async function build() {
  try {
    require('./prepare-jre').ensureEmbeddedJre();

    const mainPkgPath = 'package.json';
    const electronPkgPath = path.join(SOURCE_DIR, 'package.json');

    if (SHOULD_BUMP && fs.existsSync(mainPkgPath)) {
      console.log('📈 Incrementing version...');
      const pkg = fs.readJsonSync(mainPkgPath);
      const parts = pkg.version.split('.');
      parts[2] = parseInt(parts[2], 10) + 1;
      pkg.version = parts.join('.');
      fs.writeJsonSync(mainPkgPath, pkg, { spaces: 2 });
      console.log(`  - Root version updated to: ${pkg.version}`);

      if (fs.existsSync(electronPkgPath)) {
        const epkg = fs.readJsonSync(electronPkgPath);
        epkg.version = pkg.version;
        fs.writeJsonSync(electronPkgPath, epkg, { spaces: 2 });
        console.log(`  - Electron version updated to: ${pkg.version}`);
      }
    }

    if (!fs.existsSync(BACKEND_JAR)) {
      throw new Error(`Backend JAR not found: ${BACKEND_JAR}. Run gradle jar first.`);
    }

    if (fs.existsSync(BUILD_DIR)) fs.removeSync(BUILD_DIR);
    fs.mkdirSync(BUILD_DIR);

    console.log('📁 Copying source files...');
    fs.copySync(SOURCE_DIR, BUILD_DIR, {
      filter: src => !src.includes('node_modules') && !src.endsWith('package-lock.json')
    });

    console.log('🔒 Obfuscating JavaScript files...');
    const jsFiles = ['main.js', 'book-search.js', 'preload.js'];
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
          minifyJS: false
        });
        fs.writeFileSync(filePath, minified);
      }
    });

    console.log('📦 Copying JAR and JRE to build directory...');
    fs.copySync(BACKEND_JAR, path.join(BUILD_DIR, 'bookstore-backend.jar'));
    fs.copySync(JRE_SOURCE, path.join(BUILD_DIR, 'jre'));

    const pkgPath = path.join(BUILD_DIR, 'package.json');
    const pkg = fs.readJsonSync(pkgPath);
    pkg.build = {
      ...pkg.build,
      asar: true,
      extraResources: [
        { from: 'bookstore-backend.jar', to: 'bookstore-backend.jar' },
        { from: 'jre', to: 'jre', filter: ['**/*'] }
      ],
      win: {
        ...pkg.build.win,
        target: ['nsis'],
        publish: null
      }
    };
    fs.writeJsonSync(pkgPath, pkg, { spaces: 2 });

    console.log('🛠️ Running electron-builder...');
    execSync('npx electron-builder --win nsis', {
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
