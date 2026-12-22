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

print("\n✔ 스냅숏 계산 시험 통과" if not fails else f"\n{fails}개 실패"); sys.exit(1 if fails else 0)
