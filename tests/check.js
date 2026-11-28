// 1단계 검사(코드 검사): 문법, 단추·칸 이름 짝, 파일 유무, 판 번호 일치
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
let bad = 0;
const fail = (m) => { bad++; console.log('  걸림: ' + m); };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

for (const f of ['js/config.js', 'js/common.js', 'js/backend.js', 'js/student.js', 'js/teacher.js', 'tests/mock-backend.js', 'tests/run.js']) {
  try { cp.execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); }
  catch (e) { fail('문법 오류 ' + f + '\n' + e.stderr); }
}
const ver = (read('js/config.js').match(/SC_VERSION\s*=\s*'([^']+)'/) || [])[1];
if (!ver) fail('config.js에 판 번호가 없음');
for (const [html, js] of [['index.html', 'js/student.js'], ['teacher.html', 'js/teacher.js']]) {
  const H = read(html), J = read(js);
  const ids = new Set([...H.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const made = new Set([...J.matchAll(/\.id\s*=\s*'([^']+)'|setAttribute\('id',\s*'([^']+)'\)/g)].map((m) => m[1] || m[2]));
  for (const m of J.matchAll(/\$\('([^']+)'\)/g)) if (!ids.has(m[1]) && !made.has(m[1])) fail(js + ' 가 찾는 #' + m[1] + ' 이 ' + html + ' 에 없음');
  for (const m of J.matchAll(/bindStepper\('([^']+)',\s*'([^']+)',\s*'([^']+)'\)/g)) for (const id of m.slice(1, 4)) if (!ids.has(id)) fail(html + ' 에 #' + id + ' 없음');
  for (const m of H.matchAll(/(?:src|href)="([^"#]+?)(?:\?v=([^"]+))?"/g)) {
    const f = m[1];
    if (/^https?:|^\.\/$|^mailto:/.test(f)) continue;
    if (!fs.existsSync(path.join(root, f))) fail(html + ' 가 부르는 ' + f + ' 파일이 없음');
    if (m[2] && m[2] !== ver) fail(html + ' 의 ' + f + ' 판 번호 ' + m[2] + ' ≠ ' + ver);
  }
}
const man = JSON.parse(read('manifest.webmanifest'));
for (const i of man.icons) if (!fs.existsSync(path.join(root, i.src))) fail('manifest 아이콘 없음 ' + i.src);
console.log(bad ? '코드 검사 실패: ' + bad + '건' : '코드 검사 통과 (판 ' + ver + ')');
process.exit(bad ? 1 : 0);
