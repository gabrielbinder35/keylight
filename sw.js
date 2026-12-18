// Keeps a full copy of the app for offline use. Online, the newest files are used.
const CACHE = 'keylight-v4';
const FILES = ['./', 'manifest.webmanifest', 'css/app.css', 'icons/180.png', 'icons/192.png', 'icons/512.png',
  ...['app', 'audio', 'dom', 'draw', 'input', 'mic-worker', 'mic-worklet', 'play', 'store'].map((f) => `js/${f}.js`),
  ...['chords', 'detector', 'levels', 'midifile', 'music', 'musicxml', 'notation', 'pack', 'planner', 'scoring', 'session', 'songs'].map((f) => `js/core/${f}.js`)];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'no-cache' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('keylight-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

async function respond(request) {
  const cache = await caches.open(CACHE), saved = await cache.match(request, { ignoreSearch: true });
  const fresh = fetch(request, { cache: 'no-cache' }).then(async (r) => { if (r.ok) await cache.put(request, r.clone()); return r; });
  if (!saved) return fresh;
  fresh.catch(() => {});
  // A weak signal should not hold up practice.
  return Promise.race([fresh.catch(() => saved), new Promise((done) => setTimeout(done, 2500, saved))]);
}
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && new URL(e.request.url).origin === location.origin) e.respondWith(respond(e.request));
});
