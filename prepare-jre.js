const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const projectRoot = __dirname;
const outputDir = path.join(projectRoot, 'jre');
const javaExe = path.join(outputDir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');

const JRE_MODULES = [
  'java.base',
  'java.desktop',
  'java.instrument',
  'java.logging',
  'java.management',
  'java.naming',
  'java.net.http',
  'java.security.jgss',
  'java.sql',
  'java.xml',
  'jdk.crypto.cryptoki',
  'jdk.crypto.ec',
  'jdk.unsupported'
].join(',');

function findJlink() {
  const exe = process.platform === 'win32' ? 'jlink.exe' : 'jlink';
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', exe));

  const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const where = spawnSync(whichCmd, [exe], { encoding: 'utf8' });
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
    throw new Error('jlink не найден. Для сборки установите JDK 17+ или задайте JAVA_HOME.');
  }

  const jmodsDir = path.join(path.dirname(path.dirname(jlink)), 'jmods');
  if (fs.existsSync(outputDir)) fs.rmSync(outputDir, { recursive: true, force: true });
  console.log(`Creating embedded JRE with ${jlink}...`);

  const args = [];
  if (fs.existsSync(jmodsDir)) {
    args.push('--module-path', jmodsDir);
  }
  args.push(
    '--add-modules', JRE_MODULES,
    '--strip-debug',
    '--no-header-files',
    '--no-man-pages',
    '--compress=2',
    '--output', outputDir
  );

  const result = spawnSync(jlink, args, { stdio: 'inherit' });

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
