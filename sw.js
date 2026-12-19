const CACHE_NAME = 'widefix-v1.0.0';
const CORE_ASSETS = ['./index.html', './manifest.json'];
const OPTIONAL_ASSETS = ['./icon-192.png', './icon-512.png', './icon-maskable-512.png'];

function isExternalBypass(url) {
  const h = url.hostname;
  if (h.includes('firebaseio.com') || h.includes('firebaseapp.com') || h.includes('firestore.googleapis.com')) {
    return true;
  }
  if (h.includes('googleapis.com') && !h.includes('fonts.googleapis.com')) {
    return true;
  }
  return false;
}

function isCacheable(reqUrl, res) {
  if (!res || res.status !== 200 || res.redirected) return false;
  const sameOrigin = reqUrl.origin === self.location.origin;
  const allowedRemote = reqUrl.hostname.endsWith('gstatic.com') || reqUrl.hostname.endsWith('fonts.googleapis.com');
  return sameOrigin || allowedRemote;
}

async function sanitizeRedirected(res) {
  if (!res || !res.redirected) return res;
  const blob = await res.blob();
  const headers = new Headers(res.headers);
  return new Response(blob, {
    status: res.status,
    statusText: res.statusText,
    headers
  });
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const url of CORE_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' }));
    }
    const indexRes = await cache.match('./index.html');
    if (indexRes) {
      await cache.put('./', indexRes.clone());
    }
    for (const url of OPTIONAL_ASSETS) {
      await cache.add(new Request(url, { cache: 'reload' })).catch(() => {});
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const hasIndex = await cache.match('./index.html', { ignoreSearch: true });
    if (hasIndex) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      );
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isExternalBypass(url)) return;

  // Navegación: offline-first estricto
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match('./index.html', { ignoreSearch: true })) ||
        (await cache.match('./', { ignoreSearch: true })) ||
        (await cache.match('index.html', { ignoreSearch: true }));

      const refreshPromise = fetch(new Request('./index.html', { cache: 'no-cache' }))
        .then(async (netRes) => {
          if (isCacheable(new URL('./index.html', self.location.href), netRes)) {
            await cache.put('./index.html', netRes.clone());
            await cache.put('./', netRes.clone());
          }
          return netRes;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(refreshPromise);
        return sanitizeRedirected(cached);
      }

      try {
        const netRes = await fetch(req);
        if (isCacheable(url, netRes)) {
          await cache.put('./index.html', netRes.clone());
          await cache.put('./', netRes.clone());
        }
        return sanitizeRedirected(netRes);
      } catch (err) {
        return new Response('Sin conexión y sin copia en caché.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  // Estáticos: cache-first con refresco en segundo plano
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });

    const refreshPromise = fetch(req)
      .then(async (netRes) => {
        if (isCacheable(url, netRes)) {
          await cache.put(req, netRes.clone());
        }
        return netRes;
      })
      .catch(() => null);

    if (cached) {
      event.waitUntil(refreshPromise);
      return cached;
    }

    const netRes = await refreshPromise;
    if (netRes) return netRes;

    return new Response('Recurso no disponible sin conexión.', {
      status: 504,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  })());
});
