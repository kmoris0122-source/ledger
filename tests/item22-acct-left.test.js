// 22번 (2026-12-31) — 요약의 인센 카드 아래에 토스·신한 통장 잔액 보이기 (인센 → 토스 → 신한)
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x);
  const month = ev("ym(new Date())"), prev = ev(`shiftMonth("${month}",-1)`);
  const inv = (id, link, value, name) => ({ id, name, type: "현금·포인트", link, baseAmount: value, baseAt: Date.now(), value, principal: value });
  const show = async (o = {}) => {
    a.seed({ month, settings: { incenMonthly: 300000, m3Name: "토스", m2Name: "신한 체크", m4Name: "신한 신용", m2Old: "신한" }, expenses: [],
      // 저장 순서가 반대여도 토스가 먼저
      invest: [inv("s", "신한", -50000, "신한 통장"), inv("t", "토스", 12345, "토스뱅크"), inv("x", "", 777, "다른 통장")], ...o });
    ev(`S.canWrite=true; S.tab="home"; render()`); await wait();
    return [...d.querySelectorAll(".acctleft .item")];
  };

  // (1) 순서와 값: 인센 → 토스 → 신한, 연결 안 한 통장은 빠짐
  let rows = await show();
  assert.deepEqual(rows.map((r) => r.querySelector(".t").textContent), ["토스 잔액", "신한 잔액 마이너스 사용 중"]);
  assert.deepEqual(rows.map((r) => r.querySelector(".a").textContent), [ev("won(12345)"), ev("won(-50000)")]);
  const card = rows[0].closest(".card");
  assert.equal(card.dataset.act, "incen-detail");
  assert.ok(card.textContent.indexOf("인센") < card.textContent.indexOf("토스 잔액"));
  console.log("  · 인센 아래 토스, 신한 순서로 잔액");

  // (2) 누르면 인센 내역이 아니라 그 통장 고치기 창
  await wait(450);   // 앱이 막 열린 0.4초 동안은 줄 누름을 받지 않음
  rows[1].click(); await wait();
  assert.equal(d.querySelector("#f-invest-name").value, "신한 통장"); ev("closeSheet(true)");

  // (3) 보기 전용이면 누를 수 없는 줄, 지난 달·연결 통장이 없을 때는 안 보임
  await show(); ev("S.canWrite=false; render()");
  assert.equal(d.querySelectorAll(".acctleft div.item").length, 2);
  assert.equal((await show({ month: prev })).length, 0, "지난 달 화면에는 지금 잔액을 섞지 않아요");
  assert.equal((await show({ invest: [inv("x", "", 777, "다른 통장")] })).length, 0);
  assert.ok(d.querySelector('[data-act="incen-detail"]'), "인센 카드는 그대로");
  console.log("  · 누르면 통장 고치기, 지난 달·연결 통장 없음이면 숨김");
  console.log("✔ 22번 통과");
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
