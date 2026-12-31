import * as esbuild from 'esbuild';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const watch = process.argv.includes('--watch');
const opts = {
  entryPoints: ['background', 'popup', 'offscreen', 'options', 'mom', 'pill', 'panel', 'welcome', 'askpage', 'live', 'actionspage', 'meetingspage', 'backdrop'].map((n) => `src/${n}.js`).concat(['src/voice/worker.js']),
  outdir: 'extension/dist',
  entryNames: '[name]',
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.gs': 'text' },
  logLevel: 'info',
};

// The speaker model's WebAssembly runtime is loaded from the extension folder at run time.
fs.mkdirSync('extension/vendor/ort', { recursive: true });
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) fs.copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `extension/vendor/ort/${f}`);

// The MP3 encoder (LAME), loaded only when a recording is downloaded.
fs.mkdirSync('extension/vendor/mp3', { recursive: true });
fs.copyFileSync('node_modules/wasm-media-encoders/wasm/mp3.wasm', 'extension/vendor/mp3/mp3.wasm');

// The styles of the sample components (src/glass/kit).
execSync('npx tailwindcss -i src/glass/kit.css -o extension/dist/kit.css --minify', { stdio: 'inherit' });

if (watch) {
  const ctx = await esbuild.context(opts);
  await ctx.watch();
} else {
  await esbuild.build(opts);
}
