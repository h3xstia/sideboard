// Collects tournament results for the Meta tab and "What's winning": node scripts/meta.mjs <folder> [game…]
// The folder holds the files of the `meta-data` branch; only what is new since they were written is fetched.
//   Pokémon: Limitless (play.limitlesstcg.com/api), Star Wars: SWU Meta Stats (swumetastats.com/api), both open to anyone.
//   Yu-Gi-Oh: TopDeck.gg, which needs a free key in TOPDECK_KEY. Without one the game is left out.
// Written per game: meta-<game>.json (shares and records by week), lists-<game>.json (top lists), and state-<game>.json
// (what the next run starts from). Players' names are never kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import * as M from "./meta-lib.mjs";

const [dir, ...only] = process.argv.slice(2);
if (!dir) throw new Error("Which folder?");
mkdirSync(dir, { recursive: true });
const read = (f, d) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : d);
const write = (f, v) => writeFileSync(join(dir, f), JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Date().toISOString().slice(0, 10);
const weeks = M.weeksUntil(today);
const DAY = 86400000;
const back = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

/** A site's JSON, one request at a time. When the site says its allowance is used up, wait for it. */
async function get(url, init, tries = 4) {
  for (let i = 1; ; i++) {
    let r = null;
    try { r = await fetch(url, { signal: AbortSignal.timeout(60000), ...init }); } catch (e) { if (i >= tries) throw e; }
    if (r && r.ok) {
      const left = /r=(\d+);\s*t=(\d+)/.exec(r.headers.get("ratelimit") || "");
      const body = await r.json();
      if (left && Number(left[1]) < 1) await sleep((Number(left[2]) + 1) * 1000);
      return body;
    }
    if (r && r.status !== 429 && r.status < 500) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    if (i >= tries) throw new Error(`${new URL(url).hostname} answered ${r && r.status}`);
    await sleep((Number(r && r.headers.get("retry-after")) || 20 * i) * 1000);
  }
}

const GAMES = {
  async pokemon(state) {
    const API = "https://play.limitlesstcg.com/api";
    const formats = { STANDARD: ["Standard", 50], EXPANDED: ["Expanded", 16], GLC: ["GLC", 12] };
    const all = [];
    for (let page = 1; page <= 6; page++) {
      const rows = await get(`${API}/tournaments?game=PTCG&limit=1000&page=${page}`);
      all.push(...rows);
      if (!rows.length || rows[rows.length - 1].date.slice(0, 10) < weeks[0]) break;
    }
    const have = new Set(state.seen);
    // A day's rest first, so that an event still being played isn't taken as finished.
    const want = all.filter((t) => formats[t.format] && t.players >= formats[t.format][1] && t.date.slice(0, 10) >= weeks[0] && Date.parse(t.date) < Date.now() - DAY && !have.has(t.id));
    console.log(`pokemon: ${want.length} new events`);
    for (const t of want) {
      const rows = await get(`${API}/tournaments/${t.id}/standings`);
      state.seen.push(t.id);
      const e = M.limitlessEvent(t, formats[t.format][0], rows);
      if (e) state.events.push(e);
    }
    return { source: { name: "Limitless", url: "https://play.limitlesstcg.com" }, about: "Online tournaments run on Limitless" };
  },

  async swu(state) {
    const API = "https://swumetastats.com/api";
    const win = {};
    win.window = win;
    for (const f of ["logic", "catalog"]) vm.runInNewContext(readFileSync(new URL(`../docs/js/${f}.js`, import.meta.url), "utf8"), { window: win, console });
    const find = M.swuFinder(JSON.parse(readFileSync(new URL("../docs/data/cards-swu.json", import.meta.url), "utf8")).cards);
    const players = {}; // tournament → how many played
    for (const format of ["Premier", "Eternal"]) {
      // Results still come in for a while: the last three weeks are asked for again.
      for (const w of weeks) {
        const key = `${format}|${w}`;
        if (state.weeks[key] && w < back(21)) continue;
        const j = await get(`${API}/archetypes?format=${format}&startDate=${w}&endDate=${M.addDays(w, 6)}`);
        let events = 0;
        for (let skip = 0, of = 1; skip < of; skip += 100) {
          const t = await get(`${API}/tournaments?format=${format}&startDate=${w}&endDate=${M.addDays(w, 6)}&skip=${skip}&take=100`);
          of = t.totalCount;
          // Some come back without a date, whatever is asked for.
          for (const x of t.tournaments) if (x.startDate && x._count.decklists) { events++; players[x.id] = x.playerCount; }
        }
        state.weeks[key] = M.swuWeek(j.archetypes || [], events);
        await sleep(400);
      }
      const from = state.lists.some((l) => l.format === format) ? back(21) : weeks[0];
      for (let skip = 0; ;) {
        const j = await get(`${API}/decklists?format=${format}&placement=top8&startDate=${from}&endDate=${today}&skip=${skip}&take=50`);
        for (const d of j.decklists) { const l = M.swuList(d, format, find, players[d.tournamentId]); if (l) { state.lists = state.lists.filter((x) => x.id !== l.id); state.lists.push(l); } }
        skip += j.decklists.length;
        if (!j.decklists.length || skip >= j.totalCount) break;
        await sleep(400);
      }
    }
    state.marks = (await get(`${API}/meta-boundaries?format=Premier`)).filter((b) => b.start >= weeks[0]).map((b) => ({ day: b.start, label: b.label, format: "Premier" }));
    return { source: { name: "SWU Meta Stats", url: "https://swumetastats.com" }, about: "In-store and larger tournaments reported on Melee.gg" };
  },

  async yugioh(state) {
    const key = process.env.TOPDECK_KEY;
    if (!key) { console.log("yugioh: no TOPDECK_KEY, left out"); return null; }
    const formats = { Advanced: "Advanced (TCG)", Edison: "Edison", Goat: "Goat", HAT: "HAT" };
    const have = new Set(state.seen);
    for (const [theirs, ours] of Object.entries(formats)) {
      const rows = await get("https://topdeck.gg/api/v2/tournaments", { method: "POST", headers: { authorization: key, "content-type": "application/json" },
        body: JSON.stringify({ game: "Yu-Gi-Oh!", format: theirs, last: state.seen.length ? 21 : 70, participantMin: 8, columns: ["decklist", "wins", "losses", "draws"] }) });
      console.log(`yugioh ${theirs}: ${rows.length} events, ${rows.reduce((a, t) => a + (t.standings || []).filter((s) => s.deckObj).length, 0)} readable lists`);
      for (const t of rows) {
        if (have.has(t.TID)) continue;
        const e = M.topdeckEvent(t, ours);
        if (!e) continue;
        state.seen.push(t.TID);
        state.events.push(e);
      }
      await sleep(13000); // five of these a minute
    }
    return { source: { name: "TopDeck.gg", url: "https://topdeck.gg" }, about: "Tournaments run on TopDeck.gg" };
  },
};

let failed = 0;
for (const game of only.length ? only : Object.keys(GAMES)) {
  const state = { seen: [], events: [], lists: [], weeks: {}, marks: [], ...read(`state-${game}.json`, {}) };
  let head = null;
  try { head = await GAMES[game](state); } catch (e) { failed++; write(`state-${game}.json`, state); console.error(`${game}: ${e.message}. The last good results stay, and the next run carries on from here.`); continue; }
  if (!head) continue;
  M.prune(state, weeks[0]);
  const { meta, lists } = M.publish(game, state, weeks);
  write(`state-${game}.json`, state);
  write(`meta-${game}.json`, { game, at: today, ...head, formats: meta });
  write(`lists-${game}.json`, { game, at: today, ...lists });
  console.log(`${game}: ${Object.entries(meta).map(([f, m]) => `${f} ${m.decks.length} decks, ${lists.formats[f].length} lists`).join("; ")}`);
}
if (failed) process.exitCode = 1;
