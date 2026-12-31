# 생활 장부 — 작업 안내

이 저장소는 공개 저장소예요. 금액·계획 같은 개인 정보는 여기에 적지 말고, 장부 데이터(Supabase)나 대화에만 두세요.

## 대화 역할 나누기
- **앱 개선 대화**: 화면·기능·코드 수정, 배포. **main에 바로 push하지 않아요**: 브랜치 → PR → GitHub 시험(`test`, `npm test`와 같음) 통과 → 준석 님 허락 → 병합 = GitHub Pages 배포. 서버 SQL 적용도 준석 님 허락 뒤. 장부 데이터는 테스트 목적 외에는 건드리지 않아요.
- **가계부 대화**: 지출·수입·할 일 기록, 예산·현황 질문, 월 결산. 코드는 수정하지 않아요. 앱 수정이 필요하면 "앱 개선 대화에서 요청해 주세요"라고 안내해요.

## 데이터 읽고 쓰기
`tools/db.py`로만 접근해요 (Supabase REST, 비밀 키는 네트워크 프록시가 `apikey` 헤더에 넣어줌 — 키 값을 찾거나 출력하지 않기).
**이 DB에는 친구 계정 데이터도 있어요.** 사용자는 항상 본인 계정 기준으로 물어봐요. `db.py`는 모든 조회·수정에 본인 owner 조건을 붙이니, curl로 직접 부를 때도 반드시 `owner=eq.<OWNER>`를 넣으세요.

```
python3 tools/db.py list <collection> [YYYY-MM]
python3 tools/db.py get <collection> <id>
python3 tools/db.py create <collection> <id> '<json>'   # 이미 있으면 "exists"
python3 tools/db.py update <collection> <id> '<json>' [version]   # 필드 병합
python3 tools/db.py delete <collection> <id>
```

컬렉션: `expenses`, `income`(월별), `fixed`, `invest`, `debts`, `plans`(월별 일정 예산), `todos`, `dcLog`, `investSnap`, `settings`(`main`: varBudget, incenMonthly, m1Name, m2Name).
- 투자(2026-12-09): `investDaily`(id `YYYY-MM-DD`, {hp, hv = 수량 있는 종목 원금·평가액, principal = 넣은 돈(종목 원금 + 현금성 잔액), value, debt = 부채 추정, realized = 그날 적은 매도 실현손익, kospi = 서버가 넣는 지수}) — 앱이 열린 날 합계를 남기고 투자 탭의 순자산 추이·시간가중수익률에 씀. `investTrades`({inv, name, side:"buy"|"sell", qty, price, fee, amount, realized, date, memo}) — 매매 기록, 저장하면 해당 invest 문서의 qty·principal·avgPrice(이동평균)·realized를 고침. invest 문서 선택 칸: `theme`(테마 비중), `target`·`stop`(목표가·손절가), `realized`(누적 실현손익), `paid`(월급날 납입을 기록한 마지막 달 `YYYY-MM`, 앱이 넣음).

