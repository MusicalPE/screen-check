// 학생 화면: 반코드와 번호로 들어와 내 화면을 선생님께 보낸다.
(function () {
  'use strict';
  var B = window.Backend, C = window.SC;
  var $ = function (id) { return document.getElementById(id); };
  var st = { code: '', seat: 0, count: 0, uid: null, stream: null, track: null, pc: null, dc: null, sender: null,
             off: null, offLive: null, taken: {}, sharing: false, since: 0, retry: null, waitT: null, discT: null, q: 'low' };
  var Q = { idle: { w: 240, f: 1, b: 60000 }, low: { w: 480, f: 4, b: 250000 },
            mid: { w: 960, f: 10, b: 1000000 }, high: { w: 0, f: 15, b: 3000000 } };

  function show(id) {
    ['sJoin', 'sShare', 'sLive'].forEach(function (v) { $(v).hidden = v !== id; });
    $('stepLabel').textContent = (id === 'sJoin' ? 1 : id === 'sShare' ? 2 : 3) + ' / 3';
  }
  function path() { return 'signal/' + st.code + '/' + st.seat; }
  function setLive(kind) {
    var ok = kind === 'ok';
    $('liveBar').className = 'livebar mono' + (ok ? '' : ' wait');
    $('liveSeat').textContent = C.pad2(st.seat) + '번 ' + (ok ? '사용중' : '연결 중');
    if (ok) { $('liveTitle').textContent = '선생님께 보여 주는 중'; $('liveDesc').textContent = '이 창은 그대로 두고 하던 공부를 이어 가요.'; }
    else if (kind === 'wait') { $('liveTitle').textContent = '선생님 화면을 기다리는 중'; $('liveDesc').textContent = '선생님 화면이 켜지면 바로 이어져요.'; }
    else if (kind === 'nolink') { $('liveTitle').textContent = '선생님 기기와 길이 안 이어져요'; $('liveDesc').textContent = '선생님 기기와 같은 와이파이인지 확인해요. 계속 다시 해 보는 중이에요.'; }
    else if (kind === 're') { $('liveTitle').textContent = '다시 연결하는 중'; $('liveDesc').textContent = '와이파이가 잠깐 끊겼어요. 그대로 기다려요.'; }
    else { $('liveTitle').textContent = '연결하는 중'; $('liveDesc').textContent = '잠깐만 기다려요.'; }
  }

  // 1. 반코드로 들어가기
  function join(e) {
    if (e) e.preventDefault();
    var code = $('inCode').value.replace(/\D/g, '');
    var msg = $('joinMsg'); msg.className = 'msg';
    if (code.length !== 4) { msg.textContent = '반코드는 숫자 4개예요.'; return; }
    msg.textContent = ''; $('btnJoin').disabled = true;
    askNotify();
    B.goOnline();
    B.signInAnon().then(function (u) {
      st.uid = u.uid;
      return B.get('rooms/' + code);
    }).then(function (room) {
      $('btnJoin').disabled = false;
      if (!room) { msg.textContent = '반코드를 다시 확인해요.'; return; }
      st.code = code; st.count = room.count;
      $('shareWho').textContent = '반코드 ' + code;
      $('shareMsg').textContent = '';
      st.taken = {};
      buildSeats();
      listenLive();
      show('sShare');
    }).catch(function () {
      $('btnJoin').disabled = false;
      msg.textContent = '연결이 안 돼요. 와이파이를 확인해요.';
    });
  }

  // 2. 내 번호 고르기. 번호를 누르면 바로 화면 공유 창이 뜬다.
  // 누가 이미 들어와 있는지 받아서 그 번호는 못 누르게 한다.
  function listenLive() {
    if (st.offLive || !st.code) return;
    st.offLive = B.onValue('live/' + st.code, function (v) { st.taken = v || {}; if (!$('sShare').hidden) buildSeats(); }, function () { st.offLive = null; });
  }
  function unlistenLive() { if (st.offLive) { st.offLive(); st.offLive = null; } }
  function buildSeats() {
    var g = $('seatGrid'), last = 0;
    try { var sv = JSON.parse(sessionStorage.getItem('sc')); if (sv && sv.code === st.code) last = sv.seat; } catch (_) {}
    while (g.firstChild) g.removeChild(g.firstChild);
    for (var i = 1; i <= st.count; i++) (function (n) {
      var b = document.createElement('button');
      var tk = !!(st.taken && st.taken[n]);
      b.type = 'button'; b.className = 'btn seatbtn' + (tk ? ' taken' : n === last ? ' y' : ''); b.dataset.seat = n;
      b.textContent = C.pad2(n);
      b.disabled = tk;
      b.setAttribute('aria-label', n + '번' + (tk ? ' (이미 들어옴)' : ''));
      b.addEventListener('click', function () { st.seat = n; share(); });
      g.appendChild(b);
    })(i);
  }
  function share() {
    $('shareMsg').textContent = '';
    navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'monitor', frameRate: { ideal: 15, max: 15 } }, audio: false })
      .then(function (stream) {
        st.stream = stream; st.track = stream.getVideoTracks()[0]; st.sharing = true; st.since = 0;
        try { sessionStorage.setItem('sc', JSON.stringify({ code: st.code, seat: st.seat })); } catch (_) {}
        try { st.track.contentHint = 'detail'; } catch (_) {}
        st.track.addEventListener('ended', function () { stop('ended'); });
        $('liveTime').textContent = '00:00:00';
        show('sLive'); setLive('new');
        connect();
      })
      .catch(function () { $('shareMsg').textContent = '화면 공유가 취소됐어요. 내 번호를 다시 눌러 주세요.'; });
  }

  // 지금 연결을 떼어 낸다. delay를 주면 떼어 낸 그 연결만 조금 뒤에 닫는다(인사말이 갈 틈).
  function closePc(delay) {
    clearTimeout(st.waitT); clearTimeout(st.discT);
    if (st.off) { st.off(); st.off = null; }
    var pc = st.pc, dc = st.dc; st.pc = null; st.dc = null; st.sender = null;
    if (dc) dc.onclose = null;
    if (pc) pc.onconnectionstatechange = null;
    function shut() {
      if (dc) { try { dc.close(); } catch (_) {} }
      if (pc) { try { pc.close(); } catch (_) {} }
    }
    if (delay) setTimeout(shut, delay); else shut();
  }
  function reconnect(delay) {
    if (!st.sharing || st.retry) return;
    st.retry = setTimeout(function () { st.retry = null; if (st.sharing) connect(); }, delay || 2000);
  }

  // 3. 선생님 기기와 길 트기. 화면이 이어지면 파이어베이스 연결은 바로 끊는다.
  function connect() {
    closePc();
    B.goOnline();
    var pc = new RTCPeerConnection(C.ICE); st.pc = pc;
    var dc = pc.createDataChannel('ctl'); st.dc = dc;
    dc.onmessage = function (m) {
      var d; try { d = JSON.parse(m.data); } catch (_) { return; }
      if (d.t === 'q') applyQ(d.l);
      else if (d.t === 'kick') stop('kick');
      else if (d.t === 'open') openPage(d.url, dc, !!d.snd);
      else if (d.t === 'flag') setFlag(!!d.on, !!d.snd);
    };
    dc.onclose = function () { if (st.pc === pc && st.sharing) { setLive('re'); reconnect(1500); } };
    st.sender = pc.addTrack(st.track, st.stream);
    pc.onconnectionstatechange = function () {
      if (st.pc !== pc) return;
      var s = pc.connectionState;
      if (s === 'connected') {
        clearTimeout(st.waitT); clearTimeout(st.discT);
        if (st.off) { st.off(); st.off = null; }
        if (!st.since) st.since = Date.now();
        setLive('ok'); $('liveDiag').textContent = ''; applyQ(st.q);
        unlistenLive();
        B.goOffline();
      } else if (s === 'failed') { setLive(st.since ? 're' : 'nolink'); reconnect(st.since ? 2000 : 6000); }
      else if (s === 'disconnected') {
        st.discT = setTimeout(function () { if (st.pc === pc && pc.connectionState !== 'connected') { setLive('re'); reconnect(100); } }, 5000);
      }
    };
    var p = path(), gotAnswer = false, ansSdp = '';
    pc.createOffer().then(function (o) { return pc.setLocalDescription(o); })
      .then(function () { return C.iceDone(pc); })
      .then(function () {
        if (st.pc !== pc) return;
        return B.set(p, { uid: st.uid, offer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp }, ts: B.TS }).then(function () {
          if (st.pc !== pc) return;
          st.off = B.onValue(p, function (v) {
            if (st.pc !== pc || !v) return;
            if (v.reject) { stop(v.reject === 'taken' ? 'taken' : 'range'); return; }
            if (v.answer && pc.signalingState === 'have-local-offer') { gotAnswer = true; ansSdp = v.answer.sdp; pc.setRemoteDescription(v.answer).catch(C.noop); }
          });
          st.waitT = setTimeout(function () {
            if (st.pc === pc && pc.connectionState !== 'connected') {
              setLive(gotAnswer ? 'nolink' : 'wait');
              $('liveDiag').textContent = '진단 ' + window.SC_VERSION + ' · 내 쪽 [' + C.candInfo(pc.localDescription && pc.localDescription.sdp) + '] · 선생님 쪽 ' + (gotAnswer ? '[' + C.candInfo(ansSdp) + ']' : '응답 없음');
              reconnect(gotAnswer ? 6000 : 15000);
            }
          }, 12000);
        });
      })
      .catch(function (e) {
        if (st.pc !== pc) return;
        if (e && /permission/i.test(String(e.code || e.message || e))) stop('taken');
        else { setLive('re'); reconnect(3000); }
      });
  }

  // 다른 창을 보고 있어도 알아차리게: 소리, 탭 제목, (허용했다면) 알림 창
  function beep(freqs) {
    window.__beeps = (window.__beeps || 0) + 1;
    try {
      var A = window.AudioContext || window.webkitAudioContext, ac = new A(), t = ac.currentTime;
      freqs.forEach(function (f, i) {
        var o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = f; g.gain.value = 0.12; o.connect(g); g.connect(ac.destination);
        o.start(t + i * 0.28); o.stop(t + i * 0.28 + 0.22);
      });
      setTimeout(function () { try { ac.close(); } catch (_) {} }, freqs.length * 300 + 500);
    } catch (_) {}
  }
  function notify(title, body) {
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body: body, icon: 'icons/icon-192.png', tag: 'screen-check' }); } catch (_) {}
  }
  function askNotify() {
    try { if ('Notification' in window && Notification.permission === 'default') { var p = Notification.requestPermission(); if (p && p.catch) p.catch(C.noop); } } catch (_) {}
  }
  var TITLE = '화면첵! Screen-Check';
  function setFlag(on, snd) {
    st.flag = on;
    $('flagBox').hidden = !on;
    document.title = on ? '선생님이 주의를 줬어요' : TITLE;
    if (on) { if (snd) beep([660, 440, 660]); notify('선생님이 주의를 줬어요', '하던 공부로 돌아가요.'); }
  }

  // 선생님이 보낸 페이지를 새 탭으로 연다. 팝업이 막히면 누를 단추를 보여 준다.
  function openPage(url, dc, snd) {
    if (!/^https?:\/\//i.test(String(url || ''))) return;
    var w = null;
    try { w = window.open(url, '_blank'); if (w) { try { w.opener = null; } catch (_) {} } } catch (_) {}
    if (w) { $('openBox').hidden = true; }
    else {
      $('openLink').href = url; $('openBox').hidden = false;
      document.title = '선생님이 페이지를 보냈어요';
      if (snd) beep([880]); notify('선생님이 페이지를 보냈어요', '화면첵 탭에서 [페이지 열기]를 눌러요.');
    }
    try { dc.send(JSON.stringify({ t: 'opened', ok: !!w })); } catch (_) {}
  }

  // 선생님이 보는 방식에 따라 보내는 화질을 바꾼다.
  function applyQ(level) {
    if (!Q[level]) return;
    st.q = level;
    var sender = st.sender; if (!sender) return;
    var q = Q[level], p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    var w = (st.track.getSettings && st.track.getSettings().width) || 1280;
    p.encodings[0].scaleResolutionDownBy = q.w ? Math.max(1, w / q.w) : 1;
    p.encodings[0].maxFramerate = q.f;
    p.encodings[0].maxBitrate = q.b;
    try { sender.setParameters(p).catch(C.noop); } catch (_) {}
  }

  function stop(reason) {
    var wasSharing = st.sharing;
    st.sharing = false;
    clearTimeout(st.retry); st.retry = null;
    try { if (st.dc && st.dc.readyState === 'open') st.dc.send(JSON.stringify({ t: 'bye' })); } catch (_) {}
    var p = path();
    closePc(150);
    if (st.stream) { st.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} }); st.stream = null; }
    $('openBox').hidden = true; $('flagBox').hidden = true; st.flag = false; document.title = TITLE;
    if (wasSharing) {
      B.goOnline();
      B.remove(p).catch(C.noop);
    }
    if (reason === 'kick') {
      unlistenLive();
      var m = $('joinMsg'); m.className = 'msg';
      m.textContent = '선생님이 내보냈어요. 다시 들어오려면 반코드를 넣어요.';
      show('sJoin');
    } else {
      $('shareMsg').textContent = reason === 'taken' ? '이미 들어온 번호예요. 내 번호를 다시 눌러요.'
        : reason === 'range' ? '없는 번호예요. 내 번호를 다시 눌러요.'
        : '화면 공유를 멈췄어요. 다시 보여 주려면 내 번호를 눌러요.';
      buildSeats();
      show('sShare');
      listenLive();
    }
  }

  function boot() {
    B.init();
    var q = new URLSearchParams(location.search).get('c');
    var saved = null; try { saved = JSON.parse(sessionStorage.getItem('sc')); } catch (_) {}
    var auto = false;
    if (q && /^\d{4}$/.test(q)) { $('inCode').value = q; auto = true; }
    else if (saved && saved.code) $('inCode').value = saved.code;
    var can = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    if (!can) {
      $('joinMsg').textContent = '이 기기에서는 화면 공유가 안 돼요. 웨일북이나 노트북으로 들어와요.';
      $('btnJoin').disabled = true;
    }
    $('sJoin').addEventListener('submit', join);
    $('btnBack').addEventListener('click', function () { unlistenLive(); show('sJoin'); });
    $('openLink').addEventListener('click', function () { $('openBox').hidden = true; document.title = '화면첵! Screen-Check'; });
    $('btnStop').addEventListener('click', function () { stop('user'); });
    setInterval(function () { if (st.sharing && st.since) $('liveTime').textContent = C.fmt(Date.now() - st.since); }, 1000);
    window.addEventListener('pagehide', function () {
      try { if (st.dc && st.dc.readyState === 'open') st.dc.send(JSON.stringify({ t: 'bye' })); } catch (_) {}
    });
    show('sJoin');
    window.__student = st;
    if (auto && can) join();
  }
  boot();
})();
