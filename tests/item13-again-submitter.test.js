// 13번(배포 전 수정 5) — 제출한 단추가 있으면 그 단추의 data-again만 따르고,
//   단추 없이(requestSubmit) 제출될 때만 form._dupAgain을 따라요.
//   고치기 전: [하나 더] 중복 경고를 [취소]로 닫은 뒤 일반 [저장]을 누르면 _dupAgain이 남아 있어,
//   [그래도 저장]이 '이어서 적기'(하나 더) 모드로 저장해 창이 다시 열렸어요 (일반 저장인데 모드가 샘).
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
  const sheet = () => w.document.getElementById("sheetForm");
  const openAndFill = (amount, memo) => {
    w.eval('openSheet("expense")');
    const f = sheet();
    const ai = f.querySelector("#f-expense-amount"), mi = f.querySelector("#f-expense-memo");
    ai.value = String(amount); ai.dispatchEvent(new w.Event("input", { bubbles: true }));
    mi.value = memo; mi.dispatchEvent(new w.Event("input", { bubbles: true }));
    return f;
  };
  const noteOf = () => { const f = sheet(); return f ? f.querySelector("#sheetNote").textContent : ""; };
  const saveUntil = async (before) => { for (let i = 0; i < 30 && count() === before; i++) await wait(30); return count(); };

  // (1) 단추 있는 제출 — 일반 [저장]은 _dupAgain이 남아 있어도 일반 저장으로 (모드가 새지 않음)
  let f = openAndFill(12000, "김밥천국");
  f.querySelector("[data-again]").click();
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false, "'하나 더'로 저장하면 중복을 알려야 해요");
  assert.strictEqual(f._dupAgain, true, "경고 때는 누른 단추의 모드('하나 더')를 기억해요");
  f.querySelector("#dupNo").click();
  await wait(50);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, true, "[취소]를 누르면 경고는 접혀요");
  assert.strictEqual(f._dupAgain, true, "취소해도 기억(_dupAgain)은 남아 있어요 — 여기가 문제 지점");
  let b = count();
  f.querySelector('button[type="submit"].primary').click();   // 일반 [저장]
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false, "일반 [저장]도 중복은 알려야 해요");
  assert.strictEqual(f._dupAgain, false, "일반 [저장] 단추로 제출했으면 기억을 '하나 더'로 다시 켜지 않아요");
  f.querySelector("#dupGo").click();                            // 단추 없이 requestSubmit
  assert.strictEqual(await saveUntil(b), b + 1, "[그래도 저장]이면 저장돼야 해요");
  await wait(400);
  assert.ok(!sheet(), "일반 [저장]으로 저장했으면 창이 닫혀야 해요 ('이어서 적기' 창이 열리면 모드가 샌 것)");
  assert.ok(!noteOf().includes("이어서 적기"), `'이어서 적기'로 새지 않아야 해요 (지금: "${noteOf()}")`);
  log.push(`'하나 더' 경고 → [취소] → 일반 [저장] → [그래도 저장] → ${b}건 → ${b + 1}건 · 창 닫힘(일반 저장)`);

  // (2) 단추 있는 제출 — [하나 더] 단추면 _dupAgain이 꺼져 있어도 '이어서 적기' 모드
  f = openAndFill(12000, "김밥천국");
  assert.strictEqual(f._dupAgain, false, "새 창은 모드 기억이 꺼진 채로 열려요");
  f.querySelector("[data-again]").click();
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false, "'하나 더'도 중복은 알려야 해요");
  b = count();
  f.querySelector("#dupGo").click();
  assert.strictEqual(await saveUntil(b), b + 1, "[그래도 저장]이면 저장돼야 해요");
  await wait(200);
  const f2 = sheet();
  assert.ok(f2, "'하나 더'로 저장했으면 이어 적을 창이 열려 있어야 해요");
  assert.ok(noteOf().includes("이어서 적기"), `'이어서 적기' 안내가 보여야 해요 (지금: "${noteOf()}")`);
  log.push(`새 창(모드 꺼짐) + [하나 더] → [그래도 저장] → ${b}건 → ${b + 1}건 · 안내 "${noteOf()}"`);

  // (3) 단추 없는 제출 — 기억해 둔 _dupAgain을 따라요 ([그래도 저장]이 requestSubmit으로 다시 낼 때)
  w.eval('closeSheet(true)');
  await wait(300);
  f = openAndFill(12000, "김밥천국");
  f._dupAgain = true;                       // 단추 없이 제출될 때만 쓰는 기억
  f.requestSubmit();                        // 제출한 단추 없음 (SubmitEvent.submitter === null)
  await wait(100);
  assert.strictEqual(f.querySelector("#dupWarn").hidden, false, "중복은 그대로 알려야 해요");
  b = count();
  f.querySelector("#dupGo").click();
  assert.strictEqual(await saveUntil(b), b + 1, "[그래도 저장]이면 저장돼야 해요");
  await wait(200);
  assert.ok(sheet(), "단추 없이 제출했으면 기억한 '하나 더' 모드로 이어 적기 창이 열려야 해요");
  assert.ok(noteOf().includes("이어서 적기"), `'이어서 적기' 안내가 보여야 해요 (지금: "${noteOf()}")`);
  log.push(`단추 없이 requestSubmit + _dupAgain=true → ${b}건 → ${b + 1}건 · 안내 "${noteOf()}"`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 제출 단추 우선 · 단추 없을 때만 기억 사용 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
