// 시험용 가짜 서버. 같은 브라우저의 탭끼리 BroadcastChannel로 데이터를 맞춘다.
// 실제 규칙(firebase-rules.txt)의 핵심 조건을 흉내 낸다.
(function () {
  'use strict';
  var KEY = 'mockdb', ch = new BroadcastChannel('mockdb');
  var db = {}; try { db = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (_) {}
  var listeners = [], online = true, user = null, authCbs = [];
  try { user = JSON.parse(sessionStorage.getItem('mockuser')); } catch (_) {}
  var stats = { offline: 0, online: 0, isOnline: true, writes: 0 };
  function parts(p) { return p.split('/').filter(Boolean); }
  function getAt(p) { var o = db; parts(p).forEach(function (k) { o = (o == null) ? null : o[k]; }); return o === undefined ? null : o; }
  function setAt(p, v) {
    var ks = parts(p), o = db;
    for (var i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
    if (v === null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v;
    for (var d = ks.length - 1; d > 0; d--) {
      var par = db; for (var j = 0; j < d - 1; j++) par = par[ks[j]];
      var node = par[ks[d - 1]];
      if (node && typeof node === 'object' && !Object.keys(node).length) delete par[ks[d - 1]]; else break;
    }
  }
  function fire() {
    if (!online) return;
    listeners.slice().forEach(function (l) {
      var j = JSON.stringify(getAt(l.path));
      if (j !== l.last) { l.last = j; l.cb(JSON.parse(j)); }
    });
  }
  function apply(op) { if (op.merge) Object.keys(op.val).forEach(function (k) { setAt(op.path + '/' + k, op.val[k]); }); else setAt(op.path, op.val); }
  ch.onmessage = function (e) { apply(e.data); setTimeout(fire, 0); };
  function deny() { var e = new Error('PERMISSION_DENIED'); e.code = 'PERMISSION_DENIED'; return Promise.reject(e); }
  function allowed(p, v) {
    var ks = parts(p), uid = user && user.uid;
    if (!uid) return false;
    if (ks[0] === 'rooms' && ks.length === 2) {
      if (user.anon) return false;
      var cur = getAt(p);
      if (cur && cur.owner !== uid && Date.now() - cur.created < 86400000) return false;
      return true;
    }
    if (ks[0] === 'signal') {
      var room = getAt('rooms/' + ks[1]); if (!room) return false;
      if (room.owner === uid) return true;
      if (ks.length !== 3) return false;
      var c = getAt(p);
      if (c && c.uid !== uid && Date.now() - c.ts < 30000) return false;
      if (v && v.uid !== uid) return false;
      return true;
    }
    if (ks[0] === 'live') { var rm = getAt('rooms/' + ks[1]); return !!rm && rm.owner === uid; }
    if (ks[0] === 'teachers') return ks[1] === uid;
    return false;
  }
  function stamp(v) { if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = v[k] === B.TS ? Date.now() : stamp(v[k]); }); return o; } return v; }
  function write(p, v, merge) {
    if (!allowed(p, merge ? null : v)) return deny();
    var op = { path: p, val: stamp(v), merge: !!merge };
    apply(op); stats.writes++;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (_) {}
    ch.postMessage(op); setTimeout(fire, 0);
    return Promise.resolve();
  }
  function setUser(u) { user = u; try { sessionStorage.setItem('mockuser', JSON.stringify(u)); } catch (_) {} authCbs.forEach(function (cb) { cb(u); }); }
  var B = {
    TS: '__TS__',
    init: function () {},
    onAuth: function (cb) { authCbs.push(cb); setTimeout(function () { cb(user); }, 0); },
    signInGoogle: function () { setUser({ uid: 'T-' + Math.random().toString(36).slice(2, 8), anon: false, email: 'teacher@school.example' }); return Promise.resolve(); },
    signInAnon: function () { if (!user) setUser({ uid: 'S-' + Math.random().toString(36).slice(2, 8), anon: true, email: '' }); return Promise.resolve({ uid: user.uid }); },
    signOut: function () { setUser(null); return Promise.resolve(); },
    get: function (p) { return Promise.resolve(JSON.parse(JSON.stringify(getAt(p)))); },
    set: function (p, v) { return write(p, v, false); },
    update: function (p, v) { return write(p, v, true); },
    remove: function (p) { return write(p, null, false); },
    onValue: function (p, cb) {
      var l = { path: p, cb: cb, last: undefined }; listeners.push(l); setTimeout(fire, 0);
      return function () { var i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); };
    },
    goOffline: function () { online = false; stats.offline++; stats.isOnline = false; },
    goOnline: function () { online = true; stats.online++; stats.isOnline = true; setTimeout(fire, 0); }
  };
  window.Backend = B; window.__mock = stats;
})();
