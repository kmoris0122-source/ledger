// 14번 — 월급날 납입 창: 여러 종목을 한 번에 기록, 다시 눌러도 두 번 더하지 않음,
//         장중 시세 갱신과 겹쳐도 저장, 판 날의 수익률
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, log = [];
  const ev = (x) => w.eval(x);
  const row = (id) => ev('S.db.rows("invest")').find((r) => r.id === id);
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
  const submit = (f) => f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  const until = async (fn) => { for (let i = 0; i < 60 && !fn(); i++) await wait(); assert.ok(fn(), "기다렸지만 안 됐어요: " + fn); };
  const INV = [
    { id: "e1", name: "시험 ETF", type: "주식/ETF", code: "000001", qty: 10, avgPrice: 10000, principal: 100000, price: 12000, value: 120000, monthly: 50000 },
    { id: "e2", name: "시험 ETF 2", type: "주식/ETF", code: "000002", qty: 5, avgPrice: 20000, principal: 100000, price: 20000, value: 100000, monthly: 40000 },
    { id: "s1", name: "시험 적금", type: "예적금·청약", principal: 300000, value: 310000, monthly: 100000 },
    { id: "b1", name: "시험 보험", type: "보험", principal: 500000, value: 200000, monthly: 30000 },
    { id: "n1", name: "납입 없음", type: "주식/ETF", qty: 1, avgPrice: 1000, principal: 1000, price: 1000, value: 1000 },
    { id: "c1", name: "통장", type: "현금·포인트", value: 10000, monthly: 10000 },
  ];
  const open = async () => {
    a.seed({ tab: "invest", invest: JSON.parse(JSON.stringify(INV)) });
    await ev(`Promise.all(S.invest.map(({id,...x})=>S.db.collection("invest").doc(id).set(x)))`);
    ev("openPayday()"); return d.getElementById("payForm");
  };
  const inp = (f, id, k) => f.querySelector(`[data-pay="${id}"] [data-k="${k}"]`);

  // (1) 목록과 미리 채운 수량
  let f = await open();
  assert.strictEqual([...f.querySelectorAll("[data-pay]")].map((x) => x.dataset.pay).join(), "e1,e2,s1,b1");
  assert.strictEqual(inp(f, "e1", "qty").value, "4", "50,000 ÷ 12,000 = 4주");
  assert.strictEqual(inp(f, "s1", "add").value, "100,000");
  // 실제 체결로 고쳐 저장, e2는 비워 건너뜀
  type(inp(f, "e1", "qty"), "5"); type(inp(f, "e1", "price"), "11000"); type(inp(f, "e2", "qty"), "");
  submit(f);
  await until(() => !d.querySelector("#payForm") || d.querySelector(".closing"));
  let e1 = row("e1");
  assert.strictEqual([e1.qty, e1.principal, e1.avgPrice, e1.value].join(), "15,155000,10333,180000");
  assert.strictEqual(e1.paid, ev("today()").slice(0, 7));
  assert.strictEqual(row("e2").qty, 5);
  assert.strictEqual([row("s1").principal, row("s1").value].join(), "400000,410000");
  assert.strictEqual([row("b1").principal, row("b1").value].join(), "530000,200000", "보험 평가액은 그대로");
  assert.strictEqual(ev('S.db.rows("investTrades")').length, 1);
  log.push("한 번에 저장: ETF 15주·평단 10,333원, 적금 +10만, 보험은 원금만");

  // (2) 이미 기록한 종목은 비어 있는 채로
  ev('S.invest=S.db.rows("invest")'); ev("closeSheet(true)"); ev("openPayday()"); f = d.getElementById("payForm");
  assert.strictEqual(inp(f, "e1", "qty").value, ""); assert.strictEqual(inp(f, "s1", "add").value, "");
  assert.strictEqual(inp(f, "e2", "qty").value, "2");
  log.push("이미 기록한 종목은 빈칸");

  // (3) 둘째 종목에서 실패 → 다시 저장해도 첫 종목을 두 번 더하지 않음
  f = await open();
  const ce = w.console.error; w.console.error = () => {};
  ev(`window.__c=S.db.collection; window.__fail=true; S.db.collection=c=>{ const k=__c(c); return {...k, doc:id=>{ const r=k.doc(id); return {...r, update:async(x,o)=>{ if(__fail&&id==="e2") throw new Error("boom"); return r.update(x,o); }}; }}; }`);
  submit(f);
  await until(() => !d.getElementById("payErr").hidden);
  assert.strictEqual(row("e1").qty, 14); assert.strictEqual(row("e2").qty, 5);
  ev("__fail=false"); submit(f);
  await until(() => row("b1").principal === 530000);
  w.console.error = ce;
  assert.strictEqual([row("e1").qty, row("e2").qty].join(), "14,7");
  assert.strictEqual(ev('S.db.rows("investTrades")').length, 2);
  log.push("중간 실패 뒤 다시 저장: 첫 종목은 한 번만 더해짐");

  // (4) 잘못된 값은 아무것도 저장하지 않음
  await wait(300); f = await open(); type(inp(f, "e2", "price"), ""); submit(f); await wait();
  assert.ok(!d.getElementById("payErr").hidden); assert.strictEqual(row("e1").qty, 10);
  log.push("가격이 빠지면 저장 전에 알림");

  // (5) 저장 순간 시세가 갱신돼도 최신 시세로 저장, 수량이 바뀐 진짜 충돌은 막음
  const clash = (patch) => ev(`window.__c=S.db.collection; window.__hit=false; S.db.collection=c=>{ const k=__c(c); return {...k, doc:id=>{ const r=k.doc(id); return {...r, update:async(x,o)=>{ if(!__hit&&id==="e1"){ __hit=true; await r.update(${JSON.stringify(patch)}); } return r.update(x,o); }}; }}; }`);
  ev("closeSheet(true)"); await open(); clash({ price: 13000, value: 130000, chg: 1, liveAt: "x" });
  assert.strictEqual(await ev('saveTrade({side:"매수",qty:1,price:12500},"e1","t1")'), "");
  assert.strictEqual([row("e1").qty, row("e1").price, row("e1").value].join(), "11,13000,143000");
  await open(); clash({ qty: 20 });
  assert.ok((await ev('saveTrade({side:"매수",qty:1,price:12500},"e1","t2")')).includes("다른 기기"));
  assert.strictEqual(row("e1").qty, 20);
  log.push("시세만 바뀌면 저장, 수량이 바뀌면 알림");

  // (6) 종목 수정 창: 열어 둔 동안 시세만 바뀌면 내가 고친 칸은 두고 저장됨
  await open(); ev("closeSheet(true)"); ev('openSheet("invest","e1")'); f = d.getElementById("sheetForm");
  type(f.querySelector("#f-invest-account"), "시험 계좌");
  await ev('S.db.collection("invest").doc("e1").update({price:13000,value:130000,liveAt:"y"})');
  ev('sheetRemote("invest","e1","UPDATE",S.db.version("invest","e1"))'); await wait(350);
  assert.ok(d.getElementById("sheetNote").hidden, "시세 갱신은 다른 기기 변경으로 알리지 않음");
  await ev('S.db.collection("invest").doc("e1").update({price:14000,value:140000})');  // 실시간 알림 전에 저장
  submit(f); await until(() => row("e1").account === "시험 계좌");
  assert.strictEqual([row("e1").price, row("e1").value].join(), "14000,140000");
  ev("closeSheet(true)"); ev('S.invest=S.db.rows("invest")'); ev('openSheet("invest","e1")');
  await ev('S.db.collection("invest").doc("e1").update({qty:99})');
  ev('sheetRemote("invest","e1","UPDATE",S.db.version("invest","e1"))'); await wait(350);
  assert.ok(!d.getElementById("sheetNote").hidden, "수량이 바뀌면 알림");
  log.push("수정 창: 시세 갱신과 겹쳐도 저장");

  // (7) 판 날 수익률
  const twr = (r, sold, extra = 0) => ev(`invTwr([{hp:100,hv:100,realized:0},{hp:${100 * (1 - sold) + extra},hv:${100 * (1 + r) * (1 - sold) + extra},realized:${100 * sold * r}}])`);
  for (const [r, s] of [[0.05, 0.5], [0.2, 0.8], [-0.06, 1], [0.03, 1], [0.02, 0]]) assert.ok(Math.abs(twr(r, s) - r) < 1e-9, `${r} ${s} → ${twr(r, s)}`);
  assert.ok(Math.abs(twr(0, 0, 50)) < 1e-9, "넣기만 한 날은 0%");
  log.push("판 날·전부 판 날·넣은 날 수익률이 실제와 같음");

  // (8) 월 납입액이 없을 때 안내
  ev("closeSheet(true)"); a.seed({ tab: "invest", invest: [INV[4]] }); ev("openPayday()");
  assert.ok(d.querySelector("#sheetHost").textContent.includes("월 납입액"));
  console.log(log.map((x) => "  · " + x).join("\n") + "\n  ✔ 월급날 납입 통과");
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
