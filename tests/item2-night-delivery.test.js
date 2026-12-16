// 2번 — 밤 배달 '계획 외'는 지출 날짜가 오늘일 때만 자동 표시하고, 완료 문구에서 바로 해제
const assert = require("assert");
const { makeDOM, api } = require("./harness");

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const yday = w.eval(`addDays(today(),-1)`);

  // 시계를 밤 10시로 (jsdom의 Date는 그대로 두고 시간만 바꿔치기)
  const realHours = w.Date.prototype.getHours;
  const setHour = (h) => { w.Date.prototype.getHours = function () { return h; }; };

  const log = [];
  a.seed({});

  // (1) 밤 10시 · 오늘 · 배달앱 → 기록 창에서 계획 외가 저절로 켜진다
  setHour(22);
  w.eval('openSheet("expense")');
  let form = w.document.getElementById("sheetForm");
  const memo = form.querySelector("#f-expense-memo");
  const unp = () => form.querySelector("#f-unplanned").getAttribute("aria-pressed");
  memo.value = "쿠팡이츠";
  memo.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(unp(), "true", "밤 10시 오늘 배달이면 계획 외가 켜져야 해요");
  log.push(`밤 10시 · 오늘 · 쿠팡이츠 → 계획 외 ${unp()}`);

  // (2) 날짜를 '어제'로 바꾸면 자동 표시가 꺼진다 (오늘일 때만)
  form.querySelector('[data-dq="yday"]').click();
  await wait(0);
  assert.strictEqual(unp(), "false", "오늘이 아닌 날짜면 자동 표시하지 않아야 해요");
  log.push(`날짜를 어제로 → 계획 외 ${unp()}`);

  // (3) 다시 '오늘'로 두면 켜지고, 낮 시간이면 켜지지 않는다
  form.querySelector('[data-dq="today"]').click();
  await wait(0);
  assert.strictEqual(unp(), "true");
  setHour(14);
  memo.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(unp(), "false", "낮에는 자동 표시하지 않아야 해요");
  log.push(`낮 2시 → 계획 외 ${unp()}`);

  // (4) 밤에 저장하면 완료 문구에 [계획 외 해제]가 붙고, 누르면 기록에서 풀린다
  setHour(23);
  form.querySelector('[data-dq="today"]').click();
  memo.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(unp(), "true");
  const amt = form.querySelector("#f-expense-amount");
  amt.value = "18000";
  amt.dispatchEvent(new w.Event("input", { bubbles: true }));
  form.querySelector('button[type="submit"].primary').click();
  await wait(60);

  const saved = w.eval('S.db.rows("expenses")')[0];
  assert.ok(saved, "기록이 저장돼야 해요");
  assert.strictEqual(saved.unplanned, true, "저장된 기록에 계획 외가 들어가야 해요");
  const t1 = a.toast();
  assert.ok(/계획 외로 표시했어요/.test(t1.text), `완료 문구: ${t1.text}`);
  assert.strictEqual(t1.actionLabel, "계획 외 해제");
  log.push(`저장 후 문구: "${t1.text}" / 단추 [${t1.actionLabel}]`);

  a.clickToastAction();
  await wait(60);
  const after = w.eval('S.db.rows("expenses")')[0];
  assert.strictEqual(after.unplanned, false, "해제를 누르면 기록의 계획 외가 풀려야 해요");
  log.push(`[계획 외 해제] 누름 → 저장된 unplanned=${after.unplanned}`);

  // (5) 빠른 입력도 같은 함수(nightOut)를 쓰고, 완료 문구에서 해제할 수 있다
  w.eval('closeSheet(true); setTab("spend",1,true);');
  const qf = w.document.getElementById("qadd");
  qf.querySelector("#qaAmt").value = "21000";
  qf.querySelector("#qaAmt").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.querySelector("#qaMemo").value = "배달의민족";
  qf.querySelector("#qaMemo").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await wait(60);
  const rows = w.eval('S.db.rows("expenses")');
  const qaRow = rows.find((r) => r.amount === 21000);
  assert.ok(qaRow, "빠른 입력으로 저장돼야 해요");
  assert.strictEqual(qaRow.unplanned, true);
  const t2 = a.toast();
  assert.ok(/계획 외로 표시했어요/.test(t2.text), `빠른 입력 완료 문구: ${t2.text}`);
  const btns = [...w.document.querySelectorAll("#toastHost .tbtn")].map((b) => b.textContent);
  assert.deepStrictEqual(btns, ["계획 외 해제", "되돌리기"], `단추들: ${btns}`);
  log.push(`빠른 입력 저장 문구: "${t2.text}" / 단추 [${btns.join("][")}]`);

  // (6) 어제 날짜로 빠른 입력하면 자동 표시하지 않는다
  qf.querySelector("#qaDate").value = yday;
  qf.querySelector("#qaDate").dispatchEvent(new w.Event("change", { bubbles: true }));
  qf.querySelector("#qaAmt").value = "22000";
  qf.querySelector("#qaAmt").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.querySelector("#qaMemo").value = "쿠팡이츠";
  qf.querySelector("#qaMemo").dispatchEvent(new w.Event("input", { bubbles: true }));
  qf.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await wait(60);
  const yRow = w.eval('S.db.rows("expenses")').find((r) => r.amount === 22000);
  assert.strictEqual(yRow.unplanned, false, `어제(${yday}) 지출에는 자동 표시하지 않아야 해요`);
  log.push(`빠른 입력 · 날짜 ${yday} → unplanned=${yRow.unplanned}`);

  // (7) 두 곳이 같은 함수를 쓰는지
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(/const auto=\(\)=>\{[\s\S]{0,400}?nightOut\(/.test(src), "기록 창이 nightOut을 써야 해요");
  assert.ok(/out\.unplanned = nightOut\(/.test(src), "빠른 입력이 nightOut을 써야 해요");
  log.push("공용 함수 사용: 기록 창 auto() · 빠른 입력 저장 → nightOut()");

  w.Date.prototype.getHours = realHours;
  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 2번 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
