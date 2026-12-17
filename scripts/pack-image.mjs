#!/usr/bin/env node
/**
 * Pack the shipped `web` profile of the installed DeepSeek Harness packages into
 * the VFS image that the official browser Web Worker runtime mounts.
 *
 * This mirrors the repository-side adapter in
 * @deepseek-ai/dsh-experimental-webworker-packer/src/repository.ts, but resolves
 * the package roster from an npm/pnpm installation instead of a source checkout.
 * Only the worker-safe home patch (`session-persistence-jsonl` plaintext) is
 * applied — no mock model and no preview-only profile overrides — so the real
 * web profile, its first-run DeepSeek credential onboarding, and its model
 * settings are what the deployed site ships.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPTIONAL_BUNDLES, PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles';
import {
  bundlePatchPaths,
  composeEntries,
  loadOverlayPatches,
  resolveBundleDir,
} from '@deepseek-ai/dsh-app-boot';
import { collectModuleNames, packVfsImage } from '@deepseek-ai/dsh-experimental-webworker-packer';
import { IMAGE_FILE_NAME, PLATFORM_ENTRY_CONFIG } from '@deepseek-ai/dsh-experimental-webworker-runtime';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imageDir = path.join(projectRoot, 'image');
const profile = 'web';
const binName = 'dsh-web-pages';
const includeOptional = !process.argv.includes('--template-only');

const require = createRequire(import.meta.url);
const manifestPath = realpathSync(require.resolve('@deepseek-ai/dsh/package.json'));
const cliDir = path.dirname(manifestPath);
const installation = { name: readonlyCliName(), manifest: manifestPath };

function readonlyCliName() {
  return JSON.parse(readFileSync(manifestPath, 'utf8')).name;
}

/** Every @deepseek-ai package in the pnpm store, treated like a workspace package.
 *  That keeps the harness's peer seams (cordis, schemastery, …) on the closure. */
function indexDeepseekPackages() {
  const index = new Map();
  const pnpmDir = path.join(projectRoot, 'node_modules', '.pnpm');
  for (const entry of readdirSync(pnpmDir)) {
    const scopeDir = path.join(pnpmDir, entry, 'node_modules', '@deepseek-ai');
    if (!existsSync(scopeDir)) continue;
    for (const child of readdirSync(scopeDir)) {
      const candidate = path.join(scopeDir, child);
      let directory;
      try {
        directory = realpathSync(candidate);
        if (!statSync(directory).isDirectory()) continue;
      } catch {
        continue;
      }
      const manifest = path.join(directory, 'package.json');
      if (!existsSync(manifest)) continue;
      const name = JSON.parse(readFileSync(manifest, 'utf8')).name;
      if (typeof name === 'string' && name.startsWith('@deepseek-ai/') && !index.has(name)) {
        index.set(name, directory);
      }
    }
  }
  return index;
}

function bundlePatches(bundle) {
  const directory = resolveBundleDir(binName, bundle, manifestPath, cliDir);
  const declaration = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).dsh?.bundle;
  if (declaration === undefined) throw new Error(`bundle ${bundle} declares no dsh.bundle`);
  return bundlePatchPaths(directory, declaration).flatMap((file) => loadOverlayPatches(binName, file));
}

