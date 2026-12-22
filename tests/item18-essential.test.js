// 18번 (2026-12-22) — '비정기 필수' 표시: 생활비(변동비) 예산·속도에서는 빼고, 총지출·카드값·분류 합계에는 그대로
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x);
  const until = async (fn) => { for (let i = 0; i < 80 && !fn(); i++) await wait(); assert.ok(fn(), "기다렸지만 안 됐어요: " + fn); };
  const nowM = ev("ym(new Date())"), prevM = ev(`shiftMonth(${JSON.stringify(nowM)},-1)`), td = ev("today()");

  // (1) 예산 100만, 전달 90만 → 아낀 돈 10만. 이번 달 일반 30만 + 나를 위한 15만 + 비정기 필수(세금) 25만
  const tax = { id: "t", month: nowM, date: td, amount: 250000, method: "신한", category: "교통", memo: "세금", essential: true };
  a.seed({ month: nowM, settings: { varBudget: 1000000, incenMonthly: 0 },
    expenses: [{ id: "a", month: nowM, date: nowM + "-01", amount: 300000, method: "신한" }, { id: "s", month: nowM, date: nowM + "-01", amount: 150000, selfcare: true, method: "신한" }, tax],
    recent: [{ id: "p", month: prevM, date: prevM + "-03", amount: 900000 }] });
  const c = ev("calc()");
  assert.equal(c.essT, 250000); assert.equal(c.varT, 700000, "총지출에는 그대로");
  assert.equal(c.varPace, 350000, "예산 사용 = 30만 + 15만 − 아낀 10만 (세금 제외)");
  assert.equal(c.shinhanUsed, 700000, "카드값(신한 결제 총액)에는 그대로");
  assert.equal(c.byCat["교통"], 250000, "분류 합계에는 그대로");
  const pc = ev("planCalc(calc())"); assert.equal(Math.round(pc.actualCum[pc.dim]), 350000, "예산 그래프 누적에서도 빠짐");
  console.log(`  · 세금 25만 표시 → 예산 사용 ${c.varPace.toLocaleString()}원(남은 65만), 총지출 ${c.varT.toLocaleString()}원`);

  // (2) 같은 기록이 '나를 위한'으로도 켜져 있으면 비정기 필수로만 봄 (아낀 돈을 쓰지 않음)
  ev(`S.expenses.find(e=>e.id==="t").selfcare=true`);
  assert.equal(ev("calc().varPace"), 350000); assert.equal(ev("selfSplit().total"), 150000);
  ev(`S.expenses.find(e=>e.id==="t").selfcare=false`);
  // 전달의 비정기 필수는 '아낀 돈' 계산에서도 빠짐
  ev(`S.recent.push({id:"pt",month:${JSON.stringify(prevM)},date:${JSON.stringify(prevM + "-10")},amount:200000,essential:true})`);
  assert.equal(ev("selfCareStats().allow"), 100000, "전달 세금 20만은 아낀 돈을 줄이지 않음");
  console.log("  · 나를 위한·전달 아낀 돈 계산에서도 비정기 필수는 따로");

  // (3) 요약 화면: 예산 카드 안내 줄 + 변동비 아래 '그중 비정기 필수'
  ev("render()"); await wait();
  const txt = d.body.textContent;
  assert.ok(/비정기 필수\s*250,000원은 예산 밖/.test(txt), "예산 카드 안내 줄");
  assert.ok(txt.includes("그중 비정기 필수"), "변동비 아래 합계 줄");
  console.log("  · 요약: '비정기 필수 250,000원은 예산 밖…' + '그중 비정기 필수' 줄");

  // (4) 기록 창: 켜면 계획 외·나를 위한이 꺼지고, 저장하면 essential:true
  await ev(`S.db.collection("expenses").doc("t").set(${JSON.stringify({ ...tax, essential: false, id: undefined })})`);
  ev(`openSheet("expense","t")`); let f = d.getElementById("sheetForm");
  const es = f.querySelector("#f-essential"), sc = f.querySelector("#f-selfcare"), tg = f.querySelector("#f-unplanned");
  assert.ok(es, "비정기 필수 버튼"); assert.equal(es.getAttribute("aria-pressed"), "true", "고칠 때 저장된 표시가 켜져 보임");
  es.click(); assert.equal(es.getAttribute("aria-pressed"), "false");
  sc.click(); assert.equal(sc.getAttribute("aria-pressed"), "true");
  es.click(); assert.equal(es.getAttribute("aria-pressed"), "true"); assert.equal(sc.getAttribute("aria-pressed"), "false"); assert.equal(tg.getAttribute("aria-pressed"), "false");
  f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await until(() => !d.getElementById("sheetForm"));
  const row = ev(`S.db.rows("expenses").find(r=>r.id==="t")`);
  assert.equal(row.essential, true); assert.equal(row.selfcare, false); assert.equal(row.amount, 250000);
  console.log("  · 기록 창에서 켜고 저장 → essential:true (나를 위한·계획 외는 꺼짐)");

  // (5) 내보내기(CSV)에도 '비정기 필수' 칸
  const csv = ev(`exportCSV([S.db.rows("expenses").find(r=>r.id==="t")], [])`);
  assert.ok(csv.split("\r\n")[0].includes("비정기 필수") && csv.split("\r\n")[1].split(",").includes("예"));
  console.log("  · 내보내기 파일에 '비정기 필수' 칸");
  console.log("✔ 18번 통과");
}
run().catch((e) => { console.error(e); process.exit(1); });
