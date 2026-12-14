// build: lanyard-mingpai-v175
/**
 * sw.js — Fast zero-flash PWA reopen + atomic versioned deploys (v175).
 *
 * Strategy:
 *   - Navigations (`/`, `/?source=pwa`, invite links): Stale-While-Revalidate against
 *     cached `/index.html` for instant 0ms cold-reopen painting, while validating fresh
 *     HTML in the background (`cache: 'no-store'`). If a newly deployed HTML changes build
 *     version, clients receive `{ type: 'VANE_UPDATE_AVAILABLE' }` without an abrupt
 *     mid-boot `location.reload()` flash.
 *   - Code assets (`/styles/*`, `/src/*.js`): If the URL's exact `?v=` query matches our
 *     precached/stored asset in this version's CACHE, serve in 0ms immediately; static
 *     ES module imports without `?v=` serve Stale-While-Revalidate within the active build
 *     CACHE so cold launch completes in <50ms instead of stalling 5-7s on 15 sequential
 *     `no-store` fetches. If a request carries a newer `?v=` than cached, fetch fresh.
 *   - /vendor/*: Cache-First (immutable Three.js runtime).
 *   - /api/image: Cover Cache-First (excluding SVG/HTML) with bounded LRU eviction.
 *   - Other /api/* routes: Never cached (audio uses Range requests).
 */

const CACHE = 'vplayer-runtime-v175';
const COVER_CACHE = 'vplayer-covers-v3';
const MAX_COVER_ENTRIES = 240;
const BUILD_TAG = 'v175';
const SHELL = [
  '/',
  '/index.html',
  '/styles/vane.css',
  '/manifest.webmanifest',
  '/img/vane.svg',
  '/img/vane-maskable.svg',
  '/img/vane-180.png',
  '/img/vane-192.png',
  '/img/vane-512.png',
  '/img/vane-maskable-512.png',
  '/vendor/three/three.module.min.js',
  '/vendor/three/three.core.js',
  '/src/boot-ios.js',
  '/src/main.js',
  '/src/store.js',
  '/src/api.js',
  '/src/engine.js',
  '/src/dial.js',
  '/src/list.js',
  '/src/lyrics.js',
  '/src/offline.js',
  '/src/lanyard.js',
  '/src/dock.js',
  '/src/glass-icons.js',
];

const VERSIONED_ALIASES = new Set(['/styles/vane.css', '/src/boot-ios.js', '/src/main.js']);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) =>
        Promise.all(
          SHELL.map((u) =>
            fetch(u, { cache: 'reload' })
              .then(async (res) => {
                if (!res.ok) return null;
                await c.put(u, res.clone());
                if (VERSIONED_ALIASES.has(u)) {
                  await c.put(`${u}?v=${BUILD_TAG}`, res);
                }
                return null;
              })
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (n) =>
              (n.startsWith('vplayer-runtime-') && n !== CACHE) ||
              n === 'vplayer-covers-v1' ||
              n === 'vplayer-covers-v2'
          )
          .map((n) => caches.delete(n))
      );
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })()
  );
});

async function notifyClients(payload) {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    for (const c of clients) c.postMessage(payload);
  } catch {
    /* ignore client messaging failures */
  }
}

function extractHtmlBuild(htmlText) {
  return (
    htmlText.match(/data-app-version=["'](v\d+)["']/i)?.[1] ||
    htmlText.match(/\/src\/main\.js\?v=(v\d+)/i)?.[1] ||
    ''
  );
}

/**
 * Instant cached shell on cold reopen, while validating fresh HTML in background.
 * When `?fresh=1` is passed (explicit manual refresh), wait for network first.
 */
async function handleNavigation(event) {
  const cache = await caches.open(CACHE);
  const url = new URL(event.request.url);
  const forceFresh = url.searchParams.get('fresh') === '1';
  const cached = await cache.match('/index.html');

  const revalidate = (async () => {
    try {
      const fresh = await fetch('/index.html', { cache: 'no-store' });
      const ct = (fresh.headers.get('content-type') || '').toLowerCase();
      if (fresh.ok && ct.includes('text/html')) {
        const freshText = await fresh.clone().text();
        const freshVer = extractHtmlBuild(freshText);
        await cache.put('/index.html', fresh.clone());
        if (freshVer && freshVer !== BUILD_TAG) {
          await self.registration.update().catch(() => {});
          await notifyClients({ type: 'VANE_UPDATE_AVAILABLE', version: freshVer });
        }
      }
      return fresh;
    } catch {
      return null;
    }
  })();

  if (cached && !forceFresh) {
    event.waitUntil(revalidate);
    return cached;
  }

  const net = await revalidate;
  return net || cached || Response.error();
}

async function pruneCoverCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_COVER_ENTRIES) return;
    const excess = keys.length - MAX_COVER_ENTRIES;
    await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
  } catch {
    /* ignore cover eviction errors */
  }
}

