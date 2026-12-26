// Home and the deck shelf (window.tcgHome).
(() => {
  "use strict";
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, q, T, safe } = U;
  const { tilted, matchupRows, pips, when, score, button, link, head, pctOf } = window.tcgParts;
  const $ = (id) => document.getElementById(id);
  const HOW = { yugioh: "Bring a .ydk file or search for cards", pokemon: "Paste a list from TCG Live or Limitless", swu: "Bring a list from swudb.com" };
  let retired = false; // show retired decks on the shelf

  /** Each deck's newest list, by deck id. */
  async function newestLists() {
    const rows = await U.all(`SELECT deck_id, label, list FROM ${T("versions")} WHERE id IN (SELECT MAX(id) FROM ${T("versions")} GROUP BY deck_id) ORDER BY deck_id`);
    return new Map(rows.map((r) => [r.deck_id, { label: r.label, list: U.listOf(r) }]));
  }
  const record = (ms) => ({ w: ms.filter((m) => m.result === "win").length, n: ms.length });

  // ---------- Home ----------
  let run = 0;
  async function draw() {
    const mine = ++run;
    const view = $("view-home");
    const G = U.game();
    const all = await U.decks();
    if (!all.length) { const n = (await q(`SELECT COUNT(*) AS n FROM ${T("matches")}`))[0].n; if (mine === run && !n) return drawFresh(view); }
    const { matches, games } = await U.loadAll(G); // newest first
    const [lists, picks] = await Promise.all([newestLists(), window.tcgShow.all()]);
    const events = await q(`SELECT e.*, (SELECT COUNT(*) FROM ${T("matches")} m WHERE m.event_id = e.id AND m.result = 'win') AS w, (SELECT COUNT(*) FROM ${T("matches")} m WHERE m.event_id = e.id AND m.result = 'loss') AS l FROM ${T("events")} e ORDER BY e.day DESC, e.id DESC LIMIT 60`);
    const today = await Promise.all(events.filter((e) => e.day === U.today()).map((e) => window.tcgPlay.eventPanel(e, { link: true })));
    const goals = await window.tcgInsight.goalsPanel({ empty: matches.length > 0 });
    if (mine !== run) return;
    const decks = all.filter((d) => !G || d.game === G);
    const done = matches.filter((m) => m.done);
    const name = new Map(all.map((d) => [d.id, d.name]));
    const last = done.find((m) => decks.some((d) => d.id === m.deck_id && d.active));
    const deck = (last && decks.find((d) => d.id === last.deck_id)) || decks.find((d) => d.active) || null;
    const ms = deck ? done.filter((m) => m.deck_id === deck.id) : [];
    const open = matches.filter((m) => !m.done);
    const mu = L.matchups(ms, games, 0);
    const worst = mu.filter((r) => r.matches.n >= 3 && r.matches.w / r.matches.n < 0.5).sort((a, b) => a.matches.w / a.matches.n - b.matches.w / b.matches.n)[0];
    fill(view,
      open.length ? unfinished(open, name) : null,
      deck ? hero(deck, ms, lists.get(deck.id), picks.get(deck.id)) : h("p", { class: "muted" }, "No active deck for this game. Make one on the Decks page."),
      today, goals,
      done.length ? h("div", { class: "g2" },
        mu.length ? h("section", {}, head(worst ? `${worst.opp} is your problem matchup` : `${deck.name} matchups`, link("All matchups", () => U.showTab("stats"))), matchupRows(mu.slice(0, 5))) : null,
        h("section", {}, head("Recent matches", link("See all", () => U.showTab("matches"))), h("div", { class: "ml" }, done.slice(0, 5).map((m) => h("button", { class: "mt", onclick: safe(() => U.editMatch(m.id)) },
          score(m), h("span", {}, h("b", {}, m.opp || "Unknown"), h("br"), h("span", { class: "muted text-sm" }, name.get(m.deck_id) || "No deck")), h("span", { class: "muted text-sm r" }, when(m.day))))))) : null,
      eventList(events.filter((e) => e.day !== U.today())));
  }
  const choose = async (deck) => { if (await window.tcgShow.pick(deck)) U.redraw(); };
  function hero(deck, ms, newest, picks) {
    const r = record(ms);
    const sub = [deck.format || L.GAMES[deck.game], newest && newest.label].filter(Boolean).join(", ");
    const drawn = ms.filter((m) => m.result === "draw").length;
    const lost = r.n - r.w - drawn;
    const says = `${r.w} ${r.w === 1 ? "win" : "wins"}, ${lost} ${lost === 1 ? "loss" : "losses"}${drawn ? `, ${drawn} drawn` : ""}`;
    return h("section", { class: "lead", "data-fan": "" }, h("div", {}, h("h2", {}, deck.name), h("p", { class: "muted" }, sub),
      r.n ? [h("div", { class: "big num" }, pctOf(r)), h("p", { class: "rc" }, says, pips(ms.slice(0, 10).reverse()))] : h("p", { class: "lead-none" }, "No matches yet. Log one and your win rate shows here."),
      h("div", { class: "row lead-go" }, r.n ? null : button("Log a match", () => window.tcgLog.open({ deckId: deck.id }), "btn-primary"), link("Open deck", () => U.openDeck(deck.id)), h("span", { class: "fan-go" }, link("Choose cards", () => choose(deck))))),
    h("div", { class: "lead-card" }, window.tcgShow.fan(deck, newest && newest.list, picks, { small: false })));
  }
  function unfinished(open, name) {
    return h("section", { id: "log-open" }, head(open.length === 1 ? "Unfinished match" : "Unfinished matches"), h("div", { class: "ml" }, open.slice(0, 20).map((m) => h("div", { class: "mt mt-open" }, score(m),
      h("span", {}, h("b", {}, m.opp), h("br"), h("span", { class: "muted text-sm" }, `${name.get(m.deck_id) || "No deck"}, ${when(m.day).toLowerCase()}`)),
      h("span", { class: "row" }, button("Continue", () => window.tcgLog.open({ matchId: m.id }), "btn-sm"),
        button("Delete", async () => { if (await U.confirmBox("Delete this match?", `Against ${m.opp}, ${m.day}.`, "Delete")) { await U.deleteMatch(m.id); U.redraw(); } }, "btn-sm btn-ghost"))))));
  }

  // ---------- events ----------
  const edit = async (e) => { await U.eventDialog(e); U.redraw(); };
  function eventList(events) {
    const now = U.today();
    const soon = events.filter((e) => e.day > now).reverse().slice(0, 10);
    const past = events.filter((e) => e.day < now).slice(0, 5);
    const row = (e) => h("div", { class: "mt mt-ev" }, h("button", { class: "ev-open", onclick: safe(() => U.openEvent(e.id)) }, h("b", {}, e.name), h("br"), h("span", { class: "muted text-sm" }, [when(e.day), (TYPES[e.type] || e.type), e.format, e.placing].filter(Boolean).join(", "))),
      h("b", { class: "num sc w" }, (e.record || (e.w || e.l ? `${e.w}–${e.l}` : "")).replaceAll("-", "–")),
      h("span", { class: "row" }, e.day < now ? button("Log a match", () => window.tcgLog.open({ eventId: e.id }), "btn-sm") : null, button("Edit", () => edit(e), "btn-sm btn-ghost")));
    return h("section", { id: "log-events" }, head("Events", button("New event", () => U.eventDialog().then((id) => { if (id) U.redraw(); }), "btn-sm")),
      soon.length || past.length ? h("div", { class: "ml" }, soon.map(row), past.map(row)) : h("p", { class: "muted" }, "Add a tournament or a locals night to keep its matches together."));
  }
  const TYPES = { locals: "Locals", regional: "Regional", online: "Online", testing: "Testing" };

  // ---------- nothing here yet ----------
  function drawFresh(view) {
    fill(view, h("h2", { class: "find" }, "Pick a game to add your first deck."),
      h("div", { class: "dg" }, ["yugioh", "pokemon", "swu"].map((g) => h("button", { class: "dt", onclick: safe(() => U.newDeck({ forGame: g })) }, tilted({ game: g, name: L.GAMES[g] }, []), h("span", { class: "in" }, h("h2", {}, L.GAMES[g]), h("span", { class: "muted text-sm" }, HOW[g]))))),
      h("div", { class: "row fresh-more" }, h("p", {}, h("b", {}, "No list yet? "), h("span", { class: "muted" }, "A deck can be just a name. Log matches now and add the cards later.")), h("span", { class: "spacer" }), button("I have an account", () => U.showTab("account"))));
  }

  // ---------- the deck shelf ----------
  async function drawShelf() {
    const mine = ++run;
    const G = U.game();
    const all = (await U.decks()).filter((d) => !G || d.game === G);
    const [lists, picks] = await Promise.all([newestLists(), window.tcgShow.all()]);
    const rec = new Map((await q(`SELECT deck_id, COUNT(*) AS n, SUM(result = 'win') AS w FROM ${T("matches")} WHERE done = 1 GROUP BY deck_id LIMIT 500`)).map((r) => [r.deck_id, r]));
    if (mine !== run) return;
    const gone = all.filter((d) => !d.active).length;
    const shown = all.filter((d) => d.active || retired);
    fill($("view-decks"),
      shown.length ? h("div", { class: "dg" }, shown.map((d) => { const v = lists.get(d.id); return h("div", { class: `dt${d.active ? "" : " off"}`, "data-fan": "" }, window.tcgShow.fan(d, v && v.list, picks.get(d.id)), h("button", { class: "in", onclick: safe(() => U.openDeck(d.id)) }, h("h2", {}, d.name), h("b", { class: "num" }, rec.has(d.id) ? pctOf(rec.get(d.id)) : ""),
        h("span", { class: "muted text-sm" }, [G ? "" : L.GAMES[d.game], d.format, d.active ? "" : "retired"].filter(Boolean).join(", "))),
        h("div", { class: "fan-go" }, link("Open deck", () => U.openDeck(d.id)), link("Choose cards", () => choose(d)))); }))
        : h("p", { class: "muted" }, "No decks here yet. Start with a name, then search for cards or import a list."),
      h("div", { class: "row" }, button("New deck", () => U.newDeck(), "btn-primary"), button("Import a list", () => U.newDeck({ list: true })), button("Open a shared deck", () => window.tcgShare.paste()), gone ? link(retired ? "Hide retired decks" : `Show retired decks (${gone})`, () => { retired = !retired; return drawShelf(); }) : null));
  }

  window.tcgHome = Object.freeze({ draw, drawShelf });
})();
