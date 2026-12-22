// 1+4번: 바뀐 칸만 합치는 저장, 연결이 돌아왔을 때 놓친 변경 다시 읽기
// 가짜 서버 하나에 앱 두 개(폰·컴퓨터)를 붙여 실제 저장 계층(SupaDB)을 그대로 돌려요. 실제 장부에는 접속하지 않아요.
const assert = require("assert");
const { makeDOM } = require("./harness.js");
const J = (x) => JSON.parse(JSON.stringify(x));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function server() {
  const rows = new Map();   // "col/id" -> {collection,id,data,version}
  const put = (c, id, data) => { const k = c + "/" + id, o = rows.get(k); const r = { collection: c, id, data: J(data), version: o ? o.version + 1 : 1 }; rows.set(k, r); return r; };
  return { rows, put, get: (c, id) => rows.get(c + "/" + id) };
}
// 기기 하나: 서버에 붙는 앱. net.down이면 요청 실패, net.gate가 있으면 불러오기 답을 그때까지 늦춤
async function device(sv) {
  const dom = makeDOM(), w = dom.window; await wait(20);
  const net = { down: false, gate: null, selects: 0, calls: [], status: null, event: null };
  const q = (mode, arg) => { const f = []; const b = {
    select() { return b; }, order() { return b; }, range() { return b; }, eq(k, v) { f.push([k, v]); return b; },
    gte() { return b; }, lt() { return b; }, delete() { mode = "delete"; return b; },
    upsert(d) { mode = "upsert"; arg = d; return b; },
    then(ok, no) { return (async () => {
      if (net.down) return { data: null, error: { message: "network" } };
      if (mode === "upsert") { const r = sv.put(arg.collection, arg.id, arg.data); net.calls.push("upsert"); return { data: [{ version: r.version }], error: null }; }
      const hit = [...sv.rows.values()].filter((r) => f.every(([k, v]) => k === "owner" || r[k] === v));
      if (mode === "delete") { hit.forEach((r) => sv.rows.delete(r.collection + "/" + r.id)); return { data: null, error: null }; }
      const out = J(hit); net.selects++; if (net.gate) await net.gate;
      return { data: out, error: null };
    })().then(ok, no); } }; return b; };
  w.__net = {
    from: () => q("select"),
    rpc: async (name, a) => { assert.equal(name, "docs_merge"); if (net.hold) await net.hold; if (net.down) return { data: null, error: { message: "network" } };
      net.calls.push(J(a)); const r = sv.get(a.p_collection, a.p_id); if (!r) return { data: { status: "not_found" }, error: null };
      if (a.p_version != null && a.p_version !== r.version) return { data: J({ status: "conflict", version: r.version, data: r.data }), error: null };
      const n = sv.put(a.p_collection, a.p_id, { ...r.data, ...a.p_patch }); return { data: J({ status: "ok", version: n.version, data: n.data }), error: null }; },
    channel: () => { const c = { on(_t, _o, f) { net.event = f; return c; }, subscribe(f) { net.status = f; return c; } }; return c; },
  };
  w.eval("sb.from=__net.from; sb.rpc=__net.rpc; sb.channel=__net.channel;");
  return { dom, w, net, ev: (x) => w.eval(x), row: (c, id) => J(w.eval(`SupaDB.rows(${JSON.stringify(c)})`)).find((r) => r.id === id), close: () => w.close() };
}
const code = (p) => p.then(() => "ok", (e) => e.code);

