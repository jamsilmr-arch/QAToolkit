# JHP QA 도구

개인 QA 업무 도구 정적 웹사이트. 서버 없이 브라우저 안에서만 동작한다.

- **수행률 집계**: TC xlsx 파일을 올리면 탭별로 PASS/FAIL/N/A/Block을 집계한다.
  TOTAL = 실제 TC 행수 × 결과 열 수, COVERAGE = PASS+FAIL,
  수행률 = (PASS+FAIL+N/A)/TOTAL, 성공률 = PASS/COVERAGE, 결함률 = FAIL/COVERAGE.
  Summary 수식의 TOTAL 범위가 실제 행수보다 짧으면 경고한다.
  TSV 붙여넣기/수동 입력 보조 모드도 있다.
- **보고 문장 생성**: 근거 유형(TC 있음 / 체크리스트(CL) 있음 / 둘 다 없음)에 따라
  링크 안내 줄과 확인 내용 필수 여부를 분기한다. Slack 붙여넣기용 복사 제공.
- **기획서 → TC 초안**: 규칙 기반 추출로 기존 TC 양식 TSV를 만든다.
  Priority 열은 기본 제외(옵션), 검증대상은 항상 포함. 붙여넣기 위치별 복사 모드 제공.

데이터는 서버로 전송되지 않고 브라우저 localStorage에만 저장된다. 업로드 파일 자체는 저장하지 않는다.

xlsx 파싱은 SheetJS(Apache License 2.0, `vendor/LICENSE.sheetjs`)를 번들해 외부 CDN 없이 동작한다.

테스트: `node tests/core.test.js`
