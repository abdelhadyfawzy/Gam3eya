/* ==========================================================================
   جمعيتي — app.js  (الجزء ١: الأساسيات والبيانات)
   جمعية شهرية متعددة الأعضاء على Firebase:
     • Firestore للبيانات (الجمعية، الأعضاء، الدفعات)
     • صور التحويل جوه Firestore نفسه (مستند لكل صورة، من غير أي تخزين خارجي)
     • Anonymous auth: كل عضو بيدخل من غير باسورد، ومعاه uid ثابت على جهازه

   كل البيانات تحت circles/{CODE}/... والكود هو المفتاح: اللي معاه الكود
   بيشوف الجمعية، واللي معاهوش مايشوفش حاجة (الـ Rules هي اللي بتمنع).

   الجزء ٢ فيه الشاشات والأحداث.
   ========================================================================== */
(function () {
  'use strict';

  /* ================= ١. ثوابت ================= */
  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
                'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var AR = '٠١٢٣٤٥٦٧٨٩';
  var MAX_COUNT = 30;
  var CODE_LEN = 6;
  var CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // من غير I/O/0/1
  var LS = { code: 'g3-circle-v1', tab: 'g3-tab-v1', list: 'g3-circles-v1', last: 'g3-last-v1' };

  /* ================= ٢. أدوات ================= */
  function ar(v) { return String(v).replace(/[0-9]/g, function (d) { return AR.charAt(+d); }); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function group(n) {
    var s = String(Math.round(n || 0)), out = '', i;
    for (i = 0; i < s.length; i++) {
      if (i > 0 && (s.length - i) % 3 === 0) out += ',';
      out += s.charAt(i);
    }
    return out;
  }
  function money(n) { return ar(group(n)); }
  // نصيب ممكن يطلع بكسر (مبلغ فردي ÷ ٢): بنعرضه بمنزلة عشرية واحدة
  function moneyS(n) {
    var v = Math.round((+n || 0) * 100) / 100;
    if (v === Math.floor(v)) return money(v);
    var i = Math.floor(v), f = Math.round((v - i) * 10);
    return ar(group(i)) + '٫' + ar(f);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function todayKey() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function ymAdd(key, n) {
    var y = +key.slice(0, 4), m = +key.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + pad2(m + 1);
  }
  function ymDiff(a, b) { return (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)); }
  function ymLabel(k) { return MONTHS[+k.slice(5, 7) - 1] + ' ' + ar(k.slice(0, 4)); }
  function ymName(k) { return MONTHS[+k.slice(5, 7) - 1]; }
  function toNum(v) {
    return parseFloat(String(v).replace(/[٠-٩]/g, function (d) { return AR.indexOf(d); }).replace(/[^\d.]/g, '')) || 0;
  }
  function normCode(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN); }
  function newCode() {
    var out = '', i, buf = null;
    if (window.crypto && window.crypto.getRandomValues) {
      buf = new Uint8Array(CODE_LEN);
      window.crypto.getRandomValues(buf);
    }
    for (i = 0; i < CODE_LEN; i++) {
      var n = buf ? buf[i] : Math.floor(Math.random() * 256);
      out += CODE_CHARS.charAt(n % CODE_CHARS.length);
    }
    return out;
  }
  function isNumericPhone(s) { return /^[\d+\s-]{6,}$/.test(String(s || '')); }

  // نسخ للحافظة: WebView أحيانًا ماعندهاش clipboard API
  function copyText(txt, done) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = txt;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        if (done) done(true);
      } catch (e) { if (done) done(false); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { if (done) done(true); }, fallback);
    } else fallback();
  }

  /* ================= ٣. الحالة ================= */
  var S = {
    uid: null,
    code: null,
    circle: null,
    members: [],
    payments: {},     // { '2026-12': { uid: {paidAt, receiptUrl, amount, receiptPath} } }
    month: todayKey(),
    tab: 'month',
    page: null,       // صفحة جوه التاب: {type:'member', id} | {type:'order'} | {type:'receipt', url}
    joinMode: 'home', // home | join | create
    homeChecking: false, // بنتأكد من جمعياته على السيرفر
    busy: false,
    err: '',
    conn: 'ok',       // ok | off
    note: '',         // ملاحظة هادية تحت (زي: شيلنا جمعية من الليستة)
    ready: false,     // Firebase مظبوط
    booted: false
  };

  var app = document.getElementById('app');
  var db = null, auth = null;
  var unsubs = [];

  function cfg() { return window.firebaseConfig || {}; }
  function cfgReady() {
    var c = cfg();
    return !!(c.apiKey && c.projectId && c.appId && c.apiKey.length > 10);
  }

  /* ================= ٤. تشغيل Firebase ================= */
  function boot() {
    if (!cfgReady()) { S.booted = true; render(); return; }
    try {
      firebase.initializeApp(cfg());
      auth = firebase.auth();
      db = firebase.firestore();
      try { db.enablePersistence({ synchronizeTabs: true }).catch(function () {}); } catch (e) {}
      S.ready = true;
      auth.onAuthStateChanged(function (u) {
        if (u) {
          S.uid = u.uid; S.booted = true;
          /* كل مرة بيفتح التطبيق بيقف على ليستة جمعياته، مش جوه آخر جمعية
             فتحها. الليستة بتتأكد من السيرفر هنا (موجودة؟ هو عضو؟). */
          render();
          refreshSaved();
        } else {
          auth.signInAnonymously().catch(function (e) {
            S.booted = true; S.err = friendly(e); render();
          });
        }
      });
    } catch (e) {
      S.booted = true; S.err = friendly(e); render();
    }
  }

  function friendly(e) {
    var m = (e && (e.code || e.message)) || 'خطأ';
    if (String(m).indexOf('auth/') === 0) {
      if (String(m).indexOf('admin-restricted') > -1) return 'لازم تفعّل الدخول المجهول (Anonymous) في Firebase.';
      if (String(m).indexOf('api-key') > -1) return 'مفتاح Firebase مش مظبوط. راجع firebase-config.js.';
      if (String(m).indexOf('operation-not-allowed') > -1) return 'الدخول المجهول مقفول في Firebase. فعّله من Authentication.';
    }
    if (String(m).indexOf('permission-denied') > -1) return 'مش مسموح بالعملية دي. راجع الـ Rules.';
    if (String(m).indexOf('unavailable') > -1) return 'النت واقف أو السيرفر مش بيرد.';
    if (String(m).indexOf('failed-precondition') > -1) return 'محتاج تفعّل Firestore في Firebase.';
    return String(m);
  }

  /* ================= ٥. الربط بالجمعية ================= */
  function attach(code) {
    if (!code || code.length !== CODE_LEN) { render(); return; }
    detach();
    S.code = code;
    S.circle = null; S.members = []; S.payments = {};
    try { localStorage.setItem(LS.code, code); } catch (e) {}
    render();

    var ref = db.collection('circles').doc(code);

    unsubs.push(ref.onSnapshot(function (snap) {
      S.conn = 'ok';
      if (!snap.exists) {
        S.circle = null;
        S.err = 'الجمعية ' + code + ' مش موجودة. اتأكد من الكود أو اعمل جمعية جديدة.';
        dropCircle(code);
        detach();
        render();
        return;
      }
      S.circle = snap.data();
      saveCircle(code, S.circle.name || '', S.circle.adminUid === S.uid);
      if (!S.month) S.month = todayKey();
      render();
    }, function (e) {
      S.conn = 'off'; S.err = friendly(e); render();
    }));

    unsubs.push(ref.collection('members').onSnapshot(function (q) {
      S.members = q.docs.map(function (d) {
        var v = d.data() || {};
        // name2 / phone2: الشخص التاني في نفس الدور (اختياري).
        return { id: d.id, name: v.name || '', phone: v.phone || '',
                 name2: v.name2 || '', phone2: v.phone2 || '', joinedAt: v.joinedAt || null };
      });
      patchEntry(code, { members: q.size }); // عشان العدد في الليستة يفضل صح
      render();
    }, function (e) { S.conn = 'off'; S.err = friendly(e); render(); }));

    unsubs.push(ref.collection('payments').onSnapshot(function (q) {
      var map = {};
      q.docs.forEach(function (d) {
        var v = d.data() || {};
        if (!v.month || !v.uid) return;
        if (!map[v.month]) map[v.month] = {};
        map[v.month][v.uid] = v;
      });
      S.payments = map;
      render();
    }, function (e) { S.conn = 'off'; S.err = friendly(e); render(); }));
  }

  /* ================= ٥.١ جمعياتي: الليستة والتحقق منها ================= */
  /* الليستة محفوظة على الجهاز، ومفيش طريقة نعدّد بيها جمعيات على السيرفر:
     الـ Rules بتمنع الـ list على circles عن قصد. فكل مرة التطبيق بيفتح،
     بنقرا كل جمعية من الليستة: موجودة؟ هو عضو فيها؟ وبنحدّث الاسم والدور
     وعدد الأعضاء من السيرفر. اللي مش موجودة أو مش هو عضو فيها بتتشال.

     النتيجة: جمعية دخلها من جهاز تاني مش هتظهر هنا غير لما يكتب كودها
     مرة واحدة على الجهاز ده. ده مقصود — مفيش تخفيف للـ Rules عشانه. */
  function patchEntry(code, patch) {
    var arr = savedList(), hit = false, k;
    arr = arr.map(function (x) {
      if (x.code !== code) return x;
      hit = true;
      var o = {};
      for (k in x) if (Object.prototype.hasOwnProperty.call(x, k)) o[k] = x[k];
      for (k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) o[k] = patch[k];
      return o;
    });
    if (hit) writeList(arr);
    return hit;
  }

  var refreshing = false;
  function refreshSaved(cb) {
    if (refreshing) { if (cb) cb([]); return; }
    var arr = savedList();
    if (!arr.length) { S.homeChecking = false; render(); if (cb) cb([]); return; }
    refreshing = true;
    S.homeChecking = true;
    render();

    var gone = [], i = 0;
    function finish() {
      refreshing = false;
      S.homeChecking = false;
      if (gone.length) {
        S.note = 'شيلنا ' + ar(gone.length) + ' جمعية من الليستة لأنها مش موجودة أو مش انت عضو فيها.';
      }
      render();
      if (cb) cb(gone);
    }
    function step() {
      if (i >= arr.length) { finish(); return; }
      var code = arr[i++].code;
      var ref = db.collection('circles').doc(code);
      ref.get().then(function (cs) {
        if (!cs.exists) { dropCircle(code); gone.push(code); step(); return; }
        var d = cs.data() || {};
        return ref.collection('members').doc(S.uid).get().then(function (ms) {
          if (!ms.exists) { dropCircle(code); gone.push(code); step(); return; }
          patchEntry(code, {
            name: d.name || '',
            admin: d.adminUid === S.uid,
            amount: +d.amount || 0,
            checked: Date.now()
          });
          return ref.collection('members').get().then(function (q) {
            patchEntry(code, { members: q.size, checked: Date.now() });
            step();
          }, function () { step(); });   // العدد بس هو اللي فشل: الكارت يفضل
        });
      }).catch(function () { step(); }); // النت واقف: منمسحش حاجة على العميان
    }
    step();
  }

  function detach(keepCode) {
    unsubs.forEach(function (u) { try { u(); } catch (e) {} });
    unsubs = [];
    S.circle = null; S.members = []; S.payments = {};
    if (!keepCode) {
      S.code = null;
      try { localStorage.removeItem(LS.code); } catch (e) {}
    }
  }

  /* ================= ٦. حسابات الجمعية ================= */
  function C() { return S.circle || { name: '', amount: 0, count: 0, start: todayKey(), order: [], adminUid: '' }; }
  function amount() { return +C().amount || 0; }
  function count() { return +C().count || 0; }
  function startKey() { return C().start || todayKey(); }
  function lastKey() { return ymAdd(startKey(), Math.max(1, count()) - 1); }
  function setupReady() { return amount() > 0 && count() >= 2 && !!C().start; }

  // ترتيب الشهور: order في مستند الجمعية، وأي حد مش موجود فيه بيلحق بالآخر
  // حسب وقت الانضمام. كده الانضمام مش محتاج يكتب على مستند الجمعية.
  function orderedMembers() {
    var byId = {}, listed = [], rest = [];
    S.members.forEach(function (m) { byId[m.id] = m; });
    (C().order || []).forEach(function (id) {
      if (byId[id] && !listed.some(function (x) { return x.id === id; })) listed.push(byId[id]);
    });
    S.members.slice().sort(function (a, b) {
      var ta = a.joinedAt && a.joinedAt.seconds ? a.joinedAt.seconds : 0;
      var tb = b.joinedAt && b.joinedAt.seconds ? b.joinedAt.seconds : 0;
      if (ta !== tb) return ta - tb;
      return a.id < b.id ? -1 : 1;
    }).forEach(function (m) {
      if (!listed.some(function (x) { return x.id === m.id; })) rest.push(m);
    });
    return listed.concat(rest);
  }
  function turnIndex(id) {
    var list = orderedMembers(), i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) return i; // 0-based
    return -1;
  }
  function memberMonth(id) {
    var i = turnIndex(id);
    return i < 0 ? null : ymAdd(startKey(), i);
  }
  function collectorOf(monthKey) {
    var list = orderedMembers(), i = ymDiff(startKey(), monthKey);
    return (i >= 0 && i < list.length) ? list[i] : null;
  }
  function isAdmin() { return !!(S.circle && S.circle.adminUid && S.circle.adminUid === S.uid); }
  function me() {
    var i;
    for (i = 0; i < S.members.length; i++) if (S.members[i].id === S.uid) return S.members[i];
    return null;
  }

  /* الدور ممكن يشيل شخصين. المستند واحد (نفس العضو): اسم ورقم أساسي،
     واسم ورقم تاني اختياري. ليه مستند واحد؟ لأن الـ Rules بتسمح للعضو
     يكتب على مستنده هو بس، فاللي بيدير الدور هو اللي بيرفع الصورتين. */
  function slotPeople(m) {
    var out = [];
    if (!m) return out;
    if (m.name) out.push({ name: m.name, phone: m.phone || '' });
    if (m.name2) out.push({ name: m.name2, phone: m.phone2 || '' });
    return out;
  }
  function slotNames(m) {
    var out = [];
    slotPeople(m).forEach(function (x) { out.push(x.name); });
    return out.join(' و ');
  }
  function isPair(m) { return !!(m && m.name2); }
  function paidMap(monthKey) { return S.payments[monthKey] || {}; }
  // صاحب الدور في الشهر مايدفعش. بس لو عنده دفعة متسجلة للشهر ده (بيانات قديمة)
  // بنعتبره دافع عادي، عشان الأرقام تفضل مطابقة للدفعات اللي فعلاً متسجلة.
  function exemptId(monthKey) {
    var c = collectorOf(monthKey);
    return (c && !paidMap(monthKey)[c.id]) ? c.id : '';
  }
  function payersCount(monthKey) { return Math.max(0, count() - (exemptId(monthKey) ? 1 : 0)); }
  function paidCount(monthKey) {
    var ex = exemptId(monthKey);
    return Object.keys(paidMap(monthKey)).filter(function (id) { return !!memberById(id) && id !== ex; }).length;
  }
  function memberById(id) {
    var i;
    for (i = 0; i < S.members.length; i++) if (S.members[i].id === id) return S.members[i];
    return null;
  }
  // الشهور اللي المفروض العضو يدفع فيها (شهر دوره مش منهم)
  function owedMonthsFor(id) {
    return circleMonths().filter(function (k) { return exemptId(k) !== id; }).length;
  }
  function paidMonthsFor(id) {
    var n = 0;
    Object.keys(S.payments).forEach(function (k) { if (S.payments[k][id]) n++; });
    return n;
  }
  function circleMonths() {
    var out = [], i;
    for (i = 0; i < Math.max(1, count()); i++) out.push(ymAdd(startKey(), i));
    return out;
  }

  /* ================= ٧. الكتابة على Firebase ================= */
  function setBusy(v) { S.busy = v; render(); }

  function joinCircle(code, name, phone, isCreate, cb) {
    var uid = S.uid;
    var ref = db.collection('circles').doc(code);

    if (isCreate) {
      var doc = {
        code: code,
        name: '',
        amount: 0,
        count: 5,
        start: todayKey(),
        order: [uid],
        adminUid: uid,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      setBusy(true);
      ref.set(doc).then(function () {
        return ref.collection('members').doc(uid).set({
          uid: uid, name: name, phone: phone,
          joinedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      }).then(function () {
        rememberMe(name, phone);
        saveCircle(code, '', true);
        setBusy(false);
        S.month = todayKey();
        attach(code);
        if (cb) cb(null);
      }).catch(function (e) { setBusy(false); if (cb) cb(e); });
      return;
    }

    // انضمام: نتأكد إن الجمعية موجودة، ولو العضو ده داخل قبل كده
    // في نفس الجمعية من نفس الجهاز، بنفتحله الجمعية على طول من غير ما نكتب حاجة.
    setBusy(true);
    ref.get().then(function (snap) {
      if (!snap.exists) { var err = new Error('code-not-found'); err.code = 'code-not-found'; throw err; }
      return ref.collection('members').doc(uid).get();
    }).then(function (msnap) {
      if (msnap && msnap.exists) return null; // عضو بالفعل: مفيش كتابة
      return ref.collection('members').doc(uid).set({
        uid: uid, name: name, phone: phone,
        joinedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    }).then(function () {
      rememberMe(name, phone);
      saveCircle(code, '', false);
      setBusy(false);
      attach(code);
      if (cb) cb(null);
    }).catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  /* جمعياتي: ليستة على الجهاز بس — الكود والاسم وهل هو الأدمن.
     مش إذن دخول: كل فتحة بتمر على نفس القراءة من Firestore، ولو الجمعية
     اتشالت أو هو مش عضو، بنشيلها من الليستة ونقول السبب بهدوء. */
  function savedList() {
    try {
      var v = JSON.parse(localStorage.getItem(LS.list) || '[]');
      return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
    } catch (e) { return []; }
  }
  function writeList(arr) {
    try { localStorage.setItem(LS.list, JSON.stringify(arr)); } catch (e) {}
  }
  function saveCircle(code, name, admin) {
    if (!code) return;
    var prev = null;
    savedList().forEach(function (x) { if (x.code === code) prev = x; });
    var arr = savedList().filter(function (x) { return x.code !== code; });
    var entry = { code: code, name: name || '', admin: !!admin, at: Date.now() };
    if (prev) {
      if (typeof prev.members === 'number') entry.members = prev.members;
      if (typeof prev.amount === 'number') entry.amount = prev.amount;
    }
    arr.unshift(entry);
    writeList(arr.slice(0, 12));
    try { localStorage.setItem(LS.last, code); } catch (e) {}
  }
  function dropCircle(code) {
    writeList(savedList().filter(function (x) { return x.code !== code; }));
  }
  function lastOpened() {
    try { return localStorage.getItem(LS.last) || ''; } catch (e) { return ''; }
  }

  // آخر اسم ورقم استخدمهم الجهاز ده — عشان الدخول يبقى خبطة واحدة.
  function rememberMe(name, phone) {
    try { localStorage.setItem('g3-me', JSON.stringify({ name: name, phone: phone })); } catch (e) {}
  }
  function myLast() {
    try {
      var v = JSON.parse(localStorage.getItem('g3-me') || '{}');
      return { name: v.name || '', phone: v.phone || '' };
    } catch (e) { return { name: '', phone: '' }; }
  }

  /* فتح جمعية من الليستة. مش بنفتح على الأعمى: بنقرا الجمعية ومستند
     العضوية بتاعه، ولو أي واحد مش موجود بنشيلها من الليستة ونقول السبب. */
  function openSaved(code, cb) {
    setBusy(true);
    var ref = db.collection('circles').doc(code);
    ref.get().then(function (cs) {
      if (!cs.exists) { var e1 = new Error('الجمعية دي مش موجودة خلاص.'); e1.code = 'gone'; throw e1; }
      return ref.collection('members').doc(S.uid).get().then(function (ms) {
        if (!ms.exists) { var e2 = new Error('مش انت عضو في الجمعية دي.'); e2.code = 'gone'; throw e2; }
        return cs.data();
      });
    }).then(function (data) {
      setBusy(false);
      saveCircle(code, data.name || '', data.adminUid === S.uid);
      S.month = todayKey();
      attach(code);
      if (cb) cb(null);
    }).catch(function (e) {
      setBusy(false);
      if (e.code === 'gone') dropCircle(code);
      if (cb) cb(e);
    });
  }

  function saveSettings(patch, cb) {
    if (!S.code) return;
    setBusy(true);
    db.collection('circles').doc(S.code).update(patch).then(function () {
      setBusy(false); if (cb) cb(null);
    }).catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  function saveMe(patch, cb) {
    if (!S.code || !S.uid) return;
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(S.uid)
      .set(patch, { merge: true }).then(function () {
        setBusy(false); if (cb) cb(null);
      }).catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  /* الأدمن بيحط الاسم والرقم التاني على دور عضو موجود.
     الـRules بتسمحله بالحقلين دول بس (name2 / phone2) في جمعيته هو. */
  function savePartner(uid, name2, phone2, cb) {
    if (!S.code || !S.uid) return;
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid)
      .set({ name2: name2, phone2: phone2 }, { merge: true }).then(function () {
        setBusy(false); if (cb) cb(null);
      }).catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  function payId(monthKey, uid) { return monthKey + '__' + uid; }

  function markPaid(monthKey, paid, cb) {
    if (!S.code || !S.uid) return;
    var ref = db.collection('circles').doc(S.code).collection('payments').doc(payId(monthKey, S.uid));
    setBusy(true);
    var op = paid
      ? ref.set({
          uid: S.uid, month: monthKey, amount: amount(),
          paidAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true })
      : ref.delete();
    op.then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  // الدفعة نفسها بتشيل علامة بس (hasReceipt)، والصورة في مستند لوحده
  // عشان فتح الشهر ما ينزّلش صور حد.
  // slot = 1 أو 2: الدور اللي فيه اتنين ليه صورتين، وكل واحدة ليها علامتها.
  function setReceiptFlag(monthKey, size, slot, cb) {
    if (typeof slot === 'function') { cb = slot; slot = 1; }
    var ref = db.collection('circles').doc(S.code).collection('payments').doc(payId(monthKey, S.uid));
    var doc = {
      uid: S.uid, month: monthKey, amount: amount(),
      paidAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (slot === 2) { doc.hasReceipt2 = true; doc.receiptSize2 = size; }
    else { doc.hasReceipt = true; doc.receiptSize = size; }
    ref.set(doc, { merge: true }).then(function () { if (cb) cb(null); })
      .catch(function (e) { if (cb) cb(e); });
  }

  /* رفع صورة التحويل:
     بنصغّرها في الكانفس الأول (أقصى ١٢٠٠ بكسل، JPEG) عشان الرفع يبقى سريع
     والمستند مايكبرش، وبعدين بنحفظها في مستند لوحده في Firestore.
     ملاحظة للـ APK: دي نقطة التحويل الوحيدة لصورة الكاميرا — لو هتعمل
     Capacitor، غيّر pickImage() تحت لـ Camera.getPhoto() وخلّي الباقي زي ما هو. */
  function pickImage(cb) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.position = 'fixed';
    input.style.top = '-1000px';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      document.body.removeChild(input);
      if (f) cb(f);
    });
    input.click();
  }

  function shrinkImage(file, cb) {
    try {
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var max = 700;
          var w = img.width, h = img.height;
          if (w > max || h > max) {
            var r = Math.min(max / w, max / h);
            w = Math.round(w * r); h = Math.round(h * r);
          }
          var cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          cb(cv.toDataURL('image/jpeg', 0.5));
        };
        img.onerror = function () { cb(null); };
        img.src = reader.result;
      };
      reader.onerror = function () { cb(null); };
      reader.readAsDataURL(file);
    } catch (e) { cb(null); }
  }

  var RECEIPT_LIMIT = 900 * 1024;       // ٩٠٠ كيلو للصورة الواحدة (حد المستند ١ ميجا)
  var RECEIPT_PAIR_LIMIT = 430 * 1024;  // دور فيه اتنين: صورتين في نفس المستند

  /* رفع صورة التحويل.
     slot = 1 أو 2 (الدور اللي فيه شخصين ليه صورتين). بنقرا المستند الأول
     عشان صورة الشخص التاني ما تتمسحش، وبعدين بنكتب الاتنين مع بعض. */
  function uploadReceipt(file, monthKey, slot, cb) {
    if (typeof slot === 'function') { cb = slot; slot = 1; }
    slot = slot === 2 ? 2 : 1;
    setBusy(true);
    var ref = db.collection('circles').doc(S.code).collection('receipts').doc(payId(monthKey, S.uid));
    ref.get().then(function (snap) {
      var cur = (snap && snap.exists && snap.data()) || {};
      var other = slot === 2 ? (cur.dataUrl || '') : (cur.dataUrl2 || '');
      var limit = other ? RECEIPT_PAIR_LIMIT : RECEIPT_LIMIT;
      shrinkImage(file, function (dataUrl) {
        if (!dataUrl) { setBusy(false); cb(new Error('مش قادر أقرا الصورة دي. جرّب صورة تانية.')); return; }
        if (dataUrl.length > limit) {
          setBusy(false);
          cb(new Error('الصورة لسه كبيرة (' + Math.round(dataUrl.length / 1024) + ' كيلو). صوّر الشاشة من بعيد شوية أو قصّها وجرّب تاني.'));
          return;
        }
        var doc = {
          uid: S.uid, month: monthKey, dataUrl: '', size: 0,
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        };
        if (slot === 2) {
          doc.dataUrl = other; doc.size = other ? (cur.size || 0) : 0;
          doc.dataUrl2 = dataUrl; doc.size2 = dataUrl.length;
        } else {
          doc.dataUrl = dataUrl; doc.size = dataUrl.length;
          if (other) { doc.dataUrl2 = other; doc.size2 = cur.size2 || 0; }
        }
        ref.set(doc, { merge: true }).then(function () {
          return new Promise(function (res, rej) {
            setReceiptFlag(monthKey, dataUrl.length, slot, function (e) { e ? rej(e) : res(); });
          });
        }).then(function () {
          receiptCache[receiptKey(monthKey, S.uid, 1)] = doc.dataUrl;
          if (doc.dataUrl2) receiptCache[receiptKey(monthKey, S.uid, 2)] = doc.dataUrl2;
          setBusy(false); cb(null);
        }).catch(function (e) { setBusy(false); cb(e); });
      });
    }).catch(function (e) { setBusy(false); cb(e); });
  }

  // كاش الصور في الذاكرة للجلسة: الصورة بتتنزّل لما حد يدوس عليها بس.
  var receiptCache = {};
  function receiptKey(monthKey, uid, slot) { return payId(monthKey, uid) + (slot === 2 ? '#2' : ''); }
  function openReceipt(monthKey, uid, slot, done) {
    if (typeof slot === 'function') { done = slot; slot = 1; }
    slot = slot === 2 ? 2 : 1;
    var key = receiptKey(monthKey, uid, slot);
    if (receiptCache[key]) { done(null, receiptCache[key]); return; }
    db.collection('circles').doc(S.code).collection('receipts').doc(payId(monthKey, uid)).get()
      .then(function (snap) {
        var d = (snap && snap.exists && snap.data()) || null;
        var url = d ? (slot === 2 ? d.dataUrl2 : d.dataUrl) : '';
        if (!url) { done(new Error('مفيش صورة محفوظة للشهر ده.')); return; }
        receiptCache[key] = url;
        done(null, url);
      }).catch(function (e) { done(e); });
  }

  // شيل عضو: نفس المسار للاتنين — العضو بيشيل نفسه، أو الأدمن بيشيل حد.
  function removeMember(uid, cb) {
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid).delete()
      .then(function () {
        setBusy(false);
        if (uid === S.uid) { dropCircle(S.code); detach(); render(); }
        if (cb) cb(null);
      })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  /* مسح الجمعية (الأدمن بس). Firestore ما بيمسحش اللي جوه تلقائي،
     فبنمسح الأعضاء والدفعات والصور الأول على دفعات (٤٠٠ عملية في المرة)،
     وبعدين مستند الجمعية نفسه. لو حصلت مشكلة في النص، الجمعية لسه موجودة
     وبنقدر نجرّب تاني — مش بنسيب نص ممسوح ونص لأ. */
  function deleteCircle(cb) {
    var ref = db.collection('circles').doc(S.code);
    setBusy(true);
    var docs = [];        // مستندات موجودة فعلاً: بتتمسح في باتشات
    var pics = [];        // صور التحويل: بتتمسح بالمسار، واحدة واحدة
    var seen = {}, memberIds = [], removed = 0;

    ref.collection('members').get().then(function (q) {
      q.docs.forEach(function (d) { docs.push(d.ref); memberIds.push(d.id); });
      return ref.collection('payments').get();
    }).then(function (q) {
      q.docs.forEach(function (d) {
        docs.push(d.ref);
        var v = d.data() || {};
        // اسم مستند الصورة هو نفسه اسم مستند الدفعة (شهر__uid)
        if (v.hasReceipt && !seen[d.id]) { seen[d.id] = true; pics.push(ref.collection('receipts').doc(d.id)); }
      });
      // صورة ممكن تفضل بعد ما صاحبها يلغي الدفعة، فمفيش دفعة تدل عليها.
      // بنجرّب كل (شهر × عضو): اللي مش موجود بيتجاهل، اللي موجود بيتمسح.
      circleMonths().forEach(function (mk) {
        memberIds.forEach(function (uid) {
          var id = payId(mk, uid);
          if (!seen[id]) { seen[id] = true; pics.push(ref.collection('receipts').doc(id)); }
        });
      });
      return deletePics();
    }).then(function () {
      var i = 0;
      function nextChunk() {
        if (i >= docs.length) return Promise.resolve();
        var batch = db.batch(), end = Math.min(i + 400, docs.length);
        for (; i < end; i++) batch.delete(docs[i]);
        return batch.commit().then(nextChunk);
      }
      return nextChunk();
    }).then(function () {
      return ref.delete();
    }).then(function () {
      var gone = S.code;
      setBusy(false);
      detach();
      dropCircle(gone);
      // شاشة الجوه بتقول «الجمعية مش موجودة» أول ما المستند يتمسح،
      // وبعد مسح ناجح الرسالة دي بتلخبط، فبنشيلها.
      S.err = '';
      render();
      setTimeout(function () { if (!S.code && S.err) { S.err = ''; render(); } }, 800);
      if (cb) cb(null, docs.length + removed);
    }).catch(function (e) { setBusy(false); if (cb) cb(e); });

    /* الصور مفيش عليها list في القواعد (عشان محدش يسحب صور الجمعية كلها)،
       فبنمسحها بالمسار من غير ما نقراها. ٦ في نفس الوقت عشان تخلص بسرعة. */
    function deletePics() {
      var i = 0;
      function worker() {
        if (i >= pics.length) return Promise.resolve();
        var r = pics[i++];
        return r.delete().then(function () { removed++; }, function () {}).then(worker);
      }
      var ps = [];
      for (var w = 0; w < 6; w++) ps.push(worker());
      return Promise.all(ps);
    }
  }

  function leaveCircle(cb) {
    var uid = S.uid;
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid).delete()
      .then(function () { setBusy(false); dropCircle(S.code); detach(); render(); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  /* تصدير للجزء ٢ (الشاشات) */
  window.__G3 = {
    S: S, ar: ar, money: money, moneyS: moneyS, esc: esc, pad2: pad2, toNum: toNum,
    todayKey: todayKey, ymAdd: ymAdd, ymDiff: ymDiff, ymLabel: ymLabel, ymName: ymName,
    normCode: normCode, newCode: newCode, isNumericPhone: isNumericPhone, copyText: copyText,
    MONTHS: MONTHS, AR: AR, MAX_COUNT: MAX_COUNT, CODE_LEN: CODE_LEN, LS: LS,
    cfg: cfg, cfgReady: cfgReady, render: render, attach: attach, detach: detach, myLast: myLast,
    savedList: savedList, saveCircle: saveCircle, dropCircle: dropCircle, lastOpened: lastOpened,
    C: C, amount: amount, count: count, startKey: startKey, lastKey: lastKey,
    slotPeople: slotPeople, slotNames: slotNames, isPair: isPair,
    setupReady: setupReady, orderedMembers: orderedMembers, turnIndex: turnIndex,
    memberMonth: memberMonth, collectorOf: collectorOf, me: me, paidMap: paidMap,
    paidCount: paidCount, exemptId: exemptId, payersCount: payersCount,
    owedMonthsFor: owedMonthsFor, memberById: memberById, paidMonthsFor: paidMonthsFor,
    circleMonths: circleMonths, setBusy: setBusy, joinCircle: joinCircle,
    saveSettings: saveSettings, saveMe: saveMe, savePartner: savePartner, markPaid: markPaid, isAdmin: isAdmin,
    pickImage: pickImage, uploadReceipt: uploadReceipt, openReceipt: openReceipt,
    removeMember: removeMember, deleteCircle: deleteCircle, leaveCircle: leaveCircle,
    openSaved: openSaved, refreshSaved: refreshSaved, patchEntry: patchEntry,
    setTab: function (t) { S.tab = t; S.page = null; S.err = ''; S._top = true; saveTab(); render(); },
    setMonth: function (m) { S.month = m; S.tab = 'month'; S.page = null; S._top = true; render(); }
  };

  /* ================= ٨. الحفظ المحلي للتاب ================= */
  function saveTab() {
    try { localStorage.setItem(LS.tab, S.tab); } catch (e) {}
  }
  function loadTab() {
    var t = null;
    try { t = localStorage.getItem(LS.tab); } catch (e) {}
    if (t === 'members' || t === 'history' || t === 'setup') S.tab = t;
  }

  /* ================= ٩. الرسم (بيتنادى من الجزء ٢) ================= */
  var R = null; // بيتظبط في الجزء ٢
  function render() {
    if (R) { R(); return; }
    if (app) app.innerHTML = '<div class="boot">لحظة…</div>';
  }
  window.__G3.setRender = function (fn) { R = fn; };

  loadTab();
  boot();

  /* رجع للتطبيق وهو واقف على الليستة (مثلًا حد ضافه أو شاله من جمعية وهو بره):
     بنحدّث الليستة من السيرفر من غير ما نعمل حاجة وهو جوه جمعية. */
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (!S.uid || S.code) return;
    refreshSaved();
  });
})();
/* ==========================================================================
   جمعيتي — app.part2.js  (الجزء ٢: الشاشات والأحداث)
   بيكمل الجزء ١ عن طريق window.__G3. مفيش أي حالة هنا غير pendingConfirm.
   ========================================================================== */
(function () {
  'use strict';

  var G = window.__G3;
  var S = G.S;
  var ar = G.ar, money = G.money, moneyS = G.moneyS, esc = G.esc, ymAdd = G.ymAdd, ymDiff = G.ymDiff,
      ymLabel = G.ymLabel, ymName = G.ymName, todayKey = G.todayKey, toNum = G.toNum,
      normCode = G.normCode, newCode = G.newCode, copyText = G.copyText,
      isNumericPhone = G.isNumericPhone, MONTHS = G.MONTHS, MAX_COUNT = G.MAX_COUNT,
      CODE_LEN = G.CODE_LEN;

  var app = document.getElementById('app');
  var pending = null;       // دالة التأكيد المعلّقة
  var flash = '';           // رسالة قصيرة بعد نسخ الكود مثلًا

  var ICONS = {
    month: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="3.2"/><path d="M8 3.2v3.2M16 3.2v3.2M3.5 10.2h17"/></svg>',
    members: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.2" cy="8.4" r="3.3"/><path d="M3.4 19.6c.6-3 2.9-4.7 5.8-4.7s5.2 1.7 5.8 4.7"/><path d="M16.2 5.9a3.1 3.1 0 0 1 0 5.9"/><path d="M17.6 15.3c1.8.6 2.9 2.1 3.2 4.3"/></svg>',
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.2 12a8.2 8.2 0 1 1-2.7-6.1"/><path d="M20.4 3.4v4.7h-4.7"/><path d="M12 7.6V12l3 1.9"/></svg>',
    setup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.1"/><path d="M12 3.2v2.4M12 18.4v2.4M4.8 7.9l2 1.2M17.2 14.9l2 1.2M4.8 16.1l2-1.2M17.2 9.1l2-1.2"/></svg>'
  };
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.6l4.8 4.8L19.5 7.2"/></svg>';
  var CIRCLES = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.6" y="4.4" width="16.8" height="6" rx="2"/><rect x="3.6" y="13.6" width="16.8" height="6" rx="2"/></svg>';

  /* ================= أجزاء مشتركة ================= */
  function topbar() {
    var c = G.C();
    var sub = c.name ? esc(c.name) : 'جمعية شهرية';
    return '<div class="topbar"><div class="brand"><b>جمعيتي</b><span>' + sub + '</span></div>' +
      '<div class="topbar-actions">' +
      (S.code ? '<button class="home-btn" data-act="home" aria-label="كل جمعياتي">' +
        '<span class="home-btn-ico">' + CIRCLES + '</span>جمعياتي</button>' : '') +
      (S.code ? '<button class="code-btn" data-act="copy-code">' + esc(S.code) + '</button>' : '') +
      '</div></div>';
  }
  function tabbar() {
    var tabs = [
      { id: 'month', label: 'الشهر', icon: 'month' },
      { id: 'members', label: 'الأعضاء', icon: 'members' },
      { id: 'history', label: 'السجل', icon: 'history' },
      { id: 'setup', label: 'الإعداد', icon: 'setup' }
    ];
    return '<nav class="tabbar" role="tablist">' + tabs.map(function (t) {
      return '<button class="tab" role="tab" data-act="tab" data-tab="' + t.id + '"' +
        ' aria-selected="' + (S.tab === t.id && !S.page ? 'true' : 'false') + '">' +
        '<span class="ico">' + ICONS[t.icon] + '</span>' + t.label + '</button>';
    }).join('') + '</nav>';
  }
  function sign() { return '<div class="sign">powered by abdelhady fawzy</div>'; }
  function banner() {
    var out = '';
    if (S.err) out += '<div class="banner banner--err">' + esc(S.err) + '</div>';
    else if (S.conn === 'off') out += '<div class="banner banner--warn">مش قادر أوصل للسيرفر. اللي شايفه آخر حاجة محفوظة.</div>';
    if (flash) out += '<div class="banner banner--info">' + esc(flash) + '</div>';
    return out;
  }
  function busyLine() {
    return S.busy ? '<div class="banner banner--info">بيتم الحفظ…</div>' : '';
  }
  function codeCard() {
    return '<div class="card card--flat">' +
      '<div class="hrow"><span>كود الجمعية</span><b style="font-size:20px;letter-spacing:3px;direction:ltr">' + esc(S.code) + '</b></div>' +
      '<div class="hint" style="margin-top:6px;font-size:11.5px;color:var(--ink-3)">ابعت الكود ده للأعضاء. اللي معاه الكود بس هو اللي يشوف الجمعية.</div>' +
      '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="copy-code">انسخ الكود</button>' +
      '<button class="btn btn--ghost btn--small" data-act="share-code">ابعته</button></div>' +
      '</div>';
  }

  /* ================= شاشة: Firebase لسه مش مظبوط ================= */
  function screenNotReady() {
    return '<div class="join-wrap">' +
      '<div class="join-logo"><img src="icon-192.png" alt=""></div>' +
      '<h1 class="join-title">جمعيتي</h1>' +
      '<p class="join-sub">التطبيق لسه محتاج مفاتيح Firebase بتاعتك.</p>' +
      '<div class="card card--note"><b>خطوتين وخلاص:</b><br>' +
      '١. افتح ملف <b>firebase-config.js</b> وحط الـ firebaseConfig بتاعتك مكان الخانات الفاضية.<br>' +
      '٢. ارفع الملفات تاني على GitHub Pages، وافتح الصفحة من جديد.' +
      '<div class="empty-cta"><button class="btn btn--small" data-act="reload">جرّب تاني</button></div></div>' +
      '<div class="card card--note" style="margin-top:14px">محتاج تفعّل حاجتين في Firebase Console: ' +
      '<b>Authentication</b> (Anonymous) و<b>Firestore</b>، وتلزق الـ Rules. الخطوات كاملة معاك في الرسالة.</div>' +
      sign() + '</div>';
  }

  /* ================= شاشة: جمعياتي (الدخول) ================= */
  function membersLabel(n) {
    if (n === 1) return 'عضو واحد';
    if (n === 2) return 'عضوين';
    if (n >= 3 && n <= 10) return ar(n) + ' أعضاء';
    return ar(n) + ' عضو';
  }

  function circleCard(c, lastCode) {
    var sub = '<span class="role" data-role="' + (c.admin ? 'admin' : 'member') + '">' +
      (c.admin ? 'أدمن' : 'عضو') + '</span>';
    if (typeof c.members === 'number') sub += '<span class="ccard-meta">' + membersLabel(c.members) + '</span>';
    else if (S.homeChecking) sub += '<span class="ccard-meta">بنجيب العدد…</span>';
    if (+c.amount > 0) sub += '<span class="ccard-meta">' + money(+c.amount) + ' ج في الشهر</span>';

    return '<button class="ccard" data-act="open-circle" data-code="' + esc(c.code) + '">' +
      '<div class="ccard-top"><span class="ccard-name">' + esc(c.name || 'جمعية بدون اسم') + '</span>' +
      '<span class="ccard-code">' + esc(c.code) + '</span></div>' +
      '<div class="ccard-sub">' + sub + '</div>' +
      (c.code === lastCode ? '<div class="ccard-last">آخر واحدة فتحتها</div>' : '') +
      '</button>';
  }

  function screenHome() {
    var mode = S.joinMode;
    var isCreate = mode === 'create';
    var last = G.myLast();
    var mine = G.savedList();
    var lastCode = G.lastOpened();

    var html = '<div class="join-wrap' + (mine.length ? ' join-wrap--list' : '') + '">' +
      '<div class="join-logo"><img src="icon-192.png" alt=""></div>' +
      '<h1 class="join-title">جمعيتي</h1>' +
      '<div class="welcome">' + (last.name ? 'أهلاً ' + esc(last.name.split(' ')[0]) : 'أهلاً بيك') + '</div>' +
      banner() + busyLine() +
      (S.note ? '<div class="hint-line">' + esc(S.note) + '</div>' : '');

    if (mine.length) {
      html += '<h3 class="sec-title">جمعياتي <span class="count">' + ar(mine.length) + '</span></h3>' +
        '<div class="clist">' + mine.map(function (c) { return circleCard(c, lastCode); }).join('') + '</div>' +
        (S.homeChecking ? '<div class="check-line">بنتأكد من الجمعيات على السيرفر…</div>' : '');
    } else if (mode === 'home') {
      html += '<div class="card empty-circles">' +
        '<b>مفيش جمعيات على الجهاز ده</b>' +
        '<span>اعمل جمعية جديدة، أو ادخل بكود جمعية حد بعتهولك.</span>' +
        '</div>';
    }

    if (mode === 'home') {
      html += '<div class="home-actions">' +
        '<button class="btn" data-act="mode" data-mode="create">جمعية جديدة</button>' +
        '<button class="linkish" data-act="mode" data-mode="join">عندي كود · انضم بجمعية</button>' +
        '</div>' +
        '<div class="card card--note" style="margin-top:18px">' + (mine.length
          ? 'اللي بيظهر هنا الجمعيات اللي انت عضو فيها أو أدمن فيها على الجهاز ده. لو دخلت جمعية من جهاز تاني، اكتب كودها مرة واحدة هنا وهتظهر.'
          : 'الكود هو المفتاح: اللي معاه الكود بس هو اللي يشوف الجمعية. مفيش باسورد ولا إيميل.') +
        '</div>';
    } else {
      html += '<h3 class="sec-title">' + (isCreate ? 'جمعية جديدة' : 'انضم بكود') + '</h3>' +
        '<div class="card form">' +
          '<div class="field"><label for="j-name">اسمك</label>' +
          '<input class="inp inp--text" id="j-name" type="text" maxlength="30" placeholder="الاسم اللي الأعضاء يعرفوه" autocomplete="off" value="' + esc(last.name) + '"></div>' +
          '<div class="field"><label for="j-phone">رقم انستاباي بتاعك</label>' +
          '<input class="inp inp--text phone" id="j-phone" type="text" inputmode="tel" maxlength="30" placeholder="01xxxxxxxxx أو اسم@instapay" autocomplete="off" value="' + esc(last.phone) + '">' +
          '<span class="hint">ده الرقم اللي الأعضاء هيحوّلوا عليه في شهرك.</span></div>' +
          (isCreate ? '' :
            '<div class="field"><label for="j-code">كود الجمعية</label>' +
            '<input class="inp inp--code" id="j-code" type="text" maxlength="' + CODE_LEN + '" placeholder="ABC123" autocomplete="off" autocapitalize="characters"></div>') +
        '</div>' +
        '<button class="btn" style="margin-top:14px" data-act="join-submit"' + (S.busy ? ' disabled' : '') + '>' +
          (isCreate ? 'اعمل الجمعية' : 'دخل الجمعية') + '</button>' +
        '<button class="linkish" data-act="mode" data-mode="home">رجوع للجمعيات</button>' +
        '<div class="card card--note" style="margin-top:16px">' +
          (isCreate ? 'هنعملك كود، وانت تبعت الكود للأعضاء يدخلوا بيه. مفيش باسورد ولا إيميل.'
                    : 'الكود بيفتح نفس الجمعية لكل الأعضاء في نفس اللحظة.') +
        '</div>';
    }
    return html + sign() + '</div>';
  }

  /* ================= شاشة: الشهر ================= */
  function monthNav() {
    var m = S.month, first = G.startKey(), last = G.lastKey();
    var canPrev = G.setupReady() ? ymDiff(first, m) > 0 : false;
    var canNext = G.setupReady() ? ymDiff(m, last) > 0 : false;
    return '<div class="month-nav">' +
      '<button class="nav-btn" data-act="prev" aria-label="الشهر اللي فات"' + (canPrev ? '' : ' disabled') + '>&#8250;</button>' +
      '<div class="month-pill">' + ymLabel(m) + '</div>' +
      '<button class="nav-btn" data-act="next" aria-label="الشهر الجاي"' + (canNext ? '' : ' disabled') + '>&#8249;</button>' +
      '</div>' +
      (m !== todayKey() ? '<button class="back-today" data-act="today">&#8226; ارجع للشهر الحالي</button>' : '');
  }

  function collectorCard(monthKey) {
    var c = G.C();
    var col = G.collectorOf(monthKey);
    var people = G.slotPeople(col);
    var pot = G.amount() * G.payersCount(monthKey);
    var got = G.paidCount(monthKey) * G.amount();
    var left = Math.max(0, pot - got);
    var pct = pot > 0 ? Math.min(100, Math.round((got / pot) * 100)) : 0;
    var allPaid = G.payersCount(monthKey) > 0 && G.paidCount(monthKey) >= G.payersCount(monthKey);

    var html = '<section class="card card--hero">' +
      '<div class="collect-label"><span>بيقبض الشهر ده</span>' +
      (col && col.id === S.uid ? '<span class="chip">ده انت</span>' : '') + '</div>';

    if (col) {
      html += '<div class="collect-name">' + esc(G.slotNames(col)) + '</div>';
      html += people.map(function (p, i) {
        return '<div class="ipay-box' + (i ? ' ipay-box--second' : '') + '">' +
          '<div class="ipay-l"><span>انستاباي' + (people.length > 1 ? ' · ' + esc(p.name) : '') + '</span>' +
          '<div class="ipay-num">' + esc(p.phone || '—') + '</div></div>' +
          (p.phone ? '<button class="ipay-copy" data-act="copy-phone" data-phone="' + esc(p.phone) + '">انسخ</button>' : '') +
          '</div>';
      }).join('');
      if (people.length > 1) {
        html += '<div class="pair-note">الدور ده فيه اتنين، والقبض بيتقسم بينهم.</div>';
      }
    } else {
      html += '<div class="collect-name">لسه محدش</div>' +
        '<div class="ipay-box"><div class="ipay-l"><span>انستاباي</span>' +
        '<div class="ipay-num" style="font-size:15px;font-weight:700">الشهر ده مالوش دور</div></div></div>';
    }

    html += '<div class="hero-rows">' +
      '<div class="hrow"><span>من كل واحد</span><b>' + money(G.amount()) + ' ج</b></div>' +
      '<div class="hrow"><span>القبض كله</span><b class="accent">' + money(pot) + ' ج</b></div>' +
      (people.length > 1
        ? '<div class="hrow"><span>نصيب كل واحد من القبض</span><b class="accent">' + moneyS(pot / 2) + ' ج</b></div>'
        : '') +
      '<div class="hrow"><span>اتحصل</span><b class="' + (got >= pot && pot > 0 ? 'good' : '') + '">' + money(got) + ' ج</b></div>' +
      '<div class="hrow"><span>الباقي</span><b class="' + (left > 0 ? 'warn' : 'good') + '">' + (left > 0 ? money(left) + ' ج' : 'خلص') + '</b></div>' +
      '</div>' +
      '<div class="bar" data-done="' + (allPaid ? '1' : '0') + '"><span style="width:' + pct + '%"></span></div>' +
      '<div class="bar-note"><span>دفع <b>' + ar(G.paidCount(monthKey)) + ' من ' + ar(G.payersCount(monthKey)) + '</b>' +
      (G.exemptId(monthKey) ? ' · بدون صاحب الدور' : '') + '</span>' +
      '<span><b>' + ar(pct) + '%</b></span></div>' +
      '</section>';
    return html;
  }

  function myPayCard(monthKey) {
    var m = G.me();
    if (!m) return '';
    var people = G.slotPeople(m);
    var pair = people.length > 1;
    if (G.exemptId(monthKey) === S.uid) {
      return '<div class="card card--note"><b>' + (pair ? 'انتو الاتنين أصحاب الدور الشهر ده.' : 'انت صاحب الدور الشهر ده.') + '</b><br>' +
        'مش مطلوب منكو دفع، والباقيين بيحوّلوا ليكو.</div>';
    }
    var pay = G.paidMap(monthKey)[S.uid];
    var paid = !!pay;
    var nRec = (pay && pay.hasReceipt ? 1 : 0) + (pay && pay.hasReceipt2 ? 1 : 0);
    var html = '<div class="card">' +
      '<div class="hrow" style="margin-bottom:10px"><span>دفعت الشهر ده؟</span>' +
      '<b class="' + (paid ? 'good' : 'warn') + '">' + (paid ? 'متسجل ✓' : 'لسه') + '</b></div>';
    if (pair) {
      html += '<div class="pair-note">الدور ده فيه اتنين: نصيب كل واحد ' + moneyS(G.amount() / 2) +
        ' ج في الشهر، وكل واحد بيرفع صورة تحويله.</div>';
    }
    html += '<div class="btn-row" style="margin-top:0">' +
        '<button class="btn ' + (paid ? 'btn--ghost' : 'btn--green') + ' btn--small" data-act="toggle-me" data-paid="' + (paid ? 1 : 0) + '">' +
          (paid ? 'شيل علامة الدفع' : 'سجّل إنك دفعت') + '</button>' +
        '<button class="btn btn--ghost btn--small" data-act="upload" data-month="' + monthKey + '" data-slot="1">' +
          (pair ? 'صورة ' + esc(firstName(people[0].name))
                : (pay && pay.receiptUrl ? 'غيّر صورة التحويل' : 'ارفع صورة التحويل')) + '</button>' +
      '</div>';
    if (pair) {
      html += '<div class="btn-row" style="margin-top:8px">' +
        '<button class="btn btn--ghost btn--small" data-act="upload" data-month="' + monthKey + '" data-slot="2">' +
          'صورة ' + esc(firstName(people[1].name)) + '</button></div>';
    }
    if (nRec) {
      html += '<div style="margin-top:10px;font-size:11.5px;color:var(--ink-3)">' +
        (pair ? 'صور التحويل المرفوعة: ' + ar(nRec) + ' من ' + ar(2) : 'صورة التحويل مرفوعة ✓') +
        ' · دوس على «' + (pair ? '١ / ٢' : 'صورة') + '» في اللستة تحت تشوفها.</div>';
    }
    return html + '</div>';
  }

  function firstName(s) { return String(s || '').trim().split(' ')[0]; }

  function receiptBtn(monthKey, uid, has, slot, label) {
    if (!has) return '';
    return '<button class="receipt receipt--btn" data-act="receipt" data-month="' + monthKey + '" data-uid="' + uid + '" data-slot="' + (slot || 1) + '" aria-label="صورة التحويل">' + esc(label || 'صورة') + '</button>';
  }

  function paidList(monthKey) {
    var pm = G.paidMap(monthKey);
    var list = G.orderedMembers().filter(function (m) { return !!pm[m.id]; });
    if (!list.length) return '';
    var html = '<h3 class="sec-title">اللي دفعوا <span class="count">' + ar(list.length) + '</span></h3><ul class="rows">';
    list.forEach(function (m) {
      var p = pm[m.id];
      var t = '';
      if (p.paidAt && p.paidAt.toDate) {
        var d = p.paidAt.toDate();
        t = 'الساعة ' + ar(pad2s(d.getHours())) + ':' + ar(pad2s(d.getMinutes()));
      }
      var pair = G.isPair(m);
      var nRec = (p.hasReceipt ? 1 : 0) + (p.hasReceipt2 ? 1 : 0);
      var sub = pair
        ? (nRec === 2 ? 'الصورتين اتحمّلوا' : (nRec === 1 ? 'صورة واحدة من اتنين' : 'من غير صور'))
        : (p.hasReceipt ? 'رفع صورة التحويل' : 'من غير صورة');
      html += '<li class="prow" data-paid="1" data-me="' + (m.id === S.uid ? 1 : 0) + '">' +
        receiptBtn(monthKey, m.id, !!p.hasReceipt, 1, pair ? '١' : 'صورة') +
        receiptBtn(monthKey, m.id, !!p.hasReceipt2, 2, '٢') +
        '<div class="prow-main"><div class="p-name' + (pair ? ' p-name--pair' : '') + '">' + esc(G.slotNames(m)) + (m.id === S.uid ? ' (انت)' : '') + '</div>' +
        '<div class="p-sub">' + sub + (t ? ' · ' + t : '') + '</div></div>' +
        '<div class="m-amt" style="font-family:var(--font-head);font-weight:800;color:var(--green)">' + money(G.amount()) + ' ج' +
        (pair ? '<small class="m-amt-sub">' + moneyS(G.amount() / 2) + ' لكل واحد</small>' : '') + '</div>' +
        '</li>';
    });
    return html + '</ul>';
  }
  function pad2s(n) { return n < 10 ? '0' + n : '' + n; }

  function unpaidList(monthKey) {
    var pm = G.paidMap(monthKey);
    var ex = G.exemptId(monthKey);
    var list = G.orderedMembers().filter(function (m) { return !pm[m.id] && m.id !== ex; });
    if (!list.length) return '';
    var html = '<h3 class="sec-title">لسه ما دفعوش <span class="count">' + ar(list.length) + '</span></h3><ul class="rows">';
    list.forEach(function (m) {
      html += '<li class="prow" data-paid="0" data-me="' + (m.id === S.uid ? 1 : 0) + '">' +
        '<div class="prow-main"><div class="p-name' + (G.isPair(m) ? ' p-name--pair' : '') + '">' + esc(G.slotNames(m)) + (m.id === S.uid ? ' (انت)' : '') + '</div>' +
        '<div class="p-sub">' + (G.memberMonth(m.id) ? 'دوره ' + ymName(G.memberMonth(m.id)) : '') + '</div></div>' +
        '<div class="m-amt" style="font-family:var(--font-head);font-weight:800;color:var(--ink-3)">' + money(G.amount()) + ' ج' +
        (G.isPair(m) ? '<small class="m-amt-sub">' + moneyS(G.amount() / 2) + ' لكل واحد</small>' : '') + '</div>' +
        '</li>';
    });
    return html + '</ul>';
  }

  function exemptRow(monthKey) {
    var ex = G.exemptId(monthKey);
    if (!ex) return '';
    var m = G.memberById(ex);
    if (!m) return '';
    return '<h3 class="sec-title">صاحب الدور</h3><ul class="rows">' +
      '<li class="prow prow--exempt" data-me="' + (m.id === S.uid ? 1 : 0) + '">' +
      '<div class="prow-main"><div class="p-name' + (G.isPair(m) ? ' p-name--pair' : '') + '">' + esc(G.slotNames(m)) + (m.id === S.uid ? ' (انت)' : '') +
      ' <span class="tag">' + (G.isPair(m) ? 'مش بيدفعوا' : 'مش بيدفع') + '</span></div>' +
      '<div class="p-sub">' + (G.isPair(m) ? 'بيقبضوا الشهر ده والقبض بينهم' : 'بيقبض الشهر ده') + '</div></div>' +
      '<div class="m-amt" style="font-family:var(--font-head);font-weight:800;color:var(--ink-3)">معفي</div>' +
      '</li></ul>';
  }

  function screenMonth() {
    var html = topbar() + '<h2 class="page-title">الشهر ده</h2>' + banner() + busyLine();

    if (!G.setupReady()) {
      return html +
        '<div class="card card--note"><b>خلّص إعداد الجمعية الأول.</b><br>' +
        'حدد المبلغ الشهري وعدد الأعضاء وشهر البداية من تاب الإعداد، وبعدها الأعضاء يقدروا يدخلوا ويسجلوا الدفع.' +
        '<div class="empty-cta"><button class="btn btn--small" data-act="tab" data-tab="setup">روح للإعداد</button></div></div>' +
        codeCard() + sign();
    }

    var m = S.month;
    var started = ymDiff(G.startKey(), m) >= 0;
    var ended = ymDiff(G.lastKey(), m) > 0;

    html += monthNav();
    if (!started) {
      return html + '<div class="card card--note"><b>الجمعية لسه ما بدأتش.</b><br>أول شهر ' +
        ymLabel(G.startKey()) + ' وآخر شهر ' + ymLabel(G.lastKey()) + '.' +
        '<div class="empty-cta"><button class="btn btn--small" data-act="goto-month" data-month="' + G.startKey() + '">افتح شهر البداية</button></div></div>' + sign();
    }
    if (ended) {
      return html + '<div class="card card--note"><b>الجمعية دي خلصت.</b><br>آخر شهر كان ' +
        ymLabel(G.lastKey()) + '.' +
        '<div class="empty-cta"><button class="btn btn--small" data-act="goto-month" data-month="' + G.lastKey() + '">افتح آخر شهر</button></div></div>' + sign();
    }

    html += collectorCard(m) + myPayCard(m);
    html += paidList(m);
    html += unpaidList(m);
    html += exemptRow(m);
    if (!G.orderedMembers().length) {
      html += '<div class="card card--note">لسه مفيش أعضاء غيرك. ابعت كود الجمعية للي هيدخلوا.</div>';
    }
    return html + sign();
  }

  /* ================= شاشة: الأعضاء ================= */
  function screenMembers() {
    var html = topbar() + '<h2 class="page-title">الأعضاء</h2>' + banner() + busyLine();
    var list = G.orderedMembers();

    if (!G.setupReady()) {
      return html + '<p class="lead">حدد المبلغ وعدد الأعضاء الأول عشان الأدوار تظبط.</p>' +
        '<button class="btn" data-act="tab" data-tab="setup">روح للإعداد</button>' + sign();
    }

    var pairs = list.filter(function (m) { return G.isPair(m); }).length;
    html += '<p class="lead">' + ar(list.length) + ' من ' + ar(G.count()) + ' أدوار' +
      (pairs ? ' · فيهم ' + ar(pairs) + ' دور فيه شخصين' : '') + '.<br>' +
      'كل دور بيدفع ' + money(G.amount()) + ' ج في الشهر، وفي شهره مايدفعش وياخد القبض ' +
      money(G.amount() * Math.max(0, G.count() - 1)) + ' ج.' +
      (pairs ? '<br>الدور اللي فيه اتنين بيتقسم بينهم: نصيب كل واحد ' + moneyS(G.amount() / 2) +
        ' ج في الدفع، و' + moneyS(G.amount() * Math.max(0, G.count() - 1) / 2) + ' ج من القبض.' : '') + '</p>';

    if (!list.length) {
      html += '<div class="card card--note"><b>لسه مفيش حد.</b><br>ابعت الكود وهما يدخلوا لوحدهم.</div>';
    }

    var admin = G.isAdmin();
    list.forEach(function (m, i) {
      var mk = G.memberMonth(m.id);
      var paidN = G.paidMonthsFor(m.id);
      var owed = G.owedMonthsFor(m.id);
      var pct = owed > 0 ? Math.min(100, Math.round((paidN / owed) * 100)) : 0;
      var mine = m.id === S.uid;
      // div مش button، عشان جواه زرار الإزالة (زرار جوه زرار مش صح)
      html += '<div class="mcard" data-act="open-member" data-id="' + m.id + '">' +
        '<div class="mcard-top"><span class="mcard-name">' + esc(G.slotNames(m)) + (mine ? ' (انت)' : '') +
        (G.isPair(m) ? ' <span class="tag">دور فيه شخصين</span>' : '') + '</span>' +
        '<span class="mcard-turn"' + (mk === S.month ? ' data-now="1"' : '') + '>' +
        (mk === S.month ? (G.isPair(m) ? 'بيقبضوا الشهر ده' : 'بيقبض الشهر ده') : (mk ? 'دوره ' + ymName(mk) + ' ' + ar(mk.slice(0, 4)) : 'دور ' + ar(i + 1))) + '</span></div>' +
        '<div class="mcard-line"><span>دفع <b>' + ar(paidN) + '</b> من ' + ar(owed) + ' شهر</span>' +
        '<span class="muted phone">' + esc(G.slotPeople(m).map(function (p) { return p.phone || '—'; }).join(' · ')) + '</span></div>' +
        '<div class="bar" data-done="' + (owed > 0 && paidN >= owed ? '1' : '0') + '"><span style="width:' + pct + '%"></span></div>' +
        (mine
          ? '<button class="mcard-x" data-act="remove-me">اخرج من الجمعية</button>'
          : (admin ? '<button class="mcard-x" data-act="remove-member" data-id="' + m.id + '" data-name="' + esc(m.name) + '">شيله من الجمعية</button>' : '')) +
        '</div>';
    });

    html += '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="share-code">ابعت كود الجمعية</button>' +
      '<button class="btn btn--ghost btn--small" data-act="order">ترتيب الشهور</button></div>';
    return html + sign();
  }

  /* ================= شاشة: السجل ================= */
  function screenHistory() {
    var html = topbar() + '<h2 class="page-title">السجل</h2>' + banner() + busyLine();
    if (!G.setupReady()) {
      return html + '<p class="lead">السجل بيمتلي لما تحدد المبلغ وعدد الأعضاء وشهر البداية.</p>' +
        '<button class="btn" data-act="tab" data-tab="setup">روح للإعداد</button>' + sign();
    }
    html += '<p class="lead">من ' + ymLabel(G.startKey()) + ' لحد ' + ymLabel(G.lastKey()) +
      '، ' + ar(G.count()) + ' شهر. دوس على أي شهر تفتحه.</p><div class="hist">';

    G.circleMonths().slice().reverse().forEach(function (key) {
      var n = G.paidCount(key);
      var sum = n * G.amount();
      var list = G.orderedMembers();
      html += '<button class="hrow-hist" data-act="goto-month" data-month="' + key + '"' +
        (key === S.month ? ' data-now="1"' : '') + '>' +
        '<div class="hrow-top"><span class="hrow-month">' + ymLabel(key) + '</span>' +
        '<span class="hrow-sum">' + (n > 0
          ? 'دفع <b>' + ar(n) + ' من ' + ar(G.payersCount(key)) + '</b> · ' + money(sum) + ' ج'
          : 'لسه محدش دفع') + '</span></div>' +
        '<div class="hrow-dots">' + list.map(function (m) {
          var p = G.paidMap(key)[m.id];
          var ex = G.exemptId(key) === m.id;
          var st = ex ? 'x' : (p ? 1 : 0);
          var out = '<span class="dot" data-paid="' + st + '" title="' + esc(m.name) + (ex ? ' · صاحب الدور' : '') + '">' +
            esc(m.name.charAt(0)) + '</span>';
          if (m.name2) {
            out += '<span class="dot dot--2" data-paid="' + st + '" title="' + esc(m.name2) + (ex ? ' · صاحب الدور' : '') + '">' +
              esc(m.name2.charAt(0)) + '</span>';
          }
          return out;
        }).join('') + '</div></button>';
    });
    return html + '</div>' + sign();
  }

  /* ================= شاشة: الإعداد ================= */
  function screenSetup() {
    var c = G.C();
    var y = +G.startKey().slice(0, 4);
    var thisYear = new Date().getFullYear();
    var from = Math.min(y, thisYear - 1), to = Math.max(y, thisYear + 4), i;
    var years = [];
    for (i = from; i <= to; i++) years.push(i);
    var m = G.me();

    var html = topbar() + '<h2 class="page-title">الإعداد</h2>' + banner() + busyLine();
    html += '<p class="lead">الأساسيات: المبلغ، عدد الأعضاء، وشهر البداية. الباقي بتحسبه لوحدها.</p>';

    html += '<div class="card form">' +
      '<div class="field"><label for="f-name">اسم الجمعية (اختياري)</label>' +
      '<input class="inp inp--text" id="f-name" type="text" maxlength="40" placeholder="مثال: جمعية الشغل" value="' + esc(c.name || '') + '"></div>' +
      '<div class="field"><label for="f-amount">المبلغ الشهري من كل عضو</label>' +
      '<input class="inp" id="f-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="' + (G.amount() ? money(G.amount()) : '') + '">' +
      '<span class="hint">بالجنيه. صاحب الدور مايدفعش في شهره، فالقبض = المبلغ × (عدد الأعضاء − ١).</span></div>' +
      '<div class="field"><label for="f-count">عدد الأدوار (الشهور)</label>' +
      '<input class="inp" id="f-count" type="text" inputmode="numeric" autocomplete="off" value="' + ar(G.count()) + '">' +
      '<span class="hint">من ٢ لـ ' + ar(MAX_COUNT) + '. الدور ممكن يشيل شخص واحد أو اتنين، وعدد الشهور = عدد الأدوار.</span></div>' +
      '<div class="field"><label for="f-month">شهر البداية</label>' +
      '<div class="two"><select class="sel" id="f-month">' + MONTHS.map(function (nm, idx) {
        return '<option value="' + idx + '"' + (idx === +G.startKey().slice(5, 7) - 1 ? ' selected' : '') + '>' + nm + '</option>';
      }).join('') + '</select><select class="sel" id="f-year">' + years.map(function (yr) {
        return '<option value="' + yr + '"' + (yr === y ? ' selected' : '') + '>' + ar(yr) + '</option>';
      }).join('') + '</select></div></div>' +
      '</div>';

    html += codeCard();

    // بياناتي
    html += '<h3 class="sec-title">بياناتي</h3>' +
      '<div class="card form">' +
      '<div class="field"><label for="me-name">اسمي</label>' +
      '<input class="inp inp--text" id="me-name" type="text" maxlength="30" value="' + esc(m ? m.name : '') + '"></div>' +
      '<div class="field"><label for="me-phone">رقم انستاباي</label>' +
      '<input class="inp inp--text phone" id="me-phone" type="text" inputmode="tel" maxlength="30" value="' + esc(m ? m.phone : '') + '">' +
      '<span class="hint">بيظهر بشكل كبير في الشهر اللي بتقبض فيه.</span></div>' +
      '<div class="field"><label for="me-name2">اسم تاني في نفس الدور (اختياري)</label>' +
      '<input class="inp inp--text" id="me-name2" type="text" maxlength="30" placeholder="سيبها فاضية لو الدور ليك لوحدك" value="' + esc(m && m.name2 ? m.name2 : '') + '"></div>' +
      '<div class="field"><label for="me-phone2">رقم انستاباي التاني</label>' +
      '<input class="inp inp--text phone" id="me-phone2" type="text" inputmode="tel" maxlength="30" value="' + esc(m && m.phone2 ? m.phone2 : '') + '">' +
      '<span class="hint">لو الدور بتاعك فيه شخص تاني: الاسمين والرقمين بيظهروا للكل في شهركو، وكل واحد فيكو بيرفع صورة تحويله.</span></div>' +
      '<button class="btn btn--ghost btn--small" data-act="save-me">حفظ بياناتي</button>' +
      '</div>';

    html += '<div class="btn-row"><button class="btn btn--danger btn--small" data-act="leave">خروج من الجمعية</button></div>';
    if (G.isAdmin()) {
      html += '<h3 class="sec-title">مسح الجمعية</h3>' +
        '<div class="card card--note">ده بيمسح الجمعية كلها: الأعضاء، الدفعات، وصور التحويل. ' +
        'مش هينفع ترجعها تاني.<div class="empty-cta">' +
        '<button class="btn btn--danger btn--small" data-act="delete-circle">امسح الجمعية</button></div></div>';
    }
    html += '<div class="card card--note" style="margin-top:14px">البيانات كلها على Firebase بتاعتك، وكل الأعضاء بيشوفوا نفس الحاجة في نفس اللحظة.</div>';
    return html + sign();
  }

  /* ================= صفحات جوه التاب ================= */
  function pageMember(id) {
    var m = G.memberById(id);
    if (!m) return screenMembers();
    var mk = G.memberMonth(m.id);
    var paidN = G.paidMonthsFor(m.id);
    var total = G.amount() * G.owedMonthsFor(m.id);
    var paidAmt = paidN * G.amount();
    var html = topbar() + '<button class="back-today" data-act="back" style="margin-top:16px">&#8250; رجوع</button>' +
      '<h2 class="page-title">' + esc(G.slotNames(m)) + '</h2>' + banner();

    html += '<div class="card"><div class="mdet">' +
      '<div class="mdet-row"><span>دفع لحد دلوقتي</span><b class="accent">' + money(paidAmt) + ' ج</b></div>' +
      '<div class="mdet-row"><span>فاضل عليه</span><b class="' + (total - paidAmt > 0 ? 'warn' : 'good') + '">' +
        (total - paidAmt > 0 ? money(total - paidAmt) + ' ج' : 'خلص') + '</b></div>' +
      '<div class="mdet-row"><span>إجمالي عليه</span><b>' + money(total) + ' ج</b></div>' +
      '<div class="mdet-row"><span>دوره</span><b>' + (mk ? ymLabel(mk) : '—') + '</b></div>' +
      G.slotPeople(m).map(function (p, pi) {
        return '<div class="mdet-row"><span>انستاباي' + (G.isPair(m) ? ' · ' + esc(p.name) : '') + '</span><b class="phone">' + esc(p.phone || '—') + '</b></div>';
      }).join('') +
      '</div></div>';

    html += '<h3 class="sec-title">الشهور</h3><div class="card card--flat"><div class="months" style="margin-top:0">' +
      G.circleMonths().map(function (key) {
        var p = G.paidMap(key)[m.id];
        var ex = G.exemptId(key) === m.id;
        return '<span class="mon" data-paid="' + (ex ? 'x' : (p ? 1 : 0)) + '" data-turn="' + (mk === key ? 1 : 0) + '">' +
          (p ? '✓ ' : '') + ymName(key) + (ex ? ' · صاحب الدور' : '') + '</span>';
      }).join('') + '</div></div>';

    var recs = [];
    Object.keys(G.S.payments).forEach(function (k) {
      var p = G.S.payments[k][m.id];
      if (p && p.hasReceipt) recs.push({ k: k, slot: 1 });
      if (p && p.hasReceipt2) recs.push({ k: k, slot: 2 });
    });
    if (recs.length) {
      html += '<h3 class="sec-title">صور التحويل</h3><div class="months">' +
        recs.map(function (r) {
          var who = G.isPair(m) ? ' · ' + esc(firstName(G.slotPeople(m)[r.slot - 1].name)) : '';
          return '<button class="mon" data-act="receipt" data-month="' + r.k + '" data-uid="' + m.id + '" data-slot="' + r.slot + '">' +
            ymName(r.k) + who + ' · شوف</button>';
        }).join('') + '</div>';
    }

    if (G.isPair(m)) {
      html += '<div class="card card--note">الدور ده فيه اتنين. الأرقام اللي فوق للدور كله، ونصيب كل واحد النص: ' +
        moneyS(G.amount() / 2) + ' ج في الشهر، و' + moneyS(G.amount() * Math.max(0, G.count() - 1) / 2) + ' ج من القبض.</div>';
    }

    // الأدمن بس: يحط اسم ورقم تاني على الدور ده (الـRules بتسمحله بالحقلين دول بس).
    if (G.isAdmin()) {
      html += '<h3 class="sec-title">الدور فيه شخص تاني</h3>' +
        '<div class="card form">' +
        '<div class="field"><label for="p-name2">اسم تاني في نفس الدور</label>' +
        '<input class="inp inp--text" id="p-name2" type="text" maxlength="30" placeholder="سيبها فاضية لو الدور لشخص واحد" value="' + esc(m.name2 || '') + '"></div>' +
        '<div class="field"><label for="p-phone2">رقم انستاباي التاني</label>' +
        '<input class="inp inp--text phone" id="p-phone2" type="text" inputmode="tel" maxlength="30" value="' + esc(m.phone2 || '') + '"></div>' +
        '<span class="hint">لو الدور فيه اتنين: الاسمين والرقمين بيظهروا للكل في شهرهم، وكل واحد بيرفع صورة تحويله.</span>' +
        '<button class="btn btn--ghost btn--small" data-act="save-partner" data-id="' + m.id + '">حفظ الدور</button>' +
        '</div>';
    }
    return html + sign();
  }

  function pageOrder() {
    var list = G.orderedMembers();
    var html = topbar() + '<button class="back-today" data-act="back" style="margin-top:16px">&#8250; رجوع</button>' +
      '<h2 class="page-title">ترتيب الشهور</h2>' + banner() +
      '<p class="lead">اللي فوق بيقبض أول شهر. حرّك أي حد فوق أو تحت، والترتيب بيتحفظ للكل.</p>' +
      '<div class="card">';
    list.forEach(function (m, i) {
      var mk = ymAdd(G.startKey(), i);
      html += '<div class="order-row">' +
        '<span class="order-num">' + ar(i + 1) + '</span>' +
        '<span class="order-name">' + esc(m.name) + '<span style="color:var(--ink-3);font-weight:400"> · ' + ymLabel(mk) + '</span></span>' +
        '<button class="order-mv" data-act="move" data-id="' + m.id + '" data-dir="-1"' + (i === 0 ? ' disabled' : '') + ' aria-label="فوق">▲</button>' +
        '<button class="order-mv" data-act="move" data-id="' + m.id + '" data-dir="1"' + (i === list.length - 1 ? ' disabled' : '') + ' aria-label="تحت">▼</button>' +
        '</div>';
    });
    return html + '</div>' + sign();
  }

  function pageReceipt(url) {
    return '<div class="backdrop" data-act="close-page-bg"><div class="sheet">' +
      '<div class="sheet-head"><span class="sheet-title">' + esc((S.page && S.page.title) || 'صورة التحويل') + '</span>' +
      '<button class="sheet-x" data-act="close-page" aria-label="إغلاق">' +
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<img class="sheet-img" src="' + esc(url) + '" alt="صورة التحويل">' +
      '</div></div>';
  }

  function pageConfirm() {
    var p = S.page;
    return '<div class="backdrop"><div class="sheet">' +
      '<div class="sheet-head"><span class="sheet-title">' + esc(p.title || 'متأكد؟') + '</span></div>' +
      '<div style="font-size:13.5px;line-height:1.9;color:var(--ink-2)">' + esc(p.text || '') + '</div>' +
      '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="confirm-no">لا</button>' +
      '<button class="btn btn--danger btn--small" data-act="confirm-yes">' + esc(p.ok || 'آه') + '</button></div>' +
      '</div></div>';
  }

  /* ================= الرسم ================= */
  function screenHtml() {
    if (!G.cfgReady()) return screenNotReady();
    if (!S.booted) return '<div class="boot">لحظة…</div>';
    if (!S.uid) return '<div class="boot">' + (S.err ? esc(S.err) : 'بندخل…') + '</div>';
    if (!S.code || !S.circle) {
      if (S.code && !S.circle && !S.err) return '<div class="boot">بنجيب الجمعية…</div>';
      return screenHome();
    }
    if (S.page) {
      if (S.page.type === 'member') return pageMember(S.page.id);
      if (S.page.type === 'order') return pageOrder();
      if (S.page.type === 'receipt') return pageReceipt(S.page.url);
      if (S.page.type === 'loading') return '<div class="boot">بنجيب الصورة…</div>';
      if (S.page.type === 'confirm') return pageConfirm();
    }
    if (S.tab === 'members') return screenMembers();
    if (S.tab === 'history') return screenHistory();
    if (S.tab === 'setup') return screenSetup();
    return screenMonth();
  }

  function render() {
    var a = document.activeElement, id = a && a.id, pos = null;
    if (id && a.selectionStart != null) pos = a.selectionStart;
    var sc = a && a.scrollTop;
    var pageY = window.pageYOffset;

    app.innerHTML = screenHtml() + (S.code && S.circle ? tabbar() : '');

    if (id) {
      var el = document.getElementById(id);
      if (el && el.focus) {
        try { el.focus(); if (pos != null && el.setSelectionRange) el.setSelectionRange(pos, pos); } catch (e) {}
      }
    }
    if (S._top) { window.scrollTo(0, 0); S._top = false; }
    else if (pageY) window.scrollTo(0, pageY);
    if (flash) window.setTimeout(function () { flash = ''; }, 2600);
  }

  G.setRender(render);

  /* ================= الأحداث ================= */
  function setErr(e) {
    S.err = e ? (e.code === 'code-not-found' ? 'مفيش جمعية بالكود ده. راجع الكود تاني.' : G.friendlyMsg ? G.friendlyMsg(e) : (e.message || String(e))) : '';
    render();
  }

  app.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    var act = el.getAttribute('data-act');

    if (act === 'reload') { location.reload(); return; }
    if (act === 'tab') { S.err = ''; G.setTab(el.getAttribute('data-tab')); return; }
    if (act === 'mode') { S.joinMode = el.getAttribute('data-mode'); S.err = ''; S._top = true; render(); return; }
    if (act === 'home') {
      S.joinMode = 'home'; S.page = null; S.err = ''; S.note = ''; S._top = true;
      G.detach();          // يخرج من الجمعية ويرجع لليستة
      render();
      G.refreshSaved();    // وبنتأكد من الليستة من السيرفر
      return;
    }
    if (act === 'open-circle') {
      var oc = el.getAttribute('data-code');
      S.err = '';
      G.openSaved(oc, function (err) {
        if (err) { S.err = err.message || String(err); render(); }
      });
      return;
    }
    if (act === 'back') { S.page = null; S.err = ''; render(); return; }
    if (act === 'close-page') { S.page = null; render(); return; }
    if (act === 'close-page-bg') { if (e.target === el) { S.page = null; render(); } return; }

    if (act === 'copy-code') {
      copyText(S.code, function (ok) {
        flash = ok ? 'اتنسخ الكود ' + S.code : 'مش قادر أنسخ، اكتبه بإيدك';
        render();
      });
      return;
    }
    if (act === 'share-code') {
      var txt = 'انضم لجمعية ' + (G.C().name || '') + ' على تطبيق جمعيتي. الكود: ' + S.code;
      if (navigator.share) {
        navigator.share({ text: txt }).catch(function () {});
      } else {
        copyText(txt, function (ok) { flash = ok ? 'اتنسخ الكلام، ابعته لأي حد' : 'مش قادر أنسخ'; render(); });
      }
      return;
    }
    if (act === 'copy-phone') {
      copyText(el.getAttribute('data-phone'), function (ok) {
        flash = ok ? 'اتنسخ رقم انستاباي' : 'مش قادر أنسخ';
        render();
      });
      return;
    }
    if (act === 'join-submit') { doJoin(); return; }

    if (act === 'prev') { S.month = ymAdd(S.month, -1); render(); return; }
    if (act === 'next') { S.month = ymAdd(S.month, 1); render(); return; }
    if (act === 'today') { S.month = todayKey(); render(); return; }
    if (act === 'goto-month') { G.setMonth(el.getAttribute('data-month')); return; }

    if (act === 'toggle-me') {
      var paid = el.getAttribute('data-paid') === '1';
      G.markPaid(S.month, !paid, function (err) {
        if (err) { S.err = err.message || String(err); render(); }
      });
      return;
    }
    if (act === 'upload') {
      var upSlot = +el.getAttribute('data-slot') || 1;
      G.pickImage(function (file) {
        G.uploadReceipt(file, el.getAttribute('data-month'), upSlot, function (err) {
          if (err) { S.err = err.message || String(err); render(); }
          else { flash = upSlot === 2 ? 'اترفعت صورة التحويل التانية' : 'اترفعت صورة التحويل'; render(); }
        });
      });
      return;
    }
    if (act === 'receipt') {
      var rMonth = el.getAttribute('data-month'), rUid = el.getAttribute('data-uid');
      var rSlot = +el.getAttribute('data-slot') || 1;
      var rMem = G.memberById(rUid);
      var rWho = G.isPair(rMem) && G.slotPeople(rMem)[rSlot - 1] ? G.slotPeople(rMem)[rSlot - 1].name : '';
      S.page = { type: 'loading' }; render();
      G.openReceipt(rMonth, rUid, rSlot, function (err, url) {
        if (err) { S.page = null; S.err = err.message || String(err); render(); return; }
        S.page = { type: 'receipt', url: url, title: 'صورة التحويل' + (rWho ? ' · ' + rWho : '') }; render();
      });
      return;
    }

    if (act === 'open-member') { S.page = { type: 'member', id: el.getAttribute('data-id') }; S._top = true; render(); return; }
    if (act === 'order') { S.page = { type: 'order' }; render(); return; }

    if (act === 'move') { moveMember(el.getAttribute('data-id'), +el.getAttribute('data-dir')); return; }

    if (act === 'save-me') { doSaveMe(); return; }
    if (act === 'save-partner') { doSavePartner(el.getAttribute('data-id')); return; }

    if (act === 'delete-circle') {
      S.page = {
        type: 'confirm', title: 'مسح الجمعية',
        text: 'هتمسح الجمعية (' + S.code + ') وكل الأعضاء والدفعات وصور التحويل اللي تحتها. مش هينفع ترجعها تاني.',
        ok: 'امسح'
      };
      pending = function () {
        G.deleteCircle(function (err) {
          if (err) { S.err = err.message || String(err); render(); }
        });
      };
      render();
      return;
    }
    if (act === 'remove-member') {
      var rmName = el.getAttribute('data-name') || '';
      var rmId = el.getAttribute('data-id');
      S.page = {
        type: 'confirm', title: 'شيل ' + rmName,
        text: 'هيخرج من الجمعية ومش هيظهر في اللستة. دفعاته وصوره القديمة بتفضل في السجل زي ما هي.',
        ok: 'شيله'
      };
      pending = function () {
        G.removeMember(rmId, function (err) { if (err) { S.err = err.message || String(err); render(); } });
      };
      render();
      return;
    }
    if (act === 'remove-me') {
      S.page = {
        type: 'confirm', title: 'خروج من الجمعية',
        text: 'هتخرج من الجمعية ومش هتظهر في اللستة. لو حبيت ترجع، ادخل بالكود تاني.',
        ok: 'اخرج'
      };
      pending = function () {
        G.removeMember(S.uid, function (err) { if (err) { S.err = err.message || String(err); render(); } });
      };
      render();
      return;
    }
    if (act === 'leave') {
      S.page = {
        type: 'confirm', title: 'خروج من الجمعية',
        text: 'هتتشال من أعضاء الجمعية على السيرفر، ومش هتشوف بياناتها تاني إلا لو دخلت بالكود من جديد.',
        ok: 'اخرج'
      };
      pending = function () {
        G.leaveCircle(function (err) { if (err) { S.err = err.message || String(err); render(); } });
      };
      render();
      return;
    }
    if (act === 'confirm-yes') {
      var fn = pending; pending = null; S.page = null;
      if (fn) fn();
      return;
    }
    if (act === 'confirm-no') { pending = null; S.page = null; render(); return; }
  });

  function doJoin() {
    var nameEl = document.getElementById('j-name');
    var phoneEl = document.getElementById('j-phone');
    var codeEl = document.getElementById('j-code');
    var name = (nameEl && nameEl.value || '').trim().replace(/\s+/g, ' ');
    var phone = (phoneEl && phoneEl.value || '').trim();
    var isCreate = S.joinMode === 'create';
    var code = isCreate ? newCode() : normCode(codeEl && codeEl.value);

    if (name.length < 2) { S.err = 'اكتب اسمك (حرفين على الأقل).'; render(); return; }
    if (!phone) { S.err = 'اكتب رقم انستاباي اللي التحويل عليه.'; render(); return; }
    if (!isCreate && code.length !== CODE_LEN) { S.err = 'الكود ' + ar(CODE_LEN) + ' حروف/أرقام.'; render(); return; }

    S.err = '';
    G.joinCircle(code, name, phone, isCreate, function (err) {
      if (err) {
        S.err = err.code === 'code-not-found' ? 'مفيش جمعية بالكود ده. راجع الكود تاني.'
          : (err.code === 'permission-denied' ? 'مش مسموح. راجع الـ Rules في Firebase.'
          : (err.message || String(err)));
        render();
        return;
      }
      S.month = todayKey();
      S.joinMode = 'home';
      flash = isCreate ? 'الجمعية اتعملت. الكود ' + code + ' — ابعته للأعضاء' : '';
      render();
    });
  }

  function doSaveMe() {
    var n = document.getElementById('me-name');
    var p = document.getElementById('me-phone');
    var n2 = document.getElementById('me-name2');
    var p2 = document.getElementById('me-phone2');
    var name = (n && n.value || '').trim().replace(/\s+/g, ' ');
    var phone = (p && p.value || '').trim();
    var name2 = (n2 && n2.value || '').trim().replace(/\s+/g, ' ');
    var phone2 = (p2 && p2.value || '').trim();
    if (name.length < 2) { S.err = 'اكتب اسمك (حرفين على الأقل).'; render(); return; }
    if (name2 && name2.length < 2) { S.err = 'اسم الشخص التاني حرفين على الأقل، أو سيب الخانة فاضية.'; render(); return; }
    G.saveMe({ name: name, phone: phone, name2: name2, phone2: phone2 }, function (err) {
      if (err) { S.err = err.message || String(err); render(); }
      else { S.err = ''; flash = name2 ? 'اتحفظت بياناتكو' : 'اتحفظت بياناتك'; render(); }
    });
  }

  function doSavePartner(uid) {
    var n2 = document.getElementById('p-name2');
    var p2 = document.getElementById('p-phone2');
    var name2 = (n2 && n2.value || '').trim().replace(/\s+/g, ' ');
    var phone2 = (p2 && p2.value || '').trim();
    if (name2 && name2.length < 2) { S.err = 'اسم الشخص التاني حرفين على الأقل، أو سيب الخانة فاضية.'; render(); return; }
    G.savePartner(uid, name2, phone2, function (err) {
      if (err) {
        S.err = (err.code === 'permission-denied')
          ? 'مش مسموح لسه: لازم تحدّث الـRules في Firebase الأول عشان الأدمن يعدّل دور عضو تاني.'
          : (err.message || String(err));
        render();
      } else { S.err = ''; flash = 'اتحفظ الدور'; render(); }
    });
  }

  function moveMember(id, dir) {
    var list = G.orderedMembers().map(function (m) { return m.id; });
    var i = list.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    G.saveSettings({ order: list }, function (err) {
      if (err) { S.err = err.message || String(err); render(); }
    });
  }

  /* الإعدادات: بتتحفظ على change عشان ما نعيدش رسم الشاشة وانت بتكتب */
  app.addEventListener('change', function (e) {
    var id = e.target && e.target.id;
    if (!id) return;
    if (id === 'f-name') {
      G.saveSettings({ name: e.target.value.trim() }, function (err) { if (err) { S.err = err.message; render(); } });
      return;
    }
    if (id === 'f-amount') {
      var amt = Math.max(0, Math.round(toNum(e.target.value)));
      G.saveSettings({ amount: amt }, function (err) { if (err) { S.err = err.message; render(); } });
      return;
    }
    if (id === 'f-count') {
      var n = Math.round(toNum(e.target.value));
      if (n < 2) n = 2;
      if (n > MAX_COUNT) n = MAX_COUNT;
      if (n < G.orderedMembers().length) {
        n = G.orderedMembers().length;
        e.target.value = ar(n);
        S.err = 'مش أقل من عدد الأعضاء اللي دخلوا (' + ar(n) + ').';
        render();
        return;
      }
      S.err = '';
      G.saveSettings({ count: n }, function (err) { if (err) { S.err = err.message; render(); } });
      return;
    }
    if (id === 'f-month' || id === 'f-year') {
      var ms = document.getElementById('f-month'), ys = document.getElementById('f-year');
      if (!ms || !ys) return;
      var key = ys.value + '-' + (String(+ms.value + 1).length < 2 ? '0' : '') + (+ms.value + 1);
      G.saveSettings({ start: key }, function (err) { if (err) { S.err = err.message; render(); } });
      return;
    }
  });

  /* أول رسم */
  render();
})();
