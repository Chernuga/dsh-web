# DeepSeek Harness — in-browser preview

The **real DeepSeek Harness web UI**, with the real Harness host plugin tree, running entirely inside a browser tab. No Node host, no Electron, no server — this repository deploys it as a static site.

**Live site:** <https://chernuga.github.io/dsh-web/>

![The real DeepSeek Harness web UI running in a browser tab](docs/preview.png)

This is not a re-creation of the UI. The page is the stock `@deepseek-ai/dsh-web-frontend` (v0.3.0-rc.4). Its host is DeepSeek's official experimental browser runtime, `@deepseek-ai/dsh-experimental-webworker-runtime`: the unchanged Cordis/plugin tree boots inside a dedicated Web Worker, the client talks to it over a postMessage tunnel that speaks HTTP, and the filesystem is the runtime's in-memory VFS image. That image is packed at build time from the published DSH packages by `@deepseek-ai/dsh-experimental-webworker-packer`.

## Use it

1. Open <https://chernuga.github.io/dsh-web/>. The real web client boots and loads its plugins (a few seconds).
2. Dismiss the **Preview Notice**.
3. Choose **Add API Key**, paste a DeepSeek API key, and save. The provider's model catalog loads and the default model is selected.
4. Chat.

The DeepSeek API allows browser CORS, so model requests go **directly from your browser to `api.deepseek.com`** with your key. This site has no backend that could see the key or your data. The key, settings, sessions and files live in the Worker's in-memory VFS for the lifetime of the tab: **a reload starts a fresh instance** (see Limitations).

## What is verified

- The real shell boots from the official browser runtime (`dsh web: http://…` from the stock entry; host reports `tree active`), under a GitHub-Pages-style subpath (`/dsh-web/`).
- First-run onboarding: Preview Notice → Get started → Add an API key dialog.
- The default **Workspaces → Default workspace** is created inside the virtual filesystem and the composer is shown.
- Entering a key issues a real browser request to `https://api.deepseek.com/models` (a dummy key returns `401`, and the UI correctly reports it).
- Sending a message creates a session and issues `POST https://api.deepseek.com/anthropic/v1/messages`; with a dummy key the UI shows *“API key is invalid”*, confirming the full UI → host-worker → model path.

A real completion requires a valid DeepSeek API key, which is not stored in this repository.

## How the static site is built

```
scripts/pack-image.mjs   pack the shipped "web" profile into the VFS image (image/)
   ├─ roster: web template bundles + optional bundles + every module named by their patches
   ├─ closure walked from the installed DSH 0.3.0-rc.4 packages (pnpm store)
   ├─ worker-safe home patch: session-persistence-jsonl compression=none,
   │  workspace-controller documentsDirectory=/dsh/home/Documents
   └─ output: vfs-image.tar.gz (18 MB) + 67 lazy chunk archives (5 MB)
scripts/build.mjs        assemble site/
   ├─ stock dsh-web-frontend dist (index.html, hashed assets, icons, fonts)
   ├─ the official runtime worker bundle (lib/worker.js → dsh-host-worker.js)
   ├─ dsh-boot.js: bundles src/boot.ts, which spawns the worker and runs the
   │  official connectWorkerHost handshake before the shell module executes
   ├─ vfs-image.tar.gz + lazy/ archives
   └─ overlay/home/… packed into overlays/workspace tar (default workspace README)
scripts/serve.mjs        local static server under /dsh-web/ (GitHub Pages layout)
scripts/deploy-pages.mjs push site/ to the gh-pages branch
```

`src/boot.ts` is the only page-side glue: spawn the host worker, let it mount the image and apply the injection table (`window.__DSH_BOOT__`, the module-loader bootstrap, etc.), then remove the loading overlay once the real UI paints. Everything after that is unmodified DSH.

### Worker-specific configuration

The image's home patch carries two adjustments needed in a browser; nothing else about the profile is changed (no mock model, no disabled onboarding):

- `session-persistence-jsonl.compression: none` — the Worker has no Zstandard codec (from DSH's own `PLATFORM_ENTRY_CONFIG`).
- `workspace-controller.documentsDirectory: /dsh/home/Documents` — the default first-run workspace otherwise asks the OS for the Documents folder via `xdg-user-dir`/PowerShell, which cannot work in a tab.

The data overlay seeds `Documents/deepseek-harness/default-workspace/` with a short `README.md` and `hello.js`.

## Build locally

Requires Node 20.19+ (tested on 26), pnpm, and network access to npm and DeepSeek.

```sh
pnpm install
pnpm pack:image        # ~20 s; writes image/vfs-image.tar.gz + image/lazy/
pnpm build             # writes site/ (~25 MB)
pnpm serve             # http://127.0.0.1:8090/dsh-web/
```

`pnpm build` fails unless the image exists; `pnpm all` runs both steps.

Headless boot check (optional): `node scripts/smoke.mjs` while `pnpm serve` runs. It uses `playwright-core` with a Chromium from `%LOCALAPPDATA%\ms-playwright` (install with `pnpm exec playwright-core install chromium`).

## Deploy to GitHub Pages

The live site is served from the `gh-pages` branch of `Chernuga/dsh-web` (not from a workflow). The source branch is `main`.

```sh
pnpm all
pnpm deploy:pages      # copies site/ into a temp repo and force-pushes gh-pages
```

Pages must be configured once (this is already done for the live site):

```sh
gh api --method POST repos/Chernuga/dsh-web/pages \
  -f "source[branch]=gh-pages" -f "source[path]=/"
```

GitHub serves the branch at `https://<user>.github.io/<repo>/`; the site is built to live under exactly such a prefix — every page asset, the image and the worker URLs are relative to the page, and all harness HTTP traffic is tunneled through the worker rather than fetched from the static origin.

## Limitations (from the official experimental runtime)

These are the published limits of `dsh-experimental-webworker-runtime`, not bugs added here:

- **In-memory only.** Files, sessions, settings and credentials live in the Worker for the current tab. Reload = fresh image. Nothing runs once the tab is closed.
- **No package operations.** `execa` is refused, so you cannot `pnpm install` plugins or run `npm`/`pnpm`. Shell builtins are a browser Worker command table (coreutils subset; no `git`, no loops/functions), not bash. Writes go through the VFS by message.
- **No native integrations.** No native Office conversion, no real Node `vm`/`repl`/`net`/`dns`/`worker_threads`, no PTC Node programs, no native directory pickers. pi-ai provider inference is unavailable; the official DeepSeek API-key route is the working path.
- **No kernel sandbox.** The runtime enforces its own logical VFS permissions; it is not a host-security boundary.
- **Sign-in flow untested.** The DeepSeek *account* sign-in route may or may not complete inside the page; the API-key route is the verified one.
- **Harmless 404:** the sidebar's "open in app" helper fetches `/open-in-app/apps` outside the tunnel; DSH's stock desktop/web client tolerates it.

DSH itself is in preview (`DeepSeek Harness 0.2 is still in preview` notice from the stock client). The packages used here are `0.3.0-rc.4` and are explicitly experimental.

## Layout

```
src/boot.ts                    page bootstrap (worker + handshake)
scripts/pack-image.mjs         VFS image packer
scripts/build.mjs              static site assembly
scripts/serve.mjs              local server under /dsh-web/
scripts/deploy-pages.mjs       gh-pages publisher
scripts/smoke.mjs              headless boot check
overlay/home/…                 files seeded into the default workspace
image/                         generated image + lazy archives (gitignored)
site/                          generated static site (gitignored)
```

DeepSeek Harness is © DeepSeek. This repository only assembles and hosts the published packages on GitHub Pages.
