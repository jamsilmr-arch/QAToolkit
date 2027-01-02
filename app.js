/* JHP QA 도구 v1.4 - 정적 웹페이지, 데이터는 브라우저 안에서만 처리 */
(function () {
  'use strict';
  var C = window.QACore;
  var KEY = 'jhp-qa-tool-v1';
  var uid = 0;
  function newId() { return 's' + (++uid) + Date.now().toString(36); }

  function defaultState() {
    return {
      scopes: ['BO', 'FE FF OFF', 'FE FF ON'].map(function (name) {
        return { id: newId(), name: name, mode: 'paste', tsv: '',
                 manual: { rows: '', cols: '', pass: '', fail: '', na: '', block: '' } };
      }),
      report: { evidence: 'tc', reportType: 'qa', env: '', mention: '',
        pfAndroidOn: true, pfAndroidVersion: '', pfIosOn: true, pfIosVersion: '',
        pfMwOn: true, pfMwText: 'Chrome, Safari, 삼성인터넷',
        defectTotal: '', hasRemaining: false, defectRemaining: '', remainingManual: '',
        notes: '', checks: '', clUrl: '' },
      tc: { component: '', category1: '', writer: '', executor: '', spec: '',
            resultCols: 'APP_And, APP_iOS, Chrome, Safari, 삼성인터넷',
            priority: false, pasteMode: 'keepNo' }
    };
  }
  var state = load();
  var lastTCs = [];
  var workbook = null;          // {fileName, sheets:[analyze 결과], summaryWarnings:[]}
  var selectedSheets = {};      // 탭 이름 -> true
  var selectedIssues = {};      // 이슈번호 -> true
  var autoFilled = {};          // 자동 채운 필드 id -> true (사용자가 수정하면 해제)

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return defaultState();
      var s = JSON.parse(raw), d = defaultState();
      if (!s || !Array.isArray(s.scopes)) return d;
      s.report = Object.assign(d.report, s.report || {});
      s.tc = Object.assign(d.tc, s.tc || {});
      s.scopes.forEach(function (sc) { sc.manual = Object.assign({ rows: '', cols: '', pass: '', fail: '', na: '', block: '' }, sc.manual || {}); });
      return s;
    } catch (e) { return defaultState(); }
  }
  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    }, 200);
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg); }
      catch (e) { toast('복사에 실패했습니다. 직접 선택해 복사하세요.'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
    } else fallback();
  }
  function statsHTML(totals) {
    var st = C.calcStats(totals);
    if (!st.hasData) return '<span class="hint">아직 입력이 없습니다.</span>';
    var html = '수행률 <strong>' + C.pct(st.progress) + '</strong> (' + st.done + '/' + st.total + ')' +
      ' · 미수행 ' + st.remaining + '건 · 전체 ' + st.total + '칸' +
      '<br>PASS ' + totals.pass + ' · FAIL ' + totals.fail + ' · N/A ' + totals.na +
      ' · Block ' + (totals.block || 0) + ' · 빈칸 ' + totals.blank +
      (totals.other ? ' · 인식 불가 ' + totals.other : '');
    if (st.started) html += '<br>성공률 <strong>' + C.pct(st.success) + '</strong> · 결함률 <strong>' + C.pct(st.defect) + '</strong> (COVERAGE ' + st.coverage + ')';
    else html += '<br><span class="hint">미착수 (성공률/결함률 표시 생략)</span>';
    return html;
  }
  function colTableHTML(columns) {
    if (!columns.length) return '';
    return '<div class="table-scroll"><table><thead><tr><th>결과 열</th><th>PASS</th><th>FAIL</th><th>N/A</th><th>Block</th><th>빈칸</th><th>인식 불가</th></tr></thead><tbody>' +
      columns.map(function (c) {
        return '<tr><td>' + esc(c.name) + '</td><td>' + c.pass + '</td><td>' + c.fail + '</td><td>' + c.na +
          '</td><td>' + (c.block || 0) + '</td><td>' + c.blank + '</td><td>' + c.other + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function warningsHTML(warnings) {
    return warnings && warnings.length
      ? '<ul class="warnings">' + warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul>' : '';
  }

  /* ---------- xlsx 업로드 집계 ---------- */
  function selectedSheetList() {
    if (!workbook) return [];
    return workbook.sheets.filter(function (s) { return selectedSheets[s.name]; });
  }
  function renderSheets() {
    var list = $('sheetList');
    if (!workbook) { list.innerHTML = ''; $('xlsxTotal').innerHTML = ''; $('summaryWarnings').innerHTML = ''; return; }
    $('summaryWarnings').innerHTML = warningsHTML(workbook.summaryWarnings);
    list.innerHTML = workbook.sheets.map(function (s) {
      var head = '<label class="check-label"><input type="checkbox" data-sheet="' + esc(s.name) + '"' +
        (selectedSheets[s.name] ? ' checked' : '') + '> <strong>' + esc(s.name) + '</strong></label>';
      if (!s.recognized) return '<div class="sheet-card">' + head + warningsHTML(s.warnings) + '</div>';
      return '<div class="sheet-card">' + head +
        '<div class="stats-line">TC ' + s.rows + '행 × 결과 열 ' + s.totals.cols + '개<br>' + statsHTML(s.totals) + '</div>' +
        colTableHTML(s.columns) + warningsHTML(s.warnings) + '</div>';
    }).join('');
    var sel = selectedSheetList().filter(function (s) { return s.recognized; });
    var agg = C.aggregate(sel.map(function (s) { return s.totals; }));
    $('xlsxTotal').innerHTML = sel.length
      ? '<strong>선택 탭 합산 (' + sel.length + '개 탭)</strong><br>' + statsHTML(agg)
      : '<span class="hint">합산할 탭을 선택하세요.</span>';
  }
  $('sheetList').addEventListener('change', function (e) {
    var name = e.target.getAttribute && e.target.getAttribute('data-sheet');
    if (!name) return;
    selectedSheets[name] = e.target.checked;
    renderSheets(); autoFillFromSheets();
  });

  function autoSet(id, stateKey, value) {
    if (value == null || value === '') return;
    if (!state.report[stateKey] || autoFilled[id]) {
      state.report[stateKey] = String(value);
      $(id).value = String(value);
      autoFilled[id] = true;
    }
  }
  function autoFillFromSheets() {
    var sel = selectedSheetList().filter(function (s) { return s.recognized; });
    if (!sel.length) { renderIssueCandidates(); return; }
    var android = [], ios = [], issueSeen = {}, issues = [];
    sel.forEach(function (s) {
      s.versions.android.forEach(function (v) { if (android.indexOf(v) < 0) android.push(v); });
      s.versions.ios.forEach(function (v) { if (ios.indexOf(v) < 0) ios.push(v); });
      s.issues.forEach(function (it) { if (!issueSeen[it.no]) { issueSeen[it.no] = 1; issues.push(it); } });
    });
    if (android.length) autoSet('pfAndroidVersion', 'pfAndroidVersion', android.join(', '));
    if (ios.length) autoSet('pfIosVersion', 'pfIosVersion', ios.join(', '));
    autoSet('defectTotal', 'defectTotal', issues.length);
    renderIssueCandidates(issues);
    updateRemainingCount();
    save();
  }
  function currentIssues() {
    var seen = {}, out = [];
    selectedSheetList().forEach(function (s) {
      (s.issues || []).forEach(function (it) { if (!seen[it.no]) { seen[it.no] = 1; out.push(it); } });
    });
    return out;
  }
  function renderIssueCandidates(issues) {
    issues = issues || currentIssues();
    var box = $('remainingCandidates');
    if (!state.report.hasRemaining) { box.innerHTML = ''; return; }
    if (!issues.length) {
      box.innerHTML = '<p class="hint">선택 탭에서 Issue No. 후보를 찾지 못했습니다. 아래에 직접 입력하세요.</p>';
      return;
    }
    box.innerHTML = '<p class="hint">잔여 이슈 후보 (선택 탭 Issue No. 기준, 잔여로 남길 것만 체크)</p>' +
      issues.map(function (it) {
        var label = it.no + (it.comment ? ' ' + it.comment : '');
        return '<label class="check-label candidate"><input type="checkbox" data-issue="' + esc(it.no) +
          '" data-label="' + esc(label) + '"' + (selectedIssues[it.no] ? ' checked' : '') + '> ' + esc(label) + '</label>';
      }).join('');
  }
  $('remainingCandidates').addEventListener('change', function (e) {
    var no = e.target.getAttribute && e.target.getAttribute('data-issue');
    if (!no) return;
    selectedIssues[no] = e.target.checked;
    updateRemainingCount(); save();
  });
  function selectedIssueLabels() {
    return currentIssues().filter(function (it) { return selectedIssues[it.no]; })
      .map(function (it) { return it.no + (it.comment ? ' ' + it.comment : ''); });
  }
  function updateRemainingCount() {
    if (!state.report.hasRemaining) return;
    var manual = state.report.remainingManual.split('\n').filter(function (x) { return x.trim(); }).length;
    var count = selectedIssueLabels().length + manual;
    if (count > 0 || autoFilled.defectRemaining) {
      state.report.defectRemaining = String(count);
      $('defectRemaining').value = String(count);
      autoFilled.defectRemaining = true;
    }
  }

  $('xlsxFile').addEventListener('change', function () {
    var file = $('xlsxFile').files && $('xlsxFile').files[0];
    if (!file) return;
    if (!window.XLSX) { toast('xlsx 파서를 불러오지 못했습니다. 페이지를 새로고침하세요.'); return; }
    $('xlsxStatus').textContent = '"' + file.name + '" 읽는 중…';
    file.arrayBuffer().then(function (buf) {
      var wb = window.XLSX.read(buf, { type: 'array' });
      var sheets = wb.SheetNames.map(function (name) {
        var ws = wb.Sheets[name];
        var grid = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
        // Summary 수식 범위 검사를 위해 수식 문자열로 한 번 더 읽는다
        if (name === 'Summary') {
          var fgrid = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
          Object.keys(ws).forEach(function (addr) {
            if (addr[0] === '!' || !ws[addr] || !ws[addr].f) return;
            var pos = window.XLSX.utils.decode_cell(addr);
            if (!fgrid[pos.r]) fgrid[pos.r] = [];
            fgrid[pos.r][pos.c] = '=' + ws[addr].f;
          });
          grid = fgrid;
        }
        return { name: name, grid: grid };
      });
      workbook = C.analyzeWorkbook(sheets);
      workbook.fileName = file.name;
      selectedSheets = {}; selectedIssues = {};
      workbook.sheets.forEach(function (s) { selectedSheets[s.name] = s.recognized; });
      var recognized = workbook.sheets.filter(function (s) { return s.recognized; }).length;
      $('xlsxStatus').textContent = '"' + file.name + '" — TC 탭 ' + recognized + '개 인식, 제외/미인식 ' +
        (workbook.sheets.length - recognized) + '개. 파일은 이 브라우저 안에서만 읽었습니다.';
      renderSheets(); autoFillFromSheets();
      toast('xlsx 집계를 완료했습니다.');
    }).catch(function (err) {
      $('xlsxStatus').textContent = '파일을 읽지 못했습니다: ' + (err && err.message ? err.message : err);
      toast('xlsx 파일을 읽지 못했습니다.');
    });
  });

  /* ---------- 보조 스코프 (붙여넣기/수동) ---------- */
  function scopeResult(scope) {
    if (scope.mode === 'manual') {
      var t = C.manualTotals(scope.manual);
      return { totals: t, columns: [], warnings: C.manualWarnings(t) };
    }
    if (!scope.tsv.trim()) return { totals: { rows: 0, cols: 0, pass: 0, fail: 0, na: 0, block: 0, blank: 0, other: 0 }, columns: [], warnings: [] };
    var p = C.parseScopeTSV(scope.tsv);
    return { totals: p.totals, columns: p.columns, warnings: p.warnings };
  }
  function renderScopes() {
    $('scopeList').innerHTML = state.scopes.map(function (scope) {
      var r = scopeResult(scope);
      var manualFields = [['rows', 'TC 행수'], ['cols', '결과 열 수'], ['pass', 'PASS'], ['fail', 'FAIL'], ['na', 'N/A'], ['block', 'Block']]
        .map(function (f) {
          return '<label>' + f[1] + '<input type="number" min="0" data-scope="' + scope.id +
            '" data-manual="' + f[0] + '" value="' + esc(scope.manual[f[0]]) + '"></label>';
        }).join('');
      return '<div class="card">' +
        '<div class="scope-head">' +
          '<input type="text" data-scope="' + scope.id + '" data-field="name" value="' + esc(scope.name) + '" aria-label="스코프 이름">' +
          '<button type="button" class="btn small' + (scope.mode === 'paste' ? ' is-on' : '') + '" data-action="mode-paste" data-scope="' + scope.id + '">시트 붙여넣기</button>' +
          '<button type="button" class="btn small' + (scope.mode === 'manual' ? ' is-on' : '') + '" data-action="mode-manual" data-scope="' + scope.id + '">수동 입력</button>' +
          '<button type="button" class="btn small danger" data-action="delete-scope" data-scope="' + scope.id + '">삭제</button>' +
        '</div>' +
        (scope.mode === 'paste'
          ? '<textarea rows="6" data-scope="' + scope.id + '" data-field="tsv" placeholder="TC 시트에서 No 열과 결과 열을 포함해 복사한 뒤 붙여넣으세요.">' + esc(scope.tsv) + '</textarea>'
          : '<div class="manual-grid">' + manualFields + '</div>') +
        '<div class="stats-line" style="margin-top:10px">' + statsHTML(r.totals) + '</div>' +
        colTableHTML(r.columns) + warningsHTML(r.warnings) +
      '</div>';
    }).join('');
    var totals = C.aggregate(state.scopes.map(function (s) { return scopeResult(s).totals; }));
    $('totalStats').innerHTML = C.calcStats(totals).hasData
      ? '<strong>보조 스코프 합산</strong><br>' + statsHTML(totals) : '';
  }
  function findScope(id) { return state.scopes.find(function (s) { return s.id === id; }); }
  $('scopeList').addEventListener('input', function (e) {
    var el = e.target, scope = findScope(el.getAttribute('data-scope'));
    if (!scope) return;
    if (el.getAttribute('data-manual')) scope.manual[el.getAttribute('data-manual')] = el.value;
    else if (el.getAttribute('data-field')) scope[el.getAttribute('data-field')] = el.value;
    else return;
    save();
    clearTimeout(renderScopes._t);
    renderScopes._t = setTimeout(function () {
      var active = document.activeElement;
      var key = active && active.getAttribute && (active.getAttribute('data-field') || active.getAttribute('data-manual'));
      var sid = active && active.getAttribute && active.getAttribute('data-scope');
      var isManual = active && active.getAttribute && active.getAttribute('data-manual');
      var pos = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;
      renderScopes();
      if (key && sid) {
        var next = document.querySelector('[data-scope="' + sid + '"][' + (isManual ? 'data-manual' : 'data-field') + '="' + key + '"]');
        if (next) { next.focus(); if (pos != null && next.setSelectionRange) { try { next.setSelectionRange(pos, pos); } catch (err) {} } }
      }
    }, 400);
  });
  $('scopeList').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var scope = findScope(btn.getAttribute('data-scope'));
    if (!scope) return;
    var action = btn.getAttribute('data-action');
    if (action === 'mode-paste') scope.mode = 'paste';
    else if (action === 'mode-manual') scope.mode = 'manual';
    else if (action === 'delete-scope') {
      if (!confirm('"' + scope.name + '" 스코프를 삭제할까요?')) return;
      state.scopes = state.scopes.filter(function (s) { return s.id !== scope.id; });
    }
    save(); renderScopes();
  });
  $('addScopeBtn').addEventListener('click', function () {
    state.scopes.push({ id: newId(), name: '새 스코프', mode: 'paste', tsv: '',
                        manual: { rows: '', cols: '', pass: '', fail: '', na: '', block: '' } });
    save(); renderScopes();
  });

  /* ---------- 보고 생성 ---------- */
  var reportTextFields = { reportEnv: 'env', reportMention: 'mention',
    pfAndroidVersion: 'pfAndroidVersion', pfIosVersion: 'pfIosVersion', pfMwText: 'pfMwText',
    defectTotal: 'defectTotal', defectRemaining: 'defectRemaining', remainingManual: 'remainingManual',
    reportNotes: 'notes', reportChecks: 'checks', clUrl: 'clUrl' };
  Object.keys(reportTextFields).forEach(function (id) {
    $(id).value = state.report[reportTextFields[id]] || '';
    $(id).addEventListener('input', function () {
      state.report[reportTextFields[id]] = $(id).value;
      delete autoFilled[id];
      if (id === 'remainingManual') updateRemainingCount();
      save();
    });
  });
  var reportCheckFields = { pfAndroidOn: 'pfAndroidOn', pfIosOn: 'pfIosOn', pfMwOn: 'pfMwOn', hasRemaining: 'hasRemaining' };
  Object.keys(reportCheckFields).forEach(function (id) {
    $(id).checked = !!state.report[reportCheckFields[id]];
    $(id).addEventListener('change', function () {
      state.report[reportCheckFields[id]] = $(id).checked;
      save(); syncReportUI();
    });
  });
  $('reportType').value = state.report.reportType;
  $('reportType').addEventListener('change', function () { state.report.reportType = $('reportType').value; save(); });
  document.querySelectorAll('input[name="evidence"]').forEach(function (radio) {
    radio.checked = radio.value === state.report.evidence;
    radio.addEventListener('change', function () {
      if (radio.checked) { state.report.evidence = radio.value; save(); syncReportUI(); }
    });
  });
  function syncReportUI() {
    var ev = state.report.evidence;
    $('clUrlWrap').hidden = ev === 'none';
    $('defectRemainingWrap').hidden = !state.report.hasRemaining;
    $('remainingManualWrap').hidden = !state.report.hasRemaining;
    $('checksLabel').textContent = ev === 'none'
      ? '확인 내용 (필수 — TC도 CL도 없는 보고는 확인 내용이 반드시 들어가야 합니다)'
      : '확인 내용 (한 줄에 하나, 있으면 포함)';
    $('reportChecks').classList.toggle('required-empty', ev === 'none' && !state.report.checks.trim());
    renderIssueCandidates();
  }
  $('reportChecks').addEventListener('input', syncReportUI);

  function buildReport() {
    var remaining = selectedIssueLabels().concat(
      state.report.remainingManual.split('\n').map(function (x) { return x.trim(); }).filter(Boolean));
    var result = C.buildReport({
      evidence: state.report.evidence, reportType: state.report.reportType,
      mention: state.report.mention, env: state.report.env,
      platforms: {
        android: { on: state.report.pfAndroidOn, version: state.report.pfAndroidVersion },
        ios: { on: state.report.pfIosOn, version: state.report.pfIosVersion },
        mw: { on: state.report.pfMwOn, text: state.report.pfMwText }
      },
      defectTotal: state.report.defectTotal, hasRemaining: state.report.hasRemaining,
      defectRemaining: state.report.defectRemaining, remainingIssues: remaining,
      notes: state.report.notes, checks: state.report.checks, clUrl: state.report.clUrl
    });
    $('reportOutput').value = result.text;
    $('reportPlaceholders').textContent = result.placeholders.length
      ? '채워야 할 항목: ' + result.placeholders.join(', ') + ' (멘션은 비우면 줄이 빠집니다)'
      : '모든 항목이 채워졌습니다.';
    $('reportWarnings').innerHTML = warningsHTML(result.warnings);
    return result;
  }
  $('buildReportBtn').addEventListener('click', function () {
    var r = buildReport();
    toast(r.warnings.length ? r.warnings[0] : '보고 문장을 생성했습니다.');
  });
  $('copyReportBtn').addEventListener('click', function () {
    var r = buildReport();
    if (r.warnings.length && !confirm(r.warnings[0] + '\n그래도 복사할까요?')) return;
    copyText(r.text, '보고 문장을 복사했습니다. Slack에 붙여넣으세요.');
  });

  /* ---------- TC 초안 ---------- */
  var tcTextFields = { tcComponent: 'component', tcCategory1: 'category1', tcWriter: 'writer',
    tcExecutor: 'executor', tcResultCols: 'resultCols', specText: 'spec' };
  Object.keys(tcTextFields).forEach(function (id) {
    $(id).value = state.tc[tcTextFields[id]] || '';
    $(id).addEventListener('input', function () { state.tc[tcTextFields[id]] = $(id).value; save(); });
  });
  $('tcPriority').checked = !!state.tc.priority;
  $('tcPriority').addEventListener('change', function () { state.tc.priority = $('tcPriority').checked; save(); if (lastTCs.length) generate(); });
  $('tcPasteMode').value = state.tc.pasteMode;
  var pasteHints = {
    keepNo: '시트에서 데이터 시작 행의 C열(7행이면 C7)을 선택해 붙여넣으세요. No 열 자동수식은 그대로 유지됩니다.',
    data: '시트 B7에 붙여넣습니다. No 값까지 들어가므로 B열 자동수식이 덮어써집니다. 기존 행 아래 빈 행에 붙여넣는 경우에만 쓰세요.',
    full: '새 시트 A1에 붙여넣으면 헤더 2단까지 만들어집니다. A열은 빈 여백이 필요하면 한 칸 밀어 붙여넣으세요.'
  };
  function syncPasteHint() { $('pasteModeHint').textContent = pasteHints[state.tc.pasteMode] || ''; }
  $('tcPasteMode').addEventListener('change', function () { state.tc.pasteMode = $('tcPasteMode').value; save(); syncPasteHint(); });
  syncPasteHint();

  function tcOpts() {
    return {
      priority: state.tc.priority,
      resultCols: state.tc.resultCols.split(',').map(function (x) { return x.trim(); }).filter(Boolean),
      pasteMode: state.tc.pasteMode
    };
  }
  function generate() {
    var result = C.generateTCs(state.tc.spec, {
      component: state.tc.component, category1: state.tc.category1,
      writer: state.tc.writer, executor: state.tc.executor
    });
    lastTCs = result.rows;
    $('tcSummary').textContent = result.rows.length
      ? '요구사항 ' + result.requirementCount + '건에서 TC ' + result.rows.length + '건을 생성했습니다.' +
        ' 붙여넣기 전에 기존 TC와 중복 대조하세요.'
      : '생성된 TC가 없습니다. 기획서 텍스트를 입력하세요.';
    $('ambiguousBox').innerHTML = result.ambiguous.length
      ? '<div class="warnings"><strong>확인 필요 (' + result.ambiguous.length + '건)</strong><ul>' +
        result.ambiguous.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ul></div>'
      : '';
    if (!result.rows.length) { $('tcPreview').innerHTML = ''; return; }
    var opts = tcOpts();
    var head = C.tcHeaders(opts).map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('');
    var sub = C.tcSubHeaders(opts).map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('');
    var body = result.rows.map(function (r) {
      return '<tr>' + C.tcRowCells(r, opts).map(function (v) { return '<td>' + esc(v) + '</td>'; }).join('') + '</tr>';
    }).join('');
    $('tcPreview').innerHTML = '<table><thead><tr>' + head + '</tr><tr>' + sub + '</tr></thead><tbody>' + body + '</tbody></table>';
  }
  $('generateTcBtn').addEventListener('click', generate);
  $('copyTcBtn').addEventListener('click', function () {
    if (!lastTCs.length) generate();
    if (!lastTCs.length) { toast('복사할 TC가 없습니다.'); return; }
    copyText(C.tcsToTSV(lastTCs, tcOpts()), 'TC TSV를 복사했습니다. ' + (pasteHints[state.tc.pasteMode] || ''));
  });
  $('downloadTcBtn').addEventListener('click', function () {
    if (!lastTCs.length) generate();
    if (!lastTCs.length) { toast('다운로드할 TC가 없습니다.'); return; }
    var blob = new Blob(['\ufeff' + C.tcsToTSV(lastTCs, tcOpts())], { type: 'text/tab-separated-values;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tc-draft.tsv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast('TSV 파일을 다운로드했습니다.');
  });

  /* ---------- 탭 / 전체 삭제 ---------- */
  function switchTab(name) {
    $('tabProgress').classList.toggle('is-active', name === 'progress');
    $('tabTc').classList.toggle('is-active', name === 'tc');
    $('panelProgress').hidden = name !== 'progress';
    $('panelTc').hidden = name !== 'tc';
  }
  $('tabProgress').addEventListener('click', function () { switchTab('progress'); });
  $('tabTc').addEventListener('click', function () { switchTab('tc'); });

  $('clearAllBtn').addEventListener('click', function () {
    if (!confirm('저장된 입력을 모두 삭제할까요? 되돌릴 수 없습니다.')) return;
    try { localStorage.removeItem(KEY); } catch (e) {}
    state = defaultState(); lastTCs = []; workbook = null;
    selectedSheets = {}; selectedIssues = {}; autoFilled = {};
    Object.keys(reportTextFields).forEach(function (id) { $(id).value = state.report[reportTextFields[id]] || ''; });
    Object.keys(reportCheckFields).forEach(function (id) { $(id).checked = !!state.report[reportCheckFields[id]]; });
    Object.keys(tcTextFields).forEach(function (id) { $(id).value = state.tc[tcTextFields[id]] || ''; });
    $('reportType').value = state.report.reportType;
    document.querySelectorAll('input[name="evidence"]').forEach(function (r) { r.checked = r.value === state.report.evidence; });
    $('tcPriority').checked = false; $('tcPasteMode').value = state.tc.pasteMode; syncPasteHint();
    $('xlsxFile').value = ''; $('xlsxStatus').textContent = '아직 파일을 올리지 않았습니다.';
    $('reportOutput').value = ''; $('reportPlaceholders').textContent = ''; $('reportWarnings').innerHTML = '';
    $('tcSummary').textContent = ''; $('ambiguousBox').innerHTML = ''; $('tcPreview').innerHTML = '';
    renderSheets(); renderScopes(); syncReportUI();
    toast('저장된 입력을 모두 삭제했습니다.');
  });

  /* ---------- 업데이트 확인 (웹 전용: service worker 없음, version.json 비교)
     새 버전 감지 시 강제 자동 새로고침. 단, 메모리에만 있는 데이터(xlsx 집계 결과,
     생성한 TC 초안)가 있으면 미루고 안내+수동 버튼을 보여준다. ---------- */
  var latestVersion = null;
  var UPDATE_GUARD_KEY = 'jhp-qa-update-target';
  $('versionLabel').textContent = C.APP_VERSION;
  $('footerVersion').textContent = C.APP_VERSION;
  function hasUnsavedMemoryData() { return !!workbook || lastTCs.length > 0; }
  function saveNow() {
    try {
      var raw = JSON.stringify(state);
      localStorage.setItem(KEY, raw);
      return localStorage.getItem(KEY) === raw;
    } catch (e) { return false; }
  }
  function reloadForUpdate() {
    if (!saveNow()) {
      $('updateStatus').textContent = '입력 저장에 실패해 자동 업데이트를 중단했습니다. 입력을 복사한 뒤 새로고침하세요.';
      $('applyUpdateBtn').hidden = false;
      return;
    }
    try { sessionStorage.setItem(UPDATE_GUARD_KEY, latestVersion || ''); } catch (e) {}
    var url = new URL(window.location.href);
    url.searchParams.set('v', latestVersion || '');
    url.searchParams.set('t', String(Date.now()));
    window.location.replace(url.toString());
  }
  function checkUpdate(manual) {
    var status = $('updateStatus'), applyBtn = $('applyUpdateBtn');
    if (manual) status.textContent = '확인 중…';
    return fetch('version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        latestVersion = data && data.version ? String(data.version) : null;
        if (!latestVersion) throw new Error('version 없음');
        var guard = null;
        try { guard = sessionStorage.getItem(UPDATE_GUARD_KEY); } catch (e) {}
        var decision = C.updateDecision({ current: C.APP_VERSION, latest: latestVersion,
          hasUnsaved: hasUnsavedMemoryData(), guardTarget: guard });
        if (decision === 'reload') {
          status.textContent = '새 버전 ' + latestVersion + '로 업데이트합니다…';
          reloadForUpdate();
        } else if (decision === 'defer') {
          status.textContent = '새 버전 ' + latestVersion + '가 있습니다. 복사 안 한 집계 결과/TC 초안이 있어 업데이트를 미룹니다. 마무리 후 [지금 업데이트]를 누르세요.';
          applyBtn.hidden = false;
        } else if (decision === 'guarded') {
          status.textContent = '새 버전 ' + latestVersion + '가 있지만 새로고침 후에도 반영되지 않아 자동 반복을 중단했습니다. 잠시 뒤 [지금 업데이트]를 누르세요.';
          applyBtn.hidden = false;
        } else {
          try { sessionStorage.removeItem(UPDATE_GUARD_KEY); } catch (e) {}
          applyBtn.hidden = true;
          if (manual) status.textContent = '최신 버전입니다';
        }
      })
      .catch(function () {
        applyBtn.hidden = true;
        if (manual) status.textContent = '업데이트 확인에 실패했습니다. 네트워크를 확인하고 다시 시도하세요.';
      });
  }
  $('checkUpdateBtn').addEventListener('click', function () { checkUpdate(true); });
  $('applyUpdateBtn').addEventListener('click', function () {
    try { sessionStorage.removeItem(UPDATE_GUARD_KEY); } catch (e) {}
    reloadForUpdate();
  });
  checkUpdate(false);
  setInterval(function () { checkUpdate(false); }, 30 * 60 * 1000); // 30분 간격 자동 확인 (임의값)

  renderSheets();
  renderScopes();
  syncReportUI();
})();
