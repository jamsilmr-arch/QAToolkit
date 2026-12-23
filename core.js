/* JHP QA 도구 핵심 로직 (브라우저 + Node 공용, 서버 없음) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QACore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- TSV 파싱 (따옴표 안 줄바꿈/탭 처리) ---------- */
  function parseTSVRows(text) {
    var rows = [], row = [], cell = '', inQuotes = false, i, ch;
    var s = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (i = 0; i < s.length; i++) {
      ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') {
        inQuotes = true;
      } else if (ch === '\t') {
        row.push(cell); cell = '';
      } else if (ch === '\n') {
        row.push(cell); cell = ''; rows.push(row); row = [];
      } else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  }

  function normResult(v) {
    var t = String(v == null ? '' : v).trim().toUpperCase();
    if (t === '') return 'blank';
    if (t === 'PASS' || t === 'P') return 'pass';
    if (t === 'FAIL' || t === 'F') return 'fail';
    if (t === 'N/A' || t === 'NA' || t === 'N.A.' || t === '비대상') return 'na';
    if (t === 'BLOCK' || t === 'BLOCKED' || t === '블록') return 'block';
    return 'other';
  }

  var RESULT_HEADER = /result|chrome|edge|app|android|ios|web|pc|mobile|결과/i;

  function parseScopeTSV(text) {
    var rows = parseTSVRows(text);
    var warnings = [];
    if (!rows.length) return { rowCount: 0, maxNo: 0, columns: [], totals: emptyTotals(), warnings: ['붙여넣은 내용이 없습니다.'], hasData: false };

    // 헤더 행 탐지: 처음 5행 중 No 또는 결과 열 키워드가 있는 첫 행
    var headerIdx = -1, noCol = 0, i, j;
    for (i = 0; i < Math.min(rows.length, 5); i++) {
      var cells = rows[i].map(function (c) { return String(c).trim(); });
      var hasNo = cells.some(function (c) { return /^no\.?$/i.test(c); });
      var hasResult = cells.some(function (c) { return RESULT_HEADER.test(c); });
      if (hasNo || hasResult) { headerIdx = i; break; }
    }
    var header = headerIdx >= 0 ? rows[headerIdx].map(function (c) { return String(c).trim(); }) : [];
    if (headerIdx >= 0) {
      var found = header.findIndex(function (c) { return /^no\.?$/i.test(c); });
      if (found >= 0) noCol = found;
    } else {
      warnings.push('헤더 행을 찾지 못해 첫 번째 열을 No 열로 간주했습니다.');
    }

    var dataRows = rows.slice(headerIdx + 1).filter(function (r) {
      return /^\d+$/.test(String(r[noCol] == null ? '' : r[noCol]).trim());
    });
    var rowCount = dataRows.length;
    var maxNo = dataRows.reduce(function (m, r) { return Math.max(m, parseInt(r[noCol], 10)); }, 0);
    if (rowCount && maxNo !== rowCount) {
      warnings.push('No 최대값(' + maxNo + ')과 TC 행 수(' + rowCount + ')가 다릅니다. No 열에 TC 외 숫자가 섞였거나 행이 누락됐는지 확인하세요.');
    }
    var seen = {}, dup = 0;
    dataRows.forEach(function (r) { var n = String(r[noCol]).trim(); if (seen[n]) dup++; seen[n] = 1; });
    if (dup) warnings.push('중복된 No가 ' + dup + '건 있습니다.');

    // 결과 열 탐지: 헤더 키워드 또는 PASS/FAIL/N/A 값이 등장하는 열
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var resultCols = [];
    for (j = 0; j < width; j++) {
      if (j === noCol) continue;
      var byHeader = headerIdx >= 0 && RESULT_HEADER.test(header[j] || '');
      var byValue = dataRows.some(function (r) {
        var k = normResult(r[j]); return k === 'pass' || k === 'fail' || k === 'na' || k === 'block';
      });
      if (byHeader || byValue) resultCols.push(j);
    }
    if (!resultCols.length) warnings.push('결과 열을 찾지 못했습니다. 헤더에 Result/Chrome/Edge/APP/Android/iOS 등이 있는지, 결과값이 PASS/FAIL/N/A인지 확인하세요.');

    var columns = resultCols.map(function (col) {
      var c = { name: (header[col] || ('열 ' + (col + 1))), pass: 0, fail: 0, na: 0, block: 0, blank: 0, other: 0 };
      dataRows.forEach(function (r) { c[normResult(r[col])]++; });
      return c;
    });
    var totals = emptyTotals();
    columns.forEach(function (c) {
      totals.pass += c.pass; totals.fail += c.fail; totals.na += c.na; totals.block += c.block || 0;
      totals.blank += c.blank; totals.other += c.other;
    });
    totals.rows = rowCount; totals.cols = columns.length;

    var performed = totals.pass + totals.fail;
    columns.forEach(function (c) {
      if (rowCount && performed > 0 && c.blank / rowCount >= 0.8) {
        warnings.push('"' + c.name + '" 열이 ' + c.blank + '/' + rowCount + '건 비어 있습니다. 결과 열 1개 미수행/비대상 의심 — 수행률 계산에서 이 열을 빼야 하는지 확인하세요.');
      }
    });
    if (totals.other) warnings.push('PASS/FAIL/N/A로 인식되지 않은 결과값이 ' + totals.other + '건 있습니다. 미수행으로 계산됩니다.');

    return { rowCount: rowCount, maxNo: maxNo, columns: columns, totals: totals, warnings: warnings, hasData: rowCount > 0 && columns.length > 0 };
  }

  function emptyTotals() { return { rows: 0, cols: 0, pass: 0, fail: 0, na: 0, block: 0, blank: 0, other: 0 }; }

  function manualTotals(m) {
    var rows = num(m && m.rows), cols = num(m && m.cols);
    var t = { rows: rows, cols: cols, pass: num(m && m.pass), fail: num(m && m.fail), na: num(m && m.na), block: num(m && m.block), blank: 0, other: 0 };
    t.blank = Math.max(0, rows * cols - t.pass - t.fail - t.na - t.block);
    return t;
  }
  function num(v) { var n = parseInt(v, 10); return isNaN(n) || n < 0 ? 0 : n; }

  function manualWarnings(t) {
    var w = [], performed = t.pass + t.fail;
    if (t.rows && t.cols > 1 && performed > 0 && t.blank >= t.rows) {
      w.push('빈칸 ' + t.blank + '건이 TC 행 수(' + t.rows + ') 이상입니다. 결과 열 1개 미수행/비대상 의심 — 결과 열 수를 확인하세요.');
    }
    if (t.pass + t.fail + t.na + (t.block||0) > t.rows * t.cols && t.rows * t.cols > 0) {
      w.push('PASS+FAIL+N/A+Block 합계가 전체 칸 수(' + (t.rows * t.cols) + ')를 넘습니다. 입력값을 확인하세요.');
    }
    return w;
  }

  /* ---------- 수행률 계산 ---------- */
  function calcStats(t) {
    var total = (t.rows || 0) * (t.cols || 0);
    var coverage = (t.pass || 0) + (t.fail || 0);
    var done = coverage + (t.na || 0);
    return {
      total: total, coverage: coverage, performed: coverage, done: done,
      remaining: Math.max(0, total - done - (t.block || 0)),
      progress: total > 0 ? done / total * 100 : null,
      success: coverage > 0 ? t.pass / coverage * 100 : null,
      defect: coverage > 0 ? t.fail / coverage * 100 : null,
      started: coverage > 0, hasData: total > 0
    };
  }

  function aggregate(list) {
    var t = emptyTotals();
    list.forEach(function (x) {
      if (!x || !x.rows || !x.cols) return;
      // 가중 합산: 칸 단위 합산. rows*cols를 total로 쓰기 위해 rows=전체칸, cols=1로 환산
      t.rows += x.rows * x.cols; t.cols = 1;
      t.pass += x.pass; t.fail += x.fail; t.na += x.na; t.block += x.block || 0; t.blank += x.blank; t.other += x.other || 0;
    });
    return t;
  }

  function pct(v) { return v == null ? '-' : (Math.round(v * 10) / 10).toFixed(1) + '%'; }

  /* ---------- xlsx 시트 분석 (그리드 입력, 파싱은 SheetJS가 담당) ---------- */
  function cellStr(v) { return v == null ? '' : String(v).trim(); }

  function analyzeSheetGrid(name, grid) {
    var warnings = [];
    var headerIdx = -1, col = {}, i, j;
    for (i = 0; i < grid.length; i++) {
      var cells = (grid[i] || []).map(cellStr);
      if (cells.indexOf('Step') >= 0 && cells.indexOf('Expected Result') >= 0) {
        headerIdx = i;
        cells.forEach(function (c, idx) { if (c && col[c] == null) col[c] = idx; });
        break;
      }
    }
    if (headerIdx < 0) {
      return { name: name, recognized: false, rows: 0, columns: [], totals: emptyTotals(),
               issues: [], versions: { android: [], ios: [] }, warnings: ['TC 헤더(Step/Expected Result)를 찾지 못해 집계에서 제외했습니다.'] };
    }
    var sub = (grid[headerIdx + 1] || []).map(cellStr);
    var resultStart = col['Result'];
    var issueCol = col['Issue No.'];
    var commentCol = col['Comments'];
    var resultCols = [];
    if (resultStart != null) {
      var end = issueCol != null ? issueCol : (grid[headerIdx] || []).length;
      for (j = resultStart; j < end; j++) {
        var nm = sub[j] || cellStr((grid[headerIdx] || [])[j]) || ('결과 열 ' + (j + 1));
        resultCols.push({ idx: j, name: nm.replace(/\s*\n\s*/g, ' ') });
      }
    }
    if (!resultCols.length) warnings.push('Result 열을 찾지 못했습니다.');

    var stepCol = col['Step'];
    var dataRows = [];
    for (i = headerIdx + 2; i < grid.length; i++) {
      if (cellStr((grid[i] || [])[stepCol]) !== '') dataRows.push(grid[i]);
    }
    var columns = resultCols.map(function (rc) {
      var c = { name: rc.name, pass: 0, fail: 0, na: 0, block: 0, blank: 0, other: 0 };
      dataRows.forEach(function (r) { c[normResult(r[rc.idx])]++; });
      return c;
    });
    var totals = emptyTotals();
    totals.rows = dataRows.length; totals.cols = columns.length;
    columns.forEach(function (c) {
      totals.pass += c.pass; totals.fail += c.fail; totals.na += c.na;
      totals.block += c.block; totals.blank += c.blank; totals.other += c.other;
    });
    var performed = totals.pass + totals.fail;
    columns.forEach(function (c) {
      if (dataRows.length && performed > 0 && c.blank / dataRows.length >= 0.8) {
        warnings.push('"' + c.name + '" 열이 ' + c.blank + '/' + dataRows.length + '건 비어 있습니다. 결과 열 1개 미수행/비대상 의심 — 수행률 계산에서 이 열을 빼야 하는지 확인하세요.');
      }
    });
    if (totals.other) warnings.push('PASS/FAIL/N/A/Block으로 인식되지 않은 결과값이 ' + totals.other + '건 있습니다. 미수행으로 계산됩니다.');

    var issueMap = {}, issues = [];
    dataRows.forEach(function (r) {
      if (issueCol == null) return;
      var raw = cellStr(r[issueCol]);
      if (!raw) return;
      var tokens = raw.match(/[A-Z][A-Z0-9]+-\d+/g) || [raw];
      tokens.forEach(function (tok) {
        if (!issueMap[tok]) {
          issueMap[tok] = 1;
          issues.push({ no: tok, comment: commentCol != null ? cellStr(r[commentCol]).split('\n')[0] : '' });
        }
      });
    });

    var versions = { android: [], ios: [] };
    resultCols.forEach(function (rc) {
      var vm = rc.name.match(/v?\d+\.\d+\.\d+(?:\s*\([^)]*\))?/);
      var label = vm ? (vm[0].charAt(0) === 'v' ? vm[0] : 'v' + vm[0]) : rc.name;
      if (/android|APP_And|AND_APP/i.test(rc.name) && versions.android.indexOf(label) < 0) versions.android.push(label);
      if (/ios/i.test(rc.name) && versions.ios.indexOf(label) < 0) versions.ios.push(label);
    });

    return { name: name, recognized: true, rows: dataRows.length, columns: columns, totals: totals,
             issues: issues, versions: versions, warnings: warnings };
  }

  var EXCLUDED_SHEETS = { 'History': 1, 'Summary': 1, '리뷰': 1 };
  function analyzeWorkbook(sheets) {
    var analyzed = [], byName = {};
    (sheets || []).forEach(function (sh) {
      if (EXCLUDED_SHEETS[sh.name]) return;
      var a = analyzeSheetGrid(sh.name, sh.grid || []);
      analyzed.push(a); byName[sh.name] = a;
    });
    var summaryWarnings = [], seen = {};
    (sheets || []).forEach(function (sh) {
      if (sh.name !== 'Summary') return;
      (sh.grid || []).forEach(function (row) {
        (row || []).forEach(function (cell) {
          var f = cellStr(cell);
          var m = f.match(/COUNT\(\s*'?([^'!]+)'?![A-Z]+(\d+):[A-Z]+(\d+)\)/i);
          if (!m) return;
          var target = byName[m[1].trim()];
          if (!target || !target.recognized) return;
          var rangeRows = parseInt(m[3], 10) - parseInt(m[2], 10) + 1;
          var key = target.name + '|' + rangeRows;
          if (seen[key]) return; seen[key] = 1;
          if (rangeRows < target.rows) {
            summaryWarnings.push('Summary 수식의 TOTAL 범위가 ' + rangeRows + '행까지만 세는데 "' + target.name +
              '" 탭 실제 TC는 ' + target.rows + '행입니다. Summary 수행률이 실제보다 높게 나올 수 있습니다.');
          }
        });
      });
    });
    return { sheets: analyzed, summaryWarnings: summaryWarnings };
  }

  /* ---------- 보고 문장 (실물 양식, 수행률 수치 없음) ---------- */
  var REPORT_TITLES = {
    qa: 'QA서버 검증 완료 보고 드립니다.',
    stg: 'STG 서버 검증 완료 보고 드립니다.',
    prd: '운영 모니터링 완료 보고 드립니다.'
  };
  function buildReport(input) {
    input = input || {};
    var placeholders = [], warnings = [], lines = [];
    function need(label, value) {
      var v = String(value == null ? '' : value).trim();
      if (!v) { placeholders.push(label); return '[' + label + ']'; }
      return v;
    }
    var mention = String(input.mention || '').trim();
    if (mention) lines.push(mention);
    lines.push(REPORT_TITLES[input.reportType] || REPORT_TITLES.qa);
    lines.push('');
    lines.push('• 테스트 환경 : ' + need('테스트 환경', input.env));
    var pf = input.platforms || {};
    var platformLines = [];
    if (!pf.android || pf.android.on !== false) platformLines.push('◦ Android: ' + need('Android 버전', pf.android && pf.android.version));
    if (!pf.ios || pf.ios.on !== false) platformLines.push('◦ iOS: ' + need('iOS 버전', pf.ios && pf.ios.version));
    if (!pf.mw || pf.mw.on !== false) platformLines.push('◦ MW : ' + (String((pf.mw && pf.mw.text) || '').trim() || 'Chrome, Safari, 삼성인터넷'));
    if (platformLines.length) { lines.push('• APP'); platformLines.forEach(function (l) { lines.push('  ' + l); }); }

    var dTotal = String(input.defectTotal == null ? '' : input.defectTotal).trim();
    if (!dTotal) placeholders.push('defect 총건수');
    var defectLine = '• defect : 총 ' + (dTotal || '[defect 총건수]') + '건';
    if (input.hasRemaining) {
      var dRemain = String(input.defectRemaining == null ? '' : input.defectRemaining).trim();
      if (!dRemain) placeholders.push('잔여 건수');
      defectLine += ' / 잔여 ' + (dRemain || '[잔여 건수]') + '건';
    }
    lines.push(defectLine);

    var notes = splitLines(input.notes);
    if (notes.length) {
      lines.push('• 특이사항 :');
      notes.forEach(function (n) { lines.push('  ◦ ' + n); });
    } else lines.push('• 특이사항 : 없음');

    if (input.hasRemaining) {
      lines.push('• 잔여 이슈');
      var rem = splitLines(input.remainingIssues);
      if (rem.length) rem.forEach(function (r) { lines.push('  ◦ ' + r); });
      else { placeholders.push('잔여 이슈 목록'); lines.push('  ◦ [잔여 이슈 목록]'); }
    }

    var checks = splitLines(input.checks);
    if (input.evidence === 'none') {
      lines.push('• 확인 내용');
      if (checks.length) checks.forEach(function (c) { lines.push('  ◦ ' + c); });
      else {
        placeholders.push('확인 내용 (필수)');
        warnings.push('TC가 없는 보고는 확인 내용이 필수입니다. 확인 내용을 입력하세요.');
        lines.push('  ◦ [확인 내용 (필수)]');
      }
    } else if (checks.length) {
      lines.push('• 확인 내용');
      checks.forEach(function (c) { lines.push('  ◦ ' + c); });
    }

    if (input.evidence === 'cl' || input.evidence === 'tc') {
      lines.push('• 자세한 사항은 하기 URL의 CL 확인 부탁 드립니다');
      lines.push('  ◦ CL ' + need('CL URL', input.clUrl || input.linkUrl));
    }
    return { text: lines.join('\n'), placeholders: placeholders, warnings: warnings };
  }
  function splitLines(s) {
    if (Array.isArray(s)) return s.map(function (x) { return String(x).trim(); }).filter(Boolean);
    return String(s == null ? '' : s).split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
  }

  /* ---------- 기획서 → TC 초안 (규칙 기반) ---------- */
  var AMBIGUOUS = /TBD|미정|추후|협의|검토\s*중|확인\s*필요|결정\s*필요/i;

  function splitRequirements(text) {
    var reqs = [], heading = '', ambiguous = [];
    String(text || '').split('\n').forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      if (AMBIGUOUS.test(line)) ambiguous.push(line);
      var h = line.match(/^#{1,6}\s*(.+)$/) || line.match(/^\[(.+)\]$/) || line.match(/^■\s*(.+)$/);
      if (h) { heading = h[1].trim(); return; }
      var body = line.replace(/^[-*•·]\s*/, '').replace(/^\d+[.)]\s*/, '').trim();
      if (body.length < 4) return;
      // 콜론으로 끝나는 짧은 줄은 소제목으로 간주
      if (/:$/.test(body) && body.length <= 30) { heading = body.replace(/:$/, ''); return; }
      reqs.push({ text: body, heading: heading });
    });
    return { requirements: reqs, ambiguous: ambiguous };
  }

  function shortTitle(text) {
    var t = text.replace(/\s+/g, ' ').trim();
    return t.length > 45 ? t.slice(0, 45) + '…' : t;
  }
  function numbersIn(text) {
    var m = text.match(/\d[\d,]*(?:\.\d+)?/g);
    return m ? m.join(', ') : '';
  }

  // 패턴 정의: [정규식, 라벨, Priority, 케이스 생성 함수]
  // Priority 휴리스틱(P1: 등록/수정/삭제/필수/중복/상태/에러 차단, P2: 검색/정렬/필터/노출/경계값, P3: 취소/결과없음/초기화)은 임의 규칙이며 UI에 공개한다.
  var PATTERNS = [
    { re: /등록|생성|추가|신규/, label: '등록', cases: function (r) { return [
      { kind: '정상 등록', p: 'P1',
        steps: ['대상 화면에 진입한다', '필수 항목을 모두 유효한 값으로 입력한다', '[등록/저장] 버튼을 선택한다'],
        expected: '- 입력한 값 그대로 등록이 완료된다\n  > 완료 안내가 노출되고 목록/상세에 방금 등록한 항목이 표시된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '유효한 입력값 1세트' },
      { kind: '등록 취소', p: 'P3',
        steps: ['등록 화면에서 값을 입력한다', '[취소] 또는 뒤로가기를 선택한다'],
        expected: '- 등록되지 않고 이전 화면으로 이동한다\n  > 목록에 입력 중이던 항목이 추가되지 않는다',
        data: '-' }
    ]; } },
    { re: /수정|변경|편집/, label: '수정', cases: function (r) { return [
      { kind: '정상 수정', p: 'P1',
        steps: ['기존 항목의 수정 화면에 진입한다', '기존 값이 그대로 표시되는지 확인한다', '값을 변경하고 [저장]을 선택한다'],
        expected: '- 변경한 값으로 수정이 완료된다\n  > 목록/상세에 변경값이 반영되고, 변경하지 않은 항목은 기존값을 유지한다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '기존 항목 1건, 변경값 1세트' },
      { kind: '수정 취소 시 기존값 유지', p: 'P3',
        steps: ['수정 화면에서 값을 변경한다', '[취소]를 선택한다', '상세/목록에서 값을 다시 확인한다'],
        expected: '- 변경 내용이 반영되지 않는다\n  > 기존값이 그대로 유지된다',
        data: '기존 항목 1건' }
    ]; } },
    { re: /삭제|제거/, label: '삭제', cases: function (r) { return [
      { kind: '정상 삭제', p: 'P1',
        steps: ['삭제 대상 항목을 선택한다', '[삭제]를 선택한다', '확인 팝업에서 [확인]을 선택한다'],
        expected: '- 항목이 삭제된다\n  > 목록/검색 결과에서 더 이상 노출되지 않는다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '삭제 대상 항목 1건' },
      { kind: '삭제 취소', p: 'P3',
        steps: ['[삭제]를 선택한다', '확인 팝업에서 [취소]를 선택한다'],
        expected: '- 삭제되지 않는다\n  > 항목이 목록에 그대로 남아 있다',
        data: '삭제 대상 항목 1건' }
    ]; } },
    { re: /검색|조회/, label: '검색', cases: function (r) { return [
      { kind: '조건 검색', p: 'P2',
        steps: ['검색 조건을 입력/선택한다', '[검색]을 선택한다'],
        expected: '- 조건에 맞는 항목만 조회된다\n  > 조건과 무관한 항목은 노출되지 않는다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '조건에 맞는 항목, 맞지 않는 항목 각 1건 이상' },
      { kind: '검색 결과 없음', p: 'P3',
        steps: ['존재하지 않는 조건으로 검색한다'],
        expected: '- 결과 없음 안내가 노출된다\n  > 이전 검색 결과가 남아 있지 않다',
        data: '존재하지 않는 검색어' }
    ]; } },
    { re: /정렬/, label: '정렬', cases: function (r) { return [
      { kind: '정렬 순서', p: 'P2',
        steps: ['항목이 3건 이상 있는 목록에 진입한다', '정렬 기준을 선택한다'],
        expected: '- 선택한 기준의 순서대로 정렬된다\n  > 동점/동일값 항목의 순서도 기획서 기준을 따른다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '정렬 기준값이 서로 다른 항목 3건 이상' }
    ]; } },
    { re: /필터/, label: '필터', cases: function (r) { return [
      { kind: '필터 적용', p: 'P2',
        steps: ['필터 조건을 선택한다', '목록 결과를 확인한다'],
        expected: '- 선택한 조건에 맞는 항목만 노출된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '조건에 맞는 항목, 맞지 않는 항목 각 1건 이상' },
      { kind: '필터 초기화', p: 'P3',
        steps: ['필터를 적용한 상태에서 [초기화]를 선택한다'],
        expected: '- 필터가 해제되고 전체 목록이 다시 노출된다',
        data: '-' }
    ]; } },
    { re: /노출|표시|보여|숨김|비노출/, label: '노출', cases: function (r) { return [
      { kind: '노출 조건', p: 'P2',
        steps: ['노출 조건을 만족하는 상태로 대상 화면에 진입한다'],
        expected: '- 대상 요소가 노출된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '노출 조건을 만족하는 데이터' },
      { kind: '비노출 조건', p: 'P2',
        steps: ['노출 조건을 만족하지 않는 상태로 대상 화면에 진입한다'],
        expected: '- 대상 요소가 노출되지 않는다\n  > 빈 영역/레이아웃 깨짐이 없다',
        data: '노출 조건을 만족하지 않는 데이터' }
    ]; } },
    { re: /최대|최소|제한|이하|이상|미만|초과|자\s*이내|개까지|건까지/, label: '제한/경계값', cases: function (r) { var n = numbersIn(r); return [
      { kind: '경계값 이내', p: 'P2',
        steps: ['제한 경계값' + (n ? '(' + n + ')' : '') + '과 같은 값을 입력한다', '[저장]을 선택한다'],
        expected: '- 경계값까지는 정상 저장된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '경계값과 같은 입력값' },
      { kind: '경계값 초과 차단', p: 'P1',
        steps: ['제한을 초과하는 값을 입력한다', '[저장]을 선택한다'],
        expected: '- 저장이 차단된다\n  > 제한 안내/에러 문구가 기획서 문구 그대로 노출된다\n  > 입력값이 사라지지 않는다',
        data: '경계값+1 입력값' }
    ]; } },
    { re: /중복/, label: '중복', cases: function (r) { return [
      { kind: '중복 차단', p: 'P1',
        steps: ['이미 존재하는 값과 동일한 값을 입력한다', '[저장]을 선택한다'],
        expected: '- 저장이 차단된다\n  > 중복 안내 문구가 기획서 문구 그대로 노출된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '기존 항목과 동일한 값' },
      { kind: '중복 아닌 값 정상 저장', p: 'P2',
        steps: ['기존 값과 다른 값을 입력한다', '[저장]을 선택한다'],
        expected: '- 정상 저장된다',
        data: '기존 항목과 다른 값' }
    ]; } },
    { re: /필수/, label: '필수값', cases: function (r) { return [
      { kind: '필수값 누락 차단', p: 'P1',
        steps: ['필수 항목을 비워 둔 채 [저장]을 선택한다'],
        expected: '- 저장이 차단된다\n  > 누락된 필수 항목에 안내 문구가 노출된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '필수 항목 빈 값' }
    ]; } },
    { re: /에러|오류|실패|차단|불가|막/, label: '에러', cases: function (r) { return [
      { kind: '에러 문구 및 상태 유지', p: 'P1',
        steps: ['에러가 발생하는 조건을 만든다', '해당 동작을 수행한다'],
        expected: '- 기획서에 정의된 에러 문구가 그대로 노출된다\n  > 화면 상태/입력값이 유지되고, 잘못된 데이터가 저장되지 않는다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '에러 유발 조건' }
    ]; } },
    { re: /상태|활성|비활성|토글|ON|OFF|켜|끄/, label: '상태 변경', cases: function (r) { return [
      { kind: '상태 변경 반영', p: 'P1',
        steps: ['상태를 변경한다', '[저장] 후 목록/상세와 연동 화면을 확인한다'],
        expected: '- 변경한 상태가 저장되고 연동 화면에도 반영된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '상태 변경 대상 1건' },
      { kind: '상태 변경 취소', p: 'P3',
        steps: ['상태를 변경한 뒤 저장하지 않고 이탈한다'],
        expected: '- 기존 상태가 유지된다',
        data: '상태 변경 대상 1건' }
    ]; } },
    { re: /권한/, label: '권한', cases: function (r) { return [
      { kind: '권한 없음 차단', p: 'P1',
        steps: ['권한 없는 계정으로 대상 화면/기능에 접근한다'],
        expected: '- 접근이 차단되거나 기능이 노출되지 않는다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '권한 없는 계정' }
    ]; } },
    { re: /업로드|첨부|이미지|파일/, label: '파일', cases: function (r) { return [
      { kind: '정상 업로드', p: 'P2',
        steps: ['허용 형식/용량의 파일을 첨부한다', '[저장]을 선택한다'],
        expected: '- 파일이 정상 첨부/노출된다\n- 기획서 요구사항이 그대로 반영된다: ' + r,
        data: '허용 형식 파일 1개' },
      { kind: '허용 외 파일 차단', p: 'P2',
        steps: ['허용되지 않은 형식 또는 용량 초과 파일을 첨부한다'],
        expected: '- 첨부가 차단되고 안내 문구가 노출된다',
        data: '허용 외 형식/용량 초과 파일' }
    ]; } }
  ];

  var MAX_CASES = 500; // 임의 상한 (UI 공개)

  function generateTCs(text, opts) {
    opts = opts || {};
    var parsed = splitRequirements(text);
    var rows = [], seen = {};
    parsed.requirements.forEach(function (req) {
      var matched = PATTERNS.filter(function (p) { return p.re.test(req.text); });
      var caseList = [];
      if (!matched.length) {
        caseList.push({ label: '기본 동작', kind: '정상 동작', p: 'P2',
          steps: ['대상 화면에 진입한다', '기획서 요구사항대로 동작을 수행한다'],
          expected: '- 기획서 요구사항대로 동작한다: ' + req.text + '\n  > 화면 표시와 저장 결과가 요구사항과 일치한다',
          data: '-' });
      } else {
        matched.forEach(function (p) {
          p.cases(req.text).forEach(function (c) { c.label = p.label; caseList.push(c); });
        });
      }
      caseList.forEach(function (c) {
        var key = req.text + '|' + c.label + '|' + c.kind;
        if (seen[key] || rows.length >= MAX_CASES) return;
        seen[key] = 1;
        rows.push({
          priority: c.p,
          component: opts.component || '',
          category1: opts.category1 || '',
          category2: req.heading || '',
          category3: c.label,
          target: shortTitle(req.text) + ' - ' + c.kind,
          pre: '대상 화면/기능에 접근 가능한 계정으로 로그인된 상태',
          step: c.steps.map(function (s, i) { return (i + 1) + '. ' + s; }).join('\n'),
          expected: c.expected,
          testData: c.data,
          comments: '규칙 기반 초안 - 검토 필요', writer: opts.writer || '', executor: opts.executor || ''
        });
      });
    });
    rows.forEach(function (r, i) { r.no = i + 1; });
    return { rows: rows, ambiguous: parsed.ambiguous, requirementCount: parsed.requirements.length,
             truncated: rows.length >= MAX_CASES };
  }

  var DEFAULT_RESULT_COLS = ['APP_And', 'APP_iOS', 'Chrome', 'Safari', '삼성인터넷'];
  function tcHeaders(opts) {
    opts = opts || {};
    var resultCols = (opts.resultCols && opts.resultCols.length) ? opts.resultCols : DEFAULT_RESULT_COLS;
    var head = ['No'];
    if (opts.priority) head.push('Priority');
    head = head.concat(['Component', 'Category1', 'Category2', 'Category3', '검증대상',
      'Pre-Conditions', 'Step', 'Expected Result', 'Test Data']);
    resultCols.forEach(function (c) { head.push('Result'); });
    return head.concat(['Issue No.', 'Comments', 'TC 작성자', 'TC 수행자']);
  }
  function tcSubHeaders(opts) {
    opts = opts || {};
    var resultCols = (opts.resultCols && opts.resultCols.length) ? opts.resultCols : DEFAULT_RESULT_COLS;
    var sub = [''];
    if (opts.priority) sub.push('');
    sub = sub.concat(['', 'Category1', 'Category2', 'Category3', '', '', '', '', '']);
    resultCols.forEach(function (c) { sub.push(c); });
    return sub.concat(['', '', '', '']);
  }
  var TC_HEADERS = tcHeaders();

  function tsvCell(v) {
    var s = String(v == null ? '' : v);
    return /[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function tcRowCells(r, opts) {
    opts = opts || {};
    var resultCols = (opts.resultCols && opts.resultCols.length) ? opts.resultCols : DEFAULT_RESULT_COLS;
    var cells = [r.no];
    if (opts.priority) cells.push(r.priority);
    cells = cells.concat([r.component, r.category1, r.category2, r.category3, r.target,
      r.pre, r.step, r.expected, r.testData]);
    resultCols.forEach(function () { cells.push(''); });
    return cells.concat(['', r.comments, r.writer || '', r.executor || '']);
  }
  // pasteMode: 'full'(헤더 2단 포함, A1) / 'data'(헤더 없이 B7, No 포함) / 'keepNo'(No 제외, C7 - No 자동수식 유지)
  function tcsToTSV(rows, opts) {
    if (typeof opts === 'boolean') opts = { includeHeader: opts };
    opts = opts || {};
    var mode = opts.pasteMode || (opts.includeHeader === false ? 'data' : 'full');
    var lines = [];
    if (mode === 'full') {
      lines.push(tcHeaders(opts).map(tsvCell).join('\t'));
      lines.push(tcSubHeaders(opts).map(tsvCell).join('\t'));
    }
    rows.forEach(function (r) {
      var cells = tcRowCells(r, opts);
      if (mode === 'keepNo') cells = cells.slice(1);
      lines.push(cells.map(tsvCell).join('\t'));
    });
    return lines.join('\n');
  }

  return {
    parseTSVRows: parseTSVRows, parseScopeTSV: parseScopeTSV, manualTotals: manualTotals,
    manualWarnings: manualWarnings, calcStats: calcStats, aggregate: aggregate, pct: pct,
    buildReport: buildReport, analyzeSheetGrid: analyzeSheetGrid, analyzeWorkbook: analyzeWorkbook,
    REPORT_TITLES: REPORT_TITLES, splitRequirements: splitRequirements, generateTCs: generateTCs,
    tcsToTSV: tcsToTSV, tcHeaders: tcHeaders, tcSubHeaders: tcSubHeaders, tcRowCells: tcRowCells,
    TC_HEADERS: TC_HEADERS, DEFAULT_RESULT_COLS: DEFAULT_RESULT_COLS, MAX_CASES: MAX_CASES
  };
});
