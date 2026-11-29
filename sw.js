const SHELL_CACHE = 'music-shell-v1';
const OFFLINE_CACHE = 'music-offline-v1';
const PRELOAD_CACHE = 'music-preload-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/app.js',
  './js/player.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const allowed = new Set([SHELL_CACHE, OFFLINE_CACHE, PRELOAD_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (!allowed.has(key)) {
            return caches.delete(key);
          }
        })
      )
    ).then(() => self.clients.claim())
  );
});

async function buildRangeResponse(cachedResponse, rangeHeader) {
  const buf = await cachedResponse.arrayBuffer();
  const total = buf.byteLength;
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!match) {
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': cachedResponse.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
      },
    });
  }

  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : total - 1;

  if (Number.isNaN(start)) start = 0;
  if (Number.isNaN(end) || end >= total) end = total - 1;

  if (start >= total || start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  const sliced = buf.slice(start, end + 1);
  return new Response(sliced, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': cachedResponse.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(sliced.byteLength),
      'Accept-Ranges': 'bytes',
    },
  });
}

async function handleAudioRequest(request) {
  const url = request.url;
  const rangeHeader = request.headers.get('range');

  const offlineCache = await caches.open(OFFLINE_CACHE);
  let cached = await offlineCache.match(url);

  if (!cached) {
    const preloadCache = await caches.open(PRELOAD_CACHE);
    cached = await preloadCache.match(url);
  }

  if (cached) {
    if (rangeHeader) {
      return buildRangeResponse(cached, rangeHeader);
    }
    return cached;
  }

  return fetch(request);
}

async function handleCatalogRequest(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const networkResponse = await fetch(request, { cache: 'no-cache' });
    if (networkResponse && networkResponse.ok) {
      // Lưu URL chuẩn không kèm query ?t=... để dùng khi offline
      const cleanUrl = new URL(request.url);
      cleanUrl.search = '';
      await cache.put(cleanUrl.toString(), networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cleanUrl = new URL(request.url);
    cleanUrl.search = '';
    const cached = await cache.match(cleanUrl.toString());
    if (cached) return cached;
    return new Response(
      JSON.stringify({ version: 1, totalTracks: 0, totalBytes: 0, playlists: [], tracks: [] }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/music/')) {
    event.respondWith(handleAudioRequest(request));
    return;
  }

  if (url.pathname.endsWith('/data/catalog.json')) {
    event.respondWith(handleCatalogRequest(request));
    return;
  }

  // Shell & covers: Cache-first với cập nhật nền nhẹ (stale-while-revalidate cho shell)
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) {
        // Cập nhật ngầm các file app shell khi có mạng
        fetch(request)
          .then((res) => {
            if (res && res.ok) cache.put(request, res);
          })
          .catch(() => {});
        return cached;
      }
      const network = await fetch(request);
      if (network && network.ok) {
        cache.put(request, network.clone());
      }
      return network;
    })
  );
});
