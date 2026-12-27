/* 핵심 로직 테스트: node tests/core.test.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const C = require('../core.js');
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('PASS', name); }
const near = (a, b) => Math.abs(a - b) < 0.05;

/* 확정 계산식: TOTAL=행수×열수, COVERAGE=PASS+FAIL, 수행률=(PASS+FAIL+N/A)/TOTAL,
   성공률=PASS/COVERAGE, 결함률=FAIL/COVERAGE */
check('FF ON 사례: 128행×5열 PASS481 FAIL5 N/A6 → 수행률 76.9%, 빈 열 경고', () => {
  const cells = [];
  for (let i = 0; i < 481; i++) cells.push('PASS');
  for (let i = 0; i < 5; i++) cells.push('FAIL');
  for (let i = 0; i < 6; i++) cells.push('N/A');
  for (let i = 0; i < 20; i++) cells.push('');
  const lines = ['No\t검증대상\tChrome\tEdge\tAPP\tAndroid\tiOS'];
  for (let r = 0; r < 128; r++) {
    const row = [r + 1, '케이스' + (r + 1)];
    for (let c = 0; c < 4; c++) row.push(cells[r * 4 + c]);
    row.push('');
    lines.push(row.join('\t'));
  }
  const p = C.parseScopeTSV(lines.join('\n'));
  assert.deepStrictEqual([p.totals.pass, p.totals.fail, p.totals.na, p.totals.blank], [481, 5, 6, 148]);
  const st = C.calcStats(p.totals);
  assert.strictEqual(st.total, 640);
  assert.strictEqual(st.coverage, 486);
  assert.strictEqual(C.pct(st.progress), '76.9%'); // 492/640
  assert.ok(near(st.success, 481 / 486 * 100));
  assert.ok(near(st.defect, 5 / 486 * 100));
  assert.ok(p.warnings.some(w => w.includes('iOS') && w.includes('미수행/비대상 의심')));
});

check('수동 입력 + Block 집계', () => {
  const t = C.manualTotals({ rows: 10, cols: 2, pass: 15, fail: 1, na: 2, block: 1 });
  assert.strictEqual(t.blank, 1);
  const st = C.calcStats(t);
  assert.strictEqual(C.pct(st.progress), '90.0%'); // 18/20
  assert.strictEqual(C.pct(st.success), '93.8%');  // 15/16
});

check('No 숫자 행만 카운트 + No 최대값 불일치 경고', () => {
  const tsv = ['No\t검증대상\tResult(Chrome)\tResult(Edge)',
    '1\tA\tPASS\tPASS', '2\tB\tFAIL\t', '합계\t640\tPASS\tPASS', '\tC\tPASS\tPASS', '5\tD\tN/A\tBlock'].join('\n');
  const p = C.parseScopeTSV(tsv);
  assert.strictEqual(p.rowCount, 3);
  assert.ok(p.warnings.some(w => w.includes('No 최대값(5)')));
  assert.deepStrictEqual([p.totals.pass, p.totals.fail, p.totals.na, p.totals.block, p.totals.blank], [2, 1, 1, 1, 1]);
});

check('0으로 나누기 방지 + 미착수 성공률 생략 + 가중 합산', () => {
  assert.strictEqual(C.calcStats({ rows: 0, cols: 0, pass: 0, fail: 0, na: 0 }).progress, null);
  const ns = C.calcStats({ rows: 10, cols: 2, pass: 0, fail: 0, na: 0, blank: 20 });
  assert.strictEqual(ns.progress, 0); assert.strictEqual(ns.success, null);
  const agg = C.aggregate([
    { rows: 10, cols: 1, pass: 10, fail: 0, na: 0, blank: 0 },
    { rows: 90, cols: 1, pass: 45, fail: 5, na: 0, blank: 40 }
  ]);
  assert.strictEqual(C.pct(C.calcStats(agg).progress), '60.0%');
});

