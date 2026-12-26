// The Account page: syncing through your own Supabase project, backups, and bringing in older data (window.tcgSync).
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
  const after = []; // what else to send once the rows are up to date (group totals, note photos)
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
        for (const fn of after) await fn().catch((e) => { if (!e.offline && !e.off) console.warn(e); }); // extras must not make syncing look broken
        say(`Synced at ${new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
      } catch (e) {
        const n = await syncing.waiting();
        const kept = n ? ` ${n} ${n === 1 ? "change is" : "changes are"} saved here and will be sent later.` : "";
        const why = e.status === 404 || e.code === "PGRST205" || e.code === "42501" ? "The Supabase table isn't set up. Run supabase/setup.sql in its SQL Editor" : (e && e.message) || String(e);
        say(`${why}.${kept}`, !(e.offline && navigator.onLine === false));
        if (e instanceof SignedOut) { session = null; joining = false; await syncing.session(null); if (!$("view-account").classList.contains("hidden")) drawSync(); }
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
  let joining = true; // the form makes an account instead of signing in
  function drawSync() {
    const box = $("sync-panel");
    const line = h("p", { id: "sync-status", class: `text-xs ${status.bad ? "bad" : "muted"}`, role: "status" }, status.text);
    const conf = window.tcgConfig || {};
    if (session) {
      return fill(box, h("h1", { class: "find" }, "Your account"), h("p", {}, `Signed in as ${session.email}. Decks, matches, events, side plans, goals and notes sync between your devices.`), line,
        h("div", { class: "row" }, h("button", { class: "btn btn-primary", onclick: () => sync() }, "Sync now"), h("button", { class: "btn", onclick: safe(async () => {
          const n = await syncing.waiting();
          if (!(await confirmBox("Sign out on this device?", `Your data stays here, but stops syncing.${n ? ` ${n} changes haven't been sent yet.` : ""}`, "Sign out"))) return;
          call("/auth/v1/logout?scope=local", { method: "POST" }).catch(() => {});
          session = null;
          joining = false;
          await syncing.session(null);
          say("");
          drawSync();
        }) }, "Sign out")));
    }
    if (!conf.supabaseUrl || !conf.supabaseKey) return fill(box, h("h1", { class: "find" }, "Your account"), h("p", { class: "muted" }, "Not set up yet: your data stays on this device."));
    const email = h("input", { class: "input w-full", type: "email", autocomplete: "username", name: "email", required: true });
    const pass = h("input", { class: "input w-full", type: "password", autocomplete: joining ? "new-password" : "current-password", name: "password", required: true, minlength: joining ? 8 : undefined });
    const again = joining && h("input", { class: "input w-full", type: "password", autocomplete: "new-password", name: "again", required: true });
    const go = h("button", { class: "btn btn-primary w-full", type: "submit" }, joining ? "Create account" : "Sign in");
    const swap = window.tcgParts.seg([["join", "Create account"], ["in", "Sign in"]], joining ? "join" : "in", (v) => { joining = v === "join"; say(""); drawSync(); }, "Create an account or sign in");
    const enter = async (c, t) => {
      if ((await syncing.state("user")) !== t.user.id) { await syncing.all(); await syncing.state("user", t.user.id); }
      await keep(c, t);
      joining = false;
      drawSync();
      await sync();
    };
    const submit = safe(async () => {
      if (again && again.value !== pass.value) return say("The two passwords don't match.", true);
      go.disabled = true;
      try {
        const c = { url: conf.supabaseUrl.trim().replace(/\/+$/, ""), key: conf.supabaseKey.trim() };
        const body = { email: email.value.trim(), password: pass.value };
        const t = await call(joining ? "/auth/v1/signup" : "/auth/v1/token?grant_type=password", { method: "POST", auth: false, conf: c, body });
        if (t.access_token) return await enter(c, t);
        // Supabase is set to confirm addresses: the account works once the link in the email is opened.
        joining = false;
        say(`Check ${body.email} for a link to confirm your account, then sign in here.`);
        drawSync();
      } catch (e) { say(`${String(e.message).replace(/\.$/, "")}.`, true); } finally { go.disabled = false; }
    });
    const form = h("form", { class: "ab-form", onsubmit: (e) => { e.preventDefault(); submit(); } }, field("Email", email), field("Password", pass),
      again && [field("Password again", again), h("p", { class: "muted text-sm" }, "At least 8 characters, and one you don't use anywhere else: it can't be reset by email yet.")], line, go);
    fill(box, h("h1", { class: "find" }, joining ? "Your decks and matches, on every device" : "Welcome back"),
      h("p", { class: "muted" }, joining ? "Everyone gets their own private decks and matches." : "Sign in to bring your decks and matches to this device."), swap, form,
      window.tcgParts.link("Use it on this device without an account", () => window.tcgUI.showTab("home")));
  }
  function drawBackup() {
    const count = (s) => `${s.tables.decks.length} decks and ${(s.tables.matches || []).length} matches`;
    fill($("backup-panel"), h("h2", {}, "Backup, and bringing in older data"),
      h("p", { class: "muted" }, "A backup holds your decks, matches, events, side plans, goals, notes and tags, but not the photos on notes. You can also open a copy of an older tracker's .db file here."),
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

  /** A request as the signed-in account, for files that keep more than rows there. */
  const callAs = async (path, opts) => { if (!session) throw new SignedOut("Sign in first"); await fresh(); return call(path, opts); };
  window.tcgSync = Object.freeze({ draw, sync, after, call: callAs, user: () => (session ? session.user : null) });
  (async () => { session = await syncing.session(); if (session) { drawSync(); await sync(); } })().catch(fail);
})();
