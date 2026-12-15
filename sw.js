// 생활 장부 서비스 워커: 앱 화면 파일만 저장해 두고, 저장본을 먼저 보여 준 뒤 뒤에서 새로 받아 둠 (stale-while-revalidate).
// 화면 파일(index.html)이 바뀌었으면 열린 앱에 알려서 '새 버전이 있어요 · 새로 고침'을 띄움.
// 장부 데이터(Supabase)·외부 요청은 건드리지 않고 저장하지 않음. 글꼴(fonts/)·엑셀 도구(vendor/)는 처음 쓸 때 저장.
const CACHE = "ledger-v2";
const SHELL = ["./", "index.html", "supabase.min.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
const TIMEOUT = 4000;  // 저장본이 없을 때 네트워크를 기다리는 최대 시간
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

// 화면 문서는 주소 뒤 ?·#와 상관없이 "index.html" 하나로 저장
function keyOf(req) {
  const u = new URL(req.url);
  if (req.mode === "navigate" || u.pathname.endsWith("/") || u.pathname.endsWith("/index.html")) return "index.html";
  u.search = ""; return u.href;
}
async function notifyUpdate(resultingClientId) {
  const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of list) c.postMessage({ type: "ledger-update" });
  // 막 열리는 화면은 아직 준비 전일 수 있어 잠시 뒤 몇 번 더
  if (resultingClientId) for (let i = 0; i < 4; i++) {
    await new Promise(r => setTimeout(r, 700));
    const c = await self.clients.get(resultingClientId); if (c) c.postMessage({ type: "ledger-update" });
  }
}
async function revalidate(req, key, cache, old, resultingClientId) {
  const r = await fetch(req.mode === "navigate" ? req.url : req, { cache: "no-cache" });  // navigate 요청은 옵션과 함께 다시 만들 수 없어 주소로
  if (!r || !r.ok || r.type === "opaque") return r;
  if (key === "index.html" && old) {
    const [a, b] = await Promise.all([old.clone().text(), r.clone().text()]);
    await cache.put(key, r.clone());
    if (a !== b) await notifyUpdate(resultingClientId);
  } else await cache.put(key, r.clone());
  return r;
}
self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin) return;  // Supabase 등 외부 요청은 건드리지 않음
  if (u.pathname.endsWith("/sw.js")) return;
  if (u.pathname.includes("/room/")) return;  // AI 협업방 화면은 장부 앱과 따로(저장하지 않음)
  const key = keyOf(req);
  // 글꼴·엑셀 읽기 도구: 미리 받아 두지 않고, 처음 쓸 때 받아서 저장 (버전이 고정된 파일이라 다시 확인하지 않음)
  if (/\/(fonts|vendor)\//.test(u.pathname)) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(key); if (hit) return hit;
      const r = await fetch(req); if (r && r.ok && r.type !== "opaque") await c.put(key, r.clone());
      return r;
    }));
    return;
  }
  const work = (async () => {
    const cache = await caches.open(CACHE);
    const old = await cache.match(key, { ignoreSearch: true });
    // 비교용 사본은 응답으로 내보내기 전에 떠 둠 (내보낸 본문은 다시 읽을 수 없음)
    return { cache, old, net: revalidate(req, key, cache, old && old.clone(), e.resultingClientId) };
  })();
  // 뒤에서 새로 받는 일이 끝날 때까지 서비스 워커를 살려 둠
  e.waitUntil(work.then(w => w.net).catch(() => {}));
  e.respondWith((async () => {
    const { cache, old, net } = await work;
    if (old) return old;
    // 저장본이 없으면 네트워크를 기다리되, 너무 느리면 저장해 둔 화면으로
    const timeout = new Promise(res => setTimeout(() => res(null), TIMEOUT));
    const r = await Promise.race([net.catch(() => null), timeout]);
    if (r) return r;
    const fb = req.mode === "navigate" ? await cache.match("index.html") : null;
    return fb || net;
  })());
});
