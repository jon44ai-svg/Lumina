import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';

/** Generates dist/sw.js with a precache manifest of the hashed bundle
 * (app shell + JS/CSS + WASM + worker chunks) so the installed PWA,
 * including the encoder, works fully offline after first load. */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'lumina-sw',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const precache = ['./', './index.html', './manifest.webmanifest',
        './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png',
        ...assets.map((a) => `./${a}`)];
      const version = createHash('sha256').update(precache.join('|')).digest('hex').slice(0, 12);
      const source = swSource(version, precache);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

function swSource(version: string, precache: string[]): string {
  return `
const CACHE = 'lumina-${version}';
const SHARE_CACHE = 'lumina-share-inbox';
const PRECACHE = ${JSON.stringify(precache)};
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await Promise.allSettled(PRECACHE.map((url) => cache.add(new URL(url, self.registration.scope).href)));
  }));
});
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('lumina-') && k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open(SHARE_CACHE);
        const files = form.getAll('media').filter((f) => f instanceof File);
        for (let i = 0; i < files.length; i++) {
          await cache.put(new URL('./shared/' + i, self.registration.scope).href,
            new Response(files[i], { headers: { 'x-file-name': encodeURIComponent(files[i].name), 'content-type': files[i].type || 'application/octet-stream' } }));
        }
      } catch (e) { /* fall through to app */ }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(async () =>
      (await caches.match(new URL('./index.html', self.registration.scope).href)) || Response.error()));
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    const response = await fetch(event.request);
    if (response.ok) {
      const cache = await caches.open(CACHE);
      cache.put(event.request, response.clone());
    }
    return response;
  })());
});
`;
}

export default defineConfig({
  base: './',
  plugins: [react(), serviceWorkerPlugin()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
