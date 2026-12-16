// 12번(배포 전 확인 2-2) — 직접 입력한 전각 ＋·－(그리고 전각 숫자)도 금액 계산식으로 계산된다
//   고치기 전: 전각 ＋는 반각 +로 읽지 않아 '계산식을 확인해 주세요'가 뜨고 저장도 막혔어요.
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  a.seed({
    expenses: [{ id: "e0", date: today, month, amount: 1000, method: "신한", category: "기타", memo: "기존", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 1 }],
  });
  w.eval('for(const e of S.expenses){ const {id,...d}=e; S.db.collection("expenses").doc(id).set(d); }');
  const log = [];
  const count = () => w.eval('S.db.rows("expenses").length');
  const calc = (s) => w.eval(`JSON.stringify(amtExpr(${JSON.stringify(s)}))`);

  // (1) 계산 함수: 전각 ＋·－·숫자를 반각처럼 읽는다
  assert.strictEqual(calc("12000＋3500"), '{"n":15500,"expr":true,"valid":true,"ok":true}', "전각 ＋");
  assert.strictEqual(calc("12000－3500"), '{"n":8500,"expr":true,"valid":true,"ok":true}', "전각 －");
  assert.strictEqual(calc("１２０００＋３５００"), '{"n":15500,"expr":true,"valid":true,"ok":true}', "전각 숫자도");
  assert.strictEqual(calc("12000＋"), '{"n":0,"expr":true,"valid":false,"ok":false}', "기호로 끝나면 여전히 잘못된 식");
  assert.strictEqual(calc("12000＋＋3500"), '{"n":0,"expr":true,"valid":false,"ok":false}', "기호 두 번도 잘못된 식");
  assert.strictEqual(calc("12000+3500"), '{"n":15500,"expr":true,"valid":true,"ok":true}', "반각도 그대로");
  log.push("amtExpr: '12000＋3500'→15,500 · '12000－3500'→8,500 · '１２０００＋３５００'→15,500 · '12000＋'는 잘못된 식");

  // (2) 기록 창: 전각 ＋를 쳐도 글자가 지워지지 않고 미리보기가 뜨고, 저장은 계산 결과로
  w.eval('openSheet("expense")');
  let f = w.document.getElementById("sheetForm");
  let amt = f.querySelector("#f-expense-amount"), prev = f.querySelector("#amtPrev");
  amt.value = "12000＋3500"; amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(amt.value, "12000＋3500", "치는 동안 전각 ＋가 지워지면 안 돼요");
  assert.strictEqual(prev.hidden, false);
  assert.strictEqual(prev.textContent, "= 15,500원", "전각 ＋ 식도 결과를 미리 보여 줘요");
  log.push(`기록 창에 "12000＋3500" → 칸 그대로 · 미리보기 "${prev.textContent}"`);

  // 전각 기호로 끝난 상태에서 −·＋ 단추를 누르면 그 기호가 바뀐다
  amt.value = "12000＋"; amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('[data-amtop="-"]').click();
  assert.strictEqual(amt.value, "12000-", "전각 ＋를 −로 바꿔요");
  amt.value = "12000＋3500"; amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  log.push("전각 ＋로 끝난 식에서 [−] → 기호가 바뀜 (12000＋ → 12000-)");

  const before = count();
  const mi = f.querySelector("#f-expense-memo");
  mi.value = "전각가게"; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('button[type="submit"].primary').click();
  for (let i = 0; i < 30 && count() === before; i++) await wait(30);
  assert.strictEqual(count(), before + 1, "전각 식도 저장돼야 해요");
  const saved = w.eval('S.db.rows("expenses")').find((r) => r.memo === "전각가게");
  assert.strictEqual(saved.amount, 15500, `저장 금액: ${saved.amount}`);
  log.push(`전각 ＋ 식 저장 → amount=${saved.amount}`);
  await wait(250);

  // (3) 빠른 입력도 같다
  w.eval('closeSheet(true); setTab("spend",1,true)');
  const qf = w.document.getElementById("qadd");
  const qAmt = qf.querySelector("#qaAmt"), qPrev = qf.querySelector("#qaAmtPrev");
  qAmt.value = "20000－4500"; qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(qAmt.value, "20000－4500", "빠른 입력에서도 전각 －가 지워지지 않아요");
  assert.strictEqual(qPrev.textContent, "= 15,500원");
  const qBefore = count();
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  for (let i = 0; i < 30 && count() === qBefore; i++) await wait(30);
  assert.strictEqual(count(), qBefore + 1, "빠른 입력도 전각 식으로 기록돼야 해요");
  const qSaved = w.eval('S.db.rows("expenses")').find((r) => r.amount === 15500 && r.id !== saved.id);
  assert.ok(qSaved, "빠른 입력 기록이 계산 결과(15,500)로 들어가야 해요");
  log.push(`빠른 입력 "20000－4500" → 미리보기 "${qPrev.textContent}" · amount=${qSaved.amount}`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 전각 ＋·－ 계산 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
