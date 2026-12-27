// Getting better (window.tcgInsight): matchup alerts, comparing two versions' results, testing goals ("goal:<id>"
// settings), and the side plan sheet you open or print for an event.
(() => {
  "use strict";
  const F = window.tcgFeatures;
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, field, safe, openDlg, closeDlg, confirmBox, table, option, q, T } = U;
  const { button, head } = window.tcgParts;
  const btn = (text, onclick, cls = "", more = {}) => h("button", { type: "button", class: `btn btn-sm ${cls}`, onclick, ...more }, text);
  const signed = (n) => (n == null ? "" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`);

  // ---------- alerts ----------
  /** While you log a match: a warning for this deck and opponent, or null. */
  async function alertFor(deckId, opp) {
    if (!String(opp || "").trim()) return null;
    const { matches, games } = await U.loadAll("");
    const a = F.alerts(matches, games, { deckId, opp });
    return a.length ? h("div", { class: "x-alert", role: "status" }, h("b", {}, "Tough matchup"), a.map((r) => h("p", {}, F.alertText(r)))) : null;
  }
  /** A deck's weak spots (or every deck's), worst first; null when there are none. */
  async function weakSpots({ deckId, game = "", max = 3 } = {}) {
    const { matches, games } = await U.loadAll(game);
    const rows = F.alerts(matches, games, { deckId }).slice(0, max);
    if (!rows.length) return null;
    return h("section", {}, head("Matchups to work on", h("span", { class: "muted text-sm" }, "Games won and lost")), h("ul", { class: "x-list" }, rows.map((r) => h("li", {}, h("b", { class: "x-num" }, `${r.w}–${r.l}`), h("span", {}, r.opp, r.went ? h("span", { class: "muted" }, ` going ${r.went}`) : null), h("span", { class: "spacer" }),
      deckId ? btn("Set a goal", safe(async () => { if (await goalDialog({ deck: deckId, opp: r.opp })) U.redraw(); }), "btn-ghost") : null))));
  }

  // ---------- comparing versions ----------
  async function compare(d) {
    const vs = await U.versions(d.id);
    if (vs.length < 2) return openDlg(`Compare versions of ${d.name}`, h("p", {}, "This deck has one version. Change some cards and save them as a new version, and you can compare the two here."));
    const { matches, games } = await U.loadAll(d.game);
    const has = (v) => matches.some((m) => m.version_id === v.id && m.result);
    const with_ = vs.filter(has);
    const b0 = with_.length > 1 ? with_[with_.length - 1] : vs[vs.length - 1];
    const a0 = with_.length > 1 ? with_[with_.length - 2] : vs[vs.indexOf(b0) - 1] || vs[1];
    const pick = (v0) => h("select", { class: "select w-full" }, vs.map((v) => option(v.id, v.label, v.id === v0.id)));
    const [a, b] = [pick(a0), pick(b0)];
    const out = h("div", { class: "flex-col gap-4" });
    const draw = () => {
      const [va, vb] = [a, b].map((s) => vs.find((v) => v.id === Number(s.value)));
      if (va === vb) return fill(out, h("p", { class: "muted" }, "Pick two different versions."));
      const r = F.versus(va, vb, matches, games);
      const cell = (x) => (x.n ? `${x.pct}% (${x.w}/${x.n})` : "No games");
      fill(out, h("p", {}, h("b", {}, r.verdict)),
        h("div", { class: "tbl-wrap" }, table(["", va.label, vb.label, "Change"], r.rows.map((y) => [y.label, cell(y.a), cell(y.b), signed(y.change)]))),
        h("div", {}, h("h4", {}, "Cards"), r.cards.length ? h("ul", { class: "x-diff" }, r.cards.map((c) => h("li", {}, h("b", { class: "x-num" }, signed(c.to - c.from)), " ", c.name))) : h("p", { class: "muted" }, "The two lists are the same.")),
        r.matchups.length ? h("div", {}, h("h4", {}, "Matchups"), h("div", { class: "tbl-wrap" }, table(["Opponent", va.label, vb.label, "Change"], r.matchups.map((y) => [y.opp, cell(y.a), cell(y.b), signed(y.change)])))) : null);
    };
    a.onchange = b.onchange = draw;
    draw();
    return openDlg(`Compare versions of ${d.name}`, h("div", { class: "x-two", "data-free": true }, field("From", a), field("To", b)), out);
  }

  // ---------- goals ----------
  const goals = async () => (await q("SELECT key, value FROM settings WHERE key LIKE 'goal:%'")).map((r) => ({ id: r.key.slice(5), ...JSON.parse(r.value) })).sort((a, b) => String(a.by || "9").localeCompare(String(b.by || "9")) || a.at - b.at);
  async function goalDialog(g) {
    const ds = (await U.decks()).filter((d) => d.active || d.id === g.deck);
    if (!ds.length) { platform.notify("Make a deck first, then set a goal for it.", "info"); return false; }
    const deck = h("select", { class: "select w-full" }, ds.map((d) => option(d.id, d.name, d.id === g.deck)));
    const known = [...new Set((await q(`SELECT opp FROM ${T("matches")} WHERE opp != '' ORDER BY id DESC LIMIT 500`)).map((r) => r.opp))];
    const opp = h("input", { class: "input w-full", list: "goal-opps", value: g.opp || "", placeholder: "Any opponent" });
    const n = h("input", { class: "input w-full", type: "number", inputmode: "numeric", min: 1, max: 999, value: g.games || 10 });
    const by = h("input", { class: "input w-full", type: "date", value: g.by || "", min: U.today() });
    const r = await openDlg(g.id ? "Edit goal" : "New testing goal", h("datalist", { id: "goal-opps" }, known.map((o) => h("option", { value: o }))), field("Deck", deck), field("Against", opp),
      h("div", { class: "x-two" }, field("Games to play", n), field("By (optional)", by)), h("div", { class: "row justify-end" }, g.id ? btn("Delete", () => closeDlg("del"), "btn-ghost") : null, btn("Save", () => closeDlg("save"), "btn-primary")));
    if (r === "del") {
      if (!(await confirmBox("Delete this goal?", "Your matches stay.", "Delete"))) return false;
      await platform.settings.set(`goal:${g.id}`, null);
      return true;
    }
    if (r !== "save") return false;
    const id = g.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    await platform.settings.set(`goal:${id}`, { deck: Number(deck.value), opp: opp.value.trim(), games: Math.min(999, Math.max(1, Math.floor(Number(n.value) || 10))), by: by.value, from: g.from || U.today(), at: g.at || Date.now() });
    return true;
  }
  /** Goals as a section. empty: also show it with no goals. */
  async function goalsPanel({ deckId, empty } = {}) {
    const ds = new Map((await U.decks()).map((d) => [d.id, d]));
    const game = U.game();
    const mine = (await goals()).filter((g) => ds.has(g.deck) && (deckId ? g.deck === deckId : !game || ds.get(g.deck).game === game));
    if (!mine.length && !empty) return null;
    const { matches, games } = mine.length ? await U.loadAll("") : { matches: [], games: [] };
    const when = (p, g) => (p.state === "done" ? `Done, ${p.w}–${p.l}` : p.state === "late" ? `${F.plural(p.left, "game")} short, the day has passed` : p.days == null ? `${p.left} to go` : `${p.left} to go, ${p.days === 0 ? "due today" : p.days === 1 ? "due tomorrow" : `${p.days} days left`}`);
    return h("section", {}, head("Testing goals", button("New goal", async () => { if (await goalDialog({ deck: deckId })) U.redraw(); }, "btn-sm")),
      mine.length ? h("ul", { class: "x-list" }, mine.map((g) => {
        const p = F.goalProgress(g, matches, games, U.today());
        return h("li", {}, h("button", { type: "button", class: "x-goal", onclick: safe(async () => { if (await goalDialog(g)) U.redraw(); }) },
          h("span", {}, h("b", {}, `${F.plural(g.games, "game")}${g.opp ? ` against ${g.opp}` : ""}`), deckId ? null : h("span", { class: "muted" }, ` with ${ds.get(g.deck).name}`)), h("progress", { class: "x-bar", max: 100, value: p.pct, "aria-label": `${p.done} of ${g.games} played` }), h("span", { class: "muted" }, when(p, g))));
      })) : h("p", { class: "muted" }, "Set a number of games to play against a deck, and matches you log count towards it."));
  }

  // ---------- side plan sheet ----------
  const cards = (l) => (l.length ? h("ul", {}, l.map((c) => h("li", {}, h("b", { class: "x-num" }, c.qty), " ", c.name))) : h("p", { class: "muted" }, "Nothing"));
  function planCard(p) {
    return h("article", { class: "x-plan" }, h("h4", {}, p.opp), h("div", { class: "x-two" }, h("div", {}, h("span", { class: "x-head" }, `Out${p.nOut ? `, ${p.nOut}` : ""}`), cards(p.out)), h("div", {}, h("span", { class: "x-head" }, `In${p.nIn ? `, ${p.nIn}` : ""}`), cards(p.in))),
      p.note ? h("p", {}, p.note) : null, p.even ? null : h("p", { class: "x-off" }, `Takes out ${p.nOut} and brings in ${p.nIn}.`));
  }
  async function sheet(d, v) {
    const plans = await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1 ORDER BY opp LIMIT 200`, [v.id]);
    if (!plans.length) return openDlg(`Side plan sheet for ${d.name}`, h("p", {}, "This version has no side plans yet. Write one per matchup first, and they'll all be on one sheet here."), h("div", { class: "row justify-end" }, btn("Write a side plan", () => { closeDlg(null); U.sidePlans(d, v).catch(U.fail); }, "btn-primary")));
    const s = F.planSheet(plans.map((p) => ({ ...p, opp: L.planTitle(plans, p) })), d.game);
    const find = h("input", { class: "input w-full", type: "search", placeholder: "Find a matchup", "aria-label": "Find a matchup" });
    const list = h("div", { class: "x-plans" }, s.plans.map(planCard));
    find.oninput = () => { const w = find.value.trim().toLowerCase(); [...list.children].forEach((el, i) => el.classList.toggle("hidden", !s.plans[i].opp.toLowerCase().includes(w))); };
    const print = () => {
      // The browser prints the page as it stands, so for a moment the page is the sheet.
      const paper = h("div", { class: "x-paper" }, h("h1", {}, `${d.name} (${v.label})`), h("div", { class: "x-plans" }, s.plans.map(planCard)));
      document.body.append(paper);
      document.documentElement.classList.add("x-printing");
      const done = () => { document.documentElement.classList.remove("x-printing"); paper.remove(); };
      addEventListener("afterprint", done, { once: true });
      window.print();
      setTimeout(() => { if (!matchMedia("print").matches) done(); }, 60000);
    };
    return openDlg(`Side plan sheet for ${d.name} (${v.label})`, h("div", { class: "row", "data-free": true }, h("div", { class: "x-grow" }, plans.length > 4 ? find : null), btn("Print", print)), list);
  }

  window.tcgInsight = Object.freeze({ alertFor, weakSpots, compare, goals, goalDialog, goalsPanel, planCard, sheet });
})();