## 기록 규칙
- 지출 문서: `{date:"YYYY-MM-DD", month:"YYYY-MM", amount, method:"인센"|"토스"|"신한"|"신한신용", category, memo, plan:"", reimb:0, reimbDone:false, unplanned:false, selfcare:false, createdAt:<ms>}`. id는 짧은 무작위 문자열.
- 분류: 식비, 카페·간식, 교통, 약속·모임, 쇼핑, 생활용품, 의료·건강, 자기계발, 경조사, 기타.
- 정산 받을 돈은 `reimb`에 적고, 받으면 `reimbDone:true`. 예산·분석은 내 몫(amount − reimb), 인센 잔액은 결제 총액 기준.
- 일정 관련 지출은 `plan`에 그 달 plans 문서 id.
- `unplanned`: 계획 없던 충동 소비. `selfcare`: 나를 위한 소비(지난달 아낀 돈에서 씀, 예산 속도에서 제외).
- `essential`: 비정기 필수(2026-12-22) — 세금·보험료·면허·협회비·의무 보수교육처럼 금액·시기를 내가 못 바꾸는 돈. 생활비(변동비) 예산·속도에서 빼고, 총지출·카드값·분류 합계에는 그대로. 기록은 결제한 달에 둠(카드값 빠지는 달로 옮기지 않음). 골라 듣는 강의·책·평소 병원비·경조사비는 해당 없음. `selfcare`·`unplanned`와 함께 켜지 않음.
- 신한은 둘로 나눔(2026-12-25): 저장 값 `신한` = 신한 체크(쓴 날 통장에서 빠짐), `신한신용` = 신한 신용(카드값 나가는 날 빠짐). `settings/main`의 `m4Name`이 있을 때만 켜지고 `cardDay`(기본 10), `cardFrom`(나눈 날, 그 전 `신한` 기록은 이름을 '신한'으로 보여 줌), `m2Old`. 켜져 있으면 고정비도 `method` 글자로 갈라 '신한카드'는 카드값에, '신한체크'·'신한 통장 …'은 결제일에 신한 통장에서 뺌 → 고정비를 지출로 또 적지 않음. 이용기간은 신한카드 표(10일 = 전전월 27일~전월 26일), 주말이면 월요일. 계산은 앱 `cardFlow`·`billDate`, `tools/snapshot.py`도 같음.
- 결제수단: 인센(충전식 회사 카드) → 다 쓰면 토스(생활비 체크카드, settings.m3Name이 있을 때) · 신한(마이너스통장, 주로 고정비). 체크카드 결제는 `link`가 같은 invest 통장(baseAmount − baseAt 이후 그 결제수단 지출 + 그 통장으로 고른 수입)에 자동 반영돼요. 신한 통장은 `link:"신한"`, 토스 통장은 `link:"토스"`. 통장 잔액을 고칠 땐 `baseAmount`와 `baseAt`(현재 ms)을 함께 바꿔요.
- 결제수단 고르기 습관 (말이 없을 때): 대리 → 토스(계좌이체), 카페·커피 만원 이상 → 인센, 만원 미만 → 토스(폰 결제). 그 밖은 인센, 이번 달 인센 한도를 넘으면 토스(개인 스킬 `biseo`와 같은 규칙). 저장 값도 "토스"예요(2026-12-12에 예전 "카카오"를 바꿈, 앱은 남은 "카카오"도 토스로 읽음).
- 자동 입력(2026-12-30, `supabase/8_card_ingest.sql`): 단축어가 보낸 결제 문자·알림을 서버 `card_ingest`가 읽어 `sms-*` 지출(`auto:true`, `reviewed:false`)로 적고, 겹친 결제·고정비·출금 후보·취소·못 읽은 글은 지출 대신 `autoBox`에 `kind`로 둠. 대화로 지출을 적기 전에 같은 날·금액의 `sms-*`가 있는지 먼저 봄.
- 자동 기록 알림(`supabase/9_auto_notify.sql`): 새 자동 지출·`autoBox`가 생기면 1분 뒤 Claude 예약 작업을 한 번 깨움. 주소는 `notify_targets`, 토큰은 Vault(꺼내 보지 않음), 보낸 상태는 `notify_queue`. 끄기는 `notify_targets.enabled = false`.
- 삭제한 `sms-*` 지출은 `smsSkip/<id>`를 남겨 다시 들어오지 않게 해요.

## 캡처 사진으로 기록하기 (가계부 대화)
사용자가 카드 앱·문자·영수증 캡처를 올리면:
1. 사진에서 날짜·시간, 사용처, 금액, 결제수단(인센/신한), 승인·취소 여부를 읽어요. 취소 건은 원래 승인 건과 짝지어 빼요.
2. 분류는 위 10개 중에서 사용처를 보고 정하고, 그 날짜에 일정(plans)이 있으면 관련 지출에 연결해요. 밤 9시~새벽 4시 배달앱은 `unplanned` 후보로 표시해요.
3. **쓰기 전에** 같은 날짜·금액의 기존 지출을 조회해 겹치는 건 "이미 있음"으로 빼고, 나머지를 표(날짜·사용처·금액·결제수단·분류)로 보여준 뒤 확인을 받아요. 사용자가 "그대로 넣어"처럼 미리 허락했으면 바로 기록해요.
4. 기록 후 추가 건수와 이번 달 남은 변동비·인센 잔액을 한 줄로 알려줘요. 글씨가 잘려 확실하지 않은 값은 추측하지 말고 물어봐요.

