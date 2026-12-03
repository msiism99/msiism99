/* 오프라인에서도 화면이 열리도록 앱 파일을 저장해 둔다. 파일을 고치면 CACHE 이름의 숫자를 올린다.
   바이낸스 API 요청은 건드리지 않는다 (가격 데이터는 app.js가 따로 저장한다). */
const CACHE = 'cycle-c-v4';
const SHELL = ['./', 'index.html', 'model.js', 'app.js', 'assets.js', 'news.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/news.json')) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;                      // 저장된 것을 먼저 보여 주고, 뒤에서 새 파일로 바꿔 둔다
  }));
});
