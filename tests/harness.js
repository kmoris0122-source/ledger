// 생활 장부 — 화면 코드 시험용 틀 (jsdom)
// index.html을 그대로 읽어서, 시험에서만 쓰도록 바깥 감싸개(IIFE)만 풀고
// Supabase 클라이언트는 네트워크를 타지 않는 가짜로 바꿔 실행해요.
// 실제 장부 데이터(Supabase)에는 아무것도 읽거나 쓰지 않아요.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const SRC = path.join(__dirname, "..", "index.html");

function pageHTML() {
  let html = fs.readFileSync(SRC, "utf8");
  // supabase.min.js는 불러오지 않음 (아래에서 가짜 클라이언트를 넣어 둠)
  html = html.replace('<script src="supabase.min.js"></script>', "");
  // 바깥 감싸개만 풀어 시험 코드가 앱 안의 함수·상태를 부를 수 있게 (앱 코드 자체는 그대로)
  const before = html;
  html = html.replace('(() => {\n"use strict";', '"use strict";');
  if (html === before) throw new Error("바깥 감싸개를 찾지 못했어요 (index.html 구조가 바뀌었나요?)");
  // 맨 끝의 '})();' 한 줄이 바깥 감싸개를 닫는 줄 (그 앞의 '})();'는 앱 안쪽 묶음)
  const end = "\n})();\n</script>";
  const at = html.lastIndexOf(end);
  if (at < 0) throw new Error("스크립트 끝을 찾지 못했어요 (index.html 구조가 바뀌었나요?)");
  html = html.slice(0, at) + "\n</script>" + html.slice(at + end.length);
  return html;
}

function makeDOM() {
  // 가져오기 기록 지우기(impDelete)가 쓰는 PostgREST 호출을 흉내내는 메모리 표
  const pg = makePGStore();
  const dom = new JSDOM(pageHTML(), {
    url: "https://ledger.test/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      // jsdom에 없는 브라우저 기능 채우기 (화면 폭 390px 폰으로 가정)
      w.matchMedia = (q) => {
        const s = String(q);
        const max = s.match(/max-width:\s*(\d+)px/), min = s.match(/min-width:\s*(\d+)px/);
        const matches = max ? 390 <= Number(max[1]) : min ? 390 >= Number(min[1]) : false;
        return { matches, media: s, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
      };
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.Element.prototype.animate = function () {
        return { finished: Promise.resolve(), cancel() {}, onfinish: null, play() {}, pause() {} };
      };
      w.navigator.vibrate = () => true;
      // jsdom에 없는 CSS.escape (jsdom의 CSS 객체는 비어 있음) — 선택자에 쓰는 만큼 간단한 구현으로
      w.CSS = w.CSS || {};
      if (!w.CSS.escape) w.CSS.escape = (s) => String(s).replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, (ch) => "\\" + ch);
      // Supabase 클라이언트: 네트워크를 타지 않는 가짜 (로그인 안 된 상태로 시작)
      w.supabase = {
        createClient: () => ({
          auth: {
            getSession: async () => ({ data: { session: null } }),
            onAuthStateChange() {},
            signInWithPassword: async () => ({ data: null, error: new Error("test") }),
            signOut: async () => ({ error: null }),
          },
          from(t) { if (t !== "docs") throw new Error("테스트에서는 docs만 흥내냅니다"); return pg.from(t); },
          channel() { throw new Error("테스트에서는 Supabase에 접속하지 않아요"); },
          removeChannel() {},
          rpc: async () => ({ data: null, error: null }),
        }),
      };
    },
  });
  dom.pg = pg;   // 시험에서 가져오기 기록을 직접 넣고 확인할 수 있게
  return dom;
}

// docs 표를 메모리에서 흉내 (select/delete + eq 필터만 있으면 충분해요)
function makePGStore() {
  const docs = [];   // {id, collection, data}
  const match = (r, fs) => fs.every(([k, v]) =>
    k === "id" ? r.id === v : k === "collection" ? r.collection === v :
    k === "data->>importId" ? (r.data && r.data.importId) === v : true);
  function builder(fs, mode) {
    const b = {
      select() { return builder(fs, "select"); },
      delete() { return builder(fs, "delete"); },
      eq(k, v) { return builder([...fs, [k, v]], mode); },
      order() { return b; },
      range() { return b; },
      then(res, rej) {
        const run = () => {
          if (mode === "delete") {
            const keep = docs.filter((r) => !match(r, fs));
            const deleted = docs.length - keep.length;
            docs.length = 0; docs.push(...keep);
            return { data: null, error: null, deleted };
          }
          return { data: docs.filter((r) => match(r, fs)).map((r) => ({ id: r.id, data: JSON.parse(JSON.stringify(r.data)) })), error: null };
        };
        try { return Promise.resolve(run()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); }
      },
    };
    return b;
  }
  return { docs, from: () => builder([], "select") };
}

