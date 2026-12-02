// Dev runner: Vite dev server + esbuild main bundle + Electron (no extra dependencies needed).
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const children = [];

function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  children.push(child);
  return child;
}
function shutdown() {
  for (const c of children) if (!c.killed) c.kill();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const url = 'http://localhost:5173';
run(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js')]);
run(process.execPath, [resolve(root, 'scripts/build-main.mjs'), '--watch']);

async function waitFor(u) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(u);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Vite dev server did not start');
}

await waitFor(url);
await new Promise((r) => setTimeout(r, 1500)); // let esbuild finish the first bundle
const electronBin = require('electron');
const app = run(electronBin, ['.'], { VITE_DEV_SERVER_URL: url });
app.on('exit', shutdown);
