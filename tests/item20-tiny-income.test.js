// 20번 (2026-12-29) — 캐시백·페이백·이자 같은 소액 수입은 그 달 합계 한 줄로 묶고, 누르면 펼쳐서 건별로 고친다
const assert = require("assert");
const { makeDOM, api } = require("./harness");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const w = makeDOM().window, a = api(w), d = w.document, ev = (x) => w.eval(x);
  const m = ev("ym(new Date())"), pm = ev(`shiftMonth("${m}",-1)`);
  const inc = (id, label, amount, day, month = m) => ({ id, label, amount, month, date: `${month}-${day}`, note: "", createdAt: 1 });
  const income = [inc("s", "급여", 3000000, "10"), inc("c1", "토스 카드 캐시백", 500, "03"), inc("c2", "토스 카드 캐시백", 500, "05"),
    inc("p", "카드 페이백", 700, "06"), inc("i", "토스 통장 이자", 125, "07"), inc("big", "휴대폰 페이백", 50000, "08"), inc("z", "이자카야 정산", 9000, "09"),
    inc("o1", "토스 카드 캐시백", 500, "03", pm)];
  a.seed({ month: m, income });
  ev('setTab("fixed",1,true); render();'); await wait(450);  // 앱은 연 뒤 0.4초 안의 줄 누르기를 밀기 직후 클릭으로 보고 삼킴
  const rows = () => [...d.querySelectorAll("#view .item[data-edit=income]")].map((x) => x.dataset.id);
  const group = () => d.querySelector("[data-act=tiny-inc]");

  assert.deepEqual(rows(), ["s", "big", "z"], "큰 페이백과 이자카야는 묶지 않음");
  assert.ok(group().textContent.includes("캐시백·페이백·이자") && group().textContent.includes("4건"));
  assert.ok(group().querySelector(".a").textContent.includes("1,825"));
  assert.equal(ev("calc().incomeT"), 3060825, "합계는 그대로");
  console.log("  · 소액 4건 → 한 줄 1,825원, 월 합계 그대로");

  group().click(); await wait(50);
  assert.equal(group().getAttribute("aria-expanded"), "true");
  assert.deepEqual(rows(), ["s", "big", "z", "i", "p", "c2", "c1"], "펼치면 최근 날짜부터");
  d.querySelector('#view [data-id="c1"]').click(); await wait(50);
  assert.ok(d.getElementById("sheetForm"), "건별로 고치기 창이 열림");
  ev("closeSheet()"); group().click(); await wait(50);
  assert.equal(rows().length, 3);
  console.log("  · 펼치기 → 건별 고치기 → 접기");

  ev(`S.month="${pm}"; render();`); await wait(50);
  assert.equal(group(), null); assert.deepEqual(rows(), ["o1"], "1건뿐이면 묶지 않음");
  console.log("  · 1건뿐인 달은 그대로");
  console.log("✔ 20번 통과");
}
run().catch((e) => { console.error(e); process.exit(1); });
