const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const outputDir = path.join(projectRoot, 'jre');
const javaExe = path.join(outputDir, 'bin', 'java.exe');

function findJlink() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'jlink.exe'));

  const where = spawnSync('where.exe', ['jlink.exe'], { encoding: 'utf8' });
  if (where.status === 0) {
    candidates.push(...where.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
  }
  return candidates.find(candidate => fs.existsSync(candidate));
}

function ensureEmbeddedJre() {
  if (fs.existsSync(javaExe)) {
    console.log(`Embedded JRE is ready: ${outputDir}`);
    return outputDir;
  }

  const jlink = findJlink();
  if (!jlink) {
    throw new Error('jlink.exe не найден. Для сборки установите JDK 17+ или задайте JAVA_HOME.');
  }

  if (fs.existsSync(outputDir)) fs.rmSync(outputDir, { recursive: true, force: true });
  console.log(`Creating embedded JRE with ${jlink}...`);
  const result = spawnSync(jlink, [
    '--add-modules', 'ALL-MODULE-PATH',
    '--strip-debug',
    '--no-header-files',
    '--no-man-pages',
    '--compress=2',
    '--output', outputDir
  ], { stdio: 'inherit' });

  if (result.status !== 0 || !fs.existsSync(javaExe)) {
    throw new Error(`Не удалось создать встроенный JRE (код ${result.status ?? 'unknown'}).`);
  }
  console.log(`Embedded JRE created: ${outputDir}`);
  return outputDir;
}

if (require.main === module) {
  try { ensureEmbeddedJre(); }
  catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { ensureEmbeddedJre };
