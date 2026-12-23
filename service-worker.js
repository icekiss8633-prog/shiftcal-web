const CACHE = 'shiftcal-web-v20';
const ASSETS = ['./','./index.html','./styles.css','./shift-engine.js','./stats-engine.js','./holiday-engine.js','./app-utils.js','./storage.js','./calendar-sync.js','./calendar-ui.js','./app.js','./manifest.json','./icons/shiftcal.svg','./icons/shiftcal-180.png','./icons/shiftcal-192.png','./icons/shiftcal-512.png'];
ASSETS.push('./edits.js', './ledger.js', './ledger.css');
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(asset => new Request(asset, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shiftcal-web-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
});
