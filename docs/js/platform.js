// What the tracker's code needs from its surroundings (window.platform), for a
// plain web page: SQLite (sql.js) kept in IndexedDB, settings, stored files, web requests, dialogs and menus.
// Everything stays in this browser. window.tcgData makes and reads backups.
(() => {
  "use strict";
  const PREFIX = "tcg_tracker__";
  const TABLES = ["decks", "versions", "events", "matches", "games", "side_plans"];
  const LOCAL = /^cards:/; // settings that point at files of this browser; never in a backup

  // ---------- IndexedDB: "main" (the database file), "local", "files", "web" ----------
  const idb = new Promise((resolve, reject) => {
    const r = indexedDB.open("tcg-tracker", 1);
    r.onupgradeneeded = () => { for (const s of ["main", "local", "files", "web"]) r.result.createObjectStore(s); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  async function store(name, mode, fn) {
    const db = await idb;
    return new Promise((resolve, reject) => {
      const t = db.transaction(name, mode);
      const r = fn(t.objectStore(name));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = t.onabort = () => reject(t.error || new Error("This browser couldn't save the data."));
    });
  }
  const read = (s, k) => store(s, "readonly", (o) => o.get(k));
  const write = (s, k, v) => store(s, "readwrite", (o) => (v === undefined ? o.delete(k) : o.put(v, k)));

  // ---------- one tab at a time: two would overwrite each other's data ----------
  let mine = false;
  function takeTurn(steal) {
    if (!navigator.locks) { mine = true; return Promise.resolve(); }
    return new Promise((resolve) => {
      navigator.locks.request("tcg-tracker", steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (!lock) { blocked(resolve); return undefined; }
        mine = true;
        resolve();
        return new Promise(() => {}); // held until the page closes
      }).catch(() => { mine = false; clearTimeout(saveTimer); blocked(null); });
    });
  }
  function blocked(resolve) {
    const box = document.createElement("div");
    box.className = "tab-block";
    const p = document.createElement("p");
    p.textContent = "Sideboard is open in another tab. Only one tab can use your data at a time.";
    const b = document.createElement("button");
    b.className = "btn btn-primary";
    b.textContent = "Use it here";
    b.onclick = () => { if (resolve) { box.remove(); takeTurn(true).then(resolve); } else location.reload(); };
    box.append(p, b);
    document.body.append(box);
  }

  // ---------- the database ----------
  let db = null;
  let saveTimer = 0;
  let saving = Promise.resolve();
  let unsaved = false;
  function save() {
    clearTimeout(saveTimer);
    if (!unsaved || !mine) return saving;
    unsaved = false;
    const bytes = db.export();
    saving = write("main", "db", bytes).catch((e) => { unsaved = true; notify(`Couldn't save: ${(e && e.message) || e}. Make a backup from the Account page.`, "error"); });
    return saving;
  }
  function touch() {
    unsaved = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 200);
  }
  addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

  const named = (params) => Object.fromEntries((params || []).map((v, i) => [`$${i + 1}`, v === undefined ? null : typeof v === "boolean" ? Number(v) : v]));
  function rowsOf(from, sql, params) {
    const st = from.prepare(sql);
    try {
      st.bind(named(params));
      const out = [];
      while (st.step()) out.push(st.getAsObject());
      return out;
    } finally { st.free(); }
  }
  // Row ids are made from the clock, so rows made on two devices never share one. They still sort by age.
  let lastId = 0;
  const newId = () => (lastId = Math.max(lastId + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000)));
  function run(sql, params) {
    if (!mine) throw new Error("Sideboard is in use in another tab.");
    sql = sql.replace(/^(\s*INSERT INTO tcg_tracker__\w+ \()(.*?\) VALUES \()/, (_, a, b) => `${a}id, ${b}${newId()}, `);
    const st = db.prepare(sql);
    try { st.run(named(params)); } finally { st.free(); }
    const out = { changes: db.getRowsModified(), lastId: rowsOf(db, "SELECT last_insert_rowid() AS id")[0].id };
    touch();
    onChange();
    return out;
  }
  const ready = (async () => {
    await takeTurn(false);
    const SQL = await initSqlJs({ locateFile: (f) => `vendor/${f}` });
    const kept = await read("main", "db");
    db = new SQL.Database(kept || undefined);
    if (!kept) db.exec(window.tcgSchema);
    db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    // Which rows changed since the last sync, and when. Triggers keep it, so no code can forget to.
    db.exec(`CREATE TABLE IF NOT EXISTS sync_meta (tbl TEXT NOT NULL, id TEXT NOT NULL, changed INTEGER NOT NULL, dirty INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tbl, id));
      CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value);
      INSERT OR REPLACE INTO sync_state VALUES ('applying', 0);`);
    const mark = (t, row, gone, when) => `BEGIN INSERT INTO sync_meta (tbl, id, changed, dirty, deleted) VALUES ('${t}', ${row}, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), 1, ${gone})
      ON CONFLICT (tbl, id) DO UPDATE SET changed = MAX(excluded.changed, sync_meta.changed + 1), dirty = 1, deleted = ${gone}; END;`;
    // These settings belong to you, so they go to your other devices; the rest belongs to this device.
    const mineToo = (row) => ["lab", "event", "goal", "note", "group", "show"].map((p) => `${row}.key LIKE '${p}:%'`).join(" OR ");
    for (const op of ["INSERT", "UPDATE", "DELETE"]) db.exec(`DROP TRIGGER IF EXISTS sync_settings_${op}`); // an older copy of the app knew fewer of them
    for (const t of [...TABLES, "settings"]) {
      const key = t === "settings" ? "key" : "id";
      for (const [op, row, gone] of [["INSERT", "NEW", 0], ["UPDATE", "NEW", 0], ["DELETE", "OLD", 1]]) {
        const only = t === "settings" ? ` AND (${row}.key IN ('tags', 'lastLog', 'group-name') OR ${mineToo(row)})` : "";
        db.exec(`CREATE TRIGGER IF NOT EXISTS sync_${t}_${op} AFTER ${op} ON ${t === "settings" ? t : PREFIX + t} WHEN (SELECT value FROM sync_state WHERE key = 'applying') = 0${only} ${mark(t, `${row}.${key}`, gone)}`);
      }
    }
    if (!kept) touch();
    // Ask the browser not to clear the data when space runs low.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return SQL;
  })();
  ready.catch((e) => { console.error(e); notify(`Couldn't open your data: ${(e && e.message) || e}`, "error"); });

  // ---------- settings ----------
  const settings = {
    async get(key) {
      await ready;
      if (LOCAL.test(key)) return (await read("local", key)) ?? null;
      const r = rowsOf(db, "SELECT value FROM settings WHERE key = $1", [key])[0];
      return r ? JSON.parse(r.value) : null;
    },
    async set(key, value) {
      await ready;
      if (LOCAL.test(key)) return write("local", key, value ?? undefined);
      if (value == null) run("DELETE FROM settings WHERE key = $1", [key]);
      else run("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, JSON.stringify(value)]);
    },
  };

  // ---------- stored files (card pictures and card lists) ----------
  const urls = new Map();
  const info = (id, f) => {
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(f.blob));
    return { id, name: f.name, type: f.blob.type, size: f.blob.size, url: urls.get(id), createdAt: f.at };
  };
  const assets = {
    async put(data, { name, type } = {}) {
      const id = crypto.randomUUID();
      const f = { blob: data instanceof Blob ? data : new Blob([data], { type: type || "" }), name: name || id, at: Date.now() };
      await write("files", id, f);
      return info(id, f);
    },
    async get(id) { const f = await read("files", id); return f ? info(id, f) : null; },
    async read(id, as) {
      const f = await read("files", id);
      if (!f) throw new Error("That file isn't stored here.");
      return as === "text" ? f.blob.text() : f.blob.arrayBuffer();
    },
    async remove(id) {
      if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
      await write("files", id, undefined);
    },
  };

  // ---------- web requests ----------
  async function webFetch(url, { as = "text", cacheTtl = 0 } = {}) {
    if (cacheTtl) {
      const c = await read("web", url);
      if (c && Date.now() - c.at < cacheTtl * 1000) return { ...c.r, body: as === "json" ? JSON.parse(c.r.body) : c.r.body, cached: true };
    }
    let res;
    try { res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" }); } catch {
      throw new Error(navigator.onLine === false ? "You're offline" : `Couldn't reach ${new URL(url).hostname}`);
    }
    const r = { status: res.status, ok: res.ok, contentType: res.headers.get("content-type") || "", url: res.url };
    if (as === "asset") return { ...r, cached: false, body: res.ok ? await assets.put(await res.blob(), { name: url.split("/").pop() }) : null };
    const text = await res.text();
    if (cacheTtl && res.ok) await write("web", url, { at: Date.now(), r: { ...r, body: text } }).catch(() => {});
    return { ...r, cached: false, body: as === "json" && res.ok ? JSON.parse(text) : text };
  }
  /** Drop kept answers older than a week. */
  async function tidy() {
    const d = await idb;
    const o = d.transaction("web", "readwrite").objectStore("web");
    o.openCursor().onsuccess = (e) => { const c = e.target.result; if (!c) return; if (Date.now() - c.value.at > 7 * 86400000) c.delete(); c.continue(); };
  }
  setTimeout(() => tidy().catch(() => {}), 5000);

  // ---------- opening and saving files ----------
  const coarse = matchMedia("(pointer: coarse)").matches;
  function choose(accept) {
    return new Promise((resolve) => {
      const i = document.createElement("input");
      i.type = "file";
      if (accept && !coarse) i.accept = accept.join(","); // phones grey out endings they don't know (.ydk)
      i.style.display = "none";
      const done = (f) => { i.remove(); resolve(f); };
      i.onchange = () => done(i.files[0] || null);
      i.addEventListener("cancel", () => done(null));
      document.body.append(i);
      i.click();
    });
  }
  const files = {
    async open({ accept } = {}) {
      const f = await choose(accept);
      return f ? [{ name: f.name, size: f.size, text: await f.text() }] : [];
    },
    async save(name, content) {
      const type = /\.html$/.test(name) ? "text/html" : /\.json$/.test(name) ? "application/json" : /\.csv$/.test(name) ? "text/csv" : "text/plain";
      const f = new File([content], name, { type });
      if (coarse && navigator.canShare && navigator.canShare({ files: [f] })) {
        try { await navigator.share({ files: [f] }); return { saved: true, name }; } catch (e) { if (e.name === "AbortError") return { saved: false, name }; }
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return { saved: true, name };
    },
  };

  // ---------- messages and the right-click menu ----------
  /** action: { label, run }, a button on the message, which then stays until it's pressed or dismissed. */
  function notify(text, level = "info", action = null) {
    let box = document.getElementById("toasts");
    if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.append(box); }
    // An open dialog covers the page; the message has to sit inside it to be seen.
    (document.querySelector("dialog[open]") || document.body).append(box);
    const el = document.createElement("div");
    el.className = `alert alert-${level}`;
    el.setAttribute("role", level === "error" ? "alert" : "status");
    el.textContent = text;
    el.onclick = () => el.remove();
    box.append(el);
    if (action) {
      const b = document.createElement("button");
      b.className = "btn btn-sm";
      b.textContent = action.label;
      b.onclick = action.run;
      el.append(b);
      return;
    }
    setTimeout(() => el.remove(), level === "error" || level === "warning" ? 9000 : 4500);
  }
  let menuEl = null;
  const closeMenu = () => { if (menuEl) menuEl.remove(); menuEl = null; };
  addEventListener("pointerdown", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
  const menu = {
    onContext(fn) {
      document.addEventListener("contextmenu", (e) => {
        if (e.defaultPrevented || e.pointerType === "touch") return;
        const items = fn({ target: e.target }) || [];
        if (!items.length) return;
        e.preventDefault();
        closeMenu();
        menuEl = document.createElement("div");
        menuEl.className = "more-menu ctx-menu";
        for (const it of items) {
          const b = document.createElement("button");
          b.textContent = it.label;
          if (it.danger) b.className = "danger";
          b.onclick = () => { closeMenu(); it.run(); };
          menuEl.append(b);
        }
        document.body.append(menuEl);
        const r = menuEl.getBoundingClientRect();
        menuEl.style.left = `${Math.max(4, Math.min(e.clientX, innerWidth - r.width - 4))}px`;
        menuEl.style.top = `${Math.max(4, Math.min(e.clientY, innerHeight - r.height - 4))}px`;
        menuEl.querySelector("button").focus();
      });
    },
  };

  window.platform = Object.freeze({
    db: { query: async (sql, p) => { await ready; return rowsOf(db, sql, p); }, exec: async (sql, p) => { await ready; return run(sql, p); } },
    settings, assets, files, menu, notify,
    storage: { get: async (t, k) => (await read("local", `${t}:${k}`)) ?? null, set: (t, k, v) => write("local", `${t}:${k}`, v ?? undefined) },
    net: { fetch: webFetch },
    events: { emit: async () => {} },
    openArgs: async () => null, onOpen() {},
  });

  // ---------- backups, and bringing in older data ----------
  const columns = (from, t) => rowsOf(from, `SELECT name FROM pragma_table_info('${PREFIX}${t}')`).map((r) => r.name);
  /** Everything of yours: { app, version, at, tables: { decks: [rows]… }, settings }. */
  async function snapshot() {
    await ready;
    return { app: "tcg-tracker", version: 1, at: Date.now(),
      tables: Object.fromEntries(TABLES.map((t) => [t, rowsOf(db, `SELECT * FROM ${PREFIX}${t} ORDER BY id`)])),
      settings: Object.fromEntries(rowsOf(db, "SELECT key, value FROM settings").map((r) => [r.key, JSON.parse(r.value)])) };
  }
  /** Read a picked file: a backup (JSON), or a copy of an older tracker's .db file. → snapshot */
  async function readFile(file) {
    const SQL = await ready;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.slice(0, 15)) === "SQLite format 3") {
      const other = new SQL.Database(bytes);
      try {
        const has = new Set(rowsOf(other, "SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name));
        if (!has.has(`${PREFIX}decks`)) throw new Error("That database has no TCG tracker data in it.");
        const st = has.has("core_module_settings") ? rowsOf(other, "SELECT key, value FROM core_module_settings WHERE module = 'tcg_tracker'") : [];
        return { app: "tcg-tracker", version: 1, at: file.lastModified,
          tables: Object.fromEntries(TABLES.map((t) => [t, has.has(PREFIX + t) ? rowsOf(other, `SELECT * FROM ${PREFIX}${t} ORDER BY id`) : []])),
          settings: Object.fromEntries(st.filter((r) => !LOCAL.test(r.key)).map((r) => [r.key, JSON.parse(r.value)])) };
      } finally { other.close(); }
    }
    let s = null;
    try { s = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* said below */ }
    if (!s || s.app !== "tcg-tracker" || !s.tables || !Array.isArray(s.tables.decks)) throw new Error("That isn't a Sideboard backup or a tracker database.");
    if (s.version > 1) throw new Error("That backup is from a newer version of Sideboard. Reload this page first.");
    return s;
  }
  /** Replace everything here with a snapshot. All of it, or nothing if something is wrong. */
  async function restore(s) {
    await ready;
    if (!mine) throw new Error("Sideboard is in use in another tab.");
    db.exec("BEGIN");
    try {
      for (const t of TABLES) {
        db.exec(`DELETE FROM ${PREFIX}${t}`);
        const cols = columns(db, t);
        for (const row of s.tables[t] || []) {
          const use = cols.filter((c) => row[c] !== undefined && row[c] !== null);
          const st = db.prepare(`INSERT INTO ${PREFIX}${t} (${use.join(", ")}) VALUES (${use.map((_, i) => `$${i + 1}`).join(", ")})`);
          try { st.run(named(use.map((c) => row[c]))); } finally { st.free(); }
        }
      }
      db.exec("DELETE FROM settings");
      for (const [k, v] of Object.entries(s.settings || {})) {
        if (v == null || LOCAL.test(k)) continue;
        const st = db.prepare("INSERT INTO settings (key, value) VALUES ($1, $2)");
        try { st.run(named([k, JSON.stringify(v)])); } finally { st.free(); }
      }
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
    touch();
    await save();
    onChange();
  }
  /** Remove everything Sideboard keeps in this browser. The page has to be loaded again afterwards. */
  async function erase() {
    await ready;
    if (!mine) throw new Error("Sideboard is in use in another tab.");
    clearTimeout(saveTimer);
    unsaved = false;
    mine = false; // nothing may be saved again before the page reloads
    await saving;
    for (const s of ["main", "local", "files", "web"]) await store(s, "readwrite", (o) => o.clear());
    try { localStorage.clear(); } catch { /* private window: nothing kept */ }
  }
  // ---------- for sync.js ----------
  const syncing = {
    async state(key, value) {
      await ready;
      if (value === undefined) { const r = rowsOf(db, "SELECT value FROM sync_state WHERE key = $1", [key])[0]; return r ? r.value : null; }
      db.run("INSERT OR REPLACE INTO sync_state VALUES ($k, $v)", { $k: key, $v: value });
      touch();
      return value;
    },
    /** Send everything again, for a new account. */
    async all() { await ready; db.exec("UPDATE sync_meta SET dirty = 1; DELETE FROM sync_state WHERE key = 'cursor'"); touch(); },
    async waiting() { await ready; return rowsOf(db, "SELECT COUNT(*) AS n FROM sync_meta WHERE dirty = 1")[0].n; },
    /** Changed rows to send: [{ tbl, id, changed, deleted, data }]. */
    async changes(limit) {
      await ready;
      return rowsOf(db, "SELECT tbl, id, changed, deleted FROM sync_meta WHERE dirty = 1 ORDER BY changed LIMIT $1", [limit]).map((m) => {
        const row = m.deleted ? null : m.tbl === "settings" ? rowsOf(db, "SELECT value FROM settings WHERE key = $1", [m.id])[0] : rowsOf(db, `SELECT * FROM ${PREFIX}${m.tbl} WHERE id = $1`, [Number(m.id)])[0];
        return { tbl: m.tbl, id: m.id, changed: m.changed, deleted: !row, data: row || {} };
      });
    },
    async sent(rows) {
      await ready;
      for (const r of rows) db.run("UPDATE sync_meta SET dirty = 0 WHERE tbl = $t AND id = $i AND changed = $c", { $t: r.tbl, $i: r.id, $c: r.changed });
      touch();
    },
    /** Take in rows from the other devices; the newer change of a row wins. Returns how many changed something here. */
    async apply(rows) {
      await ready;
      if (!mine) return 0;
      const known = [...TABLES, "settings"];
      const news = rows.filter((r) => {
        if (!known.includes(r.tbl)) return false;
        const m = rowsOf(db, "SELECT changed FROM sync_meta WHERE tbl = $1 AND id = $2", [r.tbl, r.id])[0];
        return !m || m.changed < r.changed;
      });
      if (!news.length) return 0;
      const matches = new Set();
      db.exec("BEGIN; UPDATE sync_state SET value = 1 WHERE key = 'applying'");
      try {
        const put = (sql, p) => { const st = db.prepare(sql); try { st.run(named(p)); } finally { st.free(); } };
        const meta = (tbl, id, changed, dirty, deleted) => put("INSERT OR REPLACE INTO sync_meta (tbl, id, changed, dirty, deleted) VALUES ($1, $2, $3, $4, $5)", [tbl, id, changed, dirty, deleted]);
        // All old copies go first, so rows that swapped numbers don't bump into each other.
        for (const r of news) {
          if (r.tbl === "games") { const g = rowsOf(db, `SELECT match_id FROM ${PREFIX}games WHERE id = $1`, [Number(r.id)])[0]; if (g) matches.add(g.match_id); }
          if (r.tbl === "settings") put("DELETE FROM settings WHERE key = $1", [r.id]); else put(`DELETE FROM ${PREFIX}${r.tbl} WHERE id = $1`, [Number(r.id)]);
          meta(r.tbl, r.id, r.changed, 0, r.deleted ? 1 : 0);
        }
        for (const r of news) {
          if (r.deleted) continue;
          const d = r.data || {};
          if (r.tbl === "settings") { put("INSERT INTO settings (key, value) VALUES ($1, $2)", [r.id, String(d.value)]); continue; }
          // Two devices each added, say, game 2 of one match: only one fits. The newer one stays.
          const only = r.tbl === "games" ? ["match_id", "n"] : r.tbl === "side_plans" ? ["version_id", "opp"] : null;
          const other = only && rowsOf(db, `SELECT id FROM ${PREFIX}${r.tbl} WHERE ${only[0]} = $1 AND ${only[1]} = $2`, only.map((c) => d[c]))[0];
          if (other) {
            const theirs = rowsOf(db, "SELECT changed FROM sync_meta WHERE tbl = $1 AND id = $2", [r.tbl, String(other.id)])[0];
            const t = theirs ? theirs.changed : 0;
            if (t > r.changed || (t === r.changed && String(other.id) > r.id)) { meta(r.tbl, r.id, r.changed + 1, 1, 1); continue; }
            put(`DELETE FROM ${PREFIX}${r.tbl} WHERE id = $1`, [other.id]);
            meta(r.tbl, String(other.id), t + 1, 1, 1);
          }
          const cols = columns(db, r.tbl).filter((c) => d[c] !== undefined && d[c] !== null);
          put(`INSERT INTO ${PREFIX}${r.tbl} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => d[c]));
          if (r.tbl === "games") matches.add(d.match_id);
        }
        db.exec("UPDATE sync_state SET value = 0 WHERE key = 'applying'; COMMIT");
      } catch (e) { db.exec("ROLLBACK"); throw e; }
      // A match's result comes from its games, which may now be a mix of both devices'.
      for (const id of matches) {
        const m = rowsOf(db, `SELECT * FROM ${PREFIX}matches WHERE id = $1`, [id])[0];
        if (!m) continue;
        const s = window.tcgLogic.matchState(rowsOf(db, `SELECT * FROM ${PREFIX}games WHERE match_id = $1 ORDER BY n`, [id]), m.best_of);
        if (s.result !== m.result || s.score !== m.score || Number(s.done) !== m.done) run(`UPDATE ${PREFIX}matches SET result = $1, score = $2, done = $3 WHERE id = $4`, [s.result, s.score, s.done ? 1 : 0, id]);
      }
      touch();
      return news.length;
    },
    session: async (v) => (v === undefined ? (await read("local", "sync:session")) ?? null : write("local", "sync:session", v ?? undefined)),
  };
  /** Called after every change made here. */
  let onChange = () => {};
  window.tcgData = Object.freeze({ syncing, watch: (fn) => (onChange = fn), snapshot, readFile, restore, erase, choose, flush: save, coarse });
})();
