// One-time migration of already downloaded shared media from the former precache.
// Copy locally before Workbox removes entries during activation; no media network requests.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const directory = new URL(scope).pathname;
    const destination = await caches.open('lusolex-media-v1-' + directory);
    for (const name of await caches.keys()) {
      if (!name.startsWith('workbox-precache-') || !name.endsWith(scope)) continue;
      const previous = await caches.open(name);
      for (const request of await previous.keys()) {
        const url = new URL(request.url);
        if (!url.pathname.startsWith(directory + 'shared-media/')) continue;
        url.search = '';
        if (await destination.match(url.href)) continue;
        const response = await previous.match(request);
        if (response) await destination.put(url.href,response);
      }
    }
  })().catch(() => { /* An app update must succeed even if optional media storage is full. */ }));
});
