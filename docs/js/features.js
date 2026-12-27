// Pure helpers for events, testing and sharing (window.tcgFeatures): rounds and top cut, table counters, matchup
// alerts, version comparison, testing goals, side plan sheets, deck links and group results.
// No DOM, so tests can load them in a VM. Needs logic.js and tools.js.
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const L = root.tcgLogic;
  const M = root.tcgTools;
  const low = (s) => String(s ?? "").trim().toLowerCase();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

  // ---------------- events: rounds, points and the cut ----------------
  /** Usual round length in minutes, [Bo1, Bo3]. Shops set their own, so it can be changed. */
  const ROUND = { pokemon: [25, 50], yugioh: [25, 50], swu: [25, 55] };
  const roundMinutes = (game, bestOf) => (ROUND[game] || ROUND.pokemon)[Number(bestOf) === 1 ? 0 : 1];
  /** Usual Swiss rounds for a number of players: enough for one undefeated player. */
  const swissRounds = (players) => (players > 2 ? Math.max(2, Math.ceil(Math.log2(players))) : 0);
  const usualCut = (players) => (players > 16 ? 8 : players > 8 ? 4 : 0);
  /**
   * An event's record so far. matches: its matches; ev: { byes, ids } (rounds that had no games: a bye counts as a
   * win, an intentional draw as a draw). → { w, l, d, played, points, text }.
   */
  function record(matches, ev = {}) {
    const n = (r) => matches.filter((m) => m.result === r).length;
    const w = n("win") + (Number(ev.byes) || 0);
    const l = n("loss");
    const d = n("draw") + (Number(ev.ids) || 0);
    return { w, l, d, played: w + l + d, points: 3 * w + d, text: `${w}-${l}${d ? `-${d}` : ""}` };
  }
  /**
   * Where a points total would land after the last round, from how Swiss spreads records when every match is even:
   * of N players, about N·C(R,w)/2^R finish with w wins. "in" (everyone on it fits), "bubble" (some fit, on
   * tiebreaks) or "out". An estimate: draws and players who drop move the real line a little.
   */
  function standing(points, { players, rounds, cut }) {
    let above = 0;
    let level = 0;
    for (let w = 0; w <= rounds; w++) {
      const n = players * Math.exp(M.lnC(rounds, w) - rounds * Math.LN2);
      if (3 * w > points) above += n; else if (3 * w === points) level += n;
    }
    // Nobody is expected on a total with a draw in it, but you are: count yourself.
    level = Math.max(1, level);
    if (above + level <= cut + 0.5) return { where: "in", chance: 1 };
    if (above >= cut - 0.5) return { where: "out", chance: 0 };
    return { where: "bubble", chance: (cut - above) / level };
  }
  /**
   * What you need from here for the cut. rec: record(); set: { players, rounds, cut }.
   * → null when the event has no cut or numbers missing, else { left, paths: [{ wins, losses, draws, where, chance }], state, text }.
   */
  function forCut(rec, set) {
    const s = { players: Number(set.players) || 0, rounds: Number(set.rounds) || 0, cut: Number(set.cut) || 0 };
    if (!s.players || !s.rounds || !s.cut) return null;
    if (s.players <= s.cut) return { left: Math.max(0, s.rounds - rec.played), paths: [], state: "in", text: "Everyone makes the cut." };
    const left = Math.max(0, s.rounds - rec.played);
    const path = (wins, draws) => ({ wins, draws, losses: left - wins - draws, ...standing(rec.points + 3 * wins + draws, s) });
    const paths = Array.from({ length: left + 1 }, (_, i) => path(left - i, 0));
    const best = paths[0];
    const safe = paths.filter((p) => p.where === "in").pop();
    const hope = paths.filter((p) => p.where === "bubble").pop();
    const drawIn = left > 0 && left <= 2 && path(0, left).where === "in";
    const winDraw = left > 1 && path(1, left - 1).where === "in";
    const odds = (p) => `about ${Math.max(5, Math.round(p.chance * 20) * 5)}% on tiebreaks`;
    const games = left === 1 ? "your last round" : `your last ${left} rounds`;
    let text;
    let state = "live";
    if (!left) { state = best.where; text = best.where === "in" ? `${rec.text} should make top ${s.cut}.` : best.where === "bubble" ? `${rec.text} is on the bubble for top ${s.cut}: ${odds(best)}.` : `${rec.text} most likely misses top ${s.cut}.`; }
    else if (best.where === "out") { state = "out"; text = `Top ${s.cut} is most likely out of reach, even if you win ${games}.`; }
    else if (safe && safe.wins === 0) { state = "in"; text = `You should make top ${s.cut} whatever happens in ${games}.`; }
    else if (safe) {
      text = safe.wins === left ? `Win ${games} to make top ${s.cut}.` : `Win ${safe.wins} of ${games} to make top ${s.cut}.`;
      if (drawIn) text += left === 1 ? " A draw is enough too." : " Drawing both is enough too.";
      else if (winDraw) text += left === 2 ? " One win and a draw is enough too." : "";
      if (hope && hope.wins < safe.wins) text += ` ${hope.wins ? `With ${plural(hope.wins, "win")}` : "Without a win"} you'd be on the bubble (${odds(hope)}).`;
    } else text = `Even if you win ${games}, you'd be on the bubble for top ${s.cut} (${odds(best)}).`;
    return { left, paths, state, text };
  }

  // ---------------- the table: round clock and counters ----------------
  // A clock is { mins, end } while running (end: when it hits zero, ms) or { mins, left } while paused (ms).
  const clock = {
    fresh: (mins) => ({ mins, left: mins * 60000 }),
    left: (c, now) => (c.end ? c.end - now : c.left),
    start: (c, now) => (c.end ? c : { mins: c.mins, end: now + c.left }),
    pause: (c, now) => (c.end ? { mins: c.mins, left: c.end - now } : c),
    add: (c, mins) => (c.end ? { ...c, end: c.end + mins * 60000 } : { ...c, left: c.left + mins * 60000 }),
    /** "49:05"; past zero it counts up: "+1:20". */
    text(ms) {
      const s = ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
      return `${ms < 0 && s ? "+" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    },
  };
  /** What is counted per game: where it starts, the quick steps, and when a player has won or lost. */
  const COUNTERS = {
    yugioh: { name: "Life points", start: 8000, min: 0, steps: [-1000, -500, -100], half: true, lost: (n) => n <= 0 },
    pokemon: { name: "Prizes left", start: 6, min: 0, max: 6, steps: [-1, 1], won: (n) => n <= 0 },
    swu: { name: "Base damage", start: 0, min: 0, steps: [1, 2, 3, 5, -1], hp: 30, lost: (n, hp) => n >= hp },
  };
  /** A table for one game of a match: { game, you, opp, hp: [you, opp], log: [{ who, from, to }] }. */
  const table = (game, hp) => ({ game, you: COUNTERS[game].start, opp: COUNTERS[game].start, hp: hp || [COUNTERS[game].hp || 0, COUNTERS[game].hp || 0], log: [] });
  function count(t, who, to) {
    const c = COUNTERS[t.game];
    const v = Math.min(c.max ?? 999999, Math.max(c.min, Math.round(Number(to) || 0)));
    return v === t[who] ? t : { ...t, [who]: v, log: [...t.log, { who, from: t[who], to: v }].slice(-200) };
  }
  function uncount(t) {
    const last = t.log[t.log.length - 1];
    return last ? { ...t, [last.who]: last.from, log: t.log.slice(0, -1) } : t;
  }
  /** "win", "loss" or "" from the counters. */
  function decided(t) {
    const c = COUNTERS[t.game];
    const gone = (who, i) => (c.lost ? c.lost(t[who], t.hp[i]) : false);
    const took = (who) => (c.won ? c.won(t[who]) : false);
    const you = took("you") || gone("opp", 1);
    const opp = took("opp") || gone("you", 0);
    return you === opp ? "" : you ? "win" : "loss";
  }

  // ---------------- matchup alerts ----------------
  /**
   * Weak spots of one deck: opponents where the win rate is low over enough games to mean something, whole or on one
   * side of the die roll. A row needs `min` games, 40% or less, and better than 4-in-5 confidence that it is under 50%.
   * → [{ opp, went: "" | "first" | "second", w, l, n, pct }], worst first.
   */
  function alerts(matches, games, { deckId, opp, min = 5 } = {}) {
    const ms = new Map(matches.filter((m) => (!deckId || m.deck_id === deckId) && (!opp || low(m.opp) === low(opp)) && low(m.opp)).map((m) => [m.id, m]));
    const by = new Map();
    for (const g of games) {
      const m = ms.get(g.match_id);
      if (!m || (g.result !== "win" && g.result !== "loss")) continue;
      for (const went of ["", g.went].filter((v, i) => !i || v)) {
        const k = `${low(m.opp)}|${went}`;
        const r = by.get(k) || by.set(k, { opp: m.opp, went, w: 0, l: 0 }).get(k);
        if (g.result === "win") r.w++; else r.l++;
      }
    }
    const out = [];
    for (const r of by.values()) {
      const n = r.w + r.l;
      if (n < min || r.w / n > 0.4 || M.wilson(r.w, n, 0.85)[1] >= 0.5) continue;
      out.push({ ...r, n, pct: Math.round((100 * r.w) / n) });
    }
    // One side of the roll is only worth saying when it is clearly worse than the matchup as a whole.
    const whole = new Map(out.filter((r) => !r.went).map((r) => [low(r.opp), r]));
    return out.filter((r) => {
      const all = whole.get(low(r.opp));
      return !r.went || !all || r.w / r.n < all.w / all.n - 0.05;
    }).sort((a, b) => a.w / a.n - b.w / b.n || b.n - a.n);
  }
  const alertText = (a) => `You're ${a.w}–${a.l} in games against ${a.opp}${a.went ? ` going ${a.went}` : ""}.`;

  // ---------------- comparing two versions ----------------
  const lean = (p) => (p < 0.05 ? "Very likely a real difference" : p < 0.2 ? "Probably a real difference, but keep playing" : "Too close to call: this could be luck");
  /** a, b: version rows (a is the older). → { cards: diff, rows: [{ label, a, b, change }], matchups: [...], verdict }. */
  function versus(a, b, matches, games) {
    const listOf = (v) => { try { return Array.isArray(v.list) ? v.list : JSON.parse(v.list || "[]"); } catch { return []; } };
    const of = (v) => matches.filter((m) => m.version_id === v.id && m.result);
    const [am, bm] = [of(a), of(b)];
    const [as, bs] = [L.summary(am, games), L.summary(bm, games)];
    const change = (x, y) => (x.n && y.n ? Math.round(10 * (y.pct - x.pct)) / 10 : null);
    const row = (label, k) => ({ label, a: as[k], b: bs[k], change: change(as[k], bs[k]) });
    const [amu, bmu] = [am, bm].map((ms) => new Map(L.matchups(ms, games, 0).map((r) => [low(r.opp), r])));
    const none = { n: 0, w: 0, pct: null };
    const matchups = [...new Set([...amu.keys(), ...bmu.keys()])].map((k) => {
      const [x, y] = [amu.get(k), bmu.get(k)];
      const [xa, yb] = [x ? x.matches : none, y ? y.matches : none];
      return { opp: (y || x).opp, a: xa, b: yb, change: change(xa, yb) };
    }).sort((x, y) => (y.a.n && y.b.n ? 1 : 0) - (x.a.n && x.b.n ? 1 : 0) || y.a.n + y.b.n - x.a.n - x.b.n);
    const t = M.compare(bs.games.w, bs.games.n, as.games.w, as.games.n);
    return { cards: L.diff(listOf(a), listOf(b)), rows: [row("Matches", "matches"), row("Games", "games"), row("Going first", "first"), row("Going second", "second")], matchups,
      verdict: !t ? "Play some matches with both versions to compare them." : `${lean(t.p)}.` };
  }

  // ---------------- testing goals ----------------
  /**
   * goal: { deck, version, opp, games, by, from, at }: play `games` games with a deck, against `opp` if given, by a day.
   * → { done, left, pct, days (to the deadline, or null), state: "done" | "late" | "open", w, l }.
   */
  function goalProgress(goal, matches, games, today) {
    const ids = new Set(matches.filter((m) => m.deck_id === goal.deck && (!goal.version || m.version_id === goal.version) && (!goal.opp || low(m.opp) === low(goal.opp))
      && String(m.day) >= String(goal.from || "") && (!goal.at || String(m.day) > String(goal.from || "") || (m.created_at || 0) >= goal.at)).map((m) => m.id));
    const mine = games.filter((g) => ids.has(g.match_id) && g.result);
    const done = mine.length;
    const want = Math.max(1, Number(goal.games) || 1);
    const days = goal.by ? Math.round((Date.parse(`${goal.by}T00:00Z`) - Date.parse(`${today}T00:00Z`)) / 86400000) : null;
    return { done, left: Math.max(0, want - done), pct: Math.min(100, Math.round((100 * done) / want)), days, state: done >= want ? "done" : days != null && days < 0 ? "late" : "open",
      w: mine.filter((g) => g.result === "win").length, l: mine.filter((g) => g.result === "loss").length };
  }

  // ---------------- side plan sheets ----------------
  /** "2 Droll & Lock Bird, 1x Cosmic Cyclone; Called by" → [{ qty, name }]. A comma inside a name stays when no number follows it. */
  function planCards(text) {
    const out = [];
    for (const part of String(text ?? "").split(/[;\n]|,(?=\s*[+-]?\d+\s*x?\s)/i)) {
      const t = part.trim().replace(/^[+-]\s*/, "");
      if (!t) continue;
      const m = /^(\d{1,2})\s*x?\s+(.+)$/i.exec(t) || /^(.+?)\s+x?(\d{1,2})$/i.exec(t);
      if (!m) { out.push({ qty: 1, name: t }); continue; }
      const front = /^\d+$/.test(m[1]);
      out.push({ qty: Number(front ? m[1] : m[2]), name: (front ? m[2] : m[1]).trim() });
    }
    return out;
  }
  /** Plans → { plans: [{ opp, note, in, out, nIn, nOut, even }], cards: [{ name, moves: [±n per plan] }] }. */
  function planSheet(plans, game) {
    const sum = (l) => l.reduce((a, c) => a + c.qty, 0);
    const rows = plans.map((p) => {
      const [i, o] = [planCards(p.cards_in), planCards(p.cards_out)];
      return { opp: p.opp, note: p.note || "", in: i, out: o, nIn: sum(i), nOut: sum(o), even: sum(i) === sum(o) || (game === "swu" && sum(i) > sum(o)) }; // a Star Wars deck may grow
    });
    const names = new Map();
    for (const r of rows) for (const c of [...r.out, ...r.in]) if (!names.has(low(c.name))) names.set(low(c.name), c.name);
    const got = (l, k) => sum(l.filter((c) => low(c.name) === k));
    return { plans: rows, cards: [...names].map(([k, name]) => ({ name, moves: rows.map((r) => got(r.in, k) - got(r.out, k)) })) };
  }

  // ---------------- sharing a deck ----------------
  // The whole deck travels inside the link, after the "#", which browsers never send to a server. Nothing is stored.
  // Shape before packing: [1, game, name, format, "section letter + cards"…]. Names are left out where a code says enough.
  const GAME_CODE = { pokemon: "p", yugioh: "y", swu: "s" };
  function deckPack(d, list) {
    const secs = L.SECTIONS[d.game];
    const rows = secs.map((sec) => list.filter((c) => (c.section || secs[0]) === sec && c.qty > 0).map((c) => (c.passcode ? `${c.qty}*${Number(c.passcode).toString(36)}` : c.set && c.number ? `${c.qty}.${c.set}.${c.number}` : `${c.qty}~${String(c.name).replace(/\|/g, "/").slice(0, 150)}`)).join("|"));
    return JSON.stringify([1, GAME_CODE[d.game], String(d.name || "").slice(0, 80), String(d.format || "").slice(0, 40), ...rows]);
  }
  /** The text from a link → { name, game, format, list }. Throws on anything that isn't a deck: links come from other people. */
  function deckUnpack(text) {
    const bad = () => new Error("That deck link is damaged. Ask for it again.");
    let a;
    try { a = JSON.parse(text); } catch { throw bad(); }
    if (!Array.isArray(a)) throw bad();
    if (a[0] > 1) throw new Error("That deck link is from a newer version of Sideboard. Reload this page first.");
    const game = Object.keys(GAME_CODE).find((k) => GAME_CODE[k] === a[1]);
    if (a[0] !== 1 || !game || typeof a[2] !== "string" || typeof a[3] !== "string") throw bad();
    const list = [];
    L.SECTIONS[game].forEach((section, i) => {
      if (typeof a[4 + i] !== "string") throw bad();
      for (const part of a[4 + i].split("|").filter(Boolean)) {
        const m = /^(\d{1,2})(?:\*([0-9a-z]{1,8})|\.([A-Za-z0-9-]{1,10})\.([A-Za-z0-9-]{1,10})|~(.{1,150}))$/.exec(part);
        const qty = m && Number(m[1]);
        if (!qty || qty > 60 || list.length >= 250) throw bad();
        list.push(m[2] ? { qty, name: "", section, passcode: parseInt(m[2], 36) } : m[3] ? { qty, name: "", section, set: m[3], number: m[4] } : { qty, name: m[5], section });
      }
    });
    return { name: a[2].slice(0, 80) || "Shared deck", game, format: a[3].slice(0, 40), list };
  }

  // ---------------- testing groups ----------------
  /**
   * What a group sees of your matches: totals per deck and opponent, and nothing else (no dates, notes, events,
   * names or lists). shared: [{ id, as }], as: the name the group's decks are pooled under.
   */
  function groupRows(shared, matches, games, decks) {
    const byId = new Map(decks.map((d) => [d.id, d]));
    const byMatch = new Map();
    for (const g of games) (byMatch.get(g.match_id) || byMatch.set(g.match_id, []).get(g.match_id)).push(g);
    const rows = new Map();
    for (const s of shared) {
      const d = byId.get(s.id);
      if (!d) continue;
      const deck = String(s.as || d.archetype || d.name).trim().slice(0, 60);
      for (const m of matches.filter((y) => y.deck_id === d.id && y.result && low(y.opp))) {
        const opp = String(m.opp).trim().slice(0, 60);
        const k = [d.game, low(deck), low(opp)].join("|");
        const r = rows.get(k) || rows.set(k, { game: d.game, deck, opp, n: 0, w: 0, first_n: 0, first_w: 0, second_n: 0, second_w: 0 }).get(k);
        r.n++;
        if (m.result === "win") r.w++;
        for (const g of byMatch.get(m.id) || []) {
          if (!g.result || (g.went !== "first" && g.went !== "second")) continue;
          r[`${g.went}_n`]++;
          if (g.result === "win") r[`${g.went}_w`]++;
        }
      }
    }
    return [...rows.values()].sort((a, b) => b.n - a.n || a.deck.localeCompare(b.deck) || a.opp.localeCompare(b.opp)).slice(0, 400);
  }
  /** Everyone's rows → per deck, its matchups with who played them: [{ game, deck, n, w, opps: [{ opp, n, w, first_n…, by: [{ name, n, w }] }] }]. */
  function pool(rows) {
    const decks = new Map();
    const KEYS = ["n", "w", "first_n", "first_w", "second_n", "second_w"];
    for (const r of rows) {
      const k = `${r.game}|${low(r.deck)}`;
      const d = decks.get(k) || decks.set(k, { game: r.game, deck: r.deck, n: 0, w: 0, opps: new Map() }).get(k);
      const o = d.opps.get(low(r.opp)) || d.opps.set(low(r.opp), { opp: r.opp, n: 0, w: 0, first_n: 0, first_w: 0, second_n: 0, second_w: 0, by: [] }).get(low(r.opp));
      d.n += r.n; d.w += r.w;
      for (const c of KEYS) o[c] += r[c];
      o.by.push({ name: r.name, n: r.n, w: r.w });
    }
    return [...decks.values()].map((d) => ({ ...d, opps: [...d.opps.values()].sort((a, b) => b.n - a.n || a.opp.localeCompare(b.opp)) })).sort((a, b) => b.n - a.n);
  }

  root.tcgFeatures = Object.freeze({ roundMinutes, swissRounds, usualCut, record, standing, forCut, clock, COUNTERS, table, count, uncount, decided, alerts, alertText, versus, goalProgress, planCards, planSheet, deckPack, deckUnpack, groupRows, pool, plural });
})();
