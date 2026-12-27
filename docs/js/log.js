// Log a match (window.tcgLog): one sheet for the whole match. It is saved as you go, so a match can be finished later:
// the row is made once there is an opponent and a die roll or a result, and every tap after that updates it.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, option, field, fail, safe, q, x, T, changed } = U;
  const { button, link, recOf } = window.tcgParts;
  const dlg = document.getElementById("log-dlg");
  const box = document.getElementById("log-box");
  const game = (went) => ({ went: went || "", result: "", notes: "", tags: [], set: false }); // set: you picked who went first
  const maxGames = (bo) => (bo === 1 ? 1 : 3);
  let S = null; // the open match
  let lastEvent; // the event picked last while the page is open ("" for none)
  let parts = {};
  let writing = Promise.resolve();

  const state = () => L.matchState(S.games, S.bo);
  const played = () => S.games.filter((g) => g.result);
  const deck = () => S.decks.find((d) => d.id === S.deckId);

  // ---------- opening ----------
  /** Open the sheet: { deckId, eventId } for a new match, or { matchId } to carry on with one. */
  async function open({ matchId, deckId, eventId } = {}) {
    const all = await U.decks();
    const events = await q(`SELECT * FROM ${T("events")} ORDER BY day DESC, id DESC LIMIT 50`);
    const last = (await platform.settings.get("lastLog")) || {};
    const m = matchId ? (await q(`SELECT * FROM ${T("matches")} WHERE id = $1`, [matchId]))[0] : null;
    if (matchId && !m) return;
    const G = m ? m.game : U.game();
    const decks = all.filter((d) => d.active && (!G || d.game === G) || d.id === deckId || (m && d.id === m.deck_id));
    if (!decks.length && !m) {
      platform.notify(all.length ? "No active deck for this game. Make one first." : "Add a deck first. It can be just a name.", "info");
      return U.newDeck();
    }
    if (m) {
      const games = (await q(`SELECT * FROM ${T("games")} WHERE match_id = $1 ORDER BY n`, [m.id])).map((g) => ({ went: g.went, result: g.result, notes: g.notes, tags: L.tagList(g.tags), set: true }));
      S = { id: m.id, made: false, deckId: m.deck_id, versionId: m.version_id, format: m.format, day: m.day, eventId: m.event_id, opp: m.opp, oppName: m.opp_name, roll: m.roll, bo: Number(m.best_of), games };
    } else {
      const from = decks.find((d) => d.id === deckId) || decks.find((d) => d.id === last.deck_id) || decks[0];
      const event = eventId !== undefined ? events.find((e) => e.id === eventId) : lastEvent === "" ? null : events.find((e) => e.id === lastEvent) || events.find((e) => e.day === U.today());
      S = { id: null, made: true, deckId: from.id, versionId: null, format: "", day: (event && event.day) || U.today(), eventId: event ? event.id : null, opp: "", oppName: "", roll: "", bo: Number(last.best_of) || 3, games: [] };
    }
    Object.assign(S, { decks, events, last, sel: -1, tags: await U.tagsAll(), plan: null });
    grow();
    if (m && m.chose && !played().length) S.games[0].went = m.chose;
    await useDeck(!m);
    draw();
    if (!dlg.open) dlg.showModal();
    if (!S.opps.length && !S.opp && !tcgData.coarse) parts.other.focus(); else box.focus();
  }
  /** What depends on the deck: its versions, format, and the decks met before with your record against them. */
  async function useDeck(fresh) {
    const d = deck();
    S.versions = d ? await U.versions(d.id) : [];
    const newest = S.versions[S.versions.length - 1];
    if (fresh) {
      const { last } = S;
      const kept = last.deck_id === S.deckId && newest && last.newest === newest.id && S.versions.find((v) => v.id === last.version_id);
      S.versionId = kept ? kept.id : last.deck_id === S.deckId && last.newest === (newest && newest.id) && last.version_id === null ? null : newest ? newest.id : null;
      S.format = d.format || L.FORMATS[d.game][0];
    }
    const g = d ? d.game : "";
    const rows = await q(`SELECT opp, SUM(done = 1 AND deck_id = $1) AS n, SUM(done = 1 AND deck_id = $1 AND result = 'win') AS w, MAX(day || id) AS last FROM ${T("matches")} WHERE opp != '' AND game = $2 GROUP BY LOWER(opp) ORDER BY last DESC LIMIT 200`, [S.deckId, g]);
    S.opps = rows.map((r) => ({ opp: r.opp, n: r.n || 0, w: r.w || 0 }));
    S.plans = S.versionId ? await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1`, [S.versionId]) : [];
  }
  /** After a tap: drop what was played past the end of the match, and open the next game's row. */
  function grow() {
    const kept = [];
    for (const g of S.games) {
      if (L.matchState(kept, S.bo).done || kept.length >= maxGames(S.bo)) break;
      kept.push(g);
      if (!g.result) break;
    }
    S.games = kept;
    if (!state().done && (!kept.length || kept[kept.length - 1].result)) kept.push(game(L.nextWent(kept, S.roll, "")));
  }

  // ---------- saving ----------
  /** Write the match as it stands. Writes run one after another. */
  function persist() {
    const s = S;
    if (!s.opp.trim() || !s.deckId && !s.id) return writing;
    const games = s.games.filter((g) => g.result).map((g) => ({ ...g, tags: g.tags.join(", ") }));
    const first = s.games[0] && s.games[0].went;
    const st = L.matchState(games, s.bo);
    const row = { day: s.day, format: s.format, deck_id: s.deckId, version_id: s.versionId, event_id: s.eventId, opp: s.opp.trim(), opp_name: s.oppName.trim(), roll: s.roll, chose: s.roll === "won" ? first || "first" : "", best_of: s.bo, result: st.result, score: st.score, done: st.done ? 1 : 0 };
    const d = deck();
    writing = writing.then(async () => {
      if (s.gone) return;
      const keys = Object.keys(row);
      if (!s.id) {
        s.id = (await x(`INSERT INTO ${T("matches")} (game, created_at, ${keys.join(", ")}) VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(", ")})`, [d.game, Date.now(), ...Object.values(row)])).lastId;
        const newest = s.versions[s.versions.length - 1];
        await platform.settings.set("lastLog", { deck_id: s.deckId, version_id: s.versionId, best_of: s.bo, newest: newest ? newest.id : null });
      } else await x(`UPDATE ${T("matches")} SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")} WHERE id = $${keys.length + 1}`, [...Object.values(row), s.id]);
      const have = await q(`SELECT id, n FROM ${T("games")} WHERE match_id = $1`, [s.id]);
      for (let i = 0; i < games.length; i++) {
        const g = games[i];
        const old = have.find((y) => y.n === i + 1);
        if (old) await x(`UPDATE ${T("games")} SET went = $1, result = $2, notes = $3, tags = $4 WHERE id = $5`, [g.went, g.result, g.notes.trim(), g.tags, old.id]);
        else await x(`INSERT INTO ${T("games")} (match_id, n, went, result, notes, tags) VALUES ($1, $2, $3, $4, $5, $6)`, [s.id, i + 1, g.went, g.result, g.notes.trim(), g.tags]);
      }
      for (const old of have) if (old.n > games.length) await x(`DELETE FROM ${T("games")} WHERE id = $1`, [old.id]);
      changed();
    }).catch(fail);
    drawSave();
    return writing;
  }
  const keep = () => { if (S.id || played().length || S.roll) persist(); else drawSave(); };
  async function finish() {
    if (!S.opp.trim()) return parts.other.focus();
    const st = state();
    await persist();
    lastEvent = S.eventId || "";
    const said = st.done ? `Saved: ${L.resultWord(st.result).toLowerCase()} ${st.score.replaceAll("-", "–")} against ${S.opp.trim()}.` : "Saved. Continue it from Home when you're ready.";
    close();
    platform.notify(said, "success");
  }
  /** ✕, Escape or a click outside. What you tapped stays saved, except a match with no game played yet. */
  async function leave() {
    if (!S) return;
    const s = S;
    await writing;
    if (s.made && s.id && !played().length) await remove(s);
    else if (s.opp.trim() && (s.id || played().length)) { await persist(); platform.notify(state().done ? "Match saved." : "Kept as an unfinished match on Home.", "info"); }
    close();
  }
  async function remove(s) {
    await writing;
    s.gone = true;
    if (s.id) await U.deleteMatch(s.id);
  }
  function close() {
    S = null;
    if (dlg.open) dlg.close();
    U.redraw();
  }

  // ---------- drawing ----------
  const pair = (opts, value, onPick, label) => h("div", { class: "pr", role: "group", "aria-label": label, style: `grid-template-columns:repeat(${opts.length},1fr)` }, opts.map(([v, t]) => h("button", { "aria-pressed": String(v === value), "data-v": v, onclick: () => onPick(v) }, t)));
  function draw() {
    const oppList = h("datalist", { id: "log-opps" });
    parts = { title: h("div", { class: "lg-top" }), decks: h("div", { class: "fl" }), opps: h("div", { class: "cs" }), other: h("input", { class: "input w-full", list: "log-opps", placeholder: "Or type another deck", "aria-label": "Opponent's deck", autocomplete: "off", value: S.opp }),
      oppList, roll: h("div", { class: "fl" }), games: h("div", { class: "fl" }), alert: h("div", { class: "fl" }), table: h("div", { class: "fl" }), plan: h("div", {}), more: h("div", { class: "fl" }), gone: h("div", { class: "fl" }), save: h("div", { class: "lg-save" }) };
    parts.other.oninput = () => { S.opp = parts.other.value; drawOpps(); drawPlan(); drawSave(); };
    parts.other.onchange = keep;
    parts.other.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); parts.other.blur(); box.focus(); } };
    fill(box, parts.title, parts.decks, h("div", { class: "fl" }, h("span", { class: "lab" }, "Opponent's deck, with your record"), parts.opps, parts.other, oppList), parts.alert, parts.roll, parts.table, parts.games, parts.plan, parts.more, parts.gone, parts.save);
    drawTitle(); drawDecks(); drawOpps(true); drawPlay(); drawMore();
  }
  function drawTitle() {
    const ev = S.events.find((e) => e.id === S.eventId);
    fill(parts.title, h("div", { class: "lg-name" }, h("h2", { id: "log-title" }, S.id && !S.made ? "Finish your match" : "Log a match"), ev ? h("p", { class: "muted text-sm" }, ev.name) : null),
      pair([[1, "Bo1"], [3, "Bo3"]], S.bo, (v) => { S.bo = v; grow(); drawTitle(); drawPlay(); keep(); }, "Best of"),
      h("button", { class: "ic", "aria-label": "Close", onclick: safe(leave) }, "✕"));
  }
  function drawDecks() {
    fill(parts.decks, h("span", { class: "lab" }, "Your deck"), S.decks.length ? h("div", { class: "cs" }, S.decks.map((d) => h("button", { class: "ch", "aria-pressed": String(d.id === S.deckId), onclick: safe(async () => {
      const was = deck();
      S.deckId = d.id;
      await useDeck(true);
      if (S.id && was && was.game !== d.game) await x(`UPDATE ${T("matches")} SET game = $1 WHERE id = $2`, [d.game, S.id]);
      drawDecks(); drawOpps(true); drawPlay(); drawMore(); keep();
    }) }, d.name))) : null);
    const on = parts.decks.querySelector('[aria-pressed="true"]');
    if (on) setTimeout(() => on.scrollIntoView({ block: "nearest", inline: "nearest" }), 0);
  }
  /** A warning when your games say this matchup is a bad one. */
  let asked = 0;
  function drawAlert() {
    const mine = ++asked;
    window.tcgInsight.alertFor(S.deckId, S.opp).then((el) => { if (S && mine === asked) fill(parts.alert, el); }).catch(fail);
  }
  /** Over to the clock and counters. The match is saved first, so results tapped there land in it. */
  async function toTable() {
    if (!S.opp.trim()) return parts.other.focus();
    await persist();
    const { id } = S;
    lastEvent = S.eventId || "";
    close();
    await window.tcgPlay.openTable(id, U.redraw);
  }
  function drawOpps(all) {
    const now = S.opp.trim().toLowerCase();
    drawAlert();
    if (all) fill(parts.oppList, S.opps.map((o) => h("option", { value: o.opp })));
    fill(parts.opps, S.opps.slice(0, 8).map((o) => h("button", { class: "ch", "aria-pressed": String(o.opp.toLowerCase() === now), onclick: () => { S.opp = parts.other.value = o.opp; drawOpps(); drawPlan(); keep(); } }, o.opp, o.n ? h("span", { class: "num text-sm" }, recOf(o)) : null)));
  }
  function drawPlay() {
    fill(parts.roll, h("span", { class: "lab" }, "Who won the die roll?"), pair([["won", "I did"], ["lost", "They did"]], S.roll, (v) => {
      S.roll = S.roll === v ? "" : v;
      if (S.games[0] && !(S.games[0].set && S.games[0].result)) S.games[0].went = L.nextWent([], S.roll, "");
      drawPlay(); keep();
    }, "Die roll"));
    fill(parts.games, S.games.map((g, i) => [
      h("div", { class: "gr" }, g.result ? h("button", { class: "lk gr-n", "aria-expanded": String(S.sel === i), onclick: () => { S.sel = S.sel === i ? -1 : i; drawPlay(); } }, `Game ${i + 1}`) : h("span", { class: "lab gr-n" }, `Game ${i + 1}`),
        pair([["first", "1st"], ["second", "2nd"]], g.went, (v) => { g.went = v; g.set = true; drawPlay(); keep(); }, `Game ${i + 1}: you went`),
        pair([["win", "Won"], ["loss", "Lost"], ["draw", "Draw"]], g.result, (v) => result(i, v), `Game ${i + 1}: result`)),
      S.sel === i && g.result ? about(g, i) : g.result && (g.notes || g.tags.length) ? h("p", { class: "muted text-sm" }, [g.notes, ...g.tags].filter(Boolean).join(", ")) : null,
    ]));
    fill(parts.table, state().done || !S.deckId ? null : button("Play with the clock and counters", toTable, "w-full"));
    parts.table.classList.toggle("hidden", !S.opp.trim());
    drawPlan();
    drawSave();
  }
  function result(i, v) {
    S.games[i].result = v;
    grow();
    S.sel = v === "loss" ? i : -1;
    drawPlay();
    (parts.plan.firstChild || parts.games.lastElementChild).scrollIntoView({ block: "nearest" }); // the next game or its side plan, clear of the save button
    keep();
  }
  /** A played game's tags and note. */
  function about(g, i) {
    const note = h("input", { class: "input w-full", placeholder: `A note on game ${i + 1} (optional)`, "aria-label": `Note on game ${i + 1}`, value: g.notes });
    note.oninput = () => (g.notes = note.value);
    note.onchange = keep;
    return h("div", { class: "fl" }, h("span", { class: "lab" }, g.result === "loss" ? "What went wrong? (optional)" : "Tags (optional)"),
      h("div", { class: "cs cs-wrap" }, [...new Set([...S.tags, ...g.tags])].map((t) => h("button", { class: "ch ch-sm", "aria-pressed": String(g.tags.includes(t)), onclick: () => { g.tags = g.tags.includes(t) ? g.tags.filter((y) => y !== t) : [...g.tags, t]; drawPlay(); keep(); } }, t)),
        h("button", { class: "ch ch-sm", onclick: safe(async () => { const t = await U.ask("New tag", "Tag"); if (!t || !S) return; const own = (await platform.settings.get("tags")) || []; await platform.settings.set("tags", [...own, t]); S.tags = await U.tagsAll(); g.tags = [...g.tags, t]; drawPlay(); keep(); }) }, "+ tag")), note);
  }
  /** From game 2 on: the side plan for this matchup, if there is one, for going first or second in the next game. */
  function drawPlan() {
    const p = played().length && !state().done && L.planFor(S.plans, S.opp, (S.games.find((g) => !g.result) || {}).went);
    fill(parts.plan, p ? h("div", { class: "pl" }, h("b", { class: "pl-t" }, `Side plan for ${L.planTitle(S.plans, p)}`), h("b", {}, "In"), h("span", {}, p.cards_in || "Nothing"), h("b", {}, "Out"), h("span", {}, p.cards_out || "Nothing"), p.note ? [h("b", {}, "Note"), h("span", {}, p.note)] : null) : null);
  }
  function drawMore() {
    const d = deck();
    const vsel = h("select", { class: "select w-full" }, option("", "No version", !S.versionId), S.versions.map((v) => option(v.id, v.label, v.id === S.versionId)));
    vsel.onchange = safe(async () => { S.versionId = vsel.value ? Number(vsel.value) : null; S.plans = S.versionId ? await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1`, [S.versionId]) : []; drawPlan(); said(); keep(); });
    const formats = d ? [...new Set([...L.FORMATS[d.game], d.format, S.format].filter(Boolean))] : [S.format];
    const fsel = h("select", { class: "select w-full" }, formats.map((f) => option(f, f, f === S.format)));
    fsel.onchange = () => { S.format = fsel.value; said(); keep(); };
    const day = h("input", { class: "input w-full", type: "date", value: S.day });
    day.onchange = () => { S.day = day.value || U.today(); said(); keep(); };
    const esel = h("select", { class: "select w-full" }, option("", "No event (testing)", !S.eventId), S.events.map((e) => option(e.id, `${e.name}${e.day ? `, ${e.day}` : ""}`, e.id === S.eventId)), option("new", "New event…"));
    esel.onchange = safe(async () => {
      if (esel.value === "new") {
        const id = await U.eventDialog();
        if (!S) return;
        if (id) S.events = await q(`SELECT * FROM ${T("events")} ORDER BY day DESC, id DESC LIMIT 50`);
        S.eventId = id || S.eventId;
      } else S.eventId = esel.value ? Number(esel.value) : null;
      const ev = S.events.find((e) => e.id === S.eventId);
      if (ev && ev.day) S.day = ev.day;
      drawTitle(); drawMore(); keep();
    });
    const name = h("input", { class: "input w-full", value: S.oppName, placeholder: "Optional", autocomplete: "off" });
    name.oninput = () => (S.oppName = name.value);
    name.onchange = keep;
    const line = h("span", { class: "muted" });
    const said = () => { const v = S.versions.find((y) => y.id === S.versionId); const ev = S.events.find((e) => e.id === S.eventId); line.textContent = [v ? v.label : "no version", S.format, S.day === U.today() ? "today" : S.day, ev ? ev.name : "no event"].filter(Boolean).join(", "); };
    said();
    fill(parts.more, h("details", { class: "lg-more", open: S.moreOpen || null, ontoggle: (e) => { if (S) S.moreOpen = e.target.open; } }, h("summary", {}, h("b", {}, "Details "), line),
      h("div", { class: "lg-fields" }, field("Version", vsel), field("Format", fsel), field("Date", day), field("Event", esel), field("Opponent's name", name))));
  }
  function drawSave() {
    if (!S) return;
    const st = state();
    const opp = S.opp.trim();
    parts.table.classList.toggle("hidden", !opp);
    const some = played().length;
    fill(parts.save, button(!opp ? "Pick the opponent's deck" : st.done ? `Save ${L.resultWord(st.result).toLowerCase()}, ${st.score.replaceAll("-", "–")}` : some || S.roll || S.id ? "Save and finish later" : "Tap who won each game", finish, `w-full ${st.done && opp ? "btn-primary" : ""}`),
      h("p", { class: "kbd-hint" }, "Keys: W or L for the die roll, 1 or 2 for who went first, then W, L or D for each game. Enter saves."));
    fill(parts.gone, S.id ? link("Delete this match", async () => { const s = S; if (played().length && !(await U.confirmBox("Delete this match?", `Against ${opp}, ${s.day}.`, "Delete"))) return; await remove(s); close(); }) : null);
    parts.save.firstChild.disabled = !opp || !(st.done || some || S.roll || S.id);
  }

  // ---------- keys, closing ----------
  dlg.addEventListener("cancel", (e) => { if (e.target !== dlg) return; e.preventDefault(); leave().catch(fail); });
  dlg.querySelector(".modal-backdrop").onclick = () => leave().catch(fail);
  dlg.addEventListener("keydown", (e) => {
    if (!S || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, select, summary")) return;
    const k = e.key.toLowerCase();
    const press = (el, v) => { const b = el && el.querySelector(`[data-v="${v}"]`); if (b) b.click(); };
    const rows = parts.games.querySelectorAll(".gr");
    const now = S.games.findIndex((g) => !g.result);
    if (k === "enter") { if (e.target.closest("button")) return; if (!played().length && !S.roll && now === 0) return; parts.save.firstChild.click(); }
    else if ((k === "w" || k === "l") && !S.roll && !played().length) press(parts.roll, k === "w" ? "won" : "lost");
    else if (now >= 0 && (k === "1" || k === "2")) press(rows[now].querySelectorAll(".pr")[0], k === "1" ? "first" : "second");
    else if (now >= 0 && "wld".includes(k)) press(rows[now].querySelectorAll(".pr")[1], { w: "win", l: "loss", d: "draw" }[k]);
    else return;
    e.preventDefault();
    box.focus({ preventScroll: true });
  });
  box.tabIndex = -1;

  window.tcgLog = Object.freeze({ open });
})();
