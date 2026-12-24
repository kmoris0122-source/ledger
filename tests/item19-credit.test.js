// 19번 (2026-12-25) — 결제수단 '신한 체크'(쓴 날 통장에서 빠짐)와 '신한 신용'(카드값 나가는 날 빠짐) 나누기
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x);
  const until = async (fn) => { for (let i = 0; i < 80 && !fn(); i++) await wait(); assert.ok(fn(), "기다렸지만 안 됐어요: " + fn); };
  // 오늘을 바꿔 가며 봄
  ev(`window.__RD=Date; window.__now=0; window.Date=class extends __RD{ constructor(...a){ a.length? super(...a) : super(__now); } static now(){ return __now; } }`);
  const at = (s) => { ev(`__now=new __RD(${JSON.stringify(s)}).getTime(); curM=ym(new Date())`); };
  at("2026-12-25T01:00:00");

  const E = (id, date, amount, method, x = {}) => ({ id, date, month: date.slice(0, 7), amount, method, category: "기타", memo: id, createdAt: new Date(date + "T12:00:00").getTime(), ...x });
  const baseAt = new Date("2026-12-25T00:56:00").getTime();
  const seed = (settings, extra = []) => {
    const list = [E("old", "2026-12-09", 50000, "신한"), E("car", "2026-12-22", 300000, "신한신용"), ...extra];
    a.seed({ month: ev("ym(new Date())"), settings: { m3Name: "토스", m2Name: "신한 체크", ...settings }, expenses: list,
      fixed: [{ id: "f1", name: "월세", amount: 400000, payDay: 30, method: "신한카드" }, { id: "f2", name: "인터넷", amount: 10000, payDay: 23, method: "신한 통장 자동이체" },
        { id: "f3", name: "구독", amount: 5000, payDay: 4, method: "신한체크" }, { id: "f4", name: "기타", amount: 999, payDay: 5, method: "토스" }],
      invest: [{ id: "v", name: "신한 통장", type: "현금·포인트", link: "신한", baseAmount: -2000000, baseAt, value: -2000000, principal: -2000000 }] });
    ev(`S.got.recent=true; S.db.covered=()=>true; S.canWrite=false; S.recent.forEach(e=>S.db.collection("expenses").doc(e.id).set(e)); applyLinked()`); return ev("S.invest[0].value");
  };
  const on = { m4Name: "신한 신용", cardDay: 10, cardFrom: "2026-12-25", m2Old: "신한" };

  // (1) 쓴 날 → 카드값 나가는 날 (신한카드 결제일별 이용기간 표, 주말이면 월요일)
  a.seed({ settings: on });
  const bill = (x, p) => { ev(`S.settings.cardDay=${p}`); return ev(`billDate("${x}")`); };
  assert.deepEqual([bill("2026-12-22", 10), bill("2026-12-26", 10), bill("2026-12-27", 10), bill("2026-11-30", 14), bill("2026-11-12", 25), bill("2026-11-11", 25)],
    ["2027-01-11", "2027-01-11", "2027-02-10", "2026-12-14", "2026-12-25", "2026-11-25"]);
  console.log("  · 12/22에 쓴 돈은 1/11(월)에, 12/27부터는 2/10에 빠짐");

  // (2) 켜는 순간 맞춰 둔 잔액은 그대로, 다음 카드값 = 신용 지출 + 카드 고정비(11/30 월세)
  assert.equal(seed(on), -2000000);
  assert.deepEqual({ ...ev("cardFlow(S.invest[0]).next") }, { date: "2027-01-11", amount: 700000 });
  ev(`S.tab="invest"; render()`); await wait();
  assert.ok(/1\/11에 신한 신용 카드값 700,000원 예정/.test(d.body.textContent), "투자 탭 통장 줄 안내");
  console.log("  · 켠 날 잔액 그대로, 1/11 카드값 70만 예정 표시");

  // (3) 체크는 바로, 신용은 카드값 날에. 통장 고정비는 결제일에
  at("2027-01-10T12:00:00"); const jan = [E("chk", "2027-01-02", 20000, "신한"), E("crd", "2027-01-03", 80000, "신한신용")];
  assert.equal(seed(on, jan), -2000000 - 20000 - 5000);
  at("2027-01-11T12:00:00"); assert.equal(seed(on, jan), -2000000 - 20000 - 5000 - 700000);
  at("2027-02-10T12:00:00"); assert.equal(seed(on, jan), -2000000 - 20000 - 5000 * 2 - 10000 - 700000 - 80000 - 400000);
  console.log("  · 1/10에는 체크만, 1/11에 카드값, 2/10에 다음 카드값");

  // (4) 신용카드 이름이 없으면(다른 계정) 예전 그대로: 고정비·신용을 빼지 않음
  assert.equal(seed({}, jan), -2000000 - 20000); assert.ok(!ev("methodOpts()").includes("신한신용"));

  // (5) 이름: 나누기 전 기록은 '신한', 그 뒤는 '신한 체크', 다른 곳에서 온 이름도 맞춤
  at("2026-12-25T12:00:00"); seed(on);
  assert.equal(ev(`mE({method:"신한",date:"2026-12-09"})`), "신한"); assert.equal(ev(`mE({method:"신한",date:"2026-12-26"})`), "신한 체크"); assert.equal(ev(`mE({method:"신한신용",date:"2026-12-09"})`), "신한 신용");
  assert.deepEqual([..."신한 신용,신한카드,신한 체크,신한체크카드,신한,카카오,인센".split(",").map((m) => ev(`normCat({method:"${m}"}).method`))], ["신한신용", "신한신용", "신한", "신한", "신한", "토스", "인센"]);
  assert.equal(ev("methodBreak(S.expenses)").replace(/<[^>]+>/g, ""), "신한 50,000원 · 신한 신용 300,000원");
  console.log("  · 예전 기록 이름은 그대로, 허브·대화에서 온 이름도 알아들음");

  // (6) 기록 창에서 골라 저장, 통장 연결 칸에는 신용이 없음
  ev(`S.canWrite=true; openSheet("expense")`); let f = d.getElementById("sheetForm");
  const chip = f.querySelector('[data-chips="method"] .chip[data-val="신한신용"]'); assert.equal(chip.textContent, "신한 신용"); chip.click();
  f.querySelector("#f-expense-amount").value = "12,000"; f.querySelector("#f-expense-memo").value = "시험 결제";
  f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await until(() => !d.getElementById("sheetForm"));
  assert.equal(ev(`S.db.rows("expenses").find(r=>r.memo==="시험 결제").method`), "신한신용");
  ev(`openSheet("invest","v")`); assert.deepEqual([...d.querySelectorAll('[data-chips="link"] .chip')].map((c) => c.dataset.val), ["", "토스", "신한"]); ev("closeSheet(true)");
  console.log("  · 기록 창에서 '신한 신용'으로 저장됨");

  // (7) 설정에서 처음 켜면 나눈 날과 예전 이름을 남김
  seed({ m2Name: "" }); ev(`S.canWrite=true; openSheet("budget")`); f = d.getElementById("sheetForm");
  f.querySelector("#f-budget-m4Name").value = "신한 신용"; f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await until(() => !d.getElementById("sheetForm")); const st = ev(`S.db.rows("settings")[0]||S.settings`);
  assert.equal(st.cardFrom, "2026-12-25"); assert.equal(st.m2Old, "신한"); assert.equal(st.m4Name, "신한 신용");
  console.log("  · 설정에서 켜면 나눈 날을 남김");
  console.log("✔ 19번 통과");
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
