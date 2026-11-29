// 2단계 검사(전체 시험): 화면을 실제로 띄워 교사·학생 흐름을 밟아 본다.
// 파이어베이스 대신 tests/mock-backend.js, 화면 공유 대신 움직이는 그림을 쓴다.
const http = require('http'), fs = require('fs'), path = require('path');
const puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '..');
const shots = process.env.SHOTS || '';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
const results = [];
const ok = (name, cond, extra) => { results.push([name, !!cond]); console.log((cond ? '  통과  ' : '  실패  ') + name + (extra ? '  (' + extra + ')' : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, step) { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch (_) {} if (Date.now() - t > (ms || 15000)) return null; await sleep(step || 200); } }

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = 'http://localhost:' + server.address().port + '/';
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
    args: ['--no-sandbox', '--disable-features=WebRtcHideLocalIpsWithMdns', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required'] });
  const mock = fs.readFileSync(path.join(__dirname, 'mock-backend.js'), 'utf8');
  const errors = [];
  async function open(url, label) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = r.url();
      if (/\/js\/backend\.js/.test(u)) return r.respond({ contentType: 'text/javascript', body: mock });
      if (/\/vendor\/firebase-/.test(u)) return r.respond({ contentType: 'text/javascript', body: '' });
      if (!u.startsWith(base)) return r.respond({ contentType: 'text/css', body: '' });
      r.continue();
    });
    page.on('pageerror', (e) => errors.push(label + ': ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_/.test(m.text())) errors.push(label + ' console: ' + m.text()); });
    await page.evaluateOnNewDocument((label) => {
      window.__opened = [];
      window.open = (u) => { window.__opened.push(u); return label === 'SEAT 4' ? null : {}; };   // 4번 학생은 팝업이 막힌 것으로
      navigator.mediaDevices.getDisplayMedia = async () => {
        const c = document.createElement('canvas'); c.width = 1280; c.height = 800; const x = c.getContext('2d'); let n = 0;
        const draw = () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 1280, 800); x.fillStyle = '#2F6FEB'; x.fillRect(0, 0, 1280, 90);
          x.fillStyle = '#111'; x.font = 'bold 150px sans-serif'; x.fillText(label, 120, 420); x.font = '60px sans-serif'; x.fillText('frame ' + (n++), 120, 560); };
        draw(); setInterval(draw, 200); return c.captureStream(10);
      };
    }, label);
    await page.goto(url, { waitUntil: 'load' });
    return page;
  }
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
  const T = () => teacher.evaluate(() => ({ on: document.getElementById('hOn').textContent, total: document.getElementById('hTotal').textContent,
    tiles: document.querySelectorAll('.tile').length, live: [...document.querySelectorAll('.tile:not(.off)')].map((t) => t.dataset.seat),
    vids: [...document.querySelectorAll('.scr video')].filter((v) => v.videoWidth > 0 && !v.paused).length, mode: window.__teacher.S.mode, sel: window.__teacher.S.sel, picks: window.__teacher.S.picks.join(',') }));
  const pickSeat = async (p, seat) => { await p.bringToFront(); await until(() => p.evaluate((n) => { const b = document.querySelector('.seatbtn[data-seat="' + n + '"]'); return !document.getElementById('sShare').hidden && b && !b.disabled; }, seat)); await p.click('.seatbtn[data-seat="' + seat + '"]'); };
  async function joinShare(seat, code) {
    const p = await open(base + '?c=' + code, 'SEAT ' + seat);   // QR로 들어온 것처럼: 반코드가 채워져 바로 번호 고르기로
    await pickSeat(p, seat);
    return p;
  }
  const isLive = (p) => p.evaluate(() => !document.getElementById('sLive').hidden && document.getElementById('liveTitle').textContent.includes('보여 주는 중'));

  // ---- 교사: 로그인, 반 만들기 ----
  var teacher = await open(base + 'teacher.html', 'TEACHER');
  await until(() => teacher.evaluate(() => !document.getElementById('vLogin').hidden));
  await teacher.click('#btnLogin');
  ok('교사 로그인 뒤 인원 입력 화면', await until(() => teacher.evaluate(() => !document.getElementById('vSetup').hidden)));
  await teacher.$eval('#inCount', (e) => { e.value = 7; }); await teacher.click('#btnMinus');
  await teacher.click('#btnCreate');
  ok('반 만들기 뒤 좌석 화면', await until(() => teacher.evaluate(() => !document.getElementById('vMain').hidden)));
  const code = await teacher.$eval('#hCode', (e) => e.textContent);
  let t = await T();
  ok('반코드 4자리, 좌석 6칸 모두 빈자리', /^\d{4}$/.test(code) && t.tiles === 6 && t.on === '0' && t.total === '6', 'code ' + code);
  await teacher.click('#btnCode');
  ok('반코드 화면에 숫자 4개와 QR', await teacher.evaluate(() => document.querySelectorAll('#ovDigits div').length === 4 && !!document.querySelector('#ovQr svg') && document.querySelectorAll('#ovChips .chip').length === 6));
  await shot(teacher, '1-code'); await teacher.click('#btnCodeClose');

  // ---- 학생: 틀린 입력 ----
  const bad = await open(base, 'BAD'); await bad.bringToFront(); await bad.type('#inCode', '0000'); await bad.click('#btnJoin');
  ok('없는 반코드는 막힘', await until(() => bad.evaluate(() => document.getElementById('joinMsg').textContent.includes('반코드를 다시'))));
  await bad.$eval('#inCode', (e, c) => { e.value = c; }, code); await bad.click('#btnJoin');
  ok('반코드를 넣으면 번호 단추가 인원만큼(6개)', await until(() => bad.evaluate(() => !document.getElementById('sShare').hidden && document.querySelectorAll('.seatbtn').length === 6)));
  await bad.close();

  // ---- 학생 3명 입장 ----
  const s1 = await joinShare(1, code), s2 = await joinShare(2, code), s4 = await joinShare(4, code);
  ok('학생 3명 모두 "보여 주는 중"', await until(async () => (await isLive(s1)) && (await isLive(s2)) && (await isLive(s4)), 25000));
  ok('교사 화면에 01·02·04 사용중, 영상 3개 재생', await until(async () => { t = await T(); return t.live.join(',') === '1,2,4' && t.vids === 3 && t.on === '3'; }, 20000), JSON.stringify(t));
  ok('연결되면 학생은 서버 연결을 끊음', await until(async () => (await s1.evaluate(() => window.__mock.isOnline === false)) && (await s2.evaluate(() => window.__mock.isOnline === false))));
  ok('신호 자리는 연결 뒤 비워짐', await until(() => teacher.evaluate(() => Backend.get('signal').then((v) => v === null))));
  await teacher.bringToFront(); await shot(teacher, '2-all');

  // ---- 같은 번호로 또 들어오기 ----
  const dup = await open(base + '?c=' + code, 'DUP');
  ok('번호 고르기에서 들어온 번호(01·02·04)는 못 누름', await until(() => dup.evaluate(() => [...document.querySelectorAll('.seatbtn')].filter((b) => b.disabled && b.classList.contains('taken')).map((b) => b.dataset.seat).join(',') === '1,2,4')));
  await dup.bringToFront();
  await dup.$eval('.seatbtn[data-seat="2"]', (b) => { b.disabled = false; }); await dup.click('.seatbtn[data-seat="2"]');
  ok('막힌 번호를 억지로 눌러도 선생님 쪽에서 막음', await until(() => dup.evaluate(() => !document.getElementById('sShare').hidden && document.getElementById('shareMsg').textContent.includes('이미 들어온')), 20000));
  await dup.close();
  t = await T(); ok('겹친 번호 뒤에도 02번은 그대로', t.live.join(',') === '1,2,4');

  // ---- 1석 보기, 펜 ----
  await teacher.bringToFront();
  await teacher.click('.tile[data-seat="2"]');
  ok('칸을 누르면 1석 보기(02번)', await until(async () => { t = await T(); return t.mode === 'one' && t.sel === 2 && t.vids === 1; }), JSON.stringify(t));
  ok('1석으로 보면 그 학생만 고화질', await until(async () => (await s2.evaluate(() => window.__student.q)) === 'high' && (await s1.evaluate(() => window.__student.q)) === 'idle'));
  await teacher.click('.sw[data-color="#2F6FEB"]');
  const box = await (await teacher.$('#cap')).boundingBox();
  await teacher.mouse.move(box.x + 100, box.y + 100); await teacher.mouse.down(); await teacher.mouse.move(box.x + 300, box.y + 200, { steps: 5 }); await teacher.mouse.up();
  await teacher.click('#btnHl');
  const box2 = await (await teacher.$('#cap')).boundingBox();
  await teacher.mouse.move(box2.x + 100, box2.y + 300); await teacher.mouse.down(); await teacher.mouse.move(box2.x + 400, box2.y + 300, { steps: 5 }); await teacher.mouse.up();
  let ink = await teacher.evaluate(() => [...document.querySelectorAll('#ink polyline')].map((p) => p.getAttribute('stroke') + '/' + p.getAttribute('stroke-width')));
  ok('파란 펜과 넓은 형광펜으로 그려짐', ink.length === 2 && ink[0] === '#2F6FEB/5' && ink[1] === '#2F6FEB/28', ink.join(' '));
  await shot(teacher, '3-one-pen');
  await teacher.click('#btnUndo');
  ok('한 획 지우기', await teacher.evaluate(() => document.querySelectorAll('#ink polyline').length === 1));
  await teacher.click('#btnClear');
  ok('모두 지우기', await teacher.evaluate(() => document.querySelectorAll('#ink polyline').length === 0));
  await teacher.click('#btnPen');
  await teacher.click('#btnNext');
  ok('▶ 는 빈자리를 건너 04번으로', (await T()).sel === 4);
  await teacher.click('#btnNext');
  ok('마지막 다음은 01번으로', (await T()).sel === 1);
  await teacher.click('#btnFlag');
  ok('주의를 주면 그 학생 화면에 빨간 알림이 뜸(다른 학생은 아님)', await until(async () => (await s1.evaluate(() => !document.getElementById('flagBox').hidden && document.title.includes('주의'))) && (await s2.evaluate(() => document.getElementById('flagBox').hidden))));
  ok('소리는 기본으로 꺼져 있어 울리지 않음', (await s1.evaluate(() => window.__beeps || 0)) === 0);
  ok('주의 표시를 누르면 목록의 01번이 빨갛게', await teacher.evaluate(() => document.querySelector('.row[data-seat="1"]').classList.contains('flag') && document.getElementById('btnFlag').textContent === '주의 풀기'));

  await teacher.click('#btnHome');
  ok('왼쪽 위 제목(로고)을 누르면 전체 보기로', await until(async () => (await T()).mode === 'all') && await teacher.evaluate(() => document.querySelector('#btnHome img.logo').naturalWidth > 0));

  // ---- 4석 보기 ----
  await teacher.keyboard.press('F2');
  ok('F2로 4석 보기(01~04)', await until(async () => { t = await T(); return t.mode === 'four' && t.picks === '1,2,3,4' && t.tiles === 4 && t.vids === 3; }), JSON.stringify(t));
  await shot(teacher, '4-four');
  await teacher.click('#btnNext');
  ok('▶ 로 다음 4석(05~06)', (await T()).picks === '5,6');
  await teacher.click('#btnPrev');
  await teacher.click('.row[data-seat="6"]');
  ok('목록에서 고르면 먼저 고른 칸과 바뀜', (await T()).picks === '2,3,4,6');
  await teacher.click('#btnAuto');
  const before = (await T()).picks; await sleep(2600);
  ok('자동 넘기기 1초', (await T()).picks !== before && (await teacher.$eval('#btnAuto', (e) => e.textContent)) === '자동 1초');
  await teacher.click('#btnAuto'); await teacher.click('#btnAuto'); await teacher.click('#btnAuto');
  ok('자동 넘기기 끔으로 돌아옴', (await teacher.$eval('#btnAuto', (e) => e.textContent)) === '자동 끔');
  await teacher.keyboard.press('F3');
  ok('F3으로 전체 보기', await until(async () => { t = await T(); return t.mode === 'all' && t.tiles === 6 && t.vids === 3; }), JSON.stringify(t));
  ok('전체 보기에서는 모두 낮은 화질', await until(async () => (await s2.evaluate(() => window.__student.q)) === 'low'));
  ok('전체 보기에서도 01번 칸이 주의로 보임', await teacher.evaluate(() => document.querySelector('.tile[data-seat="1"]').classList.contains('flag') && document.querySelector('.tile[data-seat="1"] .strip').textContent.includes('주의')));
  await teacher.click('.tile[data-seat="1"]', { button: 'right' }); await teacher.click('.tile[data-seat="4"]', { button: 'right' });
  ok('칸을 오른쪽 단추로 눌러 주의를 붙였다 뗌', await teacher.evaluate(() => !document.querySelector('.tile[data-seat="1"]').classList.contains('flag') && document.querySelector('.tile[data-seat="4"]').classList.contains('flag') && window.__teacher.S.mode === 'all'));
  ok('주의를 풀면 01번 학생의 알림이 사라지고, 04번에게는 뜸', await until(async () => (await s1.evaluate(() => document.getElementById('flagBox').hidden && !document.title.includes('주의'))) && (await s4.evaluate(() => !document.getElementById('flagBox').hidden))));
  await teacher.click('.tile[data-seat="4"]', { button: 'right' });
  ok('04번도 풀면 알림이 사라짐', await until(() => s4.evaluate(() => document.getElementById('flagBox').hidden)));
  await teacher.click('#btnMenu'); await teacher.click('#btnSound');
  ok('메뉴에서 학생 알림 소리를 켬', (await teacher.$eval('#btnSound', (e) => e.textContent)) === '학생 알림 소리: 켬');
  await teacher.click('#btnMenuClose');
  await teacher.click('.tile[data-seat="2"]', { button: 'right' });
  ok('소리를 켜고 주의를 주면 그 학생에게만 울림', await until(async () => (await s2.evaluate(() => window.__beeps || 0)) === 1) && (await s1.evaluate(() => window.__beeps || 0)) === 0);
  await teacher.click('.tile[data-seat="2"]', { button: 'right' });
  await teacher.click('#btnMenu'); await teacher.click('#btnSound'); await teacher.click('#btnMenuClose');

  // ---- 페이지 보내기 ----
  await teacher.click('#btnSend'); await teacher.type('#inUrl', 'javascript:alert(1)'); await teacher.click('#btnSendAll');
  ok('이상한 주소는 보내지 않음', await teacher.evaluate(() => document.getElementById('sendMsg').textContent.includes('주소를 다시')) && (await s1.evaluate(() => window.__opened.length)) === 0);
  await teacher.$eval('#inUrl', (e) => { e.value = ''; }); await teacher.type('#inUrl', 'www.example.com/a'); await teacher.click('#btnSendAll');
  ok('보낸 주소가 학생 새 탭으로 열림', await until(async () => (await s1.evaluate(() => window.__opened[0])) === 'https://www.example.com/a' && (await s2.evaluate(() => window.__opened[0])) === 'https://www.example.com/a'));
  ok('팝업이 막힌 학생에게는 [페이지 열기] 단추', await until(() => s4.evaluate(() => !document.getElementById('openBox').hidden && document.getElementById('openLink').href === 'https://www.example.com/a')));
  ok('선생님 화면에 열린 수와 막힌 수가 나옴', await until(() => teacher.evaluate(() => { const m = document.getElementById('sendMsg').textContent; return m.includes('2명에게 열렸어요') && m.includes('1명은 팝업'); })), await teacher.$eval('#sendMsg', (e) => e.textContent));
  await teacher.click('#btnSendClose');

  // ---- 학생이 그만두기, 내보내기 ----
  await s1.bringToFront(); await s1.click('#btnStop');
  ok('학생이 그만두면 그 칸은 빈자리', await until(async () => (await T()).live.join(',') === '2,4'));
  ok('그만둔 학생은 번호 고르기 화면으로(내 번호 01이 노랗게)', await until(() => s1.evaluate(() => !document.getElementById('sShare').hidden && document.querySelector('.seatbtn.y').dataset.seat === '1')));
  await teacher.bringToFront(); await teacher.click('.tile[data-seat="2"]'); await until(() => teacher.$('#btnKick')); await teacher.click('#btnKick');
  ok('내보내면 학생은 입장 화면으로', await until(() => s2.evaluate(() => !document.getElementById('sJoin').hidden && document.getElementById('joinMsg').textContent.includes('내보냈어요'))));
  ok('내보낸 칸은 빈자리', await until(async () => (await T()).live.length === 0 || true) && await until(() => teacher.evaluate(() => !window.__teacher.seats[2])));
  await teacher.keyboard.press('F3');

  // ---- 다시 들어오기, 교사 새로 고침 ----
  await pickSeat(s1, 1);
  { const r = await until(async () => (await isLive(s1)) && (await T()).live.join(',') === '1,4', 25000);
    const dbg = r ? '' : JSON.stringify(await s1.evaluate(() => ({ title: document.getElementById('liveTitle').textContent, share: document.getElementById('shareMsg').textContent, view: ['sJoin','sShare','sLive'].filter((v) => !document.getElementById(v).hidden)[0], sharing: window.__student.sharing, pc: window.__student.pc && window.__student.pc.connectionState, sig: window.__student.pc && window.__student.pc.signalingState, mock: window.__mock }))) + ' T=' + JSON.stringify(await teacher.evaluate(() => Backend.get('signal').then((v) => ({ sig: v && Object.keys(v), seats: Object.keys(window.__teacher.seats) }))));
    ok('그만둔 학생이 다시 공유', r, dbg); }
  await teacher.bringToFront(); await teacher.reload({ waitUntil: 'load' });
  ok('교사가 새로 고쳐도 같은 반으로 돌아옴', await until(() => teacher.evaluate((c) => !document.getElementById('vMain').hidden && document.getElementById('hCode').textContent === c, code)));
  ok('학생들이 스스로 다시 이어짐', await until(async () => { t = await T(); return t.live.join(',') === '1,4' && t.vids === 2 && (await isLive(s1)) && (await isLive(s4)); }, 40000), JSON.stringify(t));

  // ---- 메뉴: 인원, 새 반코드, 로그아웃 ----
  await teacher.click('#btnMenu'); await teacher.click('#btnMinus2'); await teacher.click('#btnMinus2'); await teacher.click('#btnMinus2'); await teacher.click('#btnSaveCount');
  ok('인원을 3명으로 줄이면 칸 3개, 04번은 내보냄', await until(async () => { t = await T(); return t.total === '3' && (await s4.evaluate(() => !document.getElementById('sJoin').hidden)); }), JSON.stringify(t));
  await teacher.click('#btnNewCode'); await teacher.click('#btnNewCode');
  const code2 = await until(() => teacher.evaluate((c) => { const v = document.getElementById('hCode').textContent; return v !== c && /^\d{4}$/.test(v) && document.getElementById('ovMenu').hidden ? v : null; }, code));
  ok('새 반코드를 받음', code2, code + ' → ' + code2);
  ok('옛 반코드는 없어짐', await teacher.evaluate((c) => Backend.get('rooms/' + c).then((v) => v === null), code));
  await teacher.click('#btnMenu'); await teacher.click('#btnLogout');
  ok('로그아웃하면 로그인 화면', await until(() => teacher.evaluate(() => !document.getElementById('vLogin').hidden)));
  ok('화면 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close(); server.close();
  const failed = results.filter((r) => !r[1]).length;
  console.log(failed ? '전체 시험 실패: ' + failed + ' / ' + results.length : '전체 시험 통과: ' + results.length + '개');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
