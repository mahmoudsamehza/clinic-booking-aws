// Bundles each Lambda into dist/<name>/index.js (CommonJS, Node 22, arm64-agnostic).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
const common = {
  bundle: true, platform: 'node', target: 'node22', format: 'cjs', minify: true, sourcemap: false,
  external: ['@aws-sdk/*'], // provided by the Lambda Node.js 22 runtime
  jsx: 'automatic', jsxImportSource: 'hono/jsx', logLevel: 'info',
};
await build({ ...common, entryPoints: ['src/lambda.ts'], outfile: 'dist/app/index.js' });
await build({ ...common, entryPoints: ['src/reminder.ts'], outfile: 'dist/reminder/index.js' });
mkdirSync('dist/app/static', { recursive: true });
cpSync('node_modules/bootstrap/dist/css/bootstrap.min.css', 'dist/app/static/bootstrap.min.css');
for (const w of [400, 700]) {
  const f = `atkinson-hyperlegible-latin-${w}-normal.woff2`;
  cpSync(`node_modules/@fontsource/atkinson-hyperlegible/files/${f}`, `dist/app/static/${f}`);
}
// mark bundles as CommonJS (repo root is "type": "module")
for (const d of ['dist/app', 'dist/reminder']) writeFileSync(`${d}/package.json`, '{"type":"commonjs"}\n');
