/* Scriptbook 离线缓存 v9
   策略：
   - 页面（导航）：网络优先，最多等 1.8 秒；超时或失败立刻用缓存，保证不黑屏
   - 代码（js/css/manifest）：文件 URL 带版本号，先用缓存秒开，后台拉新版备用
   - 图标等：缓存优先
   带版本号的 URL 让浏览器无法命中旧的 HTTP 缓存，更新一定会生效。
*/
const CACHE = 'scriptbook-v9';
const V = '13';
const CORE = [
  './',
  './index.html',
  `./app.css?v=${V}`,
  `./app.js?v=${V}`,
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

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function putQuiet(cache, req, res) {
  try { cache.put(req, res).catch(() => {}); } catch (_) { /* ignore */ }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;

  const url = new URL(req.url);
  const isNav = req.mode === 'navigate';
  const isCode = /\.(js|css|webmanifest)$/.test(url.pathname);

  if (isNav) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = (await c.match(req)) || (await c.match('./index.html'));
      try {
        const res = await withTimeout(fetch(req, { cache: 'no-store' }), 1800);
        if (res && res.ok) {
          putQuiet(c, req, res.clone());
          putQuiet(c, './index.html', res.clone());
        }
        return res;
      } catch (_) {
        return hit || fetch(req);
      }
    })());
    return;
  }

  if (isCode) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(req);
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok) putQuiet(c, req, res.clone());
          return res;
        })
        .catch(() => null);
      if (hit) return hit;
      return (await net) || fetch(req);
    })());
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res && res.ok) {
        caches.open(CACHE).then((c) => putQuiet(c, req, res.clone()));
      }
      return res;
    }))
  );
});
