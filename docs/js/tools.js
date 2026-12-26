// TCG tracker: deckbuilding maths (window.tcgTools). Pure functions, no DOM; tested in tests/tcg_tracker.test.ts.
// Draw odds (hypergeometric, exact), several conditions at once, a seeded hand simulator, Pokémon mulligans and
// prizes, Star Wars Unlimited cost curve and aspect penalties, and the statistics of a win rate.
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;

  // ---------------- counting ----------------
  const LNF = [0];
  const lnFact = (n) => { for (let i = LNF.length; i <= n; i++) LNF[i] = LNF[i - 1] + Math.log(i); return LNF[n]; };
  /** ln C(n, k); -Infinity when impossible. */
  const lnC = (n, k) => (k < 0 || k > n || n < 0 ? -Infinity : lnFact(n) - lnFact(k) - lnFact(n - k));
  /** P(exactly k copies) drawing n cards from N with K copies. */
  const pmf = (N, K, n, k) => Math.exp(lnC(K, k) + lnC(N - K, n - k) - lnC(N, n));
  /** P(at least k copies) drawing n cards from N with K copies (k ≤ 0 gives 1). */
  function atLeast(N, K, n, k) {
    if (k <= 0) return 1;
    n = Math.min(n, N);
    let p = 0;
    for (let j = k; j <= Math.min(K, n); j++) p += pmf(N, K, n, j);
    return Math.min(1, p);
  }
  /** Expected copies in n cards. */
  const expected = (N, K, n) => (N ? (Math.min(n, N) * K) / N : 0);

  /**
   * Several groups at once, exact (multivariate hypergeometric). The groups must not share cards.
   * reqs: [{ K, min, max? }]. P(every group has between min and max copies) drawing n from N.
   */
  function allOf(N, reqs, n) {
    n = Math.min(n, N);
    const rest = N - reqs.reduce((a, r) => a + r.K, 0);
    if (rest < 0) return NaN;
    const total = lnC(N, n);
    let p = 0;
    const walk = (i, used, ln) => {
      if (used > n) return;
      if (i === reqs.length) { p += Math.exp(ln + lnC(rest, n - used) - total); return; }
      const r = reqs[i];
      const hi = Math.min(r.K, r.max == null ? r.K : r.max, n - used);
      for (let c = Math.max(0, r.min || 0); c <= hi; c++) walk(i + 1, used + c, ln + lnC(r.K, c));
    };
    walk(0, 0, 0);
    return Math.min(1, p);
  }

  // ---------------- turns ----------------
  /**
   * Per game: deck size, opening hand, cards drawn a turn, whether the player going first / second draws on
   * their first turn, mulligans, prizes, and what a "turn" is called. SWU draws 2 in each regroup phase, so a
   * "round" N has seen 6 + 2(N-1) cards whoever started.
   */
  const RULES = {
    pokemon: { deck: 60, hand: 7, draw: 1, firstDraws: true, secondDraws: true, prizes: 6, turn: "Turn", maxCopies: 4 },
    yugioh: { deck: 40, hand: 5, draw: 1, firstDraws: false, secondDraws: true, prizes: 0, turn: "Turn", maxCopies: 3 },
    swu: { deck: 50, hand: 6, draw: 2, firstDraws: false, secondDraws: false, prizes: 0, turn: "Round", maxCopies: 3 },
  };
  /** Cards seen by your own turn `turn` (1 = your first turn, after its draw). */
  function seen(rules, turn, first) {
    const t1 = first ? rules.firstDraws : rules.secondDraws;
    return rules.hand + rules.draw * (Math.max(1, turn) - 1) + (t1 ? rules.draw : 0);
  }
  /** Cards seen in the opening hand only. */
  const opening = (rules) => rules.hand;

  /** Copies table: for 1..maxCopies copies, P(≥1) in each of the given card counts. */
  function copiesTable(N, maxCopies, counts) {
    const rows = [];
    for (let k = 1; k <= maxCopies; k++) rows.push({ copies: k, odds: counts.map((n) => atLeast(N, k, n, 1)) });
    return rows;
  }
  /** Fewest copies (up to max) that reach the target odds of ≥1 in n cards, or null. */
  function copiesFor(N, n, target, max) {
    for (let k = 1; k <= (max || N); k++) if (atLeast(N, k, n, 1) >= target) return k;
    return null;
  }

  // ---------------- simulation ----------------
  /** Seeded random numbers in [0, 1) (mulberry32), so a test or a "same hands again" can repeat. */
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** [{ key, qty }] → an array with one entry per copy. */
  const expand = (cards) => cards.flatMap((c) => Array(Math.max(0, c.qty | 0)).fill(c.key));
  /** Shuffle in place (Fisher–Yates); only the first `upto` places are needed for a draw. */
  function shuffle(arr, rand, upto) {
    const n = Math.min(arr.length, upto == null ? arr.length : upto);
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rand() * (arr.length - i));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  /**
   * Does a hand meet a combo? line: { reqs: [{ keys: Set|array, min }] }. Each card in the hand counts for
   * every group it is in, except that one copy is not used twice within the same combo: copies are handed out
   * to requirements by a small search, so "1 starter and 1 extender" with one card in both needs two cards.
   */
  function meets(hand, line) {
    const reqs = line.reqs.map((r) => ({ keys: r.keys instanceof Set ? r.keys : new Set(r.keys), min: r.min || 1 }));
    const need = reqs.map((r) => r.min);
    const useful = hand.filter((k) => reqs.some((r) => r.keys.has(k)));
    const go = (i) => {
      if (need.every((x) => x <= 0)) return true;
      if (i >= useful.length) return false;
      for (let r = 0; r < reqs.length; r++) {
        if (need[r] > 0 && reqs[r].keys.has(useful[i])) {
          need[r]--;
          const ok = go(i + 1);
          need[r]++;
          if (ok) return true;
        }
      }
      return go(i + 1);
    };
    return go(0);
  }
  /**
   * Simulate hands: P(each combo) and P(any combo) in n cards. cards: [{ key, qty }]; lines as in meets().
   * Returns { trials, any, each: [p], margin } (margin: 95% half-width for a probability near 0.5).
   */
  function simulate(cards, lines, n, trials, seed) {
    const deck = expand(cards);
    const rand = rng(seed == null ? Date.now() : seed);
    const t = Math.max(1, trials || 20000);
    const hits = lines.map(() => 0);
    let any = 0;
    const prepared = lines.map((l) => ({ reqs: l.reqs.map((r) => ({ keys: new Set(r.keys), min: r.min || 1 })) }));
    for (let i = 0; i < t; i++) {
      shuffle(deck, rand, n);
      const hand = deck.slice(0, Math.min(n, deck.length));
      let ok = false;
      prepared.forEach((l, j) => { if (meets(hand, l)) { hits[j]++; ok = true; } });
      if (ok) any++;
    }
    return { trials: t, any: any / t, each: hits.map((x) => x / t), margin: 1.96 * Math.sqrt(0.25 / t) };
  }

  // ---------------- Pokémon ----------------
  /** Mulligan odds with `basics` Basic Pokémon: P(a 7-card hand has none) and the expected number of mulligans. */
  function mulligan(N, basics, hand) {
    const p = basics > 0 ? pmf(N, basics, hand || 7, 0) : 1;
    return { p, expected: p < 1 ? p / (1 - p) : Infinity };
  }
  /** Prize odds for a card with K copies: P(≥1 prized), P(every copy prized), expected copies prized. */
  function prized(N, K, prizes) {
    const pz = prizes == null ? 6 : prizes;
    return { any: atLeast(N, K, pz, 1), all: K <= pz ? pmf(N, K, pz, K) : 0, expected: expected(N, K, pz) };
  }

  // ---------------- Star Wars Unlimited ----------------
  /**
   * Aspect icons a card needs that the leader and base don't give (each one costs 2 more). Both are lists of
   * aspect names, with repeats (a card with two Vigilance icons needs two).
   */
  function missingAspects(cardAspects, have) {
    const pool = (have || []).slice();
    const out = [];
    for (const a of cardAspects || []) {
      const i = pool.indexOf(a);
      if (i >= 0) pool.splice(i, 1); else out.push(a);
    }
    return out;
  }
  /**
   * Curve and makeup of a SWU deck. cards: [{ qty, name, cost, type, aspects, arenas }] (main deck only);
   * have: the leader's and base's aspects. Costs of 7+ share the last bucket.
   */
  function swuCurve(cards, have) {
    const curve = Array(8).fill(0);
    const types = {};
    const arenas = { Ground: 0, Space: 0 };
    const aspects = {};
    const off = [];
    let costSum = 0;
    let costN = 0;
    let penaltySum = 0;
    for (const c of cards) {
      const q = c.qty || 0;
      const cost = Number(c.cost);
      if (Number.isFinite(cost)) { curve[Math.min(7, Math.max(0, cost))] += q; costSum += cost * q; costN += q; }
      types[c.type || "?"] = (types[c.type || "?"] || 0) + q;
      if (c.type === "Unit") for (const a of c.arenas || []) if (a in arenas) arenas[a] += q;
      for (const a of c.aspects || []) aspects[a] = (aspects[a] || 0) + q;
      const miss = missingAspects(c.aspects, have);
      if (miss.length) { off.push({ name: c.name, qty: q, missing: miss, penalty: 2 * miss.length }); penaltySum += 2 * miss.length * q; }
    }
    return { curve, types, arenas, aspects, off, average: costN ? costSum / costN : 0, averageWithPenalty: costN ? (costSum + penaltySum) / costN : 0 };
  }

  // ---------------- win-rate statistics ----------------
  /** Normal CDF (Abramowitz–Stegun 7.1.26, error under 1.5e-7). */
  function normCdf(z) {
    const t = 1 / (1 + 0.3275911 * (Math.abs(z) / Math.SQRT2));
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
    return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
  }
  /** 95% Wilson interval for w wins in n: [low, high] as fractions; null with n = 0. */
  function wilson(w, n, z) {
    if (!n) return null;
    const zz = z || 1.96;
    const p = w / n;
    const d = 1 + (zz * zz) / n;
    const c = (p + (zz * zz) / (2 * n)) / d;
    const h = (zz * Math.sqrt((p * (1 - p)) / n + (zz * zz) / (4 * n * n))) / d;
    return [Math.max(0, c - h), Math.min(1, c + h)];
  }
  /** Is a's win rate really different from b's? Two-proportion z test: { diff, z, p } (two-sided p). */
  function compare(wa, na, wb, nb) {
    if (!na || !nb) return null;
    const pa = wa / na;
    const pb = wb / nb;
    const pool = (wa + wb) / (na + nb);
    const se = Math.sqrt(pool * (1 - pool) * (1 / na + 1 / nb));
    if (!se) return { diff: pa - pb, z: 0, p: 1 };
    const z = (pa - pb) / se;
    return { diff: pa - pb, z, p: 2 * (1 - normCdf(Math.abs(z))) };
  }
  /** Matches needed so a 95% range is within ±margin (fraction) of the true rate p (0.5 is the worst case). */
  const matchesNeeded = (margin, p) => Math.ceil((1.96 * 1.96 * (p == null ? 0.25 : p * (1 - p))) / (margin * margin));
  /** Match win chance from a game win chance: Bo1 is p, Bo3 is p²(3 − 2p). */
  const bo3 = (p) => p * p * (3 - 2 * p);
  /** P(at least `need` wins in `rounds` matches) at win chance p each. */
  function atLeastWins(rounds, need, p) {
    let s = 0;
    for (let k = Math.max(0, need); k <= rounds; k++) s += Math.exp(lnC(rounds, k) + k * Math.log(p || 1e-300) + (rounds - k) * Math.log(1 - p || 1e-300));
    return Math.min(1, s);
  }
  /** Chance of each record W-L over `rounds` matches: [{ wins, p }], most wins first. */
  const records = (rounds, p) => Array.from({ length: rounds + 1 }, (_, i) => rounds - i).map((w) => ({ wins: w, p: Math.exp(lnC(rounds, w) + w * Math.log(p || 1e-300) + (rounds - w) * Math.log(1 - p || 1e-300)) }));

  const pct = (p, digits) => (p == null || !Number.isFinite(p) ? "—" : `${(100 * p).toFixed(digits == null ? 1 : digits)}%`);

  root.tcgTools = Object.freeze({
    lnC, pmf, atLeast, expected, allOf, RULES, seen, opening, copiesTable, copiesFor, rng, expand, shuffle, meets, simulate,
    mulligan, prized, missingAspects, swuCurve, normCdf, wilson, compare, matchesNeeded, bo3, atLeastWins, records, pct,
  });
})();
