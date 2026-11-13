/* global CACHE, FILES */
// GadgetLab's service worker (spec §10, "Offline use"): it caches the app
// shell, the wasm file, the help pages and the examples, so that the app
// works without a network. The build puts two lines above this text:
//   const CACHE = 'gadgetlab-<hash of the build>';
//   const FILES = [<every file of the build, relative to this script>];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('gadgetlab-') && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const scope = new URL('./', self.location.href);
  // only the app's own files; links and library includes go to the network
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // the page itself, whatever its query string
      const key = request.mode === 'navigate' ? new URL('./index.html', scope).href : request;
      // one copy per URL is stored, so a `Vary` header of the server must not hide it
      const hit = await cache.match(key, {
        ignoreSearch: request.mode === 'navigate',
        ignoreVary: true,
      });
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    })(),
  );
});
