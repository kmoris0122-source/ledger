// 6번 — 금액 칸: +1만·+5만·＋·− 단추와 계산 결과 미리보기, 잘못된 식/'0원 이하'는 저장하지 않기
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
    settings: { incenMonthly: 1000000 },
    expenses: [{ id: "e0", date: today, month, amount: 1000, method: "신한", category: "기타", memo: "기존", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 1 }],
  });
  w.eval('for(const e of S.expenses){ const {id,...d}=e; S.db.collection("expenses").doc(id).set(d); }');
  const log = [];
  const count = () => w.eval('S.db.rows("expenses").length');

  // ─ 계산 함수 자체 (amt()가 기호를 지우기 전에 계산)
  const calc = (s) => w.eval(`JSON.stringify(amtExpr(${JSON.stringify(s)}))`);
  assert.strictEqual(calc("12000+3500"), '{"n":15500,"expr":true,"valid":true,"ok":true}');
  assert.strictEqual(calc("20,000−1,500"), '{"n":18500,"expr":true,"valid":true,"ok":true}');
  assert.strictEqual(calc("12000+"), '{"n":0,"expr":true,"valid":false,"ok":false}', "'12000+'는 잘못된 식");
  assert.strictEqual(calc("12000++500"), '{"n":0,"expr":true,"valid":false,"ok":false}');
  assert.strictEqual(calc("5000-5000"), '{"n":0,"expr":true,"valid":true,"ok":false}', "0원은 저장 불가");
  assert.strictEqual(calc("3000-5000"), '{"n":-2000,"expr":true,"valid":true,"ok":false}', "0원 이하 저장 불가");
  assert.strictEqual(calc("12000"), '{"n":12000,"expr":false,"valid":true,"ok":true}');
  assert.strictEqual(calc("abc12"), '{"n":0,"expr":false,"valid":false,"ok":false}');
  log.push("amtExpr: '12000+3500'→15,500 / '20,000−1,500'→18,500 / '12000+'·'12000++500' 잘못된 식 / '3000-5000'→-2,000(저장 불가)");

  // ─ 기록 창: 단추 4개와 미리보기
  w.eval('openSheet("expense")');
  const f = w.document.getElementById("sheetForm");
  const amt = f.querySelector("#f-expense-amount");
  const prev = f.querySelector("#amtPrev");
  const labels = [...f.querySelectorAll(".amtbtns .chip")].map((b) => b.textContent);
  assert.strictEqual(JSON.stringify(labels), '["+1만","+5만","＋","−"]');
  log.push(`기록 창 금액 단추: ${labels.join(" ")}`);

  // +1만: 빈 칸에서 누르면 10,000
  f.querySelector('[data-amtadd="10000"]').click();
  assert.strictEqual(amt.value, "10,000");
  // +5만: 60,000
  f.querySelector('[data-amtadd="50000"]').click();
  assert.strictEqual(amt.value, "60,000");
  // ＋ 3500 − 500 → 미리보기 = 63,000원
  amt.value = "60,000";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('[data-amtop="+"]').click();
  assert.strictEqual(amt.value, "60,000+");
  amt.value = "60,000+3500";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(prev.hidden, false);
  assert.strictEqual(prev.textContent, "= 63,500원");
  f.querySelector('[data-amtop="-"]').click();
  assert.strictEqual(amt.value, "60,000+3500-");
  // 기호를 잘못 눌렀을 때는 기호만 바뀐다
  f.querySelector('[data-amtop="+"]').click();
  assert.strictEqual(amt.value, "60,000+3500+");
  amt.value = "60,000+3500-500";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(prev.textContent, "= 63,000원");
  log.push(`단추로 식 만들기 → "${amt.value}" · 미리보기 "${prev.textContent}"`);

  // 잘못된 식은 미리보기에서 알려 준다
  amt.value = "12000+";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(prev.textContent, "계산식을 확인해 주세요");
  amt.value = "3000-5000";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(prev.textContent, "0원보다 커야 해요");
  log.push("미리보기: '12000+' → 계산식을 확인해 주세요 / '3000-5000' → 0원보다 커야 해요");

  // ─ 잘못된 식은 저장되지 않는다
  const before = count();
  amt.value = "12000+";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector("#f-expense-memo").value = "테스트가게";
  f.querySelector("#f-expense-memo").dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('button[type="submit"].primary').click();
  await wait(120);
  assert.strictEqual(count(), before, "'12000+'는 저장되지 않아야 해요");
  assert.ok(f.querySelector("#formErr").textContent.includes("계산식이 맞지 않아요"), f.querySelector("#formErr").textContent);
  log.push(`'12000+' 저장 시도 → 저장 ${count()}건 그대로, 안내 "${f.querySelector("#formErr").textContent}"`);

  // 0원 이하 결과도 저장되지 않는다
  amt.value = "5000-5000";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('button[type="submit"].primary').click();
  await wait(120);
  assert.strictEqual(count(), before, "0원 결과는 저장되지 않아야 해요");
  assert.ok(f.querySelector("#formErr").textContent.includes("0원 이하"), f.querySelector("#formErr").textContent);
  log.push(`'5000-5000' 저장 시도 → 저장 ${count()}건 그대로, 안내 "${f.querySelector("#formErr").textContent}"`);

  // 올바른 식은 계산한 금액으로 저장된다
  amt.value = "12000+3500";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('button[type="submit"].primary').click();
  for (let i = 0; i < 30 && count() === before; i++) await wait(30);
  assert.strictEqual(count(), before + 1, "올바른 식은 저장돼야 해요");
  const saved = w.eval('S.db.rows("expenses")').find((r) => r.memo === "테스트가게");
  assert.strictEqual(saved.amount, 15500, "저장 금액은 계산 결과(15,500)여야 해요");
  await wait(250);   // 창이 닫히며 띄우는 완료 문구가 끝난 뒤에 다음 단계로
  log.push(`'12000+3500' 저장 → amount=${saved.amount}`);

  // ─ 빠른 입력도 같은 단추·같은 계산
  w.eval('closeSheet(true); setTab("spend",1,true)');
  const qf = w.document.getElementById("qadd");
  const qAmt = qf.querySelector("#qaAmt"), qPrev = qf.querySelector("#qaAmtPrev");
  const qLabels = [...qf.querySelectorAll(".qamtbtns .chip")].map((b) => b.textContent);
  assert.strictEqual(JSON.stringify(qLabels), '["+1만","+5만","＋","−"]');
  qf.querySelector('[data-amtadd="10000"]').click();
  qf.querySelector('[data-amtadd="10000"]').click();
  assert.strictEqual(qAmt.value, "20,000");
  qf.querySelector('[data-amtop="-"]').click();
  qAmt.value = "20000-4500";
  qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(qPrev.textContent, "= 15,500원");
  log.push(`빠른 입력 단추 ${qLabels.join(" ")} → "${qAmt.value}" · 미리보기 "${qPrev.textContent}"`);

  // 잘못된 식은 기록되지 않는다
  const qBefore = count();
  qAmt.value = "12000+";
  qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await wait(120);
  assert.strictEqual(count(), qBefore, "빠른 입력도 '12000+'는 기록하지 않아요");
  assert.ok(a.toast().text.includes("계산식이 맞지 않아요"), a.toast().text);
  log.push(`빠른 입력 '12000+' → 기록 ${count()}건 그대로, 안내 "${a.toast().text}"`);

  // 올바른 식은 계산 결과로 기록된다
  qAmt.value = "20000-4500";
  qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  for (let i = 0; i < 30 && count() === qBefore; i++) await wait(30);
  const qSaved = w.eval('S.db.rows("expenses")').find((r) => r.amount === 15500 && r.id !== saved.id);
  assert.ok(qSaved, "빠른 입력도 계산 결과로 기록돼야 해요");
  log.push(`빠른 입력 '20000-4500' 기록 → amount=${qSaved.amount}`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 6번 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
