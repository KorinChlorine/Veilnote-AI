import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const electronDir = path.join(root, 'node_modules', 'electron');
const distDir = path.join(electronDir, 'dist');
const exePath = path.join(distDir, 'electron.exe');
const pathTxt = path.join(electronDir, 'path.txt');

if (process.platform !== 'win32' || (fs.existsSync(exePath) && fs.existsSync(pathTxt))) {
  process.exit(0);
}

console.log('[VeilNote] Ensuring Electron Windows binary is extracted...');
try {
  execFileSync(process.execPath, [path.join(electronDir, 'install.js')], {
    stdio: 'inherit',
  });
} catch {
  // fall through to cache extraction fallback
}

if (!fs.existsSync(exePath)) {
  const pkg = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf-8'));
  const cacheRoot = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'electron',
    'Cache'
  );
  let zipFile = null;
  if (fs.existsSync(cacheRoot)) {
    const stack = [cacheRoot];
    while (stack.length > 0 && !zipFile) {
      const dir = stack.pop();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name === `electron-v${pkg.version}-win32-x64.zip`) {
          zipFile = full;
          break;
        }
      }
    }
  }
  if (zipFile) {
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.mkdirSync(distDir, { recursive: true });
    execFileSync('tar', ['-xf', zipFile, '-C', distDir], { stdio: 'inherit' });
    fs.writeFileSync(pathTxt, 'electron.exe', 'utf-8');
    console.log('[VeilNote] Extracted Electron binary cleanly.');
  }
}
