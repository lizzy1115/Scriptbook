/* Scriptbook 离线缓存
   策略：
   - 页面导航：缓存优先（秒开），同时后台静默拉新版
   - 代码（js/css/manifest）：先用缓存立即返回，同时后台更新，下次打开生效
   - 其他静态资源：缓存优先，未命中再联网
   先出内容再更新，避免网络慢时长时间黑屏。
*/
const CACHE = 'scriptbook-v7';
const CORE = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(CORE))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function revalidate(req) {
  return fetch(req)
    .then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    })
    .catch(() => null);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;

  const url = new URL(req.url);
  const isNav = req.mode === 'navigate';
  const isCode = /\.(js|css|webmanifest)$/.test(url.pathname);

  if (isNav) {
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = (await c.match(req)) || (await c.match('./index.html'));
        const net = revalidate(req);
        if (hit) return hit;
        return (await net) || fetch(req);
      })
    );
    return;
  }

  if (isCode) {
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        const net = revalidate(req);
        if (hit) return hit;
        return (await net) || fetch(req);
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || revalidate(req).then((r) => r || fetch(req)))
  );
});