## 대화 옆 요약 페이지
"장부 갱신해줘" → `python3 tools/snapshot.py <폴더>`로 CSV를 만들고, 요약 아티팩트에 바뀐 파일만 새로 올려 데이터셋 `source.url`을 바꾼 뒤 예전 파일은 지워요.

## 디자인 (2026-12-05)
- 화면을 만들거나 고치기 전에 개인 스킬 `app-design-rules`(공통 디자인 규칙)를 따른다. 스킬이 없는 환경이면 아래 줄만은 지킨다.
- unslop·impeccable은 화면 코드와 안내 문구에만 쓴다. 사용자가 입력한 장부 기록(메모·사용처·금액)과 회고 글은 어떤 도구로도 고치거나 다듬지 않는다.
- 이 앱의 색·글꼴은 유지한다: 바탕 `--bg`, 파랑 `--accent`, Pretendard·숫자 SF, 오름 빨강/내림 파랑, 카드 모서리 20.
- 순서: `npx impeccable detect` → 변경 목록 확인받기 → `/unslop` → 390px·1440px, 라이트·다크 확인 → PR(시험 통과) → 병합(배포).

## 요청 처리 규칙
- 오타·조회·지시가 분명한 일은 묻지 않고 바로 한다.
- 목적·대상·완료 기준이 빠져 결과가 갈릴 때만 선택 카드로 한 번 묻는다. 길게 짚어야 할 때만 `interview-me`를 쓰고, 확정된 의도는 `docs/intent/<주제>.md`에 남긴다.
- superpowers brainstorming 같은 "먼저 묻기" 절차 스킬도 이 규칙을 따른다(따로 다시 묻지 않음).

## 남은 일
- **2026-12-22 전체 점검: `docs/점검_2026-12-22.md`** — 8건 모두 코드는 고침. 남은 것: `supabase/3_summary.sql`(2·5번)·`4_quick_add_v2.sql`(7번) 서버 적용(준석 님 허용 뒤)

## 최근 결정
- 2026-12-31: 요약의 인센 카드에 통장 잔액 줄을 붙임(`vAcctLeft`). 순서는 인센 → 토스 → 신한, 값은 투자 탭의 연결 통장(`invest.link`)과 같음. 지금 잔액이라 이번 달 화면에만 보임.
- 2026-12-29: 수입 목록에서 이름에 캐시백·페이백·이자가 든 1만 원 미만 기록은 2건부터 그 달 합계 한 줄로 묶어 보여 줌(`incRows`, 누르면 펼침). 화면에서만 묶고 기록·합계·통장 잔액·날짜 카드는 그대로. 기록하는 쪽은 지금처럼 건별로 적음.
- 2026-12-22: 예산·인센 한도·고정비 금액을 바꾸면 바꾼 달부터 적용. 지금 값은 언제나 위 칸(`varBudget`·`incenMonthly`·고정비 `amount`)이라 db.py·대화로 바꿔도 이번 달에 반영되고, 지난 값만 `settings.hist`·고정비 `amounts`에 `{바꾼 달: 바꾸기 전 값}`으로 남김(앱이 저장할 때 넣음). 고정비 `from`·`until`·`off`는 시작·멈춤 달. 지난 달 화면은 그때 값. 빠른 기록 `quick_add`는 id 글자 그대로, 남은 예산까지 받으려면 `quick_add_json`. 배포 전 `npm test`(PR마다 자동, SQL은 `tests/*.sql`을 빈 Postgres에서).
- 2026-12-22: 앱의 수정 저장(`update`)은 서버 함수 `docs_merge`(`supabase/6_docs_merge.sql`, 서버에 적용됨)로 바뀐 칸만 보냄. `set`은 새 기록 추가·삭제 되돌리기에만 씀. 실시간 연결이나 인터넷이 돌아오면 전부 다시 읽음.
- 2026-12-22: 매일 새벽 4:07(한국)에 계정별 전체 기록을 `docs_backups`에 보관(30일). 되살리기는 앱 설정 → 전체 백업·복원, 서버 함수 `docs_restore`(`supabase/7_backup.sql`, 서버에 적용됨). 같은 프로젝트 안이라 파일로도 받아 둘 것.
