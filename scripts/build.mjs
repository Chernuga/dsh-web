#!/usr/bin/env node
/**
 * Assemble the static site:
 *   - the real DSH web frontend (stock index.html + hashed assets)
 *   - the official browser Worker runtime bundle
 *   - our pre-boot module that connects the page to that worker
 *   - the packed VFS image, its lazy chunks, and the workspace overlay
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { packVfsOverlay } from '@deepseek-ai/dsh-experimental-webworker-packer';
import { IMAGE_FILE_NAME } from '@deepseek-ai/dsh-experimental-webworker-runtime';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const imageDir = path.join(root, 'image');
const require = createRequire(import.meta.url);

const imagePath = path.join(imageDir, IMAGE_FILE_NAME);
if (!existsSync(imagePath)) {
  console.error(`missing ${path.relative(root, imagePath)} — run "pnpm pack:image" first`);
  process.exit(1);
}

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });

// 1. Real web client shell.
const frontendDir = path.dirname(require.resolve('@deepseek-ai/dsh-web-frontend/package.json'));
cpSync(path.join(frontendDir, 'dist'), site, {
  recursive: true,
  filter: (source) => !source.endsWith('.map'),
});

// 2. Official host Worker (self-contained ES module built by DSH).
const runtimeDir = path.dirname(
  require.resolve('@deepseek-ai/dsh-experimental-webworker-runtime/package.json'),
);
cpSync(
  path.join(runtimeDir, 'lib', 'worker.js'),
  path.join(site, 'dsh-host-worker.js'),
);

// 3. VFS base image + lazy page chunks.
cpSync(imagePath, path.join(site, IMAGE_FILE_NAME));
cpSync(path.join(imageDir, 'lazy'), path.join(site, 'lazy'), { recursive: true });

// 4. Ordered data overlay for the starting workspace. Overlays can only replace
//    files under home/ and workspace/; this one seeds a short README.
const overlaySource = path.join(root, 'overlay');
if (existsSync(overlaySource)) {
  const overlay = packVfsOverlay([{ mount: 'home', directory: path.join(overlaySource, 'home') }]);
  mkdirSync(path.join(site, 'overlays'), { recursive: true });
  writeFileSync(path.join(site, 'overlays', 'workspace.tar.gz'), overlay.image);
}

// 5. Pre-boot page module: spawns the host worker and completes the handshake.
await build({
  entryPoints: [path.join(root, 'src', 'boot.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  outfile: path.join(site, 'dsh-boot.js'),
  minify: true,
  sourcemap: false,
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
});

// 6. Wire the bootstrap into the stock index.html ahead of the shell entry.
const indexPath = path.join(site, 'index.html');
let html = readFileSync(indexPath, 'utf8');
if (!/type="module"[^>]*src="\.\/assets\//.test(html)) {
  throw new Error('unexpected frontend index.html: shell entry script not found');
}
if (html.includes('dsh-boot.js')) throw new Error('index.html already contains the boot script');

const bootStyle = `<style>
      #dsh-boot-status {
        position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center;
        background: #0b0d12; color: #e6e9ef;
        font: 14px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      }
      #dsh-boot-status .card { max-width: 560px; padding: 28px; text-align: center; }
      #dsh-boot-status .spinner {
        width: 22px; height: 22px; margin: 0 auto 16px; border-radius: 50%;
        border: 2px solid #2a3242; border-top-color: #4d6bfe; animation: dsh-spin 0.9s linear infinite;
      }
      #dsh-boot-status.error .spinner { display: none; }
      #dsh-boot-status.error #dsh-boot-message { color: #ff9b9b; white-space: pre-wrap; text-align: left; }
      @keyframes dsh-spin { to { transform: rotate(360deg); } }
    </style>`;
const bootMarkup = `    <div id="dsh-boot-status">
      <div class="card">
        <div class="spinner"></div>
        <div id="dsh-boot-message">Starting DeepSeek Harness in your browser…</div>
      </div>
    </div>
`;

html = html.replace(
  /(\s*)(<script type="module"[^>]*src="\.\/assets\/[^"]+"><\/script>)/,
  `$1<script type="module" src="./dsh-boot.js"></script>\n    $2`,
);
html = html.replace('</head>', `    ${bootStyle}\n  </head>`);
html = html.replace('<div id="root"></div>', `${bootMarkup}    <div id="root"></div>`);
writeFileSync(indexPath, html);

// 7. Report sizes.
const walk = (dir) =>
  require('node:fs')
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
const files = walk(site);
const bytes = files.reduce((sum, file) => sum + require('node:fs').statSync(file).size, 0);
console.log(
  `site: ${files.length} files, ${(bytes / 1024 / 1024).toFixed(2)} MB (image ${(require('node:fs').statSync(imagePath).size / 1024 / 1024).toFixed(2)} MB)`,
);
