// 3번: 전체 백업·복원 화면. 서버는 가짜 (서버 함수 자체는 tests/backup.sql)
const assert = require("assert");
const { makeDOM, api } = require("./harness.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dom = makeDOM(), w = dom.window, d = w.document; await wait(20); api(w).seed();
  const rows = Array.from({ length: 2300 }, (_, i) => ({ collection: "expenses", id: "e" + String(i).padStart(5, "0"), data: { amount: i } }));
  const calls = []; let mode = "ok", saved = null;
  w.__t = {
    from(t) { let r = [0, 1e9]; const b = { select: () => b, eq: () => b, order: () => b, range: (x, y) => { r = [x, y]; return b; },
      then: (ok, no) => Promise.resolve(mode === "down" ? { data: null, error: { message: "network" } } : t === "docs" ? { data: rows.slice(r[0], Math.min(r[1] + 1, r[0] + 1000)), error: null }
        : { data: [{ id: 7, kind: "daily", taken_at: "2026-12-20T19:07:00Z", n: 2300 }], error: null }).then(ok, no) }; return b; },
    async rpc(n, a) { calls.push(JSON.parse(JSON.stringify(a))); if (mode === "down") return { data: null, error: { message: "network" } };
      return a.p_apply ? { data: { added: 1, changed: a.p_overwrite ? 1 : 0 }, error: null }
        : { data: { missing: [{ collection: "expenses", id: "a", data: { memo: "<b>김밥</b>", amount: 12000, date: "2026-12-01" } }], changed: [{ collection: "expenses", id: "b", data: { memo: "커피", amount: 5000 }, now: { memo: "커피", amount: 4000, zz: 1 } }] }, error: null }; },
  };
  w.eval(`sb.from=__t.from; sb.rpc=__t.rpc; S.uid="me"`);
  w.Blob = class { constructor(p) { saved = p.join(""); } }; w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = () => {};
  const $ = (s) => d.querySelector(s), body = () => $("#bkBody").textContent;
  w.eval("openBackup()"); await wait(10);
  $("#bkSave").click(); await wait(20); const file = JSON.parse(saved);
  assert.equal(file.rows.length, 2300); assert.equal(new Set(file.rows.map((r) => r.id)).size, 2300); assert.equal(file.owner, "me"); console.log("  ✔ 1,000건 넘어도 파일에 모두");
  $("[data-bk]").click(); await wait(10);
  assert.deepEqual(calls[0], { p_backup: 7, p_apply: false }); assert.match(body(), /<b>김밥<\/b>/); assert.match(body(), /금액 4,000원 → 5,000원 · 그 밖의 값/); assert.equal($("#bkGo").textContent, "1건 되살리기");
  $("#bkOver").click(); assert.equal($("#bkGo").textContent, "2건 되살리기"); console.log("  ✔ 미리보기와 건수");
  mode = "down"; $("#bkGo").click(); await wait(10); assert.match($("#bkErr").textContent, /되살리지 못했어요/); assert.equal($("#bkGo").disabled, false);
  mode = "ok"; $("#bkGo").click(); await wait(10); assert.deepEqual(calls.at(-1), { p_backup: 7, p_overwrite: true, p_apply: true }); assert.match($("#toastHost").textContent, /1건을 되살렸어요 · 달라진 기록 1건/); console.log("  ✔ 실패 안내 뒤 다시 되살리기");
  w.eval("openBackup()"); await wait(10); const n = calls.length;
  const pick = async (t) => { const i = $("#bkFile"); Object.defineProperty(i, "files", { configurable: true, value: [{ text: async () => t }] }); i.dispatchEvent(new w.Event("change")); await wait(10); };
  await pick("{oops"); assert.match($("#bkErr").textContent, /백업 파일이 아니에요/);
  await pick(JSON.stringify({ ...file, owner: "friend" })); assert.match($("#bkErr").textContent, /다른 계정/); assert.equal(calls.length, n);
  await pick(saved); assert.equal(calls.at(-1).p_rows.length, 2300); console.log("  ✔ 파일 확인: 깨진 파일·다른 계정은 막음");
  mode = "down"; w.eval("openBackup()"); await wait(10); assert.match(body(), /불러오지 못했어요/); assert($("#bkRetry")); console.log("  ✔ 목록 오류와 다시 불러오기");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
