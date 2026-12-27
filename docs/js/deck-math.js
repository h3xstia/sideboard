// Deck building tools: the maths and list work behind them (window.tcgDeckMath). Pure functions, no DOM; tested in
// tests/deck-math.test.ts. Uses tcgLogic (logic.js) and tcgTools (tools.js). Cards are known by key: the lower-case
// name, as in the hand simulator, so card roles, combos and groups can share one saved setting (`lab:<deckId>`).
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const L = root.tcgLogic;
  const M = root.tcgTools;
  const low = (s) => String(s ?? "").trim().toLowerCase();
  const keyOf = (c) => (c.name ? low(c.name) : L.cardId(c));
  const nameOf = (c) => c.name || String(c.passcode || `${c.set || ""} ${c.number || ""}`.trim());
  const MAIN = { pokemon: ["pokemon", "trainer", "energy"], yugioh: ["main"], swu: ["main"] };
  const inMain = (game, c) => MAIN[game].includes(c.section || MAIN[game][0]);

  /** The cards you draw from: [{ key, name, qty, card }], one row per card. */
  function drawPile(list, game) {
    const by = new Map();
    for (const c of list) {
      if (!inMain(game, c)) continue;
      const key = keyOf(c);
      const have = by.get(key);
      if (have) have.qty += c.qty; else by.set(key, { key, name: nameOf(c), qty: c.qty, card: c });
    }
    return [...by.values()];
  }

  // ---------------- exact odds ----------------
  /**
   * P(ok) over every way to draw n cards. sizes: how many cards the deck has of each class (they add up to the deck);
   * ok(counts): is a draw with that many of each class a hit?
   */
  function chance(sizes, n, ok) {
    const N = sizes.reduce((a, k) => a + k, 0);
    n = Math.min(n, N);
    if (n <= 0) return ok(sizes.map(() => 0)) ? 1 : 0;
    const all = M.lnC(N, n);
    const got = sizes.map(() => 0);
    const after = sizes.map((_, i) => sizes.slice(i + 1).reduce((a, k) => a + k, 0)); // cards in later classes
    let p = 0;
    const walk = (i, left, ln) => {
      if (i === sizes.length) { if (ok(got)) p += Math.exp(ln - all); return; }
      for (let c = Math.max(0, left - after[i]); c <= Math.min(sizes[i], left); c++) {
        got[i] = c;
        walk(i + 1, left - c, ln + M.lnC(sizes[i], c));
      }
      got[i] = 0;
    };
    walk(0, n, 0);
    return Math.min(1, p);
  }

  // ---------------- brick meter ----------------
  const ROLES = { starter: "Starter", extender: "Extender", brick: "Brick" };
  const RULE = { starters: 1, extenders: 0, bricks: 1 }; // at least, at least, at most
  /**
   * How often an opening hand is playable: enough starters and extenders, and not too many bricks.
   * pile: from drawPile(); roles: { key: role }; opt: { hand, rule, basics: Set of keys (Pokémon) }.
   * With basics, a hand without one is drawn again, as in a real game, so the odds are for the hand you keep.
   * → { p, noStarter, noExtender, bricked, redraw, copies: { starter, extender, brick, other }, tagged }.
   * The three reasons are counted in that order, so they and p add up to 1.
   */
  function brickMeter(pile, roles, opt) {
    const rule = { ...RULE, ...(opt.rule || {}) };
    const names = [...Object.keys(ROLES), "other"];
    const copies = { starter: 0, extender: 0, brick: 0, other: 0 };
    const split = [[0, 0, 0, 0], [0, 0, 0, 0]]; // not Basic, Basic
    const basics = opt.basics && opt.basics.size ? opt.basics : null;
    for (const c of pile) {
      const r = ROLES[roles[c.key]] ? roles[c.key] : "other";
      copies[r] += c.qty;
      split[basics && basics.has(c.key) ? 1 : 0][names.indexOf(r)] += c.qty;
    }
    const sizes = basics ? [...split[0], ...split[1]] : split[0];
    const of = (g, i) => g[i] + (basics ? g[i + 4] : 0);
    const kept = basics ? (g) => g[4] + g[5] + g[6] + g[7] > 0 : () => true;
    const keep = basics ? chance(sizes, opt.hand, kept) : 1;
    const share = (test) => (keep ? chance(sizes, opt.hand, (g) => kept(g) && test(g)) / keep : 0);
    const start = (g) => of(g, 0) >= rule.starters;
    const extend = (g) => of(g, 1) >= rule.extenders;
    const light = (g) => of(g, 2) <= rule.bricks;
    return {
      p: share((g) => start(g) && extend(g) && light(g)),
      noStarter: share((g) => !start(g)), noExtender: share((g) => start(g) && !extend(g)), bricked: share((g) => start(g) && extend(g) && !light(g)),
      redraw: 1 - keep, copies, tagged: copies.starter + copies.extender + copies.brick,
    };
  }

  // ---------------- combo odds ----------------
  /**
   * The chance to have every piece of a combo in n cards. pieces: [{ any: [keys], via: [keys of searchers], min }].
   * One card fills one piece: a card that could be either still leaves the other to find. A searcher counts as a copy
   * of what it finds. Exact: cards are grouped by which pieces they can fill, and Hall's theorem says whether a hand fills all.
   */
  function comboOdds(pile, pieces, n) {
    const sets = pieces.map((p) => new Set([...(p.any || []), ...(p.via || [])]));
    const mins = pieces.map((p) => Math.max(1, p.min || 1));
    if (!pieces.length || sets.some((s) => !s.size)) return 0;
    const by = new Map([[0, 0]]);
    for (const c of pile) {
      let mask = 0;
      sets.forEach((s, i) => { if (s.has(c.key)) mask |= 1 << i; });
      by.set(mask, (by.get(mask) || 0) + c.qty);
    }
    const masks = [...by.keys()];
    const groups = [];
    for (let g = 1; g < 1 << pieces.length; g++) groups.push({ g, need: mins.reduce((a, m, i) => a + (g & (1 << i) ? m : 0), 0) });
    return chance([...by.values()], n, (got) => groups.every(({ g, need }) => {
      let have = 0;
      for (let i = 0; i < got.length; i++) if (masks[i] & g) have += got[i];
      return have >= need;
    }));
  }
  /** The same without searchers, so the page can say how much they add. */
  const withoutSearchers = (pieces) => pieces.map((p) => ({ ...p, via: [] }));
  /** Copies of a piece in the deck: { own, via }. A searcher that is itself the card counts once. */
  function pieceCopies(pile, piece) {
    const any = new Set(piece.any || []);
    const via = new Set((piece.via || []).filter((k) => !any.has(k)));
    const sum = (s) => pile.reduce((a, c) => a + (s.has(c.key) ? c.qty : 0), 0);
    return { own: sum(any), via: sum(via) };
  }

  // ---------------- maybe pile ----------------
  // [{ name, passcode | set + number, section, out? }]; out: the key of the card it would replace.
  const strip = ({ qty, out, ...e }) => e;
  /** Add a card to the pile, once. */
  const maybeAdd = (maybe, entry) => (maybe.some((m) => keyOf(m) === keyOf(entry)) ? maybe : [...maybe, strip(entry)]);
  const maybeRemove = (maybe, key) => maybe.filter((m) => keyOf(m) !== key);
  const maybeAim = (maybe, key, out) => maybe.map((m) => { if (keyOf(m) !== key) return m; const { out: _, ...e } = m; return out ? { ...e, out } : e; });
  /** One copy in and one of card `out` out (when it is set and in the deck), and the last copy taken out joins the pile.
   *  → { list, maybe, went } (went: the name of the card that left, or ""). */
  function maybeSwap(list, maybe, key, C) {
    const m = maybe.find((y) => keyOf(y) === key);
    if (!m) return { list, maybe, went: "" };
    const { out, ...entry } = m;
    // From the section the card goes to first: siding a card in never costs you a main deck copy by accident.
    const old = out ? list.find((c) => keyOf(c) === out && c.section === entry.section) || list.find((c) => keyOf(c) === out) : null;
    const next = C.add(old ? C.remove(list, old, old.section) : list, strip(entry), entry.section);
    let pile = maybe;
    if (old && !next.some((c) => keyOf(c) === out)) pile = [...maybeRemove(maybe, out), { ...strip(old), out: key }];
    // It stays in the pile while its swap can go on; when the old card is used up, or there was none, it leaves.
    if (!old || !next.some((c) => keyOf(c) === out)) pile = maybeRemove(pile, key);
    return { list: next, maybe: pile, went: old ? nameOf(old) : "" };
  }

  // ---------------- balance ----------------
  const POKE_TYPES = { G: "Grass", R: "Fire", W: "Water", L: "Lightning", P: "Psychic", F: "Fighting", D: "Darkness", M: "Metal", Y: "Fairy", N: "Dragon", C: "Colorless" };
  /** The type a Basic Energy gives, as its letter. */
  function energyType(name) {
    const icon = /\{([A-Z])\}/.exec(name || "");
    if (icon) return icon[1];
    const word = Object.entries(POKE_TYPES).find(([, w]) => new RegExp(`\\b${w}\\b`, "i").test(name || ""));
    return word ? word[0] : "";
  }
  /** Energy letters in a Pokémon's attack costs ("[RP] Phantom Dive 200" → R, P), Colorless left out. */
  const attackTypes = (text) => new Set([...String(text || "").matchAll(/^\[([A-Z]+)\]/gm)].flatMap((m) => m[1].split("")).filter((t) => t !== "C" && POKE_TYPES[t]));
  const bars = (map, order) => [...map].map(([label, n]) => ({ label, n })).sort(order || ((a, b) => b.n - a.n || String(a.label).localeCompare(String(b.label))));
  const bump = (map, k, n) => map.set(k, (map.get(k) || 0) + n);
  /**
   * What the deck is made of: { total, charts: [{ title, unit, rows: [{ label, n }] }], notes: [text], unknown: [names] }.
   * find: list row → its card, or null. Cards it can't find are named in `unknown` and left out of the charts that need them.
   */
  function balance(list, game, find) {
    const main = list.filter((c) => inMain(game, c));
    const total = main.reduce((a, c) => a + c.qty, 0);
    const charts = [];
    const notes = [];
    const unknown = [];
    const known = main.flatMap((c) => { const card = find(c); if (!card) unknown.push(nameOf(c)); return card ? [{ qty: c.qty, card }] : []; });
    const chart = (title, rows, unit) => { if (rows.some((r) => r.n)) charts.push({ title, unit: unit || "cards", rows }); };
    if (game === "pokemon") {
      const kinds = new Map([["Pokémon", 0], ["Items", 0], ["Supporters", 0], ["Tools", 0], ["Stadiums", 0], ["Energy", 0]]);
      const plural = { Item: "Items", Supporter: "Supporters", Tool: "Tools", Stadium: "Stadiums" };
      const stages = new Map();
      const gives = new Map();
      const needs = new Map();
      let special = 0;
      for (const c of main) {
        const card = find(c);
        if (c.section === "energy") {
          bump(kinds, "Energy", c.qty);
          const t = L.isBasicEnergy(c.name) || (card && card.sub === "Basic Energy") ? energyType(c.name) : "";
          if (t) bump(gives, t, c.qty); else special += c.qty;
        } else if (c.section === "trainer") bump(kinds, (card && plural[card.sub]) || "Other Trainers", c.qty);
        else {
          bump(kinds, "Pokémon", c.qty);
          if (!card) continue;
          bump(stages, card.sub || "Other", c.qty);
          for (const t of attackTypes(card.text)) bump(needs, t, c.qty);
        }
      }
      chart("Card types", [...kinds].map(([label, n]) => ({ label, n })).filter((r) => r.n || r.label !== "Other Trainers"));
      const order = ["Basic", "Stage 1", "Stage 2"];
      const at = (s) => (order.includes(s) ? order.indexOf(s) : 9);
      chart("Pokémon by stage", bars(stages, (a, b) => at(a.label) - at(b.label) || b.n - a.n));
      chart("Basic Energy by type", bars(new Map([...gives].map(([t, n]) => [POKE_TYPES[t], n]))));
      chart("Pokémon whose attacks need each type", bars(new Map([...needs].map(([t, n]) => [POKE_TYPES[t], n]))));
      const missing = [...needs.keys()].filter((t) => !gives.get(t));
      if (missing.length) notes.push(`No Basic ${missing.map((t) => POKE_TYPES[t]).join(" or ")} Energy for attacks that need it${special ? ", so check that your Special Energy covers it" : ""}.`);
      const spare = [...gives.keys()].filter((t) => !needs.get(t));
      if (spare.length && needs.size) notes.push(`No attack needs ${spare.map((t) => POKE_TYPES[t]).join(" or ")} Energy as such.`);
    } else if (game === "yugioh") {
      const kinds = new Map([["Monsters", 0], ["Spells", 0], ["Traps", 0]]);
      const levels = new Map();
      const attrs = new Map();
      const races = new Map();
      for (const { qty, card } of known) {
        bump(kinds, card.kind === "monster" ? "Monsters" : card.kind === "spell" ? "Spells" : "Traps", qty);
        if (card.kind !== "monster") continue;
        bump(levels, card.level ?? 0, qty);
        if (card.attribute) bump(attrs, card.attribute, qty);
        if (card.race) bump(races, card.race, qty);
      }
      chart("Card types", [...kinds].map(([label, n]) => ({ label, n })));
      chart("Monsters by level", bars(levels, (a, b) => a.label - b.label));
      chart("Monsters by attribute", bars(attrs));
      chart("Monsters by type", bars(races));
      const extra = new Map();
      for (const c of list.filter((y) => y.section === "extra")) {
        const card = find(c);
        bump(extra, (card && ["Fusion", "Synchro", "Xyz", "Link"].find((s) => card.subs.includes(s))) || "Other", c.qty);
      }
      chart("Extra deck", bars(extra));
      const tribute = [...levels].filter(([lv]) => lv >= 5).reduce((a, [, n]) => a + n, 0);
      if (tribute) notes.push(`${tribute} ${tribute === 1 ? "monster is" : "monsters are"} Level 5 or higher, so ${tribute === 1 ? "it needs" : "they need"} a tribute or another way to be summoned.`);
    } else {
      const have = list.filter((c) => c.section === "leader" || c.section === "base").flatMap((c) => (find(c) || {}).aspects || []);
      const cap = (k) => (k ? k[0].toUpperCase() + k.slice(1) : "Other");
      const r = M.swuCurve(known.map(({ qty, card }) => ({ qty, name: card.name, cost: card.cost, type: cap(card.kind), aspects: card.aspects || [], arenas: card.arenas || [] })), have);
      chart("Cards by cost", r.curve.map((n, i) => ({ label: i === 7 ? "7+" : String(i), n })));
      chart("Card types", ["Unit", "Event", "Upgrade"].map((t) => ({ label: `${t}s`, n: r.types[t] || 0 })));
      chart("Units by arena", [{ label: "Ground", n: r.arenas.Ground }, { label: "Space", n: r.arenas.Space }]);
      chart("Aspect icons", bars(new Map(Object.entries(r.aspects))), "icons");
      if (known.length) notes.push(`Average cost ${r.average.toFixed(1)}${r.averageWithPenalty > r.average ? `, or ${r.averageWithPenalty.toFixed(1)} with aspect penalties` : ""}.`);
      if (have.length && r.off.length) notes.push(`${r.off.reduce((a, o) => a + o.qty, 0)} cards cost extra because your leader and base don't have their aspects: ${r.off.map((o) => `${o.name} (+${o.penalty})`).join(", ")}.`);
    }
    return { total, charts, notes, unknown };
  }

  // ---------------- side deck planner ----------------
  /** "2 Droll & Lock Bird, 1 Cosmic Cyclone" → [{ qty, name }]. A comma only splits before a number, as names can hold one. */
  function planCards(text) {
    return String(text || "").split(/[;\n]+|,(?=\s*[+\-−–]?\s*\d+\s*x?\s)/i).flatMap((part) => {
      const t = part.trim().replace(/^[+\-−–]\s*/, "").replace(/,$/, "");
      if (!t) return [];
      const m = /^(\d{1,2})\s*x?\s+(.+)$/i.exec(t);
      return [m ? { qty: Number(m[1]), name: m[2].trim() } : { qty: 1, name: t }];
    });
  }
  const planText = (cards) => cards.filter((c) => c.qty > 0).map((c) => `${c.qty} ${c.name}`).join(", ");
  /** The deck card a plan means: its exact name, else the only one that starts with, or has, what was typed. */
  function resolve(name, cards) {
    const n = low(name);
    const exact = cards.find((c) => low(c.name) === n);
    if (exact) return exact;
    for (const test of [(c) => low(c.name).startsWith(n), (c) => low(c.name).includes(n)]) {
      const hit = cards.filter(test);
      if (hit.length === 1) return hit[0];
      if (hit.length) return null;
    }
    return null;
  }
  /** A plan's text with `qty` of one card (0 takes it out). rows: the cards names are looked up in; the rest of the text stays. */
  function planSet(text, rows, key, qty) {
    const cards = planCards(text);
    const isIt = (c) => { const r = resolve(c.name, rows); return !!r && r.key === key; };
    const i = cards.findIndex(isIt);
    const name = (rows.find((r) => r.key === key) || { name: key }).name;
    if (i < 0) cards.push({ qty, name }); else cards[i] = { qty, name };
    return planText(cards.filter((c, k) => k === (i < 0 ? cards.length - 1 : i) || !isIt(c)));
  }
  /**
   * Every matchup's plan as one grid.
   * plans: rows of the side plans table ({ id, opp, cards_in, cards_out, note }); faced: { opponent: matches played }.
   * isExtra(row): does this side deck card belong in the extra deck?
   * → { cols: [{ opp, plan, faced, ins, outs, need, problems }], side: [{ key, name, qty, card, extra, cells, used, share }], main: [same],
   *     need: what is left to do for a plan the rules allow. Yu-Gi-Oh: the main and extra deck each keep their size.
   *     Star Wars: the sideboard can't grow, and cards may come in without one going out.
   *     unused: [names], unplanned: [{ opp, faced }] }. cells: a count per column; share: of the matches you've played
   *     against planned decks, how many the card came in for (null with none played).
   */
  function sideGrid(list, game, plans, faced, isExtra = () => false) {
    const rowsOf = (ok) => {
      const by = new Map();
      for (const c of list.filter(ok)) { const k = keyOf(c); if (by.has(k)) by.get(k).qty += c.qty; else by.set(k, { key: k, name: nameOf(c), qty: c.qty, card: c, extra: c.section === "extra" || (c.section === "side" && isExtra(c)), cells: [] }); }
      return [...by.values()];
    };
    const side = rowsOf((c) => c.section === "side");
    const main = rowsOf((c) => c.section === "main" || (game === "yugioh" && c.section === "extra"));
    const played = new Map(Object.entries(faced || {}).map(([k, n]) => [low(k), { opp: k, n }]));
    const cols = plans.map((p, i) => {
      const problems = [];
      let extra = 0; // extra deck cards in, less those out
      const put = (text, rows, word, where) => planCards(text).reduce((sum, c) => {
        const row = resolve(c.name, rows);
        if (row && row.extra) extra += word === "in" ? c.qty : -c.qty;
        if (!row) problems.push(`${c.name} isn't in your ${where}.`);
        else { row.cells[i] = (row.cells[i] || 0) + c.qty; if (row.cells[i] > row.qty) problems.push(`Takes ${word} ${row.cells[i]} ${row.name}, but your ${where} has ${row.qty}.`); }
        return sum + c.qty;
      }, 0);
      const ins = put(p.cards_in, side, "in", "side deck");
      const outs = put(p.cards_out, main, "out", "main deck");
      const some = [...side, ...main].some((r) => r.extra && r.cells[i]);
      const left = (n, deck) => (n > 0 ? [`Take out ${n} more${some ? ` from the ${deck} deck` : ""}`] : n < 0 ? [`Bring in ${-n} more${some ? ` for the ${deck} deck` : ""}`] : []);
      const need = game === "yugioh" ? [...left(ins - outs - extra, "main"), ...left(extra, "extra")] : left(Math.min(0, ins - outs), "main");
      return { opp: p.opp, plan: p, faced: (played.get(low(p.opp)) || { n: 0 }).n, ins, outs, need, problems };
    });
    const all = cols.reduce((a, c) => a + c.faced, 0);
    for (const r of [...side, ...main]) {
      r.cells = cols.map((_, i) => r.cells[i] || 0);
      r.used = r.cells.filter(Boolean).length;
      r.share = all ? cols.reduce((a, c, i) => a + (r.cells[i] ? c.faced : 0), 0) / all : null;
    }
    const planned = new Set(plans.map((p) => low(p.opp)));
    return { cols, side, main: main.filter((r) => r.used), mainAll: main, unused: cols.length ? side.filter((r) => !r.used).map((r) => r.name) : [],
      unplanned: [...played].filter(([k]) => k && !planned.has(k)).map(([, v]) => ({ opp: v.opp, faced: v.n })).sort((a, b) => b.faced - a.faced || a.opp.localeCompare(b.opp)) };
  }

  // ---------------- list comparer ----------------
  /**
   * Your list against another: { rows: [{ name, section, mine, theirs, entry }], same, only: { mine, theirs }, alike }.
   * Different prints and artworks of one card are the same card (find: list row → card or null). Rows are the
   * differences, biggest first, section by section; `same` are the cards with equal counts; alike: 0 to 1, shared copies.
   */
  function compareLists(mine, theirs, game, find) {
    const idOf = (c) => { const card = find ? find(c) : null; return card ? `c:${card.id}` : `n:${keyOf(c)}`; };
    const by = new Map();
    const put = (list, side) => {
      for (const c of list) {
        const section = c.section || L.SECTIONS[game][0];
        const k = `${section}|${idOf(c)}`;
        if (!by.has(k)) by.set(k, { name: c.name || ((find && find(c)) || {}).name || nameOf(c), section, mine: 0, theirs: 0, entry: strip(c) });
        by.get(k)[side] += c.qty;
      }
    };
    put(mine, "mine");
    put(theirs, "theirs");
    const all = [...by.values()];
    const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
    const order = L.SECTIONS[game];
    const sort = (rows) => rows.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || Math.abs(b.theirs - b.mine) - Math.abs(a.theirs - a.mine) || a.name.localeCompare(b.name));
    const most = Math.max(sum(all, (r) => r.mine), sum(all, (r) => r.theirs));
    return { rows: sort(all.filter((r) => r.mine !== r.theirs)), same: sort(all.filter((r) => r.mine === r.theirs)),
      only: { mine: sum(all, (r) => Math.max(0, r.mine - r.theirs)), theirs: sum(all, (r) => Math.max(0, r.theirs - r.mine)) },
      alike: most ? sum(all, (r) => Math.min(r.mine, r.theirs)) / most : 1 };
  }

  root.tcgDeckMath = Object.freeze({ keyOf, nameOf, drawPile, chance, ROLES, RULE, brickMeter, comboOdds, withoutSearchers, pieceCopies,
    maybeAdd, maybeRemove, maybeAim, maybeSwap, POKE_TYPES, energyType, attackTypes, balance, planCards, planText, planSet, resolve, sideGrid, compareLists });
})();
