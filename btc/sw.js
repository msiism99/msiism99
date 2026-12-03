/* 오프라인에서도 화면이 열리도록 앱 파일을 한 묶음으로 저장해 둔다.
   파일을 고치면 CACHE 이름의 숫자를 반드시 올린다. 그래야 설치된 앱이 새 묶음을 통째로 다시 받는다
   (받는 것은 앱을 연 직후이고, 새 화면은 그다음에 열 때 보인다).

   묶음은 설치할 때 한 번만, 브라우저의 임시 저장을 거치지 않고 받는다. 파일을 하나씩 따로 갱신하면
   새 파일과 예전 파일이 섞여 화면이 비는 일이 생긴다 (2026-12-03, 뉴스 탭을 올린 직후 실제로 발생).
   다른 주소(바이낸스, 깃허브의 뉴스 자료 등)의 요청은 건드리지 않는다. */
const CACHE = 'cycle-c-v5';
const SHELL = ['./', 'index.html', 'model.js', 'app.js', 'assets.js', 'news.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
