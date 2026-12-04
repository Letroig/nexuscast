/**
 * Configura o endereço público da nuvem (Render/Railway) no App Windows (Electron)
 * E no App Android (APK) antes de gerar os instaladores para seus amigos.
 *
 * Uso:
 *   node scripts/set-cloud-url.mjs https://seu-nexuscast.onrender.com
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const rawUrl = process.argv[2];
if (!rawUrl) {
  console.error('Uso: node scripts/set-cloud-url.mjs https://seu-nexuscast.onrender.com');
  process.exit(1);
}

const cleanUrl = rawUrl.trim().replace(/\/+$/, '');

// 1. Update desktop/config.json
const cfgPath = path.join(ROOT, 'desktop', 'config.json');
fs.writeFileSync(cfgPath, JSON.stringify({ defaultServerUrl: cleanUrl }, null, 2) + '\n', 'utf-8');

// 2. Update desktop/package.json auto-updater feed URL
const pkgPath = path.join(ROOT, 'desktop', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
pkg.build.publish = [{ provider: 'generic', url: `${cleanUrl}/updates` }];
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');

// 3. Update android/res/values/strings.xml default_server_url
const stringsPath = path.join(ROOT, 'android', 'res', 'values', 'strings.xml');
if (fs.existsSync(stringsPath)) {
  let xml = fs.readFileSync(stringsPath, 'utf-8');
  xml = xml.replace(
    /<string name="default_server_url">[^<]*<\/string>/,
    `<string name="default_server_url">${cleanUrl}</string>`
  );
  fs.writeFileSync(stringsPath, xml, 'utf-8');
}

console.log(`✅ URL da nuvem configurada para Windows + Android: ${cleanUrl}`);
console.log('👉 Para regerar os instaladores (.exe e .apk), execute:');
console.log('   npm run build:installers');
