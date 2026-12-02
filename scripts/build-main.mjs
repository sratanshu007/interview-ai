// Bundles the Electron main process + preload (and the embedded backend server) with esbuild.
import { build, context } from 'esbuild';
import { rmSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

rmSync(resolve(root, 'dist/main'), { recursive: true, force: true });
mkdirSync(resolve(root, 'dist/main'), { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  logLevel: 'info',
  // electron is provided by the runtime; these packages are shipped in node_modules.
  external: ['electron', 'mammoth', 'unpdf', 'ws'],
};

const entries = [
  { entryPoints: [resolve(root, 'src/main/main.ts')], outfile: resolve(root, 'dist/main/main.cjs') },
  { entryPoints: [resolve(root, 'src/main/preload.ts')], outfile: resolve(root, 'dist/main/preload.cjs') },
];

if (watch) {
  for (const e of entries) {
    const ctx = await context({ ...common, ...e });
    await ctx.watch();
  }
} else {
  for (const e of entries) await build({ ...common, ...e });
}
