// Service worker: sovelluksen kuori välimuistiin, ja karttatiilet cache-first-periaatteella,
// jotta kerran ladattu alue toimii myös heikolla mobiiliyhteydellä.
const APP_CACHE = 'app-v1';
const TILE_CACHE = 'tiles-v1';
// 3D-mallit (public/models) välimuistista ensin: ne muuttuvat harvoin. Vaihda nimi, kun malleja päivitetään.
const MODEL_CACHE = 'models-v1';
const MAX_TILES = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== APP_CACHE && k !== TILE_CACHE && k !== MODEL_CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

function isTile(url) {
  if (url.hostname === 'tiles.openfreemap.org') return url.pathname.endsWith('.pbf');
  if (url.hostname === 'paikkatiedot.ymparisto.fi') return true;
  if (url.hostname === 'elevation-tiles-prod.s3.amazonaws.com') return true;
  return /tile\.openstreetmap\.org|tile\.opentopomap\.org|arcgisonline\.com|maanmittauslaitos\.fi/.test(url.hostname);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  if (isTile(url)) {
    e.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok) {
          cache.put(e.request, res.clone());
          cache.keys().then((keys) => { if (keys.length > MAX_TILES) cache.delete(keys[0]); });
        }
        return res;
      })
    );
    return;
  }

  if (url.origin === self.location.origin && url.pathname.includes('/models/')) {
    e.respondWith(
      caches.open(MODEL_CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Verkko ensin, välimuisti varalla (uusin versio aina kun yhteys on).
    // Sivu itse tarkistetaan aina palvelimelta: selaimen oma välimuisti antaisi vanhan sivun 10 minuuttia julkaisun jälkeen.
    const req = e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(APP_CACHE).then((c) => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html')))
    );
  }
});
