export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function registerServiceWorker(onUpdateReady: (apply: () => void) => void): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const start = () => {
    void navigator.serviceWorker.register('./sw.js').then((registration) => {
      const notify = (worker: ServiceWorker) => onUpdateReady(() => {
        worker.postMessage('SKIP_WAITING');
        navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
      });
      if (registration.waiting && navigator.serviceWorker.controller) notify(registration.waiting);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) notify(installing);
        });
      });
    }).catch(() => undefined);
  };
  // React effects can run after window load already fired; don't wait for it blindly.
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

/** Files shared into the installed PWA (Android share sheet) via SW inbox. */
export async function takeSharedFiles(): Promise<File[]> {
  if (!('caches' in window)) return [];
  try {
    const cache = await caches.open('lumina-share-inbox');
    const keys = await cache.keys();
    const files: File[] = [];
    for (const request of keys) {
      const response = await cache.match(request);
      if (!response) continue;
      const blob = await response.blob();
      const name = decodeURIComponent(response.headers.get('x-file-name') ?? 'shared-media');
      files.push(new File([blob], name, { type: blob.type }));
      await cache.delete(request);
    }
    return files;
  } catch { return []; }
}

export function onLaunchFiles(handler: (files: File[]) => void): void {
  const launchQueue = (window as unknown as {
    launchQueue?: { setConsumer: (cb: (params: { files: FileSystemFileHandle[] }) => void) => void };
  }).launchQueue;
  launchQueue?.setConsumer((params) => {
    void Promise.all(params.files.map((h) => h.getFile())).then(handler).catch(() => undefined);
  });
}
