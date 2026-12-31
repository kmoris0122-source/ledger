# 장부 화면 시험 (1차 개선 6개 + 배포 전 수정 4개·확인 2개)

`index.html`의 화면 코드를 **그대로** 불러와 jsdom에서 돌리는 시험이에요.
Supabase는 가짜 클라이언트로 바꿔 끼우기 때문에 **실제 장부 데이터는 읽지도 쓰지도 않아요.**
기록은 모두 시험용 가짜 값(예: 김밥천국 12,000원)이고, 저장은 메모리 안에서만 일어나요.

## 돌리는 법

```
npm install jsdom     # 시험에만 쓰고 앱에는 들어가지 않아요
node tests/run-all.js
```
또는 `npm install && npm test` (PR·main에 올리면 GitHub Actions가 같은 시험을 돌려요)

## 파일

| 파일 | 보는 것 |
|---|---|
| `harness.js` | index.html을 읽어 바깥 감싸개만 풀고, jsdom·가짜 Supabase·메모리 DB를 붙임 |
| `item1-incen.test.js` | 인센 잔액을 결제수단 옆에 보여주기, 모자라면 바꾼 수단 알리기 (기록 창·빠른 입력 같은 함수) |
| `item2-night-delivery.test.js` | 밤 배달 '계획 외'는 오늘 지출일 때만, 완료 문구에서 바로 해제 |
| `item3-bulk-delete.test.js` | 가져온 기록·완료한 할 일을 지울 때 건수 먼저 + 되돌리기 |
| `item4-swipe-delete.test.js` | 60% 넘게 밀어도 지우지 않고 버튼만, 되돌리기 10초·다른 창을 열어도 유지 |
| `item5-duplicate.test.js` | 날짜·금액·가게가 모두 같을 때만 중복 경고 + [그래도 저장] |
| `item6-amount-calc.test.js` | 금액 칸 +1만·+5만·＋·− 와 계산 결과 미리보기, 잘못된 식은 저장하지 않기 |
| `item7-undo-toast.test.js` | 배포 전 1: 되돌리기 알림은 창을 열어도 남고, 제 시간에 저절로 사라짐 |
| `item8-dup-reset.test.js` | 배포 전 2: 금액·가게·날짜가 바뀌면 중복 경고를 숨기고 [그래도 저장] 권한도 풀기 (기록 창·빠른 입력) |
| `item9-again-mode.test.js` | 배포 전 3: '하나 더'로 저장하다 중복 경고가 떠도 [그래도 저장]이 '이어서 적기'로 감 |
| `item10-bulk-undo-partial.test.js` | 배포 전 4: 일부만 지워져 실패해도 이미 지운 가져온 기록·완료 항목을 [되돌리기]로 복구 |
| `item11-unplanned-ui.test.js` | 확인 1: [계획 외 해제]가 DB와 화면에 바로 반영 |
| `item12-fullwidth-amt.test.js` | 확인 2: 직접 입력한 전각 ＋·－·숫자도 금액 계산식으로 계산·저장 |
| `item17-month-settings.test.js` | 점검 5번: 예산·인센 한도·고정비를 바꾸면 바꾼 달부터, 지난 달은 그때 값 |
| `item18-essential.test.js` | 비정기 필수: 예산·속도·아낀 돈에서 빼고 총지출·카드값·분류에는 그대로, 기록 창 버튼, 요약 줄, 내보내기 칸 |
| `item14-payday.test.js` | 월급날 납입 창(한 번에 저장·두 번 더하지 않기), 시세 갱신과 겹친 저장, 판 날 수익률 |
| `item15-merge-sync.test.js` | 두 기기 동시 수정(바뀐 칸만 합치기·충돌), 연결 복구 뒤 놓친 변경 읽기, 통장 잔액 자동 저장 |
| `docs_merge.sql` | 서버 함수 `docs_merge`: 본인 기록만·버전 확인 (빈 시험용 Postgres에서만) |
| `item16-backup.test.js` | 전체 백업 파일 받기, 되살리기 미리보기·실패 안내, 다른 계정 파일 막기 |
| `item19-credit.test.js` | 신한 체크(쓴 날)·신한 신용(카드값 나가는 날) 나누기, 통장 고정비, 예전 기록 이름 |
| `item20-tiny-income.test.js` | 캐시백·페이백·이자(1만 원 미만)를 그 달 합계 한 줄로 묶기, 펼쳐서 고치기, 합계·기록은 그대로 |
| `summary_quick.sql` | 요약 함수(나를 위한 소비·달별 예산)·빠른 기록(토스·재전송·잘못된 열쇠) (빈 시험용 Postgres에서만) |
| `item21-auto-box.test.js` | 자동 입력 확인 칸: 겹친 결제·고정비·출금 후보·취소·못 읽은 알림 처리와 되돌리기 |
| `item22-acct-left.test.js` | 요약의 인센 카드 아래 토스·신한 통장 잔액: 순서, 누르면 고치기, 지난 달에는 숨김 |
| `card_ingest.sql` | 결제 문자·알림 읽기, 분류, 겹침·취소·고정비 처리 (빈 시험용 Postgres에서만) |
| `snapshot.test.py` | `tools/snapshot.py` 직접 계산: 나를 위한 소비·달별 예산·연결 통장 기준일 (`python3 tests/snapshot.test.py`) |
| `backup.sql` | 서버 백업·복원: 1,000건 넘는 기록·계정 분리·중간 실패 시 전부 취소 (빈 시험용 Postgres에서만) |

`harness.js`는 index.html의 바깥 `(() => { … })();` 감싸개만 풀어 시험이 앱 안의 함수를 부를 수 있게 해요.
앱 코드 자체는 손대지 않아요. 그래서 감싸개 모양이 바뀌면 harness가 "구조가 바뀌었나요?"라고 알려 줘요.
