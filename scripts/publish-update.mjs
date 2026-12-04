/**
 * NexusCast Auto-Update Publisher
 *
 * Uso:
 *   node scripts/publish-update.mjs --notes "Descrição das melhorias" [--minor | --major] [--no-push]
 *
 * O que faz:
 *  1. Incrementa versão + buildNumber em version.json e todos os package.json
 *  2. Compila o cliente Web/PWA/Desktop UI (client/dist)
 *  3. Se houver repositório Git com remote 'origin', faz commit e git push
 *     -> Render/Railway faz deploy automático e TODOS os amigos recebem a atualização
 *        automaticamente no PC Windows e no App Celular!
 */
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notes =
  notesIdx >= 0 && args[notesIdx + 1]
    ? args[notesIdx + 1]
    : 'Melhorias de desempenho e correções no NexusCast.';
const bumpMinor = args.includes('--minor');
const bumpMajor = args.includes('--major');
const noPush = args.includes('--no-push');

const versionFile = path.join(ROOT, 'version.json');
const verData = JSON.parse(fs.readFileSync(versionFile, 'utf-8'));

const [maj, min, pat] = String(verData.version || '1.0.0').split('.').map(Number);
let nextVersion;
if (bumpMajor) nextVersion = `${maj + 1}.0.0`;
else if (bumpMinor) nextVersion = `${maj}.${min + 1}.0`;
else nextVersion = `${maj}.${min}.${pat + 1}`;

const nextInfo = {
  ...verData,
  version: nextVersion,
  buildNumber: (Number(verData.buildNumber) || 1) + 1,
  releasedAt: new Date().toISOString(),
  notes,
  forceReload: false,
};

fs.writeFileSync(versionFile, JSON.stringify(nextInfo, null, 2) + '\n', 'utf-8');

for (const rel of ['package.json', 'server/package.json', 'client/package.json', 'desktop/package.json']) {
  const fp = path.join(ROOT, rel);
  if (fs.existsSync(fp)) {
    const pkg = JSON.parse(fs.readFileSync(fp, 'utf-8'));
    pkg.version = nextVersion;
    fs.writeFileSync(fp, JSON.stringify(pkg, null, 2) + '\n', 'utf-8');
  }
}

console.log(`\n🚀 Atualizando NexusCast para v${nextVersion} (Build #${nextInfo.buildNumber})`);
console.log(`📝 Notas: ${notes}\n`);

console.log('📦 Compilando nova versão da interface (client/dist)...');
execSync('npm.cmd --prefix client run build', { cwd: ROOT, stdio: 'inherit' });

if (!noPush) {
  try {
    const remote = execSync('git remote', { cwd: ROOT, encoding: 'utf-8' }).trim();
    if (remote) {
      console.log('\n☁️ Enviando atualização para o GitHub (deploy automático na nuvem)...');
      execSync('git add -A', { cwd: ROOT, stdio: 'inherit' });
      execSync(`git commit -m "Release v${nextVersion}: ${notes.replace(/"/g, "'")}"`, {
        cwd: ROOT,
        stdio: 'inherit',
      });
      execSync('git push', { cwd: ROOT, stdio: 'inherit' });
      console.log(`\n✅ NexusCast v${nextVersion} publicado! Todos os PCs e celulares serão atualizados automaticamente.`);
    } else {
      console.log('\n⚠️ Nenhum repositório remoto Git configurado ainda.');
      console.log('   Assim que conectar ao GitHub + Render/Railway, cada atualização irá direto para todos os amigos!');
    }
  } catch (err) {
    console.warn('\n⚠️ Build concluído, mas o git push não pôde ser executado automaticamente:', err.message);
  }
} else {
  console.log(`\n✅ Build local v${nextVersion} pronto! (Executado com --no-push)`);
}