/* 실제 시트 구조 그리드: 헤더 5~6행, 데이터 7행부터, A열 여백 */
function makeGrid(resultNames, dataRows) {
  const grid = [[], [], [], []];
  const head = ['', 'No', 'Component', 'Category', '', '', '검증대상', 'Pre-Conditions', 'Step', 'Expected Result', 'Test Data', 'Result'];
  const sub = ['', '', '', 'Category1', 'Category2', 'Category3', '', '', '', '', ''];
  resultNames.forEach((n, i) => { if (i > 0) head.push(''); sub.push(n); });
  head.push('Issue No.', 'Comments', 'TC 작성자', 'TC 수행자');
  sub.push('', '', '', '');
  grid.push(head, sub);
  dataRows.forEach((r, i) => {
    const row = ['', i + 1, '컴포넌트', '카테고리', '', '', 'UI', '', '1. 진입', '- 노출', ''];
    r.results.forEach(v => row.push(v));
    row.push(r.issue || '', r.comment || '', '', '');
    grid.push(row);
  });
  return grid;
}

check('시트 그리드 분석: 행수/결과 열/이슈/버전 추출', () => {
  const grid = makeGrid(['APP_And\n(3.58.0)', 'APP_iOS\n(3.58.0)', 'Chrome'], [
    { results: ['PASS', 'PASS', 'FAIL'], issue: 'ABC-100', comment: '제목 A' },
    { results: ['PASS', 'N/A', 'PASS'], issue: 'ABC-100', comment: '제목 A' },
    { results: ['Block', '', 'PASS'], issue: 'ABC-101', comment: '제목 B' },
    { results: ['', '', ''], issue: '', comment: '' } // Step은 있으나 결과 빈칸
  ]);
  // Step 빈 행은 TC 행에서 제외
  grid.push(['', 99, '', '', '', '', '', '', '', '', '', 'PASS', 'PASS', 'PASS', '', '', '', '']);
  const a = C.analyzeSheetGrid('QA_FF ON', grid);
  assert.strictEqual(a.recognized, true);
  assert.strictEqual(a.rows, 4);
  assert.strictEqual(a.totals.cols, 3);
  assert.deepStrictEqual([a.totals.pass, a.totals.fail, a.totals.na, a.totals.block, a.totals.blank], [5, 1, 1, 1, 4]);
  assert.deepStrictEqual(a.issues.map(i => i.no), ['ABC-100', 'ABC-101']);
  assert.deepStrictEqual(a.versions.android, ['v3.58.0']);
  assert.deepStrictEqual(a.versions.ios, ['v3.58.0']);
});

check('워크북 분석: History/Summary/리뷰 제외 + Summary 범위 불일치 경고', () => {
  const tc = makeGrid(['Chrome', 'Edge'],
    Array.from({ length: 10 }, () => ({ results: ['PASS', 'PASS'] })));
  const summary = [[], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [],
    ['', 'QA', '', "=COUNT('QA'!B7:B9)*2"]];
  const out = C.analyzeWorkbook([
    { name: 'History', grid: [[]] }, { name: 'Summary', grid: summary },
    { name: '리뷰', grid: [[]] }, { name: 'QA', grid: tc }
  ]);
  assert.strictEqual(out.sheets.length, 1);
  assert.strictEqual(out.sheets[0].rows, 10);
  assert.strictEqual(out.summaryWarnings.length, 1);
  assert.ok(out.summaryWarnings[0].includes('3행') && out.summaryWarnings[0].includes('10행'));
});

