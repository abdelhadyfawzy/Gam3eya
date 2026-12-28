/* ==========================================================================
   جمعيتي — sw.js
   بيحفظ ملفات التطبيق على الجهاز أول مرة، وبعد كده بيفتح من الكاش حتى لو
   النت مقفول. مفيش أي طلب لموقع تاني: كل الملفات من نفس الفولدر، وطلبات
   Firebase (googleapis) بتعدي على طول من غير ما نلمسها.

   مهم: الـ worker ده بيخدم التطبيق بس. أي ملف تاني في نفس الفولدر
   (زي firestore-rules.txt) بيتفتح من الشبكة عادي، ومش بيترجع مكانه
   index.html. قبل كده كان بيبلع أي تنقل، وده اللي خلى ملف الـ rules
   يفتح التطبيق بدل النص.

   لو نزّلت تحديث للتطبيق: غيّر رقم النسخة تحت (v4 → v5). رقم جديد =
   كاش جديد، والقديم بيتمسح لوحده وقت التنشيط.
   ========================================================================== */
var CACHE = 'gam3eya-v16';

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
  if (url.origin !== self.location.origin) return; // Firebase وأي حاجة بره: مش شغلنا

  var scope = new URL(self.registration.scope).pathname; // مثلًا /Gam3eya/
  var path = url.pathname;

  /* تنقل بين صفحات: بنرد من الكاش على التطبيق نفسه بس (الجذر أو index.html).
     أي مسار تاني — ملف .txt أو .rules أو صورة أو أي حاجة نضيفها بعدين —
     بنسيبه للشبكة زي أي طلب عادي، مش بنرجّعله index.html. */
  if (req.mode === 'navigate') {
    if (path !== scope && path !== scope + 'index.html') return;
    e.respondWith(
      caches.match('./index.html').then(function (hit) {
        return hit || fetch(req);
      })
    );
    return;
  }

  /* المانيفست: من الشبكة دايماً، ومش بيتخزن في الكاش خالص.
     ليه: كروم بيقرا المانيفست عشان يحسب هوية التطبيق (id) وقت التثبيت،
     ولو قراه من كاش قديم بيحسب الهوية القديمة ويفتكر التطبيق متثبت. */
  if (path.slice(-13) === 'manifest.json') return;

  /* الملفات: الكاش الأول، وبعدين الشبكة. ولو الاتنين فشلوا بنرجّع خطأ
     عادي بدل ما نرجّع الصفحة، عشان ما نبلعش أي ملف بالغلط. */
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
        return new Response('offline', { status: 503, statusText: 'offline' });
      });
    })
  );
});
