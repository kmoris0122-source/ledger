#!/usr/bin/env python3
"""생활 장부 요약 스냅샷 → CSV (대화 옆 요약 페이지용). 앱의 calc/planCalc 규칙을 그대로 따름.
사용: python3 tools/snapshot.py <출력폴더> [YYYY-MM]

요약 숫자는 DB 함수 ledger_month_summary_for(supabase/3_summary.sql)가 있으면 그 값을 쓰고,
없거나 실패하면 아래 같은 규칙으로 직접 계산해요. (LEDGER_NO_RPC=1 이면 항상 직접 계산)
규칙 (앱 index.html과 같음):
  - 내 몫 = max(0, amount − reimb). 예산 사용·남은 돈·속도에서 '나를 위한 소비'(selfcare)는
    지난달 아낀 돈(예산 − 지난달 내 몫(나를 위한 소비·비정기 필수 제외))만큼만 빼고, 넘는 몫은 예산에 넣음 (앱 selfSplit)
  - '비정기 필수'(essential: 세금·보험료·의무 교육 등)는 예산 사용·속도에서 전부 빼고, 총지출·카드값(인센 사용)에는 그대로 둠
  - 결제수단이 비어 있으면 메모가 '[인센]'으로 시작할 때 인센, 아니면 신한
  - 인센 한도 설정이 없으면 0 (인센 카드 안 씀)
  - 분류는 앱 10개로 정규화 (허브 옛 값 카페·간식 등 보정, 모르는 값 → 기타)
  - 연결 통장 = 기준 잔액 − 기준 시각 이후 그 결제수단 지출(가져온 기록 제외, 최근 3개월) + 그 통장으로 고른 수입
    신용카드 이름(m4Name)을 적었으면 신한 통장에서 카드값(신한신용 지출·카드 고정비)은 나가는 날, 통장 고정비는 결제일에 뺌 (앱 cardFlow)
"""
import csv, json, os, re, subprocess, sys, calendar, datetime as dt, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
KST = dt.timezone(dt.timedelta(hours=9))
VAR_CATS = ["식비", "카페·간식", "교통", "약속·모임", "쇼핑", "생활용품", "의료·건강", "자기계발", "경조사", "기타"]
HUB_CATS = {"카페": "카페·간식", "간식": "카페·간식", "약속": "약속·모임", "모임": "약속·모임", "의료": "의료·건강", "건강": "의료·건강"}

def L(col, *a):
    return [dict(id=r["id"], **r["data"]) for r in json.loads(subprocess.check_output(["python3", os.path.join(HERE, "db.py"), "list", col, *a]))]

def rpc_summary(month):
    """DB 요약 함수 호출. 함수가 아직 없거나 실패하면 None."""
    if os.environ.get("LEDGER_NO_RPC"): return None
    try:
        sys.path.insert(0, HERE); import db  # 주소·소유자·헤더는 db.py와 같은 값
        url = db.B.rsplit("/docs", 1)[0] + "/rpc/ledger_month_summary_for"
        body = json.dumps({"p_owner": db.OWNER, "p_month": month}).encode()
        r = urllib.request.Request(url, data=body, method="POST", headers=dict(db.H))
        with urllib.request.urlopen(r, timeout=20) as res:
            out = json.loads(res.read().decode())
        return out if isinstance(out, dict) and out.get("month") == month else None
    except Exception:
        return None

def num(v):  # JS Number(v)||0
    if isinstance(v, bool): return 1 if v else 0
    if isinstance(v, (int, float)): return v
    if isinstance(v, str) and re.fullmatch(r"[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?", v.strip()):
        f = float(v.strip()); return int(f) if f.is_integer() else f
    return 0