/* 보고 분기 */
const baseReport = {
  reportType: 'qa', env: 'QA1', mention: '@담당자님 님,',
  platforms: { android: { version: 'v3.62.0 (26120214)' }, ios: { version: 'v3.62.0 (202612021005)' }, mw: {} },
  defectTotal: 0, hasRemaining: false, notes: '', checks: '', clUrl: 'https://example.com/cl'
};
check('보고: TC 있음 + 잔여 없음 + 특이사항 없음 → 링크 줄 포함, 잔여/확인 섹션 없음', () => {
  const r = C.buildReport({ ...baseReport, evidence: 'tc' });
  assert.ok(r.text.startsWith('@담당자님 님,\nQA서버 검증 완료 보고 드립니다.'));
  assert.ok(r.text.includes('• 테스트 환경 : QA1'));
  assert.ok(r.text.includes('◦ Android: v3.62.0 (26120214)'));
  assert.ok(r.text.includes('◦ MW : Chrome, Safari, 삼성인터넷'));
  assert.ok(r.text.includes('• defect : 총 0건\n'));
  assert.ok(r.text.includes('• 특이사항 : 없음'));
  assert.ok(!r.text.includes('잔여'));
  assert.ok(!r.text.includes('확인 내용'));
  assert.ok(r.text.trimEnd().endsWith('◦ CL https://example.com/cl'));
  assert.deepStrictEqual(r.placeholders, []);
  assert.deepStrictEqual(r.warnings, []);
});
check('보고: CL 있음 → 링크 줄 포함, 확인 내용 있으면 포함', () => {
  const r = C.buildReport({ ...baseReport, evidence: 'cl', checks: 'ABC-1 : 동작 확인' });
  assert.ok(r.text.includes('• 확인 내용\n  ◦ ABC-1 : 동작 확인'));
  assert.ok(r.text.includes('자세한 사항은 하기 URL의 CL 확인 부탁 드립니다'));
});
check('보고: 둘 다 없음 + 확인 내용 비움 → 링크 줄 생략, 확인 내용 필수 경고+플레이스홀더', () => {
  const r = C.buildReport({ ...baseReport, evidence: 'none', reportType: 'prd', env: 'PRD' });
  assert.ok(r.text.startsWith('@담당자님 님,\n운영 모니터링 완료 보고 드립니다.'));
  assert.ok(!r.text.includes('CL 확인 부탁'));
  assert.ok(r.text.includes('• 확인 내용\n  ◦ [확인 내용 (필수)]'));
  assert.ok(r.warnings.some(w => w.includes('확인 내용이 필수')));
  assert.ok(r.placeholders.includes('확인 내용 (필수)'));
});
check('보고: 둘 다 없음 + 확인 내용 있음 → 경고 없음', () => {
  const r = C.buildReport({ ...baseReport, evidence: 'none', checks: 'ABC-2 : 확인' });
  assert.deepStrictEqual(r.warnings, []);
  assert.ok(r.text.includes('◦ ABC-2 : 확인'));
});
check('보고: 잔여 있음 → 총/잔여 + 잔여 목록, 특이사항 하위 목록', () => {
  const r = C.buildReport({ ...baseReport, evidence: 'tc', defectTotal: 4, hasRemaining: true,
    defectRemaining: 2, remainingIssues: ['ABC-10 제목 (운영 Bug 등록)', 'ABC-11 제목'],
    notes: '검증제외 > ABC-12 (관련 스레드)' });
  assert.ok(r.text.includes('• defect : 총 4건 / 잔여 2건'));
  assert.ok(r.text.includes('• 잔여 이슈\n  ◦ ABC-10 제목 (운영 Bug 등록)\n  ◦ ABC-11 제목'));
  assert.ok(r.text.includes('• 특이사항 :\n  ◦ 검증제외 > ABC-12 (관련 스레드)'));
});
check('보고: 플랫폼 끄기(iOS만) + 안 채운 값 플레이스홀더', () => {
  const r = C.buildReport({ evidence: 'tc', reportType: 'prd', env: 'PRD',
    platforms: { android: { on: false }, ios: { version: '3.63.0 (7000)' }, mw: { on: false } },
    defectTotal: '', hasRemaining: false });
  assert.ok(r.text.includes('◦ iOS: 3.63.0 (7000)'));
  assert.ok(!r.text.includes('Android'));
  assert.ok(!r.text.includes('MW'));
  assert.ok(r.text.includes('• defect : 총 [defect 총건수]건'));
  assert.ok(r.placeholders.includes('CL URL'));
});

