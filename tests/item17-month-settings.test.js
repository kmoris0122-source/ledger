// 17번 (2026-12-22 점검 5번) — 예산·인센 한도·고정비를 바꾸면 '바꾼 달부터' 적용, 지난 달 결과는 그때 값 그대로
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x);
  const submit = (f) => f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  const until = async (fn) => { for (let i = 0; i < 80 && !fn(); i++) await wait(); assert.ok(fn(), "기다렸지만 안 됐어요: " + fn); };
  const nowM = ev("ym(new Date())"), prevM = ev(`shiftMonth(${JSON.stringify(nowM)},-1)`), prev2 = ev(`shiftMonth(${JSON.stringify(nowM)},-2)`);

  // (1) 기록이 없으면 지금 값, hist가 있으면 그 달 이전 가장 가까운 값
  a.seed({ month: prevM, settings: { varBudget: 2000000, incenMonthly: 1000000, hist: { "0000-00": { varBudget: 1800000, incenMonthly: 800000 }, [nowM]: { varBudget: 2000000, incenMonthly: 1000000 } } } });
  assert.equal(ev("setAt().varBudget"), 1800000); assert.equal(ev("incenLimit()"), 800000);
  ev(`S.month=${JSON.stringify(nowM)}`); assert.equal(ev("setAt().varBudget"), 2000000); assert.equal(ev("incenLimit()"), 1000000);
  console.log(`  · 예산: ${prevM} 180만 · ${nowM} 200만 (hist), 인센 한도도 달별`);

  // (2) 고정비: 시작 달·멈춘 달·금액 바뀐 달
  const fixed = [
    { id: "a", name: "통신", amount: 60000, amounts: { "0000-00": 50000, [nowM]: 60000 } },
    { id: "b", name: "새 구독", amount: 10000, from: nowM },
    { id: "c", name: "멈춘 보험", amount: 30000, active: false, until: nowM },
    { id: "d", name: "예전 멈춤", amount: 7000, active: false },
    { id: "e", name: "다시 켠 것", amount: 5000, off: [[prev2, prevM]] },
  ];
  a.seed({ month: prevM, fixed });
  assert.equal(ev("calc().fixedT"), 50000 + 30000 + 0 + 0 + 5000);
  ev(`S.month=${JSON.stringify(nowM)}`); assert.equal(ev("calc().fixedT"), 60000 + 10000 + 5000);
  ev(`S.month=${JSON.stringify(prev2)}`); assert.equal(ev("calc().fixedT"), 50000 + 30000);
  console.log(`  · 고정비 합: ${prev2} 8만 · ${prevM} 8.5만 · ${nowM} 7.5만 (시작·멈춤·금액 변경·쉬었던 기간)`);

  // (3) 나를 위한 소비 한도는 지난달 예산 기준
  a.seed({ month: nowM, settings: { varBudget: 2000000, hist: { "0000-00": { varBudget: 1000000 }, [nowM]: { varBudget: 2000000 } } },
    expenses: [{ id: "s", month: nowM, date: nowM + "-01", amount: 100000, selfcare: true }],
    recent: [{ id: "p", month: prevM, date: prevM + "-03", amount: 900000 }, { id: "s", month: nowM, date: nowM + "-01", amount: 100000, selfcare: true }] });
  const st = ev("selfCareStats()"); assert.equal(st.allow, 100000, "지난달 예산 100만 − 90만");
  console.log(`  · 나를 위한 소비 한도 = 지난달 예산(100만) − 지난달 지출(90만) = ${st.allow.toLocaleString()}원`);

  // (4) 예산 저장: hist에 이번 달 값 + 처음이면 예전 값을 0000-00으로
  a.seed({ month: nowM, settings: { varBudget: 1500000, incenMonthly: 500000 } });
  await ev(`S.db.doc("settings/main").set(S.settings)`);
  ev(`openSheet("budget")`); let f = d.getElementById("sheetForm");
  const bi = f.querySelector("#f-budget-varBudget"); bi.value = "1700000"; bi.dispatchEvent(new w.Event("input", { bubbles: true }));
  submit(f); await until(() => !d.getElementById("sheetForm"));
  const sv = ev(`S.db.rows("settings").find(r=>r.id==="main")`);
  assert.deepEqual(JSON.parse(JSON.stringify(sv.hist)), { "0000-00": { varBudget: 1500000, incenMonthly: 500000 }, [nowM]: { varBudget: 1700000, incenMonthly: 500000 } });
  console.log(`  · 예산 저장 → hist {0000-00: 150만, ${nowM}: 170만}`);

  // (5) 고정비 수정: 금액 바꾸면 amounts, 멈추면 until, 새로 만들면 from
  a.seed({ month: nowM, fixed: [{ id: "x", name: "통신", amount: 50000, category: "통신", active: true }] });
  await ev(`S.db.collection("fixed").doc("x").set({name:"통신",amount:50000,category:"통신",active:true})`);
  ev(`openSheet("fixed","x")`); f = d.getElementById("sheetForm");
  const am = f.querySelector("#f-fixed-amount"); am.value = "55000"; am.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('[data-chips="active"] .chip[data-val="일시 중지"]').click();
  submit(f); await until(() => !d.getElementById("sheetForm"));
  const fx = JSON.parse(JSON.stringify(ev(`S.db.rows("fixed").find(r=>r.id==="x")`)));
  assert.deepEqual(fx.amounts, { "0000-00": 50000, [nowM]: 55000 }); assert.equal(fx.until, nowM); assert.equal(fx.active, false);
  console.log(`  · 고정비 수정 → amounts {0000-00: 5만, ${nowM}: 5.5만} · until ${fx.until}`);
  ev(`openSheet("fixed")`); f = d.getElementById("sheetForm");
  f.querySelector("#f-fixed-name").value = "새 구독"; const am2 = f.querySelector("#f-fixed-amount"); am2.value = "9900"; am2.dispatchEvent(new w.Event("input", { bubbles: true }));
  submit(f); await until(() => !d.getElementById("sheetForm"));
  const nw = ev(`S.db.rows("fixed").find(r=>r.name==="새 구독")`); assert.equal(nw.from, nowM);
  console.log(`  · 새 고정비 → from ${nw.from}`);
  console.log("  ✔ 달별 설정 통과"); w.close();
}
run().catch((e) => { console.error(e); process.exit(1); });
