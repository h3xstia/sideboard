// Keeps a copy of the app's own files and opens from it, so opening never waits for the web and works offline.
// After the app has opened, offline.js asks for a check: files that changed on the site replace the kept ones, all together,
// and the page offers to reload. Nothing here needs a new version number when a file changes; only a new file has to be listed.
// Card sites and Supabase are left alone.
const NAME = "tcg-tracker-app";
const LISTS = ["data/cards-pokemon.json", "data/cards-swu.json"]; // large, and not needed to open
const FILES = ["./", "style.css", "config.js", "manifest.webmanifest", "reset.html", "privacy.html", "terms.html", "credits.html", "licenses.txt", "icons/icon-192.png", "vendor/sql-wasm.js", "vendor/qrcode.js", "vendor/sql-wasm.wasm", "vendor/archivo-latin-wght-normal.woff2", "vendor/big-shoulders-display-latin-800-normal.woff2", "vendor/barlow-condensed-latin-700-normal.woff2",
  ...["theme", "schema", "csv", "charts", "logic", "tools", "features", "platform", "app", "parts", "showcase", "log", "home", "stats", "proxies", "lab", "catalog", "deck-math", "synergy", "meta-math", "meta", "deck-tools", "builder", "sync", "insight", "play", "share", "groups", "offline", "reset"].map((f) => `js/${f}.js`)];

const sameBytes = async (a, b) => {
  const [x, y] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((v) => new Uint8Array(v));
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
/** Bring the kept copies of these files up to date: all of them, or none if one can't be had. Answers whether a kept file changed. */
async function update(files) {
  const c = await caches.open(NAME);
  const stop = new AbortController(); // files that didn't change aren't downloaded further
  const found = await Promise.all(files.map(async (f) => {
    const [r, kept] = await Promise.all([fetch(f, { cache: "no-cache", signal: stop.signal }), c.match(f)]);
    if (!r.ok) throw new Error(`${f}: the site answered ${r.status}`);
    const tag = r.headers.get("etag");
    if (kept && tag && tag === kept.headers.get("etag")) return null;
    const copy = new Response(await r.blob(), { headers: { "content-type": r.headers.get("content-type") || "", ...(tag ? { etag: tag } : {}) } });
    return kept && (await sameBytes(copy.clone(), kept)) ? null : { f, copy, had: !!kept };
  }));
  stop.abort();
  const news = found.filter(Boolean);
  await Promise.all(news.map((n) => c.put(n.f, n.copy)));
  return news.some((n) => n.had);
}
async function refresh() {
  const changed = await update(FILES);
  await update(LISTS).catch((e) => console.warn("card lists", e)); // kept when first used, or at the next check
  if (changed) for (const p of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) p.postMessage("new-version");
}

self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(refresh()); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("tcg-tracker-") && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
let checking = null;
self.addEventListener("message", (e) => {
  if (e.data !== "check") return;
  checking ||= refresh().catch((err) => console.warn("update check", err)).finally(() => { checking = null; });
  e.waitUntil(checking);
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(NAME);
    const kept = await c.match(e.request, { ignoreSearch: true });
    if (kept) return kept;
    const r = await fetch(e.request);
    if (r.status === 200) e.waitUntil(c.put(e.request, r.clone()));
    return r;
  })());
});