// Supabase 대신 쓰는 메모리 DB: 실제 장부에 쓰지 않고, 저장한 것만 여기에 쌓여요.
const FAKE_DB = `
function testDb(){
  const store = {};   // {col: Map(id -> {version, data})}
  const col = (c)=>({
    doc:(id)=>({
      set: async(d)=>{ (store[c]=store[c]||new Map()).set(id,{version:(store[c].get(id)?.version||0)+1, data:JSON.parse(JSON.stringify(d))}); },
      update: async(d,opt)=>{ const cur=store[c]?.get(id); if(opt?.ifVersion!=null && cur?.version!==opt.ifVersion){ const e=new Error("conflict"); e.code="conflict"; throw e; } (store[c]=store[c]||new Map()).set(id,{version:(cur?.version||0)+1, data:{...(cur?.data||{}), ...JSON.parse(JSON.stringify(d))}}); },
      delete: async()=>{ store[c]?.delete(id); },
      get: async()=>{ const x=store[c]?.get(id); return {exists:!!x, data:()=> x? JSON.parse(JSON.stringify(x.data)) : undefined}; },
    }),
    onSnapshot(){ return ()=>{}; },
    add: async(d)=>{ const id="t"+Math.random().toString(36).slice(2,8); store[c]=store[c]||new Map(); store[c].set(id,{version:1,data:JSON.parse(JSON.stringify(d))}); return {id}; },
  });
  return {
    store,
    collection: col,
    doc: (p)=>{ const i=String(p).indexOf("/"); return col(String(p).slice(0,i)).doc(String(p).slice(i+1)); },
    rows: (c)=>[...(store[c]?.entries()||[])].map(([id,x])=>({id, ...JSON.parse(JSON.stringify(x.data))})),
    version: (c,id)=>store[c]?.get(id)?.version,
    covered: ()=>true,
    extend: async()=>{},
    fetchOne: async(c,id)=>{ const x=store[c]?.get(id); return x? JSON.parse(JSON.stringify(x.data)) : undefined; },
    refresh: async()=>{},
    live(){}, failed: ()=>[], onState(){}, onRemote(){}, onWrite(){},
    newTx: ()=>({orig:new Map(), undo:new Map()}),
    inTx: (tx,fn)=>fn(),
  };
}
`;

// 앱 안의 값(S)과 함수에 접근하는 도우미
function api(win) {
  win.eval(FAKE_DB);
  const get = (expr) => win.eval(expr);
  return {
    win,
    S: () => get("S"),
    // 앱 상태를 시험용 가짜 기록으로 채움 (실제 데이터 아님)
    seed(opts = {}) {
      const today = get("today()");
      const month = opts.month || today.slice(0, 7);
      const data = {
        settings: { varBudget: 1800000, incenMonthly: 1000000, m1Name: "인센", m2Name: "신한", ...(opts.settings || {}) },
        income: opts.income || [],
        fixed: opts.fixed || [],
        invest: opts.invest || [],
        debts: opts.debts || [],
        plans: opts.plans || [],
        todos: opts.todos || [],
        expenses: opts.expenses || [],
        recent: opts.recent || opts.expenses || [],
      };
      win.__seed = data;
      get(`
        S.month=${JSON.stringify(month)}; S.selDay=${JSON.stringify(opts.selDay || today)};
        S.settings=__seed.settings; S.income=__seed.income; S.fixed=__seed.fixed; S.invest=__seed.invest;
        S.debts=__seed.debts; S.plans=__seed.plans; S.todos=__seed.todos;
        S.expenses=__seed.expenses; S.recent=__seed.recent;
        S.dc=[]; S.snaps=[]; S.daily=[]; S.trades=[];
        S.canWrite=true; S.loaded=true;
        S.got={settings:true,expenses:true,income:true,fixed:true,invest:true,todos:true,plans:true,debts:true};
        S.db=${opts.noDb ? "null" : "testDb()"};
        S.flash=null; S.q={open:false,text:"",m:"",range:"month"};
        S.tab=${JSON.stringify(opts.tab || "home")}; S.spendView="list";
      `);
      return { today, month };
    },
    // 토스트 문구·되돌리기 단추 읽기
    toast() {
      const host = win.document.getElementById("toastHost");
      const btn = host.querySelector(".tbtn");
      return { text: host.textContent.trim(), hasAction: !!btn, actionLabel: btn ? btn.textContent : "" };
    },
    clickToastAction() { win.document.querySelector("#toastHost .tbtn")?.click(); },
  };
}

module.exports = { makeDOM, api, FAKE_DB, pageHTML };
