/**
 * Compila e assina o APK Android nativo do NexusCast usando o Android SDK local (D:\AndroidDev).
 * Gera: D:\NexusCast\releases\NexusCast-Android-<versao>.apk
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const BUILD_DIR = path.join(ANDROID_DIR, 'build');
const RELEASES_DIR = path.join(ROOT, 'releases');

const SDK = process.env.ANDROID_HOME || 'D:\\AndroidDev\\sdk';
const JDK_BIN = process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, 'bin')
  : 'D:\\AndroidDev\\jdk\\jdk-21.0.13.1+2\\bin';

const BUILD_TOOLS = path.join(SDK, 'build-tools', '36.0.0');
const ANDROID_JAR = path.join(SDK, 'platforms', 'android-37.0', 'android.jar');

const AAPT2 = path.join(BUILD_TOOLS, 'aapt2.exe');
const D8 = path.join(BUILD_TOOLS, 'd8.bat');
const ZIPALIGN = path.join(BUILD_TOOLS, 'zipalign.exe');
const APKSIGNER = path.join(BUILD_TOOLS, 'apksigner.bat');
const JAVAC = path.join(JDK_BIN, 'javac.exe');
const KEYTOOL = path.join(JDK_BIN, 'keytool.exe');

const versionInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf-8'));
const version = versionInfo.version || '1.0.0';
const buildNumber = Number(versionInfo.buildNumber) || 1;

// Sync versionName/versionCode in AndroidManifest.xml
const manifestPath = path.join(ANDROID_DIR, 'AndroidManifest.xml');
let manifestXml = fs.readFileSync(manifestPath, 'utf-8');
manifestXml = manifestXml
  .replace(/android:versionCode="\d+"/, `android:versionCode="${buildNumber}"`)
  .replace(/android:versionName="[^"]+"/, `android:versionName="${version}"`);
fs.writeFileSync(manifestPath, manifestXml, 'utf-8');

// Clean build dir
fs.rmSync(BUILD_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(BUILD_DIR, 'res-flat'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'gen'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'obj'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'dex'), { recursive: true });
fs.mkdirSync(RELEASES_DIR, { recursive: true });

const run = (cmd, args) => {
  const isBat = cmd.toLowerCase().endsWith('.bat');
  if (isBat) {
    execFileSync('cmd.exe', ['/c', cmd, ...args], {
      cwd: ANDROID_DIR,
      stdio: 'inherit',
      env: { ...process.env, JAVA_HOME: path.dirname(JDK_BIN), PATH: `${JDK_BIN};${process.env.PATH}` },
    });
  } else {
    execFileSync(cmd, args, {
      cwd: ANDROID_DIR,
      stdio: 'inherit',
      env: { ...process.env, JAVA_HOME: path.dirname(JDK_BIN), PATH: `${JDK_BIN};${process.env.PATH}` },
    });
  }
};

console.log(`\n🤖 Compilando NexusCast Android APK v${version} (Build #${buildNumber})...`);

// 1. Compile resources with aapt2
run(AAPT2, [
  'compile',
  '--dir',
  path.join(ANDROID_DIR, 'res'),
  '-o',
  path.join(BUILD_DIR, 'res.zip'),
]);

// 2. Link resources + manifest + assets -> base unsigned APK + R.java
const unsignedApk = path.join(BUILD_DIR, 'unsigned.apk');
run(AAPT2, [
  'link',
  '-I',
  ANDROID_JAR,
  '--manifest',
  manifestPath,
  '-A',
  path.join(ANDROID_DIR, 'assets'),
  '--java',
  path.join(BUILD_DIR, 'gen'),
  '-o',
  unsignedApk,
  path.join(BUILD_DIR, 'res.zip'),
]);

// 3. Compile Java sources -> .class
run(JAVAC, [
  '--release',
  '11',
  '-classpath',
  ANDROID_JAR,
  '-d',
  path.join(BUILD_DIR, 'obj'),
  path.join(BUILD_DIR, 'gen', 'com', 'nexuscast', 'app', 'R.java'),
  path.join(ANDROID_DIR, 'src', 'com', 'nexuscast', 'app', 'ApkFileProvider.java'),
  path.join(ANDROID_DIR, 'src', 'com', 'nexuscast', 'app', 'MainActivity.java'),
  path.join(ANDROID_DIR, 'src', 'com', 'nexuscast', 'app', 'ScreenCaptureService.java'),
]);

// Collect all .class files recursively
function collectClasses(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectClasses(full, out);
    else if (entry.name.endsWith('.class')) out.push(full);
  }
  return out;
}
const classFiles = collectClasses(path.join(BUILD_DIR, 'obj'));

// 4. Convert .class -> classes.dex via d8
run(D8, [
  '--min-api',
  '24',
  '--lib',
  ANDROID_JAR,
  '--output',
  path.join(BUILD_DIR, 'dex'),
  ...classFiles,
]);

// 5. Add classes.dex to unsigned.apk using jar (from JDK)
const JAR = path.join(JDK_BIN, 'jar.exe');
run(JAR, ['uf', unsignedApk, '-C', path.join(BUILD_DIR, 'dex'), 'classes.dex']);

// 6. Zipalign
const alignedApk = path.join(BUILD_DIR, 'aligned.apk');
run(ZIPALIGN, ['-f', '4', unsignedApk, alignedApk]);

// 7. Create persistent release keystore if missing
const keystorePath = path.join(ANDROID_DIR, 'nexuscast-release.jks');
if (!fs.existsSync(keystorePath)) {
  console.log('🔐 Gerando chave de assinatura Android (nexuscast-release.jks)...');
  run(KEYTOOL, [
    '-genkeypair',
    '-v',
    '-keystore',
    keystorePath,
    '-alias',
    'nexuscast',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-storepass',
    'nexuscast2026',
    '-keypass',
    'nexuscast2026',
    '-dname',
    'CN=NexusCast, OU=App, O=NexusCast, L=BR, S=BR, C=BR',
  ]);
}

// 8. Sign APK with apksigner
const finalApk = path.join(RELEASES_DIR, `NexusCast-Android-${version}.apk`);
run(APKSIGNER, [
  'sign',
  '--ks',
  keystorePath,
  '--ks-key-alias',
  'nexuscast',
  '--ks-pass',
  'pass:nexuscast2026',
  '--key-pass',
  'pass:nexuscast2026',
  '--out',
  finalApk,
  alignedApk,
]);

// Also verify signature!
run(APKSIGNER, ['verify', '--verbose', finalApk]);

// Also copy to server/public-downloads/NexusCast-Android.apk for instant direct download!
const publicDownloads = path.join(ROOT, 'server', 'public-downloads');
fs.mkdirSync(publicDownloads, { recursive: true });
fs.copyFileSync(finalApk, path.join(publicDownloads, 'NexusCast-Android.apk'));

const sizeKb = Math.round(fs.statSync(finalApk).size / 1024);
console.log(`\n✅ APK Android pronto e assinado: ${finalApk} (${sizeKb} KB)\n`);
