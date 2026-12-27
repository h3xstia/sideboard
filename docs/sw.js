// The app's own files: from the web when there is a connection, else the kept copy. Card sites and Supabase are left alone.
const NAME = "tcg-tracker-12";
const FILES = ["./", "style.css", "config.js", "manifest.webmanifest", "data/cards-pokemon.json", "data/cards-swu.json", "icons/icon-192.png", "vendor/sql-wasm.js", "vendor/qrcode.js", "vendor/sql-wasm.wasm", "vendor/archivo-latin-wght-normal.woff2", "vendor/big-shoulders-display-latin-800-normal.woff2", "vendor/barlow-condensed-latin-700-normal.woff2",
  ...["theme", "schema", "csv", "charts", "logic", "tools", "features", "platform", "app", "parts", "showcase", "log", "home", "stats", "proxies", "lab", "catalog", "deck-math", "synergy", "meta-math", "meta", "deck-tools", "builder", "sync", "insight", "play", "share", "groups", "offline"].map((f) => `js/${f}.js`)];
self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES))); });
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("tcg-tracker-") && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(NAME);
    const slow = new Promise((r) => setTimeout(r, 4000)); // a bad connection counts as none
    const web = fetch(e.request, { cache: "no-cache" }).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
    web.catch(() => {});
    const kept = () => c.match(e.request, { ignoreSearch: true });
    try { return (await Promise.race([web, slow])) || (await kept()) || (await web); } catch { return (await kept()) || Response.error(); }
  })());
});