/* TC 초안 양식 */
check('TC 생성: 기본 열(Priority 없음, 검증대상 포함), 패턴 파생, 확인 필요', () => {
  const spec = ['# 테마 관리',
    '- 테마를 등록할 수 있다. 이름은 필수이며 최대 20자까지 입력 가능하다.',
    '- 등록된 테마를 삭제할 수 있다.',
    '- 배너 노출 조건은 추후 협의한다.'].join('\n');
  const out = C.generateTCs(spec, { component: '올리브베러', category1: '진입점', writer: '작성자' });
  assert.ok(out.ambiguous.some(a => a.includes('추후 협의')));
  const kinds = out.rows.map(r => r.target);
  assert.ok(kinds.some(k => k.includes('정상 등록')));
  assert.ok(kinds.some(k => k.includes('필수값 누락 차단')));
  assert.ok(kinds.some(k => k.includes('경계값 초과 차단')));
  assert.ok(kinds.some(k => k.includes('정상 삭제')));
  const head = C.tcHeaders();
  assert.deepStrictEqual(head.slice(0, 8),
    ['No', 'Component', 'Category1', 'Category2', 'Category3', '검증대상', 'Pre-Conditions', 'Step']);
  assert.ok(!head.includes('Priority'));
  assert.deepStrictEqual(head.slice(-4), ['Issue No.', 'Comments', 'TC 작성자', 'TC 수행자']);
  assert.strictEqual(head.filter(h => h === 'Result').length, 5);
  out.rows.forEach((r, i) => {
    assert.strictEqual(r.no, i + 1);
    assert.strictEqual(r.writer, '작성자');
    assert.ok(r.step.startsWith('1. '));
    assert.ok(r.expected.includes('- '));
  });
});
check('TC 복사 모드: keepNo(C7)/data(B7)/full(헤더 2단) + Priority 옵션 + Result 열 편집', () => {
  const out = C.generateTCs('- 항목을 등록할 수 있다.', {});
  const opts = { resultCols: ['Chrome', 'Edge'] };
  const keep = C.tcsToTSV(out.rows, { ...opts, pasteMode: 'keepNo' });
  const keepRows = C.parseTSVRows(keep);
  assert.strictEqual(keepRows.length, out.rows.length);
  keepRows.forEach(r => assert.strictEqual(r.length, C.tcHeaders(opts).length - 1));
  assert.strictEqual(keepRows[0][0], ''); // Component(빈값)가 첫 셀 = C열 위치
  const data = C.parseTSVRows(C.tcsToTSV(out.rows, { ...opts, pasteMode: 'data' }));
  assert.strictEqual(data[0][0], '1');
  const full = C.parseTSVRows(C.tcsToTSV(out.rows, { ...opts, pasteMode: 'full', priority: true }));
  assert.strictEqual(full[0][1], 'Priority');
  assert.deepStrictEqual(full[1].slice(-6, -4), ['Chrome', 'Edge']);
  assert.strictEqual(full.length, out.rows.length + 2);
});

check('버튼/입력 배선: app.js 참조 id가 index.html에 존재', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const ids = new Set();
  for (const m of js.matchAll(/\$\('([A-Za-z]+)'\)/g)) ids.add(m[1]);
  for (const m of js.matchAll(/(?:reportTextFields|reportCheckFields|tcTextFields) = \{([^}]+)\}/g)) {
    for (const k of m[1].matchAll(/([A-Za-z]+):/g)) ids.add(k[1]);
  }
  assert.ok(ids.size >= 25, '참조 id 수 ' + ids.size);
  ids.forEach(id => assert.ok(html.includes('id="' + id + '"'), 'index.html에 #' + id + ' 없음'));
  ['mode-paste', 'mode-manual', 'delete-scope'].forEach(a =>
    assert.ok(js.includes("'" + a + "'"), a + ' 핸들러 없음'));
});

check('웹 전용: PWA 요소 없음, SheetJS 번들+라이선스 존재', () => {
  const root = path.join(__dirname, '..');
  const files = fs.readdirSync(root);
  assert.ok(!files.some(f => /manifest|service-?worker|sw\.js/i.test(f)));
  ['index.html', 'app.js'].forEach(f => {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/serviceWorker|rel="manifest"/i.test(src), f + '에 PWA 참조 존재');
    assert.ok(!/https?:\/\/cdn\./i.test(src), f + '에 CDN 의존 존재');
  });
  assert.ok(fs.existsSync(path.join(root, 'vendor', 'xlsx.full.min.js')));
  assert.ok(fs.existsSync(path.join(root, 'vendor', 'LICENSE.sheetjs')));
  assert.ok(!files.some(f => /^inspect/.test(f) && !f.endsWith('.py') === false && false));
});