function findRow(rows, id) {
  if (!Array.isArray(rows)) return undefined;
  for (const row of rows) {
    if (row.id === id) return row;
    const nested = findRow(row.config, id);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

function configOf(row) {
  return typeof row?.config === 'object' && row.config !== null && !Array.isArray(row.config) ? row.config : {};
}

function overrideRows(composed, fieldsById) {
  return Object.entries(fieldsById).flatMap(([id, fields]) => {
    const row = findRow(composed, id);
    return row === undefined ? [] : [{ id, config: { ...configOf(row), ...fields } }];
  });
}

const template = PROFILE_TEMPLATES[profile];
if (template === undefined) throw new Error(`no shipped profile template named ${profile}`);
const bundles = [...new Set([...template.bundles, ...(includeOptional ? OPTIONAL_BUNDLES : [])])];

const patchesByBundle = new Map();
const rosterNames = new Set(bundles);
for (const bundle of bundles) {
  const patches = bundlePatches(bundle);
  patchesByBundle.set(bundle, patches);
  collectModuleNames(patches, rosterNames);
}
const roster = [...rosterNames];

const composed = composeEntries([template.bundles.flatMap((bundle) => patchesByBundle.get(bundle) ?? [])]);
// The browser-hosted profile cannot ask the OS for a Documents directory, so
// point the workspace controller at the virtual home. Together with the home
// overlay this gives first-run a ready default workspace; without it, startup
// reports "Unable to create default workspace".
const homePatch = overrideRows(composed, {
  ...PLATFORM_ENTRY_CONFIG,
  'workspace-controller': { documentsDirectory: '/dsh/home/Documents' },
});

console.log(`profile=${profile} bundles=${bundles.length} roster=${roster.length} optional=${includeOptional}`);

const started = Date.now();
const result = packVfsImage({
  profile,
  roster,
  installation,
  workspaces: indexDeepseekPackages(),
  resolveFrom: cliDir,
  homePatch,
});
console.log(`packed in ${((Date.now() - started) / 1000).toFixed(1)}s`);

const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
const fileCount = Object.keys(result.files).length;
const rawBytes = Object.values(result.files).reduce((sum, bytes) => sum + bytes.byteLength, 0);
const lazyBytes = result.lazyArchives.reduce((sum, archive) => sum + archive.image.byteLength, 0);
console.log(`packages=${result.packages.size} files=${fileCount} raw=${megabytes(rawBytes)}`);
console.log(`image=${megabytes(result.image.byteLength)} lazy=${result.lazyArchives.length} archive(s) ${megabytes(lazyBytes)}`);
console.log(`javascript entries=${result.javascriptEntries} pageBundles=${result.pageBundles.length} dropped=${result.droppedJavascriptEntries}`);
console.log(`transform: ${result.transform.rewritten}/${result.transform.visited} rewritten, ${result.droppedJavascriptEntries} unreachable dropped`);

// dsh-web-app lists the macOS computer-use helper as a regular dependency; pnpm
// does not install it on other platforms. It is unusable in a browser anyway.
const toleratedMissing = /^@deepseek-ai\/dsh-cua-macos\b/;
const missing = result.missing.filter((entry) => !toleratedMissing.test(entry));
if (missing.length > 0) {
  console.error('UNRESOLVED ROSTER DEPENDENCIES:');
  for (const name of missing) console.error('  ' + name);
  process.exitCode = 1;
} else if (result.missing.length > 0) {
  console.log(`tolerated platform-only missing: ${result.missing.join(', ')}`);
}
if (result.unresolvedExternalRequests.length > 0) {
  console.warn('third-party requests left to fail loud at require time:');
  for (const name of result.unresolvedExternalRequests.slice(0, 30)) console.warn('  ' + name);
}
if (result.executables.length > 0) console.log(`dropped executable scripts: ${result.executables.length}`);

mkdirSync(path.join(imageDir, 'lazy'), { recursive: true });
writeFileSync(path.join(imageDir, IMAGE_FILE_NAME), result.image);
for (const archive of result.lazyArchives) {
  const target = path.join(imageDir, archive.name);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, archive.image);
}
writeFileSync(
  path.join(imageDir, 'pack-info.json'),
  JSON.stringify(
    {
      profile,
      bundles: bundles.length,
      optional: includeOptional,
      roster: roster.length,
      packages: result.packages.size,
      files: fileCount,
      rawBytes,
      imageBytes: result.image.byteLength,
      lazyArchives: result.lazyArchives.map((a) => ({ name: a.name, bytes: a.image.byteLength, files: a.files })),
      missing: result.missing,
      unresolvedExternalRequests: result.unresolvedExternalRequests,
      homePatch,
    },
    null,
    2,
  ),
);
console.log(`wrote image/${IMAGE_FILE_NAME}`);
