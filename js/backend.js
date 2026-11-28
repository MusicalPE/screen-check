// 파이어베이스를 감싼 얇은 층. 화면 영상은 여기를 거치지 않는다.
(function () {
  'use strict';
  var auth, db;
  var B = {
    TS: null,
    init: function () {
      firebase.initializeApp(window.SC_CONFIG);
      auth = firebase.auth();
      db = firebase.database();
      B.TS = firebase.database.ServerValue.TIMESTAMP;
    },
    onAuth: function (cb) {
      return auth.onAuthStateChanged(function (u) {
        cb(u ? { uid: u.uid, anon: u.isAnonymous, email: u.email || '' } : null);
      });
    },
    signInGoogle: function () {
      return auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    },
    signInAnon: function () {
      if (auth.currentUser) return Promise.resolve({ uid: auth.currentUser.uid });
      return auth.signInAnonymously().then(function (r) { return { uid: r.user.uid }; });
    },
    signOut: function () { return auth.signOut(); },
    get: function (p) { return db.ref(p).get().then(function (s) { return s.val(); }); },
    set: function (p, v) { return db.ref(p).set(v); },
    update: function (p, v) { return db.ref(p).update(v); },
    remove: function (p) { return db.ref(p).remove(); },
    onValue: function (p, cb, err) {
      var r = db.ref(p);
      var h = r.on('value', function (s) { cb(s.val()); }, err || function () {});
      return function () { r.off('value', h); };
    },
    goOffline: function () { db.goOffline(); },
    goOnline: function () { db.goOnline(); }
  };
  window.Backend = B;
})();
