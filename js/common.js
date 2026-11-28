// 교사·학생 화면이 함께 쓰는 작은 도구
(function () {
  'use strict';
  var C = {};
  C.ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  C.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  C.fmt = function (ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return C.pad2(Math.floor(s / 3600)) + ':' + C.pad2(Math.floor(s / 60) % 60) + ':' + C.pad2(s % 60);
  };
  // 연결 정보(ICE)를 다 모을 때까지 기다린다. 너무 오래 걸리면 모은 만큼만 쓴다.
  C.iceDone = function (pc, ms) {
    return new Promise(function (resolve) {
      if (pc.iceGatheringState === 'complete') return resolve();
      var done = false;
      function fin() { if (done) return; done = true; pc.removeEventListener('icegatheringstatechange', chk); resolve(); }
      function chk() { if (pc.iceGatheringState === 'complete') fin(); }
      pc.addEventListener('icegatheringstatechange', chk);
      setTimeout(fin, ms || 2500);
    });
  };
  // 연결 길(후보)이 몇 개씩 모였는지 짧게 적는다. 안 이어질 때 까닭을 찾는 데 쓴다.
  C.candInfo = function (sdp) {
    var h = 0, m = 0, s = 0, r = 0;
    String(sdp || '').split('\n').forEach(function (l) {
      if (l.indexOf('a=candidate') !== 0) return;
      if (/ typ host/.test(l)) { if (/\.local /.test(l)) m++; else h++; }
      else if (/ typ srflx/.test(l)) s++;
      else if (/ typ relay/.test(l)) r++;
    });
    return '직접 ' + h + ' · 숨김 ' + m + ' · 바깥 ' + s + (r ? ' · 중계 ' + r : '');
  };
  C.noop = function () {};
  window.SC = C;
})();
