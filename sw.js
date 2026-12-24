// Sovellus avautuu puhelimen muistista ja päivittyy taustalla, kun verkko toimii.
// Karttapaketit (.bin) hoitaa sovellus.js.
const VARASTO = 'kivikartta-kuori-v3';
const TIEDOSTOT = ['./', 'index.html', 'tyyli.css', 'sovellus.js', 'piirto.js', 'leaflet.js', 'leaflet.css', 'kivet.json', 'aineisto.json', 'manifest.webmanifest', 'kuvake-192.png', 'kuvake-512.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(VARASTO).then(c => c.addAll(TIEDOSTOT.map(t => new Request(t, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('kivikartta-kuori-') && k !== VARASTO).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('.bin')) return;
  e.respondWith((async () => {
    const c = await caches.open(VARASTO), vanha = await c.match(e.request, { ignoreSearch: true });
    const uusi = fetch(e.request, { cache: 'no-cache' }).then(async r => { if (r.ok) await c.put(e.request, r.clone()); return r; });
    if (vanha) { e.waitUntil(uusi.catch(() => { })); return vanha; }
    return uusi;
  })());
});
