// 5번 — 중복 경고: 날짜·금액·가게가 모두 같을 때만 알리고 [그래도 저장]을 둔다 (가게가 비면 알리지 않음)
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
  a.seed({
    expenses: [
      { ...base, id: "e1", amount: 12000, memo: "김밥천국", createdAt: 1 },
      { ...base, id: "e2", amount: 9000, memo: "", createdAt: 2 },
      { ...base, id: "e3", date: w.eval("addDays(today(),-1)"), amount: 7000, memo: "커피", createdAt: 3 },
    ],
  });
  w.eval('for(const e of S.expenses){ const {id,...d}=e; S.db.collection("expenses").doc(id).set(d); }');
  const log = [];

  const openAndFill = (amount, memo) => {
    w.eval('openSheet("expense")');
    const f = w.document.getElementById("sheetForm");
    const ai = f.querySelector("#f-expense-amount"), mi = f.querySelector("#f-expense-memo");
    ai.value = String(amount); ai.dispatchEvent(new w.Event("input", { bubbles: true }));
    mi.value = memo; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
    return f;
  };
  const warn = (f) => {
    const b = f.querySelector("#dupWarn");
    return { hidden: b.hidden, text: b.querySelector("#dupMsg").textContent, canSave: !!b.querySelector("#dupGo") };
  };
  const count = () => w.eval('S.db.rows("expenses").length');

  // (1) 날짜·금액·가게가 모두 같으면 경고가 뜨고 아직 저장되지 않는다
  let f = openAndFill(12000, "김밥천국");
  const before = count();
  f.querySelector('button[type="submit"].primary').click();
  await wait(80);
  assert.strictEqual(warn(f).hidden, false, "중복이면 경고가 보여야 해요");
  assert.ok(warn(f).text.includes("같은 날짜·금액·가게 기록이 이미 있어요"), warn(f).text);
  assert.strictEqual(count(), before, "경고 단계에서는 저장되지 않아요");
  log.push(`같은 날짜·금액·가게 → 경고 "${warn(f).text}" · 저장 ${count()}건 그대로`);

  // (2) [그래도 저장]을 누르면 저장된다
  w.eval('document.querySelector("#dupGo").click()');
  for (let i = 0; i < 30 && count() === before; i++) await wait(30);
  assert.strictEqual(count(), before + 1, "[그래도 저장]이면 저장돼야 해요");
  log.push(`[그래도 저장] → ${before}건 → ${count()}건`);

  // (3) 금액이 다르면 경고 없음
  w.eval('closeSheet(true)');
  f = openAndFill(12001, "김밥천국");
  f.querySelector('button[type="submit"].primary').click();
  await wait(80);
  assert.strictEqual(warn(f).hidden, true, "금액이 다르면 알리지 않아요");
  log.push("금액만 다름 → 경고 없음");

  // (4) 가게가 비어 있으면 알리지 않음
  w.eval('closeSheet(true)');
  const before2 = count();
  f = openAndFill(9000, "");
  f.querySelector('button[type="submit"].primary').click();
  await wait(120);
  assert.strictEqual(warn(f).hidden, true, "가게가 비면 알리지 않아요");
  assert.strictEqual(count(), before2 + 1, "빈 가게는 그냥 저장돼요");
  log.push(`가게 빈칸 → 경고 없이 저장 (${before2}→${count()})`);

  // (5) 날짜가 다르면(어제 같은 금액·가게) 알리지 않음
  w.eval('closeSheet(true)');
  f = openAndFill(7000, "커피");           // e3은 어제 기록
  f.querySelector('button[type="submit"].primary').click();
  await wait(120);
  assert.strictEqual(warn(f).hidden, true, "날짜가 다르면 알리지 않아요");
  log.push("날짜만 다름 → 경고 없음");

  // (6) 빠른 입력도 같은 함수로 경고하고 [그래도 저장]
  w.eval('closeSheet(true); setTab("spend",1,true)');
  const qf = w.document.getElementById("qadd");
  const qBefore = count();
  qf.querySelector("#qaAmt").value = "12000";
  qf.querySelector("#qaAmt").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.querySelector("#qaMemo").value = "김밥천국";
  qf.querySelector("#qaMemo").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await wait(80);
  const qb = qf.querySelector("#qaDup");
  assert.strictEqual(qb.hidden, false, "빠른 입력도 경고해야 해요");
  assert.ok(qb.querySelector("#qaDupMsg").textContent.includes("같은 날짜·금액·가게 기록이 이미 있어요"));
  assert.strictEqual(count(), qBefore, "경고 단계에서는 기록하지 않아요");
  log.push(`빠른 입력 중복 → "${qb.querySelector("#qaDupMsg").textContent}"`);

  qb.querySelector("#qaDupGo").click();
  for (let i = 0; i < 30 && count() === qBefore; i++) await wait(30);
  assert.strictEqual(count(), qBefore + 1, "[그래도 저장]이면 기록돼요");
  log.push(`빠른 입력 [그래도 저장] → ${qBefore}건 → ${count()}건`);

  // (7) 두 곳이 같은 함수를 쓰는지
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const uses = (src.match(/dupHit\(/g) || []).length;
  assert.ok(/dupShow\(hit\)/.test(src) && /if\(hit\)\{ const b=f\.querySelector\("#qaDup"\)/.test(src));
  assert.ok(uses >= 3, `dupHit 정의 1 + 쓰는 곳 2 이상 (지금 ${uses})`);
  log.push(`공용 함수: dupHit·dupSentence — 기록 창·빠른 입력에서 함께 사용 (dupHit 참조 ${uses}곳)`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 5번 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
