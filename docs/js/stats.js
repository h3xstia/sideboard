// Stats (window.tcgStats): one finding in words, the main numbers, matchups, the trend, and what lost games.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, option, field, fail, table, T } = U;
  const { seg, matchupRows, when, link, head, pctOf } = window.tcgParts;
  const view = document.getElementById("view-stats");
  const F = { deck: "", version: "", format: "", from: "", to: "", etype: "" };
  const V = { window: 10, all: false, min: 1, filters: false };
  const again = () => draw().catch(fail);
  let run = 0;

  async function draw() {
    const mine = ++run;
    const G = U.game();
    const decks = (await U.decks()).filter((d) => !G || d.game === G);
    if (F.deck && !decks.some((d) => String(d.id) === F.deck)) F.deck = F.version = "";
    const versions = F.deck ? await U.versions(Number(F.deck)) : [];
    const data = await U.loadAll(G);
    const { games } = data;
    const types = new Map((await U.all(`SELECT id, type FROM ${T("events")} ORDER BY id`)).map((e) => [e.id, e.type]));
    const allV = await U.all(`SELECT v.*, d.name AS deck FROM ${T("versions")} v JOIN ${T("decks")} d ON d.id = v.deck_id ${G ? "WHERE d.game = $1" : ""} ORDER BY v.id`, G ? [G] : []);
    if (mine !== run) return;
    const matches = data.matches.filter((m) => (!F.deck || String(m.deck_id) === F.deck) && (!F.version || String(m.version_id) === F.version) && (!F.format || m.format === F.format)
      && (!F.from || m.day >= F.from) && (!F.to || m.day <= F.to) && (!F.etype || (F.etype === "testing" ? !m.event_id || types.get(m.event_id) === "testing" : types.get(m.event_id) === F.etype)));
    const s = L.summary(matches, games);
    const filters = h("div", { class: "row s-top" }, filterRow(decks, versions), h("span", { class: "spacer" }), link("Testing groups", () => U.showTab("groups")));
    if (!s.matches.n) return fill(view, filters, h("p", { class: "muted" }, data.matches.length ? "No finished matches fit these filters." : "Finish a match and your win rates show here."));
    const mu = L.matchups(matches, games, V.min).filter((r) => !r.hidden);
    const tags = lostTags(matches, games);
    const steps = L.versionSteps(matches, games, allV);
    const deckOf = new Map(allV.map((v) => [v.deck_id, v.deck]));
    fill(view, h("h2", { class: "find" }, finding(s)), filters,
      h("div", { class: "kp num" }, [[s.matches, `of ${s.matches.n} ${s.matches.n === 1 ? "match" : "matches"}`], [s.first, "of games going first"], [s.second, "of games going second"], [s.game1, "of game 1s"], [s.game23, "after siding"]].map(([r, t]) => h("div", {}, h("b", {}, pctOf(r)), h("span", {}, t)))),
      h("div", { class: "g2" },
        h("section", { id: "s-matchups" }, head("Matchups", h("span", { class: "muted text-sm" }, "Match win rate, most played first")), mu.length ? matchupRows(V.all ? mu : mu.slice(0, 10)) : h("p", { class: "muted" }, `No matchup has ${V.min} games yet.`),
          h("p", { class: "muted text-sm mr-note" }, "Bars start at 50%. The thin line is the likely range: the fewer matches, the wider it gets. Open a matchup for its games."),
          mu.length > 10 ? link(V.all ? "Show the 10 most played" : `Show all ${mu.length}`, () => { V.all = !V.all; again(); }) : null),
        h("div", {}, trend(matches),
          h("section", { id: "s-tags" }, head("What lost you games"), tags.length ? bars(tags) : h("p", { class: "muted text-sm" }, "Tag a lost game when you log it, and the reasons add up here."), tagTable(matches, games)))),
      steps.length ? h("section", { id: "s-versions" }, head("Which deck change helped"), versionTable(steps, deckOf)) : null,
      h("details", { class: "s-more" }, h("summary", {}, h("h2", {}, "More numbers")), h("div", { class: "tbl-wrap" }, table(["", "Win rate", "Of"], [["Games won", s.games, "games"], ["Matches after winning the die roll", s.rollWon, "matches"], ["Matches after losing the die roll", s.rollLost, "matches"], ["Chose to go first", s.choseFirst, "rolls won"]].map(([t, r, of]) => [t, pctOf(r), `${r.n} ${of}`])))));
  }

  /** The most telling thing in the numbers, in one sentence. */
  function finding(s) {
    const p = (r) => Math.round((100 * r.w) / r.n);
    const enough = s.first.n >= 5 && s.second.n >= 5;
    const gap = enough ? p(s.first) - p(s.second) : 0;
    if (gap > 5) return `You win ${p(s.first)}% of games going first, and only ${p(s.second)}% going second.`;
    if (gap < -5) return `You do better going second: ${p(s.second)}% of games, against ${p(s.first)}% going first.`;
    return `You win ${p(s.matches)}% of your matches${enough ? ", first or second" : ""}.`;
  }

  // ---------- filters ----------
  function filterRow(decks, versions) {
    const sel = (key, opts, label) => {
      const el = h("select", { class: "select w-full" }, opts.map(([v, t]) => option(v, t, String(F[key]) === String(v))));
      el.onchange = () => { F[key] = el.value; if (key === "deck") F.version = ""; again(); };
      return field(label, el);
    };
    const date = (key, label) => { const i = h("input", { class: "input w-full", type: "date", value: F[key] }); i.onchange = () => { F[key] = i.value; again(); }; return field(label, i); };
    const formats = [...new Set(decks.flatMap((d) => [...L.FORMATS[d.game], d.format].filter(Boolean)))];
    const min = h("input", { class: "input w-full", type: "number", min: 1, value: V.min });
    min.onchange = () => { V.min = Math.max(1, Number(min.value) || 1); again(); };
    const kinds = [["", "Any event"], ["testing", "Testing"], ["locals", "Locals"], ["regional", "Regional"], ["online", "Online"]];
    const deck = decks.find((d) => String(d.id) === F.deck);
    const version = versions.find((v) => String(v.id) === F.version);
    const on = [deck && `${deck.name}${version ? ` ${version.label}` : ""}`, F.format, F.from && `from ${when(F.from)}`, F.to && `to ${when(F.to)}`, F.etype && kinds.find(([k]) => k === F.etype)[1].toLowerCase(), V.min > 1 && `matchups with ${V.min}+ games`].filter(Boolean);
    return h("details", { class: "s-filters", open: V.filters || null, ontoggle: (e) => (V.filters = e.target.open) }, h("summary", {}, h("b", {}, "Filters "), h("span", { class: "muted" }, on.length ? on.join(", ") : "every match")),
      h("div", { class: "lg-fields" }, sel("deck", [["", "Every deck"], ...decks.map((d) => [d.id, d.name])], "Deck"), F.deck ? sel("version", [["", "Every version"], ...versions.map((v) => [v.id, v.label])], "Version") : null,
        sel("format", [["", "Every format"], ...formats.map((f) => [f, f])], "Format"), sel("etype", kinds, "Event type"), date("from", "From"), date("to", "To"), field("Matchups with at least (games)", min)),
      on.length ? link("Clear filters", () => { Object.assign(F, { deck: "", version: "", format: "", from: "", to: "", etype: "" }); V.min = 1; again(); }) : null);
  }

  // ---------- the trend ----------
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };
  /** Win rate over the last few matches, match by match. Point at it, or use the arrow keys, to read a match. */
  function trend(matches) {
    const all = L.trend(matches, V.window);
    const pts = all.length >= V.window ? all.slice(V.window - 1) : [];
    const pick = seg([[5, "5"], [10, "10"], [20, "20"], [50, "50"]], V.window, (v) => { V.window = v; again(); }, "Matches in each point");
    const title = h("h2", {}, `Last ${V.window} matches, rolling`);
    if (pts.length < 2) return h("section", { id: "s-trend" }, h("div", { class: "hd" }, title, pick), h("p", { class: "muted text-sm" }, `This needs at least ${V.window + 1} finished matches.`));
    const W = 400;
    const H = 170;
    const X = (i) => (i / (pts.length - 1)) * W;
    const Y = (p) => H - 5 - (p / 100) * (H - 10);
    const value = h("b", { class: "num tr-v" });
    const at = h("span", {});
    const dot = svg("circle", { r: 4.5, class: "tr-dot" });
    const hair = svg("path", { class: "tr-hair" });
    const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "tr", role: "img", tabindex: "0", "aria-label": `Win rate over the last ${V.window} matches: now ${Math.round(pts[pts.length - 1].pct)}%, lowest ${Math.round(Math.min(...pts.map((p) => p.pct)))}%, highest ${Math.round(Math.max(...pts.map((p) => p.pct)))}%` },
      svg("path", { d: `M0 ${Y(50)}H${W}`, class: "tr-mid" }), hair, svg("path", { d: pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(p.pct).toFixed(1)}`).join(""), class: "tr-line" }), dot);
    let now = pts.length - 1;
    const show = (i, held) => {
      now = Math.max(0, Math.min(pts.length - 1, i));
      value.textContent = `${Math.round(pts[now].pct)}%`;
      at.textContent = now === pts.length - 1 ? "Now" : when(pts[now].day);
      dot.setAttribute("cx", X(now));
      dot.setAttribute("cy", Y(pts[now].pct));
      hair.setAttribute("d", held ? `M${X(now)} 0V${H}` : "");
    };
    chart.addEventListener("pointermove", (e) => { const r = chart.getBoundingClientRect(); show(Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1)), true); });
    chart.addEventListener("pointerdown", (e) => { const r = chart.getBoundingClientRect(); show(Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1)), true); });
    chart.addEventListener("pointerleave", () => show(pts.length - 1));
    chart.addEventListener("blur", () => show(pts.length - 1));
    chart.addEventListener("keydown", (e) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by) { e.preventDefault(); show(now + by, true); } });
    show(now);
    return h("section", { id: "s-trend" }, h("div", { class: "hd" }, title, value), chart, h("div", { class: "tr-x muted text-sm" }, h("span", {}, when(pts[0].day)), h("span", {}, "line marks 50%"), at), pick);
  }

  // ---------- tags and versions ----------
  /** How many lost games or matches carry each tag, most first. */
  function lostTags(matches, games) {
    const by = new Map(matches.map((m) => [m.id, m]));
    const n = new Map();
    const count = (tags) => { for (const t of new Set(L.tagList(tags))) n.set(t, (n.get(t) || 0) + 1); };
    for (const m of matches) if (m.result === "loss") count(m.tags);
    for (const g of games) if (g.result === "loss" && by.has(g.match_id)) count(g.tags);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6);
  }
  const bars = (rows) => rows.map(([t, n]) => h("div", { class: "od" }, h("b", {}, t), h("span", {}, h("span", { class: "br", style: `width:${(100 * n) / rows[0][1]}%` })), h("b", { class: "r num" }, n)));
  function tagTable(matches, games) {
    const rows = L.tagStats(matches, games);
    return rows.length ? h("details", { class: "s-tagt" }, h("summary", { class: "muted text-sm" }, "Win rate with each tag"), h("div", { class: "tbl-wrap" }, table(["Tag", "Matches", "Win rate when it happens"], rows.map((t) => [t.tag, t.count, L.pctText(t.win)])))) : null;
  }
  function versionTable(steps, deckOf) {
    const delta = (d) => (d == null ? "" : h("b", {}, `${d > 0 ? "+" : ""}${d} pts`));
    const what = (s) => (s.prev ? [s.note, s.changes.join(", ")].filter(Boolean).join(": ") || "no list change" : "first version");
    return h("div", { class: "tbl-wrap" }, table(["Version", "What changed", "Matches", "Match win", "Change", "Game win", "Change", "Going first", "Going second"], steps.map((s) => [
      `${deckOf.get(s.deck_id) || ""} ${s.label}`, h("span", { class: "text-sm", title: s.changes.join("\n") }, what(s)), s.stats.matches.n, L.pctText(s.stats.matches), delta(s.matchDelta), L.pctText(s.stats.games), delta(s.gameDelta), L.pctText(s.stats.first), L.pctText(s.stats.second)])));
  }

  window.tcgStats = Object.freeze({ draw });
})();
