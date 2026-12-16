// 생활 장부 1차 개선 6개 시험을 한 번에 돌려요.
//   node tests/run-all.js
// (jsdom이 필요해요: npm install jsdom — 이 저장소에는 시험만 하고 앱에는 들어가지 않아요)
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const files = fs.readdirSync(__dirname).filter((f) => /^item\d.*\.test\.js$/.test(f)).sort();
let bad = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: "utf8" });
  process.stdout.write(`\n=== ${f}\n${r.stdout || ""}`);
  if (r.status !== 0) { bad++; process.stdout.write(r.stderr || ""); }
}
console.log(bad ? `\n${bad}개 시험이 실패했어요` : `\n${files.length}개 시험 모두 통과`);
process.exit(bad ? 1 : 0);
