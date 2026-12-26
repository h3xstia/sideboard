// Deck building tools: the screens (window.tcgDeckTools). The numbers come from deck-math.js and synergy.js.
// Each panel draws itself into an element from a context, so the deck page decides where they go:
//   ctx = {
//     deck, version,                 the rows from the database
//     list(), setList(list),         the list being edited, and changing it (with undo)
//     saved(),                       the version's list as saved, to compare the edit with
//     find(row), cards(),            the game's card list: a list row's card or null, and every card (null while loading)
//     cfg, save(patch),              the deck's saved tool settings (`lab:<deckId>`), and changing some of them
//     plans(), savePlan(plan), removePlan(plan), faced()    side plans, and { opponent: matches played }
//     earlier(),                     { label, plans } of the last version before this one that has side plans, or null
//     parse(text),                   a pasted list or share link → { list, bad }
//     legal(card),                   may the card be played in the deck's format?
//   }
// tcgDeckTools.changed() redraws what is on screen after the list changed. The last part of this file makes that context
// for the open deck (tcgDecks, builder.js) and puts the panels on its page.
(() => {
  "use strict";
  const K = window.tcgDeckMath;
  const M = window.tcgTools;
  const L = window.tcgLogic;
  const C = window.tcgCards;
  const S = window.tcgSynergy;
  const { h, fill, option, safe } = window.tcgUI;
  const pct = (p, d = 0) => M.pct(p, d);
  const say = (text, how = "info") => window.platform.notify(text, how);
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  const live = new Map(); // element → its draw function
  /** Draw a panel now and again on changed(), for as long as it is on the page. */
  function mount(el, draw) {
    live.set(el, draw);
    draw();
    return el;
  }
  function changed() { for (const [el, draw] of live) if (el.isConnected) draw(); else live.delete(el); }

  // ---------- pieces ----------
  const btn = (label, onclick, cls = "", attrs = {}) => h("button", { type: "button", class: `dt-btn ${cls}`, onclick: safe(onclick), ...attrs }, label);
  const link = (label, onclick, attrs = {}) => h("button", { type: "button", class: "dt-link", onclick: safe(onclick), ...attrs }, label);
  const head = (title, note, ...right) => h("div", { class: "dt-head" }, h("h2", {}, title), note ? h("span", { class: "dt-mute" }, note) : null, ...right);
  const empty = (text) => h("p", { class: "dt-mute" }, text);
  /** A bar with its label and number. */
  const bar = (label, n, share, text) => h("div", { class: "dt-bar" }, h("span", {}, label), h("i", { style: `width:${Math.max(n ? 1 : 0, 100 * share).toFixed(1)}%` }), h("b", {}, text ?? n));
  const stepper = (label, value, min, max, onset) => h("span", { class: "dt-step", role: "group", "aria-label": label },
    h("button", { type: "button", "aria-label": `${label}: fewer`, disabled: value <= min, onclick: safe(() => onset(value - 1)) }, "−"), h("b", {}, value),
    h("button", { type: "button", "aria-label": `${label}: more`, disabled: value >= max, onclick: safe(() => onset(value + 1)) }, "+"));

  const rulesOf = (ctx) => { const r = M.RULES[ctx.deck.game]; return { ...r, hand: ctx.cfg.hand || r.hand, draw: ctx.cfg.draw || r.draw }; };
  const pileOf = (ctx, list = ctx.list()) => K.drawPile(list, ctx.deck.game);
  /** Pokémon: the Basics in the deck, from the card list, or the ones picked by hand while it isn't there. */
  function basicsOf(ctx, pile) {
    if (ctx.deck.game !== "pokemon") return null;
    const own = pile.filter((c) => { const card = ctx.find(c.card); return card && card.kind === "pokemon" && card.sub === "Basic"; }).map((c) => c.key);
    return new Set(own.length ? own : ctx.cfg.basics || []);
  }
  const meterOf = (ctx, list) => { const pile = pileOf(ctx, list); return K.brickMeter(pile, ctx.cfg.roles || {}, { hand: rulesOf(ctx).hand, rule: ctx.cfg.rule, basics: basicsOf(ctx, pile) }); };
  /** "+1.4" against the saved list, or "" when nothing changed. */
  function moved(ctx, now) {
    const was = ctx.saved && ctx.saved();
    if (!was || !was.length) return "";
    const d = 100 * (now.p - meterOf(ctx, was).p);
    return Math.abs(d) < 0.05 ? "" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} since your last save`;
  }

  // ---------- brick meter ----------
  /** The line that sits over the deck while you edit: the meter, and the maybe pile behind a button. */
  function strip(el, ctx, open, winning) {
    const drawer = h("div", { class: "dtl dt-drawer hidden" });
    let shown = false;
    return mount(el, () => {
      const n = (ctx.cfg.maybe || []).length;
      const toggle = h("button", { type: "button", class: "dt-strip dt-strip-maybe", "aria-expanded": String(shown), onclick: () => { shown = !shown; drawer.classList.toggle("hidden", !shown); toggle.setAttribute("aria-expanded", String(shown)); if (shown) maybe(drawer, ctx); } }, h("span", {}, "Maybe pile"), h("b", {}, n));
      if (!pileOf(ctx).length) return fill(el, h("div", { class: "dt-strips" }, winning ? h("button", { type: "button", class: "dt-strip dt-strip-meter", onclick: safe(winning) }, "See what's winning, or start from a top list") : null, toggle), drawer);
      const r = meterOf(ctx);
      const text = r.tagged ? [h("b", {}, pct(r.p, 1)), h("span", {}, "playable hands"), h("i", { class: "dt-gauge", "aria-hidden": "true" }, h("i", { style: `width:${100 * r.p}%` })), h("span", { class: "dt-mute" }, moved(ctx, r))]
        : [h("span", {}, "Tag your starters and bricks to see how often this deck opens a playable hand.")];
      fill(el, h("div", { class: "dt-strips" }, h("button", { type: "button", class: "dt-strip dt-strip-meter", title: "Open the brick meter", onclick: safe(open) }, text), toggle), drawer);
    });
  }
  function meter(el, ctx) {
    let all = false;
    const draw = () => {
      const pile = pileOf(ctx);
      if (!pile.length) return fill(el, head("Brick meter"), empty("Add cards to this deck first."));
      const roles = ctx.cfg.roles || {};
      const rule = { ...K.RULE, ...(ctx.cfg.rule || {}) };
      const { hand } = rulesOf(ctx);
      const r = meterOf(ctx);
      const setRole = async (key, role) => { const next = { ...(ctx.cfg.roles || {}) }; if (next[key] === role) delete next[key]; else next[key] = role; await ctx.save({ roles: next }); changed(); };
      const setRule = (k) => async (n) => { await ctx.save({ rule: { ...(ctx.cfg.rule || {}), [k]: n } }); changed(); };
      const why = [["No starter", r.noStarter], ["Not enough extenders", r.noExtender], ["Too many bricks", r.bricked]].filter(([, p]) => p > 0.0005);
      const rows = pile.slice().sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
      const shown = all || rows.length <= 12 ? rows : rows.slice(0, 12);
      fill(el, head("Brick meter", `Opening hand of ${hand}`),
        r.tagged ? h("div", { class: "dt-meter" },
          h("div", { class: "dt-score" }, h("b", {}, pct(r.p, 1)), h("span", {}, "of opening hands are playable"), h("span", { class: "dt-mute" }, moved(ctx, r))),
          h("div", {}, why.length ? why.map(([label, p]) => bar(label, p, p, pct(p, 1))) : empty("Every hand is playable with these tags."),
            r.redraw > 0.0005 ? h("p", { class: "dt-mute" }, `${pct(r.redraw, 1)} of first hands have no Basic Pokémon and are drawn again. The odds are for the hand you keep.`) : null,
            ctx.deck.game === "swu" ? h("p", { class: "dt-mute" }, `With your one mulligan, used on every bad hand: ${pct(1 - (1 - r.p) ** 2, 1)}.`) : null))
          : empty("Tag the cards below. Starters get your deck going by themselves, extenders carry it on, and bricks are cards you don't want to open."),
        h("div", { class: "dt-rule" }, h("span", {}, "A playable hand has at least"), stepper("Starters", rule.starters, 0, 3, setRule("starters")), h("span", {}, rule.starters === 1 ? "starter," : "starters,"),
          stepper("Extenders", rule.extenders, 0, 3, setRule("extenders")), h("span", {}, `${rule.extenders === 1 ? "extender" : "extenders"} and at most`), stepper("Bricks", rule.bricks, 0, 5, setRule("bricks")), h("span", {}, rule.bricks === 1 ? "brick." : "bricks.")),
        h("p", { class: "dt-mute dt-num" }, `${plural(r.copies.starter, "starter")}, ${plural(r.copies.extender, "extender")}, ${plural(r.copies.brick, "brick")} and ${plural(r.copies.other, "other card")}`),
        h("ul", { class: "dt-tags" }, shown.map((c) => h("li", {}, h("span", { class: "dt-qty" }, c.qty), h("span", { class: "dt-name" }, c.name),
          h("span", { class: "dt-pick", role: "group", "aria-label": `What ${c.name} is` }, Object.entries(K.ROLES).map(([role, label]) => h("button", { type: "button", "aria-pressed": String(roles[c.key] === role), onclick: safe(() => setRole(c.key, role)) }, label)))))),
        shown.length < rows.length ? link(`Show all ${rows.length} cards`, () => { all = true; draw(); }) : null);
    };
    return mount(el, draw);
  }

  // ---------- combo odds ----------
  /** The deck's combos. Ones made with the older card groups are carried over the first time. */
  function linesOf(cfg) {
    if (cfg.lines) return cfg.lines;
    const group = new Map((cfg.groups || []).map((g) => [g.id, g]));
    return (cfg.combos || []).map((c) => ({ id: c.id, name: c.name, pieces: c.reqs.filter((q) => group.has(q.group)).map((q) => ({ any: group.get(q.group).keys, via: [], min: q.min || 1 })) })).filter((c) => c.pieces.length);
  }
  function combos(el, ctx) {
    let editing = null;
    const draw = () => {
      const pile = pileOf(ctx);
      const by = new Map(pile.map((c) => [c.key, c]));
      const nameOf = (k) => (by.get(k) || { name: k }).name;
      const lines = linesOf(ctx.cfg);
      const rules = rulesOf(ctx);
      const first = M.seen(rules, 1, true);
      const second = M.seen(rules, 1, false);
      const swu = ctx.deck.game === "swu";
      const looks = swu ? [["Opening hand", rules.hand], ["Round 2", M.seen(rules, 2, true)], ["Round 3", M.seen(rules, 3, true)]] : first === second ? [["Opening hand", rules.hand], ["Turn 1", first], ["Turn 2", M.seen(rules, 2, true)]] : [["Going first", first], ["Going second", second], ["Turn 2 going second", M.seen(rules, 2, false)]];
      const put = async (next) => { await ctx.save({ lines: next }); draw(); };
      const change = (c, f) => put(lines.map((y) => (y.id === c.id ? f(y) : y)));
      const text = (c) => c.name || c.pieces.map((p) => `${(p.min || 1) > 1 ? `${p.min} ` : ""}${p.any.map(nameOf).join(" or ") || "?"}`).join(" + ");
      const adder = (label, keys, add) => { const s = h("select", { class: "dt-select", "aria-label": label }, option("", label), pile.filter((c) => !keys.includes(c.key)).sort((a, b) => a.name.localeCompare(b.name)).map((c) => option(c.key, `${c.name} (${c.qty})`))); s.onchange = safe(() => s.value && add(s.value)); return s; };
      const chips = (keys, drop) => keys.map((k) => h("button", { type: "button", class: "dt-chip", "aria-label": `Take out ${nameOf(k)}`, onclick: safe(() => drop(k)) }, `${nameOf(k)}${by.has(k) ? "" : " (not in the deck)"}`, h("span", { "aria-hidden": "true" }, "×")));
      const editor = (c) => h("div", { class: "dt-edit" }, c.pieces.map((p, i) => {
        const set = (q) => change(c, (y) => ({ ...y, pieces: y.pieces.map((z, j) => (j === i ? { ...z, ...q } : z)) }));
        const targets = p.any.map((k) => by.get(k)).filter(Boolean).map((x) => ctx.find(x.card)).filter(Boolean);
        const found = pile.filter((x) => !p.any.includes(x.key) && !(p.via || []).includes(x.key)).filter((x) => { const a = ctx.find(x.card); return a && targets.some((t) => { const s = S.searches(a, t); return s && s.hand; }); });
        return h("fieldset", {}, h("legend", {}, i ? "and" : "Open"),
          h("div", { class: "dt-chips" }, stepper("Copies needed", p.min || 1, 1, 3, (n) => set({ min: n })), chips(p.any, (k) => set({ any: p.any.filter((y) => y !== k) })), adder(p.any.length ? "or another card…" : "Pick a card…", p.any, (k) => set({ any: [...p.any, k] }))),
          p.any.length ? h("div", { class: "dt-chips" }, h("span", { class: "dt-mute" }, "Counting searchers:"), chips(p.via || [], (k) => set({ via: p.via.filter((y) => y !== k) })),
            found.map((x) => h("button", { type: "button", class: "dt-chip dt-add", onclick: safe(() => set({ via: [...(p.via || []), x.key] })) }, `+ ${x.name}`)), adder("another card…", [...p.any, ...(p.via || [])], (k) => set({ via: [...(p.via || []), k] }))) : null,
          c.pieces.length > 1 ? link("Remove this piece", () => change(c, (y) => ({ ...y, pieces: y.pieces.filter((_, j) => j !== i) }))) : null);
      }),
        h("div", { class: "dt-row" }, c.pieces.length < 4 ? btn("Add another piece", () => change(c, (y) => ({ ...y, pieces: [...y.pieces, { any: [], via: [], min: 1 }] }))) : null, btn("Done", () => { editing = null; draw(); }, "dt-main"),
          link("Delete combo", async () => { editing = null; await put(lines.filter((y) => y.id !== c.id)); })));
      fill(el, head("Combo odds", "Chance to see every piece", btn("New combo", async () => { const id = Math.random().toString(36).slice(2, 9); editing = id; await put([...lines, { id, name: "", pieces: [{ any: [], via: [], min: 1 }] }]); }, "", { disabled: !pile.length })),
        lines.length ? null : empty("A combo is what you want to open, like one card with either of two others. Searchers can count as extra copies."),
        lines.map((c) => {
          const ready = c.pieces.every((p) => p.any.length);
          const odds = looks.map(([, n]) => (ready ? K.comboOdds(pile, c.pieces, n) : 0));
          const alone = ready && c.pieces.some((p) => (p.via || []).length) ? K.comboOdds(pile, K.withoutSearchers(c.pieces), looks[0][1]) : null;
          return h("article", { class: "dt-combo" },
            h("div", { class: "dt-row" }, h("h3", {}, ready ? text(c) : "New combo"), editing === c.id ? null : link("Change", () => { editing = c.id; draw(); }, { "aria-label": `Change ${text(c)}` })),
            ready ? h("div", { class: "dt-odds" }, looks.map(([label, n], i) => h("div", {}, h("b", {}, pct(odds[i], 1)), h("span", {}, `${label} (${n} cards)`)))) : null,
            alone != null ? h("p", { class: "dt-mute" }, `${pct(alone, 1)} without the searchers.`) : null,
            editing === c.id ? editor(c) : null);
        }));
    };
    return mount(el, draw);
  }

  // ---------- maybe pile ----------
  async function addMaybe(ctx, entry) {
    const pile = ctx.cfg.maybe || [];
    const next = K.maybeAdd(pile, entry);
    if (next === pile) return say(`${entry.name} is already in your maybe pile.`);
    await ctx.save({ maybe: next });
    changed();
  }
  function maybe(el, ctx) {
    return mount(el, () => {
      const pile = ctx.cfg.maybe || [];
      const list = ctx.list();
      const now = meterOf(ctx);
      const names = new Map(list.map((c) => [K.keyOf(c), c]));
      fill(el, head("Maybe pile", pile.length ? plural(pile.length, "card") : ""),
        pile.length ? h("ul", { class: "dt-list" }, pile.map((m) => {
          const key = K.keyOf(m);
          const out = m.out && names.has(m.out) ? m.out : "";
          const pick = h("select", { class: "dt-select", "aria-label": `Card ${m.name} would replace` }, option("", "for no card", !out),
            [...names].filter(([k]) => k !== key).sort((a, b) => K.nameOf(a[1]).localeCompare(K.nameOf(b[1]))).map(([k, c]) => option(k, `for ${K.nameOf(c)}`, k === out)));
          pick.onchange = safe(async () => { await ctx.save({ maybe: K.maybeAim(ctx.cfg.maybe || [], key, pick.value) }); changed(); });
          const after = K.maybeSwap(list, pile, key, C);
          const d = now.tagged && (ctx.cfg.roles || {})[key] ? 100 * (meterOf(ctx, after.list).p - now.p) : 0;
          return h("li", {}, h("div", { class: "dt-grow" }, h("b", {}, m.name), pick, Math.abs(d) >= 0.05 ? h("span", { class: "dt-mute dt-num" }, `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} on the brick meter`) : null),
            btn(out ? "Swap in" : "Add", async () => {
              const card = ctx.find(m);
              const max = C.maxCopies(ctx.deck.game, ctx.deck.format, m, card);
              if (C.copiesOf(list, m) >= max) return say(`The deck already has ${max} ${m.name}.`);
              const r = K.maybeSwap(ctx.list(), ctx.cfg.maybe || [], key, C);
              await ctx.save({ maybe: r.maybe });
              ctx.setList(r.list);
              changed();
              if (r.went) say(`One ${m.name} in, one ${r.went} out.`);
            }), link("Remove", async () => { await ctx.save({ maybe: K.maybeRemove(ctx.cfg.maybe || [], key) }); changed(); }, { "aria-label": `Remove ${m.name} from the maybe pile` }));
        })) : empty("Cards you're thinking about wait here, beside the deck. Pick what each one would replace, and swapping is one tap."));
    });
  }

  // ---------- synergy finder ----------
  const SHOWN = 8;
  /** pickCard: the deck row to start with; the panel has its own picker too. */
  function synergy(el, ctx, start) {
    let key = start ? K.keyOf(start) : "";
    let extra = start && !ctx.list().some((c) => K.keyOf(c) === key) ? start : null; // a card from the search, not in the deck
    let where = "deck";
    const more = new Set();
    let memo = null;
    const draw = () => {
      const list = ctx.list();
      const rows = [...new Map([...(extra ? [extra] : []), ...list].map((c) => [K.keyOf(c), c])).values()].sort((a, b) => K.nameOf(a).localeCompare(K.nameOf(b)));
      const all = ctx.cards();
      if (!rows.length) return fill(el, head("Synergy finder"), empty("Add cards to this deck first."));
      if (!all) return fill(el, head("Synergy finder"), empty("Loading the card list…"));
      if (!rows.some((c) => K.keyOf(c) === key)) key = K.keyOf(list[0] || rows[0]);
      const row = rows.find((c) => K.keyOf(c) === key);
      const card = ctx.find(row);
      const pick = h("select", { class: "dt-select", "aria-label": "Card" }, rows.map((c) => option(K.keyOf(c), K.nameOf(c), K.keyOf(c) === key)));
      pick.onchange = () => { key = pick.value; more.clear(); draw(); };
      const seg = h("div", { class: "dt-seg", role: "group", "aria-label": "Where to look" }, [["deck", "In this deck"], ["all", "All cards"]].map(([v, t]) => h("button", { type: "button", "aria-pressed": String(where === v), onclick: () => { where = v; more.clear(); draw(); } }, t)));
      const top = [head("Synergy finder"), h("div", { class: "dt-row" }, pick, seg)];
      if (!card) return fill(el, top, empty("This card isn't in the card list, so its text can't be read."));
      const have = new Map();
      for (const c of list) { const y = ctx.find(c); if (y) have.set(y, (have.get(y) || 0) + c.qty); }
      const id = `${where}|${key}|${where === "deck" ? [...have.keys()].map((c) => c.id).join() : ""}`;
      if (!memo || memo.id !== id) memo = { id, r: S.find(card, where === "deck" ? [...have.keys()] : all.filter((c) => c === card || have.has(c) || ctx.legal(c)), (c) => have.get(c) || 0) };
      const { r } = memo;
      const part = (k, title, none) => {
        const hits = r[k];
        const some = more.has(k) ? hits.slice(0, 200) : hits.slice(0, SHOWN);
        return h("section", {}, h("h3", {}, title, h("span", { class: "dt-mute dt-num" }, ` ${hits.length}`)),
          hits.length ? h("ul", { class: "dt-list" }, some.map((x) => {
            const n = have.get(x.card) || 0;
            return h("li", {}, h("div", { class: "dt-grow" }, h("b", {}, x.card.name, x.sure === false ? h("span", { class: "dt-mute" }, " · maybe, check the text") : null), h("span", { class: "dt-mute" }, x.line ? `${x.how}: “${x.line}”` : x.why)),
              n ? h("span", { class: "dt-mute dt-num" }, `${n} in deck`) : btn("Maybe", () => addMaybe(ctx, { ...C.toEntry(x.card), section: C.sectionFor(x.card, "main") }), "", { "aria-label": `Put ${x.card.name} in the maybe pile` }));
          })) : empty(none), some.length < Math.min(hits.length, 200) ? link(`Show ${hits.length > 200 ? "the first 200" : `all ${hits.length}`}`, () => { more.add(k); draw(); }) : null);
      };
      fill(el, top, h("div", { class: "dt-three" }, part("searchedBy", "Can find it", where === "deck" ? "Nothing in this deck searches for it." : "No card searches for it."),
        part("searches", "It can find", "It doesn't search for anything here."), part("works", "Works with it", "No card text links them.")),
      h("p", { class: "dt-mute" }, "Read from the words on the cards, so it can miss a combo the text doesn't spell out."));
    };
    mount(el, draw);
    return { show(rowOrCard) { key = K.keyOf(rowOrCard); extra = rowOrCard; more.clear(); draw(); } };
  }

  // ---------- balance ----------
  function balance(el, ctx) {
    return mount(el, () => {
      const list = ctx.list();
      if (!list.length) return fill(el, head("Balance"), empty("Add cards to this deck first."));
      const b = K.balance(list, ctx.deck.game, ctx.find);
      fill(el, head("Balance", plural(b.total, "card")),
        b.notes.length ? h("ul", { class: "dt-notes" }, b.notes.map((n) => h("li", {}, n))) : null,
        h("div", { class: "dt-charts" }, b.charts.map((c) => {
          const most = Math.max(...c.rows.map((r) => r.n));
          return h("section", {}, h("h3", {}, c.title), c.rows.map((r) => bar(r.label, r.n, r.n / most)));
        })),
        b.unknown.length ? h("p", { class: "dt-mute" }, ctx.cards() ? `Not in the card list, so left out of some charts: ${b.unknown.join(", ")}.` : "The card list is still loading, so some charts are missing.") : null);
    });
  }

  // ---------- side deck planner ----------
  function side(el, ctx) {
    let plans = null;
    let faced = {};
    let before = null;
    const outs = new Set(); // main deck cards given a row by hand
    const load = async () => { [plans, faced] = await Promise.all([ctx.plans(), ctx.faced()]); before = plans.length ? null : await ctx.earlier(); draw(); };
    const draw = () => {
      if (!plans) return fill(el, head("Side deck planner"), empty("Loading…"));
      const g = K.sideGrid(ctx.list(), ctx.deck.game, plans, faced);
      if (!g.side.length) return fill(el, head("Side deck planner"), empty(ctx.deck.game === "pokemon" ? "Pokémon decks have no side deck." : "Add cards to your side deck first."));
      const opp = h("input", { class: "dt-input", placeholder: "Opponent's deck", "aria-label": "Opponent's deck", maxlength: 80 });
      const add = async (name) => {
        const t = name.trim();
        if (!t) return opp.focus();
        if (plans.some((p) => p.opp.toLowerCase() === t.toLowerCase())) return say(`You already have a plan for ${t}.`);
        await ctx.savePlan({ opp: t, cards_in: "", cards_out: "", note: "" });
        await load();
      };
      opp.onkeydown = (e) => { if (e.key === "Enter") safe(() => add(opp.value))(); };
      const set = (col, field, rows, r) => async () => {
        const n = (r.cells[col] + 1) % (r.qty + 1); // tap: one more, and after the last copy back to none
        const p = plans[col];
        plans[col] = { ...p, [field]: K.planSet(p[field], rows, r.key, n) };
        draw();
        const again = el.querySelector(`[data-cell="${CSS.escape(`${field}|${r.key}|${col}`)}"]`);
        if (again) again.focus({ preventScroll: true });
        await ctx.savePlan(plans[col]);
      };
      const line = (r, field, rows) => h("tr", { class: g.cols.length && !r.used && field === "cards_in" ? "dt-unused" : "" }, h("th", { scope: "row" }, r.name, h("span", { class: "dt-mute dt-num" }, ` ${r.qty}`)),
        g.cols.map((c, i) => h("td", {}, h("button", { type: "button", "data-cell": `${field}|${r.key}|${i}`, class: r.cells[i] > r.qty ? "dt-over" : r.cells[i] ? "dt-on" : "", "aria-label": `${r.name} ${field === "cards_in" ? "in" : "out"} against ${c.opp}: ${r.cells[i]}`, onclick: safe(set(i, field, rows, r)) }, r.cells[i] || "·"))),
        h("td", { class: "dt-mute dt-num" }, field === "cards_in" && g.cols.length ? `${r.used} of ${g.cols.length}` : ""));
      const rowsOut = g.mainAll.filter((r) => r.used || outs.has(r.key));
      const rest = g.mainAll.filter((r) => !rowsOut.includes(r));
      const more = h("select", { class: "dt-select", "aria-label": "Card to take out" }, option("", "Take out another card…"), rest.map((r) => option(r.key, `${r.name} (${r.qty})`)));
      more.onchange = () => { outs.add(more.value); draw(); };
      const wide = g.cols.length + 2;
      const old = el.querySelector(".dt-grid");
      const at = old ? old.scrollLeft : 0;
      const problems = g.cols.filter((c) => c.problems.length);
      fill(el, head("Side deck planner", "Tap a square to add a copy"),
        g.cols.length ? h("div", { class: "dt-grid", tabindex: "0", role: "region", "aria-label": "Side plans" }, h("table", {},
          h("thead", {}, h("tr", {}, h("td", {}), g.cols.map((c, i) => h("th", { scope: "col" }, h("span", {}, c.opp), h("span", { class: "dt-mute" }, c.faced ? plural(c.faced, "match", "matches") : "not played"),
            link("Delete", async () => { if (await window.tcgUI.confirmBox(`Delete the plan for ${c.opp}?`, "Your matches stay.", "Delete")) { await ctx.removePlan(plans[i]); await load(); } }, { "aria-label": `Delete the plan for ${c.opp}` }))), h("th", { scope: "col", class: "dt-mute" }, "Used in"))),
          h("tbody", {}, h("tr", { class: "dt-band" }, h("th", {}, "Bring in"), h("td", { colspan: wide - 1 })), g.side.map((r) => line(r, "cards_in", g.side)),
            h("tr", { class: "dt-band" }, h("th", {}, "Take out"), h("td", { colspan: wide - 1 })), rowsOut.map((r) => line(r, "cards_out", g.mainAll)), h("tr", {}, h("td", {}, more), h("td", { colspan: wide - 1 }))),
          h("tfoot", {}, h("tr", {}, h("th", { scope: "row" }, "In and out"), g.cols.map((c) => h("td", { class: c.ins === c.outs ? "dt-num" : "dt-num dt-bad" }, `${c.ins} / ${c.outs}`)), h("td", {}))))) : empty("Add the decks you expect to face. Each one becomes a column, with your side deck down the left."),
        before ? h("div", { class: "dt-row" }, btn(`Copy the ${plural(before.plans.length, "plan")} from ${before.label}`, async () => { for (const p of before.plans) await ctx.savePlan(p); await load(); })) : null,
        h("div", { class: "dt-row" }, opp, btn("Add matchup", () => add(opp.value), g.cols.length ? "" : "dt-main")),
        g.unplanned.length ? h("div", { class: "dt-chips" }, h("span", { class: "dt-mute" }, "Played without a plan:"), g.unplanned.slice(0, 8).map((u) => h("button", { type: "button", class: "dt-chip dt-add", onclick: safe(() => add(u.opp)) }, `+ ${u.opp} (${u.faced})`))) : null,
        g.unused.length ? h("p", {}, h("b", {}, `Never brought in: ${g.unused.join(", ")}. `), `${g.unused.length === 1 ? "That slot" : "Those slots"} could go to a card you'd use.`) : null,
        problems.length ? h("ul", { class: "dt-notes" }, problems.map((c) => h("li", {}, h("b", {}, `${c.opp}: `), c.problems.join(" ")))) : null);
      const grid = el.querySelector(".dt-grid");
      if (grid) grid.scrollLeft = at;
    };
    mount(el, draw);
    load().catch((e) => { fill(el, head("Side deck planner"), empty(`Your side plans couldn't load (${String((e && e.message) || e)}).`)); });
    return el;
  }

  // ---------- list comparer ----------
  function compare(el, ctx) {
    let theirs = null;
    let bad = [];
    const box = h("textarea", { class: "dt-input", rows: 6, spellcheck: "false", "aria-label": "The other list", placeholder: ctx.deck.game === "yugioh" ? "Paste a .ydk file, a list of names, or a Sideboard deck link" : ctx.deck.game === "swu" ? "Paste a swudb.com deck (JSON), a list of names, or a Sideboard deck link" : "Paste a list from Pokémon TCG Live or Limitless, or a Sideboard deck link" });
    const draw = () => {
      const parts = [head("Compare lists"), box, h("div", { class: "dt-row" }, btn("Compare", async () => {
        const r = await ctx.parse(box.value);
        if (!r.list.length) { theirs = null; draw(); return say("No cards found in that list.", "warning"); }
        theirs = r.list;
        bad = r.bad || [];
        draw();
      }, "dt-main"), theirs ? link("Clear", () => { theirs = null; box.value = ""; draw(); }) : null)];
      if (theirs) {
        const r = K.compareLists(ctx.list(), theirs, ctx.deck.game, ctx.find);
        const sections = L.SECTIONS[ctx.deck.game].filter((s) => r.rows.some((y) => y.section === s));
        parts.push(h("p", { class: "dt-big" }, r.rows.length ? `${pct(r.alike)} the same` : "The lists are the same"),
          r.rows.length ? h("p", { class: "dt-mute" }, `Your list has ${plural(r.only.mine, "copy", "copies")} theirs doesn't, and theirs has ${plural(r.only.theirs, "copy", "copies")} yours doesn't.`) : null,
          sections.map((s) => h("section", {}, h("table", { class: "dt-diff" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, L.SECTION_NAME[s]), h("th", { scope: "col" }, "Yours"), h("th", { scope: "col" }, "Theirs"), h("td", {}))),
            h("tbody", {}, r.rows.filter((y) => y.section === s).map((y) => h("tr", {}, h("th", { scope: "row" }, y.name), h("td", { class: y.mine > y.theirs ? "dt-more" : "" }, y.mine), h("td", { class: y.theirs > y.mine ? "dt-more" : "" }, y.theirs),
              h("td", {}, y.theirs > y.mine ? btn("Maybe", () => addMaybe(ctx, { ...y.entry, name: y.name, section: y.section }), "", { "aria-label": `Put ${y.name} in the maybe pile` }) : null))))))),
          r.same.length ? h("details", {}, h("summary", {}, `${plural(r.same.length, "card")} with the same count`), h("p", { class: "dt-mute" }, r.same.map((y) => `${y.mine} ${y.name}`).join(", "))) : null,
          bad.length ? h("p", { class: "dt-mute" }, `${plural(bad.length, "line")} not understood: ${bad.slice(0, 3).join("; ")}`) : null);
      }
      fill(el, parts);
    };
    return mount(el, draw);
  }

  // ---------- the open deck's page ----------
  const U = window.tcgUI;
  const T = U.T;
  const PARTS = [["odds", "Bricks"], ["balance", "Balance"], ["synergy", "Synergy"], ["side", "Side deck"], ["compare", "Compare"], ["winning", "What's winning"]];
  const page = { tab: "odds", ctx: null, key: "", drawn: "", stripped: "", ask: null };
  const settings = () => window.platform.settings;
  function context(deck, version) {
    const open = () => window.tcgDecks.current() || { list: [] };
    const versionId = version ? version.id : null;
    let cat = null;
    let legalIn = null;
    const ctx = {
      deck, version, cfg: {},
      list: () => open().list,
      setList: (list) => window.tcgDecks.setList(list),
      saved: () => U.listOf(version),
      find: (row) => (cat ? cat.find(row) : null),
      cards: () => (cat ? cat.cards : null),
      legal: (card) => { legalIn ||= new Set(C.filterCards(cat.cards, { legal: true }, deck.format)); return legalIn.has(card); },
      // Read again before writing: the hand simulator keeps its own things in the same setting.
      save: async (patch) => { ctx.cfg = { ...((await settings().get(`lab:${deck.id}`)) || {}), ...patch }; await settings().set(`lab:${deck.id}`, ctx.cfg); },
      plans: () => (versionId ? U.q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1 ORDER BY opp LIMIT 200`, [versionId]) : []),
      savePlan: async (p) => {
        if (!versionId) throw new Error("Save the deck first. Side plans belong to a saved version.");
        await U.x(`INSERT INTO ${T("side_plans")} (version_id, opp, cards_in, cards_out, note) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (version_id, opp) DO UPDATE SET cards_in = excluded.cards_in, cards_out = excluded.cards_out, note = excluded.note`, [versionId, p.opp, p.cards_in, p.cards_out, p.note || ""]);
        U.changed();
      },
      removePlan: async (p) => { await U.x(`DELETE FROM ${T("side_plans")} WHERE version_id = $1 AND opp = $2`, [versionId, p.opp]); U.changed(); },
      earlier: async () => {
        const [last] = versionId ? await U.q(`SELECT v.id, v.label FROM ${T("versions")} v WHERE v.deck_id = $1 AND v.id < $2 AND EXISTS (SELECT 1 FROM ${T("side_plans")} p WHERE p.version_id = v.id) ORDER BY v.id DESC LIMIT 1`, [deck.id, versionId]) : [];
        return last ? { label: last.label, plans: await U.q(`SELECT opp, cards_in, cards_out, note FROM ${T("side_plans")} WHERE version_id = $1 ORDER BY opp LIMIT 200`, [last.id]) } : null;
      },
      faced: async () => {
        const by = new Map();
        for (const m of (await U.loadAll(deck.game)).matches) {
          const name = String(m.opp || "").trim();
          if (m.deck_id !== deck.id || !m.result || !name) continue;
          const have = by.get(name.toLowerCase());
          if (have) have.n++; else by.set(name.toLowerCase(), { name, n: 1 });
        }
        return Object.fromEntries([...by.values()].map((y) => [y.name, y.n]));
      },
      parse: async (text) => {
        if (/^\s*(?:https?:|#deck=)/i.test(text) && window.tcgShare) {
          const shared = await window.tcgShare.read(text.trim());
          if (shared.game !== deck.game) throw new Error(`That link is a ${L.GAMES[shared.game]} deck.`);
          return { list: shared.list, bad: [] };
        }
        const { list, bad } = L.parseAny(text, deck.game);
        return { bad, list: list.map((row) => { const c = ctx.find(row); return { ...row, ...(c && !(row.set && row.name) ? C.toEntry(c) : {}) }; }) };
      },
    };
    C.load(deck.game).then((y) => { cat = y; if (page.ctx === ctx) changed(); }).catch(() => {}); // the deck page says when it can't load
    return ctx;
  }
  /** The context of the open deck and version, with its settings read again. */
  async function current() {
    const now = window.tcgDecks.current();
    const key = `${now.deck.id}|${now.deck.format}|${now.version ? `${now.version.id}|${now.version.list}` : ""}`;
    if (page.key !== key) Object.assign(page, { key, ctx: context(now.deck, now.version), drawn: "", stripped: "" });
    const { ctx } = page;
    ctx.cfg = (await settings().get(`lab:${now.deck.id}`)) || {};
    return ctx;
  }
  /** Draw the Tools part into `el`. */
  async function drawPart(el) {
    const ctx = await current();
    if (ctx !== page.ctx) return;
    const parts = PARTS.filter(([p]) => p !== "side" || ctx.deck.game !== "pokemon");
    if (!parts.some(([p]) => p === page.tab)) page.tab = "odds";
    const id = `${page.key}|${page.tab}`;
    if (page.drawn === id && el.childElementCount && !page.ask && page.tab !== "side") return changed(); // keep what's typed and open
    page.drawn = id;
    const seg = window.tcgParts.seg(parts, page.tab, (p) => { page.tab = p; safe(drawPart)(el); }, "Deck building tools");
    const box = () => h("section", { class: "dtl" });
    const boxes = page.tab === "odds" ? [box(), box()] : [box()];
    fill(el, seg, boxes);
    if (page.tab === "odds") { meter(boxes[0], ctx); combos(boxes[1], ctx); } else if (page.tab === "synergy") synergy(boxes[0], ctx, page.ask); else ({ balance, side, compare, winning: (box, c) => mount(box, window.tcgMeta.panel(box, c)) })[page.tab](boxes[0], ctx);
    page.ask = null;
  }
  /** The line over the deck on its Cards part. go(): open the Tools part. */
  async function drawStrip(el, go) {
    const ctx = await current();
    if (page.stripped === page.key && el.childElementCount) return changed();
    page.stripped = page.key;
    strip(el, ctx, () => { page.tab = "odds"; return go(); }, () => { page.tab = "winning"; return go(); });
  }
  /** Before opening the Tools part: which tool, and for Synergy which card (a list row). */
  function aim(tab, row) { page.tab = tab; page.ask = row || null; page.drawn = ""; }
  /** Put a card in the open deck's maybe pile. */
  const keep = async (entry) => { const ctx = await current(); if (ctx.cfg.maybe && ctx.cfg.maybe.some((m) => K.keyOf(m) === K.keyOf(entry))) return say(`${entry.name} is already in your maybe pile.`); await addMaybe(ctx, entry); say(`${entry.name} is in your maybe pile.`); };
  document.addEventListener("deck-list-changed", changed);

  window.tcgDeckTools = Object.freeze({ strip, meter, combos, maybe, synergy, balance, side, compare, changed, linesOf, drawPart, drawStrip, aim, keep });
})();
