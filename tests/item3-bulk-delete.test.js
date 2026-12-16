// 3번 — 한꺼번에 지우기: 가져온 기록·완료한 할 일 모두 지울 건수를 먼저 보여 주고 되돌리기
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  a.seed({});
  const log = [];

  // ─ 가져온 기록: 2건(지출)·1건(수입)짜리 가져오기 한 번
  const pg = dom.pg;
  pg.docs.push(
    { id: "imp1", collection: "imports", data: { name: "11월 카드", from: "2026-11-01", to: "2026-11-30", expenses: 2, income: 1, at: 1 } },
    { id: "ie1", collection: "expenses", data: { importId: "imp1", date: "2026-11-03", month: "2026-11", amount: 4500, method: "신한", category: "카페·간식", memo: "커피", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 1 } },
    { id: "ie2", collection: "expenses", data: { importId: "imp1", date: "2026-11-07", month: "2026-11", amount: 12000, method: "신한", category: "식비", memo: "김밥", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 2 } },
    { id: "ii1", collection: "income", data: { importId: "imp1", date: "2026-11-25", month: "2026-11", label: "월급", amount: 3000000, createdAt: 3 } },
    { id: "other1", collection: "expenses", data: { date: today, month, amount: 1000, method: "신한", category: "기타", memo: "내 기록", createdAt: 4 } },
  );
  w.eval("openImport()");
  await wait(60);
  let btn = w.document.querySelector('[data-imp-del="imp1"]');
  assert.ok(btn, "가져온 기록 목록에 지우기 단추가 있어야 해요");

  // 1단계: 누르면 건수를 먼저 보여 주고 아직 지우지 않는다
  btn.click();
  for (let i = 0; i < 20 && !btn.textContent.includes("건 지우기"); i++) await wait(30);
  assert.strictEqual(btn.textContent, "지출 2건·수입 1건 지우기");
  assert.strictEqual(pg.docs.filter((r) => r.data && r.data.importId === "imp1").length, 3, "1단계에서는 아직 지우지 않아요");
  log.push(`첫 번째 누름 → 단추 "${btn.textContent}", 실제 삭제 0건`);

  // 2단계: 0.4초 뒤 다시 누르면 지운다
  await wait(450);
  btn.click();
  for (let i = 0; i < 30 && pg.docs.some((r) => r.data && r.data.importId === "imp1"); i++) await wait(30);
  assert.strictEqual(pg.docs.filter((r) => r.data && r.data.importId === "imp1").length, 0, "두 번째 누름에 지워져야 해요");
  assert.ok(!pg.docs.find((r) => r.id === "imp1"), "가져오기 목록에서도 빠져야 해요");
  assert.ok(pg.docs.find((r) => r.id === "other1"), "다른 기록은 그대로여야 해요");
  const t1 = a.toast();
  assert.strictEqual(t1.text.startsWith("가져온 기록 3건을 지웠어요"), true, `완료 문구: ${t1.text}`);
  assert.strictEqual(t1.actionLabel, "되돌리기");
  log.push(`두 번째 누름 → ${t1.text.slice(0, 14)}… / 단추 [${t1.actionLabel}]`);

  // 되돌리기: 같은 id·자료로 다시 들어온다
  a.clickToastAction();
  for (let i = 0; i < 40 && w.eval('S.db.rows("expenses").length') < 2; i++) await wait(30);
  const back = w.eval('S.db.rows("expenses")');
  const ids = back.map((r) => r.id).sort();
  assert.strictEqual(JSON.stringify(ids), '["ie1","ie2"]', "되돌린 지출 id가 같아야 해요");
  assert.strictEqual(back.find((r) => r.id === "ie2").amount, 12000);
  assert.strictEqual(w.eval('S.db.rows("income").length'), 1);
  assert.ok(w.eval('S.db.rows("imports")')[0], "가져오기 목록도 되돌아와야 해요");
  log.push(`되돌리기 → 지출 ${ids.join(",")} · 수입 1건 · 가져오기 목록 복구`);

  // ─ 완료한 할 일 지우기: 건수를 먼저 보여 주고 되돌리기
  w.eval("closeSheet(true)");
  a.seed({
    todos: [
      { id: "t1", label: "약국 들르기", done: true, prio: "mid", category: "일", due: today, createdAt: 1 },
      { id: "t2", label: "은행", done: true, prio: "mid", category: "재정", due: today, createdAt: 2 },
      { id: "t3", label: "안 한 일", done: false, prio: "mid", category: "일", due: today, createdAt: 3 },
    ],
  });
  // 완료 항목을 메모리 DB에도 넣어 둔다 (지우기는 S.db를 거침)
  w.eval('for(const t of S.todos){ const {id,...d}=t; S.db.collection("todos").doc(id).set(d); }');
  w.eval('S.todoView="done"; setTab("todo",1,true);');
  const link = w.document.querySelector('[data-act="clear-done"]');
  assert.ok(link, "완료 항목 지우기 단추가 있어야 해요");

  link.click();
  await wait(20);
  assert.strictEqual(link.textContent, "완료 2개 지우기");
  assert.strictEqual(w.eval('S.db.rows("todos").length'), 3, "1단계에서는 아직 지우지 않아요");
  log.push(`완료 항목 첫 누름 → 단추 "${link.textContent}", 남은 기록 3개`);

  await wait(450);
  link.click();
  for (let i = 0; i < 40 && w.eval('S.db.rows("todos").length') > 1; i++) await wait(30);
  const left = w.eval('S.db.rows("todos")');
  assert.strictEqual(JSON.stringify(left.map((r) => r.id)), '["t3"]', "완료한 것만 지워져야 해요");
  const t2 = a.toast();
  assert.strictEqual(t2.text.startsWith("완료 2개를 지웠어요"), true, `완료 문구: ${t2.text}`);
  assert.strictEqual(t2.actionLabel, "되돌리기");
  log.push(`완료 항목 두 번째 누름 → ${t2.text.slice(0, 12)}… / 단추 [${t2.actionLabel}]`);

  a.clickToastAction();
  for (let i = 0; i < 40 && w.eval('S.db.rows("todos").length') < 3; i++) await wait(30);
  const restored = w.eval('S.db.rows("todos")');
  assert.strictEqual(restored.length, 3);
  assert.strictEqual(restored.find((r) => r.id === "t1").done, true, "완료 표시 그대로 되돌아와야 해요");
  log.push(`되돌리기 → 할 일 ${restored.length}개(완료 표시 유지)`);

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 3번 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