const T = {
  "같은 기록의 다른 칸을 두 기기에서 고치면 둘 다 남음": async () => {
    const sv = server(); sv.put("settings", "main", { a: 1, b: 1 });
    const [A, B] = await Promise.all([device(sv), device(sv)]);
    await Promise.all([A, B].map((d) => d.ev(`SupaDB.doc("settings/main").get()`)));
    await A.ev(`SupaDB.doc("settings/main").update({a:2})`);
    await B.ev(`SupaDB.doc("settings/main").update({b:2})`);
    assert.deepEqual(sv.get("settings", "main").data, { a: 2, b: 2 });
    assert.deepEqual(B.row("settings", "main"), { id: "main", a: 2, b: 2 }, "저장한 기기 화면도 최신");
    A.close(); B.close();
  },
  "예상 버전이 다르면 저장하지 않고 화면은 서버 내용": async () => {
    const sv = server(); sv.put("todos", "t", { x: 1 }); const A = await device(sv);
    await A.ev(`SupaDB.doc("todos/t").get()`); sv.put("todos", "t", { x: 9 });
    assert.equal(await code(A.ev(`SupaDB.doc("todos/t").update({x:2},{ifVersion:1})`)), "conflict");
    assert.equal(sv.get("todos", "t").data.x, 9); assert.equal(A.row("todos", "t").x, 9); assert.equal(A.ev(`SupaDB.version("todos","t")`), 2);
    sv.rows.delete("todos/t");
    assert.equal(await code(A.ev(`SupaDB.doc("todos/t").update({x:3})`)), "not_found"); assert.equal(A.row("todos", "t"), undefined);
    A.close();
  },
  "저장이 실패하면 되돌리고, 그 사이 온 새 내용은 지우지 않음": async () => {
    const sv = server(); sv.put("todos", "t", { x: 1 }); const A = await device(sv);
    await A.ev(`SupaDB.doc("todos/t").get()`); A.ev(`SupaDB.live()`); A.net.down = true;
    assert.equal(await code(A.ev(`SupaDB.doc("todos/t").update({x:2})`)), "unavailable"); assert.equal(A.row("todos", "t").x, 1);
    let go; A.net.hold = new Promise((r) => (go = r)); const p = code(A.ev(`SupaDB.doc("todos/t").update({x:2})`)); await wait(5);
    const n = sv.put("todos", "t", { x: 7 }); A.net.event({ eventType: "UPDATE", new: J(n) }); go(); await p;
    assert.equal(A.row("todos", "t").x, 7); A.close();
  },
  "다시 연결되면 놓친 수정·추가·삭제를 읽고, 신호가 겹쳐도 한 번": async () => {
    const sv = server(); sv.put("todos", "a", { x: 1 }); sv.put("todos", "b", { x: 1 }); const A = await device(sv);
    await A.ev(`SupaDB.doc("todos/a").get()`); A.ev(`SupaDB.live()`); A.net.status("SUBSCRIBED"); await wait(10);
    assert.equal(A.net.selects, 1, "처음 연결은 다시 읽지 않음");
    A.net.status("CHANNEL_ERROR"); sv.put("todos", "a", { x: 2 }); sv.rows.delete("todos/b"); sv.put("todos", "c", { x: 3 });
    A.w.dispatchEvent(new A.w.Event("online")); A.net.status("SUBSCRIBED"); await wait(2300);
    assert.equal(A.net.selects, 2); assert.equal(A.row("todos", "a").x, 2); assert.equal(A.row("todos", "b"), undefined); assert.equal(A.row("todos", "c").x, 3);
    // 실시간 연결이 끊김을 못 느낀 경우: online만 와도 읽음
    sv.put("todos", "a", { x: 4 }); A.w.dispatchEvent(new A.w.Event("online")); await wait(2200); assert.equal(A.row("todos", "a").x, 4);
    A.close();
  },
  "다시 읽는 동안 고치거나 지우거나 저장 중인 기록을 옛 값으로 덮지 않음": async () => {
    const sv = server(); for (const i of ["a", "b", "c"]) sv.put("todos", i, { x: 1 }); const A = await device(sv);
    await A.ev(`SupaDB.doc("todos/a").get()`);
    let open; A.net.gate = new Promise((r) => (open = r)); const rf = A.ev(`SupaDB.refresh()`); await wait(5);
    await A.ev(`SupaDB.doc("todos/a").update({x:2})`); await A.ev(`SupaDB.doc("todos/b").delete()`); await A.ev(`SupaDB.doc("todos/n").set({x:5})`);
    let go; A.net.hold = new Promise((r) => (go = r)); const p = A.ev(`SupaDB.doc("todos/c").update({x:3})`); await wait(5);
    open(); await rf;
    assert.equal(A.row("todos", "a").x, 2); assert.equal(A.row("todos", "b"), undefined); assert.equal(A.row("todos", "n").x, 5); assert.equal(A.row("todos", "c").x, 3);
    go(); await p; assert.equal(sv.get("todos", "c").data.x, 3); A.close();
  },
  "저장 중이라 건너뛴 새 내용은 저장이 실패하면 다시 읽음": async () => {
    const sv = server(); sv.put("todos", "a", { x: 1 }); const A = await device(sv); await A.ev(`SupaDB.doc("todos/a").get()`);
    let go; A.net.hold = new Promise((r) => (go = r)); const p = code(A.ev(`SupaDB.doc("todos/a").update({x:2},{ifVersion:1})`)); await wait(5);
    sv.put("todos", "a", { x: 8 }); await A.ev(`SupaDB.refresh()`); assert.equal(A.row("todos", "a").x, 2);
    A.net.down = true; go(); await wait(0); A.net.down = false; await p; await wait(2200); assert.equal(A.row("todos", "a").x, 8); A.close();
  },
  "예산 창은 고친 칸만 보냄": async () => {
    const sv = server(); sv.put("settings", "main", { varBudget: 1000000, incenMonthly: 500000, m1Name: "인센", m2Name: "신한" });
    const A = await device(sv); await A.ev(`SupaDB.doc("settings/main").get()`);
    A.ev(`S.db=SupaDB; S.canWrite=true; S.loaded=true; S.settings=SupaDB.rows("settings").map(({id,...d})=>d)[0]; openSheet("budget")`);
    sv.put("settings", "main", { ...sv.get("settings", "main").data, incenMonthly: 700000, other: 1 });
    A.ev(`(()=>{ const e=document.getElementById("f-budget-varBudget"); e.value="1,200,000"; document.getElementById("sheetForm").requestSubmit(); })()`);
    await wait(100); const d = sv.get("settings", "main").data;
    assert.equal(d.varBudget, 1200000); assert.equal(d.incenMonthly, 700000); assert.equal(d.other, 1);
    assert(!("incenMonthly" in A.net.calls[0].p_patch)); assert.equal(A.net.calls.filter((c) => c === "upsert").length, 0); A.close();
  },
  "계획 외 해제: 그 사이 바뀐 기록은 고치지 않고 알림": async () => {
    const sv = server(); const m = new Date().toISOString().slice(0, 7); sv.put("expenses", "e", { month: m, amount: 1, unplanned: true });
    const A = await device(sv); await A.ev(`SupaDB.doc("expenses/e").get()`); A.ev(`S.db=SupaDB; S.canWrite=true`);
    sv.put("expenses", "e", { month: m, amount: 2, unplanned: true });
    assert.equal(await A.ev(`clearUnplanned("e")`), false); assert.equal(sv.get("expenses", "e").data.amount, 2);
    assert.match(A.w.document.getElementById("toastHost").textContent, /다른 기기에서/);
    assert.equal(await A.ev(`clearUnplanned("e")`), true); assert.deepEqual(sv.get("expenses", "e").data, { month: m, amount: 2, unplanned: false }); A.close();
  },
  "연결 통장: 통장이 바뀌었으면 옛 잔액을 쓰지 않고 다시 셈함, 끊겼다 돌아오면 저장": async () => {
    const sv = server(); const base = { name: "통장", type: "현금", link: "신한", baseAmount: 1000, baseAt: Date.now() - 1000, value: 900, principal: 900 };
    sv.put("invest", "i", base); const A = await device(sv);
    await A.ev(`SupaDB.doc("invest/i").get()`); await A.ev(`SupaDB.collection("expenses").get()`);
    A.ev(`S.db=SupaDB; S.canWrite=true; S.loaded=true; S.recent=[]; S.income=[]; S.got={recent:true,settings:true,expenses:true};
      SupaDB.collection("invest").onSnapshot(s=>{ S.invest=docs(s); schedule(); })`);
    await wait(100); sv.put("invest", "i", { ...base, baseAmount: 5000, memo: "다른 기기" });
    await wait(1400); assert.notEqual(sv.get("invest", "i").data.value, 1000);
    await wait(1400); assert.equal(sv.get("invest", "i").data.value, 5000); assert.equal(sv.get("invest", "i").data.memo, "다른 기기");
    A.net.down = true; A.ev(`S.income=[{id:"n",deposit:"i",amount:50,date:"",createdAt:Date.now()}]; schedule()`); await wait(1400);
    assert.equal(sv.get("invest", "i").data.value, 5000); A.net.down = false; A.w.dispatchEvent(new A.w.Event("online")); await wait(1400);
    assert.equal(sv.get("invest", "i").data.value, 5050); A.close();
  },
};
(async () => {
  const err = console.error; console.error = () => {};
  const rs = await Promise.all(Object.entries(T).map(async ([n, f]) => { try { await f(); return [n]; } catch (e) { return [n, e]; } }));
  console.error = err; let bad = 0;
  for (const [n, e] of rs) { if (e) bad++; console.log(`  ${e ? "✘" : "✔"} ${n}${e ? "\n" + e.stack : ""}`); }
  process.exit(bad ? 1 : 0);
})();
