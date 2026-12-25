# tools/snapshot.py 직접 계산 시험 (2026-12-22 PR 26 검토 1·2·3번). 가짜 기록만 쓰고 실제 장부에는 접속하지 않아요.
#   python3 tests/snapshot.test.py
import csv, datetime as dt, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
os.environ["LEDGER_NO_RPC"] = "1"
import snapshot as S

KST = S.KST; now = dt.datetime.now(KST); cur = now.strftime("%Y-%m"); prev = S.shift(cur, -1)
def ms(y, mo, d, h=12): return int(dt.datetime(y, mo, d, h, tzinfo=KST).timestamp() * 1000)

def run(data, month=None):
    S.L = lambda col, *a: [dict(x) for x in data.get(col, []) if not a or x.get("month") == a[0]]
    out = tempfile.mkdtemp(); S.main(out, month)
    with open(os.path.join(out, "summary.csv"), encoding="utf-8") as f: return next(csv.DictReader(f))

fails = 0
def ok(c, msg):
    global fails; print(("  · " if c else "  ✘ ") + msg); fails += (not c)

# 2) 예산 100만, 전달 90만, 이번 달 일반 30만 + 나를 위한 15만 → 아낀 돈 10만만 빼서 남은 돈 65만
base = {"settings": [{"id": "main", "varBudget": 1000000}],
        "expenses": [{"id": "p", "month": prev, "date": prev + "-03", "amount": 900000},
                     {"id": "a", "month": cur, "date": cur + "-01", "amount": 300000},
                     {"id": "s", "month": cur, "date": cur + "-01", "amount": 150000, "selfcare": True}]}
r = run(base)
ok(r["left"] == "650000", f"나를 위한 소비는 지난달 아낀 돈만큼만 빼요: 남은 돈 {r['left']} (65만)")

# 4) 비정기 필수(세금 등)는 예산 사용에서 빼고, 합계 칸에 따로 (2026-12-22)
ess = {"settings": base["settings"], "expenses": base["expenses"] + [
    {"id": "t", "month": cur, "date": cur + "-01", "amount": 250000, "method": "신한", "essential": True},
    {"id": "pt", "month": prev, "date": prev + "-05", "amount": 200000, "essential": True}]}
r = run(ess)
ok(r["left"] == "650000" and r["essentialTotal"] == "250000", f"비정기 필수는 예산 밖: 남은 돈 {r['left']} (65만), 비정기 필수 {r['essentialTotal']}")

# 1) 지금 값은 위 칸. hist에는 바꾸기 전 값만 → 위 칸만 바꿔도 이번 달에 반영, 지난달은 그때 값
d1 = {"settings": [{"id": "main", "varBudget": 1200000, "hist": {cur: {"varBudget": 1000000}}}], "expenses": base["expenses"]}
r = run(d1)
ok(r["budget"] == "1200000" and r["left"] == "850000", f"이번 달 예산 = 위 칸 {r['budget']}, 아낀 돈은 지난달 예산(100만) 기준 → 남은 돈 {r['left']} (85만)")
r = run(d1, prev)
ok(r["budget"] == "1000000", f"지난달 예산 = 바꾸기 전 값 {r['budget']}")
d1["settings"][0]["varBudget"] = 1500000   # db.py·대화가 위 칸만 바꿈
r = run(d1)
ok(r["budget"] == "1500000", f"db.py처럼 위 칸만 바꿔도 이번 달 예산 {r['budget']}")

# 3) 연결 통장: 기록 날짜가 기준일보다 앞이면(늦게 적었어도) 빼지 않고, 뒤면 (먼저 적었어도) 뺌
y, mo = map(int, cur.split("-")); bd = min(now.day, 15)
link = {"settings": [{"id": "main", "varBudget": 1000000}],
        "invest": [{"id": "v", "link": "신한", "baseAmount": 1000000, "baseAt": ms(y, mo, bd)}],
        "expenses": [{"id": "e1", "month": cur, "date": f"{cur}-{bd - 1:02d}" if bd > 1 else f"{prev}-28", "amount": 10000, "method": "신한", "createdAt": ms(y, mo, bd, 20)},
                     {"id": "e2", "month": cur, "date": f"{cur}-{bd:02d}", "amount": 20000, "method": "신한", "createdAt": ms(y, mo, bd, 20)},
                     {"id": "e3", "month": cur, "date": f"{cur}-{bd:02d}", "amount": 40000, "method": "신한", "createdAt": ms(y, mo, bd, 8)}],
        "income": [{"id": "i1", "month": cur, "date": f"{cur}-{bd:02d}", "amount": 5000, "deposit": "v", "createdAt": ms(y, mo, bd, 20)}]}
r = run(link)
ok(r["shinhan"] == str(1000000 - 20000 + 5000), f"연결 통장 = 기준 − 기준 뒤 기록만 {r['shinhan']} (전날 기록·기준 전에 적은 같은 날 기록 제외)")

# 5) 신한 신용: 쓴 날이 아니라 카드값 나가는 날에 (2026-12-25). 결제일별 이용기간은 신한카드 표
ok([S.bill_date(d, p) for d, p in [("2026-12-22", 10), ("2026-12-26", 10), ("2026-12-27", 10), ("2026-11-30", 14), ("2026-11-12", 25), ("2026-11-11", 25)]]
   == ["2027-01-11", "2027-01-11", "2027-02-10", "2026-12-14", "2026-12-25", "2026-11-25"], "카드값 나가는 날 (주말이면 월요일)")
m2, m3 = S.shift(cur, -2), S.shift(cur, -3); ym = lambda m: tuple(map(int, m.split("-")))
credit = {"settings": [{"id": "main", "varBudget": 1000000, "m2Name": "신한 체크", "m4Name": "신한 신용", "cardDay": 1}],
          "invest": [{"id": "v", "link": "신한", "baseAmount": 1000000, "baseAt": ms(*ym(m2), 20)}],
          "expenses": [{"id": "c1", "month": m2, "date": m2 + "-10", "amount": 10000, "method": "신한신용"},   # 기준일 전에 썼어도 카드값은 지난달 초 → 뺌
                       {"id": "c0", "month": m3, "date": m3 + "-10", "amount": 70000, "method": "신한신용"},   # 기준일 전에 이미 나감
                       {"id": "c2", "month": cur, "date": cur + "-01", "amount": 90000, "method": "신한신용"}],  # 아직 안 나감
          "fixed": [{"id": "f", "name": "월세", "amount": 500, "payDay": 5, "method": "신한카드", "from": m2, "until": prev, "active": False},
                    {"id": "g", "name": "인터넷", "amount": 7, "payDay": 23, "method": "신한 통장 자동이체", "from": m2, "until": prev, "active": False}]}
r = run(credit); ok(r["shinhan"] == str(1000000 - 10000 - 500 - 7), f"신용은 카드값 날에, 통장 고정비는 결제일에: {r['shinhan']}")
credit["settings"][0].pop("m4Name"); r = run(credit); ok(r["shinhan"] == "1000000", "신용카드 이름을 비우면 예전처럼 고정비·카드값을 빼지 않음")

print("\n✔ 스냅숏 계산 시험 통과" if not fails else f"\n{fails}개 실패"); sys.exit(1 if fails else 0)
