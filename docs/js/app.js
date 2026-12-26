// TCG tracker: main page. Uses window.platform, platformKit (csv, charts) and tcgLogic (logic.js).
// Matches and games for Pokémon, Yu-Gi-Oh and Star Wars Unlimited, deck lists with versions and files, stats, and the
// link to the two collection modules (what you own, and building a deck from your copies).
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
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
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
  dlg.addEventListener("close", () => { if (dlgResolve) closeDlg(null); });
  // Click outside to close. Module frames are sandboxed without allow-forms, so daisyUI's
  // <form method="dialog"> backdrop does nothing here. The press must start and end outside.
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

  // ---------- game filter (All / Pokémon / Yu-Gi-Oh / Star Wars Unlimited) ----------
  let G = "";
  $("game-pick").onclick = (e) => {
    const b = e.target.closest("[data-game]");
    if (!b) return;
    G = b.dataset.game;
    D.asked = null;
    pressed($("game-pick"), G, "data-game");
    platform.settings.set("game", G);
    showTab(tab);
  };

  // ---------- tabs ----------
  const VIEWS = ["log", "matches", "stats", "decks", "tools", "data"];
  let tab = "log";
  function showTab(t) {
    tab = t;
    document.querySelector("main").classList.toggle("decks", t === "decks"); // the deck builder fills the window
    for (const v of VIEWS) $("view-" + v).classList.toggle("hidden", v !== t);
    for (const b of $("tabs").children) b.classList.toggle("tab-active", b.dataset.tab === t);
    ({ log: drawLog, matches: drawMatches, stats: drawStats, decks: () => window.tcgDecks.draw(), tools: () => window.tcgLab.draw(), data: async () => { await drawImport(); await window.tcgSync.draw(); } })[t]().catch(fail);
  }
  $("tabs").onclick = (e) => { const t = e.target.closest("[data-tab]"); if (t) showTab(t.dataset.tab); };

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
  /** Events panel on the Log tab: what's coming (with a deck check) and the last few. */
  async function drawEvents() {
    const soon = await q(`SELECT * FROM ${T("events")} WHERE day >= $1 ORDER BY day LIMIT 10`, [today()]);
    const past = await q(`SELECT e.*, (SELECT COUNT(*) FROM ${T("matches")} m WHERE m.event_id = e.id AND m.result = 'win') AS w, (SELECT COUNT(*) FROM ${T("matches")} m WHERE m.event_id = e.id AND m.result = 'loss') AS l FROM ${T("events")} e WHERE e.day < $1 ORDER BY e.day DESC LIMIT 5`, [today()]);
    const days = (d) => Math.round((new Date(d + "T00:00") - new Date(today() + "T00:00")) / 86400000);
    const when = (d) => { const n = days(d); return !d ? "" : n === 0 ? "today" : n === 1 ? "tomorrow" : n > 1 ? `in ${n} days` : d; };
    const row = (e, ...btns) => h("div", { class: "row" }, h("b", {}, e.name), h("span", { class: "muted text-xs" }, [when(e.day), e.type, e.format, e.record || (e.w || e.l ? `${e.w}-${e.l}` : ""), e.placing].filter(Boolean).join(" · ")),
      h("span", { class: "spacer" }), ...btns, h("button", { class: "btn btn-xs btn-ghost", onclick: safe(async () => { await eventDialog(e); drawLog(); }) }, "Edit"));
    fill($("log-events"), h("div", { class: "row" }, h("h3", {}, "Events"), h("span", { class: "spacer" }), h("button", { class: "btn btn-sm", onclick: safe(async () => { if (await eventDialog()) drawLog(); }) }, "New event")),
      soon.map((e) => row(e, null, e.day === today() ? h("button", { class: "btn btn-xs", onclick: () => { LOG.eventId = e.id; LOG.matchId = null; drawLog(); } }, "Log a match") : null)),
      past.length ? h("p", { class: "muted text-xs" }, "Recent") : null, past.map((e) => row(e, h("button", { class: "btn btn-xs", onclick: () => { LOG.eventId = e.id; LOG.matchId = null; drawLog(); } }, "Log a match"))),
      !soon.length && !past.length ? h("p", { class: "muted" }, "Add a tournament to keep its matches together.") : null);
  }
  // ================= Log =================
  // A match is saved as soon as it starts, so it can be finished later. Each game result saves at
  // once; the match closes itself at the needed wins.
  const LOG = { matchId: null, eventId: null };
  async function drawLog() {
    drawEvents().catch(fail);
    if (LOG.matchId) return drawMatchInProgress();
    const ds = (await decks()).filter((d) => d.active && (!G || d.game === G));
    const last = (await platform.settings.get("lastLog")) || {};
    const panel = $("log-panel");
    if (!ds.length) {
      fill(panel, h("h3", {}, "Log a match"), h("p", { class: "muted" }, "Make a deck first: the Decks tab, then New. A deck can start without a list."),
        h("div", { class: "row" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => { showTab("decks"); setTimeout(() => $("d-new").click(), 50); } }, "Make a deck")));
      return drawOpen();
    }
    const deck = h("select", { class: "select select-sm w-md" }, ds.map((d) => option(d.id, `${d.name} · ${L.GAMES[d.game]}`, d.id === last.deck_id)));
    const version = h("select", { class: "select select-sm w-sm" });
    const format = h("select", { class: "select select-sm w-sm" });
    const day = h("input", { class: "input input-sm w-sm", type: "date", value: today() });
    const bo = { v: Number(last.best_of) || 3 };
    const boPick = choice([["1", "Bo1"], ["3", "Bo3"]], String(bo.v), (v) => (bo.v = Number(v)));
    const events = await q(`SELECT * FROM ${T("events")} ORDER BY day DESC, id DESC LIMIT 50`);
    const event = h("select", { class: "select select-sm w-md" }, option("", "No event (testing)"), events.map((e) => option(e.id, `${e.name}${e.day ? ` · ${e.day}` : ""}`, LOG.eventId ? e.id === LOG.eventId : e.day === today())), option("new", "New event…"));
    const chosen = events.find((e) => e.id === LOG.eventId);
    if (chosen && chosen.day) day.value = chosen.day;
    const listId = "opp-list";
    const opp = h("input", { class: "input input-sm w-md", list: listId, placeholder: "Opponent's deck, e.g. Snake-Eye", "aria-label": "Opponent" });
    const oppName = h("input", { class: "input input-sm w-sm", placeholder: "Name (optional)", "aria-label": "Opponent's name" });
    const oppList = h("datalist", { id: listId });
    const roll = { v: "" };
    const chose = { v: "" };
    const rollPick = choice([["won", "Won", "W"], ["lost", "Lost", "L"]], "", (v) => { roll.v = v; chosePick.classList.toggle("hidden", v !== "won"); if (v === "won" && !chose.v) (chose.v = "first"), pressed(chosePick, "first", "data-v"); });
    const chosePick = choice([["first", "Go first", "1"], ["second", "Go second", "2"]], "", (v) => (chose.v = v));
    chosePick.classList.add("hidden");
    const start = h("button", { class: "btn btn-sm btn-primary" }, "Start match");
    const syncDeck = safe(async () => {
      const d = ds.find((y) => y.id === Number(deck.value));
      const vs = await versions(d.id);
      fill(version, option("", "No version"), vs.map((v) => option(v.id, v.label, last.deck_id === d.id ? v.id === last.version_id : v === vs[vs.length - 1])));
      if (!vs.length) version.value = "";
      fill(format, [...L.FORMATS[d.game], ...(d.format && !L.FORMATS[d.game].includes(d.format) ? [d.format] : [])].map((f) => option(f, f, f === (d.format || L.FORMATS[d.game][0]))));
      fill(oppList, (await opponents(d.game)).map((o) => h("option", { value: o })));
    });
    deck.onchange = syncDeck;
    await syncDeck();
    opp.addEventListener("keydown", (e) => { if (e.key === "Enter" && opp.value.trim()) { e.preventDefault(); opp.blur(); } });
    start.onclick = safe(async () => {
      const d = ds.find((y) => y.id === Number(deck.value));
      if (!opp.value.trim()) return platform.notify("Type the opponent's deck first.", "info"), opp.focus();
      let eventId = event.value === "" ? null : Number(event.value);
      if (event.value === "new") {
        eventId = await eventDialog();
        if (!eventId) return;
      }
      LOG.eventId = eventId;
      const r = await x(`INSERT INTO ${T("matches")} (day, game, format, deck_id, version_id, event_id, opp, opp_name, roll, chose, best_of, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [day.value || today(), d.game, format.value, d.id, version.value ? Number(version.value) : null, eventId, opp.value.trim(), oppName.value.trim(), roll.v, roll.v === "won" ? chose.v : "", bo.v, Date.now()]);
      await platform.settings.set("lastLog", { deck_id: d.id, version_id: version.value ? Number(version.value) : null, best_of: bo.v });
      LOG.matchId = r.lastId;
      changed();
      drawLog();
    });
    LOG.keys = (e) => {
      if (e.target.closest("input, textarea, select")) return;
      const k = e.key.toLowerCase();
      if (k === "w" || k === "l") rollPick.querySelector(`[data-v="${k === "w" ? "won" : "lost"}"]`).click();
      else if ((k === "1" || k === "2") && roll.v === "won") chosePick.querySelector(`[data-v="${k === "1" ? "first" : "second"}"]`).click();
      else if (k === "enter") start.click();
    };
    fill(panel, h("h3", {}, "Log a match"), oppList,
      h("div", { class: "row" }, field("Deck", deck), field("Version", version), field("Format", format), field("Date", day), field("Best of", boPick)),
      h("div", { class: "row" }, field("Opponent's deck", opp), field("Opponent", oppName), field("Event", event)),
      h("div", { class: "row" }, field("Die roll", rollPick), field("You chose", chosePick), h("span", { class: "spacer" }), start),
      h("p", { class: "kbd-hint" }, "Keys: type the opponent and press Enter, then W / L for the die roll, 1 / 2 to go first or second, Enter to start."));
    if (!tcgData.coarse) setTimeout(() => opp.focus(), 0); // on a phone this would pop the keyboard up
    await drawOpen();
  }
  document.addEventListener("keydown", (e) => { if (tab === "log" && !dlg.open && LOG.keys) LOG.keys(e); });

  /** The match being logged: games so far and the next game's row. */
  async function drawMatchInProgress() {
    const m = (await q(`SELECT m.*, d.name AS deck, v.label AS version FROM ${T("matches")} m LEFT JOIN ${T("decks")} d ON d.id = m.deck_id LEFT JOIN ${T("versions")} v ON v.id = m.version_id WHERE m.id = $1`, [LOG.matchId]))[0];
    if (!m) { LOG.matchId = null; return drawLog(); }
    const games = await q(`SELECT * FROM ${T("games")} WHERE match_id = $1 ORDER BY n`, [m.id]);
    const state = L.matchState(games, m.best_of);
    const panel = $("log-panel");
    const head = h("div", { class: "row" }, h("h3", {}, `${m.deck || "Deck"}${m.version ? ` (${m.version})` : ""} vs ${m.opp}`), h("span", { class: "badge" }, `Bo${m.best_of}`),
      h("span", { class: "muted text-xs" }, `${m.day}${m.roll ? ` · die roll ${m.roll}${m.chose ? `, chose ${m.chose}` : ""}` : ""}`), h("span", { class: "spacer" }), h("b", {}, state.score));
    const played = games.map((g) => h("div", { class: "row text-xs" }, h("b", {}, `Game ${g.n}`), `${g.went || "?"}`, h("span", { class: g.result === "win" ? "ok" : g.result === "loss" ? "bad" : "" }, L.resultWord(g.result)), g.notes ? h("span", { class: "muted" }, g.notes) : null, g.tags ? h("span", { class: "muted" }, `[${g.tags}]`) : null));
    if (state.done) {
      fill(panel, head, ...played, h("div", { class: "row" }, h("b", { class: state.result === "win" ? "ok" : state.result === "loss" ? "bad" : "" }, `${L.resultWord(state.result)} ${state.score} against ${m.opp}`),
        h("span", { class: "spacer" }), h("button", { class: "btn btn-sm btn-primary", onclick: () => { LOG.matchId = null; drawLog(); } }, "Log another")));
      LOG.keys = (e) => { if (e.key === "Enter" && !e.target.closest("input, textarea")) { LOG.matchId = null; drawLog(); } };
      return drawOpen();
    }
    const n = games.length + 1;
    const went = { v: L.nextWent(games, m.roll, m.chose) };
    const wentPick = choice([["first", "Went first", "1"], ["second", "Went second", "2"]], went.v, (v) => (went.v = v));
    const notes = h("input", { class: "input input-sm w-lg", placeholder: "Notes for this game", "aria-label": "Notes" });
    const tags = new Set();
    const chips = h("div", { class: "row" }, (await tagsAll()).map((t) => h("button", { class: "chip", "aria-pressed": "false", onclick: (e) => { if (tags.has(t)) tags.delete(t); else tags.add(t); e.target.setAttribute("aria-pressed", String(tags.has(t))); } }, t)),
      h("button", { class: "chip", onclick: safe(async () => { const t = await ask("New tag", "Tag"); if (!t) return; await platform.settings.set("tags", [...((await platform.settings.get("tags")) || []), t]); drawLog(); }) }, "+ tag"));
    const save = safe(async (result) => {
      await x(`INSERT INTO ${T("games")} (match_id, n, went, result, notes, tags) VALUES ($1, $2, $3, $4, $5, $6)`, [m.id, n, went.v, result, notes.value.trim(), [...tags].join(", ")]);
      await settle(m.id);
      drawLog();
    });
    // Before game 2 (and 3): the side plan for this matchup, if there is one.
    let plan = null;
    if (n > 1 && m.version_id) plan = (await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1 AND LOWER(opp) = LOWER($2)`, [m.version_id, m.opp]))[0];
    fill(panel, head, ...played,
      plan ? h("div", { role: "alert", class: "alert alert-info alert-soft" }, h("div", {}, h("b", {}, `Side plan vs ${m.opp}: `), `In: ${plan.cards_in || "—"} · Out: ${plan.cards_out || "—"}${plan.note ? ` · ${plan.note}` : ""}`)) : null,
      h("div", { class: "game-row" },
        h("div", { class: "row" }, h("b", {}, `Game ${n}`), wentPick, h("span", { class: "spacer" }),
          h("button", { class: "btn btn-sm btn-success", onclick: () => save("win") }, "Win"), h("button", { class: "btn btn-sm btn-error", onclick: () => save("loss") }, "Loss"), h("button", { class: "btn btn-sm btn-ghost", onclick: () => save("draw") }, "Draw")),
        notes, chips),
      h("div", { class: "row" }, h("span", { class: "kbd-hint" }, "Keys: 1 / 2 went first or second, W / L / D for the result."), h("span", { class: "spacer" }),
        h("button", { class: "btn btn-xs btn-ghost", onclick: () => { LOG.matchId = null; drawLog(); } }, "Finish later"),
        h("button", { class: "btn btn-xs btn-ghost", onclick: safe(async () => { await editMatch(m.id); }) }, "Edit match")));
    LOG.keys = (e) => {
      if (e.target.closest("input, textarea, select")) return;
      const k = e.key.toLowerCase();
      if (k === "1" || k === "2") wentPick.querySelector(`[data-v="${k === "1" ? "first" : "second"}"]`).click();
      else if (k === "w") save("win");
      else if (k === "l") save("loss");
      else if (k === "d") save("draw");
    };
    await drawOpen();
  }
  /** Matches started but not finished. */
  async function drawOpen() {
    const open = await q(`SELECT m.*, d.name AS deck FROM ${T("matches")} m LEFT JOIN ${T("decks")} d ON d.id = m.deck_id WHERE m.done = 0 ${G ? "AND m.game = $1" : ""} ORDER BY m.id DESC LIMIT 20`, G ? [G] : []);
    const shown = open.filter((m) => m.id !== LOG.matchId);
    $("log-open").classList.toggle("hidden", !shown.length);
    fill($("log-open"), h("h3", {}, "Unfinished matches"), shown.map((m) => h("div", { class: "row" },
      h("span", {}, `${m.day} · ${m.deck || "?"} vs ${m.opp} · ${m.score || "0-0"}`), h("span", { class: "spacer" }),
      h("button", { class: "btn btn-xs", onclick: () => { LOG.matchId = m.id; drawLog(); } }, "Continue"),
      h("button", { class: "btn btn-xs btn-ghost", onclick: safe(async () => { if (await confirmBox("Delete this match?", `${m.deck || ""} vs ${m.opp}, ${m.day}.`, "Delete")) { await deleteMatch(m.id); drawLog(); } }) }, "Delete"))));
  }
  async function deleteMatch(id) {
    await x(`DELETE FROM ${T("games")} WHERE match_id = $1`, [id]);
    await x(`DELETE FROM ${T("matches")} WHERE id = $1`, [id]);
    changed();
  }

  // ================= Matches =================
  async function drawMatches() {
    const ds = await decks();
    const keepDeck = $("m-deck").value;
    fill($("m-deck"), option("", "Every deck"), ds.filter((d) => !G || d.game === G).map((d) => option(d.id, d.name, String(d.id) === keepDeck)));
    const { matches, games } = await loadAll(G);
    const term = $("m-q").value.trim().toLowerCase();
    const byMatch = new Map();
    for (const g of games) (byMatch.get(g.match_id) || byMatch.set(g.match_id, []).get(g.match_id)).push(g);
    const deckName = new Map(ds.map((d) => [d.id, d.name]));
    const vs = new Map((await all(`SELECT id, label FROM ${T("versions")} ORDER BY id`)).map((v) => [v.id, v.label]));
    const rows = matches.filter((m) => (!$("m-deck").value || String(m.deck_id) === $("m-deck").value)
      && (!term || `${m.opp} ${m.opp_name} ${m.notes} ${m.tags} ${(byMatch.get(m.id) || []).map((g) => g.notes + " " + g.tags).join(" ")}`.toLowerCase().includes(term)));
    $("m-count").textContent = `${rows.length} matches`;
    fill($("m-results"), h("div", { class: "tbl-wrap" }, table(["Date", "Deck", "Opponent", "Roll", "Result", "Games", "Flag"], rows.map((m) => [
      m.day, `${deckName.get(m.deck_id) || "—"}${m.version_id && vs.get(m.version_id) ? ` (${vs.get(m.version_id)})` : ""}`, m.opp + (m.opp_name ? ` · ${m.opp_name}` : ""),
      m.roll ? `${m.roll}${m.chose ? `, ${m.chose}` : ""}` : "",
      m.done ? h("b", { class: m.result === "win" ? "ok" : m.result === "loss" ? "bad" : "" }, `${L.resultWord(m.result)} ${m.score}`) : h("span", { class: "muted" }, "unfinished"),
      (byMatch.get(m.id) || []).map((g) => `${g.went === "first" ? "1st" : g.went === "second" ? "2nd" : "?"} ${L.resultWord(g.result)}`).join(" · "),
      m.flag ? h("span", { class: "short", title: m.flag }, "check") : "",
    ]), (i) => editMatch(rows[i].id))));
  }
  for (const id of ["m-q"]) $(id).addEventListener("input", () => drawMatches().catch(fail));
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
    const bo = h("select", { class: "select select-sm w-sm" }, option(1, "Bo1", m.best_of === 1), option(3, "Bo3", m.best_of === 3));
    const roll = h("select", { class: "select select-sm w-sm" }, option("", "—"), option("won", "Won", m.roll === "won"), option("lost", "Lost", m.roll === "lost"));
    const chose = h("select", { class: "select select-sm w-sm" }, option("", "—"), option("first", "First", m.chose === "first"), option("second", "Second", m.chose === "second"));
    const notes = h("input", { class: "input input-sm w-full", value: m.notes });
    const tags = h("input", { class: "input input-sm w-md", value: m.tags, placeholder: "comma, separated" });
    const rows = games.map((g) => ({ g, went: h("select", { class: "select select-xs" }, option("first", "1st", g.went === "first"), option("second", "2nd", g.went === "second"), option("", "?", !g.went)),
      result: h("select", { class: "select select-xs" }, option("win", "Win", g.result === "win"), option("loss", "Loss", g.result === "loss"), option("draw", "Draw", g.result === "draw")),
      notes: h("input", { class: "input input-xs w-lg", value: g.notes }), tags: h("input", { class: "input input-xs w-sm", value: g.tags }), del: h("input", { type: "checkbox", class: "checkbox checkbox-xs" }) }));
    const r = await openDlg(`Match on ${m.day}`,
      h("div", { class: "row" }, field("Date", day), field("Opponent's deck", opp), field("Opponent", oppName), field("Version", version), field("Best of", bo), field("Die roll", roll), field("Chose", chose)),
      h("div", { class: "flex-col gap-2" }, rows.map((x2) => h("div", { class: "row" }, h("b", {}, `G${x2.g.n}`), x2.went, x2.result, x2.notes, x2.tags, h("label", { class: "row-tight text-xs" }, x2.del, "delete")))),
      h("div", { class: "row" }, field("Match notes", notes), field("Tags", tags)),
      m.flag ? h("p", { class: "short text-xs" }, m.flag) : null,
      h("div", { class: "row" }, h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("delete") }, "Delete match"), h("span", { class: "spacer" }),
        h("button", { class: "btn btn-sm", onclick: () => closeDlg("add") }, "Add a game"), h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("save") }, "Save")));
    if (!r) return;
    if (r === "delete") {
      if (await confirmBox("Delete this match?", `${m.opp}, ${m.day}. Its games go too.`, "Delete")) await deleteMatch(id);
    } else {
      await x(`UPDATE ${T("matches")} SET day = $1, opp = $2, opp_name = $3, version_id = $4, best_of = $5, roll = $6, chose = $7, notes = $8, tags = $9, flag = '' WHERE id = $10`,
        [day.value, opp.value.trim(), oppName.value.trim(), version.value ? Number(version.value) : null, Number(bo.value), roll.value, chose.value, notes.value.trim(), tags.value.trim(), id]);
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
    if (tab === "matches") drawMatches(); else showTab(tab);
  }

  // ================= Stats =================
  const SF = { deck: "", version: "", format: "", from: "", to: "", etype: "" };
  async function drawStats() {
    const ds = (await decks()).filter((d) => !G || d.game === G);
    const vs = SF.deck ? await versions(Number(SF.deck)) : [];
    const sel = (key, opts, label) => {
      const s = h("select", { class: "select select-sm w-sm", "aria-label": label }, opts.map(([v, t]) => option(v, t, String(SF[key]) === String(v))));
      s.onchange = () => { SF[key] = s.value; if (key === "deck") SF.version = ""; drawStats().catch(fail); };
      return field(label, s);
    };
    const date = (key, label) => { const i = h("input", { class: "input input-sm w-sm", type: "date", value: SF[key] }); i.onchange = () => { SF[key] = i.value; drawStats().catch(fail); }; return field(label, i); };
    const formats = [...new Set(ds.flatMap((d) => [...L.FORMATS[d.game], d.format].filter(Boolean)))];
    fill($("s-filters"), sel("deck", [["", "Every deck"], ...ds.map((d) => [d.id, d.name])], "Deck"), sel("version", [["", "Every version"], ...vs.map((v) => [v.id, v.label])], "Version"),
      sel("format", [["", "Every format"], ...formats.map((f) => [f, f])], "Format"), date("from", "From"), date("to", "To"),
      sel("etype", [["", "Any event"], ["testing", "Testing"], ["locals", "Locals"], ["regional", "Regional"], ["online", "Online"]], "Event type"));
    let { matches, games } = await loadAll(G);
    const evType = new Map((await q(`SELECT id, type FROM ${T("events")} LIMIT 500`)).map((e) => [e.id, e.type]));
    matches = matches.filter((m) => (!SF.deck || String(m.deck_id) === SF.deck) && (!SF.version || String(m.version_id) === SF.version) && (!SF.format || m.format === SF.format)
      && (!SF.from || m.day >= SF.from) && (!SF.to || m.day <= SF.to) && (!SF.etype || (SF.etype === "testing" ? !m.event_id || evType.get(m.event_id) === "testing" : evType.get(m.event_id) === SF.etype)));
    const s = L.summary(matches, games);
    const card = (label, r, sub) => h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, label), h("b", {}, r && r.pct != null ? `${r.pct}%` : "—"), h("span", { class: "muted text-xs" }, r ? `${r.w} of ${r.n}${sub ? ` · ${sub}` : ""}` : ""));
    fill($("s-cards"), card("Matches won", s.matches), card("Games won", s.games), card("Going first", s.first, "games"), card("Going second", s.second, "games"),
      card("Game 1 (Bo3)", s.game1, "before siding"), card("Games 2–3 (Bo3)", s.game23, "after siding"), card("Won the die roll", s.rollWon, "matches"), card("Lost the die roll", s.rollLost, "matches"),
      card("Chose to go first", s.choseFirst, "of rolls won"));
    const min = Number($("s-min").value) || 5;
    const mu = L.matchups(matches, games, min).filter((r) => $("s-all").checked || !r.hidden);
    fill($("s-matchups"), mu.length ? table(["Opponent", "Matches", "Match win", "Game win", "Going first", "Going second"], mu.map((r) => [r.opp, r.matches.n, L.pctText(r.matches), L.pctText(r.games), L.pctText(r.first), L.pctText(r.second)]))
      : h("p", { class: "muted" }, `No matchup has ${min} games yet. Tick the box to see all.`));
    const tr = L.trend(matches, Number($("s-window").value) || 10);
    if (tr.length > 1) platformKit.charts.line($("s-trend"), [{ name: "Match win %", points: tr.map((p) => ({ x: p.i, y: p.pct })) }], { height: 160, label: "Rolling match win rate", format: (v) => `${Math.round(v)}%` });
    else fill($("s-trend"), h("p", { class: "muted" }, "A trend shows after two finished matches."));
    // Which version change helped: each version against the one before it, with what changed.
    const allV = await all(`SELECT v.*, d.name AS deck FROM ${T("versions")} v JOIN ${T("decks")} d ON d.id = v.deck_id ${G ? "WHERE d.game = $1" : ""} ORDER BY v.id`, G ? [G] : []);
    const deckOf = new Map(allV.map((v) => [v.deck_id, v.deck]));
    const steps = L.versionSteps(matches, games, allV);
    const delta = (d) => (d == null ? "" : h("b", { class: d > 0 ? "ok" : d < 0 ? "bad" : "" }, `${d > 0 ? "+" : ""}${d} pts`));
    const changeText = (s) => {
      const t = [s.note, s.changes.length ? s.changes.join(", ") : ""].filter(Boolean).join(": ");
      return s.prev ? (t || "no list change") : "first version";
    };
    fill($("s-versions"), steps.length ? table(["Version", "What changed", "Matches", "Match win", "Change", "Game win", "Change", "Going first", "Going second"], steps.map((s) => [
      `${deckOf.get(s.deck_id) || ""} · ${s.label}`, h("span", { class: "text-xs", title: s.changes.join("\n") }, changeText(s)), s.stats.matches.n,
      L.pctText(s.stats.matches), delta(s.matchDelta), L.pctText(s.stats.games), delta(s.gameDelta), L.pctText(s.stats.first), L.pctText(s.stats.second)]))
      : h("p", { class: "muted" }, "Log matches with a deck version to compare versions."));
    const tg = L.tagStats(matches, games);
    fill($("s-tags"), tg.length ? table(["Tag", "Matches", "Win rate when it happens"], tg.map((t) => [t.tag, t.count, L.pctText(t.win)])) : h("p", { class: "muted" }, "No tags yet."));
    await drawNotesSearch(matches, games);
  }
  async function drawNotesSearch(matches, games) {
    const term = $("s-notes").value.trim().toLowerCase();
    const against = $("s-notes-opp").value.trim().toLowerCase();
    if (!term) return fill($("s-notes-out"), h("p", { class: "muted text-xs" }, "Type a word to find it in every game's notes."));
    const byId = new Map(matches.map((m) => [m.id, m]));
    const hits = games.filter((g) => byId.has(g.match_id) && `${g.notes} ${g.tags}`.toLowerCase().includes(term) && (!against || byId.get(g.match_id).opp.toLowerCase().includes(against)));
    fill($("s-notes-out"), hits.length ? table(["Date", "Opponent", "Game", "Result", "Notes"], hits.map((g) => { const m = byId.get(g.match_id); return [m.day, m.opp, `G${g.n} ${g.went}`, L.resultWord(g.result), g.notes]; }), (i) => editMatch(hits[i].match_id))
      : h("p", { class: "muted" }, "No game notes match."));
  }
  for (const id of ["s-min", "s-all", "s-window"]) $(id).addEventListener("change", () => drawStats().catch(fail));
  for (const id of ["s-notes", "s-notes-opp"]) $(id).addEventListener("input", () => drawStats().catch(fail));

  // ================= Decks =================
  // The tab itself is builder.js (window.tcgDecks); here are the dialogs it opens.
  const D = { id: null, versionId: null, asked: null }; // the open deck; asked: one opened from search, shown whatever the filter
  async function newDeck() {
    const name = h("input", { class: "input input-sm w-md", placeholder: "e.g. Snake-Eye Fire King" });
    const game = h("select", { class: "select select-sm w-sm" }, Object.entries(L.GAMES).map(([v, t]) => option(v, t, v === (G || "yugioh"))));
    const format = h("select", { class: "select select-sm w-sm" });
    const arch = h("input", { class: "input input-sm w-md", placeholder: "Archetype (optional)" });
    const syncF = () => fill(format, L.FORMATS[game.value].map((f) => option(f, f)), option("custom", "Custom…"));
    game.onchange = syncF;
    syncF();
    setTimeout(() => name.focus(), 0);
    const r = await openDlg("New deck", h("div", { class: "row" }, field("Name", name), field("Game", game), field("Format", format)), field("Archetype", arch),
      h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(true) }, "Create")));
    if (!r || !name.value.trim()) return;
    let f = format.value;
    if (f === "custom") f = (await ask("Custom format", "Format name")) || "";
    D.id = D.asked = await addDeck({ name: name.value.trim(), game: game.value, format: f, archetype: arch.value.trim() });
    D.versionId = null;
    await window.tcgDecks.draw();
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

  // Helpers for the Decks tab (builder.js), the Tools tab (lab.js) and the proxy printer (proxies.js).
  window.tcgUI = Object.freeze({ h, fill, option, field, fail, safe, openDlg, closeDlg, confirmBox, choice, table, decks, versions, listOf, loadAll, ygoApi, ygoNames, swuNames, game: () => G,
    ask, q, x, T, changed, D, today, refresh, addDeck, addVersion, newDeck, newVersion, exportList, sidePlans, showTab });

  /** Data came in from another device: show it, unless that would take something half-typed away. */
  function refresh() {
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    const started = tab === "log" && !LOG.matchId && [...$("log-panel").querySelectorAll("input[aria-label^=Opponent]")].some((i) => i.value);
    if (!dlg.open && !typing && !started) showTab(tab);
  }

  // A More menu closes when you pick something in it or click anywhere else.
  document.addEventListener("click", (e) => {
    for (const m of document.querySelectorAll("details.dropdown[open]")) if (!m.contains(e.target) || e.target.closest(".more-menu button")) m.open = false;
  });

  // ================= start =================
  (async () => {
    G = (await platform.settings.get("game")) || "";
    pressed($("game-pick"), G, "data-game");
    showTab("log");
  })().catch(fail);
})();
