// 11번(배포 전 확인 2-1) — [계획 외 해제]는 DB와 화면(S)에 바로 반영된다
//   고치기 전: DB만 고치고 화면 상태(S.expenses)는 그대로여서, 실시간 반영이 늦거나 끊기면 '계획 외' 목록에 그대로 남았어요.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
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

  // 밤 배달 자동 표시를 시험에서도 확실히 켜지게 시간 판단만 바꿔 둠 (지금 시각에 기대지 않게)
  w.eval("window.__nightOut=nightOut; nightOut=()=>true");
  w.eval('setTab("spend",1,true); S.spendView="unp"; render();');
  await wait(50);

  // (1) 밤 배달 기록 → '계획 외'로 표시되고 알림에 [계획 외 해제]가 뜬다
  const qf = w.document.getElementById("qadd");
  const qAmt = qf.querySelector("#qaAmt"), qMemo = qf.querySelector("#qaMemo");
  qAmt.value = "15000"; qAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  qMemo.value = "배달의민족"; qMemo.dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  const rows = () => w.eval('S.db.rows("expenses")');
  for (let i = 0; i < 30 && !a.toast().text.includes("기록했어요"); i++) await wait(30);
  assert.strictEqual(rows().length, 1, "기록이 저장돼야 해요");
  const rec = rows()[0];
  assert.strictEqual(rec.unplanned, true, "밤 배달은 계획 외로 표시돼요");

  const t = a.toast();
  assert.ok(t.text.includes("계획 외로 표시했어요"), `알림 문구: ${t.text}`);
  const labels = [...w.document.querySelectorAll("#toastHost .tbtn")].map((b) => b.textContent);
  assert.strictEqual(JSON.stringify(labels), '["계획 외 해제","되돌리기"]', `알림 단추: ${labels}`);
  await wait(80);
  // 실시간 반영(스냅샷)이 도착한 상태로 맞춤 — 이제부터 화면은 S.expenses를 따라요
  w.eval('S.expenses=S.db.rows("expenses").map(normCat); S.recent=S.expenses; render();');
  await wait(60);
  const view = w.document.getElementById("view").textContent;
  assert.ok(view.includes("배달의민족"), "기록하자마자 '계획 외' 목록에 보여야 해요");
  log.push(`밤 배달 기록 → 계획 외 표시 · 알림 단추 [${labels.join("][")}] · 목록에 보임`);

  // (2) [계획 외 해제]를 누르면 DB·화면 모두 바로 풀린다
  a.clickToastAction();
  for (let i = 0; i < 40 && w.eval(`(S.expenses.find(e=>e.id==="${rec.id}")||{}).unplanned`); i++) await wait(30);
  assert.strictEqual(w.eval(`(S.expenses.find(e=>e.id==="${rec.id}")||{}).unplanned`), false, "화면 상태(S)도 바로 꺼져야 해요");
  assert.strictEqual(rows()[0].unplanned, false, "DB에도 저장돼야 해요");
  await wait(120);
  const view2 = w.document.getElementById("view").textContent;
  assert.ok(!view2.includes("배달의민족"), `화면에서도 바로 빠져야 해요 (지금: "${view2.slice(0, 120)}")`);
  assert.ok(view2.includes("계획 외로 표시한 지출이 없어요"), "목록이 비었다고 바로 보여야 해요");
  assert.ok(a.toast().text.includes("계획 외 표시를 해제했어요"), `해제 알림: ${a.toast().text}`);
  log.push(`[계획 외 해제] → DB·화면 즉시 반영 · "${a.toast().text.slice(0, 16)}…"`);

  // (3) 기록 창(시트)에서 자동으로 켜진 '계획 외' 해제도 같은 함수를 씀
  const src = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const uses = (src.match(/fn:\(\)=>clearUnplanned\(/g) || []).length;
  assert.strictEqual(uses, 2, `기록 창·빠른 입력 두 곳에서 같은 함수를 써야 해요 (지금 ${uses}곳)`);
  assert.ok(/function clearUnplanned\(id\)/.test(src) && /schedule\(\);/.test(src.slice(src.indexOf("function clearUnplanned"))),
    "clearUnplanned가 화면 상태를 고치고 다시 그려야 해요");
  log.push("기록 창·빠른 입력 모두 clearUnplanned 사용 (2곳)");

  w.eval("nightOut=window.__nightOut");
  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ [계획 외 해제] 화면 즉시 반영 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
