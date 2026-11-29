// 교사 화면: 좌석(학생 화면)을 1석 · 4석 · 전체로 본다.
(function () {
  'use strict';
  var B = window.Backend, C = window.SC;
  var $ = function (id) { return document.getElementById(id); };
  var COLORS = [['검정', '#111111'], ['노랑', '#FFD400'], ['초록', '#1FAF5A'], ['파랑', '#2F6FEB'], ['빨강', '#FF3B30']];
  var S = { user: null, code: null, count: 24, mode: 'all', sel: 1, picks: [1, 2, 3, 4], auto: 0, autoC: 0,
            note: '', noteT: null, flags: {}, liveSig: null, sent: { ok: 0, blocked: 0 }, sound: false, pen: false, color: '#FF3B30', hl: false, strokes: [], strokesSeat: 0, drawing: false, t0: Date.now(), confirmNew: false };
  var seats = {};      // 번호 -> { pc, dc, stream, uid, since, connected }
  var videos = {};     // 번호 -> <video>
  var handled = {};
  var offSignal = null;

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function show(id) {
    ['vLoad', 'vLogin', 'vSetup', 'vMain'].forEach(function (v) { $(v).hidden = v !== id; });
  }
  function isOn(n) { return !!(seats[n] && seats[n].connected); }
  function isFlag(n) { return isOn(n) && !!S.flags[n]; }
  function sendFlag(n) { var s = seats[n]; try { if (s && s.dc && s.dc.readyState === 'open') s.dc.send(JSON.stringify({ t: 'flag', on: !!S.flags[n], snd: S.sound })); } catch (_) {} }
  function toggleFlag(n) { if (!isOn(n)) return; if (S.flags[n]) delete S.flags[n]; else S.flags[n] = true; sendFlag(n); render(); }
  function onList() {
    var a = []; for (var i = 1; i <= S.count; i++) if (isOn(i)) a.push(i); return a;
  }
  function clampCount(v) { v = parseInt(v, 10); if (!(v >= 1)) v = 1; if (v > 40) v = 40; return v; }

  // ---------- 로그인과 반 만들기 ----------
  function afterLogin() {
    $('setupWho').textContent = S.user.email + ' 로그인됨';
    $('menuWho').textContent = S.user.email;
    B.get('teachers/' + S.user.uid).then(function (t) {
      if (!t || !t.code) return null;
      return B.get('rooms/' + t.code).then(function (r) {
        return (r && r.owner === S.user.uid && Date.now() - r.created < 20 * 3600 * 1000) ? { code: t.code, count: r.count } : null;
      });
    }).then(function (room) {
      if (room) openRoom(room.code, room.count); else show('vSetup');
    }).catch(function () { show('vSetup'); });
  }
  function createRoom(count, msgEl) {
    var tries = 0;
    function attempt() {
      var code = String(1000 + Math.floor(Math.random() * 9000));
      return B.set('rooms/' + code, { owner: S.user.uid, count: count, created: B.TS })
        .then(function () { return B.set('teachers/' + S.user.uid, { code: code }); })
        .then(function () { openRoom(code, count); })
        .catch(function (e) {
          if (++tries < 20) return attempt();
          var why = String((e && (e.code || e.message)) || e);
          if (msgEl) msgEl.textContent = /permission/i.test(why)
            ? '반을 만들지 못했어요. 데이터베이스 규칙이 게시됐는지 확인해 주세요. (PERMISSION_DENIED)'
            : '반을 만들지 못했어요. 잠시 뒤 다시 눌러 주세요. (' + why + ')';
          throw e;
        });
    }
    return attempt();
  }
  function openRoom(code, count) {
    closeAll();
    S.code = code; S.count = count; S.mode = 'all'; S.sel = 1; S.t0 = Date.now();
    S.picks = [1, 2, 3, 4].filter(function (n) { return n <= count; });
    S.flags = {}; S.liveSig = null;
    handled = {};
    if (offSignal) offSignal();
    offSignal = B.onValue('signal/' + code, onSignal);
    show('vMain');
    render();
  }
  function closeAll() {
    Object.keys(seats).forEach(function (k) { drop(parseInt(k, 10), true); });
  }

  // ---------- 학생과 길 트기 ----------
  function onSignal(val) {
    val = val || {};
    Object.keys(val).forEach(function (k) {
      var v = val[k];
      if (!v || !v.offer || v.answer || v.reject) return;
      var marker = v.uid + ':' + v.ts;
      if (handled[k] === marker) return;
      handled[k] = marker;
      accept(parseInt(k, 10), v);
    });
  }
  function accept(seat, v) {
    var path = 'signal/' + S.code + '/' + seat;
    if (!(seat >= 1 && seat <= S.count)) { B.update(path, { reject: 'range' }).catch(C.noop); return; }
    var cur = seats[seat];
    if (cur && cur.connected && cur.uid !== v.uid) { B.update(path, { reject: 'taken' }).catch(C.noop); return; }
    if (cur) drop(seat, true);
    var pc = new RTCPeerConnection(C.ICE);
    var s = { pc: pc, dc: null, stream: null, uid: v.uid, since: 0, connected: false, dt: null };
    seats[seat] = s;
    pc.ontrack = function (e) {
      s.stream = (e.streams && e.streams[0]) || new MediaStream([e.track]);
      if (videos[seat]) videos[seat].srcObject = s.stream;
      render();
    };
    pc.ondatachannel = function (e) {
      s.dc = e.channel;
      s.dc.onopen = function () { sendQ(seat); if (S.flags[seat]) sendFlag(seat); };
      s.dc.onmessage = function (m) {
        var d; try { d = JSON.parse(m.data); } catch (_) { return; }
        if (seats[seat] !== s) return;
        if (d.t === 'bye') drop(seat);
        else if (d.t === 'opened') { if (d.ok) S.sent.ok++; else S.sent.blocked++; showSent(); }
      };
    };
    pc.onconnectionstatechange = function () {
      if (seats[seat] !== s) return;
      var st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(s.dt);
        if (!s.connected) {
          s.connected = true; s.since = Date.now();
          B.remove(path).catch(C.noop);
          render(); sendQ(seat);
        }
      } else if (st === 'failed' || st === 'closed') { if (!s.connected && st === 'failed') warn(seat); drop(seat); }
      else if (st === 'disconnected') {
        s.dt = setTimeout(function () { if (seats[seat] === s && pc.connectionState !== 'connected') drop(seat); }, 8000);
      }
    };
    setTimeout(function () { if (seats[seat] === s && !s.connected) { warn(seat); drop(seat); } }, 25000);
    pc.setRemoteDescription(v.offer)
      .then(function () { return pc.createAnswer(); })
      .then(function (a) { return pc.setLocalDescription(a); })
      .then(function () { return C.iceDone(pc); })
      .then(function () {
        if (seats[seat] !== s) return;
        return B.update(path, { answer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      })
      .catch(function () { if (seats[seat] === s) drop(seat); });
  }
  function warn(seat) {
    var s = seats[seat], d = '';
    try { d = ' (진단: 학생 쪽 [' + C.candInfo(s.pc.remoteDescription && s.pc.remoteDescription.sdp) + '] · 내 쪽 [' + C.candInfo(s.pc.localDescription && s.pc.localDescription.sdp) + '])'; } catch (_) {}
    S.note = C.pad2(seat) + '번이 들어오려 했지만 길이 안 이어졌어요.' + d;
    clearTimeout(S.noteT);
    S.noteT = setTimeout(function () { S.note = ''; render(); }, 40000);
  }
  function drop(seat, silent) {
    var s = seats[seat]; if (!s) return;
    delete seats[seat];
    clearTimeout(s.dt);
    try { if (s.dc) s.dc.close(); } catch (_) {}
    try { s.pc.onconnectionstatechange = null; s.pc.close(); } catch (_) {}
    if (videos[seat]) { videos[seat].srcObject = null; }
    if (!silent) render();
  }
  function kick(seat) {
    var s = seats[seat]; if (!s) return;
    try { if (s.dc && s.dc.readyState === 'open') s.dc.send(JSON.stringify({ t: 'kick' })); } catch (_) {}
    setTimeout(function () { if (seats[seat] === s) drop(seat); }, 300);
  }
  // 보는 방식에 맞춰 학생이 보내는 화질을 정해 준다.
  function levelFor(seat) {
    if (S.mode === 'all') return 'low';
    if (S.mode === 'four') return S.picks.indexOf(seat) >= 0 ? 'mid' : 'idle';
    return seat === S.sel ? 'high' : 'idle';
  }
  function sendQ(seat) {
    var s = seats[seat];
    if (!s || !s.dc || s.dc.readyState !== 'open') return;
    var l = levelFor(seat);
    if (s.lastQ === l) return;
    s.lastQ = l;
    try { s.dc.send(JSON.stringify({ t: 'q', l: l })); } catch (_) {}
  }
  function sendAllQ() { Object.keys(seats).forEach(function (k) { sendQ(parseInt(k, 10)); }); }

  // ---------- 화면 그리기 ----------
  function videoFor(seat) {
    var v = videos[seat];
    if (!v) {
      v = document.createElement('video');
      v.autoplay = true; v.muted = true; v.playsInline = true;
      videos[seat] = v;
    }
    var s = seats[seat];
    if (s && s.stream && v.srcObject !== s.stream) v.srcObject = s.stream;
    return v;
  }
  function playAll() {
    Object.keys(videos).forEach(function (k) {
      var v = videos[k];
      if (v.isConnected && v.srcObject && v.paused) { var p = v.play(); if (p && p.catch) p.catch(C.noop); }
    });
  }
  function strip(seat) {
    var on = isOn(seat);
    var st = h('div', 'strip mono');
    st.appendChild(h('span', null, C.pad2(seat)));
    st.appendChild(h('span', null, isFlag(seat) ? '주의' : on ? '사용중' : '빈자리'));
    var tm = h('span', 'tm', on ? C.fmt(Date.now() - seats[seat].since) : '');
    if (on) tm.dataset.since = seats[seat].since;
    st.appendChild(tm);
    return st;
  }
  function screenBox(seat, cls) {
    var box = h('div', 'scr' + (cls ? ' ' + cls : ''));
    if (isOn(seat) && seats[seat].stream) box.appendChild(videoFor(seat));
    else box.appendChild(h('div', 'empty', isOn(seat) ? '화면 준비 중' : '- 빈자리 -'));
    return box;
  }
  function tile(seat) {
    var on = isOn(seat);
    var el = h('button', 'tile' + (on ? '' : ' off') + (isFlag(seat) ? ' flag' : ''));
    el.type = 'button'; el.dataset.seat = seat;
    el.setAttribute('aria-label', seat + '번 좌석 ' + (on ? '크게 보기' : '빈자리'));
    el.appendChild(strip(seat));
    el.appendChild(screenBox(seat));
    el.addEventListener('click', function () { if (isOn(seat)) { S.mode = 'one'; S.sel = seat; render(); } });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); toggleFlag(seat); });
    return el;
  }
  function gridShape(n) {
    var cols = n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : n <= 20 ? 5 : n <= 30 ? 6 : n <= 35 ? 7 : 8;
    return { cols: cols, rows: Math.ceil(n / cols) };
  }
  function seatList(kind) {
    var side = h('aside', 'side');
    side.appendChild(h('div', 'hd', kind === 'four' ? '4석 고르기' : '좌석 목록'));
    if (kind === 'four') side.appendChild(h('div', 'note', '◀ ▶ 로 4석씩 넘겨요. 좌석을 누르면 가장 먼저 고른 칸과 바뀌어요.'));
    var list = h('div', 'list');
    for (var i = 1; i <= S.count; i++) (function (n) {
      var on = isOn(n);
      var picked = kind === 'four' ? S.picks.indexOf(n) >= 0 : n === S.sel;
      var r = h('button', 'row mono' + (picked ? ' on' : on ? '' : ' off') + (isFlag(n) ? ' flag' : ''));
      r.type = 'button'; r.dataset.seat = n; r.setAttribute('aria-pressed', picked ? 'true' : 'false');
      r.appendChild(h('b', null, C.pad2(n) + '번'));
      r.appendChild(h('span', null, isFlag(n) ? '주의' : picked ? '보는 중' : on ? '사용중' : '빈자리'));
      r.addEventListener('click', function () {
        if (kind === 'four') { if (!picked) { S.picks = S.picks.slice(S.picks.length >= 4 ? 1 : 0).concat([n]); render(); } }
        else { S.sel = n; render(); }
      });
      list.appendChild(r);
    })(i);
    side.appendChild(list);
    return side;
  }

  function viewAll(stage) {
    var g = gridShape(S.count);
    var grid = h('div', 'grid');
    grid.style.gridTemplateColumns = 'repeat(' + g.cols + ', minmax(0, 1fr))';
    grid.style.gridTemplateRows = 'repeat(' + g.rows + ', minmax(0, 1fr))';
    for (var i = 1; i <= S.count; i++) grid.appendChild(tile(i));
    stage.appendChild(grid);
  }
  function viewFour(stage) {
    var wrap = h('div', 'split');
    var quad = h('section', 'quad');
    S.picks.forEach(function (n) { quad.appendChild(tile(n)); });
    wrap.appendChild(quad);
    wrap.appendChild(seatList('four'));
    stage.appendChild(wrap);
  }
  function viewOne(stage) {
    var seat = S.sel, on = isOn(seat);
    if (S.strokesSeat !== seat) { S.strokes = []; S.strokesSeat = seat; }
    var wrap = h('div', 'split');
    var big = h('section', 'bigp');
    var bar = h('div', 'bar mono');
    bar.appendChild(h('span', 'no', C.pad2(seat) + '번 좌석'));
    bar.appendChild(h('span', on ? 'live' : '', on ? '● 실시간' : '빈자리'));
    if (on) { var tm = h('span', 'tm', '사용 ' + C.fmt(Date.now() - seats[seat].since)); tm.dataset.since = seats[seat].since; tm.dataset.pre = '사용 '; bar.appendChild(tm); }
    bar.appendChild(h('span', 'sp'));
    if (on) { var fb = h('button', 'btn' + (isFlag(seat) ? ' r' : ''), isFlag(seat) ? '주의 풀기' : '주의 주기'); fb.type = 'button'; fb.id = 'btnFlag'; fb.setAttribute('aria-pressed', isFlag(seat) ? 'true' : 'false'); fb.addEventListener('click', function () { toggleFlag(seat); }); bar.appendChild(fb); }
    if (on) { var kb = h('button', 'btn', '내보내기'); kb.type = 'button'; kb.id = 'btnKick'; kb.addEventListener('click', function () { kick(seat); }); bar.appendChild(kb); }
    big.appendChild(bar);

    var tools = h('div', 'tools');
    var pen = h('button', 'btn' + (S.pen ? ' r' : ''), S.pen ? '펜 켜짐' : '펜');
    pen.type = 'button'; pen.id = 'btnPen'; pen.setAttribute('aria-pressed', S.pen ? 'true' : 'false');
    pen.addEventListener('click', function () { S.pen = !S.pen; S.drawing = false; render(); });
    tools.appendChild(pen);
    COLORS.forEach(function (c) {
      var sw = h('button', 'sw'); sw.type = 'button'; sw.style.background = c[1];
      sw.setAttribute('aria-label', c[0] + ' 펜'); sw.setAttribute('aria-pressed', S.color === c[1] ? 'true' : 'false');
      sw.dataset.color = c[1];
      sw.addEventListener('click', function () { S.color = c[1]; S.pen = true; render(); });
      tools.appendChild(sw);
    });
    var hl = h('button', 'btn' + (S.hl ? ' y' : ''), S.hl ? '형광펜 켜짐' : '형광펜');
    hl.type = 'button'; hl.id = 'btnHl'; hl.setAttribute('aria-pressed', S.hl ? 'true' : 'false');
    hl.addEventListener('click', function () { S.hl = !S.hl; if (S.hl) S.pen = true; render(); });
    tools.appendChild(hl);
    var un = h('button', 'btn', '한 획 지우기'); un.type = 'button'; un.id = 'btnUndo';
    un.addEventListener('click', function () { S.strokes.pop(); drawInk(); });
    tools.appendChild(un);
    var cl = h('button', 'btn', '모두 지우기'); cl.type = 'button'; cl.id = 'btnClear';
    cl.addEventListener('click', function () { S.strokes = []; drawInk(); });
    tools.appendChild(cl);
    if (S.pen) tools.appendChild(h('span', 'hint', '선생님 화면에만 보여요.'));
    big.appendChild(tools);

    var box = screenBox(seat, 'bigscr');
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ink'); svg.setAttribute('id', 'ink');
    svg.setAttribute('viewBox', '0 0 1000 1000'); svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    box.appendChild(svg);
    if (S.pen) {
      var cap = h('div', 'cap'); cap.id = 'cap';
      var pt = function (e) {
        var r = cap.getBoundingClientRect();
        return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round((e.clientY - r.top) / r.height * 1000)];
      };
      cap.addEventListener('pointerdown', function (e) {
        e.preventDefault(); S.drawing = true;
        try { cap.setPointerCapture(e.pointerId); } catch (_) {}
        var p = pt(e);
        S.strokes.push({ c: S.color, hl: S.hl, pts: [p, p] });
        drawInk();
      });
      cap.addEventListener('pointermove', function (e) {
        if (!S.drawing || !S.strokes.length) return;
        S.strokes[S.strokes.length - 1].pts.push(pt(e));
        drawInk();
      });
      var end = function () { S.drawing = false; };
      cap.addEventListener('pointerup', end); cap.addEventListener('pointercancel', end);
      box.appendChild(cap);
    }
    big.appendChild(box);
    wrap.appendChild(big);
    wrap.appendChild(seatList('one'));
    stage.appendChild(wrap);
    drawInk();
  }
  function drawInk() {
    var svg = $('ink'); if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    S.strokes.forEach(function (st) {
      var pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      pl.setAttribute('points', st.pts.map(function (p) { return p[0] + ',' + p[1]; }).join(' '));
      pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', st.c);
      pl.setAttribute('stroke-width', st.hl ? 28 : 5);
      pl.setAttribute('stroke-opacity', st.hl ? 0.4 : 1);
      pl.setAttribute('stroke-linecap', st.hl ? 'butt' : 'round'); pl.setAttribute('stroke-linejoin', 'round');
      pl.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.appendChild(pl);
    });
  }

  function fourPage() {
    var lo = Math.min.apply(null, S.picks), hi = Math.max.apply(null, S.picks);
    var run = S.picks.length && (lo - 1) % 4 === 0 && hi - lo === S.picks.length - 1;
    return { lo: lo, hi: hi, run: run };
  }
  function render() {
    if (!S.code) return;
    var on = onList();
    $('hCode').textContent = S.code;
    $('hOn').textContent = on.length; $('hTotal').textContent = S.count;
    $('fOn').textContent = on.length; $('fOff').textContent = S.count - on.length;
    if (S.sel > S.count) S.sel = 1;
    var sig = on.join(',');
    if (sig !== S.liveSig) {
      S.liveSig = sig;
      var lv = {}; on.forEach(function (n) { lv[n] = true; });
      (on.length ? B.set('live/' + S.code, lv) : B.remove('live/' + S.code)).catch(C.noop);
    }
    S.picks = S.picks.filter(function (n) { return n <= S.count; });
    if (!S.picks.length) S.picks = [1];
    Array.prototype.forEach.call(document.querySelectorAll('.seg .btn'), function (b) {
      var a = b.dataset.mode === S.mode;
      b.setAttribute('aria-pressed', a ? 'true' : 'false');
      b.classList.toggle('y', a);
    });
    $('nav').hidden = S.mode === 'all';
    if (S.mode === 'four') { var fp = fourPage(); $('navLabel').textContent = fp.run ? C.pad2(fp.lo) + '~' + C.pad2(fp.hi) + '번' : '골라 보기'; }
    else if (S.mode === 'one') $('navLabel').textContent = C.pad2(S.sel) + '번';
    var ab = $('btnAuto');
    ab.textContent = S.auto ? '자동 ' + S.auto + '초' : '자동 끔';
    ab.classList.toggle('g', !!S.auto);
    $('notice').className = S.note ? 'warn' : '';
    $('notice').textContent = S.note ? S.note : on.length ? '화면 공유 중에는 공유 창을 닫지 마세요.' : '학생은 반코드와 번호를 넣고 들어와요. [반코드 띄우기]를 눌러 보여 주세요.';
    var stage = $('stage');
    while (stage.firstChild) stage.removeChild(stage.firstChild);
    if (S.mode === 'all') viewAll(stage); else if (S.mode === 'four') viewFour(stage); else viewOne(stage);
    playAll();
    sendAllQ();
    if (!$('ovCode').hidden) renderCode();
  }

  // ---------- 넘기기 ----------
  function step(d) {
    if (S.mode === 'one') {
      var on = onList();
      if (on.length) {
        var k = on.indexOf(S.sel);
        if (k >= 0) S.sel = on[(k + d + on.length) % on.length];
        else if (d > 0) { var up = on.filter(function (n) { return n > S.sel; }); S.sel = up.length ? up[0] : on[0]; }
        else { var dn = on.filter(function (n) { return n < S.sel; }); S.sel = dn.length ? dn[dn.length - 1] : on[on.length - 1]; }
      } else S.sel = ((S.sel - 1 + d + S.count) % S.count) + 1;
    } else if (S.mode === 'four') {
      var pages = Math.ceil(S.count / 4);
      var cur = Math.floor((S.picks[0] - 1) / 4);
      var nx = (cur + d + pages) % pages;
      S.picks = [1, 2, 3, 4].map(function (j) { return nx * 4 + j; }).filter(function (n) { return n <= S.count; });
    }
    render();
  }
  function tick() {
    var now = Date.now();
    Array.prototype.forEach.call(document.querySelectorAll('[data-since]'), function (e) {
      e.textContent = (e.dataset.pre || '') + C.fmt(now - Number(e.dataset.since));
    });
    $('fTime').textContent = C.fmt(now - S.t0);
    if (S.code && S.auto && S.mode !== 'all' && !S.pen && $('ovCode').hidden && $('ovMenu').hidden && $('ovSend').hidden) {
      if (++S.autoC >= S.auto) { S.autoC = 0; step(1); }
    }
  }

  // ---------- 반코드 화면 · 메뉴 ----------
  function renderCode() {
    var base = new URL('./', location.href).href;
    $('ovUrl').textContent = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
    var dg = $('ovDigits'); while (dg.firstChild) dg.removeChild(dg.firstChild);
    S.code.split('').forEach(function (d) { dg.appendChild(h('div', null, d)); });
    var qr = window.qrcode(0, 'M'); qr.addData(base + '?c=' + S.code); qr.make();
    $('ovQr').innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
    var on = onList();
    $('ovOn').textContent = on.length; $('ovTotal').textContent = S.count;
    var ch = $('ovChips'); while (ch.firstChild) ch.removeChild(ch.firstChild);
    for (var i = 1; i <= S.count; i++) ch.appendChild(h('div', 'chip' + (isOn(i) ? ' on' : ''), C.pad2(i)));
  }
  function openMenu() {
    $('inCount2').value = S.count; $('menuMsg').textContent = ''; $('menuMsg').className = 'msg';
    S.confirmNew = false; $('btnNewCode').textContent = '새 반코드 받기';
    showSound();
    $('verLabel').textContent = '화면첵! ' + window.SC_VERSION + ' 베타 · 음악적체육인';
    $('ovMenu').hidden = false;
  }
  // 주의를 주거나 페이지를 보낼 때 학생 기기에서 소리를 낼지. 기본은 끔.
  function showSound() {
    var b = $('btnSound');
    b.textContent = '학생 알림 소리: ' + (S.sound ? '켬' : '끔');
    b.setAttribute('aria-pressed', S.sound ? 'true' : 'false');
    b.classList.toggle('g', S.sound);
  }
  function saveCount() {
    var n = clampCount($('inCount2').value); $('inCount2').value = n;
    B.update('rooms/' + S.code, { count: n }).then(function () {
      for (var i = n + 1; i <= 40; i++) if (seats[i]) kick(i);
      S.count = n; $('menuMsg').className = 'msg ok'; $('menuMsg').textContent = '인원을 ' + n + '명으로 바꿨어요.';
      render();
    }).catch(function () { $('menuMsg').className = 'msg'; $('menuMsg').textContent = '저장하지 못했어요. 다시 눌러 주세요.'; });
  }
  function newCode() {
    if (!S.confirmNew) { S.confirmNew = true; $('btnNewCode').textContent = '한 번 더 누르면 모두 내보내고 새 반코드를 받아요'; return; }
    S.confirmNew = false;
    var old = S.code, count = S.count;
    Object.keys(seats).forEach(function (k) { kick(parseInt(k, 10)); });
    if (offSignal) { offSignal(); offSignal = null; }
    B.remove('live/' + old).catch(C.noop);
    B.remove('signal/' + old).catch(C.noop)
      .then(function () { return B.remove('rooms/' + old).catch(C.noop); })
      .then(function () { return createRoom(count, $('menuMsg')); })
      .then(function () { $('ovMenu').hidden = true; })
      .catch(C.noop);
  }
  // ---------- 페이지 보내기 ----------
  function cleanUrl(v) {
    v = String(v || '').trim();
    if (!v) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
    try { var u = new URL(v); return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.indexOf('.') > 0 ? u.href : ''; } catch (_) { return ''; }
  }
  function openSend() {
    try { if (!$('inUrl').value) $('inUrl').value = localStorage.getItem('scUrl') || ''; } catch (_) {}
    $('sendMsg').textContent = ''; $('sendMsg').className = 'msg';
    $('btnSendAll').textContent = '모두에게 보내기 (' + onList().length + '명)';
    var one = S.mode === 'one' && isOn(S.sel);
    $('btnSendOne').hidden = !one;
    if (one) $('btnSendOne').textContent = C.pad2(S.sel) + '번에게만 보내기';
    $('ovSend').hidden = false;
  }
  function showSent() {
    var m = $('sendMsg'); m.className = 'msg ok';
    m.textContent = S.sent.ok + '명에게 열렸어요.' + (S.sent.blocked ? ' ' + S.sent.blocked + '명은 팝업이 막혀서 [페이지 열기] 단추를 눌러야 해요.' : '');
  }
  function sendPage(list) {
    var url = cleanUrl($('inUrl').value), m = $('sendMsg');
    if (!url) { m.className = 'msg'; m.textContent = '주소를 다시 확인해 주세요.'; return; }
    try { localStorage.setItem('scUrl', url); } catch (_) {}
    S.sent = { ok: 0, blocked: 0 };
    var n = 0;
    list.forEach(function (seat) {
      var s = seats[seat];
      try { if (s && s.dc && s.dc.readyState === 'open') { s.dc.send(JSON.stringify({ t: 'open', url: url, snd: S.sound })); n++; } } catch (_) {}
    });
    m.className = n ? 'msg ok' : 'msg';
    m.textContent = n ? n + '명에게 보냈어요.' : '들어온 학생이 없어요.';
  }

  function bindStepper(minus, plus, input) {
    $(minus).addEventListener('click', function () { $(input).value = clampCount(Number($(input).value) - 1); });
    $(plus).addEventListener('click', function () { $(input).value = clampCount(Number($(input).value) + 1); });
  }

  function boot() {
    B.init();
    B.onAuth(function (u) {
      if (u && !u.anon) { if (!S.user || S.user.uid !== u.uid) { S.user = u; afterLogin(); } }
      else { S.user = null; closeAll(); if (offSignal) { offSignal(); offSignal = null; } S.code = null; show('vLogin'); }
    });
    $('btnLogin').addEventListener('click', function () {
      $('loginMsg').textContent = '';
      B.signInGoogle().catch(function (e) {
        $('loginMsg').textContent = /popup/i.test(String(e && e.code)) ? '로그인 창이 막혔어요. 팝업을 허용하고 다시 눌러 주세요.' : '로그인하지 못했어요. 다시 눌러 주세요.';
      });
    });
    bindStepper('btnMinus', 'btnPlus', 'inCount');
    bindStepper('btnMinus2', 'btnPlus2', 'inCount2');
    $('btnCreate').addEventListener('click', function () {
      var n = clampCount($('inCount').value); $('inCount').value = n; $('setupMsg').textContent = '';
      $('btnCreate').disabled = true;
      createRoom(n, $('setupMsg')).catch(C.noop).then(function () { $('btnCreate').disabled = false; });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.seg .btn'), function (b) {
      b.addEventListener('click', function () { S.mode = b.dataset.mode; S.autoC = 0; render(); });
    });
    $('btnHome').addEventListener('click', function () { $('ovCode').hidden = true; $('ovMenu').hidden = true; $('ovSend').hidden = true; S.mode = 'all'; S.autoC = 0; render(); });
    $('btnPrev').addEventListener('click', function () { S.autoC = 0; step(-1); });
    $('btnNext').addEventListener('click', function () { S.autoC = 0; step(1); });
    $('btnAuto').addEventListener('click', function () { S.auto = (S.auto + 1) % 4; S.autoC = 0; render(); });
    $('btnCode').addEventListener('click', function () { $('ovCode').hidden = false; renderCode(); });
    $('btnCodeClose').addEventListener('click', function () { $('ovCode').hidden = true; });
    $('btnSend').addEventListener('click', openSend);
    $('btnSendClose').addEventListener('click', function () { $('ovSend').hidden = true; });
    $('btnSendAll').addEventListener('click', function () { sendPage(onList()); });
    $('btnSendOne').addEventListener('click', function () { sendPage([S.sel]); });
    $('inUrl').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); sendPage(onList()); } });
    $('btnMenu').addEventListener('click', openMenu);
    $('btnMenuClose').addEventListener('click', function () { $('ovMenu').hidden = true; });
    try { S.sound = localStorage.getItem('scSound') === '1'; } catch (_) {}
    $('btnSound').addEventListener('click', function () { S.sound = !S.sound; try { localStorage.setItem('scSound', S.sound ? '1' : '0'); } catch (_) {} showSound(); });
    $('btnSaveCount').addEventListener('click', saveCount);
    $('btnNewCode').addEventListener('click', newCode);
    $('btnLogout').addEventListener('click', function () { $('ovMenu').hidden = true; B.signOut(); });
    document.addEventListener('keydown', function (e) {
      if (!S.code || $('vMain').hidden) return;
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT') return;
      var m = e.key === 'F1' ? 'one' : e.key === 'F2' ? 'four' : e.key === 'F3' ? 'all' : null;
      if (m) { e.preventDefault(); S.mode = m; S.autoC = 0; render(); return; }
      if (e.key === 'Escape') { $('ovCode').hidden = true; $('ovMenu').hidden = true; $('ovSend').hidden = true; return; }
      if (S.mode !== 'all' && !S.pen) {
        if (e.key === 'ArrowLeft') { S.autoC = 0; step(-1); } else if (e.key === 'ArrowRight') { S.autoC = 0; step(1); }
      }
    });
    window.addEventListener('pagehide', closeAll);
    setInterval(tick, 1000);
    window.__teacher = { S: S, seats: seats };
  }
  boot();
})();