def jsround(x): return int((x + 0.5) // 1)  # JS Math.round
def own(e): return max(0, num(e.get("amount")) - num(e.get("reimb")))
def method(e): return e.get("method") or ("인센" if re.match(r"^\s*\[인센\]", e.get("memo") or "") else "신한")
# 신용카드 (앱 normM·cardDay·billDate·fixedVia와 동일, 2026-12-25)
def norm_m(m):
    k = re.sub(r"\s+", "", str(m or ""))
    return "토스" if k == "카카오" else "신한신용" if re.fullmatch(r"신한(신용(카드)?|카드)", k) else "신한" if re.fullmatch(r"신한체크(카드)?", k) else m
def card_day(st):
    d = jsround(num(st.get("cardDay")))
    return min(27, d) if d >= 1 else 10
def bill_date(date, p):   # 쓴 날 → 카드값 나가는 날 (주말이면 다음 월요일)
    m, d = date[:7], int(date[8:10])
    bm = shift(m, 2 if d > p + 16 else 1) if p < 14 else shift(m, 1) if p == 14 else shift(m, 1 if d > p - 14 else 0)
    x = dt.date.fromisoformat(f"{bm}-{p:02d}")
    return (x + dt.timedelta(days={5: 2, 6: 1}.get(x.weekday(), 0))).isoformat()
def fixed_via(f, st):
    sq = lambda v: re.sub(r"\s+", "", str(v or ""))
    k = sq(f.get("method"))
    if not k: return ""
    if k == sq(st.get("m4Name")) or norm_m(k) == "신한신용": return "card"
    return "bank" if k == (sq(st.get("m2Name")) or "신한") or norm_m(k) == "신한" or re.match(r"신한(통장|은행)", k) else ""
def fixed_amt(f, m):   # 앱 fixedAmt: m보다 뒤에 바꾼 기록 중 가장 이른 것의 바꾸기 전 값
    h = f.get("amounts") if isinstance(f.get("amounts"), dict) else {}
    ks = sorted(k for k, v in h.items() if k > m and v is not None and not isinstance(v, dict))
    return num(h[ks[0]] if ks else f.get("amount"))
def fixed_on(f, m):   # 앱 fixedOnIn
    if f.get("from") and m < f["from"]: return False
    if isinstance(f.get("off"), list) and any(isinstance(r, list) and r[0] <= m < r[1] for r in f["off"]): return False
    return bool(f.get("until") and m < f["until"]) if f.get("active") is False else True
def cat_of(e):
    c = e.get("category") or ""
    key = re.sub(r"[\s,·.ㆍ・/]", "", c)
    if not key: return "기타"
    m = next((v for v in VAR_CATS if re.sub(r"[\s,·.ㆍ・/]", "", v) == key), None)
    return m or HUB_CATS.get(key) or "기타"
def shift(m, k):
    y, mo = map(int, m.split("-")); i = y * 12 + mo - 1 + k
    return f"{i // 12:04d}-{i % 12 + 1:02d}"

def main(out, month=None):
    now = dt.datetime.now(KST)
    cur = now.strftime("%Y-%m"); m = month or cur
    y, mo = map(int, m.split("-")); dim = calendar.monthrange(y, mo)[1]
    day_now = now.day if m == cur else (dim if m < cur else 0)   # 앱 planCalc: 다음 달 이후는 0

    S0 = {r["id"]: r for r in L("settings")}.get("main", {})
    def set_at(mm):   # 앱 setAt: 지금 값은 위 칸, hist = {"바꾼 달": {바꾸기 전 값}} → mm보다 뒤에 바꾼 가장 이른 기록의 바꾸기 전 값
        h = S0.get("hist") if isinstance(S0.get("hist"), dict) else {}
        out = dict(S0)
        for k in ("varBudget", "incenMonthly"):
            ks = sorted(key for key, v in h.items() if key > mm and isinstance(v, dict) and k in v)
            if ks: out[k] = h[ks[0]][k]
        return out
    S = set_at(m)
    budget = num(S.get("varBudget"))
    incen_lim = 0 if S.get("incenMonthly") in (None, "") else num(S.get("incenMonthly"))
    ex = L("expenses", m); inv = L("invest"); todos = L("todos")
    recent = {}   # 앱 S.recent: 오늘 기준 최근 3개월 (연결 통장·일정별 합계에 씀)
    for k in (-2, -1, 0):
        for e in L("expenses", shift(cur, k)): recent[e["id"]] = e

    # 나를 위한 소비: 지난달 아낀 돈(allow)만큼 날짜순으로 덮은 몫(part)만 예산에서 뺌 (앱 selfCareStats·selfSplit)
    prev_m = shift(m, -1); prev = [e for e in L("expenses", prev_m) if e.get("month") == prev_m]
    prev_budget = num(set_at(prev_m).get("varBudget"))
    allow = max(0, prev_budget - sum(own(e) for e in prev if not e.get("selfcare") and not e.get("essential"))) if prev_budget and prev and prev_m >= "2026-11" else 0
    part, left_ = {}, allow
    for e in sorted([e for e in ex if e.get("selfcare") and not e.get("essential")], key=lambda e: (e.get("date") or "", num(e.get("createdAt")))):
        k = min(own(e), max(left_, 0)); part[e["id"]] = k; left_ -= k
    ess_t = sum(own(e) for e in ex if e.get("essential"))      # 비정기 필수 (예산 밖)
    var_t = sum(own(e) for e in ex) - sum(part.values()) - ess_t      # 예산 사용 (앱 varPace)
    incen_used = sum(num(e.get("amount")) for e in ex if method(e) == "인센")
    unp = [e for e in ex if e.get("unplanned") and not e.get("plan")]

    # 일정 반영 계획선 (앱 planSpan/monthPlans/planShare/planCalc와 동일)
    def dayin(d):
        if not d: return 1
        if d[:7] < m: return 1
        if d[:7] > m: return dim
        return int(d[8:10]) if d[8:10].isdigit() and int(d[8:10]) else 1
    def span(p):
        s = p.get("date") or ((p.get("month") or m) + "-01")
        e = p["endDate"] if p.get("endDate") and p["endDate"] >= s else s
        return s, e
    def days_between(s, e):
        try: return (dt.date.fromisoformat(e) - dt.date.fromisoformat(s)).days
        except ValueError: return 0
    plans = sorted([p for p in L("plans") if (p.get("month") == m if not p.get("date")
                    else span(p)[0][:7] <= m and span(p)[1][:7] >= m)], key=lambda p: p.get("date") or "")
    def share(p):
        s, e = span(p); ds = dayin(s); de = max(ds, dayin(e))
        return ds, de, num(p.get("budget")) * (de - ds + 1) / max(1, days_between(s, e) + 1)
    plan_t = sum(share(p)[2] for p in plans); base = max(budget - plan_t, 0)
    daily = [0.0] + [base / dim] * dim; act = [0.0] * (dim + 1)
    for p in plans:
        ds, de, sh_ = share(p)
        for d in range(ds, de + 1): daily[d] += sh_ / (de - ds + 1)
    for e in ex:
        if e.get("essential"): continue
        act[dayin(e.get("date"))] += own(e) - part.get(e["id"], 0)
    pc, ac = [0.0], [0.0]
    for d in range(1, dim + 1): pc.append(pc[-1] + daily[d]); ac.append(ac[-1] + act[d])

    by_plan = {}   # 일정별 합계: 이번 달 + 최근 3개월 (앱 allExp)
    for e in {**recent, **{e["id"]: e for e in ex}}.values():
        if e.get("plan"): by_plan[e["plan"]] = by_plan.get(e["plan"], 0) + own(e)

    cats = {}
    for e in ex: cats[cat_of(e)] = cats.get(cat_of(e), 0) + own(e)

    row = dict(budget=budget, spent=var_t, left=budget - var_t,
               planToDate=jsround(pc[day_now]), actualToDate=jsround(ac[day_now]), diff=jsround(ac[day_now] - pc[day_now]),
               incenLimit=incen_lim, incenUsed=incen_used, incenLeft=incen_lim - incen_used,
               unplannedCount=len(unp), unplannedTotal=sum(own(e) for e in unp), essentialTotal=ess_t)

    # DB 요약 함수가 있으면 그 숫자를 씀 (한 곳 계산)
    R = rpc_summary(m)
    if R:
        n = lambda k: num(R.get(k))
        row.update(budget=n("var_budget"), spent=n("budget_used"), left=n("budget_left"),
                   planToDate=n("plan_to_date"), actualToDate=n("actual_to_date"), diff=n("pace_diff"),
                   incenLimit=n("incen_limit"), incenUsed=n("incen_used"), incenLeft=n("incen_left"),
                   unplannedCount=n("unplanned_count"), unplannedTotal=n("unplanned_total"))
        if "essential_total" in R: row.update(essentialTotal=n("essential_total"))
        cats = {c["category"]: num(c["amount"]) for c in R.get("by_category") or []}

    # 연결 통장 (앱 linkedSpent/linkedIn/applyLinked): 신한 연결 통장을 'shinhan' 칸에
    linked = [x for x in inv if x.get("link") and x.get("baseAmount") is not None]
    sh = next((x for x in linked if x["link"] == "신한"), linked[0] if linked else None); sh_bal = None
    if sh:   # 앱 linkFrom·afterBase·incDate: 기록 날짜를 먼저 보고, 같은 날(또는 날짜 없음)만 적은 시각으로 가름
        base_at = num(sh.get("baseAt"))
        bd = dt.datetime.fromtimestamp(base_at / 1000, KST).strftime("%Y-%m-%d") if base_at else ""
        def after(date, r):
            if date and bd:
                if date > bd: return True
                if date < bd: return False
            return num(r.get("createdAt")) > base_at
        def inc_date(i):
            if i.get("date"): return i["date"]
            mt = re.match(r"^(\d{1,2})/(\d{1,2})", i.get("note") or "")
            return f"{(i.get('month') or '')[:4]}-{int(mt[1]):02d}-{int(mt[2]):02d}" if mt and i.get("month") else ""
        card = sh["link"] == "신한" and bool(str(S0.get("m4Name") or "").strip())   # 신용카드를 나눠 쓰면 카드값에 들어갈 두 달 전부터
        r2 = shift(cur, -2); lf = min(shift(bd[:7], -2 if card else 0), r2) if bd else r2   # 기준 시각이 3개월보다 앞이면 그 달부터
        pool = dict(recent)
        mm_ = lf
        while mm_ < r2:
            for e in L("expenses", mm_): pool[e["id"]] = e
            mm_ = shift(mm_, 1)
        meth = lambda e: norm_m(e.get("method"))
        flow = 0   # 앱 cardFlow().paid: 기준일 뒤 오늘까지 나간 카드값과 통장 고정비
        if card:
            t_, p_ = now.strftime("%Y-%m-%d"), card_day(S0)
            due = lambda d: bd < bill_date(d, p_) <= t_
            flow += sum(num(e.get("amount")) for e in pool.values() if (e.get("month") or "") >= lf and not e.get("importId")
                        and meth(e) == "신한신용" and e.get("date") and due(e["date"]))
            mm_ = lf
            while mm_ <= cur:
                for f in L("fixed"):
                    if not fixed_on(f, mm_) or num(f.get("payDay")) <= 0: continue
                    d = f"{mm_}-{min(calendar.monthrange(int(mm_[:4]), int(mm_[5:]))[1], int(num(f['payDay']))):02d}"
                    via = fixed_via(f, S0)
                    if (via == "card" and due(d)) or (via == "bank" and bd < d <= t_): flow += fixed_amt(f, mm_)
                mm_ = shift(mm_, 1)
        sh_bal = jsround(num(sh.get("baseAmount")) - flow
                         - sum(num(e.get("amount")) for e in pool.values()
                               if (e.get("month") or "") >= lf and meth(e) == sh["link"] and not e.get("importId") and after(e.get("date"), e))
                         + sum(num(i.get("amount")) for i in L("income")
                               if i.get("deposit") == sh["id"] and after(inc_date(i), i)))
    toss = next((x for x in inv if x.get("account") == "토스뱅크"), None)

    os.makedirs(out, exist_ok=True)
    def W(name, rows, cols):
        with open(os.path.join(out, name), "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)

    W("summary.csv", [dict(
        month=m, asOf=now.strftime("%Y-%m-%d %H:%M"), day=day_now, days=dim, **row,
        shinhan=sh_bal if sh_bal is not None else "", toss=(toss or {}).get("value", ""),
    )], ["month", "asOf", "day", "days", "budget", "spent", "left", "planToDate", "actualToDate", "diff",
         "incenLimit", "incenUsed", "incenLeft", "shinhan", "toss", "unplannedCount", "unplannedTotal", "essentialTotal"])

    W("daily.csv", [dict(day=d, plan=jsround(pc[d]), actual=jsround(ac[d]) if d <= day_now else "") for d in range(1, dim + 1)],
      ["day", "plan", "actual"])

    W("categories.csv", [dict(category=k, amount=v) for k, v in sorted(cats.items(), key=lambda kv: (-kv[1], kv[0])) if v > 0],
      ["category", "amount"])

    W("plans.csv", [dict(id=p["id"], name=p.get("name", ""), start=p.get("date", ""), end=p.get("endDate") or p.get("date", ""),
                         budget=num(p.get("budget")), spent=by_plan.get(p["id"], 0)) for p in sorted(plans, key=lambda p: p.get("date", ""))],
      ["id", "name", "start", "end", "budget", "spent"])

    rec = sorted([e for e in ex if own(e) > 0], key=lambda e: (e.get("date", ""), num(e.get("createdAt"))), reverse=True)[:10]
    W("recent.csv", [dict(id=e["id"], date=e.get("date", ""), memo=e.get("memo", ""), category=cat_of(e),
                          method=method(e), amount=own(e), unplanned="Y" if e.get("unplanned") else "") for e in rec],
      ["id", "date", "memo", "category", "method", "amount", "unplanned"])

    op = sorted([t for t in todos if not t.get("done")], key=lambda t: t.get("due") or "9999")[:8]
    W("todos.csv", [dict(id=t["id"], due=t.get("due", ""), title=t.get("title", ""), prio=t.get("prio", "")) for t in op],
      ["id", "due", "title", "prio"])
    print("ok", m, out, "(DB 요약)" if R else "(직접 계산)")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
