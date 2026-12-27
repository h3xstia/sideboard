// Pure helpers for the TCG tracker (Pokémon, Yu-Gi-Oh, Star Wars Unlimited): deck files, match results, the old
// sheet's rows, and stats. No SDK, no DOM, so tests can load them in a VM.
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const norm = (s) => String(s ?? "").trim();
  const low = (s) => norm(s).toLowerCase();

  const GAMES = { pokemon: "Pokémon", yugioh: "Yu-Gi-Oh", swu: "Star Wars Unlimited" };
  const FORMATS = { pokemon: ["Standard", "Expanded", "GLC"], yugioh: ["Advanced (TCG)", "OCG", "HAT", "Edison", "Goat"],
    swu: ["Premier", "Eternal", "Twin Suns", "Sealed", "Draft"] };
  /** Deck sections per game, in file order. */
  const SECTIONS = { pokemon: ["pokemon", "trainer", "energy"], yugioh: ["main", "extra", "side"], swu: ["leader", "base", "main", "side"] };
  const SECTION_NAME = { pokemon: "Pokémon", trainer: "Trainer", energy: "Energy", main: "Main", extra: "Extra", side: "Side", leader: "Leader", base: "Base" };

  // ---------------- deck lists ----------------
  // A list is [{ qty, name, section, set?, number?, passcode? }]. Pokémon cards are identified by
  // set code + number (Limitless / TCG Live codes), Yu-Gi-Oh cards by passcode (or name), Star Wars
  // Unlimited cards by set + number ("SOR 087"; swudb.com ids "SOR_087") and "Name, Subtitle".

  /** A .ydk file (YGOPRODeck, EDOPro, Omega): "#main", "#extra", "!side", one passcode per line. */
  function parseYdk(text) {
    const out = [];
    let section = "main";
    const bad = [];
    for (const raw of String(text ?? "").split(/\r?\n/)) {
      const t = raw.trim();
      if (!t) continue;
      if (/^#main/i.test(t)) { section = "main"; continue; }
      if (/^#extra/i.test(t)) { section = "extra"; continue; }
      if (/^!side/i.test(t)) { section = "side"; continue; }
      if (t.startsWith("#")) continue;
      if (!/^\d{3,10}$/.test(t)) { bad.push(t); continue; }
      const passcode = Number(t);
      const have = out.find((x) => x.passcode === passcode && x.section === section);
      if (have) have.qty++; else out.push({ qty: 1, name: "", section, passcode });
    }
    return { list: out, bad };
  }
  /** A list → .ydk text (names are not part of the format; cards need passcodes). */
  function toYdk(list) {
    const lines = ["#created by Sideboard"];
    for (const [sec, head] of [["main", "#main"], ["extra", "#extra"], ["side", "!side"]]) {
      lines.push(head);
      for (const c of list.filter((x) => (x.section || "main") === sec && x.passcode)) for (let i = 0; i < c.qty; i++) lines.push(String(c.passcode));
    }
    return lines.join("\n") + "\n";
  }
  /**
   * Pokémon TCG Live / Limitless text: "Pokémon: 12" headers, then "4 Pikachu ex SVI 57" lines
   * (set code and number optional). Also takes "3 Card Name" lines for either game, and
   * "Main Deck:" / "Extra Deck:" / "Side Deck:" headers (YGOPRODeck text export).
   */
  function parseText(text, game) {
    const out = [];
    const bad = [];
    let section = game === "pokemon" ? "pokemon" : "main";
    for (const raw of String(text ?? "").split(/\r?\n/)) {
      const t = raw.replace(/^\*\s*/, "").trim();
      if (!t) continue;
      const head = /^(pok[eé]mon|trainers?|energy|main(?: deck)?|extra(?: deck)?|side(?: deck)?|leaders?|bases?|deck|sideboard)\s*(?:\(\d+\))?\s*:?\s*\d*\s*$/i.exec(t);
      if (head) {
        const w = low(head[1]);
        section = w.startsWith("pok") ? "pokemon" : w.startsWith("trainer") ? "trainer" : w.startsWith("energy") ? "energy" : w.startsWith("main") || w === "deck" ? "main"
          : w.startsWith("extra") ? "extra" : w.startsWith("leader") ? "leader" : w.startsWith("base") ? "base" : "side";
        continue;
      }
      if (game === "swu") {
        // "3 SOR 087" / "3 SOR_087" / "SOR_087" (a code alone), and "3 | Name | Subtitle".
        let c = /^(?:(\d{1,2})\s*x?\s+)?([A-Z][A-Z0-9]{1,6})[\s_]+(\d{1,4}[A-Z]?)$/i.exec(t);
        if (c) { out.push({ qty: Number(c[1] || 1), name: "", section, set: c[2].toUpperCase(), number: swuNum(c[3]) }); continue; }
        c = /^(\d{1,2})\s*x?\s*\|\s*(.+)$/.exec(t);
        if (c) { out.push({ qty: Number(c[1]), name: c[2].split("|").map((x) => x.trim()).filter(Boolean).join(", "), section }); continue; }
      }
      if (/^total cards/i.test(t)) continue;
      let m = /^(\d{1,2})x?\s+(.+?)\s+((?=[A-Z0-9-]*[A-Z])[A-Z0-9][A-Z0-9-]{1,6})\s+([A-Za-z]{0,4}\d{1,4}[a-z]?)$/.exec(t);
      if (m && game !== "yugioh") { out.push({ qty: Number(m[1]), name: m[2].trim(), section, set: m[3], number: game === "swu" ? swuNum(m[4]) : m[4].replace(/^0+(?=\d)/, "") }); continue; }
      m = /^(\d{1,2})x?\s+(.+)$/.exec(t);
      if (m) { out.push({ qty: Number(m[1]), name: m[2].trim(), section }); continue; }
      bad.push(t);
    }
    return { list: out, bad };
  }
  /** A Pokémon list → TCG Live / Limitless text. */
  function toPtcgl(list) {
    const parts = [];
    for (const sec of SECTIONS.pokemon) {
      const cards = list.filter((c) => (c.section || "pokemon") === sec);
      if (!cards.length) continue;
      parts.push(`${SECTION_NAME[sec]}: ${cards.reduce((a, c) => a + c.qty, 0)}`);
      for (const c of cards) parts.push(`${c.qty} ${c.name}${c.set ? ` ${c.set} ${c.number || ""}`.trimEnd() : ""}`);
      parts.push("");
    }
    parts.push(`Total Cards: ${list.reduce((a, c) => a + c.qty, 0)}`);
    return parts.join("\n") + "\n";
  }
  /** Any list → plain text, section by section ("3 Ash Blossom & Joyous Spring"). */
  function toText(list, game) {
    const parts = [];
    for (const sec of SECTIONS[game] || ["main"]) {
      const cards = list.filter((c) => (c.section || SECTIONS[game][0]) === sec);
      if (!cards.length) continue;
      parts.push(`${SECTION_NAME[sec]} (${cards.reduce((a, c) => a + c.qty, 0)})`);
      for (const c of cards) parts.push(`${c.qty} ${c.name || c.passcode || `${c.set} ${c.number}`}`);
      parts.push("");
    }
    return parts.join("\n");
  }
  /** Star Wars Unlimited numbers: "87", "087" → "087" (three digits, as swudb.com ids have them); a letter stays ("087F"). */
  const swuNum = (n) => { const m = /^0*(\d+)([A-Z]?)$/i.exec(norm(n)); return m ? m[1].padStart(3, "0") + m[2].toUpperCase() : norm(n).toUpperCase(); };
  /**
   * A swudb.com deck export (also Karabast and Melee): { metadata: { name }, leader, secondleader?,
   * base, deck: [{ id: "SOR_087", count }], sideboard }. Names are not in it (filled in later).
   */
  function parseSwuJson(text) {
    const out = [];
    const bad = [];
    let d;
    try { d = JSON.parse(text); } catch { return { list: [], bad: ["Not valid JSON"] }; }
    const one = (e, section) => {
      const m = /^([A-Z0-9]+)_(\d{1,4}[A-Z]?)$/i.exec(norm(e && e.id));
      if (!m) { if (e) bad.push(String(e.id || JSON.stringify(e)).slice(0, 60)); return; }
      const set = m[1].toUpperCase();
      const number = swuNum(m[2]);
      const have = out.find((x) => x.set === set && x.number === number && x.section === section);
      const qty = Math.max(1, Number(e.count) || 1);
      if (have) have.qty += qty; else out.push({ qty, name: "", section, set, number });
    };
    for (const k of ["leader", "secondleader"]) if (d && d[k]) one(d[k], "leader");
    if (d && d.base) one(d.base, "base");
    for (const e of (d && d.deck) || []) one(e, "main");
    for (const e of (d && d.sideboard) || []) one(e, "side");
    return { list: out, bad, name: (d && d.metadata && d.metadata.name) || "" };
  }
  /** A list → swudb.com deck JSON (cards need set + number). */
  function toSwuJson(list, name) {
    // swudb numbers this one set without leading zeros ("TS26_39").
    const id = (c) => `${c.set}_${c.set === "TS26" ? swuNum(c.number).replace(/^0+(?=\d)/, "") : swuNum(c.number)}`;
    const of = (sec) => list.filter((c) => c.section === sec && c.set && c.number);
    const leaders = of("leader");
    const base = of("base")[0];
    const out = { metadata: { name: name || "", author: "" } };
    if (leaders[0]) out.leader = { id: id(leaders[0]), count: 1 };
    if (leaders[1]) out.secondleader = { id: id(leaders[1]), count: 1 };
    if (base) out.base = { id: id(base), count: 1 };
    out.deck = of("main").map((c) => ({ id: id(c), count: c.qty }));
    out.sideboard = of("side").map((c) => ({ id: id(c), count: c.qty }));
    return JSON.stringify(out, null, 2) + "\n";
  }
  /** Guess a pasted or opened file's format. */
  const looksLikeYdk = (text) => /(^|\n)\s*#main/i.test(text) || /^\s*(\d{6,10}\s*\n){5,}/.test(text);
  function parseAny(text, game) {
    if (game === "yugioh" && looksLikeYdk(text)) return Object.assign(parseYdk(text), { format: "ydk" });
    if (game === "swu" && /^\s*\{/.test(text)) return Object.assign(parseSwuJson(text), { format: "json" });
    return Object.assign(parseText(text, game), { format: "text" });
  }

  /** The identity of a card in a list: passcode, else set + number, else name. */
  /**
   * Copies you're short of, per row of ownership() ([{ card, any }], any: copies owned in any print). Rows of the
   * same card (main and side, or two prints) share your copies, so one copy never covers two rows.
   */
  function shortfall(own) {
    const used = new Map();
    return own.map(({ card, any }) => {
      const k = card.passcode ? `p:${card.passcode}` : `n:${low(card.name)}`;
      const have = Math.min(card.qty, Math.max(0, any - (used.get(k) || 0)));
      used.set(k, (used.get(k) || 0) + have);
      return card.qty - have;
    });
  }
  /** Deck check from ownership rows: { total, ready, toFetch, short, missing: [{ qty, name }], fetch: [{ where, cards }] }.
   * Copies already in the deck's own box count as ready; the rest are taken from the fewest places. A card listed twice (main and side) never uses a copy twice. */
  function packing(own) {
    const left = new Map(), missing = [], places = new Map();
    let total = 0, ready = 0, toFetch = 0, short = 0;
    for (const o of own) {
      const c = o.card, key = c.passcode ? `p:${c.passcode}` : `n:${low(c.name)}`, name = c.name || String(c.passcode || "");
      if (!left.has(key)) left.set(key, (o.places || []).map((p) => ({ ...p })).sort((a, b) => b.deck - a.deck || b.n - a.n));
      let need = c.qty;
      total += need;
      for (const p of left.get(key)) {
        const n = Math.min(need, p.n);
        if (!n) continue;
        p.n -= n; need -= n;
        if (p.deck) { ready += n; continue; }
        toFetch += n;
        if (!places.has(p.where)) places.set(p.where, []);
        places.get(p.where).push({ qty: n, name });
      }
      if (need) { missing.push({ qty: need, name }); short += need; }
    }
    const fetch = [...places].map(([where, cards]) => ({ where, cards })).sort((a, b) => a.where.localeCompare(b.where, undefined, { numeric: true }));
    return { total, ready, toFetch, short, missing, fetch };
  }
  const cardId = (c) => (c.passcode ? `p:${c.passcode}` : c.set && c.number ? `s:${low(c.set)}:${low(c.number)}` : `n:${low(c.name)}`);
  /** One row per card and section: the deck builder can keep a card's copies apart ("1 A, 1 B, 2 A"). */
  function merge(list) {
    const rows = new Map();
    for (const c of list) {
      const key = `${c.section || ""}|${cardId(c)}`;
      if (rows.has(key)) rows.get(key).qty += c.qty; else rows.set(key, { ...c });
    }
    return [...rows.values()];
  }
  /** Copies per card id across all sections (or one). */
  function counts(list, section) {
    const m = new Map();
    for (const c of list) if (!section || c.section === section) m.set(cardId(c), (m.get(cardId(c)) || 0) + c.qty);
    return m;
  }
  /** What changed from `before` to `after`: [{ name, from, to }] for cards whose count changed. */
  function diff(before, after) {
    const a = counts(before || []);
    const b = counts(after || []);
    const names = new Map([...(before || []), ...(after || [])].map((c) => [cardId(c), c.name || String(c.passcode || "")]));
    const out = [];
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      const from = a.get(id) || 0;
      const to = b.get(id) || 0;
      if (from !== to) out.push({ id, name: names.get(id), from, to });
    }
    return out.sort((x, y) => (y.to - y.from) - (x.to - x.from) || x.name.localeCompare(y.name));
  }
  const total = (list, section) => list.filter((c) => !section || c.section === section).reduce((a, c) => a + c.qty, 0);

  /** Basic energy: any number in a Pokémon deck ("Basic {P} Energy", "Psychic Energy"). */
  const isBasicEnergy = (name) => /^basic\b|^(\{[a-z]\}|grass|fire|water|lightning|psychic|fighting|darkness|metal|fairy) energy$/i.test(norm(name));
  /**
   * Deck legality: sizes and copy limits (no banlists).
   * Pokémon: 60 cards, at most 4 of a card by name (basic energy unlimited). Regulation marks are
   * not checked (that needs every card's mark). Yu-Gi-Oh: main 40-60, extra and side 0-15, at most
   * 3 of a card (main+extra+side). → [problems].
   */
  function legality(list, game, format) {
    const out = [];
    if (game === "swu") return swuLegality(list, format);
    if (game === "pokemon") {
      const n = total(list);
      if (n !== 60) out.push(`The deck has ${n} cards; it needs exactly 60.`);
      const byName = new Map();
      for (const c of list) {
        if (c.section === "energy" && isBasicEnergy(c.name)) continue;
        byName.set(low(c.name), (byName.get(low(c.name)) || 0) + c.qty);
      }
      for (const [name, q] of byName) if (q > 4) out.push(`${q} copies of ${name}; at most 4.`);
    } else {
      const main = total(list, "main");
      const extra = total(list, "extra");
      const side = total(list, "side");
      if (main < 40 || main > 60) out.push(`Main deck has ${main} cards; it needs 40 to 60.`);
      if (extra > 15) out.push(`Extra deck has ${extra} cards; at most 15.`);
      if (side > 15) out.push(`Side deck has ${side} cards; at most 15.`);
      const all = counts(list);
      const nameOf = new Map(list.map((c) => [cardId(c), c.name || String(c.passcode)]));
      for (const [id, q] of all) {
        if (q > 3) out.push(`${q} copies of ${nameOf.get(id)}; at most 3.`);
      }
    }
    return out;
  }

  /**
   * Star Wars Unlimited (tournament regulations): Premier and Eternal: 1 leader, 1 base, a deck of
   * 50+, a sideboard of up to 10, at most 3 of a card (deck + sideboard). Twin Suns: 2 leaders,
   * 1 base, 80+ cards, 1 of each card, no sideboard. Sealed and Draft: 1 leader, 1 base, 30+ cards,
   * no copy limit. Copies count by name (every print of a card). Set rotation is not checked.
   */
  function swuLegality(list, format) {
    const out = [];
    const f = low(format);
    const twin = f.startsWith("twin");
    const limited = f === "sealed" || f === "draft";
    const leaders = total(list, "leader");
    const bases = total(list, "base");
    const main = total(list, "main");
    const side = total(list, "side");
    const wantLeaders = twin ? 2 : 1;
    const minMain = twin ? 80 : limited ? 30 : 50;
    if (leaders !== wantLeaders) out.push(`The deck has ${leaders} ${leaders === 1 ? "leader" : "leaders"}; it needs ${wantLeaders}.`);
    if (bases !== 1) out.push(`The deck has ${bases} bases; it needs 1.`);
    if (main < minMain) out.push(`The deck has ${main} cards; it needs at least ${minMain}.`);
    if (twin && side) out.push(`Twin Suns has no sideboard (${side} cards in it).`);
    else if (!limited && side > 10) out.push(`Sideboard has ${side} cards; at most 10.`);
    if (!limited) {
      const max = twin ? 1 : 3;
      const byName = new Map();
      for (const c of list.filter((x) => x.section === "main" || x.section === "side" || (twin && x.section === "leader"))) {
        const k = low(c.name) || cardId(c);
        byName.set(k, { name: c.name || `${c.set} ${c.number}`, q: ((byName.get(k) || {}).q || 0) + c.qty });
      }
      for (const { name, q } of byName.values()) if (q > max) out.push(`${q} copies of ${name}; at most ${max}.`);
    }
    return out;
  }

  // ---------------- matches ----------------
  /** Wins needed to take a match. */
  const needed = (bestOf) => (Number(bestOf) === 1 ? 1 : 2);
  /**
   * A match's state from its games: { wins, losses, draws, done, result ("win"|"loss"|"draw"|""),
   * score ("2-1") }. Done when someone reaches the needed wins, or every game is played.
   */
  function matchState(games, bestOf) {
    const need = needed(bestOf);
    const max = Number(bestOf) === 1 ? 1 : 3;
    const wins = games.filter((g) => g.result === "win").length;
    const losses = games.filter((g) => g.result === "loss").length;
    const draws = games.filter((g) => g.result === "draw").length;
    const played = games.filter((g) => g.result).length;
    const done = wins >= need || losses >= need || played >= max;
    const result = !done ? "" : wins > losses ? "win" : losses > wins ? "loss" : "draw";
    return { wins, losses, draws, done, result, score: `${wins}-${losses}${draws ? `-${draws}` : ""}` };
  }
  /**
   * Who goes first in the next game. Game 1 follows the die roll: won it → what you chose;
   * lost it → the opponent chose, usually to go first, so you go second. Later games: the loser
   * of the last game chooses and usually goes first. (Editable in the log.)
   */
  function nextWent(games, roll, chose) {
    const last = games.filter((g) => g.result).slice(-1)[0];
    if (!last) return roll === "won" ? chose || "first" : roll === "lost" ? "second" : "";
    return last.result === "loss" ? "first" : last.result === "win" ? "second" : last.went || "";
  }
  // ---------------- side plans going first and second ----------------
  // A matchup has one plan, or two: then the plain one is for going first, and a second row named "Labrynth (going second)"
  // is the other. As an ordinary row it syncs, copies and backs up like any plan, also with older copies of the app.
  const SECOND = /\s*\(going second\)\s*$/i;
  const planKey = (opp) => String(opp || "").trim().toLowerCase();
  const isSecondPlan = (opp) => SECOND.test(String(opp || ""));
  const secondPlan = (opp) => `${String(opp).trim()} (going second)`;
  /** A matchup's plans: { first, second }, each a row or null. */
  function plansFor(plans, opp) {
    const k = planKey(opp);
    return { first: plans.find((p) => planKey(p.opp) === k) || null, second: plans.find((p) => isSecondPlan(p.opp) && planKey(p.opp.replace(SECOND, "")) === k) || null };
  }
  /** The plan to follow: went is "first", "second", or "" while not known. */
  function planFor(plans, opp, went) {
    const { first, second } = plansFor(plans, opp);
    return went === "second" ? second || first : first || (went ? null : second);
  }
  /** What to call a plan: it says "(going first)" when there is another for going second. */
  const planTitle = (plans, p) => (!isSecondPlan(p.opp) && plansFor(plans, p.opp).second ? `${p.opp} (going first)` : p.opp);

  const resultWord = (r) => ({ win: "Win", loss: "Loss", draw: "Draw" })[r] || "";

  // ---------------- the old sheet ----------------
  /** "23/01/25" → "2025-01-23"; also takes "23/01/2025" and ISO dates. */
  function sheetDate(s) {
    const t = norm(s);
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    if (m) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return `${y}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
    }
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (m) return m[0];
    // An Excel serial day number (when a date cell is saved as a number).
    if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Math.round((Number(t) - 25569) * 86400000)).toISOString().slice(0, 10);
    return "";
  }
  /** "1st      Win  opp bricked" → { went: "first", result: "win", note: "opp bricked" }. */
  function sheetGame(cell) {
    const t = norm(cell);
    if (!t) return null;
    const went = /\b1st\b|\bfirst\b/i.test(t) ? "first" : /\b2nd\b|\bsecond\b/i.test(t) ? "second" : "";
    const result = /\bwin\b|\bwon\b/i.test(t) ? "win" : /\blose\b|\bloss\b|\blost\b/i.test(t) ? "loss" : /\bdraw\b|\btie\b/i.test(t) ? "draw" : "";
    const note = t.replace(/\b(1st|2nd|first|second|win|won|lose|loss|lost|draw|tie)\b/gi, " ").replace(/\s+/g, " ").trim();
    return { went, result, note };
  }
  /** "Win 2-1" → { result: "win", wins: 2, losses: 1, bestOf: 3, games: 3 }; "Win 1-0" → Bo1. */
  function sheetRecord(s) {
    const t = norm(s);
    const m = /(win|won|loss|lose|lost|draw|tie)?\s*(\d)\s*-\s*(\d)/i.exec(t);
    if (!m) return null;
    const a = Number(m[2]);
    const b = Number(m[3]);
    const word = low(m[1] || "");
    const result = /^w/.test(word) ? "win" : /^l/.test(word) ? "loss" : /^(d|t)/.test(word) ? "draw" : a > b ? "win" : a < b ? "loss" : "draw";
    // The record is written from your side: "Win 2-1" / "Loss 1-2". Normalise to wins-losses.
    const wins = result === "loss" ? Math.min(a, b) : Math.max(a, b);
    const losses = result === "loss" ? Math.max(a, b) : Math.min(a, b);
    const bestOf = Math.max(wins, losses) >= 2 || wins + losses > 1 ? 3 : 1;
    return { result, wins, losses, bestOf, games: wins + losses };
  }
  /**
   * One row of the old testing sheet (columns: Game no., Deck variation, Date, Opponent, Win/Loss,
   * Match Record, Die Roll, G1 Notes, G2 Notes, G3 Notes) → a match to save, or null for an empty
   * row. `flag` says when the games don't add up to the record.
   */
  function sheetRow(r) {
    const get = (name) => {
      const key = Object.keys(r).find((k) => low(k).replace(/[^a-z0-9]/g, "") === name);
      return key ? norm(r[key]) : "";
    };
    const opp = get("opponent");
    const record = sheetRecord(get("matchrecord"));
    const winLoss = low(get("winloss"));
    const games = ["g1notes", "g2notes", "g3notes"].map((k) => sheetGame(get(k))).filter(Boolean);
    if (!opp && !record && !games.length && !winLoss) return null;
    const rollWord = low(get("dieroll"));
    const roll = /^w/.test(rollWord) ? "won" : /^l/.test(rollWord) ? "lost" : "";
    const bestOf = record ? record.bestOf : games.length > 1 ? 3 : 1;
    const state = matchState(games, bestOf);
    const result = record ? record.result : /^w/.test(winLoss) ? "win" : /^l/.test(winLoss) ? "loss" : state.result;
    let flag = "";
    if (record && (state.wins !== record.wins || state.losses !== record.losses)) flag = `Games (${state.score}) don't add up to the record "${get("matchrecord")}".`;
    if (!record && winLoss && state.result && state.result !== result) flag = `Games say ${state.result}, Win/Loss says ${result}.`;
    return {
      no: get("gameno"), version: get("deckvariation"), day: sheetDate(get("date")), opp, roll,
      chose: roll === "won" && games[0] ? games[0].went : "", bestOf, result, score: record ? `${record.wins}-${record.losses}` : state.score, games, flag,
    };
  }

  // ---------------- stats ----------------
  /** { n, w, pct } where pct is the win percentage (one decimal), or null with no games. */
  const rate = (w, n) => ({ n, w, pct: n ? Math.round((1000 * w) / n) / 10 : null });
  /**
   * Overall numbers for finished matches and their games.
   * matches: [{ id, result, best_of, roll, chose }]; games: [{ match_id, n, went, result }].
   */
  function summary(matches, games) {
    const done = matches.filter((m) => m.result);
    const ids = new Set(done.map((m) => m.id));
    const g = games.filter((x) => ids.has(x.match_id) && x.result);
    const bo3 = new Set(done.filter((m) => Number(m.best_of) === 3).map((m) => m.id));
    const won = (list) => list.filter((x) => x.result === "win").length;
    const rolledWon = done.filter((m) => m.roll === "won");
    const rolledLost = done.filter((m) => m.roll === "lost");
    return {
      matches: rate(won(done), done.length),
      games: rate(won(g), g.length),
      first: rate(won(g.filter((x) => x.went === "first")), g.filter((x) => x.went === "first").length),
      second: rate(won(g.filter((x) => x.went === "second")), g.filter((x) => x.went === "second").length),
      game1: rate(won(g.filter((x) => bo3.has(x.match_id) && x.n === 1)), g.filter((x) => bo3.has(x.match_id) && x.n === 1).length),
      game23: rate(won(g.filter((x) => bo3.has(x.match_id) && x.n > 1)), g.filter((x) => bo3.has(x.match_id) && x.n > 1).length),
      rollWon: rate(won(rolledWon), rolledWon.length),
      rollLost: rate(won(rolledLost), rolledLost.length),
      choseFirst: rate(rolledWon.filter((m) => m.chose === "first").length, rolledWon.length),
    };
  }
  /** One row per opponent archetype: matches, match %, game %, going first / second game %. Hidden under minGames games played. */
  function matchups(matches, games, minGames) {
    const by = new Map();
    for (const m of matches.filter((x) => x.result)) {
      const k = norm(m.opp) || "Unknown";
      (by.get(k) || by.set(k, []).get(k)).push(m);
    }
    const rows = [];
    for (const [opp, ms] of by) {
      const s = summary(ms, games);
      rows.push({ opp, matches: s.matches, games: s.games, first: s.first, second: s.second, hidden: s.games.n < (minGames || 0) });
    }
    return rows.sort((a, b) => b.matches.n - a.matches.n || a.opp.localeCompare(b.opp));
  }
  /**
   * Which version change helped: per deck, its versions in order with their record, what changed
   * from the version before (change note and card diff), and the change in match and game win %.
   * versions: [{ id, deck_id, label, list, change_note }] (list as JSON text or an array).
   */
  function versionSteps(matches, games, versions) {
    const listOf = (v) => (Array.isArray(v.list) ? v.list : (() => { try { return JSON.parse(v.list || "[]"); } catch { return []; } })());
    const byDeck = new Map();
    for (const v of versions.slice().sort((a, b) => a.id - b.id)) (byDeck.get(v.deck_id) || byDeck.set(v.deck_id, []).get(v.deck_id)).push(v);
    const out = [];
    for (const vs of byDeck.values()) {
      let prev = null;
      let prevStats = null;
      for (const v of vs) {
        const ms = matches.filter((m) => m.version_id === v.id);
        const s = summary(ms, games);
        if (!s.matches.n && !prevStats) { prev = v; continue; }
        const d = prev ? diff(listOf(prev), listOf(v)) : [];
        const delta = (a, b) => (a && b && a.pct != null && b.pct != null ? Math.round(10 * (a.pct - b.pct)) / 10 : null);
        out.push({ deck_id: v.deck_id, version_id: v.id, label: v.label, prev: prev ? prev.label : "", note: v.change_note || "",
          changes: d.map((x) => `${x.to > x.from ? "+" : "−"}${Math.abs(x.to - x.from)} ${x.name}`), stats: s,
          matchDelta: s.matches.n ? delta(s.matches, prevStats && prevStats.matches) : null, gameDelta: s.matches.n ? delta(s.games, prevStats && prevStats.games) : null });
        prev = v;
        if (s.matches.n) prevStats = s;
      }
    }
    return out;
  }
  /** Rolling match win % over the last `window` matches, oldest first: [{ i, day, pct }]. */
  function trend(matches, window) {
    const done = matches.filter((m) => m.result).slice().sort((a, b) => String(a.day).localeCompare(String(b.day)) || a.id - b.id);
    const w = Math.max(1, window || 10);
    return done.map((m, i) => {
      const part = done.slice(Math.max(0, i - w + 1), i + 1);
      return { i: i + 1, day: m.day, pct: Math.round((1000 * part.filter((x) => x.result === "win").length) / part.length) / 10 };
    });
  }
  /** How often each tag appears (on a match or any of its games) and the match win % when it does. */
  function tagStats(matches, games) {
    const by = new Map();
    for (const m of matches.filter((x) => x.result)) {
      const tags = new Set([...tagList(m.tags), ...games.filter((g) => g.match_id === m.id).flatMap((g) => tagList(g.tags))]);
      for (const t of tags) (by.get(t) || by.set(t, []).get(t)).push(m);
    }
    return [...by].map(([tag, ms]) => ({ tag, count: ms.length, win: rate(ms.filter((m) => m.result === "win").length, ms.length) })).sort((a, b) => b.count - a.count);
  }
  const tagList = (s) => String(s || "").split(",").map((t) => t.trim()).filter(Boolean);
  const DEFAULT_TAGS = ["bricked", "opened hand traps", "opened well", "misplay", "out-sided", "time called", "opponent misplay", "close game"];
  const pctText = (r) => (r && r.pct != null ? `${r.pct}% (${r.w}/${r.n})` : "—");

  root.tcgLogic = Object.freeze({
    GAMES, FORMATS, SECTIONS, SECTION_NAME, parseYdk, toYdk, parseText, parseSwuJson, toSwuJson, swuNum, swuLegality, toPtcgl, toText, parseAny, looksLikeYdk, cardId, shortfall, packing, merge, counts, diff, total, legality, isBasicEnergy,
    needed, matchState, nextWent, isSecondPlan, secondPlan, plansFor, planFor, planTitle, resultWord, sheetDate, sheetGame, sheetRecord, sheetRow, rate, summary, matchups, versionSteps, trend, tagStats, tagList, DEFAULT_TAGS, pctText,
  });
})();
