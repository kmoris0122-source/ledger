// 4번 — 밀어서 삭제: 60% 넘게 밀어도 지우지 않고 버튼만, 되돌리기는 10초, 다른 창을 열어도 남기기
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function touch(el, type, x, y = 100) {
  const w = el.ownerDocument.defaultView;
  const ev = new w.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  el.dispatchEvent(ev);
}

async function swipe(w, row, ratio) {
  const width = row.offsetWidth;
  touch(row, "touchstart", 300, 200);
  for (let i = 1; i <= 6; i++) touch(row, "touchmove", 300 - (width * ratio * i) / 6, 200);
  touch(row, "touchend", 300 - width * ratio, 200);
  await wait(450);
}

async function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  const mk = (id, amount, memo) => ({ id, date: today, month, amount, method: "신한", category: "식비", memo, plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: Number(id.slice(1)) });
  a.seed({ expenses: [mk("e1", 8000, "김밥"), mk("e2", 12000, "국밥")] });
  w.eval('S.db.collection("expenses").doc("e1").set(S.expenses[0]); S.db.collection("expenses").doc("e2").set(S.expenses[1]);');
  w.eval('S.spendView="list"; setTab("spend",1,true);');
  const log = [];

  // 지출 줄은 폰 폭 390px짜리로 가정 (jsdom은 배치를 하지 않아 offsetWidth가 0)
  const row = w.document.querySelector('.item[data-edit="expense"][data-id="e1"]');
  assert.ok(row, "지출 줄이 있어야 해요");
  for (const [k, v] of Object.entries({ offsetWidth: 390, offsetHeight: 64, offsetTop: 0, offsetLeft: 0 }))
    Object.defineProperty(row, k, { value: v, configurable: true });

  // (1) 70%를 밀어도 지우지 않고 [수정][삭제] 단추만 보인다
  await swipe(w, row, 0.7);
  assert.strictEqual(w.eval('S.db.rows("expenses").length'), 2, "밀어서 지워지면 안 돼요");
  const acts = row.__acts;
  assert.ok(acts, "버튼 줄이 만들어져야 해요");
  assert.strictEqual(acts.style.visibility, "visible", "밀면 버튼이 보여야 해요");
  assert.strictEqual(acts.classList.contains("full"), false, "넘게 밀어도 '삭제만'으로 바뀌지 않아요");
  assert.strictEqual([...acts.querySelectorAll("button")].map((b) => b.textContent).join(","), "수정,삭제");
  log.push(`70% 밀기 → 기록 ${w.eval('S.db.rows("expenses").length')}건 유지, 버튼 [${[...acts.querySelectorAll("button")].map((b) => b.textContent).join("][")}]`);

  // (2) 보이는 [삭제] 단추를 눌러야 지워지고, 되돌리기가 10초짜리로 뜬다
  acts.querySelector('[data-ra="del"]').click();
  await wait(700);
  assert.strictEqual(w.eval('S.db.rows("expenses").length'), 1, "삭제 단추를 누르면 지워져야 해요");
  const t = a.toast();
  assert.ok(t.text.startsWith("삭제했어요"), `문구: ${t.text}`);
  assert.strictEqual(t.actionLabel, "되돌리기");
  log.push(`[삭제] 누름 → ${t.text} / 단추 [${t.actionLabel}]`);

  // (3) 되돌리기가 10초 동안 남는다 (5초가 아니라)
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  assert.ok(/toast\("삭제했어요",10000,/.test(src), "되돌리기는 10초여야 해요");
  log.push("되돌리기 시간: 10,000ms");

  // (4) 다른 창(mountSheet)을 열어도 되돌리기가 남아 있다
  w.eval('openSheet("expense", null)');
  const still = a.toast();
  assert.ok(still.text.startsWith("삭제했어요"), "다른 창을 열어도 되돌리기가 남아야 해요");
  assert.strictEqual(still.actionLabel, "되돌리기");
  log.push(`기록 창을 연 뒤에도 문구 "${still.text}" [${still.actionLabel}] 유지`);

  // (5) 그 되돌리기를 누르면 기록이 다시 들어온다
  a.clickToastAction();
  await wait(120);
  const back = w.eval('S.db.rows("expenses")').map((r) => r.id).sort();
  assert.strictEqual(JSON.stringify(back), '["e1","e2"]', "되돌리면 다시 들어와야 해요");
  log.push(`되돌리기 → 기록 ${back.length}건 복구`);

  // (6) 되돌리기가 없는 보통 알림은 창을 열면 지워진다 (예전처럼)
  w.eval('closeSheet(true); toast("그냥 알림")');
  w.eval('openSheet("expense", null)');
  assert.strictEqual(a.toast().text, "", "되돌리기가 없는 알림은 창을 열면 사라져요");
  log.push("되돌리기 없는 알림은 창을 열면 사라짐 (기존 동작 유지)");

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 4번 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
