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
  // "مارس" لو شهر واحد (بالسنة)، أو "مارس و مايو" لو أكتر — بالسنة لكل شهر
  // لو الشهور واقعة في سنين مختلفة.
  function ymList(ks) {
    if (!ks.length) return '';
    if (ks.length === 1) return ymName(ks[0]) + ' ' + ar(ks[0].slice(0, 4));
    var years = {}, multi = false;
    ks.forEach(function (k) { years[k.slice(0, 4)] = 1; });
    multi = Object.keys(years).length > 1;
    return ks.map(function (k) { return ymName(k) + (multi ? ' ' + ar(k.slice(0, 4)) : ''); }).join(' و ');
  }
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
  var checkClaimOnLoad = false;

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
        // partner: العضو الأساسي اللي الدور بتاعه مشترك معاه (اختياري).
        // name2 / phone2: من النسخة القديمة، بنقراهم للتوافق بس.
        return { id: d.id, name: v.name || '', phone: v.phone || '',
                 partner: v.partner || '', name2: v.name2 || '', phone2: v.phone2 || '',
                 partners: (v.partners && v.partners.slice) ? v.partners.slice() : [],
                 halfOnly: v.halfOnly === true,
                 linkedTo: v.linkedTo || '', claimTo: v.claimTo || '', ghost: !!v.ghost,
                 joinedAt: v.joinedAt || null };
      });
      // الحسابات المربوطة مش أعضاء: بنعدّ الناس بس
      var people = q.docs.filter(function (d) { return !(d.data() || {}).linkedTo; }).length;
      patchEntry(code, { members: people });
      tryClaim();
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
  /* عدد الشهور = أكبر حاجة بين اللي الأدمن ظبطه وعدد الأدوار الفعلي.
     ليه: العضو لما بينضم مش بيقدر يزوّد count (مستند الجمعية للأدمن بس)،
     فممكن عدد الأعضاء يزيد عن عدد الشهور، وساعتها الأدوار الزيادة مايلاقوش
     شهر خالص والشهور تقف بدري. الحساب كله بيمشي على الأدوار الحقيقية. */
  // جدول الشهور اللي الأدمن ظبطه بنفسه: [{m:'2027-03', ids:['x','y']}].
  // لو موجود، هو المصدر: كل شهر فيه اسم واحد (دور كامل) أو اسمين (نصين).
  var schCache = null, schRef = undefined;
  function schedule() {
    var raw = C().schedule;
    if (raw === schRef) return schCache;
    schRef = raw;
    if (!raw || !raw.length || !raw.slice) { schCache = null; return null; }
    var out = [], i, e;
    for (i = 0; i < raw.length; i++) {
      e = raw[i] || {};
      if (!e.m || !/^[0-9]{4}-[0-9]{2}$/.test(e.m)) continue;
      out.push({ m: e.m, ids: (e.ids && e.ids.slice) ? e.ids.slice(0, 2) : [] });
    }
    schCache = out.length ? out : null;
    return schCache;
  }
  function monthsCount() {
    var sch = schedule();
    if (sch) return sch.length;
    return Math.max(count(), turnCount());
  }
  function lastKey() { return ymAdd(startKey(), Math.max(1, monthsCount()) - 1); }
  function setupReady() { return amount() > 0 && count() >= 2 && !!C().start; }

  // ترتيب الشهور: order في مستند الجمعية، وأي حد مش موجود فيه بيلحق بالآخر
  // حسب وقت الانضمام. كده الانضمام مش محتاج يكتب على مستند الجمعية.
  function orderedMembers() {
    var byId = {}, listed = [], rest = [];
    // الحساب المربوط (جهاز تاني لنفس الشخص) مش عضو: مش بياخد دور،
    // ومش بيظهر في لستة الأعضاء ولا في العدّ ولا في السجل.
    var people = S.members.filter(function (m) { return !m.linkedTo; });
    people.forEach(function (m) { byId[m.id] = m; });
    (C().order || []).forEach(function (id) {
      if (byId[id] && !listed.some(function (x) { return x.id === id; })) listed.push(byId[id]);
    });
    people.slice().sort(function (a, b) {
      var ta = a.joinedAt && a.joinedAt.seconds ? a.joinedAt.seconds : 0;
      var tb = b.joinedAt && b.joinedAt.seconds ? b.joinedAt.seconds : 0;
      if (ta !== tb) return ta - tb;
      return a.id < b.id ? -1 : 1;
    }).forEach(function (m) {
      if (!listed.some(function (x) { return x.id === m.id; })) rest.push(m);
    });
    return listed.concat(rest);
  }
  /* ---------- الأدوار ----------
     الدور = عضو أساسي، وأي عضو تاني حاطط partner = العضو الأساسي.
     الدور حصة واحدة في الشهر، سواء فيه شخص واحد أو اتنين.
     الحساب كله بيتبني على turns() عشان أي مكان كان فاكر إن "عضو = دور"
     يفضل صح لما الدور يشيل اتنين. */
  var turnsCache = null, turnsSig = '';
  function turnsSignature() {
    var s = '';
    S.members.forEach(function (m) {
      s += m.id + ':' + (m.partner || '') + ':' + ((m.partners || []).join('+')) + ':' + (m.halfOnly ? 'H' : '') + ':' + (m.linkedTo || '') + ':' + (m.claimTo || '') + '|';
    });
    var sch = C().schedule;
    if (sch && sch.length) {
      sch.forEach(function (e) { s += '|' + (e && e.m) + ':' + ((e && e.ids) || []).join('+'); });
    }
    return s + '#' + (C().order || []).join(',');
  }
  // الأدوار اللي العضو شريك فيها (نص). الواحد ينفع يبقى نص في أكتر من دور،
  // والأدمن هو اللي بيحددها بنفسه. الخانة القديمة partner لسه بتتقرا.
  function anchorIdsOf(m) {
    var out = [], i;
    if (!m) return out;
    if (m.partner) out.push(m.partner);
    if (m.partners && m.partners.length) {
      for (i = 0; i < m.partners.length; i++) if (out.indexOf(m.partners[i]) < 0) out.push(m.partners[i]);
    }
    return out.filter(function (x) { return x && x !== m.id; });
  }
  // عضو نص بس (من غير دور خاص بيه). الأدمن هو اللي بيقرر ده، ولو مش مفعّل
  // العضو بيحتفظ بدوره الكامل وبيبقى نص كمان في أدوار حد تاني.
  // الخانة القديمة partner معناها نص بس، عشان الجمعيات القديمة ماتتغيرش.
  function isHalfOnly(m) {
    return !!(m && (m.halfOnly === true || m.partner));
  }
  function turns() {
    var sig = turnsSignature();
    if (turnsCache && sig === turnsSig) return turnsCache;
    var sch = schedule(), schOut = [], schById = {};
    if (sch) {
      S.members.forEach(function (m) { if (!m.linkedTo) schById[m.id] = m; });
      sch.forEach(function (e) {
        var ms = [];
        e.ids.forEach(function (id) {
          var m = schById[id];
          if (m && ms.indexOf(m) < 0 && ms.length < 2) ms.push(m);
        });
        if (!ms.length) return;
        schOut.push({ anchor: ms[0], members: ms, mk: e.m });
      });
      turnsCache = schOut; turnsSig = sig;
      return schOut;
    }
    var list = orderedMembers(), byId = {}, out = [], turnOf = {};
    // الحساب المربوط بعضو تاني مش بياخد دور، والحساب المستني تأكيد برضه
    // مش بياخد دور لحد ما الأدمن يقرر (يوافق أو يقول ده حد تاني).
    list = list.filter(function (m) { return !m.linkedTo && !m.claimTo; });
    list.forEach(function (m) { byId[m.id] = m; });
    // كل عضو ليه دوره، إلا اللي الأدمن خلاه نص وبس.
    list.forEach(function (m) {
      if (isHalfOnly(m) && anchorIdsOf(m).length) return;
      var t = { anchor: m, members: [m] };
      out.push(t); turnOf[m.id] = [t];
    });
    // النص بيلحق بدور اللي هو شريك فيه، من غير ما دوره يتشال.
    list.forEach(function (m) {
      var ids = anchorIdsOf(m);
      ids.forEach(function (id) {
        var a = byId[id];
        if (!a) return;
        if (anchorIdsOf(a).indexOf(m.id) >= 0) return;      // تبادل: مفيش
        var t = turnOf[id] && turnOf[id][0];
        if (!t || t.members.length >= 2) return;
        if (t.members.indexOf(m) >= 0) return;
        t.members.push(m);
        if (!turnOf[m.id]) turnOf[m.id] = [];
        if (turnOf[m.id].indexOf(t) < 0) turnOf[m.id].push(t);
      });
      // نص من غير دور صالح: يبقى له دور لوحده
      if (!turnOf[m.id]) { var own = { anchor: m, members: [m] }; out.push(own); turnOf[m.id] = [own]; }
    });
    out.sort(function (x, y) { return list.indexOf(x.anchor) - list.indexOf(y.anchor); });
    turnsCache = out; turnsSig = sig;
    return out;
  }
  function turnMonth(t) {
    if (!t) return null;
    return t.mk || ymAdd(startKey(), turns().indexOf(t));
  }
  function turnsOfMember(id) {
    var ts = turns(), out = [], i, j;
    for (i = 0; i < ts.length; i++) {
      for (j = 0; j < ts[i].members.length; j++) if (ts[i].members[j].id === id) out.push(ts[i]);
    }
    return out;
  }
  function turnCount() { return turns().length; }
  function turnOfMember(id) {
    var ts = turns(), i, j;
    for (i = 0; i < ts.length; i++) {
      for (j = 0; j < ts[i].members.length; j++) if (ts[i].members[j].id === id) return ts[i];
    }
    return null;
  }
  // دوره هو: الدور اللي هو صاحبه (مش اللي هو نص فيه)
  function ownTurnOf(id) {
    var ts = turnsOfMember(id), i;
    for (i = 0; i < ts.length; i++) if (ts[i].anchor.id === id) return ts[i];
    return null;
  }
  function turnIndex(id) {
    var t = ownTurnOf(id) || turnOfMember(id);
    return t ? turns().indexOf(t) : -1;
  }
  function memberMonth(id) {
    var t = ownTurnOf(id) || turnOfMember(id);
    if (!t) return null;
    return t.mk || ymAdd(startKey(), turns().indexOf(t));
  }
  // كل شهور العضو: واحد في العادي، واتنين لو هو نص في دورين.
  function memberMonths(id) {
    var ts = turns();
    return turnsOfMember(id).map(function (t) { return t.mk || ymAdd(startKey(), ts.indexOf(t)); });
  }
  function collectorTurn(monthKey) {
    var ts = turns(), i;
    if (schedule()) {
      for (i = 0; i < ts.length; i++) if (ts[i].mk === monthKey) return ts[i];
      return null;
    }
    i = ymDiff(startKey(), monthKey);
    return (i >= 0 && i < ts.length) ? ts[i] : null;
  }
  // للتوافق: أماكن محتاجة عضو واحد بس
  function collectorOf(monthKey) {
    var t = collectorTurn(monthKey);
    return t ? t.anchor : null;
  }
  function turnNames(t) {
    var out = [];
    if (!t) return '';
    t.members.forEach(function (m) { out.push(m.name); });
    return out.join(' و ');
  }
  function isAdmin() { return !!(S.circle && S.circle.adminUid && S.circle.adminUid === S.uid); }
  function me() {
    var i, self = null;
    for (i = 0; i < S.members.length; i++) if (S.members[i].id === S.uid) self = S.members[i];
    if (!self) return null;
    // حساب تاني مربوط بعضو قديم: بنشتغل على العضو الأساسي (نفس الدور والدفعات).
    if (self.linkedTo) return memberById(self.linkedTo) || self;
    return self;
  }
  // مستند العضو بتاع الجهاز ده نفسه (اللي بنكتب عليه بياناتي)
  function selfDoc() {
    var i;
    for (i = 0; i < S.members.length; i++) if (S.members[i].id === S.uid) return S.members[i];
    return null;
  }
  // الحساب ده تابع لعضو تاني (نفس الشخص بجهاز جديد)
  function isLinked() { var d = selfDoc(); return !!(d && d.linkedTo); }
  // مطابقة الاسم أو الرقم مع عضو موجود (تلميح للأدمن، مش ربط تلقائي)
  function matchOf(self) {
    if (!self) return null;
    var digits = function (v) { return String(v || '').replace(/[^0-9]/g, ''); };
    var norm = function (v) { return String(v || '').trim().replace(/\s+/g, ' '); };
    var phone = digits(self.phone), name = norm(self.name), out = null;
    S.members.forEach(function (m) {
      if (out || m.id === self.id || m.linkedTo || m.claimTo) return;
      if (phone && digits(m.phone) === phone) { out = { m: m, by: 'phone' }; return; }
      if (name && norm(m.name) === name) out = { m: m, by: 'name' };
    });
    return out;
  }
  // بعد الانضمام بس: لو الاسم أو الرقم مطابق لعضو موجود، بنعلّم الحساب
  // الجديد بـ claimTo (تلميح للأدمن). مفيش ربط تلقائي ومفيش صلاحية.
  function armClaimCheck() {
    checkClaimOnLoad = true;
    setTimeout(tryClaim, 0);
    setTimeout(tryClaim, 700);
  }
  function tryClaim() {
    if (!checkClaimOnLoad || !S.code) return;
    var self = selfDoc();
    if (!self) return;                       // الأعضاء لسه ما وصلوش
    checkClaimOnLoad = false;
    if (self.linkedTo || self.claimTo) return;
    var hit = matchOf(self);
    if (!hit) return;
    db.collection('circles').doc(S.code).collection('members').doc(self.id)
      .set({ claimTo: hit.m.id }, { merge: true })
      .then(function () { S.claimErr = ''; })
      .catch(function (e) {
        // الأغلب إن القواعد القديمة لسه: مفيش حقل claimTo مسموح.
        S.claimErr = 'فيه عضو بنفس اسمك أو رقمك، بس مش قادر أسجّل طلب الربط (' +
          ((e && (e.code || e.message)) || 'error') + '). الأدمن لازم يحدّث قواعد Firebase الأول، وبعدها اقفل التطبيق وافتحه تاني.';
        render();
      });
  }

  function linkedAccounts(id) {
    var out = [];
    S.members.forEach(function (m) { if (m.linkedTo === id) out.push(m); });
    return out;
  }
  function pendingClaims() {
    var out = [];
    S.members.forEach(function (m) {
      if (m.claimTo && !m.linkedTo) out.push({ m: m, target: memberById(m.claimTo) });
    });
    return out;
  }
  // العضو ده مستني تأكيد الأدمن إنه نفس الشخص
  function isPendingClaim(id) {
    var m = memberById(id);
    return !!(m && m.claimTo && !m.linkedTo);
  }
  // كل مستندات العضو: هو + أي حساب مربوط بيه
  function idsOf(id) {
    var out = [id];
    S.members.forEach(function (m) {
      if (m.id !== id && m.linkedTo === id) out.push(m.id);
    });
    return out;
  }

  /* اسم ورقم تاني على نفس المستند: ده من النسخة القديمة (قبل الأدوار
     المشتركة). لسه بنقراه ونعرضه لو موجود، بس مفيش واجهة بتكتبه. */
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
  // دفعة الشهر للعضو: أي حساب من حساباته (هو أو حساب مربوط بيه) دفع.
  function payOf(monthKey, id) {
    var pm = paidMap(monthKey), list = idsOf(id), i;
    for (i = 0; i < list.length; i++) if (pm[list[i]]) return pm[list[i]];
    return null;
  }
  // كل دفعات العضو في الشهر (ممكن يكون دفع من جهازين)
  function payDocs(monthKey, id) {
    var pm = paidMap(monthKey), out = [];
    idsOf(id).forEach(function (u) { if (pm[u]) out.push(pm[u]); });
    return out;
  }
  // العضو مغطّى في الشهر ده: عنده دفعة بنفسه، أو صاحب دوره سجّل نصيبه
  // (coversPartner على دفعة صاحب الدور).
  // العضو دفع بنفسه الشهر ده؟ coverOnly = مستند بيسجّل نصيب الشريك بس،
  // عشان صاحب الدور يقدر يسجّل شريكه ويرفع صورته قبل ما يدفع هو بنفسه.
  function isPaidOwn(monthKey, id) {
    var list = idsOf(id), i, p;
    for (i = 0; i < list.length; i++) {
      p = paidMap(monthKey)[list[i]];
      if (p && !p.coverOnly) return true;
    }
    return false;
  }
  // التغطية جوه دور معين: العضو دفع بنفسه، أو صاحب الدور ده سجّل نصيبه.
  // مهم لو العضو نص في أكتر من دور: تغطية دور ماتغطيش الدور التاني.
  function isCoveredIn(monthKey, t, m) {
    if (isPaidOwn(monthKey, m.id)) return true;
    if (!t || t.anchor.id === m.id) return false;
    var list = idsOf(t.anchor.id), i, a;
    for (i = 0; i < list.length; i++) {
      a = paidMap(monthKey)[list[i]];
      if (a && a.coversPartner) return true;
    }
    return false;
  }
  function isCovered(monthKey, id) {
    if (isPaidOwn(monthKey, id)) return true;
    var ts = turnsOfMember(id), i, j, list, a;
    for (i = 0; i < ts.length; i++) {
      if (ts[i].anchor.id === id) continue;
      list = idsOf(ts[i].anchor.id);
      for (j = 0; j < list.length; j++) {
        a = paidMap(monthKey)[list[j]];
        if (a && a.coversPartner) return true;
      }
    }
    return false;
  }
  // الدور اللي بيقبض الشهر ده مايدفعش. بس لو أي حد فيه عنده دفعة مسجلة
  // (بيانات قديمة) بنعتبر الدور دافع عادي، عشان الأرقام تفضل مطابقة.
  function exemptTurn(monthKey) {
    var t = collectorTurn(monthKey), paid = false;
    if (!t) return null;
    t.members.forEach(function (m) {
      // نص في أكتر من دور: ممكن يكون دفع نصيبه في الدور التاني، فده مش
      // معناه إنه دفع شهره هو. القاعدة القديمة للبيانات القديمة بس.
      if (turnsOfMember(m.id).length > 1) return;
      if (isPaidOwn(monthKey, m.id)) paid = true;
    });
    return paid ? null : t;
  }
  function payersCount(monthKey) { return Math.max(0, turnCount() - (exemptTurn(monthKey) ? 1 : 0)); }
  // الدور اكتمل لما كل أعضائه يبقوا مغطيين
  function paidTurns(monthKey) {
    var ex = exemptTurn(monthKey), n = 0;
    turns().forEach(function (t) {
      if (t === ex) return;
      var all = true;
      t.members.forEach(function (m) { if (!isCoveredIn(monthKey, t, m)) all = false; });
      if (all) n++;
    });
    return n;
  }
  function paidCount(monthKey) { return paidTurns(monthKey); }
  // المحصّل: مجموع أنصبة الأعضاء المغطيين. النص بيدخل بنصه.
  // للجمعيات القديمة الرقم ده = عدد الدافعين × المبلغ، زي الأول بالظبط.
  function collectedAmount(monthKey) {
    var ex = exemptTurn(monthKey), total = 0;
    turns().forEach(function (t) {
      if (t === ex) return;
      var n = 0;
      t.members.forEach(function (m) { if (isCoveredIn(monthKey, t, m)) n++; });
      total += (n / t.members.length) * amount();
    });
    return total;
  }
  function memberById(id) {
    var i;
    for (i = 0; i < S.members.length; i++) if (S.members[i].id === id) return S.members[i];
    return null;
  }
  // الشهور اللي المفروض العضو يدفع فيها (شهر دوره مش منهم)
  // نصيب العضو في الشهر: نص المبلغ عن كل دور فيه مش بيقبض الشهر ده.
  // دور واحد = المبلغ كامل، ونص في دورين = نص المبلغ عن كل واحد.
  function shareOf(id, monthKey) {
    var ex = exemptTurn(monthKey), total = 0;
    turnsOfMember(id).forEach(function (t) {
      if (t === ex) return;
      total += amount() / Math.max(1, t.members.length);
    });
    return total;
  }
  function owedMonthsFor(id) {
    return circleMonths().filter(function (k) { return shareOf(id, k) > 0; }).length;
  }
  function paidMonthsFor(id) {
    var n = 0;
    Object.keys(S.payments).forEach(function (k) { if (isCovered(k, id)) n++; });
    return n;
  }
  function circleMonths() {
    var sch = schedule(), out = [], i;
    if (sch) { sch.forEach(function (e) { out.push(e.m); }); return out; }
    for (i = 0; i < Math.max(1, monthsCount()); i++) out.push(ymAdd(startKey(), i));
    return out;
  }
  // الشهور للعرض في شاشة التحرير: الجدول لو موجود، وإلا الأدوار الحالية.
  function scheduleList() {
    var sch = schedule();
    if (sch) return sch;
    return turns().map(function (t, i) {
      return { m: t.mk || ymAdd(startKey(), i), ids: t.members.map(function (x) { return x.id; }) };
    });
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

  // الأدمن: تأكيد إن الحساب الجديد هو نفس العضو القديم
  function approveClaim(uid, cb) {
    var m = memberById(uid);
    if (!isAdmin()) { if (cb) cb(new Error('تأكيد الحسابات للأدمن بس.')); return; }
    if (!m || !m.claimTo) { if (cb) cb(new Error('مفيش طلب ربط.')); return; }
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid)
      .set({ linkedTo: m.claimTo }, { merge: true })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  // الأدمن: ده حد تاني، يبقى عضو جديد بدور جديد
  function rejectClaim(uid, cb) {
    if (!isAdmin()) { if (cb) cb(new Error('ده للأدمن بس.')); return; }
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid)
      .set({ claimTo: '' }, { merge: true })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  // الأدمن: فك الربط (الحساب يرجع عضو مستقل)
  function unlinkIdentity(uid, cb) {
    if (!isAdmin()) { if (cb) cb(new Error('فك الربط للأدمن بس.')); return; }
    setBusy(true);
    var ref = db.collection('circles').doc(S.code).collection('members').doc(uid);
    // بنفك الربط وبعدها بنمسح الطلب، عشان يرجع عضو عادي بدور لوحده.
    ref.set({ linkedTo: '' }, { merge: true })
      .then(function () { return ref.set({ claimTo: '' }, { merge: true }); })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  // عضو بدون حساب: الأدمن بيضيفه بالاسم بس، وبيعمل دور زي أي حد،
  // والأدمن هو اللي بيسجّل دفعاته ويرفع صوره.
  function newGhostId() {
    var out = 'g', i, chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var buf = null;
    if (window.crypto && window.crypto.getRandomValues) { buf = new Uint8Array(20); window.crypto.getRandomValues(buf); }
    for (i = 0; i < 20; i++) out += chars.charAt(buf ? buf[i] % chars.length : Math.floor(Math.random() * chars.length));
    return out;
  }
  function addGhostMember(name, phone, cb) {
    if (!S.code) return;
    if (!isAdmin()) { if (cb) cb(new Error('إضافة عضو من غير حساب للأدمن بس.')); return; }
    name = String(name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) { if (cb) cb(new Error('اكتب اسم (حرفين على الأقل).')); return; }
    phone = String(phone || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    var id = newGhostId();
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(id)
      .set({
        uid: id, name: name, phone: phone, ghost: true,
        joinedAt: firebase.firestore.FieldValue.serverTimestamp()
      })
      .then(function () { setBusy(false); if (cb) cb(null, id); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  // حفظ جدول الشهور كامل (الأدمن بس).
  function saveSchedule(list, cb) {
    if (!S.code) return;
    if (!isAdmin()) { if (cb) cb(new Error('الشهور للأدمن بس.')); return; }
    var clean = [];
    (list || []).forEach(function (e) {
      if (!e || !/^[0-9]{4}-[0-9]{2}$/.test(e.m || '')) return;
      clean.push({ m: e.m, ids: (e.ids || []).slice(0, 2) });
    });
    if (!clean.length) { if (cb) cb(new Error('لازم شهر واحد على الأقل.')); return; }
    setBusy(true);
    db.collection('circles').doc(S.code).update({ schedule: clean })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  function saveSettings(patch, cb) {
    if (!S.code) return;
    // إعدادات الجمعية والترتيب للأدمن بس.
    if (!isAdmin()) { if (cb) cb(new Error('الإعدادات بتتظبط من الأدمن.')); return; }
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

  /* الدمج: العضو التاني بيتكتب على مستنده partner = العضو الأساسي.
     الـRules بتسمح للأدمن بالحقل ده بس (partner) في جمعيته هو.
     وبنسجّب عدد الأدوار على عدد الأدوار الفعلي عشان الشهور تفضل مظبوطة. */
  // الأدمن بيحط العضو نص في دور حد تاني. ينفع يبقى نص في أكتر من دور،
  // ولو كان ليه دور لوحده بيتشال (عشان يبقى نص وبس). مفيش حاجة بتحصل لوحدها.
  function addShare(memberId, anchorId, cb) {
    if (!S.code || !S.uid) return;
    if (!isAdmin()) { if (cb) cb(new Error('الدمج للأدمن بس.')); return; }
    var m = memberById(memberId), a = memberById(anchorId);
    if (!m || !a || m.id === a.id) { if (cb) cb(new Error('اختار عضو ودور صح.')); return; }
    if (anchorIdsOf(m).indexOf(anchorId) >= 0) { if (cb) cb(null); return; }
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(memberId)
      .set({ partners: firebase.firestore.FieldValue.arrayUnion(anchorId) }, { merge: true })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  // شيل نص واحد بس. لو ده آخر نص، العضو يرجع له دور لوحده في آخر الترتيب.
  function removeShare(memberId, anchorId, cb) {
    if (!S.code || !S.uid) return;
    if (!isAdmin()) { if (cb) cb(new Error('فك الدمج للأدمن بس.')); return; }
    var m = memberById(memberId);
    if (!m) { if (cb) cb(new Error('مفيش عضو.')); return; }
    var ids = anchorIdsOf(m);
    if (!anchorId) anchorId = ids[0];
    if (!anchorId) { if (cb) cb(null); return; }
    var patch = { partners: firebase.firestore.FieldValue.arrayRemove(anchorId) };
    if (m.partner === anchorId) patch.partner = '';
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(memberId)
      .set(patch, { merge: true })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  // الأدمن يقرر: العضو يحتفظ بدوره الكامل وهو نص، ولا يبقى نص وبس.
  function setHalfOnly(memberId, on, cb) {
    if (!S.code || !S.uid) return;
    if (!isAdmin()) { if (cb) cb(new Error('ده للأدمن بس.')); return; }
    var m = memberById(memberId);
    if (!m) { if (cb) cb(new Error('مفيش عضو.')); return; }
    if (!anchorIdsOf(m).length) { if (cb) cb(new Error('مالوش نص، مفيش حاجة تتشال.')); return; }
    var after = on ? Math.max(2, turnCount() - 1) : turnCount() + 1;
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(memberId)
      .set({ halfOnly: !!on }, { merge: true })
      .then(function () {
        if (on && count() > after) return db.collection('circles').doc(S.code).update({ count: after });
        if (!on && count() < after && after <= 30) return db.collection('circles').doc(S.code).update({ count: after });
        return null;
      })
      .then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  function linkPartner(anchorUid, partnerUid, cb) { addShare(partnerUid, anchorUid, cb); }
  function unlinkPartner(uid, anchorId, cb) { removeShare(uid, anchorId, cb); }
  /* صاحب الدور بيسجّل نصيب شريكه على مستنده هو (coversPartner)، من غير ما
     حد يكتب على مستند حد تاني. الصورة بتروح dataUrl2 على نفس المستند. */
  function coverPartner(monthKey, on, cb) {
    if (!S.code || !S.uid) return;
    var ref = db.collection('circles').doc(S.code).collection('payments').doc(payId(monthKey, S.uid));
    setBusy(true);
    ref.set({
      uid: S.uid, month: monthKey, amount: amount(), coversPartner: !!on,
      coverOnly: !isPaidOwn(monthKey, S.uid),
      paidAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true }).then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }

  function payId(monthKey, uid) { return monthKey + '__' + uid; }

  // who = العضو اللي بنسجّل له (نفسي، أو عضو بدون حساب بيسجّله الأدمن)
  function markPaidFor(who, monthKey, paid, cb) {
    if (!S.code || !who) return;
    var ref = db.collection('circles').doc(S.code).collection('payments').doc(payId(monthKey, who));
    setBusy(true);
    var cur = payOf(monthKey, who);
    var keepCover = !!(cur && cur.coversPartner);
    var op;
    if (paid) {
      op = ref.set({
        uid: who, month: monthKey, amount: amount(), coverOnly: false,
        paidAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
    } else if (keepCover) {
      // شال دفعته بس لسه مسجّل نصيب شريكه: المستند يفضل، بس مش دفع.
      op = ref.set({ coverOnly: true }, { merge: true });
    } else {
      op = ref.delete();
    }
    op.then(function () { setBusy(false); if (cb) cb(null); })
      .catch(function (e) { setBusy(false); if (cb) cb(e); });
  }
  function markPaid(monthKey, paid, cb) { markPaidFor(S.uid, monthKey, paid, cb); }

  // الدفعة نفسها بتشيل علامة بس (hasReceipt)، والصورة في مستند لوحده
  // عشان فتح الشهر ما ينزّلش صور حد.
  // slot = 1 أو 2: الدور اللي فيه اتنين ليه صورتين، وكل واحدة ليها علامتها.
  function setReceiptFlag(monthKey, size, slot, cb, who) {
    if (typeof slot === 'function') { cb = slot; slot = 1; }
    who = who || S.uid;
    var ref = db.collection('circles').doc(S.code).collection('payments').doc(payId(monthKey, who));
    var doc = {
      uid: who, month: monthKey, amount: amount(),
      paidAt: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (slot === 2) {
      doc.hasReceipt2 = true; doc.receiptSize2 = size;
      // صورة الشريك بتتخزن على مستند صاحب الدور: لو صاحب الدور لسه ما دفعش،
      // المستند يفضل coverOnly ومش بيتحسب إنه دفع.
      if (!isPaidOwn(monthKey, who)) doc.coverOnly = true;
    } else {
      doc.hasReceipt = true; doc.receiptSize = size; doc.coverOnly = false;
    }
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
  function uploadReceipt(file, monthKey, slot, cb, who) {
    if (typeof slot === 'function') { cb = slot; slot = 1; }
    slot = slot === 2 ? 2 : 1;
    who = who || S.uid;
    setBusy(true);
    var ref = db.collection('circles').doc(S.code).collection('receipts').doc(payId(monthKey, who));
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
          uid: who, month: monthKey, dataUrl: '', size: 0,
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
            setReceiptFlag(monthKey, dataUrl.length, slot, function (e) { e ? rej(e) : res(); }, who);
          });
        }).then(function () {
          receiptCache[receiptKey(monthKey, who, 1)] = doc.dataUrl;
          if (doc.dataUrl2) receiptCache[receiptKey(monthKey, who, 2)] = doc.dataUrl2;
          setBusy(false); cb(null);
        }).catch(function (e) { setBusy(false); cb(e); });
      });
    }).catch(function (e) { setBusy(false); cb(e); });
  }

  /* صورة العضو في الشهر: صورته هو، أو صورة صاحب دوره لو هو مغطّى بيه
     (صورته بتتخزن في dataUrl2 على مستند صاحب الدور). */
  function receiptRef(monthKey, id) {
    var pm = paidMap(monthKey), list, i, ts, j, k, au;
    if (!memberById(id)) return null;
    list = idsOf(id);
    for (i = 0; i < list.length; i++) if (pm[list[i]] && pm[list[i]].hasReceipt) return { uid: list[i], slot: 1 };
    // صورة النص بتتخزن على مستند صاحب الدور (slot 2)، والعضو ينفع يبقى نص
    // في أكتر من دور، فبندور في كل أدواره.
    ts = turnsOfMember(id);
    for (j = 0; j < ts.length; j++) {
      if (ts[j].anchor.id === id) continue;
      list = idsOf(ts[j].anchor.id);
      for (k = 0; k < list.length; k++) {
        au = pm[list[k]];
        if (au && au.hasReceipt2) return { uid: list[k], slot: 2 };
      }
    }
    return null;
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
  // لو العضو كان لوحده في دوره، عدد الأدوار بيقل، فبنقلل عدد الشهور معاه
  // عشان الشهور تفضل مساوية للأدوار.
  function removeMember(uid, cb) {
    var m = memberById(uid);
    var wasSolo = !!(m && !m.partner && !S.members.some(function (x) { return x.partner === uid; }));
    setBusy(true);
    db.collection('circles').doc(S.code).collection('members').doc(uid).delete()
      .then(function () {
        if (wasSolo && count() > 2) return db.collection('circles').doc(S.code).update({ count: count() - 1 });
        return null;
      })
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
    todayKey: todayKey, ymAdd: ymAdd, ymDiff: ymDiff, ymLabel: ymLabel, ymName: ymName, ymList: ymList,
    normCode: normCode, newCode: newCode, isNumericPhone: isNumericPhone, copyText: copyText,
    MONTHS: MONTHS, AR: AR, MAX_COUNT: MAX_COUNT, CODE_LEN: CODE_LEN, LS: LS,
    cfg: cfg, cfgReady: cfgReady, render: render, attach: attach, detach: detach, myLast: myLast,
    savedList: savedList, saveCircle: saveCircle, dropCircle: dropCircle, lastOpened: lastOpened,
    C: C, amount: amount, count: count, monthsCount: monthsCount, startKey: startKey, lastKey: lastKey,
    slotPeople: slotPeople, slotNames: slotNames, isPair: isPair,
    turns: turns, turnCount: turnCount, turnOfMember: turnOfMember, turnsOfMember: turnsOfMember, anchorIdsOf: anchorIdsOf, isHalfOnly: isHalfOnly, ownTurnOf: ownTurnOf, collectorTurn: collectorTurn,
    turnNames: turnNames, isCovered: isCovered, isPaidOwn: isPaidOwn, exemptTurn: exemptTurn, paidTurns: paidTurns,
    idsOf: idsOf, isLinked: isLinked, isPendingClaim: isPendingClaim, selfDoc: selfDoc,
    matchOf: matchOf, tryClaim: tryClaim, armClaimCheck: armClaimCheck, pendingClaims: pendingClaims,
    linkedAccounts: linkedAccounts, approveClaim: approveClaim,
    rejectClaim: rejectClaim, unlinkIdentity: unlinkIdentity,
    collectedAmount: collectedAmount, payOf: payOf, receiptRef: receiptRef,
    setupReady: setupReady, orderedMembers: orderedMembers, turnIndex: turnIndex,
    memberMonth: memberMonth, memberMonths: memberMonths, turnMonth: turnMonth, shareOf: shareOf, schedule: schedule, scheduleList: scheduleList, collectorOf: collectorOf, me: me, paidMap: paidMap,
    paidCount: paidCount, payersCount: payersCount,
    owedMonthsFor: owedMonthsFor, memberById: memberById, paidMonthsFor: paidMonthsFor,
    circleMonths: circleMonths, setBusy: setBusy, joinCircle: joinCircle,
    saveSettings: saveSettings, saveMe: saveMe, linkPartner: linkPartner, unlinkPartner: unlinkPartner,
    coverPartner: coverPartner, markPaid: markPaid, markPaidFor: markPaidFor, addGhostMember: addGhostMember, addShare: addShare, removeShare: removeShare, setHalfOnly: setHalfOnly, saveSchedule: saveSchedule,
    uploadReceiptFor: function (f, m, sl, cb, who) { uploadReceipt(f, m, sl, cb, who); }, isAdmin: isAdmin,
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
      ymLabel = G.ymLabel, ymName = G.ymName, ymList = G.ymList, todayKey = G.todayKey, toNum = G.toNum,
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
    var t = G.collectorTurn(monthKey);
    var people = t ? t.members : [];
    var pot = G.amount() * G.payersCount(monthKey);
    var got = G.collectedAmount(monthKey);
    var left = Math.max(0, pot - got);
    var pct = pot > 0 ? Math.min(100, Math.round((got / pot) * 100)) : 0;
    var allPaid = G.payersCount(monthKey) > 0 && got >= pot;
    var mine = people.some(function (m) { return m.id === S.uid; });

    var html = '<section class="card card--hero">' +
      '<div class="collect-label"><span>بيقبض الشهر ده</span>' +
      (mine ? '<span class="chip">ده انت</span>' : '') + '</div>';

    if (t) {
      html += '<div class="collect-name">' + esc(G.turnNames(t)) + '</div>';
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
      '<div class="hrow"><span>من كل دور</span><b>' + money(G.amount()) + ' ج</b></div>' +
      '<div class="hrow"><span>القبض كله</span><b class="accent">' + money(pot) + ' ج</b></div>' +
      (people.length > 1
        ? '<div class="hrow"><span>نصيب كل واحد من القبض</span><b class="accent">' + moneyS(pot / people.length) + ' ج</b></div>'
        : '') +
      '<div class="hrow"><span>اتحصل</span><b class="' + (got >= pot && pot > 0 ? 'good' : '') + '">' + moneyS(got) + ' ج</b></div>' +
      '<div class="hrow"><span>الباقي</span><b class="' + (left > 0 ? 'warn' : 'good') + '">' + (left > 0 ? moneyS(left) + ' ج' : 'خلص') + '</b></div>' +
      '</div>' +
      '<div class="bar" data-done="' + (allPaid ? '1' : '0') + '"><span style="width:' + pct + '%"></span></div>' +
      '<div class="bar-note"><span>دفع <b>' + ar(G.paidTurns(monthKey)) + ' من ' + ar(G.payersCount(monthKey)) + '</b>' +
      (G.exemptTurn(monthKey) ? ' · بدون صاحب الدور' : '') + '</span>' +
      '<span><b>' + ar(pct) + '%</b></span></div>' +
      '</section>';
    return html;
  }

  /* سطر دفع لواحد في الدور: علامة الدفع (check box) + صورة التحويل بتاعته.
     الدور اللي فيه شخص واحد بيشوف سطر واحد، والمشترك بيشوف سطرين — واحد
     لكل واحد فيهم، كل واحد فيه علامته وصورته. */
  function paySlot(monthKey, person, opt) {
    opt = opt || {};
    var cov = G.isCovered(monthKey, person.id);
    var own = G.isPaidOwn(monthKey, person.id);
    var ref = G.receiptRef(monthKey, person.id);
    var sub;

    if (own) {
      var p = G.payOf(monthKey, person.id);
      var tm = '';
      if (p && p.paidAt && p.paidAt.toDate) {
        var d = p.paidAt.toDate();
        tm = ' · الساعة ' + ar(pad2s(d.getHours())) + ':' + ar(pad2s(d.getMinutes()));
      }
      sub = 'دفع بنفسه' + tm;
    } else if (cov) {
      sub = opt.mine ? 'متسجل — انت مغطّى' : 'سجّله صاحب الدور';
    } else {
      sub = opt.mine ? 'لسه ما دفعتش' : 'لسه ما دفعش';
    }

    var check;
    if (opt.toggleAct === 'cover') {
      check = '<button class="slot-check" data-act="cover" data-month="' + monthKey + '" data-on="' + (cov ? 0 : 1) +
        '" aria-label="' + (cov ? 'شيل تسجيل الدفع' : 'سجّل الدفع') + '">' + (cov ? '✓' : '') + '</button>';
    } else if (opt.toggleAct === 'ghost') {
      check = '<button class="slot-check" data-act="toggle-ghost" data-uid="' + person.id + '" data-paid="' + (cov ? 1 : 0) +
        '" aria-label="' + (cov ? 'شيل علامة الدفع' : 'سجّل إنه دفع') + '">' + (cov ? '✓' : '') + '</button>';
    } else if (opt.toggleAct === 'toggle-me') {
      check = '<button class="slot-check" data-act="toggle-me" data-paid="' + (cov ? 1 : 0) +
        '" aria-label="' + (cov ? 'شيل علامة الدفع' : 'سجّل إنك دفعت') + '">' + (cov ? '✓' : '') + '</button>';
    } else {
      check = '<span class="slot-check slot-check--off" aria-hidden="true">' + (cov ? '✓' : '') + '</span>';
    }

    return '<div class="slot" data-paid="' + (cov ? 1 : 0) + '">' +
      '<div class="slot-head">' + check +
        '<div class="slot-who">' +
          '<div class="slot-name">' + esc(person.name) +
            (opt.tag ? ' <span class="slot-tag">' + opt.tag + '</span>' : '') + '</div>' +
          '<div class="slot-sub">' + sub + '</div>' +
        '</div>' +
        (ref ? receiptBtn(monthKey, ref.uid, true, ref.slot, 'صورة') : '') +
      '</div>' +
      ((opt.canUpload || opt.note)
        ? '<div class="slot-foot">' +
            (opt.canUpload
              ? '<button class="btn btn--ghost btn--small" data-act="' + (opt.uploadAct || 'upload') + '" data-month="' + monthKey +
                '" data-slot="' + (opt.uploadSlot || 1) + '"' + (opt.uploadAct ? ' data-uid="' + person.id + '"' : '') + '>' +
                (ref ? 'غيّر صورة التحويل' : 'ارفع صورة التحويل') + '</button>'
              : '') +
            (opt.note ? '<span class="slot-amt">' + opt.note + '</span>' : '') +
          '</div>'
        : '') +
      '</div>';
  }

  function myPayCard(monthKey) {
    var m = G.me();
    if (!m) return '';
    var myTurns = G.turnsOfMember(S.uid);
    var t = myTurns[0] || null;
    var partner = null;
    if (t) t.members.forEach(function (x) { if (x.id !== S.uid) partner = x; });
    var share = G.shareOf(S.uid, monthKey);
    var ex = G.exemptTurn(monthKey);

    if (!myTurns.length) {
      return '<div class="card card--note"><b>انت مش في أي شهر لسه.</b><br>الأدمن يظبط الشهور ويحطك في واحد.</div>';
    }

    // نص في أكتر من دور: بطاقة واحدة، ونصيبه بيتجمع من الأدوار اللي مش بتقبض.
    if (myTurns.length > 1) {
      var mineMulti = G.isPaidOwn(monthKey, S.uid);
      var rows = myTurns.map(function (tt) {
        var mk2 = ymAdd(G.startKey(), G.turns().indexOf(tt));
        var other = null;
        tt.members.forEach(function (x) { if (x.id !== S.uid) other = x; });
        return '<div class="mdet-row"><span>' + ymLabel(mk2) + '</span><b>' +
          (G.exemptTurn(mk2) === tt ? 'بتقبض' : (other ? 'مع ' + esc(firstName(other.name)) : '—')) + '</b></div>';
      }).join('');
      return '<div class="card">' +
        '<div class="hrow"><span>نصيبك الشهر ده</span><b class="accent">' + moneyS(share) + ' ج</b></div>' +
        '<div class="pair-note">' + (myTurns.some(function (x) { return x.anchor.id === S.uid; })
          ? 'عندك دور كامل، ونص في دور تاني: بتدفع نص المبلغ عن النص، وبتدفع نصيب دورك في الشهور التانية.'
          : 'انت في نصين: بتدفع نص المبلغ عن كل دور، وبتاخد نص قبض الشهر في كل واحد.') + '</div>' +
        rows +
        (share > 0
          ? '<div style="margin-top:12px"><div class="hrow" style="margin-bottom:10px"><span>دفعت الشهر ده؟</span>' +
            '<b class="' + (mineMulti ? 'good' : 'warn') + '">' + (mineMulti ? 'متسجل ✓' : 'لسه') + '</b></div>' +
            paySlot(monthKey, m, { mine: true, toggleAct: 'toggle-me', canUpload: true, uploadSlot: 1, note: 'نصيبك ' + moneyS(share) + ' ج' }) +
            '</div>'
          : '<div class="pair-note" style="margin-top:10px">الشهر ده بتقبض، مش مطلوب منك دفع.</div>') +
        '</div>';
    }

    if (!(share > 0)) {
      return '<div class="card card--note"><b>' + (partner ? 'انتو الاتنين أصحاب الدور الشهر ده.' : 'انت صاحب الدور الشهر ده.') + '</b><br>' +
        'مش مطلوب منكو دفع، والباقيين بيحوّلوا ليكو.</div>';
    }

    // دور لوحده: سطر واحد.
    if (!partner) {
      var mine = G.isPaidOwn(monthKey, S.uid);
      return '<div class="card">' +
        '<div class="hrow" style="margin-bottom:10px"><span>دفعت الشهر ده؟</span>' +
        '<b class="' + (mine ? 'good' : 'warn') + '">' + (mine ? 'متسجل ✓' : 'لسه') + '</b></div>' +
        paySlot(monthKey, m, { mine: true, toggleAct: 'toggle-me', canUpload: true, uploadSlot: 1 }) +
        '</div>';
    }

    // دور مشترك: سطرين — واحد ليك وواحد لشريكك.
    var anchor = t.anchor, iAmAnchor = anchor.id === S.uid;
    var covered = 0;
    t.members.forEach(function (x) { if (G.isCovered(monthKey, x.id)) covered++; });

    var html = '<div class="card">' +
      '<div class="hrow"><span>دفع الشهر ده</span>' +
      '<b class="' + (covered === t.members.length ? 'good' : 'warn') + '">' +
      ar(covered) + ' من ' + ar(t.members.length) + '</b></div>' +
      '<div class="pair-note">الدور ده حصة واحدة، ونصيب كل واحد ' + moneyS(share) + ' ج.</div>';

    t.members.forEach(function (p) {
      var isMe = p.id === S.uid;
      var ppaid = G.isPaidOwn(monthKey, p.id);
      var o = { mine: isMe, note: 'نصيبه ' + moneyS(share) + ' ج' };
      var cov = G.isCovered(monthKey, p.id);
      if (isMe) {
        o.canUpload = true; o.uploadSlot = 1; o.tag = 'ده انت';
        // لو صاحب الدور سجّل نصيبه، العلامة بتتعرض مقفولة (هو اللي يشيلها).
        if (!(cov && !ppaid)) o.toggleAct = 'toggle-me';
      } else if (iAmAnchor && !ppaid) {
        o.toggleAct = 'cover'; o.canUpload = true; o.uploadSlot = 2; o.tag = 'شريكك';
      } else if (iAmAnchor) {
        o.tag = 'شريكك';
      } else {
        o.tag = 'صاحب الدور';
      }
      html += paySlot(monthKey, p, o);
    });

    html += '<div class="hint" style="margin-top:10px">' + (iAmAnchor
      ? 'انت صاحب الدور: تقدر تسجّل نصيب ' + esc(firstName(partner.name)) + ' وترفع صورته من هنا لو دفع معاك.'
      : 'انت في دور ' + esc(anchor.name) + '، ونصيبك ' + moneyS(share) + ' ج. ' +
        esc(firstName(anchor.name)) + ' هو اللي يسجّل نصيبك.') + '</div>';
    return html + '</div>';
  }

  function firstName(s) { return String(s || '').trim().split(' ')[0]; }

  function receiptBtn(monthKey, uid, has, slot, label) {
    if (!has) return '';
    return '<button class="receipt receipt--btn" data-act="receipt" data-month="' + monthKey + '" data-uid="' + uid + '" data-slot="' + (slot || 1) + '" aria-label="صورة التحويل">' + esc(label || 'صورة') + '</button>';
  }

  function turnState(monthKey, t) {
    var covered = 0;
    t.members.forEach(function (m) { if (G.isCovered(monthKey, m.id)) covered++; });
    return { covered: covered, total: t.members.length, done: covered === t.members.length };
  }

  function amountCell(monthKey, t, color) {
    return '<div class="m-amt" style="font-family:var(--font-head);font-weight:800;color:' + color + '">' + money(G.amount()) + ' ج' +
      (t.members.length > 1 ? '<small class="m-amt-sub">' + moneyS(G.amount() / 2) + ' لكل واحد</small>' : '') + '</div>';
  }

  /* صف دور في لستة الدفع. الدور اللي فيه شخص واحد زي الأول بالظبط،
     واللي فيه اتنين بيقعدوا في صف واحد وتحت كل اسم حالته وصورته. */
  function turnRow(monthKey, t, color) {
    var mine = t.members.some(function (m) { return m.id === S.uid; });
    var st = turnState(monthKey, t);

    if (t.members.length === 1 && t.members[0].ghost) {
      var g = t.members[0];
      var admin = G.isAdmin();
      var o = { tag: 'بدون حساب', note: '' };
      if (admin) { o.toggleAct = 'ghost'; o.canUpload = true; o.uploadSlot = 1; o.uploadAct = 'upload-ghost'; }
      return '<li class="prow prow--group" data-paid="' + (st.done ? 1 : 0) + '" data-me="0">' +
        '<div class="prow-main">' +
        '<div class="p-name p-name--pair">' + esc(g.name) + '</div>' +
        '<div class="p-sub">' + (admin ? 'انت اللي بتسجّل له' : 'مفيش حساب') + '</div>' +
        paySlot(monthKey, g, o) +
        '</div>' + amountCell(monthKey, t, color) + '</li>';
    }

    if (t.members.length === 1) {
      var m = t.members[0];
      var p = G.payOf(monthKey, m.id);
      var ref = G.receiptRef(monthKey, m.id);
      var tm = '';
      if (p && p.paidAt && p.paidAt.toDate) {
        var d = p.paidAt.toDate();
        tm = ' · الساعة ' + ar(pad2s(d.getHours())) + ':' + ar(pad2s(d.getMinutes()));
      }
      var mk = G.turnMonth(t) || G.memberMonth(m.id);
      var sub = st.done
        ? ((ref ? 'رفع صورة التحويل' : 'من غير صورة') + tm)
        : (mk ? 'دوره ' + ymName(mk) : '');
      return '<li class="prow" data-paid="' + (st.done ? 1 : 0) + '" data-me="' + (mine ? 1 : 0) + '">' +
        (ref ? receiptBtn(monthKey, ref.uid, true, ref.slot, 'صورة') : '') +
        '<div class="prow-main"><div class="p-name">' + esc(m.name) + (m.id === S.uid ? ' (انت)' : '') + '</div>' +
        '<div class="p-sub">' + sub + '</div></div>' +
        amountCell(monthKey, t, color) +
        '</li>';
    }

    // الدور المشترك بيقعد في صف واحد، وتحته سطر لكل واحد فيه: علامة الدفع
    // وصورة التحويل بتاعته — زي كارت الدفع بالظبط.
    var rows = t.members.map(function (x) {
      var isMe = x.id === S.uid;
      var ppaid = G.isPaidOwn(monthKey, x.id);
      var o = { mine: isMe };
      var cov = G.isCovered(monthKey, x.id);
      if (isMe) {
        o.canUpload = true; o.uploadSlot = 1; o.tag = 'ده انت';
        if (!(cov && !ppaid)) o.toggleAct = 'toggle-me';
      } else if (t.anchor.id === S.uid && !ppaid) {
        o.toggleAct = 'cover'; o.canUpload = true; o.uploadSlot = 2;
      }
      return paySlot(monthKey, x, o);
    }).join('');

    return '<li class="prow prow--group" data-paid="' + (st.done ? 1 : 0) + '" data-me="' + (mine ? 1 : 0) + '">' +
      '<div class="prow-main">' +
      '<div class="p-name p-name--pair">' + esc(G.turnNames(t)) + '</div>' +
      '<div class="p-sub">' + (G.schedule() ? 'دوره ' + ymName(G.turnMonth(t)) + ' · ' : '') +
        'دفع ' + ar(st.covered) + ' من ' + ar(st.total) + (st.done ? ' ✓' : '') + '</div>' +
      rows +
      '</div>' + amountCell(monthKey, t, color) +
      '</li>';
  }

  function paidList(monthKey) {
    var ex = G.exemptTurn(monthKey);
    var list = G.turns().filter(function (t) { return t !== ex && turnState(monthKey, t).done; });
    if (!list.length) return '';
    var html = '<h3 class="sec-title">اللي دفعوا <span class="count">' + ar(list.length) + '</span></h3><ul class="rows">';
    list.forEach(function (t) { html += turnRow(monthKey, t, 'var(--green)'); });
    return html + '</ul>';
  }
  function pad2s(n) { return n < 10 ? '0' + n : '' + n; }

  function unpaidList(monthKey) {
    var ex = G.exemptTurn(monthKey);
    var list = G.turns().filter(function (t) { return t !== ex && !turnState(monthKey, t).done; });
    if (!list.length) return '';
    var html = '<h3 class="sec-title">لسه ما دفعوش <span class="count">' + ar(list.length) + '</span></h3><ul class="rows">';
    list.forEach(function (t) { html += turnRow(monthKey, t, 'var(--ink-3)'); });
    return html + '</ul>';
  }

  function exemptRow(monthKey) {
    var t = G.exemptTurn(monthKey);
    if (!t) return '';
    var mine = t.members.some(function (m) { return m.id === S.uid; });
    var pair = t.members.length > 1;
    return '<h3 class="sec-title">صاحب الدور</h3><ul class="rows">' +
      '<li class="prow prow--exempt" data-me="' + (mine ? 1 : 0) + '">' +
      '<div class="prow-main"><div class="p-name' + (pair ? ' p-name--pair' : '') + '">' + esc(G.turnNames(t)) + (mine ? ' (انت)' : '') +
      ' <span class="tag">' + (pair ? 'مش بيدفعوا' : 'مش بيدفع') + '</span></div>' +
      '<div class="p-sub">' + (pair ? 'بيقبضوا الشهر ده والقبض بينهم' : 'بيقبض الشهر ده') + '</div></div>' +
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

    // حساب جديد مستني تأكيد الأدمن إنه نفس عضو قديم
    if (S.claimErr) {
      html += '<div class="card card--note"><b>محتاج الأدمن يحدّث القواعد.</b><br>' + esc(S.claimErr) +
        '<div class="empty-cta"><button class="btn btn--small" data-act="retry-claim">حاول تاني</button></div></div>';
    }
    var sd = G.selfDoc();
    if (sd && sd.claimTo && !sd.linkedTo) {
      var tg = G.memberById(sd.claimTo);
      var samePhone = !!sd.phone && String(sd.phone).replace(/[^0-9]/g, '') === String(tg && tg.phone || '').replace(/[^0-9]/g, '');
      return html + '<div class="card card--note"><b>حسابك مستني تأكيد الأدمن.</b><br>' +
        'انت دخلت باسم ' + esc(sd.name) + '، وفيه عضو في الجمعية بنفس ' +
        (samePhone ? 'رقم انستاباي' : 'الاسم') + (tg ? ' (' + esc(tg.name) + ')' : '') + '.<br>' +
        'الأدمن لما يأكد إنك انت وهو، دورك ودفعاتك وصورك هترجع زي ما هي. متعملش جمعية جديدة ولا تدخل بكود تاني.' +
        '</div>' + codeCard() + sign();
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

    var ts = G.turns();
    var shared = ts.filter(function (t) { return t.members.length > 1; }).length;
    html += '<p class="lead">' + ar(ts.length) + ' أدوار · ' + ar(G.monthsCount()) + ' شهر' +
      (shared ? ' · فيهم ' + ar(shared) + ' دور مشترك' : '') + '.<br>' +
      'كل دور بيدفع ' + money(G.amount()) + ' ج في الشهر، وفي شهره مايدفعش وياخد القبض ' +
      money(G.amount() * Math.max(0, ts.length - 1)) + ' ج.' +
      (shared ? '<br>الدور المشترك بيتقسم بينهم: نصيب كل واحد ' + moneyS(G.amount() / 2) +
        ' ج في الدفع، و' + moneyS(G.amount() * Math.max(0, ts.length - 1) / 2) + ' ج من القبض.' : '') + '</p>';
    if (G.isAdmin() && !G.schedule() && G.turnCount() > G.count()) {
      html += '<div class="card card--note"><b>عدد الشهور أقل من عدد الأدوار.</b><br>' +
        'عندك ' + ar(G.turnCount()) + ' دور و' + ar(G.count()) + ' شهر في الإعداد. الشهور بتتمدد لوحدها، ' +
        'بس الأفضل تظبطهم زي بعض.' +
        '<div class="empty-cta"><button class="btn btn--small" data-act="fix-count">خلي عدد الشهور ' + ar(G.turnCount()) + '</button></div></div>';
    }

    if (G.isAdmin()) {
      var claims = G.pendingClaims();
      if (claims.length) {
        html += '<h3 class="sec-title">طلبات ربط</h3>';
        claims.forEach(function (c) {
          var tg = c.target;
          var samePhone = !!c.m.phone && String(c.m.phone).replace(/[^0-9]/g, '') === String(tg && tg.phone || '').replace(/[^0-9]/g, '');
          html += '<div class="card">' +
            '<div class="hrow"><span>' + esc(c.m.name) + ' · ' + esc(c.m.phone || '—') + '</span>' +
            '<b class="warn">مستني تأكيد</b></div>' +
            '<div class="pair-note">دخل بحساب جديد بنفس ' + (samePhone ? 'رقم' : 'اسم') + ' ' +
            esc(tg ? tg.name : '—') + '. لو ده هو، اربطه ويرجع لدوره ودفعاته.</div>' +
            '<div class="btn-row" style="margin-top:10px">' +
            '<button class="btn btn--small" data-act="approve-claim" data-id="' + c.m.id + '">اربطه بـ ' + esc(tg ? firstName(tg.name) : '—') + '</button>' +
            '<button class="btn btn--ghost btn--small" data-act="reject-claim" data-id="' + c.m.id + '">ده حد تاني</button>' +
            '</div></div>';
        });
      }
    }

    if (!list.length) {
      html += '<div class="card card--note"><b>لسه مفيش حد.</b><br>ابعت الكود وهما يدخلوا لوحدهم.</div>';
    }

    var admin = G.isAdmin();
    list.forEach(function (m, i) {
      var t = G.turnOfMember(m.id);
      var mk = t ? G.turnMonth(t) : null;
      var paidN = G.paidMonthsFor(m.id);
      var owed = G.owedMonthsFor(m.id);
      var pct = owed > 0 ? Math.min(100, Math.round((paidN / owed) * 100)) : 0;
      var mine = m.id === S.uid;
      var inShared = t && t.members.length > 1;
      var an = m.partner ? G.memberById(m.partner) : null;
      var mks = G.memberMonths(m.id);
      var ownMks = [], shareMks = [];
      G.turnsOfMember(m.id).forEach(function (tt) {
        var kk = G.turnMonth(tt);
        if (!kk) return;
        if (tt.anchor.id === m.id) { if (ownMks.indexOf(kk) < 0) ownMks.push(kk); }
        else if (shareMks.indexOf(kk) < 0) shareMks.push(kk);
      });
      ownMks.sort(); shareMks.sort();
      var ownMk = ownMks[0] || null;
      var tNow = G.collectorTurn(S.month);
      var sharedNow = !!(tNow && tNow.members.length > 1 && tNow.members.some(function (x) { return x.id === m.id; }));
      var tag = (ownMks.length && shareMks.length) ? 'دور + نص'
        : (shareMks.length && !ownMks.length) ? 'نصين'
        : (ownMks.length > 1) ? ar(ownMks.length) + ' أدوار'
        : m.ghost ? 'بدون حساب'
        : m.linkedTo ? 'حساب تاني لـ ' + firstName((G.memberById(m.linkedTo) || {}).name || '—')
        : (m.claimTo ? 'مستني تأكيد'
        : (an ? 'في دور ' + firstName(an.name) : (inShared ? 'دور مشترك' : (G.isPair(m) ? 'دور فيه شخصين' : ''))));
      // div مش button، عشان جواه زرار الإزالة (زرار جوه زرار مش صح)
      html += '<div class="mcard" data-act="open-member" data-id="' + m.id + '">' +
        '<div class="mcard-top"><span class="mcard-name">' + esc(G.slotNames(m)) + (mine ? ' (انت)' : '') +
        (tag ? ' <span class="tag">' + esc(tag) + '</span>' : '') + '</span>' +
        '<span class="mcard-turn"' + (mks.indexOf(S.month) >= 0 ? ' data-now="1"' : '') + '>' +
        (mks.indexOf(S.month) >= 0 ? (sharedNow ? 'بيقبضوا الشهر ده' : 'بيقبض الشهر ده')
          : (function () {
              var parts = [];
              if (ownMks.length) parts.push('دوره ' + ymList(ownMks));
              if (shareMks.length) parts.push((ownMks.length ? '+ نص ' : 'نصين: ') + ymList(shareMks));
              if (parts.length) return parts.join(' ');
              return m.linkedTo ? 'مربوط' : (m.claimTo ? 'مستني التأكيد' : '—');
            })()) + '</span></div>' +
        '<div class="mcard-line"><span>دفع <b>' + ar(paidN) + '</b> من ' + ar(owed) + ' شهر</span>' +
        '<span class="muted phone">' + esc(G.slotPeople(m).map(function (p) { return p.phone || '—'; }).join(' · ')) + '</span></div>' +
        '<div class="bar" data-done="' + (owed > 0 && paidN >= owed ? '1' : '0') + '"><span style="width:' + pct + '%"></span></div>' +
        (function () {
          var extra = G.linkedAccounts(m.id);
          if (!extra.length) return '';
          return '<div class="mcard-line"><span class="muted">فيه جهاز تاني مربوط</span>' +
            (admin ? '<button class="mcard-x" style="color:var(--accent)" data-act="unlink-identity" data-id="' + extra[0].id + '">افصل الجهاز</button>' : '') +
            '</div>';
        })() +
        (mine
          ? '<button class="mcard-x" data-act="remove-me">اخرج من الجمعية</button>'
          : (admin ? '<button class="mcard-x" data-act="remove-member" data-id="' + m.id + '" data-name="' + esc(m.name) + '">شيله من الجمعية</button>' : '')) +
        '</div>';
    });

    html += '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="share-code">ابعت كود الجمعية</button>' +
      (admin ? '<button class="btn btn--ghost btn--small" data-act="order">ترتيب الشهور</button>' : '') + '</div>' +
      (admin ? '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="add-ghost">أضف عضو من غير حساب</button></div>' : '');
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
      '، ' + ar(G.monthsCount()) + ' شهر. دوس على أي شهر تفتحه.</p><div class="hist">';

    G.circleMonths().slice().reverse().forEach(function (key) {
      var n = G.paidTurns(key);
      var sum = G.collectedAmount(key);
      var exT = G.exemptTurn(key);
      var list = G.orderedMembers();
      html += '<button class="hrow-hist" data-act="goto-month" data-month="' + key + '"' +
        (key === S.month ? ' data-now="1"' : '') + '>' +
        '<div class="hrow-top"><span class="hrow-month">' + ymLabel(key) + '</span>' +
        '<span class="hrow-sum">' + (sum > 0
          ? 'دفع <b>' + ar(n) + ' من ' + ar(G.payersCount(key)) + '</b> · ' + moneyS(sum) + ' ج'
          : 'لسه محدش دفع') + '</span></div>' +
        '<div class="hrow-dots">' + list.map(function (m) {
          var p = G.isCovered(key, m.id);
          var ex = !!(exT && exT.members.some(function (x) { return x.id === m.id; }));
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
    var admin = G.isAdmin();
    html += '<p class="lead">' + (admin
      ? 'الأساسيات: المبلغ، عدد الأعضاء، وشهر البداية. الباقي بتحسبه لوحدها.'
      : 'الأساسيات بتتظبط من أدمن الجمعية.') + '</p>';

    if (!admin) {
      html += '<div class="card">' +
        '<div class="hrow"><span>اسم الجمعية</span><b>' + esc(c.name || 'بدون اسم') + '</b></div>' +
        '<div class="hrow"><span>المبلغ الشهري</span><b>' + money(G.amount()) + ' ج</b></div>' +
        '<div class="hrow"><span>عدد الأدوار</span><b>' + ar(G.monthsCount()) + '</b></div>' +
        '<div class="hrow"><span>شهر البداية</span><b>' + ymLabel(G.startKey()) + '</b></div>' +
        '<div class="hint" style="margin-top:10px">تعديل الإعدادات والأدوار على الأدمن بس.</div></div>';
    } else {
    html += '<div class="card form">' +
      '<div class="field"><label for="f-name">اسم الجمعية (اختياري)</label>' +
      '<input class="inp inp--text" id="f-name" type="text" maxlength="40" placeholder="مثال: جمعية الشغل" value="' + esc(c.name || '') + '"></div>' +
      '<div class="field"><label for="f-amount">المبلغ الشهري من كل عضو</label>' +
      '<input class="inp" id="f-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="' + (G.amount() ? money(G.amount()) : '') + '">' +
      '<span class="hint">بالجنيه. صاحب الدور مايدفعش في شهره، فالقبض = المبلغ × (عدد الأعضاء − ١).</span></div>' +
      '<div class="field"><label for="f-count">عدد الأدوار (الشهور)</label>' +
      '<input class="inp" id="f-count" type="text" inputmode="numeric" autocomplete="off" value="' + ar(G.monthsCount()) + '">' +
      '<span class="hint">من ٢ لـ ' + ar(MAX_COUNT) + '. الدور ممكن يشيل شخص واحد أو اتنين، وعدد الشهور = عدد الأدوار.</span></div>' +
      '<div class="field"><label for="f-month">شهر البداية</label>' +
      '<div class="two"><select class="sel" id="f-month">' + MONTHS.map(function (nm, idx) {
        return '<option value="' + idx + '"' + (idx === +G.startKey().slice(5, 7) - 1 ? ' selected' : '') + '>' + nm + '</option>';
      }).join('') + '</select><select class="sel" id="f-year">' + years.map(function (yr) {
        return '<option value="' + yr + '"' + (yr === y ? ' selected' : '') + '>' + ar(yr) + '</option>';
      }).join('') + '</select></div></div>' +
      '</div>';
    }

    html += codeCard();

    // بياناتي
    html += '<h3 class="sec-title">بياناتي</h3>' +
      '<div class="card form">' +
      '<div class="field"><label for="me-name">اسمي</label>' +
      '<input class="inp inp--text" id="me-name" type="text" maxlength="30" value="' + esc(m ? m.name : '') + '"></div>' +
      '<div class="field"><label for="me-phone">رقم انستاباي</label>' +
      '<input class="inp inp--text phone" id="me-phone" type="text" inputmode="tel" maxlength="30" value="' + esc(m ? m.phone : '') + '">' +
      '<span class="hint">بيظهر بشكل كبير في الشهر اللي بتقبض فيه.</span></div>' +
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
    var t = G.turnOfMember(m.id);
    var shared = !!(t && t.members.length > 1);
    var mk = G.memberMonth(m.id);
    var mks = G.memberMonths(m.id);
    var ownT = G.ownTurnOf(m.id);
    var ownMk = ownT ? G.memberMonth(m.id) : null;
    var shareMks = mks.filter(function (k) { return k !== ownMk; });
    var multi = shareMks.length > 0;
    var share = G.amount() / Math.max(1, t ? t.members.length : 1);
    var paidN = G.paidMonthsFor(m.id);
    var total = 0, paidAmt = 0;
    G.circleMonths().forEach(function (k) {
      var sh = G.shareOf(m.id, k);
      total += sh;
      if (G.isCovered(k, m.id)) paidAmt += sh;
    });
    var an = m.partner ? G.memberById(m.partner) : null;
    var html = topbar() + '<button class="back-today" data-act="back" style="margin-top:16px">&#8250; رجوع</button>' +
      '<h2 class="page-title">' + esc(G.slotNames(m)) + '</h2>' + banner();

    html += '<div class="card"><div class="mdet">' +
      '<div class="mdet-row"><span>دفع لحد دلوقتي</span><b class="accent">' + moneyS(paidAmt) + ' ج</b></div>' +
      '<div class="mdet-row"><span>فاضل عليه</span><b class="' + (total - paidAmt > 0 ? 'warn' : 'good') + '">' +
        (total - paidAmt > 0 ? moneyS(total - paidAmt) + ' ج' : 'خلص') + '</b></div>' +
      '<div class="mdet-row"><span>إجمالي عليه</span><b>' + moneyS(total) + ' ج</b></div>' +
      (multi ? '<div class="mdet-row"><span>نصيبه في كل نص</span><b>' + moneyS(G.amount() / 2) + ' ج</b></div>'
        : (shared ? '<div class="mdet-row"><span>نصيبه في الشهر</span><b>' + moneyS(share) + ' ج</b></div>' : '')) +
      '<div class="mdet-row"><span>دوره</span><b>' + (ownMk ? ymLabel(ownMk) : (mks.length ? 'نص بس' : '—')) + '</b></div>' +
      G.turnsOfMember(m.id).map(function (tt) {
        if (tt.anchor.id === m.id) return '';
        var smk = ymAdd(G.startKey(), G.turns().indexOf(tt));
        return '<div class="mdet-row"><span>نص مع</span><b>' + esc(tt.anchor.name) + ' · ' + ymLabel(smk) + '</b></div>';
      }).join('') +
      G.slotPeople(m).map(function (p) {
        return '<div class="mdet-row"><span>انستاباي' + (G.slotPeople(m).length > 1 ? ' · ' + esc(p.name) : '') + '</span><b class="phone">' + esc(p.phone || '—') + '</b></div>';
      }).join('') +
      '</div></div>';

    html += '<h3 class="sec-title">الشهور</h3><div class="card card--flat"><div class="months" style="margin-top:0">' +
      G.circleMonths().map(function (key) {
        var cov = G.isCovered(key, m.id);
        var exT = G.exemptTurn(key);
        var ex = !!(exT && exT.members.some(function (x) { return x.id === m.id; }));
        var myTs = G.turnsOfMember(m.id);
        var ownHere = myTs.some(function (tt) { return tt.anchor.id === m.id && G.turnMonth(tt) === key; });
        var here = myTs.some(function (tt) { return G.turnMonth(tt) === key; });
        var lbl = ownHere ? ' · دوره' : (here ? (ex ? ' · بيقبض نص' : ' · نص') : '');
        return '<span class="mon" data-paid="' + (ex ? 'x' : (cov ? 1 : 0)) + '" data-turn="' + (ownHere ? 1 : 0) + '">' +
          (cov ? '✓ ' : '') + ymName(key) + lbl + '</span>';
      }).join('') + '</div></div>';

    var recs = [];
    Object.keys(G.S.payments).forEach(function (k) {
      var ref = G.receiptRef(k, m.id);
      if (ref) recs.push({ k: k, ref: ref });
    });
    if (recs.length) {
      html += '<h3 class="sec-title">صور التحويل</h3><div class="months">' +
        recs.map(function (r) {
          var where = (r.ref.uid !== m.id && an) ? ' · عند ' + esc(firstName(an.name)) : '';
          return '<button class="mon" data-act="receipt" data-month="' + r.k + '" data-uid="' + r.ref.uid + '" data-slot="' + r.ref.slot + '">' +
            ymName(r.k) + where + ' · شوف</button>';
        }).join('') + '</div>';
    }

    // الأدمن بس: الدمج وفكه. الـRules بتسمحله بحقل partner بس.
    if (G.isAdmin() && G.schedule()) {
      html += '<h3 class="sec-title">أدواره</h3><div class="card">' +
        '<div class="pair-note">الشهور بتتظبط من شاشة الشهور: انت اللي بتحدد كل شهر مين فيه، والاسم ينفع يتكرر في أكتر من شهر.</div>' +
        '<div class="btn-row" style="margin-top:10px"><button class="btn btn--ghost btn--small" data-act="order">افتح الشهور</button></div></div>';
    } else if (G.isAdmin()) {
      var anchors = G.turnsOfMember(m.id).filter(function (tt) { return tt.anchor.id !== m.id; });
      if (anchors.length) {
        var halfOnly = G.isHalfOnly(m);
        html += '<h3 class="sec-title">أدوار مشتركة</h3><div class="card">' +
          '<div class="hrow"><span>دوره الكامل</span>' +
          '<span style="display:flex;align-items:center;gap:10px">' +
          '<b class="' + (halfOnly ? 'warn' : 'good') + '">' + (halfOnly ? 'متشال' : 'معاه') + '</b>' +
          '<button class="btn btn--ghost btn--small" style="width:auto;padding:6px 12px;font-size:12.5px" data-act="toggle-halfonly" data-id="' + m.id + '" data-on="' + (halfOnly ? '0' : '1') + '">' +
            (halfOnly ? 'رجّعه' : 'شيله') + '</button></span></div>' +
          anchors.map(function (tt) {
            var cmk2 = G.memberMonth(tt.anchor.id);
            return '<div class="hrow" style="margin-top:10px"><span>نص في ' + esc(tt.anchor.name) + (cmk2 ? ' · ' + ymName(cmk2) : '') + '</span>' +
              '<button class="btn btn--ghost btn--small" style="width:auto;padding:6px 12px;font-size:12.5px" data-act="unlink-partner" data-id="' + m.id + '" data-anchor="' + tt.anchor.id + '">شيله</button></div>';
          }).join('') +
          '<div class="pair-note">كل نص بيدفع نص المبلغ في الشهور العادية، وبياخد نص قبض الشهر في دوره. لو دوره الكامل معاه، بيدفع نصيب دوره كمان في الشهور التانية.</div></div>';
      }
      var cands = G.turns().filter(function (t2) {
        if (t2.members.length >= 2) return false;
        if (t2.anchor.id === m.id) return false;
        return !t2.members.some(function (x) { return x.id === m.id; });
      });
      if (cands.length && G.turnCount() > 2) {
        html += '<h3 class="sec-title">' + (anchors.length ? 'حطّه في دور تاني كمان' : 'حطّه في دور حد تاني') + '</h3><div class="card">' +
          '<span class="hint">هيتحط في نفس دور اللي تختاره، والدور ده يبقى فيه اتنين بيتقاسموا الحصة والقبض.' +
          ' ودوره هو يفضل زي ما هو، إلا لو شلت دوره من فوق.' + '</span>' +
          '<div class="months" style="margin-top:10px">' +
          cands.map(function (t2) {
            var cmk = G.memberMonth(t2.anchor.id);
            return '<button class="mon" data-act="link-partner" data-id="' + m.id + '" data-anchor="' + t2.anchor.id + '">' +
              esc(t2.anchor.name) + (cmk ? ' · ' + ymName(cmk) : '') + '</button>';
          }).join('') + '</div></div>';
      }
    }

    if (m.linkedTo) {
      var canon = G.memberById(m.linkedTo);
      html += '<h3 class="sec-title">حساب تاني</h3><div class="card">' +
        '<div class="hrow"><span>الحساب ده تابع لـ</span><b>' + esc(canon ? canon.name : '—') + '</b></div>' +
        '<div class="pair-note">دور واحد ودفعات واحدة على الحسابين.</div>' +
        (G.isAdmin() ? '<div class="btn-row" style="margin-top:10px">' +
          '<button class="btn btn--ghost btn--small" data-act="unlink-identity" data-id="' + m.id + '">افصل الحساب</button></div>' : '') +
        '</div>';
    }
    if (G.isPair(m)) {
      html += '<div class="card card--note">الشخص التاني على نفس المستند من النسخة القديمة: ' + esc(m.name2) + '.</div>';
    }
    return html + sign();
  }

  // شيت: عضو جديد من غير موبايل
  function pageGhost() {
    return '<div class="backdrop"><div class="sheet">' +
      '<button class="sheet-x" data-act="close-page" aria-label="إغلاق">&#215;</button>' +
      '<h3 class="sheet-title">عضو من غير حساب</h3>' +
      '<p class="sheet-text">للناس اللي مش هتفتح التطبيق. هياخد دور زي أي حد، وانت اللي تسجّل دفعاته وترفع صوره.</p>' +
      '<div class="field"><label for="g-name">الاسم</label>' +
      '<input class="inp inp--text" id="g-name" type="text" maxlength="40" placeholder="اسم العضو"></div>' +
      '<div class="field"><label for="g-phone">الموبايل (اختياري)</label>' +
      '<input class="inp inp--text" id="g-phone" type="tel" inputmode="tel" maxlength="40" placeholder="لو عنده رقم اكتبه"></div>' +
      '<p class="sheet-text muted">لو كتبت رقمه، لما ينزّل التطبيق ويكتب نفس الرقم هيتعرف عليه ويطلب يتربط بحسابه ده.</p>' +
      '<div class="btn-row"><button class="btn" data-act="save-ghost"' + (S.busy ? ' disabled' : '') + '>ضيفه</button>' +
      '<button class="btn btn--ghost" data-act="close-page">إلغاء</button></div>' +
      '</div></div>';
  }

  /* شاشة الشهور: الأدمن هو اللي بيحدد كل شهر مين فيه.
     اسم واحد = دور كامل، واسمين = نصين. ويضيف ويشيل شهور بنفسه. */
  function draftSchedule() {
    if (!S.draftList) S.draftList = G.scheduleList().map(function (e) { return { m: e.m, ids: (e.ids || []).slice() }; });
    return S.draftList;
  }
  function pageOrder() {
    if (!G.isAdmin()) return screenMembers();
    var list = draftSchedule();
    var html = topbar() + '<button class="back-today" data-act="back" style="margin-top:16px">&#8250; رجوع</button>' +
      '<h2 class="page-title">الشهور</h2>' + banner() +
      '<p class="lead">انت اللي بتحدد كل شهر مين فيه: اسم واحد = دور كامل، واسمين = نصين. اضغط على أي شهر تختار الناس، وتقدر تضيف شهر أو تشيله.</p>' +
      '<div class="card">';
    list.forEach(function (e, i) {
      var names = (e.ids || []).map(function (id) {
        var m = G.memberById(id);
        return m ? m.name : '—';
      }).filter(function (x) { return x; });
      html += '<button data-act="edit-month" data-idx="' + i + '" style="display:flex;align-items:center;gap:10px;width:100%;text-align:start;background:transparent;border:0;border-top:' + (i ? '1px solid var(--line)' : '0') + ';padding:12px 0">' +
        '<span style="flex:0 0 auto;width:26px;height:26px;display:grid;place-items:center;border-radius:50%;background:var(--surface-2);font-weight:800;font-size:12.5px">' + ar(i + 1) + '</span>' +
        '<span style="flex:1 1 auto;min-width:0">' +
        '<span style="display:block;font-weight:800;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        (names.length ? esc(names.join(' و ')) + (names.length > 1 ? ' <span style="color:var(--ink-3);font-weight:400;font-size:12px">· نصين</span>' : '')
          : '<span style="color:var(--ink-3);font-weight:400">فاضي · اختار</span>') + '</span>' +
        '<span style="display:block;font-size:12px;color:var(--ink-3);margin-top:2px">' + ymLabel(e.m) + '</span></span>' +
        '<span style="flex:0 0 auto;font-size:12.5px;color:var(--accent);font-weight:700">تعديل</span>' +
        '</button>';
    });
    html += '</div>';
    html += '<div class="btn-row"><button class="btn btn--ghost" data-act="add-month">أضف شهر</button></div>';
    var out = G.orderedMembers().filter(function (m) {
      var inSch = false;
      list.forEach(function (e) { if ((e.ids || []).indexOf(m.id) >= 0) inSch = true; });
      return !inSch;
    });
    if (out.length) {
      html += '<div class="card card--note"><b>مش في أي شهر:</b><br>' +
        esc(out.map(function (m) { return m.name; }).join('، ')) + '</div>';
    }
    return html + '</div>' + sign();
  }

  /* اختيار ناس الشهر: من ليستة كل الأعضاء، واحد أو اتنين. */
  function pageMonth() {
    if (!G.isAdmin()) return screenMembers();
    var list = draftSchedule();
    var idx = S.page.idx, e = list[idx] || { m: '', ids: [] };
    var draft = (S.draft && S.draft.idx === idx) ? S.draft.ids : (e.ids || []);
    var html = '<div class="backdrop"><div class="sheet">' +
      '<button class="sheet-x" data-act="close-page" aria-label="إغلاق">&#215;</button>' +
      '<h3 class="sheet-title">' + (e.m ? ymLabel(e.m) : 'شهر جديد') + '</h3>' +
      '<p class="sheet-text">اختار اسم واحد (دور كامل) أو اتنين (نصين).</p>' +
      '<div class="card card--flat" style="max-height:44vh;overflow:auto">';
    G.orderedMembers().forEach(function (m) {
      var on = draft.indexOf(m.id) >= 0;
      var full = draft.length >= 2 && !on;
      html += '<button data-act="pick-name" data-id="' + m.id + '" data-idx="' + idx + '"' + (full ? ' disabled' : '') +
        ' style="display:flex;align-items:center;gap:10px;width:100%;text-align:start;background:' + (on ? 'var(--surface-2)' : 'transparent') +
        ';border:0;border-top:1px solid var(--line);padding:11px 2px;opacity:' + (full ? '.4' : '1') + '">' +
        '<span style="flex:0 0 auto;width:22px;height:22px;display:grid;place-items:center;border-radius:6px;border:1.5px solid ' + (on ? 'var(--accent)' : 'var(--line-strong)') +
        ';background:' + (on ? 'var(--accent)' : 'transparent') + ';color:#fff;font-size:13px;font-weight:800">' + (on ? '✓' : '') + '</span>' +
        '<span style="flex:1 1 auto;font-weight:700;font-size:14px">' + esc(m.name) + '</span></button>';
    });
    html += '</div>' +
      '<div class="btn-row"><button class="btn" data-act="save-month" data-idx="' + idx + '"' + (S.busy ? ' disabled' : '') + '>احفظ</button>' +
      '<button class="btn btn--ghost" data-act="close-page">إلغاء</button></div>';
    if (list.length > 1) {
      html += '<div class="btn-row"><button class="btn btn--ghost btn--small" data-act="del-month" data-idx="' + idx + '">شيل الشهر ده</button></div>';
    }
    return html + '</div></div>';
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
      if (S.page.type === 'month') return pageMonth();
      if (S.page.type === 'receipt') return pageReceipt(S.page.url);
      if (S.page.type === 'loading') return '<div class="boot">بنجيب الصورة…</div>';
      if (S.page.type === 'confirm') return pageConfirm();
      if (S.page.type === 'ghost') return pageGhost();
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
    if (act === 'close-page') { S.page = null; S.draft = null; S.draftList = null; render(); return; }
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

    if (act === 'retry-claim') { S.claimErr = ''; G.armClaimCheck(); render(); return; }
    if (act === 'add-ghost') { S.page = { type: 'ghost' }; render(); return; }
    if (act === 'save-ghost') {
      var gn = document.getElementById('g-name'), gp = document.getElementById('g-phone');
      G.addGhostMember(gn ? gn.value : '', gp ? gp.value : '', function (err) {
        if (err) { S.err = err.message || String(err); render(); return; }
        S.page = null; flash = 'اتضاف عضو بدون حساب'; render();
      });
      return;
    }
    if (act === 'toggle-ghost') {
      if (!G.isAdmin()) return;
      var gu = el.getAttribute('data-uid'), gp = el.getAttribute('data-paid') === '1';
      G.markPaidFor(gu, S.month, !gp, function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = !gp ? 'اتسجلت دفعته' : 'اتشالت دفعته'; render(); }
      });
      return;
    }
    if (act === 'upload-ghost') {
      if (!G.isAdmin()) return;
      var gu2 = el.getAttribute('data-uid'), gsl = +el.getAttribute('data-slot') || 1, gmo = el.getAttribute('data-month');
      G.pickImage(function (file) {
        G.uploadReceiptFor(file, gmo, gsl, function (err) {
          if (err) { S.err = err.message || String(err); render(); }
          else { flash = 'اترفعت صورته'; render(); }
        }, gu2);
      });
      return;
    }
    if (act === 'approve-claim') {
      if (!G.isAdmin()) return;
      G.approveClaim(el.getAttribute('data-id'), function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = 'اتربط بالعضو القديم'; render(); }
      });
      return;
    }
    if (act === 'reject-claim') {
      if (!G.isAdmin()) return;
      G.rejectClaim(el.getAttribute('data-id'), function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = 'اتسجل كعضو جديد'; render(); }
      });
      return;
    }
    if (act === 'unlink-identity') {
      if (!G.isAdmin()) return;
      G.unlinkIdentity(el.getAttribute('data-id'), function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = 'اتفك الربط'; render(); }
      });
      return;
    }
    if (act === 'fix-count') {
      if (!G.isAdmin()) return;
      G.saveSettings({ count: G.turnCount() }, function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = 'عدد الشهور بقى ' + ar(G.turnCount()); render(); }
      });
      return;
    }
    if (act === 'move') { if (!G.isAdmin()) return; moveMember(el.getAttribute('data-id'), +el.getAttribute('data-dir')); return; }
    if (act === 'edit-month') {
      if (!G.isAdmin()) return;
      S.draftList = S.draftList || null;
      S.page = { type: 'month', idx: +el.getAttribute('data-idx') };
      S.draft = null; render(); return;
    }
    if (act === 'pick-name') {
      if (!G.isAdmin()) return;
      var pi = +el.getAttribute('data-idx'), pid = el.getAttribute('data-id');
      var plist = draftSchedule(), pe = plist[pi] || { m: '', ids: [] };
      var pids = ((S.draft && S.draft.idx === pi) ? S.draft.ids : (pe.ids || [])).slice();
      var at = pids.indexOf(pid);
      if (at >= 0) pids.splice(at, 1);
      else if (pids.length < 2) pids.push(pid);
      S.draft = { idx: pi, ids: pids };
      render(); return;
    }
    if (act === 'save-month') {
      if (!G.isAdmin()) return;
      var si = +el.getAttribute('data-idx');
      var slist = draftSchedule().map(function (e) { return { m: e.m, ids: (e.ids || []).slice() }; });
      var sids = ((S.draft && S.draft.idx === si) ? S.draft.ids : (slist[si] || {}).ids) || [];
      if (!sids.length) { S.err = 'اختار اسم واحد على الأقل للشهر ده.'; render(); return; }
      if (!slist[si] || !slist[si].m) { S.err = 'الشهر مش متحدد.'; render(); return; }
      slist[si].ids = sids.slice(0, 2);
      G.saveSchedule(slist, function (err) {
        if (err) {
          S.err = err.code === 'permission-denied' ? 'مش مسموح: لازم تحدّث الـRules في Firebase الأول.' : (err.message || String(err));
          render(); return;
        }
        S.err = ''; S.page = null; S.draft = null; S.draftList = null; flash = 'اتحفظ'; render();
      });
      return;
    }
    if (act === 'del-month') {
      if (!G.isAdmin()) return;
      var di = +el.getAttribute('data-idx');
      var dlist = draftSchedule().map(function (e) { return { m: e.m, ids: (e.ids || []).slice() }; });
      if (dlist.length <= 1) { S.err = 'لازم شهر واحد على الأقل.'; render(); return; }
      dlist.splice(di, 1);
      G.saveSchedule(dlist, function (err) {
        if (err) { S.err = err.message || String(err); render(); return; }
        S.err = ''; S.page = null; S.draft = null; S.draftList = null; flash = 'اتشال الشهر'; render();
      });
      return;
    }
    if (act === 'add-month') {
      if (!G.isAdmin()) return;
      var alist = draftSchedule();
      var lastM = alist.length ? alist[alist.length - 1].m : G.startKey();
      alist.push({ m: ymAdd(lastM, 1), ids: [] });
      S.page = { type: 'month', idx: alist.length - 1 };
      S.draft = { idx: alist.length - 1, ids: [] };
      render(); return;
    }

    if (act === 'save-me') { doSaveMe(); return; }
    if (act === 'link-partner') { if (!G.isAdmin()) return; askLink(el.getAttribute('data-id'), el.getAttribute('data-anchor')); return; }
    if (act === 'unlink-partner') { if (!G.isAdmin()) return; askUnlink(el.getAttribute('data-id'), el.getAttribute('data-anchor')); return; }
    if (act === 'toggle-halfonly') {
      if (!G.isAdmin()) return;
      var hid = el.getAttribute('data-id'), hon = el.getAttribute('data-on') === '1';
      G.setHalfOnly(hid, hon, function (err) {
        if (err) { S.err = err.code === 'permission-denied' ? 'مش مسموح لسه: لازم تحدّث الـRules في Firebase الأول.' : (err.message || String(err)); render(); }
        else { S.err = ''; flash = hon ? 'بقى نص وبس، ودوره اتشال' : 'رجّع له دوره الكامل'; render(); }
      });
      return;
    }
    if (act === 'cover') {
      var cMonth = el.getAttribute('data-month'), cOn = el.getAttribute('data-on') === '1';
      G.coverPartner(cMonth, cOn, function (err) {
        if (err) { S.err = err.message || String(err); render(); }
        else { flash = cOn ? 'اتسجل نصيب شريكك' : 'اتشال تسجيل نصيبه'; render(); }
      });
      return;
    }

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
      if (!isCreate) G.armClaimCheck();
      flash = isCreate ? 'الجمعية اتعملت. الكود ' + code + ' — ابعته للأعضاء' : '';
      render();
    });
  }

  function doSaveMe() {
    var n = document.getElementById('me-name');
    var p = document.getElementById('me-phone');
    var name = (n && n.value || '').trim().replace(/\s+/g, ' ');
    var phone = (p && p.value || '').trim();
    if (name.length < 2) { S.err = 'اكتب اسمك (حرفين على الأقل).'; render(); return; }
    G.saveMe({ name: name, phone: phone }, function (err) {
      if (err) { S.err = err.message || String(err); render(); }
      else { S.err = ''; flash = 'اتحفظت بياناتك'; render(); }
    });
  }

  /* الدمج: تأكيد قبل التنفيذ، ولو فيه مدفوعات مسجلة بنقول إن الشهور هتترتب
     من الأول (الشهور مربوطة بترتيب الأدوار). */
  function askLink(partnerId, anchorId) {
    var hasPay = false;
    Object.keys(G.S.payments).forEach(function (k) {
      if (Object.keys(G.S.payments[k]).length) hasPay = true;
    });
    var pn = G.memberById(partnerId), an = G.memberById(anchorId);
    S.page = {
      type: 'confirm', title: 'دور مشترك',
      text: (hasPay ? 'فيه مدفوعات مسجلة، ودفعة قديمة ممكن تظهر تحت شهر تاني لو شلت دوره. ' : '') +
        (pn ? pn.name : '') + ' هيبقى نص في دور ' + (an ? an.name : '') +
        '، والدور يبقى فيه اتنين بيتقاسموا الحصة والقبض. دوره الكامل هيفضل معاه زي ما هو.',
      ok: 'ادمج'
    };
    pending = function () {
      G.linkPartner(anchorId, partnerId, function (err) {
        if (err) {
          S.err = err.code === 'permission-denied'
            ? 'مش مسموح لسه: لازم تحدّث الـRules في Firebase الأول عشان الأدمن يدمج دورين.'
            : (err.message || String(err));
          render();
        } else { S.err = ''; flash = 'اتعمل الدور المشترك'; render(); }
      });
    };
    render();
  }

  function askUnlink(id, anchorId) {
    var m = G.memberById(id), a = anchorId ? G.memberById(anchorId) : null;
    var rest = m ? G.anchorIdsOf(m).length - 1 : 0;
    S.page = {
      type: 'confirm', title: 'فك الدور المشترك',
      text: (m ? m.name : '') + (a ? ' هيتشال من دور ' + a.name : ' هيرجع له دور لوحده في آخر الترتيب') +
        (rest > 0 ? '، ويفضل نص في ' + ar(rest) + ' دور تاني.' : '، ويرجع له دور لوحده في آخر الترتيب، وعدد الشهور هيزيد واحد.'),
      ok: 'افك'
    };
    pending = function () {
      G.unlinkPartner(id, anchorId, function (err) {
        if (err) {
          S.err = err.code === 'permission-denied'
            ? 'مش مسموح لسه: لازم تحدّث الـRules في Firebase الأول.'
            : (err.message || String(err));
          render();
        } else { S.err = ''; flash = 'اتفك الدور المشترك'; render(); }
      });
    };
    render();
  }

  function moveMember(id, dir) {
    var ts = G.turns().slice();
    var i = -1;
    ts.forEach(function (t, k) { if (t.anchor.id === id) i = k; });
    var j = i + dir;
    if (i < 0 || j < 0 || j >= ts.length) return;
    var tmp = ts[i]; ts[i] = ts[j]; ts[j] = tmp;
    var order = [];
    ts.forEach(function (t) { t.members.forEach(function (m) { order.push(m.id); }); });
    G.saveSettings({ order: order }, function (err) {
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
      if (n < G.turnCount()) {
        n = G.turnCount();
        e.target.value = ar(n);
        S.err = 'مش أقل من عدد الأدوار اللي عندك (' + ar(n) + ').';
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
