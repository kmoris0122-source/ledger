// 10번(배포 전 수정 4) — 가져온 기록·완료한 할 일을 지우다 중간에 실패해도, 이미 지운 것은 [되돌리기]로 되살린다
//   고치기 전: 일부만 지워지고 실패하면 되돌리기 단추 없이 "지우지 못했어요"만 떴어요.
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  a.seed({});
  const log = [];

  // ─ (1) 가져온 기록: 지출은 지워지고 수입에서 실패 → 지출 2건은 [되돌리기]로 되살아난다
  const pg = dom.pg;
  pg.docs.push(
    { id: "imp1", collection: "imports", data: { name: "11월 카드", from: "2026-11-01", to: "2026-11-30", expenses: 2, income: 1, at: 1 } },
    { id: "ie1", collection: "expenses", data: { importId: "imp1", date: "2026-11-03", month: "2026-11", amount: 4500, method: "신한", category: "카페·간식", memo: "커피", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 1 } },
    { id: "ie2", collection: "expenses", data: { importId: "imp1", date: "2026-11-07", month: "2026-11", amount: 12000, method: "신한", category: "식비", memo: "김밥", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 2 } },
    { id: "ii1", collection: "income", data: { importId: "imp1", date: "2026-11-25", month: "2026-11", label: "월급", amount: 3000000, createdAt: 3 } },
  );
  w.eval(`
    (()=>{ const real=sb.from.bind(sb); let n=0;
      const wrap=(bb,mode)=>({ select:()=>wrap(bb.select(),mode), eq:(k,v)=>wrap(bb.eq(k,v),mode), order:()=>wrap(bb.order(),mode), range:()=>wrap(bb.range(),mode),
        delete:()=>wrap(bb.delete(),"del"),
        then:(res,rej)=>{ if(mode==="del"){ n++; if(n===window.__failAt) return Promise.reject(new Error("boom")).then(res,rej); } return bb.then(res,rej); } });
      window.__failAt=2; window.__sbRestore=()=>{ sb.from=real; };
      sb.from=(t)=>wrap(real(t),"read"); })()`);
  const ce = w.console.error; w.console.error = () => {};
  w.eval("openImport()");
  await wait(60);
  const btn = w.document.querySelector('[data-imp-del="imp1"]');
  assert.ok(btn, "가져온 기록 목록에 지우기 단추가 있어야 해요");
  btn.click();
  for (let i = 0; i < 20 && !btn.textContent.includes("건 지우기"); i++) await wait(30);
  assert.strictEqual(btn.textContent, "지출 2건·수입 1건 지우기");
  await wait(450);
  btn.click();
  for (let i = 0; i < 40 && pg.docs.some((r) => r.data && r.data.importId === "imp1" && r.collection === "expenses"); i++) await wait(30);
  await wait(80);
  w.console.error = ce;
  assert.strictEqual(pg.docs.filter((r) => r.collection === "expenses" && r.data.importId === "imp1").length, 0, "지출은 지워진 상태");
  assert.strictEqual(pg.docs.filter((r) => r.collection === "income" && r.data.importId === "imp1").length, 1, "수입은 남아 있어요");
  let t = a.toast();
  assert.ok(t.text.includes("일부만 지워졌"), `일부만 지워졌다는 안내: ${t.text}`);
  assert.strictEqual(t.actionLabel, "되돌리기", "실패해도 되돌리기 단추가 있어야 해요");
  log.push(`가져온 기록: 지출 2건만 지워지고 실패 → "${t.text}" [${t.actionLabel}]`);

  a.clickToastAction();
  for (let i = 0; i < 40 && w.eval('S.db.rows("expenses").length') < 2; i++) await wait(30);
  const back = w.eval('S.db.rows("expenses")').map((r) => r.id).sort();
  assert.strictEqual(JSON.stringify(back), '["ie1","ie2"]', "이미 지워진 지출 2건이 되살아나야 해요");
  assert.strictEqual(w.eval('S.db.rows("income").length'), 1, "남아 있던 수입도 그대로");
  assert.ok(w.eval('S.db.rows("imports")')[0], "가져오기 목록도 그대로");
  log.push(`[되돌리기] → 지출 ${back.join(",")} 복구 · 수입 1건 · 가져오기 목록 유지`);
  w.eval("window.__sbRestore?.()");

  // ─ (2) 완료한 할 일: 첫 번째는 지워지고 두 번째에서 실패 → 지운 1개만 [되돌리기]로 되살아난다
  w.eval("closeSheet(true)");
  a.seed({
    todos: [
      { id: "t1", label: "약국 들르기", done: true, prio: "mid", category: "일", due: today, createdAt: 1 },
      { id: "t2", label: "은행", done: true, prio: "mid", category: "재정", due: today, createdAt: 2 },
      { id: "t3", label: "세탁소", done: true, prio: "mid", category: "생활", due: today, createdAt: 3 },
    ],
  });
  w.eval('for(const x of S.todos){ const {id,...d}=x; S.db.collection("todos").doc(id).set(d); }');
  w.eval(`
    (()=>{ const real=S.db.collection.bind(S.db); let n=0;
      S.db.collection=(c)=>{ const col=real(c); if(c!=="todos") return col;
        return Object.assign({}, col, { doc:(id)=>{ const d=col.doc(id);
          return Object.assign({}, d, { delete: async()=>{ n++; if(n===2) throw new Error("boom"); return d.delete(); } }); } }); };
      window.__todoRestore=()=>{ S.db.collection=real; }; })()`);
  w.eval('S.todoView="done"; setTab("todo",1,true);');
  const link = w.document.querySelector('[data-act="clear-done"]');
  assert.ok(link, "완료 항목 지우기 단추가 있어야 해요");
  link.click();
  await wait(20);
  assert.strictEqual(link.textContent, "완료 3개 지우기");
  w.console.error = () => {};
  await wait(450);
  link.click();
  for (let i = 0; i < 40 && w.eval('S.db.rows("todos").length') > 2; i++) await wait(30);
  await wait(80);
  w.console.error = ce;
  const left = w.eval('S.db.rows("todos")').map((r) => r.id).sort();
  assert.strictEqual(JSON.stringify(left), '["t2","t3"]', "첫 번째만 지워져 있어야 해요");
  t = a.toast();
  assert.strictEqual(t.text.startsWith("완료 3개 중 1개만 지웠어요"), true, `완료 문구: ${t.text}`);
  assert.strictEqual(t.actionLabel, "되돌리기", "일부만 지워져도 되돌리기 단추가 있어야 해요");
  log.push(`완료한 할 일: "${t.text}" [${t.actionLabel}] · 남은 기록 ${left.join(",")}`);

  a.clickToastAction();
  for (let i = 0; i < 40 && w.eval('S.db.rows("todos").length') < 3; i++) await wait(30);
  const restored = w.eval('S.db.rows("todos")');
  assert.strictEqual(restored.length, 3);
  assert.strictEqual(restored.find((r) => r.id === "t1").done, true, "지운 1개가 완료 표시 그대로 돌아와요");
  log.push(`[되돌리기] → 할 일 ${restored.length}개 (t1 완료 표시 유지)`);
  w.eval("window.__todoRestore?.()");

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 일부만 지워졌을 때 되돌리기 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
