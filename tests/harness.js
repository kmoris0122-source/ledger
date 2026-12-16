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
  return new JSDOM(pageHTML(), {
    url: "https://ledger.test/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      // jsdom에 없는 브라우저 기능 채우기
      w.matchMedia = (q) => ({
        matches: false, media: q, onchange: null,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
      });
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.Element.prototype.animate = function () {
        return { finished: Promise.resolve(), cancel() {}, onfinish: null, play() {}, pause() {} };
      };
      w.navigator.vibrate = () => true;
      // Supabase 클라이언트: 네트워크를 타지 않는 가짜 (로그인 안 된 상태로 시작)
      w.supabase = {
        createClient: () => ({
          auth: {
            getSession: async () => ({ data: { session: null } }),
            onAuthStateChange() {},
            signInWithPassword: async () => ({ data: null, error: new Error("test") }),
            signOut: async () => ({ error: null }),
          },
          from() { throw new Error("테스트에서는 Supabase에 접속하지 않아요"); },
          channel() { throw new Error("테스트에서는 Supabase에 접속하지 않아요"); },
          removeChannel() {},
        }),
      };
    },
  });
}

// Supabase 대신 쓰는 메모리 DB: 실제 장부에 쓰지 않고, 저장한 것만 여기에 쌓여요.
const FAKE_DB = `
function testDb(){
  const store = {};   // {col: Map(id -> {version, data})}
  const col = (c)=>({
    doc:(id)=>({
      set: async(d)=>{ (store[c]=store[c]||new Map()).set(id,{version:(store[c].get(id)?.version||0)+1, data:JSON.parse(JSON.stringify(d))}); },
      update: async(d)=>{ const cur=store[c]?.get(id); (store[c]=store[c]||new Map()).set(id,{version:(cur?.version||0)+1, data:{...(cur?.data||{}), ...JSON.parse(JSON.stringify(d))}}); },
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
