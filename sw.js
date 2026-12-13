/* ==========================================================================
   جمعيتي — sw.js
   بيحفظ ملفات التطبيق على الجهاز أول مرة، وبعد كده بيفتح من الكاش
   حتى لو النت مقفول. مفيش أي طلب لموقع تاني: كل الملفات من نفس الفولدر.

   لو نزّلت تحديث للتطبيق: غيّر رقم النسخة تحت (v1 → v2). رقم جديد =
   كاش جديد، والقديم بيتمسح لوحده وقت التنشيط.
   ========================================================================== */
var CACHE = 'gam3eya-v3';

var FILES = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './fonts.css',
  './Cairo-800.woff2',
  './Tajawal-400.woff2',
  './Tajawal-700.woff2',
  './firebase-app-compat.js',
  './firebase-auth-compat.js',
  './firebase-firestore-compat.js',
  './firebase-config.js',
  './manifest.json',
  './icon-32.png',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(FILES);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return k === CACHE ? null : caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // مفيش أي حاجة من بره

  // أي تنقل بين صفحات: رجّع index.html من الكاش
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match('./index.html').then(function (hit) {
        return hit || fetch(req);
      })
    );
    return;
  }

  // الملفات: الكاش الأول، وبعدين الشبكة
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html');
      });
    })
  );
});
