// 7번(배포 전 수정 1) — 되돌리기 알림은 창을 열어도 사라지지 않고 제 시간(10초)에 끝난다
//   고치기 전: mountSheet()가 창을 열 때 toast.t 타이머만 꺼서, 되돌리기 알림이 화면에 계속 남았어요.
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
  a.seed({
    expenses: [{ id: "e1", date: today, month, amount: 8000, method: "신한", category: "식비", memo: "김밥", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false, createdAt: 1 }],
  });
  const log = [];

  // (1) 되돌리기 단추가 달린 알림을 띄우고, 그 상태에서 창을 연다
  w.eval('toast("삭제했어요", 300, {label:"되돌리기", fn:()=>{ window.__undone=true; }})');
  let t = a.toast();
  assert.ok(t.text.includes("삭제했어요") && t.actionLabel === "되돌리기", `알림: ${JSON.stringify(t)}`);
  w.eval('openSheet("expense")');
  t = a.toast();
  assert.ok(t.text.includes("삭제했어요"), "창을 열어도 되돌리기 알림은 그대로 있어야 해요");
  assert.strictEqual(t.actionLabel, "되돌리기", "되돌리기 단추도 그대로여야 해요");
  log.push(`창을 연 직후 알림 "${t.text}" [${t.actionLabel}] 유지`);

  // (2) 타이머는 살아 있어서 정한 시간이 지나면 저절로 사라진다 (고치기 전에는 영원히 남았어요)
  await wait(500);
  t = a.toast();
  assert.strictEqual(t.text, "", `시간이 지나면 알림이 사라져야 해요 (지금: "${t.text}")`);
  assert.strictEqual(t.hasAction, false);
  log.push("정한 시간(0.3초)이 지나니 알림이 저절로 사라짐");

  // (3) 되돌리기 단추도 여전히 눌린다 (창을 연 뒤에도)
  w.eval('closeSheet(true); toast("삭제했어요", 300, {label:"되돌리기", fn:()=>{ window.__undone=true; }})');
  w.eval('openSheet("expense")');
  a.clickToastAction();
  await wait(60);
  assert.strictEqual(w.eval("window.__undone"), true, "창을 연 뒤에도 되돌리기가 눌려야 해요");
  log.push("창을 연 뒤 [되돌리기] 누름 → 되돌리기 실행됨");

  // (4) 단추 없는 알림은 예전처럼 창을 열면 바로 지운다 (바뀐 것이 없어야 해요)
  w.eval('closeSheet(true)');
  w.eval('toast("추가했어요", 10000)');
  w.eval('openSheet("expense")');
  assert.strictEqual(a.toast().text, "", "단추 없는 알림은 창을 열면 바로 사라져요");
  log.push("단추 없는 알림은 창을 열면 바로 사라짐 (기존 동작 유지)");

  // (5) 코드: toast.act가 참이면 타이머를 끄지 않는다
  const src = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(/if\(!swap\)\{ sheetStack=\[\]; if\(!toast\.act\)\{ clearTimeout\(toast\.t\);/.test(src),
    "mountSheet가 toast.act일 때 타이머를 그대로 두어야 해요");
  log.push("mountSheet: toast.act이면 clearTimeout(toast.t)를 건너뜀");

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 되돌리기 알림 유지·정상 종료 통과");
}

run().catch((e) => { console.error(e); process.exit(1); });
