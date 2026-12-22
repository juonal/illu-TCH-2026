// 離線快取：核心檔預先快取，其餘（品牌圖示）用過就存
const VER = 'it26-core-v17';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'data/booths.js', 'manifest.webmanifest',
  'data/layout.js', 'images/icon-192.png', 'images/icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VER).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('it26-core-') && k !== VER).map(k => caches.delete(k))))
    // 舊版「下載離線資料」曾把程式檔放進 it26-runtime，這裡清掉，只留圖片
    .then(() => caches.open('it26-runtime')).then(c => c.keys().then(rs => Promise.all(rs.filter(r => !/\.(png|jpe?g|webp|gif|svg)$/i.test(new URL(r.url).pathname)).map(r => c.delete(r)))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isCore = req.mode === 'navigate' || /\.(html|js|css|webmanifest)$/.test(new URL(req.url).pathname);
  if (isCore) {
    // 程式與資料：先用網路（拿到最新版），沒網路就用快取
    e.respondWith(fetch(req, {cache: 'no-cache'}).then(r => { if (r.ok) { const cp = r.clone(); caches.open(VER).then(c => c.put(req, cp)); } return r; })
      .catch(() => caches.open(VER).then(c => c.match(req, {ignoreSearch: true}).then(r => r || c.match('index.html')))));
  } else {
    // 圖片：先用快取
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open('it26-runtime').then(c => c.put(req, cp)); } return res; })));
  }
});
