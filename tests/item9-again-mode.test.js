// 9번(배포 전 수정 3) — '하나 더'로 저장하다 중복 경고가 떠도 [그래도 저장]이 그 모드로 저장한다
//   고치기 전: [그래도 저장]이 requestSubmit()만 불러 submitter가 없어 일반 저장이 됐어요 (이어 적기 창이 안 열림).
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  const base = { date: today, month, amount: 12000, method: "신한", category: "식비", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false };
  a.seed({ expenses: [{ ...base, id: "e1", memo: "김밥천국", createdAt: 1 }] });
  w.eval('for(const e of S.expenses){ const {id,...d}=e; S.db.collection("expenses").doc(id).set(d); }');
  const log = [];
  const count = () => w.eval('S.db.rows("expenses").length');
  const openAndFill = (amount, memo) => {
    w.eval('openSheet("expense")');
    const f = w.document.getElementById("sheetForm");
    const ai = f.querySelector("#f-expense-amount"), mi = f.querySelector("#f-expense-memo");
    ai.value = String(amount); ai.dispatchEvent(new w.Event("input", { bubbles: true }));
    mi.value = memo; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
    return f;
  };

  // (1) '하나 더' → 중복 경고 → [그래도 저장] → 저장하고 '이어서 적기' 창이 열린다
  let f = openAndFill(12000, "김밥천국");
  const againBtn = f.querySelector('[data-again]');
  assert.ok(againBtn, "'하나 더' 단추가 있어야 해요");
  assert.strictEqual(againBtn.textContent, "하나 더");
  const before = count();
  againBtn.click();
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false, "'하나 더'로 저장해도 중복은 알려야 해요");
  assert.strictEqual(count(), before, "경고 단계에서는 저장하지 않아요");
  log.push(`'하나 더' → 경고 "같은 날짜·금액·가게 기록이 이미 있어요" · 저장 ${count()}건 그대로`);

  f.querySelector("#dupGo").click();
  for (let i = 0; i < 30 && count() === before; i++) await wait(30);
  assert.strictEqual(count(), before + 1, "[그래도 저장]이면 저장돼야 해요");
  await wait(120);
  const f2 = w.document.getElementById("sheetForm");
  assert.ok(f2, "저장 뒤에도 계속 적을 창이 열려 있어야 해요 (일반 저장이면 창이 닫혀요)");
  const note = f2.querySelector("#sheetNote").textContent;
  assert.ok(note.includes("이어서 적기"), `'이어서 적기' 안내가 보여야 해요 (지금: "${note}")`);
  assert.ok(f2.textContent.includes("하나 더"), "새 창에도 '하나 더' 단추가 있어야 해요");
  assert.strictEqual(f2.querySelector("#f-expense-amount").value, "", "이어 적는 창의 금액 칸은 비어 있어요");
  assert.strictEqual(f2.querySelector('[data-chips="method"] .chip[aria-pressed="true"]').dataset.val, "신한", "결제수단은 그대로");
  assert.strictEqual(f2.querySelector('[data-chips="category"] .chip[aria-pressed="true"]').dataset.val, "식비", "분류도 그대로");
  log.push(`[그래도 저장] → ${before}건 → ${count()}건 · 새 창 안내 "${note}"`);

  // 새 창에서 이어 적으면 날짜·결제수단·분류가 유지된 채 저장된다
  const ai2 = f2.querySelector("#f-expense-amount"), mi2 = f2.querySelector("#f-expense-memo");
  ai2.value = "4500"; ai2.dispatchEvent(new w.Event("input", { bubbles: true }));
  mi2.value = "커피"; mi2.dispatchEvent(new w.Event("input", { bubbles: true }));
  f2.querySelector('button[type="submit"].primary').click();
  for (let i = 0; i < 30 && count() === before + 1; i++) await wait(30);
  const last = w.eval('S.db.rows("expenses")').find((r) => r.memo === "커피");
  assert.ok(last, "이어 적은 기록이 저장돼야 해요");
  assert.strictEqual(last.amount, 4500);
  assert.strictEqual(last.method, "신한");
  assert.strictEqual(last.category, "식비");
  assert.strictEqual(last.date, today);
  log.push(`이어 적기 → ${last.memo} ${last.amount}원 · ${last.method} · ${last.category} · ${last.date}`);

  // (2) 일반 저장은 중복을 통과해도 '이어서 적기' 창을 열지 않는다 (모드가 새지 않아요)
  w.eval('closeSheet(true)');
  f = openAndFill(12000, "김밥천국");
  f.querySelector('button[type="submit"].primary').click();
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false);
  const b2 = count();
  f.querySelector("#dupGo").click();
  for (let i = 0; i < 30 && count() === b2; i++) await wait(30);
  await wait(200);
  assert.strictEqual(count(), b2 + 1);
  const f3 = w.document.getElementById("sheetForm");
  const note3 = f3 ? f3.querySelector("#sheetNote").textContent : "";
  assert.ok(!note3.includes("이어서 적기"), `일반 저장은 이어 적기 창을 열지 않아요 (지금: "${note3}")`);
  log.push(`일반 저장 + [그래도 저장] → ${count()}건 · 이어 적기 창 없음`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ '하나 더' 모드 유지 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
