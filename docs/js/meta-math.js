// What tournament results say (window.tcgMetaMath): how much each deck is played and how that changes, what its lists
// have in common, and how a list of yours differs. No page and no network here, so tests can load it.
// A format, as scripts/meta.mjs writes it: { weeks: [{ from, events, lists }], decks: [{ id, name, face, w: [[played, wins, losses, draws, top8]] }] }
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const L = root.tcgLogic;
  const low = (s) => String(s ?? "").trim().toLowerCase();
  const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);
  const EMPTY = [0, 0, 0, 0, 0];

  /** The weeks to compare: the last two with results, and the two with results before those. → { now: [i], before: [i] } */
  function windows(weeks) {
    const have = weeks.flatMap((w, i) => (w.lists ? [i] : []));
    return { now: have.slice(-2), before: have.slice(-4, -2) };
  }
  /** Each deck in the last two weeks, the most played first: { deck, n, share, delta, w, l, win, top8 }.
   *  share and delta are fractions of all decks; delta is null without earlier weeks to compare; win is null under 10 matches. */
  function table(f) {
    const { now, before } = windows(f.weeks);
    const of = (at) => sum(at, (i) => f.weeks[i].lists);
    const all = of(now);
    const was = of(before);
    return f.decks.map((deck) => {
      const get = (at, k) => sum(at, (i) => (deck.w[i] || EMPTY)[k]);
      const n = get(now, 0);
      const w = get(now, 1);
      const l = get(now, 2);
      const share = all ? n / all : 0;
      return { deck, n, share, delta: was ? share - get(before, 0) / was : null, w, l, win: w + l >= 10 ? w / (w + l) : null, top8: get(now, 4) };
    }).filter((r) => r.n || r.delta).sort((a, b) => b.n - a.n || a.deck.name.localeCompare(b.deck.name));
  }
  /** A deck's share week by week; null where a week has no results. */
  const shares = (f, deck) => f.weeks.map((w, i) => (w.lists ? (deck.w[i] || EMPTY)[0] / w.lists : null));
  /** The deck that gained the most and the one that lost the most, when it's at least two points. */
  function movers(rows) {
    const by = rows.filter((r) => r.delta != null).sort((a, b) => b.delta - a.delta);
    const up = by[0];
    const down = by[by.length - 1];
    return { up: up && up.delta >= 0.02 ? up : null, down: down && down.delta <= -0.02 ? down : null };
  }

  /** A kept list → rows like any deck list here. */
  function rowsOf(game, list, names) {
    return list.cards.map(([qty, section, key]) => {
      const name = names[key] || key.replace(/^\? /, "");
      if (key.startsWith("? ")) return { qty, section, name };
      if (game === "yugioh") return { qty, section, name, passcode: Number(key) };
      const [set, number] = key.split(" ");
      return { qty, section, name, set, number };
    });
  }
  const idOf = (row, find) => { const c = find && find(row); return c ? `c:${c.id}` : `n:${low(row.name)}`; };
  const typical = (counts) => { const n = new Map(); for (const c of counts) n.set(c, (n.get(c) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]; };
  /** What a deck's lists have in common: [{ section, name, entry, share, copies }], per section, the most played first.
   *  share: the part of the lists that play it; copies: the usual number in those that do. */
  function common(lists, game, find) {
    const by = new Map();
    for (const rows of lists) {
      const own = new Map();
      for (const r of rows) {
        const k = `${r.section}|${idOf(r, find)}`;
        if (own.has(k)) own.get(k).qty += r.qty; else own.set(k, { ...r });
      }
      for (const [k, r] of own) {
        if (!by.has(k)) { const { qty, ...entry } = r; by.set(k, { id: k, section: r.section, name: r.name, entry, counts: [] }); }
        by.get(k).counts.push(r.qty);
      }
    }
    const order = L.SECTIONS[game];
    return [...by.values()].map(({ counts, ...c }) => ({ ...c, share: counts.length / lists.length, copies: typical(counts) }))
      .sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || b.share - a.share || b.copies - a.copies || a.name.localeCompare(b.name));
  }
  /** Your list against what's common: { less: cards at least half of them play and you have fewer of, more: cards of yours
   *  that at most one in six plays }. Each: a common() row with `mine`. */
  function against(mine, usual, find) {
    const have = new Map();
    for (const r of mine) { const k = `${r.section}|${idOf(r, find)}`; have.set(k, { ...r, qty: ((have.get(k) || {}).qty || 0) + r.qty }); }
    const less = usual.filter((u) => u.share >= 0.5 && ((have.get(u.id) || {}).qty || 0) < u.copies).map((u) => ({ ...u, mine: (have.get(u.id) || {}).qty || 0 }));
    const by = new Map(usual.map((u) => [u.id, u]));
    const more = [...have].filter(([k]) => !by.has(k) || by.get(k).share <= 1 / 6).map(([k, { qty, ...entry }]) => ({ copies: 0, share: 0, ...by.get(k), id: k, section: entry.section, name: entry.name, entry, mine: qty }));
    return { less, more: more.sort((a, b) => a.share - b.share || b.mine - a.mine) };
  }
  /** How much two lists share, 0 to 1. */
  function alike(a, b, find) {
    const n = new Map();
    for (const r of a) n.set(idOf(r, find), (n.get(idOf(r, find)) || 0) + r.qty);
    let both = 0;
    for (const r of b) { const k = idOf(r, find); const x = Math.min(n.get(k) || 0, r.qty); both += x; if (x) n.set(k, n.get(k) - x); }
    return both / Math.max(1, sum(a, (r) => r.qty), sum(b, (r) => r.qty));
  }
  /** The deck whose lists yours is most like, if it is at all: { deck, alike } or null. lists: [{ deck, rows }] */
  function closest(mine, lists, find) {
    let best = null;
    for (const l of lists) { const a = alike(mine, l.rows, find); if (!best || a > best.alike) best = { deck: l.deck, alike: a }; }
    return best && best.alike >= 0.3 ? best : null;
  }

  root.tcgMetaMath = Object.freeze({ windows, table, shares, movers, rowsOf, common, against, alike, closest });
})();