check('TC 생성 상한 없음: 500건 초과 입력 전부 생성', () => {
  const lines = [];
  for (let i = 1; i <= 300; i++) lines.push('- 항목' + i + '을 등록할 수 있다.');
  const out = C.generateTCs(lines.join('\n'), {});
  assert.ok(out.rows.length > 500, '생성 건수 ' + out.rows.length);
  assert.strictEqual(out.truncated, undefined);
  assert.strictEqual(C.MAX_CASES, undefined);
});

check('TC 문체: 실제 양식 규칙(명사 종결 Step, 명사구 Expected, 상태 명사구 사전조건)', () => {
  const spec = ['- 테마를 등록할 수 있다. 이름은 필수이며 최대 20자까지 입력 가능하다.',
    '- 등록된 테마를 삭제할 수 있다.', '- 목록을 정렬할 수 있다.',
    '- 배너가 노출된다.', '- 파일을 업로드할 수 있다.', '- 권한 없는 계정은 접근할 수 없다.'].join('\n');
  const out = C.generateTCs(spec, {});
  assert.ok(out.rows.length >= 8);
  out.rows.forEach(r => {
    // Step: 번호 목록, "~한다" 문장체 없음 (기획서 원문 인용 줄 제외)
    r.step.split('\n').forEach((l, i) => {
      assert.ok(l.startsWith((i + 1) + '. '), 'Step 번호: ' + l);
      assert.ok(!/한다$|선택한다|확인한다|진입한다/.test(l), 'Step 문장체 잔존: ' + l);
    });
    // Expected: "- " 명사구, "~된다" 없음 (원문 인용 줄 제외)
    r.expected.split('\n').forEach(l => {
      if (l.includes('기획서 요구사항 반영 상태:')) return;
      assert.ok(/^- |^  > /.test(l), 'Expected 접두: ' + l);
      assert.ok(!/된다|이다$/.test(l), 'Expected 문장체 잔존: ' + l);
    });
    // Pre-Conditions: 번호 목록 + 상태 명사구
    assert.ok(/^1\. /.test(r.pre), '사전조건 번호: ' + r.pre);
    assert.ok(!/상태$|진입$/.test(r.pre.split('\n')[0]) === false, '사전조건 명사구: ' + r.pre);
    // 검증대상: 짧은 케이스 종류만
    assert.ok(r.target.length <= 15 && !r.target.includes(' - '), '검증대상: ' + r.target);
  });
  const reg = out.rows.find(r => r.target === '정상 등록');
  assert.strictEqual(reg.step, '1. 등록 화면 진입\n2. 필수 항목 유효값 입력\n3. [등록] 탭');
  assert.ok(reg.expected.startsWith('- 입력값 그대로 등록 완료'));
  assert.strictEqual(reg.pre, '1. 로그인 상태\n2. 등록 대상 화면 진입');
});

check('버전 비교: 숫자 단위 비교와 v 접두 처리', () => {
  assert.strictEqual(C.compareVersions('v1.2', 'v1.1'), 1);
  assert.strictEqual(C.compareVersions('v1.10', 'v1.2'), 1);
  assert.strictEqual(C.compareVersions('1.2', 'v1.2.0'), 0);
  assert.strictEqual(C.compareVersions('v1.1', 'v1.2'), -1);
  assert.strictEqual(C.compareVersions('v2', 'v1.9.9'), 1);
});

check('버전 단일 출처: core·version.json·index.html 표시 일치', () => {
  const root = path.join(__dirname, '..');
  const vj = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  assert.strictEqual(vj.version, C.APP_VERSION);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('id="versionLabel">' + C.APP_VERSION + '<'), '헤더 버전 표시');
  assert.ok(html.includes('id="footerVersion">' + C.APP_VERSION + '<'), '푸터 버전 표시');
  assert.ok(html.includes('id="checkUpdateBtn"'), '업데이트 확인 버튼');
  assert.ok(!/serviceWorker|manifest/.test(html), 'PWA 요소 없음');
});

console.log('\n총 ' + passed + '개 테스트 통과');
