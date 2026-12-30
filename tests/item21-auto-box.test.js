// 21번 (2026-12-30) — 결제 문자·알림 자동 입력 확인 칸: 넣지 않은 건(autoBox) 보여 주기·넣기·지우기·되돌리기
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x), t = ev("today()"), m = t.slice(0, 7);
  const E = (id, amount, x = {}) => ({ id, date: t, month: m, amount, method: "신한", category: "식비", memo: id, createdAt: 1, ...x });
  const B = (id, kind, amount, x = {}) => ({ id: "box-" + id, kind, amount, date: t, month: m, time: "08:52", method: "신한", memo: "가나 " + id, createdAt: 1, ...x });
  a.seed({ expenses: [E("sms-1", 2000, { auto: true, reviewed: false }), E("hand", 9000)] });
  w.__box = [B("d", "dup", 3000, { name: "모닝커피" }), B("f", "fixed", 131000, { name: "관리비", was: 120000 }), B("w", "withdraw", 660000, { category: "쇼핑" }),
    B("c", "cancel", 9000, { match: "hand" }), B("u", "unread", undefined, { text: "USD 22.00 ABC <b>" }), B("z", "dup", 1, { done: true })];
  ev(`S.autoBox=__box.map(x=>({...x})); for(const x of __box){ const {id,...v}=x; S.db.collection("autoBox").doc(id).set(v); } for(const e of S.expenses){ const {id,...v}=e; S.db.collection("expenses").doc(id).set(v); } setTab("home",1,true); render()`);
  await wait(450);
  const card = () => [...d.querySelectorAll("#view .card")].find((c) => /자동 입력 확인/.test(c.textContent));
  const box = (id) => ev(`S.db.rows("autoBox").find(x=>x.id==="box-${id}")`), exp = (id) => ev(`S.db.rows("expenses").find(x=>x.id==="${id}")`);
  const tap = async (k, id) => { d.querySelector(`#view [data-box-${k}="box-${id}"]`).click(); await wait(80); };

  assert.ok(card().textContent.includes("6건"), "끝낸 것은 세지 않음");
  assert.ok(card().textContent.includes("고정비에는 120,000원으로"), "고정비 금액이 다르면 알려 줌");
  assert.ok(card().textContent.includes("USD 22.00 ABC <b>") && !card().querySelector(".abox b"), "받은 글은 글자로만");
  console.log("  · 지출 1건 + 알려 줄 것 5건");

  await tap("yes", "w");
  assert.equal(exp("sms-w").amount, 660000); assert.equal(exp("sms-w").category, "쇼핑"); assert.equal(exp("sms-w").reviewed, true); assert.equal(box("w").done, true);
  a.clickToastAction(); await wait(80);
  assert.equal(exp("sms-w"), undefined); assert.equal(box("w").done, false);
  console.log("  · 출금 후보 → 지출로 넣기 → 되돌리기");

  await tap("no", "w"); assert.equal(box("w").done, true); assert.equal(exp("sms-w"), undefined);
  await tap("yes", "c"); assert.equal(exp("hand"), undefined, "취소된 지출을 지움"); assert.equal(box("c").done, true);
  a.clickToastAction(); await wait(80); assert.equal(exp("hand").amount, 9000, "되돌리면 다시 있음");
  console.log("  · 취소 → 지출 지우기 → 되돌리기");

  await tap("yes", "u"); assert.ok(d.getElementById("sheetForm"), "직접 적기 창"); assert.ok(!box("u").done); ev("closeSheet()"); await wait(50);
  d.querySelector('#view [data-auto-ok="all"]').click(); await wait(150);
  assert.equal(exp("sms-1").reviewed, true); assert.equal(box("d").done, true); assert.equal(box("f").done, true); assert.ok(!box("u").done, "못 읽은 글은 남음");
  console.log("  · 모두 확인은 겹친 것·고정비까지만");
  console.log("✔ 21번 통과");
}
run().catch((e) => { console.error(e); process.exit(1); });
