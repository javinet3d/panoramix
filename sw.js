const CACHE_NAME = 'panoramix-v1.4.0';
const SHARE_CACHE = 'panoramix-shared-tmp';
const SHARE_KEY = './_shared-photo';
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
        keys
          .filter((k) => k !== CACHE_NAME && k !== SHARE_CACHE)
          .map((k) => caches.delete(k))
      );
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Web Share Target: recibe fotos compartidas desde Google Photos / Galería
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const formData = await req.formData();
        const file = formData.get('photo');
        if (file && typeof file.arrayBuffer === 'function') {
          const shareCache = await caches.open(SHARE_CACHE);
          const headers = new Headers({
            'Content-Type': file.type || 'image/jpeg',
            'X-Shared-Filename': encodeURIComponent(file.name || 'compartida.jpg')
          });
          await shareCache.put(SHARE_KEY, new Response(file, { headers }));
        }
      } catch (_) {}
      return Response.redirect('./index.html?shared=1', 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isExternalBypass(url)) return;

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
