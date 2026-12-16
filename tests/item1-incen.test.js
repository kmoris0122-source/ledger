// 1번 — 인센 잔액을 결제수단 옆에 미리 보여주고, 모자라 수단이 바뀌면 알려주기
// 기록 창(openSheet)과 빠른 입력(bindQadd)이 같은 함수(incenState·incenLine)를 쓰는지 함께 봐요.
const assert = require("assert");
const { makeDOM, api } = require("./harness");

function run() {
  const dom = makeDOM();
  const w = dom.window;
  const a = api(w);
  const today = w.eval("today()");
  const month = today.slice(0, 7);
  a.seed({
    settings: { incenMonthly: 1000000 },
    // 이번 달 인센 사용 999,000원 → 잔액 1,000원
    expenses: [
      { id: "old1", date: month + "-01", month, amount: 999000, method: "인센", category: "쇼핑", memo: "", plan: "", reimb: 0, reimbDone: false, unplanned: false, selfcare: false },
    ],
  });
  const log = [];

  // (1) 기록 창: 결제수단 옆에 잔액이 미리 보인다
  w.eval('openSheet("expense")');
  const form = w.document.getElementById("sheetForm");
  const note = () => form.querySelector(".incen-note");
  assert.ok(note(), "기록 창 결제수단 아래에 잔액 줄이 있어야 해요");
  assert.strictEqual(note().hidden, false, "잔액 줄은 늘 보여야 해요");
  assert.strictEqual(note().textContent, "인센 잔액 1,000원");
  log.push(`기록 창 잔액 줄: "${note().textContent}"`);

  // (2) 금액이 잔액보다 크면 인센에서 다른 수단으로 바뀌고, 그 이유를 알려 준다
  const amtIn = form.querySelector("#f-expense-amount");
  amtIn.value = "12000";
  amtIn.dispatchEvent(new w.Event("input", { bubbles: true }));
  const pressed = () => [...form.querySelectorAll('[data-chips="method"] .chip')].find((x) => x.getAttribute("aria-pressed") === "true")?.dataset.val;
  assert.strictEqual(pressed(), "신한", "금액이 잔액보다 크면 인센 대신 기본 수단이 골라져야 해요");
  assert.strictEqual(note().textContent, "인센 잔액이 부족해 신한으로 바꿨어요");
  assert.strictEqual(form.querySelector('[data-chips="method"] .chip[data-val="인센"]').disabled, true);
  log.push(`금액 12,000원 → 결제수단 ${pressed()}, 안내 "${note().textContent}"`);

  // (3) 금액을 잔액 안으로 줄이면 인센으로 돌아오고 잔액 안내로 바뀐다
  amtIn.value = "900";
  amtIn.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(pressed(), "인센", "잔액 안이면 다시 인센");
  assert.strictEqual(note().textContent, "인센 잔액 1,000원");
  log.push(`금액 900원 → 결제수단 ${pressed()}, 안내 "${note().textContent}"`);

  // (4) 잔액이 0이면 처음부터 다른 수단 + 이유
  w.eval('S.settings.incenMonthly = 999000');
  amtIn.value = "1000";
  amtIn.dispatchEvent(new w.Event("input", { bubbles: true }));
  const incenChip = form.querySelector('[data-chips="method"] .chip[data-val="인센"]');
  assert.strictEqual(incenChip.disabled, true);
  assert.strictEqual(note().textContent, "인센 잔액을 다 써서 신한으로 기록해요");
  log.push(`잔액 0원 → 안내 "${note().textContent}"`);

  // (5) 빠른 입력도 같은 문구·같은 판단을 쓴다
  w.eval('closeSheet(true); setTab("spend",1,true);');
  const qf = w.document.getElementById("qadd");
  assert.strictEqual(qf.hidden, false, "지출 탭에서 빠른 입력이 보여야 해요");
  const qaLine = qf.querySelector("#qaIncen");
  assert.ok(qaLine, "빠른 입력에도 인센 안내 줄이 있어야 해요");
  assert.strictEqual(qaLine.textContent, "인센 잔액을 다 써서 신한으로 기록해요");
  log.push(`빠른 입력 잔액 줄(잔액 0): "${qaLine.textContent}"`);

  // 잔액을 다시 넉넉히 두고, 금액이 넘으면 인센 옵션이 잠기고 문구가 바뀐다
  w.eval('S.settings.incenMonthly = 1000000');
  w.eval('qaddSync()');
  const qaAmt = qf.querySelector("#qaAmt");
  qaAmt.value = "500";
  qaAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(qaLine.textContent, "인센 잔액 1,000원");
  qaAmt.value = "50000";
  qaAmt.dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.strictEqual(qaLine.textContent, "인센 잔액이 부족해 신한으로 바꿨어요");
  const io = [...qf.querySelectorAll("#qaMethod option")].find((o) => o.value === "인센");
  assert.strictEqual(io.disabled, true, "빠른 입력에서도 인센을 고를 수 없어야 해요");
  assert.strictEqual(qf.querySelector("#qaMethod").value, "신한");
  log.push(`빠른 입력 금액 50,000원 → 안내 "${qaLine.textContent}", 선택 ${qf.querySelector("#qaMethod").value}`);

  // (6) 두 곳이 실제로 같은 함수를 쓰는지 (코드 확인)
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
  const sheetFn = /const syncIncen=\(\)=>\{[\s\S]*?incenState\(/.test(src);
  const qaFn = /const qaRule=\(\)=>\{[\s\S]*?incenState\(/.test(src) && /function qaIncenLine[\s\S]*?incenState\(/.test(src);
  assert.ok(sheetFn && qaFn, "기록 창과 빠른 입력이 incenState/incenLine을 함께 써야 해요");
  log.push("공용 함수 사용: syncIncen → incenState/incenLine, qaRule·qaIncenLine → incenState/incenLine");

  console.log(log.map((l) => "  · " + l).join("\n"));
  console.log("  ✔ 1번 통과");
}

run();
