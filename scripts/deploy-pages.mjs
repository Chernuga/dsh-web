#!/usr/bin/env node
/**
 * Publish the built site/ directory to the gh-pages branch.
 *
 * The live demo is served from that branch (built with `pnpm build`), not from
 * a workflow. Set PAGES_REMOTE to override the default repository URL.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const staging = path.join(root, 'pages-deploy');
const remote = process.env.PAGES_REMOTE ?? 'https://github.com/Chernuga/dsh-web.git';

if (!existsSync(path.join(site, 'index.html'))) {
  console.error('site/ is missing; run "pnpm all" first');
  process.exit(1);
}

function git(args, options = {}) {
  console.log('$ git ' + args.join(' '));
  execFileSync('git', args, { cwd: staging, stdio: 'inherit', ...options });
}

rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
cpSync(site, staging, { recursive: true });
// GitHub Pages would otherwise run Jekyll over the output.
writeFileSync(path.join(staging, '.nojekyll'), '');

git(['init', '-b', 'gh-pages']);
git(['config', 'user.name', process.env.GIT_AUTHOR_NAME ?? 'github-actions[bot]']);
git(['config', 'user.email', process.env.GIT_AUTHOR_EMAIL ?? '41898282+github-actions[bot]@users.noreply.github.com']);
git(['add', '-A']);
git(['commit', '-m', 'Deploy DeepSeek Harness in-browser preview']);
git(['remote', 'add', 'origin', remote]);

// Use GitHub CLI credentials when git itself has no helper configured.
try {
  git(['config', 'credential.helper', '!gh auth git-credential']);
} catch {
  // gh may not be installed; the push below can still use an existing helper.
}
git(['push', '--force', 'origin', 'gh-pages']);
console.log('published gh-pages → ' + remote);
