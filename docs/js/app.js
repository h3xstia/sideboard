// TCG tracker: the page around everything (moving between pages, dialogs, the data helpers), the Matches page, events,
// and the dialogs for deck lists. Uses window.platform, platformKit.csv and tcgLogic (logic.js). The other pages are in
// home.js, stats.js, builder.js, lab.js and sync.js, and logging a match is in log.js; they get their helpers from tcgUI.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const ID = "tcg_tracker";
  const T = (t) => `${ID}__${t}`;
  const $ = (id) => document.getElementById(id);
  const csv = platformKit.csv;

  // ---------- small helpers ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  const option = (value, text, selected) => h("option", { value, selected: !!selected }, text);
  const field = (label, el) => h("label", { class: "field" }, h("span", { class: "text-xs muted" }, label), el);
  const fail = (e) => { console.error(e); platform.notify(String((e && e.message) || e), "error"); };
  const safe = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch(fail);
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }; // the day where you are, not in UTC
  const q = (sql, p) => platform.db.query(sql, p || []);
  const x = (sql, p) => platform.db.exec(sql, p || []);
  async function all(sql, p) {
    const out = [];
    for (let off = 0; ; off += 500) {
      const part = await q(`${sql} LIMIT 500 OFFSET ${off}`, p);
      out.push(...part);
      if (part.length < 500) return out;
    }
  }
  function table(head, rows, onRow) {
    return h("table", { class: "table table-sm" },
      h("thead", {}, h("tr", {}, head.map((t) => h("th", {}, t)))),
      h("tbody", {}, rows.map((r, i) => h("tr", { class: onRow ? "clickable" : "", onclick: onRow ? () => Promise.resolve(onRow(i)).catch(fail) : null }, r.map((c) => h("td", {}, c))))));
  }
  const pressed = (group, value, attr) => { for (const b of group.querySelectorAll(`[${attr}]`)) b.setAttribute("aria-pressed", String(b.getAttribute(attr) === value)); };
  const choice = (opts, value, onPick) => {
    const g = h("div", { class: "join choice" }, opts.map(([v, t, hint]) => h("button", { class: "btn btn-sm join-item", "data-v": v, "aria-pressed": String(v === value), title: hint || "", onclick: () => { pressed(g, v, "data-v"); onPick(v); } }, t)));
    return g;
  };
  let changedTimer = 0;
  function changed() {
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => platform.events.emit("tracker.changed", {}).catch(() => {}), 1000);
  }

  // ---------- dialog ----------
  const dlg = $("dlg");
  let dlgResolve = null;
  let dlgDirty = false; // something typed or picked in the open dialog isn't saved yet
  function openDlg(title, ...body) {
    dlgDirty = false;
    $("dlg-title").textContent = title;
    fill($("dlg-body"), ...body.flat());
    if (!dlg.open) dlg.showModal();
    return new Promise((res) => (dlgResolve = res));
  }
  function closeDlg(value) {
    const r = dlgResolve;
    dlgResolve = null;
    if (dlg.open) dlg.close();
    if (r) r(value);
  }
  $("dlg-close").onclick = () => closeDlg(null);
  dlg.addEventListener("close", () => { if (dlgResolve && !dlg.open) closeDlg(null); }); // arrives late: another dialog may be open by then
  // Click outside to close. The press must start and end outside.
  // Unsaved work keeps the dialog open; search boxes and self-saving fields sit in [data-free].
  dlg.addEventListener("input", (e) => { if (!e.target.closest("[data-free]")) dlgDirty = true; });
  let pressedOutside = false;
  const isOutside = (e) => !!e.target.closest(".modal-backdrop");
  dlg.addEventListener("pointerdown", (e) => (pressedOutside = isOutside(e)));
  dlg.addEventListener("click", (e) => {
    if (!isOutside(e) || !pressedOutside) return;
    if (dlgDirty) platform.notify("Not saved yet. Finish here, or press ✕ to discard.", "info");
    else closeDlg(null);
  });
  function confirmBox(title, text, ok) {
    return openDlg(title, h("p", {}, text), h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg(false) }, "Cancel"), h("button", { class: "btn btn-sm btn-error", onclick: () => closeDlg(true) }, ok))).then((v) => v === true);
  }
  function ask(title, label, value) {
    const input = h("input", { class: "input w-full", value: value || "" });
    const done = () => closeDlg(input.value.trim() || null);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") done(); });
    setTimeout(() => input.focus(), 0);
    return openDlg(title, field(label, input), h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: done }, "OK")));
  }

  // ---------- data ----------
  const decks = () => q(`SELECT * FROM ${T("decks")} ORDER BY active DESC, name LIMIT 500`);
  const versions = (deckId) => q(`SELECT * FROM ${T("versions")} WHERE deck_id = $1 ORDER BY id LIMIT 500`, [deckId]);
  const listOf = (v) => { try { return L.merge(JSON.parse((v && v.list) || "[]")); } catch { return []; } };
  async function addVersion(deckId, list, note, label) {
    const n = (await q(`SELECT COUNT(*) AS n FROM ${T("versions")} WHERE deck_id = $1`, [deckId]))[0].n;
    const r = await x(`INSERT INTO ${T("versions")} (deck_id, label, list, change_note, created_at) VALUES ($1, $2, $3, $4, $5)`, [deckId, label || `v${n + 1}`, JSON.stringify(list || []), note || "", Date.now()]);
    changed();
    return r.lastId;
  }
  async function addDeck(d) {
    const r = await x(`INSERT INTO ${T("decks")} (name, game, format, archetype, active, notes, created_at) VALUES ($1, $2, $3, $4, 1, $5, $6)`, [d.name, d.game, d.format || "", d.archetype || "", d.notes || "", Date.now()]);
    changed();
    return r.lastId;
  }
  /** Every match of the chosen game (or both) and its games. */
  async function loadAll(game) {
    const where = game ? `WHERE game = $1` : "";
    const matches = await all(`SELECT * FROM ${T("matches")} ${where} ORDER BY day DESC, id DESC`, game ? [game] : []);
    const games = await all(`SELECT g.* FROM ${T("games")} g JOIN ${T("matches")} m ON m.id = g.match_id ${game ? "WHERE m.game = $1" : ""} ORDER BY g.match_id, g.n`, game ? [game] : []);
    return { matches, games };
  }
  /** Recompute a match's result from its games, and save it. */
  async function settle(matchId) {
    const m = (await q(`SELECT * FROM ${T("matches")} WHERE id = $1`, [matchId]))[0];
    const games = await q(`SELECT * FROM ${T("games")} WHERE match_id = $1 ORDER BY n`, [matchId]);
    const s = L.matchState(games, m.best_of);
    await x(`UPDATE ${T("matches")} SET result = $1, score = $2, done = $3 WHERE id = $4`, [s.result, s.score, s.done ? 1 : 0, matchId]);
    changed();
    return s;
  }
  async function opponents(game) {
    return (await q(`SELECT opp, MAX(day || id) AS last FROM ${T("matches")} WHERE opp != '' ${game ? "AND game = $1" : ""} GROUP BY opp ORDER BY last DESC LIMIT 200`, game ? [game] : [])).map((r) => r.opp);
  }
  async function tagsAll() {
    const own = (await platform.settings.get("tags")) || [];
    return [...new Set([...L.DEFAULT_TAGS, ...own])];
  }

  // ---------- game filter (All, or one game) ----------
  let G = "";
  $("game-pick").onclick = (e) => {
    const b = e.target.closest("[data-game]");
    if (!b) return;
    setGame(b.dataset.game);
    redraw();
  };
  function setGame(game) {
    G = game;
    pressed($("game-pick"), G, "data-game");
    platform.settings.set("game", G);
  }

  // ---------- pages ----------
  // The page is in the address (#stats, #deck/12), so the back button works.
  const TITLES = { home: "Home", decks: "Decks", matches: "Matches", meta: "Meta", stats: "Stats", groups: "Testing groups", deck: "", event: "", account: "" };
  const DRAW = { home: () => window.tcgHome.draw(), decks: () => window.tcgHome.drawShelf(), deck: () => window.tcgDecks.draw(), matches: drawMatches, stats: () => window.tcgStats.draw(), meta: () => window.tcgMeta.draw(), groups: () => window.tcgGroups.draw($("view-groups")), event: () => window.tcgPlay.drawEvent($("view-event"), D.eventId), account: async () => { await drawImport(); await window.tcgSync.draw(); drawLook(); } };
  let tab = "";
  function showTab(t) {
    const moved = tab !== t;
    tab = t;
    for (const v of Object.keys(TITLES)) $("view-" + v).classList.toggle("hidden", v !== t);
    if (t !== "deck") document.querySelector("main").classList.remove("fit"); // the deck builder fills the window
    $("top").classList.toggle("hidden", !TITLES[t]);
    $("top-title").textContent = TITLES[t];
    for (const b of document.querySelectorAll(".nv")) { const on = b.dataset.tab === ({ deck: "decks", event: "home", groups: "stats" }[t] || t); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }
    const at = `#${t}${t === "deck" ? `/${D.id}` : t === "event" ? `/${D.eventId}` : t === "meta" ? window.tcgMeta.place() : ""}`;
    if (location.hash !== at) { if (location.hash) history.pushState(null, "", at); else history.replaceState(null, "", at); }
    if (moved) scrollTo(0, 0);
    return DRAW[t]().catch(fail);
  }
  const redraw = () => (tab ? showTab(tab) : null);
  function openDeck(id, versionId) { D.id = id; D.versionId = versionId || null; D.part = "cards"; tab = tab === "deck" ? "" : tab; return showTab("deck"); }
  function openEvent(id) { D.eventId = id; tab = tab === "event" ? "" : tab; return showTab("event"); }
  /** Show what the address says; Home for anything unknown. */
  function follow() {
    const [t, id, ...rest] = location.hash.slice(1).split("/");
    if (t === "deck" && Number(id)) { if (D.id !== Number(id)) { D.id = Number(id); D.versionId = null; D.part = "cards"; } return showTab("deck"); }
    if (t === "event" && Number(id)) { D.eventId = Number(id); return showTab("event"); }
    if (t === "meta") window.tcgMeta.follow([id || "", ...rest]);
    return showTab(t !== "deck" && t !== "event" && t in TITLES ? t : "home");
  }
  addEventListener("popstate", () => { if (dlg.open) closeDlg(null); follow(); });
  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-tab]");
    if (go && go.dataset.tab === "meta") window.tcgMeta.open(G).catch(fail);
    else if (go) showTab(go.dataset.tab);
    if (e.target.closest("[data-log]")) window.tcgLog.open(tab === "deck" ? { deckId: D.id } : tab === "event" ? { eventId: D.eventId } : {}).catch(fail);
  });

  // ---------- light or dark ----------
  const flip = $("theme-flip");
  function drawFlip() { const t = window.tcgTheme.now() === "dark" ? "Light look" : "Dark look"; flip.title = t; flip.setAttribute("aria-label", t); if (tab === "account") drawLook(); }
  flip.onclick = () => window.tcgTheme.set(window.tcgTheme.now() === "dark" ? "light" : "dark");
  addEventListener("sideboard-theme", drawFlip);
  function drawLook() {
    fill($("look-panel"), h("div", { class: "row" }, h("h2", {}, "Look"), h("span", { class: "spacer" }), choice([["", "Same as device"], ["light", "Light"], ["dark", "Dark"]], window.tcgTheme.picked(), (v) => window.tcgTheme.set(v))));
  }

  // ---------- events (locals, regionals…); Calendar shows them on their day ----------
  const TYPES = [["locals", "Locals"], ["regional", "Regional"], ["online", "Online"], ["testing", "Testing"]];
  async function eventDialog(e) {
    const v = Object.assign({ name: "", day: today(), type: "locals", format: "", record: "", placing: "" }, e || {});
    const name = h("input", { class: "input w-full", value: v.name, maxlength: 120, placeholder: "e.g. Locals at the game shop" });
    const day = h("input", { class: "input input-sm w-sm", type: "date", value: v.day });
    const type = h("select", { class: "select select-sm w-sm" }, TYPES.map(([k, t]) => option(k, t, k === v.type)));
    const formats = [...new Set(Object.values(L.FORMATS).flat())];
    const format = h("input", { class: "input input-sm w-sm", value: v.format, list: "ev-formats", placeholder: "Format" });
    const record = h("input", { class: "input input-sm w-sm", value: v.record, placeholder: "e.g. 3-1" });
    const placing = h("input", { class: "input input-sm w-sm", value: v.placing, placeholder: "e.g. 4th of 32" });
    setTimeout(() => name.focus(), 0);
    const r = await openDlg(e ? "Edit event" : "New event", h("datalist", { id: "ev-formats" }, formats.map((f) => h("option", { value: f }))),
      field("Name", name), h("div", { class: "row" }, field("Date", day), field("Type", type), field("Format", format)),
      e ? h("div", { class: "row" }, field("Record", record), field("Placing", placing)) : null,
      h("div", { class: "row justify-end" }, e ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("del") }, "Delete") : null,
        h("button", { class: "btn btn-sm btn-primary", onclick: () => (name.value.trim() ? closeDlg("save") : name.focus()) }, "Save")));
    if (r === "del") {
      if (!(await confirmBox("Delete event", `Delete "${v.name}"? Its matches stay, without an event.`, "Delete"))) return null;
      await x(`UPDATE ${T("matches")} SET event_id = NULL WHERE event_id = $1`, [v.id]);
      await x(`DELETE FROM ${T("events")} WHERE id = $1`, [v.id]);
      await window.tcgPlay.forget(v.id);
      changed();
      return null;
    }
    if (r !== "save") return null;
    const vals = [name.value.trim(), day.value, type.value, format.value.trim(), record.value.trim(), placing.value.trim()];
    const id = e ? (await x(`UPDATE ${T("events")} SET name = $1, day = $2, type = $3, format = $4, record = $5, placing = $6 WHERE id = $7`, [...vals, v.id]), v.id)
      : (await x(`INSERT INTO ${T("events")} (name, day, type, format, record, placing) VALUES ($1, $2, $3, $4, $5, $6)`, vals)).lastId;
    changed();
    return id;
  }
  async function deleteMatch(id) {
    await x(`DELETE FROM ${T("games")} WHERE match_id = $1`, [id]);
    await x(`DELETE FROM ${T("matches")} WHERE id = $1`, [id]);
    changed();
  }

  // ================= Matches =================
  const MF = { result: "", open: null, max: 100 };
  $("m-res").replaceWith(Object.assign(h("div", { class: "seg", id: "m-res", role: "group", "aria-label": "Result" }, [["", "All"], ["win", "Won"], ["loss", "Lost"]].map(([v, t]) => h("button", { "data-v": v, "aria-pressed": String(!v), onclick: () => { MF.result = v; pressed($("m-res"), v, "data-v"); drawMatches().catch(fail); } }, t)))));
  async function drawMatches() {
    const { when, score, head, button } = window.tcgParts;
    const ds = await decks();
    const keepDeck = $("m-deck").value;
    fill($("m-deck"), option("", "Every deck"), ds.filter((d) => !G || d.game === G).map((d) => option(d.id, d.name, String(d.id) === keepDeck)));
    const { matches, games } = await loadAll(G);
    const byMatch = new Map();
    for (const g of games) (byMatch.get(g.match_id) || byMatch.set(g.match_id, []).get(g.match_id)).push(g);
    const deckName = new Map(ds.map((d) => [d.id, d.name]));
    const vs = new Map((await all(`SELECT id, label FROM ${T("versions")} ORDER BY id`)).map((v) => [v.id, v.label]));
    const events = new Map((await all(`SELECT id, name FROM ${T("events")} ORDER BY id`)).map((e) => [e.id, e.name]));
    // Every word has to be somewhere: in the match, its event, or a game's note or tags. A game whose note has one shows it.
    const words = $("m-q").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const said = (g) => `${g.notes} ${g.tags}`.toLowerCase();
    const textOf = (m) => `${m.opp} ${m.opp_name} ${m.notes} ${m.tags} ${m.format} ${deckName.get(m.deck_id) || ""} ${vs.get(m.version_id) || ""} ${events.get(m.event_id) || ""} ${(byMatch.get(m.id) || []).map(said).join(" ")}`.toLowerCase();
    const rows = matches.filter((m) => (!$("m-deck").value || String(m.deck_id) === $("m-deck").value) && (!MF.result || m.result === MF.result) && words.every((w) => textOf(m).includes(w)));
    const record = (ms) => { const w = ms.filter((m) => m.result === "win").length; const l = ms.filter((m) => m.result === "loss").length; const d = ms.filter((m) => m.result === "draw").length; return `${w}–${l}${d ? `–${d}` : ""}`; };
    $("m-count").textContent = `${rows.length} ${rows.length === 1 ? "match" : "matches"}${rows.length ? `, ${record(rows)}` : ""}`;
    const days = new Map();
    for (const m of rows.slice(0, MF.max)) (days.get(m.day) || days.set(m.day, []).get(m.day)).push(m);
    const row = (m) => {
      const gs = byMatch.get(m.id) || [];
      const hit = words.length && gs.some((g) => words.some((w) => said(g).includes(w)));
      const deck = [deckName.get(m.deck_id) || "No deck", vs.get(m.version_id)].filter(Boolean).join(" ");
      const lines = [...gs.map((g) => `Game ${g.n}: ${g.went ? `went ${g.went}, ` : ""}${{ win: "won", loss: "lost", draw: "drew" }[g.result] || "no result"}${[g.notes, g.tags].filter(Boolean).map((t) => `. ${t}`).join("")}`),
        m.roll ? `Die roll ${m.roll}${m.chose ? `, chose to go ${m.chose}` : ""}` : "", [m.notes, m.tags].filter(Boolean).join(". "), m.flag ? `Check this one: ${m.flag}` : ""].filter(Boolean);
      return h("details", { class: "mtd", open: hit || MF.open === m.id || null, ontoggle: (e) => { if (e.target.open) MF.open = m.id; } },
        h("summary", { class: "mt" }, score(m), h("span", {}, h("b", {}, m.opp || "Unknown"), m.opp_name ? ` ${m.opp_name}` : "", h("br"), h("span", { class: "muted text-sm" }, `${deck}${m.done ? "" : ", not finished"}${m.flag ? ", to check" : ""}`)), h("span", { class: "muted text-sm r mt-ev" }, events.get(m.event_id) || "")),
        h("div", { class: "gm" }, lines.map((t) => h("p", {}, t)), h("div", { class: "row" }, m.done ? null : button("Finish it", () => window.tcgLog.open({ matchId: m.id }), "btn-sm"), button("Edit", () => editMatch(m.id), "btn-sm"))));
    };
    fill($("m-results"), [...days].map(([day, ms]) => h("section", {}, head(when(day), h("span", { class: "muted text-sm num" }, record(ms))), h("div", { class: "ml" }, ms.map(row)))),
      rows.length > MF.max ? button(`Show more (${rows.length - MF.max} older)`, () => { MF.max += 200; return drawMatches(); }) : null,
      rows.length ? null : h("p", { class: "muted" }, matches.length ? "No matches fit. Clear the search or pick All." : "No matches yet. Press Log a match when you play one."));
  }
  $("m-q").addEventListener("input", () => { MF.max = 100; drawMatches().catch(fail); });
  $("m-deck").onchange = () => drawMatches().catch(fail);
  $("m-export").onclick = safe(async () => {
    const { matches, games } = await loadAll(G);
    const ds = new Map((await decks()).map((d) => [d.id, d]));
    const vs = new Map((await all(`SELECT id, label FROM ${T("versions")} ORDER BY id`)).map((v) => [v.id, v.label]));
    const rows = matches.map((m) => {
      const gs = games.filter((g) => g.match_id === m.id);
      const gcell = (n) => { const g = gs.find((y) => y.n === n); return g ? `${g.went === "first" ? "1st" : g.went === "second" ? "2nd" : ""} ${L.resultWord(g.result)}${g.notes ? ` ${g.notes}` : ""}`.trim() : ""; };
      return { Date: m.day, Game: L.GAMES[m.game], Deck: (ds.get(m.deck_id) || {}).name || "", "Deck variation": vs.get(m.version_id) || "", Opponent: m.opp, "Win/Loss": L.resultWord(m.result),
        "Match Record": m.done ? `${L.resultWord(m.result)} ${m.score}` : "", "Die Roll": m.roll === "won" ? "Win" : m.roll === "lost" ? "Loss" : "", "G1 Notes": gcell(1), "G2 Notes": gcell(2), "G3 Notes": gcell(3), Tags: m.tags, Notes: m.notes };
    });
    await platform.files.save("tcg-matches.csv", csv.stringify(rows));
  });

  /** Edit any match and its games; the result is worked out again from the games. */
  async function editMatch(id) {
    const m = (await q(`SELECT * FROM ${T("matches")} WHERE id = $1`, [id]))[0];
    if (!m) return;
    const games = await q(`SELECT * FROM ${T("games")} WHERE match_id = $1 ORDER BY n`, [id]);
    const vsOfDeck = m.deck_id ? await versions(m.deck_id) : [];
    const day = h("input", { class: "input input-sm w-sm", type: "date", value: m.day });
    const opp = h("input", { class: "input input-sm w-md", value: m.opp });
    const oppName = h("input", { class: "input input-sm w-sm", value: m.opp_name });
    const version = h("select", { class: "select select-sm w-sm" }, option("", "No version"), vsOfDeck.map((v) => option(v.id, v.label, v.id === m.version_id)));
    const events = await q(`SELECT id, name, day FROM ${T("events")} ORDER BY day DESC, id DESC LIMIT 200`);
    const event = h("select", { class: "select select-sm w-md" }, option("", "No event"), events.map((e) => option(e.id, `${e.name}${e.day ? `, ${e.day}` : ""}`, e.id === m.event_id)));
    const bo = h("select", { class: "select select-sm w-sm" }, option(1, "Bo1", m.best_of === 1), option(3, "Bo3", m.best_of === 3));
    const roll = h("select", { class: "select select-sm w-sm" }, option("", "—"), option("won", "Won", m.roll === "won"), option("lost", "Lost", m.roll === "lost"));
    const chose = h("select", { class: "select select-sm w-sm" }, option("", "—"), option("first", "First", m.chose === "first"), option("second", "Second", m.chose === "second"));
    const notes = h("input", { class: "input input-sm w-full", value: m.notes });
    const tags = h("input", { class: "input input-sm w-md", value: m.tags, placeholder: "comma, separated" });
    const rows = games.map((g) => ({ g, went: h("select", { class: "select select-sm", "aria-label": `Game ${g.n}: you went` }, option("first", "1st", g.went === "first"), option("second", "2nd", g.went === "second"), option("", "?", !g.went)),
      result: h("select", { class: "select select-sm", "aria-label": `Game ${g.n}: result` }, option("win", "Win", g.result === "win"), option("loss", "Loss", g.result === "loss"), option("draw", "Draw", g.result === "draw")),
      notes: h("input", { class: "input input-sm er-notes", value: g.notes, placeholder: "Notes", "aria-label": `Game ${g.n}: notes` }), tags: h("input", { class: "input input-sm er-tags", value: g.tags, placeholder: "Tags", "aria-label": `Game ${g.n}: tags` }), del: h("input", { type: "checkbox", class: "checkbox checkbox-xs" }) }));
    const r = await openDlg(`Match, ${window.tcgParts.when(m.day)}`,
      h("div", { class: "row" }, field("Date", day), field("Opponent's deck", opp), field("Opponent", oppName), field("Version", version), field("Best of", bo), field("Die roll", roll), field("Chose", chose), field("Event", event)),
      h("div", { class: "flex-col gap-2" }, rows.map((x2) => h("div", { class: "er" }, h("b", {}, `Game ${x2.g.n}`), x2.went, x2.result, x2.notes, x2.tags, h("label", { class: "row-tight text-xs" }, x2.del, "delete")))),
      h("div", { class: "row" }, field("Match notes", notes), field("Tags", tags)),
      m.flag ? h("p", { class: "short text-xs" }, m.flag) : null,
      h("div", { class: "row" }, h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("delete") }, "Delete match"), h("span", { class: "spacer" }),
        h("button", { class: "btn btn-sm", onclick: () => closeDlg("add") }, "Add a game"), h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("save") }, "Save")));
    if (!r) return;
    if (r === "delete") {
      if (await confirmBox("Delete this match?", `${m.opp}, ${m.day}. Its games go too.`, "Delete")) await deleteMatch(id);
    } else {
      await x(`UPDATE ${T("matches")} SET day = $1, opp = $2, opp_name = $3, version_id = $4, best_of = $5, roll = $6, chose = $7, notes = $8, tags = $9, event_id = $10, flag = '' WHERE id = $11`,
        [day.value, opp.value.trim(), oppName.value.trim(), version.value ? Number(version.value) : null, Number(bo.value), roll.value, chose.value, notes.value.trim(), tags.value.trim(), event.value ? Number(event.value) : null, id]);
      let n = 0;
      for (const x2 of rows) {
        if (x2.del.checked) { await x(`DELETE FROM ${T("games")} WHERE id = $1`, [x2.g.id]); continue; }
        n++;
        await x(`UPDATE ${T("games")} SET n = $1, went = $2, result = $3, notes = $4, tags = $5 WHERE id = $6`, [-(n), x2.went.value, x2.result.value, x2.notes.value.trim(), x2.tags.value.trim(), x2.g.id]);
      }
      // Renumber 1..n (negative first, so the unique (match_id, n) never clashes on the way).
      await x(`UPDATE ${T("games")} SET n = -n WHERE match_id = $1 AND n < 0`, [id]);
      if (r === "add") await x(`INSERT INTO ${T("games")} (match_id, n, went, result) VALUES ($1, $2, '', 'win')`, [id, n + 1]);
      await settle(id);
      if (r === "add") return editMatch(id);
    }
    changed();
    redraw();
  }

  // ================= Decks =================
  // A deck's page is builder.js (window.tcgDecks); here are the dialogs it opens.
  const D = { id: null, versionId: null, part: "cards", eventId: null }; // the open deck, its version, the part of its page, and the open event
  /** Make a deck and open it. forGame: the game picked beforehand; list: then ask for a list to import. */
  async function newDeck({ forGame, list } = {}) {
    const name = h("input", { class: "input input-sm w-md", placeholder: "e.g. Snake-Eye Fire King" });
    const game = h("select", { class: "select select-sm w-sm" }, Object.entries(L.GAMES).map(([v, t]) => option(v, t, v === (forGame || G || "yugioh"))));
    const format = h("select", { class: "select select-sm w-sm" });
    const arch = h("input", { class: "input input-sm w-md", placeholder: "Archetype (optional)" });
    const syncF = () => fill(format, L.FORMATS[game.value].map((f) => option(f, f)), option("custom", "Custom…"));
    game.onchange = syncF;
    syncF();
    setTimeout(() => name.focus(), 0);
    const r = await openDlg("New deck", h("div", { class: "row" }, field("Name", name), field("Game", game), field("Format", format)), field("Archetype", arch),
      h("div", { class: "row" }, list ? null : h("button", { class: "lk", onclick: () => closeDlg("winning") }, "Start from a winning list"), h("span", { class: "spacer" }), h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(true) }, "Create")));
    if (r === "winning") return window.tcgMeta.open(game.value);
    if (!r || !name.value.trim()) return;
    let f = format.value;
    if (f === "custom") f = (await ask("Custom format", "Format name")) || "";
    const id = await addDeck({ name: name.value.trim(), game: game.value, format: f, archetype: arch.value.trim() });
    await openDeck(id);
    if (list) await newVersion((await q(`SELECT * FROM ${T("decks")} WHERE id = $1`, [id]))[0], []);
  }

  /** Paste a list or open a file; it becomes a new version (with what changed). */
  async function newVersion(d, current) {
    const text = h("textarea", { class: "textarea w-full", rows: "12", placeholder: d.game === "yugioh" ? "Paste a .ydk file, or lines like \"3 Ash Blossom & Joyous Spring\" under Main Deck: / Extra Deck: / Side Deck:"
      : d.game === "swu" ? "Paste a swudb.com deck (Export → JSON), or text:\nLeader\n1 Darth Vader, Dark Lord of the Sith\nBase\n1 SOR 029\nDeck\n3 SOR 087\n3 | Admiral Piett | Commanding the Armada\nSideboard\n…"
      : "Paste from Pokémon TCG Live or Limitless:\nPokémon: 12\n4 Dragapult ex TWM 130\n…" });
    if (current.length) text.value = d.game === "pokemon" ? L.toPtcgl(current) : L.toText(current, d.game);
    const note = h("input", { class: "input input-sm w-lg", placeholder: "What changed (optional)" });
    const label = h("input", { class: "input input-sm w-sm", placeholder: "Label (optional)" });
    const open = h("button", { class: "btn btn-sm", onclick: safe(async () => {
      const [f] = await platform.files.open({ accept: [".ydk", ".txt", ".csv", ".json"] });
      if (f) text.value = f.text;
    }) }, "Open a file…");
    const r = await openDlg(`${d.name}: import a list`, h("div", { class: "row" }, open, h("span", { class: "muted text-xs" }, d.game === "swu" ? "swudb.com deck JSON (also Karabast, Melee) or text" : ".ydk (EDOPro, Omega, YGOPRODeck) or text (TCG Live, Limitless)")), text,
      h("div", { class: "row" }, field("Change", note), field("Label", label)), h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(true) }, "Save version")));
    if (!r) return;
    const parsed = L.parseAny(text.value, d.game);
    if (!parsed.list.length) return platform.notify("No cards found in that list.", "warning");
    let list = parsed.list;
    if (d.game === "yugioh") list = await ygoNames(list);
    if (d.game === "swu") list = await swuNames(list);
    D.versionId = await addVersion(d.id, list, note.value.trim(), label.value.trim());
    if (parsed.bad.length) platform.notify(`${parsed.bad.length} ${parsed.bad.length === 1 ? "line" : "lines"} not understood: ${parsed.bad.slice(0, 3).join("; ")}`, "warning");
    await window.tcgDecks.draw();
  }
  /** Export a version: .ydk, TCG Live text, or plain text. */
  async function exportList(d, v) {
    const list = listOf(v);
    const safeName = `${d.name} ${v.label}`.replace(/[^A-Za-z0-9 _.-]+/g, "").trim() || "deck";
    const choices = d.game === "yugioh"
      ? [["ydk", "A .ydk file (EDOPro, Omega, YGOPRODeck)"], ["text", "Text (names)"]]
      : d.game === "swu" ? [["swujson", "swudb.com deck JSON (also Karabast, Melee)"], ["text", "Text (names)"]]
      : [["ptcgl", "Pokémon TCG Live / Limitless text"], ["text", "Text (names)"]];
    const how = h("select", { class: "select select-sm w-lg" }, choices.map(([a, b]) => option(a, b)));
    const r = await openDlg(`Export ${d.name} (${v.label})`, field("As", how), h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(how.value) }, "Save file")));
    if (!r) return;
    if (r === "ydk") {
      const filled = await ygoNames(list);
      if (filled.some((c) => !c.passcode)) return platform.notify("Some cards have no passcode, so a .ydk can't hold them. Re-import the list as .ydk or with exact names.", "warning");
      await platform.files.save(`${safeName}.ydk`, L.toYdk(filled));
    } else if (r === "swujson") {
      const filled = await swuNames(list);
      if (filled.some((c) => !c.set || !c.number)) return platform.notify("Some cards have no set and number, so the JSON can't hold them. Re-import the list as JSON or with exact names.", "warning");
      await platform.files.save(`${safeName}.json`, L.toSwuJson(filled, d.name));
    } else if (r === "ptcgl") await platform.files.save(`${safeName}.txt`, L.toPtcgl(list));
    else await platform.files.save(`${safeName}.txt`, L.toText(list, d.game));
  }

  // ---------- Yu-Gi-Oh card names (YGOPRODeck) ----------
  async function ygoApi(path, ttl) {
    const r = await platform.net.fetch("https://db.ygoprodeck.com/api/v7" + path, { as: "json", cacheTtl: ttl || 86400 });
    if (r.status === 400) return { data: [] };
    if (!r.ok) throw new Error(`YGOPRODeck ${r.status}`);
    return r.body;
  }
  /** Fill passcodes for named cards and names for passcodes (40 per request). */
  async function ygoNames(list) {
    const out = list.map((c) => Object.assign({}, c));
    const needName = [...new Set(out.filter((c) => c.passcode && !c.name).map((c) => c.passcode))];
    for (let i = 0; i < needName.length; i += 40) {
      const j = await ygoApi(`/cardinfo.php?id=${needName.slice(i, i + 40).join(",")}`);
      const by = new Map((j.data || []).map((c) => [c.id, c.name]));
      for (const c of out) if (!c.name && by.get(c.passcode)) c.name = by.get(c.passcode);
    }
    const needPass = [...new Set(out.filter((c) => !c.passcode && c.name).map((c) => c.name))];
    for (let i = 0; i < needPass.length; i += 20) {
      const j = await ygoApi(`/cardinfo.php?name=${needPass.slice(i, i + 20).map(encodeURIComponent).join("|")}`);
      const by = new Map((j.data || []).map((c) => [c.name.toLowerCase(), c.id]));
      for (const c of out) if (!c.passcode && by.get(c.name.toLowerCase())) c.passcode = by.get(c.name.toLowerCase());
    }
    return out;
  }

  // ---------- Star Wars Unlimited card names (the list that comes with the site) ----------
  /** Names for cards given by set + number, and set + number for cards given by name. */
  async function swuNames(list) {
    if (list.every((c) => c.name && c.set && c.number)) return list;
    const { find } = await window.tcgCards.load("swu");
    return list.map((c) => {
      const hit = c.name && c.set ? null : find(c);
      return hit ? { ...c, name: hit.name, ...(c.set ? {} : { set: hit.set, number: hit.number }) } : { ...c };
    });
  }

  /** Side plans for this version: per opponent, cards in and out. Shown before game 2. */
  async function sidePlans(d, v) {
    const plans = await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1 ORDER BY opp LIMIT 200`, [v.id]);
    const opps = await opponents(d.game);
    const opp = h("input", { class: "input input-sm w-md", list: "sp-opps", placeholder: "Opponent's deck" });
    const cin = h("input", { class: "input input-sm w-lg", placeholder: "In: 2 Droll & Lock Bird, 1 Cosmic Cyclone" });
    const cout = h("input", { class: "input input-sm w-lg", placeholder: "Out: 2 Pot of Prosperity" });
    const note = h("input", { class: "input input-sm w-lg", placeholder: "Note" });
    const r = await openDlg(`Side plans · ${d.name} (${v.label})`, h("datalist", { id: "sp-opps" }, opps.map((o) => h("option", { value: o }))),
      plans.length ? table(["Against", "In", "Out", "Note", ""], plans.map((p) => [p.opp, p.cards_in, p.cards_out, p.note, h("button", { class: "btn btn-xs btn-ghost", onclick: (e) => { e.stopPropagation(); closeDlg({ del: p.id }); } }, "Delete")]),
        (i) => { opp.value = plans[i].opp; cin.value = plans[i].cards_in; cout.value = plans[i].cards_out; note.value = plans[i].note; }) : h("p", { class: "muted" }, "No side plans yet."),
      h("div", { class: "flex-col gap-2" }, field("Against", opp), field("Side in", cin), field("Side out", cout), field("Note", note)),
      h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg({ save: true }) }, "Save plan")));
    if (!r) return;
    if (r.del) await x(`DELETE FROM ${T("side_plans")} WHERE id = $1`, [r.del]);
    else if (opp.value.trim()) await x(`INSERT INTO ${T("side_plans")} (version_id, opp, cards_in, cards_out, note) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (version_id, opp) DO UPDATE SET cards_in = excluded.cards_in, cards_out = excluded.cards_out, note = excluded.note`,
      [v.id, opp.value.trim(), cin.value.trim(), cout.value.trim(), note.value.trim()]);
    changed();
    return sidePlans(d, v);
  }

  // ================= Import (the old testing sheet) =================
  async function drawImport() {
    const ds = (await decks()).filter((d) => !G || d.game === G);
    const keep = $("i-deck").value;
    fill($("i-deck"), option("", "Import into which deck?"), ds.map((d) => option(d.id, `${d.name} · ${L.GAMES[d.game]}`, String(d.id) === keep)), option("new", "A new deck…"));
  }
  $("i-open").onclick = safe(async () => {
    if (!$("i-deck").value) return platform.notify("Pick the deck these matches are for.", "info");
    const [f] = await platform.files.open({ accept: [".csv"] });
    if (!f) return;
    const { rows } = csv.parse(f.text);
    const parsed = rows.map((r) => L.sheetRow(r)).filter(Boolean);
    const flagged = parsed.filter((p) => p.flag);
    const go = h("button", { class: "btn btn-primary" }, `Import ${parsed.length} matches`);
    fill($("i-preview"),
      h("p", {}, `${parsed.length} matches found (${rows.length - parsed.length} empty rows skipped). ${flagged.length ? `${flagged.length} don't add up and are flagged for you to check.` : ""}`),
      h("div", { class: "tbl-wrap" }, table(["Date", "Version", "Opponent", "Roll", "Result", "Games", "Check"], parsed.map((p) => [p.day, p.version, p.opp, p.roll, `${L.resultWord(p.result)} ${p.score}`,
        p.games.map((g) => `${g.went === "first" ? "1st" : g.went === "second" ? "2nd" : "?"} ${L.resultWord(g.result)}`).join(" · "), p.flag ? h("span", { class: "short" }, p.flag) : ""]))),
      h("div", { class: "row" }, go));
    go.onclick = safe(async () => {
      go.disabled = true;
      let deckId = $("i-deck").value;
      if (deckId === "new") {
        const name = await ask("New deck", "Deck name");
        if (!name) return (go.disabled = false);
        const said = String((await ask("New deck", "Game: pokemon, yugioh or swu", G || "yugioh")) || "").toLowerCase();
        const game = said === "pokemon" ? "pokemon" : said === "swu" ? "swu" : "yugioh";
        deckId = await addDeck({ name, game, format: L.FORMATS[game][0] });
      }
      const d = (await q(`SELECT * FROM ${T("decks")} WHERE id = $1`, [Number(deckId)]))[0];
      const vByLabel = new Map((await versions(d.id)).map((v) => [v.label.toLowerCase(), v.id]));
      for (const p of parsed) {
        let vid = null;
        if (p.version) {
          vid = vByLabel.get(p.version.toLowerCase());
          if (!vid) { vid = await addVersion(d.id, [], "From the testing sheet", p.version); vByLabel.set(p.version.toLowerCase(), vid); }
        }
        const r = await x(`INSERT INTO ${T("matches")} (day, game, format, deck_id, version_id, opp, roll, chose, best_of, result, score, done, flag, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $13)`,
          [p.day || today(), d.game, d.format, d.id, vid, p.opp, p.roll, p.chose, p.bestOf, p.result, p.score, p.flag, Date.now()]);
        for (let i = 0; i < p.games.length; i++) await x(`INSERT INTO ${T("games")} (match_id, n, went, result, notes) VALUES ($1, $2, $3, $4, $5)`, [r.lastId, i + 1, p.games[i].went, p.games[i].result, p.games[i].note]);
      }
      changed();
      platform.notify(`${parsed.length} matches imported into ${d.name}.`, "success");
      fill($("i-preview"), h("p", {}, `Done: ${parsed.length} matches in ${d.name}.`));
    });
  });

  // Helpers for the other files.
  window.tcgUI = Object.freeze({ h, fill, option, field, fail, safe, openDlg, closeDlg, confirmBox, choice, table, decks, versions, listOf, loadAll, ygoApi, ygoNames, swuNames, game: () => G, setGame,
    ask, q, x, T, changed, D, today, refresh, redraw, addDeck, addVersion, newDeck, newVersion, exportList, sidePlans, showTab, openDeck, openEvent, settle, eventDialog, editMatch, deleteMatch, opponents, tagsAll, all });

  /** Data came in from another device: show it, unless that would take something half-typed away. */
  function refresh() {
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    if (!document.querySelector("dialog[open]") && !typing) redraw();
  }

  // A More menu closes when you pick something in it or click anywhere else.
  document.addEventListener("click", (e) => {
    for (const m of document.querySelectorAll("details.dropdown[open]")) if (!m.contains(e.target) || e.target.closest(".more-menu button")) m.open = false;
  });

  // ================= start =================
  addEventListener("DOMContentLoaded", () => (async () => {
    drawFlip();
    G = (await platform.settings.get("game")) || "";
    pressed($("game-pick"), G, "data-game");
    await follow();
  })().catch(fail));
})();
