// TCG tracker: the Tools tab (deckbuilding lab). Uses tcgTools (tools.js) for the maths and tcgUI (app.js) for
// helpers. Card groups and combos are kept per deck in settings `lab:<deckId>`; card data for the SWU curve and
// the Yu-Gi-Oh card types comes from the same APIs the Decks tab already uses.
(() => {
  "use strict";
  const M = window.tcgTools;
  const L = window.tcgLogic;
  const P = window.tcgPics;
  const U = window.tcgUI;
  const { h, fill, option, field, fail, safe, openDlg, closeDlg, confirmBox, choice, table } = U;
  const $ = (id) => document.getElementById(id);
  const pct = M.pct;
  const low = (s) => String(s || "").trim().toLowerCase();
  const keyOf = (c) => (c.name ? low(c.name) : L.cardId(c));
  const MAIN = { pokemon: ["pokemon", "trainer", "energy"], yugioh: ["main"], swu: ["main"] };

  const LAB = { deckId: null, versionId: null, first: true, hand: null, sims: {}, seed: 1, maxTurn: 5, size: null, target: 0.9, info: {}, pics: true };

  // ---------- data ----------
  const blank = () => ({ groups: [], combos: [], basics: [], hand: null, draw: null });
  async function loadCfg(deckId) { return Object.assign(blank(), (await platform.settings.get(`lab:${deckId}`)) || {}); }
  const saveCfg = (deckId, cfg) => platform.settings.set(`lab:${deckId}`, cfg);
  const newId = () => Math.random().toString(36).slice(2, 9);

  /** The main deck as [{ key, name, qty, section, card }] (same card in two sections adds up). */
  function mainCards(list, game) {
    const by = new Map();
    for (const c of list.filter((x) => MAIN[game].includes(x.section || MAIN[game][0]))) {
      const k = keyOf(c);
      const have = by.get(k);
      if (have) have.qty += c.qty; else by.set(k, { key: k, name: c.name || String(c.passcode || `${c.set} ${c.number}`), qty: c.qty, section: c.section, card: c });
    }
    return [...by.values()];
  }
  const groupCards = (cards, g) => { const s = new Set(g.keys); return cards.filter((c) => s.has(c.key)); };
  const copies = (cards, keys) => { const s = new Set(keys); return cards.reduce((a, c) => a + (s.has(c.key) ? c.qty : 0), 0); };

  // ---------- page ----------
  async function draw() {
    const view = $("view-tools");
    const G = U.game();
    const decks = (await U.decks()).filter((d) => !G || d.game === G);
    if (!decks.length) return fill(view, h("div", { class: "panel" }, h("h3", {}, "Deckbuilding tools"), h("p", { class: "muted" }, "Make a deck with a list first (Decks tab). The tools work on your saved lists."), testingCalcs(null)));
    if (!decks.some((d) => d.id === LAB.deckId)) { LAB.deckId = (decks.find((d) => d.active) || decks[0]).id; LAB.versionId = null; LAB.hand = null; LAB.sims = {}; }
    const d = decks.find((y) => y.id === LAB.deckId);
    const vs = await U.versions(d.id);
    const v = vs.find((y) => y.id === LAB.versionId) || vs[vs.length - 1] || null;
    if (!v || v.id !== LAB.versionId) { LAB.hand = null; LAB.sims = {}; }
    LAB.versionId = v ? v.id : null;
    const list = U.listOf(v);
    const cards = mainCards(list, d.game);
    const cfg = await loadCfg(d.id);
    LAB.pics = (await platform.settings.get("handPics")) !== false;
    const base = M.RULES[d.game];
    const rules = Object.assign({}, base, { hand: cfg.hand || base.hand, draw: cfg.draw || base.draw });
    const N = cards.reduce((a, c) => a + c.qty, 0);
    const ctx = { d, v, vs, list, cards, cfg, rules, N, G };

    const dsel = h("select", { class: "select select-sm w-md" }, decks.map((y) => option(y.id, `${y.name}${G ? "" : ` (${L.GAMES[y.game]})`}`, y.id === d.id)));
    dsel.onchange = () => { LAB.deckId = Number(dsel.value); LAB.versionId = null; draw().catch(fail); };
    const vsel = h("select", { class: "select select-sm w-sm" }, vs.map((y) => option(y.id, y.label, y === v)));
    vsel.onchange = () => { LAB.versionId = Number(vsel.value); draw().catch(fail); };
    const num = (value, onset, min, max) => { const i = h("input", { class: "input input-sm w-sm", type: "number", min, max, value }); i.onchange = () => onset(Number(i.value)); return i; };
    const setup = h("div", { class: "panel" },
      h("div", { class: "row" }, h("h3", {}, "Deckbuilding tools"), h("span", { class: "spacer" }),
        field("Deck", dsel), vs.length ? field("Version", vsel) : null),
      N ? h("div", { class: "row" },
        h("span", { class: "muted text-xs" }, `${N} cards in the ${d.game === "pokemon" ? "deck" : "main deck"}`),
        field("Opening hand", num(rules.hand, safe(async (n) => { cfg.hand = n > 0 ? n : null; await saveCfg(d.id, cfg); draw(); }), 1, 20)),
        field(`Draws a ${rules.turn.toLowerCase()}`, num(rules.draw, safe(async (n) => { cfg.draw = n > 0 ? n : null; await saveCfg(d.id, cfg); draw(); }), 0, 10)),
        d.game === "swu" ? null : field("You go", choice([["first", "First"], ["second", "Second"]], LAB.first ? "first" : "second", (w) => { LAB.first = w === "first"; LAB.sims = {}; draw().catch(fail); })),
        field(`${rules.turn}s shown`, num(LAB.maxTurn, (n) => { LAB.maxTurn = Math.min(10, Math.max(1, n || 5)); draw().catch(fail); }, 1, 10)),
        h("span", { class: "muted text-xs" }, seenText(rules, d.game))) : null);

    if (!N) return fill(view, setup, h("div", { class: "panel" }, h("p", { class: "muted" }, "This version has no main deck yet. Add its list in the Decks tab.")), testingPanel(ctx));
    const out = [setup, handPanel(ctx), groupsPanel(ctx), combosPanel(ctx), copiesPanel(ctx)];
    if (d.game === "pokemon") out.push(pokemonPanel(ctx));
    if (d.game === "yugioh") out.push(ygoPanel(ctx));
    if (d.game === "swu") out.push(swuPanel(ctx));
    out.push(testingPanel(ctx));
    fill(view, out);
  }
  function seenText(rules, game) {
    if (game === "swu") return `You see ${rules.hand} cards in round 1, then ${rules.draw} more each round.`;
    const f = M.seen(rules, 1, true);
    const s = M.seen(rules, 1, false);
    return `On your first turn you have seen ${f} cards going first, ${s} going second.`;
  }
  /** Columns: opening hand, then each turn's cards seen. */
  function columns(ctx) {
    const cols = [{ label: "Opening", n: ctx.rules.hand }];
    for (let t = 1; t <= LAB.maxTurn; t++) {
      const n = M.seen(ctx.rules, t, LAB.first);
      if (n !== cols[cols.length - 1].n) cols.push({ label: `${ctx.rules.turn} ${t}`, n });
    }
    return cols;
  }

  // ---------- groups: draw odds ----------
  function groupsPanel(ctx) {
    const { cfg, cards, N, d } = ctx;
    const cols = columns(ctx);
    const row = (name, K) => [name, K, ...cols.map((c) => pct(M.atLeast(N, K, c.n, 1))), pct(M.atLeast(N, K, ctx.rules.hand, 2)), M.expected(N, K, ctx.rules.hand).toFixed(2)];
    const head = ["Group", "Copies", ...cols.map((c) => `${c.label} (${c.n})`), "2+ in opening", "Expected in opening"];
    const groups = cfg.groups.map((g) => ({ g, K: copies(cards, g.keys) }));
    const hint = d.game === "yugioh" ? "e.g. Starters, Extenders, Hand traps, Board breakers" : d.game === "pokemon" ? "e.g. Basic Pokémon, Draw supporters, Search, Switching" : "e.g. 2-drops, Ramp, Removal, Space units";
    return h("div", { class: "panel" },
      h("div", { class: "row" }, h("h3", {}, "Draw odds"), h("span", { class: "muted text-xs" }, "Chance to see at least one, by the opening hand and each of your turns. Click a group to change it."),
        h("span", { class: "spacer" }), h("button", { class: "btn btn-sm", onclick: safe(() => editGroup(ctx, null)) }, "New group…")),
      groups.length ? h("div", { class: "tbl-wrap" }, table(head, groups.map((x) => row(x.g.name, x.K)), (i) => editGroup(ctx, groups[i].g)))
        : h("p", { class: "muted text-xs" }, `No groups yet. A group is a set of cards that do the same job (${hint}). Its odds count every copy of every card in it.`),
      h("details", {}, h("summary", { class: "text-xs muted clickable" }, `Every card (${cards.length})`),
        h("div", { class: "tbl-wrap" }, table(["Card", "Copies", ...cols.map((c) => c.label), "2+ in opening", "Expected in opening"], cards.slice().sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)).map((c) => row(c.name, c.qty))))));
  }
  async function editGroup(ctx, g) {
    const { cfg, cards, d } = ctx;
    const name = h("input", { class: "input input-sm w-md", value: g ? g.name : "", placeholder: "Group name" });
    const picked = new Set(g ? g.keys : []);
    const count = h("span", { class: "muted text-xs" });
    const recount = () => (count.textContent = `${cards.filter((c) => picked.has(c.key)).reduce((a, c) => a + c.qty, 0)} copies picked`);
    const boxes = L.SECTIONS[d.game].filter((s) => cards.some((c) => c.section === s)).map((s) => h("div", {}, h("h4", {}, L.SECTION_NAME[s]),
      cards.filter((c) => c.section === s).map((c) => {
        const cb = h("input", { type: "checkbox", class: "checkbox checkbox-xs", checked: picked.has(c.key) });
        cb.onchange = () => { if (cb.checked) picked.add(c.key); else picked.delete(c.key); recount(); };
        return h("label", { class: "card-line clickable" }, cb, h("span", { class: "q" }, c.qty), h("span", {}, c.name));
      })));
    recount();
    setTimeout(() => name.focus(), 0);
    const r = await openDlg(g ? `Group: ${g.name}` : "New group", h("div", { class: "row" }, field("Name", name), count), h("div", { class: "list-cols" }, boxes),
      h("div", { class: "row justify-end" }, g ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("delete") }, "Delete group") : null, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("save") }, "Save")));
    if (r === "delete") {
      const used = cfg.combos.filter((c) => c.reqs.some((q) => q.group === g.id));
      if (used.length && !(await confirmBox(`Delete ${g.name}?`, `It is used in ${used.length} combo${used.length > 1 ? "s" : ""}, which will lose it.`, "Delete"))) return;
      cfg.groups = cfg.groups.filter((x) => x !== g);
      for (const c of cfg.combos) c.reqs = c.reqs.filter((q) => q.group !== g.id);
      cfg.combos = cfg.combos.filter((c) => c.reqs.length);
    } else if (r === "save") {
      const nm = name.value.trim() || "Group";
      if (g) Object.assign(g, { name: nm, keys: [...picked] }); else cfg.groups.push({ id: newId(), name: nm, keys: [...picked] });
    } else return;
    LAB.sims = {};
    await saveCfg(d.id, cfg);
    await draw();
  }

  // ---------- combos: several things at once, brick rate ----------
  /** Exact when the combo's groups share no card, otherwise simulated. */
  function comboOdds(ctx, combo, n) {
    const groups = combo.reqs.map((q) => ctx.cfg.groups.find((g) => g.id === q.group)).filter(Boolean);
    const sets = groups.map((g) => new Set(g.keys));
    const disjoint = sets.every((s, i) => sets.every((t, j) => j <= i || ![...s].some((k) => t.has(k))));
    if (disjoint) return { p: M.allOf(ctx.N, combo.reqs.map((q, i) => ({ K: groups[i] ? copies(ctx.cards, groups[i].keys) : 0, min: q.min || 1 })), n), exact: true };
    return { p: sim(ctx, [combo], n).each[0], exact: false };
  }
  function lineOf(ctx, combo) {
    return { reqs: combo.reqs.map((q) => ({ keys: (ctx.cfg.groups.find((g) => g.id === q.group) || { keys: [] }).keys, min: q.min || 1 })) };
  }
  function sim(ctx, combos, n) {
    const k = `${combos.map((c) => c.id).join(",")}|${n}|${LAB.seed}`;
    if (!LAB.sims[k]) LAB.sims[k] = M.simulate(ctx.cards.map((c) => ({ key: c.key, qty: c.qty })), combos.map((c) => lineOf(ctx, c)), n, 20000, LAB.seed);
    return LAB.sims[k];
  }
  const comboText = (ctx, c) => c.reqs.map((q) => `${q.min || 1} ${(ctx.cfg.groups.find((g) => g.id === q.group) || { name: "?" }).name}`).join(" + ");
  function combosPanel(ctx) {
    const { cfg } = ctx;
    const cols = columns(ctx).slice(0, 3);
    const rows = cfg.combos.map((c) => {
      const odds = cols.map((col) => comboOdds(ctx, c, col.n));
      return [c.name, comboText(ctx, c), ...odds.map((o) => `${pct(o.p)}${o.exact ? "" : " ≈"}`)];
    });
    const any = cfg.combos.length ? cols.map((col) => sim(ctx, cfg.combos, col.n)) : [];
    return h("div", { class: "panel" },
      h("div", { class: "row" }, h("h3", {}, "Combos and brick rate"), h("span", { class: "muted text-xs" }, "A combo is what a hand needs to work, like 1 Starter + 1 Extender. One card never counts twice in a combo."),
        h("span", { class: "spacer" }), cfg.combos.length ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => { LAB.seed++; LAB.sims = {}; draw().catch(fail); } }, "Simulate again") : null,
        h("button", { class: "btn btn-sm", disabled: !cfg.groups.length, title: cfg.groups.length ? "" : "Make a group first", onclick: safe(() => editCombo(ctx, null)) }, "New combo…")),
      cfg.combos.length ? h("div", { class: "tbl-wrap" }, table(["Combo", "Needs", ...cols.map((c) => `${c.label} (${c.n})`)], rows, (i) => editCombo(ctx, cfg.combos[i]))) : h("p", { class: "muted text-xs" }, cfg.groups.length ? "No combos yet." : "Make a group or two first, then combos out of them."),
      any.length ? h("div", { class: "stats" }, cols.map((c, i) => h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, `${c.label}: any combo`), h("b", {}, pct(any[i].any)), h("span", { class: `text-xs ${any[i].any < 0.8 ? "bad" : "muted"}` }, `Bricks ${pct(1 - any[i].any)}`)))) : null,
      any.length ? h("p", { class: "muted text-xs" }, `"Any combo" and the ≈ rows are from ${any[0].trials.toLocaleString()} simulated hands (±${(100 * any[0].margin).toFixed(1)}%); the rest are exact.`) : null);
  }
  async function editCombo(ctx, c) {
    const { cfg, d } = ctx;
    const name = h("input", { class: "input input-sm w-md", value: c ? c.name : "", placeholder: "e.g. Full combo, Turn 1 board" });
    const reqs = (c ? c.reqs : [{ group: cfg.groups[0].id, min: 1 }]).map((q) => Object.assign({}, q));
    const box = h("div", { class: "flex-col gap-2" });
    const redraw = () => fill(box, reqs.map((q, i) => {
      const gs = h("select", { class: "select select-sm w-md" }, cfg.groups.map((g) => option(g.id, g.name, g.id === q.group)));
      gs.onchange = () => (q.group = gs.value);
      const n = h("input", { class: "input input-sm w-sm", type: "number", min: 1, max: 10, value: q.min || 1 });
      n.onchange = () => (q.min = Math.max(1, Number(n.value) || 1));
      return h("div", { class: "row" }, h("span", { class: "text-xs muted" }, "At least"), n, h("span", { class: "text-xs muted" }, "from"), gs,
        reqs.length > 1 ? h("button", { class: "btn btn-xs btn-ghost", onclick: () => { reqs.splice(i, 1); redraw(); } }, "Remove") : null);
    }), reqs.length < 5 ? h("button", { class: "btn btn-xs", onclick: () => { reqs.push({ group: cfg.groups[0].id, min: 1 }); redraw(); } }, "And…") : null);
    redraw();
    const r = await openDlg(c ? `Combo: ${c.name}` : "New combo", field("Name", name), box,
      h("div", { class: "row justify-end" }, c ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("delete") }, "Delete combo") : null, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("save") }, "Save")));
    if (r === "delete") cfg.combos = cfg.combos.filter((x) => x !== c);
    else if (r === "save") {
      const nm = name.value.trim() || "Combo";
      if (c) Object.assign(c, { name: nm, reqs }); else cfg.combos.push({ id: newId(), name: nm, reqs });
    } else return;
    LAB.sims = {};
    await saveCfg(d.id, cfg);
    await draw();
  }

  // ---------- hand simulator ----------
  function newHand(ctx) {
    const deck = M.shuffle(M.expand(ctx.cards.map((c) => ({ key: c.key, qty: c.qty }))), Math.random);
    const hand = deck.splice(0, ctx.rules.hand);
    const prizes = ctx.d.game === "pokemon" ? deck.splice(0, ctx.rules.prizes) : [];
    LAB.hand = { deck, hand, prizes, mulligans: 0, reveal: false, version: ctx.v.id };
  }
  function handPanel(ctx) {
    const { cfg, cards, d, rules } = ctx;
    const byKey = new Map(cards.map((c) => [c.key, c]));
    const panel = h("div", { class: "panel" });
    const redraw = () => {
      const H = LAB.hand && LAB.hand.version === ctx.v.id ? LAB.hand : null;
      const chip = (k) => {
        const gs = cfg.groups.filter((g) => g.keys.includes(k)).map((g) => g.name);
        const c = byKey.get(k) || { name: k };
        const el = h("span", { class: "hand-card", title: [c.name, ...gs].join(" · "), "data-context": `Card: ${c.name}` }, h("span", {}, c.name), gs.length ? h("small", {}, gs.join(" · ")) : null);
        const url = LAB.pics && c.card ? P.urlsOf(d.game, c.card)[0] : null;
        // The name shows until (and unless) its picture is there.
        if (url) {
          const img = h("img", { src: url, alt: c.name });
          img.onload = () => { el.classList.add("hand-pic"); el.classList.toggle("wide", img.naturalWidth > img.naturalHeight); el.firstChild.replaceWith(img); };
        }
        return el;
      };
      const met = H ? cfg.combos.filter((c) => M.meets(H.hand, lineOf(ctx, c))).map((c) => c.name) : [];
      const basics = new Set(cfg.basics);
      const noBasic = H && d.game === "pokemon" && cfg.basics.length && !H.hand.some((k) => basics.has(k));
      const drawOne = () => { H.hand.push(...H.deck.splice(0, rules.draw)); redraw(); };
      const mull = () => { const m = H.mulligans + 1; newHand(ctx); LAB.hand.mulligans = m; redraw(); };
      fill(panel,
        h("div", { class: "row" }, h("h3", {}, "Hand simulator"), h("span", { class: "spacer" }),
          h("button", { class: "btn btn-sm btn-primary", onclick: () => { LAB.hand = null; newHand(ctx); redraw(); } }, H ? "New hand" : "Draw a hand"),
          H ? h("button", { class: "btn btn-sm", disabled: !H.deck.length, onclick: drawOne }, rules.draw > 1 ? `Draw ${rules.draw}` : "Draw a card") : null,
          H && d.game !== "yugioh" ? h("button", { class: "btn btn-sm", disabled: d.game === "swu" && H.mulligans > 0, onclick: mull }, "Mulligan") : null,
          H && d.game === "pokemon" ? h("button", { class: "btn btn-sm btn-ghost", onclick: () => { H.reveal = !H.reveal; redraw(); } }, H.reveal ? "Hide prizes" : "Show prizes") : null,
          h("label", { class: "row-tight text-xs" }, h("input", { type: "checkbox", class: "checkbox checkbox-xs", checked: LAB.pics, onchange: safe(async (e) => { LAB.pics = e.target.checked; redraw(); await platform.settings.set("handPics", LAB.pics); }) }), "Pictures")),
        H ? h("div", { class: "hand" }, H.hand.map(chip)) : h("p", { class: "muted text-xs" }, "Draw an opening hand, then draw turn by turn. Under it are your odds of drawing each card from there."),
        H ? h("p", { class: "text-xs" }, h("span", { class: met.length ? "ok" : cfg.combos.length ? "bad" : "muted" }, cfg.combos.length ? (met.length ? `Makes: ${met.join(", ")}` : "No combo in this hand") : ""),
          h("span", { class: "muted" }, `${cfg.combos.length ? " · " : ""}${H.hand.length} in hand · ${H.deck.length} left in the deck${H.mulligans ? ` · ${H.mulligans} mulligan${H.mulligans > 1 ? "s" : ""}` : ""}`),
          noBasic ? h("span", { class: "bad" }, " · No Basic Pokémon: mulligan") : null) : null,
        H && d.game === "pokemon" ? h("div", {}, h("span", { class: "muted text-xs" }, "Prizes"), h("div", { class: "hand" }, H.reveal ? H.prizes.map(chip) : H.prizes.map(() => h("span", { class: "hand-card muted" }, "?")))) : null,
        H ? nextOdds(ctx, H) : null);
    };
    redraw();
    return panel;
  }

  /**
   * Odds of drawing each card in the coming turns, from the cards not seen yet. Face-down prizes count as unseen:
   * a missing copy may be prized, so it is not certain to be in the deck.
   */
  function nextOdds(ctx, H) {
    const { cfg, cards, rules } = ctx;
    const unseen = H.reveal ? H.deck : [...H.deck, ...H.prizes];
    const left = new Map();
    for (const k of unseen) left.set(k, (left.get(k) || 0) + 1);
    const turns = Array.from({ length: LAB.maxTurn }, (_, i) => i + 1).filter((t) => t === 1 || rules.draw * (t - 1) < H.deck.length);
    const row = (name, K) => [name, K, ...turns.map((t) => pct(M.atLeast(unseen.length, K, Math.min(H.deck.length, rules.draw * t), 1)))];
    const head = ["", "Left", ...turns.map((t) => (t === 1 ? "Next draw" : `In ${t} ${rules.turn.toLowerCase()}s`))];
    const rows = cards.map((c) => ({ c, K: left.get(c.key) || 0 })).sort((a, b) => b.K - a.K || a.c.name.localeCompare(b.c.name));
    return h("div", { class: "flex-col gap-2" },
      h("h4", {}, "Odds from this hand"),
      h("p", { class: "muted text-xs" }, `Chance to draw at least one, at ${rules.draw} ${rules.draw === 1 ? "card" : "cards"} a ${rules.turn.toLowerCase()} and no other draws or searches.${H.prizes.length && !H.reveal ? " Your face-down prizes are allowed for." : ""}`),
      cfg.groups.length ? h("div", { class: "tbl-wrap" }, table(["Group", ...head.slice(1)], cfg.groups.map((g) => row(g.name, g.keys.reduce((a, k) => a + (left.get(k) || 0), 0))))) : null,
      h("details", { open: LAB.oddsOpen !== false, ontoggle: (e) => (LAB.oddsOpen = e.target.open) }, h("summary", { class: "text-xs muted clickable" }, `Every card (${rows.length})`),
        h("div", { class: "tbl-wrap" }, table(["Card", ...head.slice(1)], rows.map((r) => row(r.c.name, r.K))))));
  }

  // ---------- how many copies ----------
  function copiesPanel(ctx) {
    const panel = h("div", { class: "panel" });
    const size = h("input", { class: "input input-sm w-sm", type: "number", min: 1, value: LAB.size || ctx.N });
    const target = h("input", { class: "input input-sm w-sm", type: "number", min: 1, max: 99, value: Math.round(LAB.target * 100) });
    const out = h("div", {});
    const redraw = () => {
      const N = Math.max(1, Number(size.value) || ctx.N);
      const tgt = Math.min(0.99, Math.max(0.01, (Number(target.value) || 90) / 100));
      LAB.size = N === ctx.N ? null : N;
      LAB.target = tgt;
      const cols = columns(ctx);
      const max = 10;
      const rows = M.copiesTable(N, max, cols.map((c) => c.n));
      fill(out, h("div", { class: "tbl-wrap" }, table(["Copies", ...cols.map((c) => `${c.label} (${c.n})`)], rows.map((r) => [r.copies > ctx.rules.maxCopies ? `${r.copies} (across cards)` : r.copies, ...r.odds.map((p) => h("span", { class: p >= tgt ? "ok" : "" }, pct(p)))]))),
        h("p", { class: "text-xs muted" }, cols.map((c) => { const k = M.copiesFor(N, c.n, tgt, 30); return `${c.label}: ${k ? `${k} copies` : "more than 30"}`; }).join(" · "), ` for ${Math.round(tgt * 100)}% to see one.`),
        N !== ctx.N ? null : h("p", { class: "text-xs muted" }, `Each card over the minimum: a 3-of in the opening hand goes from ${pct(M.atLeast(ctx.N, 3, ctx.rules.hand, 1))} at ${ctx.N} cards to ${pct(M.atLeast(ctx.N + 1, 3, ctx.rules.hand, 1))} at ${ctx.N + 1} and ${pct(M.atLeast(ctx.N + 5, 3, ctx.rules.hand, 1))} at ${ctx.N + 5}.`));
    };
    size.oninput = redraw;
    target.oninput = redraw;
    redraw();
    fill(panel, h("div", { class: "row" }, h("h3", {}, "How many copies?"), h("span", { class: "muted text-xs" }, "Chance to see at least one, for each number of copies (in one card or a group). Green meets the target."), h("span", { class: "spacer" }),
      field("Deck size", size), field("Target %", target)), out);
    return panel;
  }

  // ---------- Pokémon: mulligans and prizes ----------
  function pokemonPanel(ctx) {
    const { cfg, cards, N, d } = ctx;
    const b = copies(cards, cfg.basics);
    const mu = M.mulligan(N, b, ctx.rules.hand);
    const prize = cards.map((c) => Object.assign({ c }, M.prized(N, c.qty, ctx.rules.prizes))).sort((a, b2) => b2.all - a.all || b2.any - a.any || a.c.name.localeCompare(b2.c.name));
    const pick = safe(async () => {
      const picked = new Set(cfg.basics);
      const list = cards.filter((c) => c.section === "pokemon").map((c) => {
        const cb = h("input", { type: "checkbox", class: "checkbox checkbox-xs", checked: picked.has(c.key) });
        cb.onchange = () => (cb.checked ? picked.add(c.key) : picked.delete(c.key));
        return h("label", { class: "card-line clickable" }, cb, h("span", { class: "q" }, c.qty), h("span", {}, c.name));
      });
      if ((await openDlg("Which are Basic Pokémon?", h("p", { class: "muted text-xs" }, "Tick the Basics. Mulligan odds use them, and so does the sample hand."), list,
        h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(true) }, "Save")))) !== true) return;
      cfg.basics = [...picked];
      await saveCfg(d.id, cfg);
      await draw();
    });
    return h("div", { class: "panel" },
      h("div", { class: "row" }, h("h3", {}, "Mulligans and prizes"), h("span", { class: "spacer" }), h("button", { class: "btn btn-sm", onclick: pick }, cfg.basics.length ? `Basic Pokémon (${b})…` : "Pick your Basic Pokémon…")),
      cfg.basics.length ? h("div", { class: "stats" },
        h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Mulligan chance"), h("b", {}, pct(mu.p)), h("span", { class: "muted text-xs" }, `${b} Basics in ${N}`)),
        h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Mulligans per game"), h("b", {}, mu.expected.toFixed(2)), h("span", { class: "muted text-xs" }, "on average")),
        h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "One more Basic"), h("b", {}, pct(M.mulligan(N, b + 1, ctx.rules.hand).p)), h("span", { class: "muted text-xs" }, "mulligan chance"))) : h("p", { class: "muted text-xs" }, "Pick your Basic Pokémon to see how often you mulligan."),
      h("p", { class: "muted text-xs" }, `Prizes: a 1-of is prized ${pct(M.prized(N, 1, 6).any)} of games. Each row is the chance at least one copy, or every copy, ends up in your ${ctx.rules.prizes} prizes.`),
      h("div", { class: "tbl-wrap" }, table(["Card", "Copies", "At least 1 prized", "All prized", "Expected prized"], prize.map((p) => [p.c.name, p.c.qty, pct(p.any), h("span", { class: p.all >= 0.05 ? "bad" : p.all >= 0.01 ? "short" : "" }, pct(p.all, 2)), p.expected.toFixed(2)]))));
  }

  // ---------- Yu-Gi-Oh: card types ----------
  function ygoPanel(ctx) {
    const panel = h("div", { class: "panel" }, h("h3", {}, "Card types"), h("p", { class: "muted text-xs" }, "Loading card data from YGOPRODeck…"));
    (async () => {
      const filled = await U.ygoNames(ctx.list);
      const ids = [...new Set(filled.map((c) => c.passcode).filter(Boolean))];
      const info = new Map();
      for (let i = 0; i < ids.length; i += 40) {
        const j = await U.ygoApi(`/cardinfo.php?id=${ids.slice(i, i + 40).join(",")}`, 7 * 86400);
        for (const c of j.data || []) info.set(c.id, c);
      }
      const kind = (t) => (/spell/i.test(t) ? "Spell" : /trap/i.test(t) ? "Trap" : "Monster");
      const main = filled.filter((c) => c.section === "main");
      const by = { Monster: [], Spell: [], Trap: [] };
      const levels = new Map();
      for (const c of main) {
        const i = info.get(c.passcode);
        if (!i) continue;
        by[kind(i.type)].push(c);
        if (kind(i.type) === "Monster" && i.level != null) levels.set(i.level, (levels.get(i.level) || 0) + c.qty);
      }
      const extra = filled.filter((c) => c.section === "extra").reduce((a, c) => a + c.qty, 0);
      const known = Object.values(by).flat().length;
      const unknown = main.filter((c) => !info.get(c.passcode)).map((c) => c.name || c.passcode);
      const addGroup = safe(async (name, list) => {
        ctx.cfg.groups.push({ id: newId(), name, keys: [...new Set(list.map(keyOf))] });
        LAB.sims = {};
        await saveCfg(ctx.d.id, ctx.cfg);
        await draw();
      });
      const n = (l) => l.reduce((a, c) => a + c.qty, 0);
      fill(panel, h("div", { class: "row" }, h("h3", {}, "Card types"), h("span", { class: "muted text-xs" }, `Main ${ctx.N} · Extra ${extra}`)),
        known ? h("div", { class: "stats" }, Object.entries(by).map(([k, l]) => h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, `${k}s`), h("b", {}, n(l)),
          h("span", { class: "muted text-xs" }, `${pct(M.atLeast(ctx.N, n(l), ctx.rules.hand, 1))} to open one `), l.length ? h("button", { class: "btn btn-xs btn-ghost", onclick: () => addGroup(`${k}s`, l) }, "Make a group") : null)))
          : h("p", { class: "muted text-xs" }, "No card data found (the list needs passcodes or exact names)."),
        unknown.length ? h("p", { class: "text-xs short" }, `No data for: ${unknown.join(", ")}`) : null,
        levels.size ? h("p", { class: "text-xs muted" }, "Monster levels: ", [...levels].sort((a, b) => a[0] - b[0]).map(([lv, q]) => `Lv ${lv} × ${q}`).join(" · ")) : null);
    })().catch((e) => fill(panel, h("h3", {}, "Card types"), h("p", { class: "muted text-xs" }, `Card data couldn't load (${String(e.message || e)}).`)));
    return panel;
  }

  // ---------- Star Wars Unlimited: curve and aspects ----------
  function swuPanel(ctx) {
    const panel = h("div", { class: "panel" }, h("h3", {}, "Curve and aspects"), h("p", { class: "muted text-xs" }, "Loading card data from swu-db.com…"));
    (async () => {
      const filled = await U.swuNames(ctx.list);
      const { find } = await window.tcgCards.load("swu");
      const have = filled.filter((c) => c.section === "leader" || c.section === "base").flatMap((c) => (find(c) || {}).aspects || []);
      const cap = (k) => (k ? k[0].toUpperCase() + k.slice(1) : k);
      const main = filled.filter((c) => c.section === "main").map((c) => { const i = find(c) || {}; return { qty: c.qty, name: c.name, cost: i.cost, type: cap(i.kind), aspects: i.aspects || [], arenas: i.arenas || [] }; });
      const r = M.swuCurve(main, have);
      const chart = h("div", { class: "chart" });
      const leaderBase = filled.filter((c) => c.section === "leader" || c.section === "base").map((c) => c.name).join(" + ");
      fill(panel, h("div", { class: "row" }, h("h3", {}, "Curve and aspects"), h("span", { class: "muted text-xs" }, leaderBase ? `${leaderBase}: ${have.join(", ") || "no aspects found"}` : "No leader or base in this list")),
        h("div", { class: "stats" },
          h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Average cost"), h("b", {}, r.average.toFixed(2)), r.off.length ? h("span", { class: "muted text-xs" }, `${r.averageWithPenalty.toFixed(2)} with aspect penalties`) : null),
          h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Types"), h("span", { class: "text-sm" }, Object.entries(r.types).map(([t, q]) => `${t} ${q}`).join(" · "))),
          h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Units by arena"), h("span", { class: "text-sm" }, `Ground ${r.arenas.Ground} · Space ${r.arenas.Space}`)),
          h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, "Aspect icons"), h("span", { class: "text-sm" }, Object.entries(r.aspects).map(([t, q]) => `${t} ${q}`).join(" · ") || "—"))),
        chart,
        r.off.length ? h("div", {}, h("p", { class: "text-xs" }, h("span", { class: "short" }, `${r.off.reduce((a, o) => a + o.qty, 0)} cards cost more off-aspect`), h("span", { class: "muted" }, " (+2 for each aspect icon your leader and base don't have):")),
          h("div", { class: "tbl-wrap" }, table(["Card", "Copies", "Missing", "Extra cost"], r.off.map((o) => [o.name, o.qty, o.missing.join(", "), `+${o.penalty}`])))) : h("p", { class: "ok text-xs" }, "Every card is on-aspect."));
      platformKit.charts.bar(chart, r.curve.map((q, i) => ({ label: i === 7 ? "7+" : String(i), value: q })), { label: "Cards by cost" });
    })().catch((e) => fill(panel, h("h3", {}, "Curve and aspects"), h("p", { class: "muted text-xs" }, `Card data couldn't load (${String(e.message || e)}).`)));
    return panel;
  }

  // ---------- testing maths ----------
  const range = (w, n) => { const r = M.wilson(w, n); return r ? `${pct(r[0], 0)}–${pct(r[1], 0)}` : "—"; };
  const verdict = (c) => (!c ? "—" : c.p < 0.01 ? "Almost surely real" : c.p < 0.05 ? "Likely real" : c.p < 0.2 ? "Maybe, play more" : "Could be luck");
  function testingPanel(ctx) {
    const panel = h("div", { class: "panel" }, h("h3", {}, "Testing maths"));
    (async () => {
      const { matches, games } = await U.loadAll(ctx.d.game);
      const ms = matches.filter((m) => m.deck_id === ctx.d.id && m.result);
      const s = L.summary(ms, games);
      const vrows = [];
      let prev = null;
      for (const v of ctx.vs) {
        const vm = ms.filter((m) => m.version_id === v.id);
        if (!vm.length) continue;
        const w = vm.filter((m) => m.result === "win").length;
        const c = prev ? M.compare(w, vm.length, prev.w, prev.n) : null;
        vrows.push([v.label, vm.length, pct(w / vm.length), range(w, vm.length), prev ? `${c.diff >= 0 ? "+" : ""}${(100 * c.diff).toFixed(1)} vs ${prev.label}` : "", prev ? `${verdict(c)} (p ${c.p.toFixed(2)})` : ""]);
        prev = { w, n: vm.length, label: v.label };
      }
      const mu = L.matchups(ms, games, 0).filter((r) => r.matches.n >= 3);
      const fs = s.first.n && s.second.n ? M.compare(s.first.w, s.first.n, s.second.w, s.second.n) : null;
      const box = (label, r) => h("div", { class: "stat-box" }, h("span", { class: "muted text-xs" }, label), h("b", {}, r.n ? pct(r.w / r.n) : "—"), h("span", { class: "muted text-xs" }, r.n ? `95% range ${range(r.w, r.n)} · ${r.n}` : "no games"));
      fill(panel, h("div", { class: "row" }, h("h3", {}, "Testing maths"), h("span", { class: "muted text-xs" }, `${ctx.d.name}: how sure you can be about its numbers. The range is where the true win rate most likely is.`)),
        ms.length ? [
          h("div", { class: "stats" }, box("Match win rate", s.matches), box("Games going first", s.first), box("Games going second", s.second)),
          fs ? h("p", { class: "text-xs muted" }, `First vs second: ${verdict(fs).toLowerCase()} (p ${fs.p.toFixed(2)}).`) : null,
          vrows.length > 1 ? h("div", { class: "tbl-wrap" }, table(["Version", "Matches", "Win rate", "95% range", "Change", "Is the change real?"], vrows)) : null,
          mu.length ? h("details", {}, h("summary", { class: "text-xs muted clickable" }, `Matchups with 3+ matches (${mu.length})`),
            h("div", { class: "tbl-wrap" }, table(["Opponent", "Matches", "Win rate", "95% range"], mu.map((r) => [r.opp, r.matches.n, pct(r.matches.w / r.matches.n), range(r.matches.w, r.matches.n)])))) : null,
        ] : h("p", { class: "muted text-xs" }, "No finished matches with this deck yet."),
        testingCalcs(s.matches.n ? s.matches.w / s.matches.n : null));
    })().catch((e) => fill(panel, h("h3", {}, "Testing maths"), h("p", { class: "muted text-xs" }, String(e.message || e))));
    return panel;
  }
  /** Calculators that need no deck: game → Bo3 match odds, making the cut, matches needed. */
  function testingCalcs(matchRate) {
    const num = (v, min, max) => h("input", { class: "input input-sm w-sm", type: "number", min, max, value: v });
    const g = num(55, 1, 99);
    const rounds = num(6, 1, 15);
    const need = num(5, 0, 15);
    const mw = num(matchRate != null ? Math.round(matchRate * 100) : 60, 1, 99);
    const margin = num(10, 1, 50);
    const o1 = h("p", { class: "text-xs" });
    const o2 = h("p", { class: "text-xs" });
    const o3 = h("p", { class: "text-xs" });
    const redraw = () => {
      const p = Math.min(0.99, Math.max(0.01, Number(g.value) / 100));
      o1.textContent = `Bo3 match win: ${pct(M.bo3(p))} (Bo1: ${pct(p)}).`;
      const r = Math.max(1, Number(rounds.value) | 0);
      const n = Math.min(r, Math.max(0, Number(need.value) | 0));
      const q = Math.min(0.99, Math.max(0.01, Number(mw.value) / 100));
      o2.textContent = `${pct(M.atLeastWins(r, n, q))} to win ${n}+ of ${r}. Records: ${M.records(r, q).filter((x) => x.p >= 0.005).map((x) => `${x.wins}-${r - x.wins} ${pct(x.p, 0)}`).join(" · ")}.`;
      const e = Math.min(0.5, Math.max(0.01, Number(margin.value) / 100));
      o3.textContent = `About ${M.matchesNeeded(e).toLocaleString()} matches to know a win rate within ±${Math.round(e * 100)}% (95% sure). ±5% needs ${M.matchesNeeded(0.05)}, ±10% needs ${M.matchesNeeded(0.1)}.`;
    };
    for (const i of [g, rounds, need, mw, margin]) i.oninput = redraw;
    redraw();
    return h("details", { open: matchRate == null ? true : null }, h("summary", { class: "text-xs muted clickable" }, "Calculators"),
      h("div", { class: "flex-col gap-2" },
        h("div", { class: "row" }, field("Game win %", g), o1),
        h("div", { class: "row" }, field("Rounds", rounds), field("Wins for top cut", need), field("Match win %", mw), o2),
        h("div", { class: "row" }, field("Margin ±%", margin), o3)));
  }

  /** Have the tab show this version next (Test hands on the Decks tab). */
  function show(deckId, versionId) { Object.assign(LAB, { deckId, versionId, hand: null, sims: {} }); }

  window.tcgLab = { draw, show };
})();
