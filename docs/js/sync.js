// The Data tab: syncing through your own Supabase project, backups, and bringing in older data (window.tcgSync).
// Every device keeps a full copy, so everything works offline; changes are sent when there's a connection.
// platform.js marks changed rows and merges what arrives; this file signs in and carries rows back and forth.
(() => {
  "use strict";
  const { h, fill, field, fail, safe, openDlg, closeDlg, confirmBox, refresh } = window.tcgUI;
  const { syncing } = window.tcgData;
  const $ = (id) => document.getElementById(id);
  const PAGE = 500;
  let session; // { url, key, user, email, access, refresh, until } or null
  let status = { text: "", bad: false };
  const say = (text, bad) => { status = { text, bad: !!bad }; const el = $("sync-status"); if (el) { el.textContent = text; el.className = `text-xs ${bad ? "bad" : "muted"}`; } $("sync-dot").classList.toggle("hidden", !bad); };

  // ---------- Supabase over plain requests ----------
  class SignedOut extends Error {}
  async function call(path, { method = "GET", body, headers = {}, auth = true, conf = session } = {}) {
    let r;
    try {
      r = await fetch(conf.url + path, { method, credentials: "omit", cache: "no-store", body: body && JSON.stringify(body), headers: { apikey: conf.key, ...(auth ? { Authorization: `Bearer ${conf.access}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers } });
    } catch { throw Object.assign(new Error(navigator.onLine === false ? "You're offline" : "Couldn't reach Supabase. If this lasts, check in the Supabase dashboard that the project isn't paused"), { offline: true }); }
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!r.ok) throw Object.assign(new Error((j && (j.msg || j.message || j.error_description)) || `Supabase answered ${r.status}`), { status: r.status, code: j && (j.code || j.error_code) });
    return j;
  }
  async function keep(conf, t) {
    session = { url: conf.url, key: conf.key, user: t.user.id, email: t.user.email, access: t.access_token, refresh: t.refresh_token, until: Date.now() + (t.expires_in || 3600) * 1000 };
    await syncing.session(session);
  }
  async function fresh() {
    if (Date.now() < session.until - 60000) return;
    const conf = session;
    try { await keep(conf, await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", auth: false, conf, body: { refresh_token: conf.refresh } })); } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 403) throw new SignedOut("Sign in again to keep syncing");
      throw e;
    }
  }

  // ---------- carrying rows ----------
  async function pull() {
    let changed = 0;
    let at = Number(await syncing.state("cursor")) || 0;
    // Look back a little: a row sent at the same moment can arrive after one with a higher number.
    for (let from = Math.max(0, at - 20); ;) {
      const rows = await call(`/rest/v1/tracker_rows?select=tbl,id,data,deleted,changed,seq&seq=gt.${from}&order=seq&limit=${PAGE}`);
      changed += await syncing.apply(rows);
      if (rows.length) { from = rows[rows.length - 1].seq; if (from > at) { at = from; await syncing.state("cursor", at); } }
      if (rows.length < PAGE) return changed;
    }
  }
  async function push() {
    for (;;) {
      const rows = await syncing.changes(PAGE);
      if (!rows.length) return;
      await call("/rest/v1/tracker_rows?on_conflict=user_id,tbl,id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: rows.map((r) => ({ ...r, user_id: session.user })) });
      await syncing.sent(rows);
      if (rows.length < PAGE) return;
    }
  }
  let running = null;
  let next = null; // asked for while one was running: it may have missed the newest change, so one more follows
  function sync() {
    if (!session) return Promise.resolve();
    if (running) return (next ||= running.then(() => { next = null; return sync(); }));
    running = (async () => {
      say("Syncing…");
      try {
        await fresh();
        const got = await pull();
        await push();
        if (got) refresh();
        say(`Synced at ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
      } catch (e) {
        const n = await syncing.waiting();
        const kept = n ? ` ${n} ${n === 1 ? "change is" : "changes are"} saved here and will be sent later.` : "";
        const why = e.status === 404 || e.code === "PGRST205" || e.code === "42501" ? "The Supabase table isn't set up. Run supabase/setup.sql in its SQL Editor" : (e && e.message) || String(e);
        say(`${why}.${kept}`, !(e.offline && navigator.onLine === false));
        if (e instanceof SignedOut) { session = null; await syncing.session(null); if ($("view-data") && !$("view-data").classList.contains("hidden")) drawSync(); }
      } finally { running = null; }
    })();
    return running;
  }
  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = setTimeout(sync, 1500); };
  window.tcgData.watch(() => { if (session) soon(); });
  addEventListener("online", sync);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);

  // ---------- the panels ----------
  function drawSync() {
    const box = $("sync-panel");
    const line = h("p", { id: "sync-status", class: `text-xs ${status.bad ? "bad" : "muted"}`, role: "status" }, status.text);
    const conf = window.tcgConfig || {};
    if (session) {
      return fill(box, h("h3", {}, "Sync"), h("p", {}, `Signed in as ${session.email}. Decks, matches, events, side plans and tags sync between your devices.`), line,
        h("div", { class: "row" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => sync() }, "Sync now"), h("button", { class: "btn btn-sm btn-ghost", onclick: safe(async () => {
          const n = await syncing.waiting();
          if (!(await confirmBox("Sign out on this device?", `Your data stays here, but stops syncing.${n ? ` ${n} changes haven't been sent yet.` : ""}`, "Sign out"))) return;
          call("/auth/v1/logout?scope=local", { method: "POST" }).catch(() => {});
          session = null;
          await syncing.session(null);
          say("");
          drawSync();
        }) }, "Sign out")));
    }
    if (!conf.supabaseUrl || !conf.supabaseKey) return fill(box, h("h3", {}, "Sync"), h("p", { class: "muted" }, "Not set up yet: your data stays on this device. The steps are in the project's README, under Syncing."));
    const email = h("input", { class: "input", type: "email", autocomplete: "username", name: "email" });
    const pass = h("input", { class: "input", type: "password", autocomplete: "current-password", name: "password" });
    const go = h("button", { class: "btn btn-primary", type: "submit" }, "Sign in");
    const form = h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); signIn(); } }, field("Email", email), field("Password", pass), go);
    const signIn = safe(async () => {
      go.disabled = true;
      try {
        const c = { url: conf.supabaseUrl.trim().replace(/\/+$/, ""), key: conf.supabaseKey.trim() };
        const t = await call("/auth/v1/token?grant_type=password", { method: "POST", auth: false, conf: c, body: { email: email.value.trim(), password: pass.value } });
        if ((await syncing.state("user")) !== t.user.id) { await syncing.all(); await syncing.state("user", t.user.id); }
        await keep(c, t);
        drawSync();
        await sync();
      } catch (e) { say(`${e.message}.`, true); } finally { go.disabled = false; }
    });
    fill(box, h("h3", {}, "Sync"), h("p", { class: "muted" }, "Sign in on each device to share your decks and matches between them."), form, line);
  }
  function drawBackup() {
    const count = (s) => `${s.tables.decks.length} decks and ${(s.tables.matches || []).length} matches`;
    fill($("backup-panel"), h("h3", {}, "Backup, and bringing in older data"),
      h("p", { class: "muted" }, "A backup holds your decks, matches, events, side plans and tags. You can also open a copy of an older tracker's .db file here."),
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: safe(async () => { const s = await window.tcgData.snapshot(); await platform.files.save(`sideboard-${window.tcgUI.today()}.json`, JSON.stringify(s)); }) }, "Save a backup"),
        h("button", { class: "btn", onclick: safe(async () => {
          const f = await window.tcgData.choose([".json", ".db"]);
          if (!f) return;
          const s = await window.tcgData.readFile(f);
          const now = await window.tcgData.snapshot();
          const some = now.tables.decks.length || now.tables.matches.length;
          if (some && !(await confirmBox("Replace what's here?", `${f.name} has ${count(s)}. It replaces the ${count(now)} here now${session ? ", on all your synced devices" : ""}. Save a backup first if you want to keep them.`, "Replace"))) return;
          await window.tcgData.restore(s);
          platform.notify(`Opened ${count(s)}.`, "success");
          window.tcgUI.D.id = null;
          refresh();
        }) }, "Open a backup or database…")));
  }
  async function draw() { drawSync(); drawBackup(); }

  window.tcgSync = Object.freeze({ draw, sync });
  (async () => { session = await syncing.session(); if (session) { drawSync(); await sync(); } })().catch(fail);
})();