function canonicalCodeKey(request) {
  try {
    const u = new URL(request.url);
    u.searchParams.delete('v');
    return u.toString();
  } catch {
    return request;
  }
}

/**
 * Serve same-build CSS/JS immediately from the versioned runtime cache so cold
 * reopen hits zero network blocking; revalidate unversioned module imports in
 * the background and never return stale code for a newer explicit `?v=` query.
 */
async function handleCodeAsset(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const url = new URL(request.url);
  const reqVer = url.searchParams.get('v');
  const key = canonicalCodeKey(request);

  if (reqVer) {
    const exactHit = await cache.match(request);
    if (exactHit) return exactHit;
    if (reqVer === BUILD_TAG) {
      const canonicalHit = await cache.match(key);
      if (canonicalHit) return canonicalHit;
    }
    try {
      const res = await fetch(request, { cache: 'no-store' });
      if (res.ok) {
        await cache.put(request, res.clone());
        if (reqVer === BUILD_TAG) await cache.put(key, res.clone());
      }
      return res;
    } catch {
      return (await cache.match(request)) || (await cache.match(key)) || Response.error();
    }
  }

  const hit = await cache.match(key);
  const network = fetch(request, { cache: 'no-store' })
    .then(async (res) => {
      if (res.ok) await cache.put(key, res.clone());
      return res;
    })
    .catch(() => null);

  if (hit) {
    event.waitUntil(network);
    return hit;
  }
  const res = await network;
  return res || (await cache.match(request, { ignoreSearch: true })) || Response.error();
}

/** Immutable vendored packages (e.g. Three.js) load from Cache Storage first in 0ms. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    return Response.error();
  }
}

/** Paint from cache, refresh in the background. */
async function staleWhileRevalidate(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);

  const network = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => null);

  if (hit) {
    event.waitUntil(network);
    return hit;
  }
  const res = await network;
  return res || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== location.origin) return;

  // Cache immutable album covers locally in Cache Storage (keyed without token)
  // so Dial, Lock Screen, and list covers load in 0ms and survive offline.
  if (url.pathname === '/api/image') {
    event.respondWith(
      (async () => {
        let cache = null;
        let cacheKey = url.href;
        try {
          cache = await caches.open(COVER_CACHE);
          const keyUrl = new URL(url.href);
          keyUrl.searchParams.delete('token');
          cacheKey = keyUrl.toString();
          const hit = await cache.match(cacheKey);
          if (hit) {
            const hitCt = (hit.headers.get('content-type') || '').toLowerCase();
            if (!hitCt.includes('svg') && !hitCt.includes('html')) return hit;
            await cache.delete(cacheKey).catch(() => {});
          }
        } catch {
          cache = null;
        }
        try {
          const res = await fetch(request);
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (cache && res.ok && !ct.includes('svg') && !ct.includes('html')) {
            try {
              await cache.put(cacheKey, res.clone());
              await pruneCoverCache(cache);
            } catch {
              /* Ignore Cache Storage quota errors; still return fetched cover */
            }
          }
          return res;
        } catch {
          return (await caches.match('/img/vane-512.png')) || Response.error();
        }
      })()
    );
    return;
  }

  // Never intercept other API routes. Audio relays use Range; interception breaks seeking.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (url.pathname.startsWith('/vendor/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (/\.(css|js)$/.test(url.pathname)) {
    event.respondWith(handleCodeAsset(event));
    return;
  }

  if (/\.(svg|woff2?|png|webmanifest)$/.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event));
  }
});
