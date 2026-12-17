/**
 * Pre-Cordis page bootstrap for the real DSH web client.
 *
 * The stock web shell expects `window.__DSH_BOOT__` etc. to have been injected by
 * a hosting Node server. Here the official browser Web Worker runtime is the
 * host: this module spawns its worker, lets it mount the packed VFS image, and
 * waits for the handshake that applies the same injection table. The untouched
 * DSH shell entry then runs (it is the next module script in index.html).
 */
import {
  connectWorkerHost,
  IMAGE_FILE_NAME,
} from '@deepseek-ai/dsh-experimental-webworker-runtime/client';

const status = document.getElementById('dsh-boot-status');
const message = document.getElementById('dsh-boot-message');

function showFailure(reason: unknown): void {
  const text = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  console.error('[dsh-web] boot failed:', reason);
  if (!status || !message) return;
  status.classList.add('error');
  status.style.display = 'grid';
  message.textContent = `DeepSeek Harness failed to start.\n\n${text}`;
}

if (!status || !message) {
  console.error('[dsh-web] boot status elements are missing');
} else {
  window.addEventListener('unhandledrejection', (event) => {
    if (document.getElementById('dsh-boot-status')) showFailure(event.reason);
  });
  try {
    const worker = new Worker(new URL('./dsh-host-worker.js', import.meta.url), {
      name: 'dsh-host',
      type: 'module',
    });
    worker.addEventListener('error', (event) => {
      showFailure(new Error(event.message || 'The host Web Worker failed to start.'));
    });
    await connectWorkerHost(worker, {
      image: new URL(`./${IMAGE_FILE_NAME}`, document.baseURI),
      overlays: [new URL('./overlays/workspace.tar.gz', document.baseURI)],
    });

    // The shell entry runs after this module. Keep the overlay until the real UI
    // has actually painted something into #root.
    const root = document.getElementById('root');
    const reveal = (): void => {
      if (root && root.childElementCount > 0) {
        status.remove();
        observer.disconnect();
      }
    };
    const observer = new MutationObserver(reveal);
    if (root) observer.observe(root, { childList: true });
    reveal();
    window.setTimeout(() => {
      if (status.isConnected && root && root.childElementCount > 0) status.remove();
    }, 60_000);
  } catch (error) {
    showFailure(error);
    throw error;
  }
}
