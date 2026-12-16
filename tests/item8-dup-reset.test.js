// 8번(배포 전 수정 2) — 기록 창·빠른 입력 모두, 금액·가게·날짜가 바뀌면 중복 경고를 숨기고 [그래도 저장] 권한도 푼다
//   고치기 전: [그래도 저장] 뒤 저장이 막히거나 실패하면 form._dupOk가 켜진 채 남아,
//              값을 바꿔도 중복 검사를 건너뛰었어요 (빠른 입력은 금액을 바꿀 때만 풀렸어요).
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  const base = { date: today, month, method: "신한", category: "식비", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false };
  a.seed({ expenses: [{ ...base, id: "e1", amount: 12000, memo: "김밥천국", createdAt: 1 }] });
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
  const warnShown = (f) => !f.querySelector("#dupWarn").hidden;

  // ─ (1) [그래도 저장]을 눌렀지만 저장이 막힌 경우(busy) → 그 뒤 값을 바꾸면 권한이 풀린다
  let f = openAndFill(12000, "김밥천국");
  f.querySelector('button[type="submit"].primary').click();
  await wait(80);
  assert.ok(warnShown(f), "같은 값이면 중복 경고가 떠야 해요");
  w.eval('document.getElementById("sheetForm").dataset.busy="1"');   // 저장이 막힌 상태
  f.querySelector("#dupGo").click();
  await wait(80);
  assert.strictEqual(f._dupOk, true, "누른 직후에는 [그래도 저장] 권한이 있어요");
  assert.strictEqual(warnShown(f), false, "[그래도 저장]을 누르면 경고는 접혀요");
  log.push("[그래도 저장] 뒤 저장이 막힘 → 권한 켜짐, 경고 접힘");

  // 가게를 바꾸면 경고가 숨고 권한도 꺼진다
  w.eval('delete document.getElementById("sheetForm").dataset.busy');
  const mi = f.querySelector("#f-expense-memo");
  mi.value = "김밥천국2"; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(f._dupOk, false, "가게를 바꾸면 _dupOk가 꺼져야 해요");
  assert.strictEqual(warnShown(f), false, "바꾸면 경고도 숨겨져요");
  log.push("가게를 바꿈 → _dupOk 꺼짐 · 경고 숨김");

  // 다시 같은 값으로 돌려 저장을 누르면 중복 검사를 건너뛰지 않는다
  mi.value = "김밥천국"; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
  const before = count();
  f.querySelector('button[type="submit"].primary').click();
  await wait(100);
  assert.ok(warnShown(f), "값이 같으면 다시 중복을 알려야 해요 (건너뛰면 안 돼요)");
  assert.strictEqual(count(), before, "경고 단계에서는 저장하지 않아요");
  log.push(`같은 값으로 다시 저장 → 경고 다시 뜸 · 저장 ${count()}건 그대로`);

  // 금액을 바꿔도 같은 규칙 (저장은 막아 둔 채로 권한만 확인)
  const ai = f.querySelector("#f-expense-amount");
  ai.value = "13000"; ai.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(f._dupOk, false, "금액을 바꾸면 _dupOk가 꺼져야 해요");
  ai.value = "12000"; ai.dispatchEvent(new w.Event("input", { bubbles: true }));
  f.querySelector('button[type="submit"].primary').click();
  await wait(80);
  assert.ok(warnShown(f), "금액을 되돌리면 다시 경고해야 해요");
  w.eval('document.getElementById("sheetForm").dataset.busy="1"');
  f.querySelector("#dupGo").click();
  await wait(80);
  w.eval('delete document.getElementById("sheetForm").dataset.busy');
  assert.strictEqual(f._dupOk, true, "날짜를 보기 전에는 권한이 켜져 있어요");

  // 날짜를 바꿔도 꺼진다
  const dIn = f.querySelector("#f-expense-date");
  dIn.value = w.eval("addDays(today(),-2)"); dIn.dispatchEvent(new w.Event("change", { bubbles: true }));
  assert.strictEqual(f._dupOk, false, "날짜를 바꾸면 _dupOk가 꺼져야 해요");
  assert.strictEqual(warnShown(f), false, "날짜를 바꾸면 경고도 숨겨져요");
  log.push("금액·날짜를 바꿈 → _dupOk 꺼짐 · 경고 숨김");

  // ─ (2) [그래도 저장] 뒤 저장이 실패해도 켜진 채 남지 않는다
  w.eval('closeSheet(true)');
  f = openAndFill(12000, "김밥천국");
  f.querySelector('button[type="submit"].primary').click();
  await wait(80);
  assert.ok(warnShown(f));
  w.eval(`(()=>{ window.__col=S.db.collection; S.db.collection=(c)=> c!=="expenses"? __col(c) : { doc:()=>({ set: async()=>{ throw new Error("boom"); }, update: async()=>{ throw new Error("boom"); } }), rows:()=>[], onSnapshot:()=>()=>{} };
    S.db.newTx=()=>({orig:new Map(),undo:new Map()}); })()`);
  const ce = w.console.error; w.console.error = () => {};   // 실패를 일부러 내는 구간이라 기록을 가려요
  f.querySelector("#dupGo").click();
  await wait(150);
  w.console.error = ce;
  assert.ok(f.isConnected, "저장에 실패하면 창은 그대로 있어야 해요");
  assert.strictEqual(f._dupOk, false, "실패해도 [그래도 저장] 권한이 켜진 채 남으면 안 돼요");
  assert.ok(f.querySelector("#formErr").textContent.includes("저장하지 못했어요"), f.querySelector("#formErr").textContent);
  w.eval("S.db.collection=window.__col");
  f.querySelector('button[type="submit"].primary').click();
  await wait(100);
  assert.ok(warnShown(f), "실패 뒤 다시 저장하면 중복을 다시 확인해야 해요");
  log.push(`저장 실패 → _dupOk 꺼짐, 다시 저장하니 경고 재확인 (\"${f.querySelector("#formErr").textContent.slice(0, 18)}…\")`);
  w.eval('closeSheet(true)');

  // ─ (3) 빠른 입력: 금액뿐 아니라 가게·날짜를 바꿔도 경고와 권한이 풀린다
  w.eval('setTab("spend",1,true)');
  const qf = w.document.getElementById("qadd");
  const qAmt = qf.querySelector("#qaAmt"), qMemo = qf.querySelector("#qaMemo"), qDate = qf.querySelector("#qaDate");
  const qDup = qf.querySelector("#qaDup");
  const submitQ = () => qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));

  qAmt.value = "12000"; qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  qMemo.value = "김밥천국"; qMemo.dispatchEvent(new w.Event("input", { bubbles: true }));
  submitQ(); await wait(80);
  assert.strictEqual(qDup.hidden, false, "빠른 입력도 중복을 알려야 해요");
  log.push(`빠른 입력 중복 → "${qDup.querySelector("#qaDupMsg").textContent}"`);

  // 날짜를 바꾸면 경고가 숨고 권한도 풀린다 (금액만 보던 곳)
  qDate.value = w.eval("addDays(today(),-1)"); qDate.dispatchEvent(new w.Event("change", { bubbles: true }));
  assert.strictEqual(qDup.hidden, true, "날짜를 바꾸면 경고가 숨겨져야 해요");
  assert.strictEqual(w.eval("QA.dupOk"), false, "날짜를 바꾸면 QA.dupOk가 꺼져야 해요");
  log.push("빠른 입력: 날짜를 바꿈 → 경고 숨김 · dupOk 꺼짐");

  // 날짜를 되돌리면 다시 경고, [그래도 저장] 뒤 기록이 막혔을 때 가게를 바꾸면 권한이 풀린다
  qDate.value = w.eval("today()"); qDate.dispatchEvent(new w.Event("change", { bubbles: true }));
  submitQ(); await wait(80);
  assert.strictEqual(qDup.hidden, false, "값이 같으면 다시 경고해야 해요");
  const qBefore = count();
  w.eval('QA.busy=true; document.querySelector("#qaDupGo").click(); QA.busy=false');
  await wait(80);
  assert.strictEqual(w.eval("QA.dupOk"), true, "누른 직후에는 [그래도 저장] 권한이 있어요");
  assert.strictEqual(qDup.hidden, true, "[그래도 저장]을 누르면 경고는 접혀요");
  qMemo.value = "김밥천국2"; qMemo.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(w.eval("QA.dupOk"), false, "가게를 바꾸면 QA.dupOk가 꺼져야 해요");
  assert.strictEqual(count(), qBefore, "기록이 막힌 동안에는 기록되지 않아요");
  log.push("빠른 입력: 기록이 막힌 뒤 가게를 바꿈 → dupOk 꺼짐");

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 중복 확인 권한 초기화 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
