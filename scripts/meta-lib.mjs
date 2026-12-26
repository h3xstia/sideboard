// The pure half of meta.mjs: other sites' answers → this site's shapes. Tested in tests/meta.test.ts.
// Event (kept): { id, format, day, name, players, url, decks: { deckId: [name, played, wins, losses, draws, top8] }, lists }
// List: { id, format, day, event, of, place, deck, name, url, cards: [[qty, section, key]], names: { key: name } }
// A card's key is "SET number" for Pokémon and Star Wars and the passcode for Yu-Gi-Oh.
export const WEEKS = 10;
const LISTS_PER_DECK = 24;
const low = (s) => String(s ?? "").trim().toLowerCase();
const slug = (s) => low(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** The Monday a day's week starts on. */
export const weekOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
/** The Mondays of the last WEEKS weeks, oldest first, this week included. */
export const weeksUntil = (day) => Array.from({ length: WEEKS }, (_, i) => addDays(weekOf(day), -7 * (WEEKS - 1 - i)));

const listed = (rows) => ({ cards: rows.map(([q, s, k]) => [q, s, k]), names: Object.fromEntries(rows.map(([, , k, n]) => [k, n])) });
/** Results of one event: rows [{ place, deck, name, w, l, d, cards }] (cards may be null) → an event. */
function eventOf(head, rows) {
  const decks = {};
  const lists = [];
  for (const r of rows) {
    const d = (decks[r.deck] ||= [r.name, 0, 0, 0, 0, 0]);
    d[1]++; d[2] += r.w; d[3] += r.l; d[4] += r.d;
    if (r.place > 8) continue;
    d[5]++;
    if (r.cards && r.cards.length) lists.push({ id: `${head.id}-${r.place}`, format: head.format, day: head.day, event: head.name, of: head.players, place: r.place, deck: r.deck, name: r.name, url: head.url, ...listed(r.cards) });
  }
  return { ...head, decks, lists };
}

// ---------- Limitless ----------
export function limitlessEvent(t, format, standings) {
  const rows = standings.filter((s) => s.deck && s.deck.id && s.placing).map((s) => ({
    place: s.placing, deck: s.deck.id, name: s.deck.name, w: s.record.wins || 0, l: s.record.losses || 0, d: s.record.ties || 0,
    cards: s.decklist && ["pokemon", "trainer", "energy"].flatMap((sec) => (s.decklist[sec] || []).map((c) => [c.count, sec, `${c.set} ${c.number}`, c.name])),
  }));
  if (rows.length < standings.length / 2) return null; // an event without deck lists says nothing about the meta
  return eventOf({ id: t.id, format, day: t.date.slice(0, 10), name: t.name.trim(), players: t.players, url: `https://play.limitlesstcg.com/tournament/${t.id}/standings` }, rows);
}

// ---------- SWU Meta Stats ----------
const BASE_WORD = { Vigilance: "Blue", Command: "Green", Aggression: "Red", Cunning: "Yellow" };
/** "Darth Vader | Dark Lord" with a plain red base → ["darth-vader-dark-lord--red", "Darth Vader, Dark Lord", "Red"]. */
export function swuDeck(leader, base, group, aspect) {
  const who = String(leader || "").split("|").map((s) => s.trim()).filter(Boolean).join(", ");
  const kind = /^(generic|splash|force)\d/i.exec(group || ""); // the bases without words, which come in every colour
  const on = kind ? `${BASE_WORD[String(aspect || "").split(",")[0].trim()] || "Colourless"}${{ generic: "", splash: " splash", force: " Force" }[low(kind[1])]}` : String(base || "").trim();
  return { id: `${slug(who)}--${slug(on)}`, who, on };
}
export function swuWeek(rows, events) {
  const decks = {};
  let lists = 0;
  for (const r of rows) {
    if (!r.leaderName) continue;
    const { id, who, on } = swuDeck(r.leaderName, r.baseCardName || r.baseName, r.baseGroup, r.baseAspect);
    const d = (decks[id] ||= [`${who} / ${on}`, 0, 0, 0, 0, 0]);
    [r.total, r.wins, r.losses, r.draws, r.top8].forEach((n, i) => { d[i + 1] += Number(n) || 0; });
    lists += Number(r.total) || 0;
  }
  return { events, lists, decks };
}
/** Their "Name | Subtitle" → the site's own card. Spelling differs in dots and dashes, bases come without their place,
 *  and a long subtitle may be cut short. */
export function swuFinder(cards) {
  const key = (s) => slug(String(s).replace(/['’‘]/g, ""));
  const by = new Map(cards.map((c) => [key(c.name), c]));
  const bases = new Map(cards.filter((c) => c.kind === "base").map((c) => [key(c.name.split(", ")[0]), c]));
  return (name) => {
    const full = String(name).split("|").map((s) => s.trim()).filter(Boolean).join(", ");
    const k = key(full);
    if (by.has(k) || bases.has(k)) return by.get(k) || bases.get(k);
    const like = /(…|\.\.\.)$/.test(full) ? cards.filter((c) => key(c.name).startsWith(k)) : [];
    return like.length === 1 ? like[0] : null;
  };
}
const SWU_SECTION = { leader: "leader", base: "base", maindeck: "main", sideboard: "side" };
export function swuList(d, format, find, players) {
  const rows = [];
  for (const c of d.cards || []) {
    const section = SWU_SECTION[low(c.section)];
    if (!section) continue;
    const card = find(c.cardName);
    const name = card ? card.name : c.cardName.split("|").map((s) => s.trim()).join(", ");
    rows.push([c.count, section, card ? `${card.set} ${card.number}` : `? ${name}`, name]);
  }
  if (!d.leaderName || !rows.length || !d.tournament || !d.tournament.startDate) return null;
  const { id, who, on } = swuDeck(d.leaderName, d.baseName, d.baseCard && d.baseCard.baseGroup, d.baseCard && d.baseCard.aspect);
  return { id: `swu-${d.id}`, format, day: d.tournament.startDate.slice(0, 10), event: d.tournament.name.trim(), of: players || 0, place: d.standing, deck: id, name: `${who} / ${on}`, url: `https://melee.gg/Decklist/View/${d.guid}`, ...listed(rows) };
}

// ---------- TopDeck.gg ----------
const YGO_SECTION = (s) => (/extra/i.test(s) ? "extra" : /side/i.test(s) ? "side" : /main/i.test(s) ? "main" : "");
export function topdeckEvent(t, format) {
  const standings = t.standings || [];
  const rows = standings.map((s, i) => {
    const cards = Object.entries(s.deckObj || {}).flatMap(([sec, of]) => (YGO_SECTION(sec) && of && typeof of === "object" ? Object.entries(of).map(([name, c]) => [Number(c && c.count) || 1, YGO_SECTION(sec), /^\d+$/.test(c && c.id) ? String(c.id) : `? ${name}`, name]) : []));
    const name = String(s.archetype || s.archetypeInput || "").trim();
    return { place: s.standing || i + 1, deck: slug(name), name, w: s.wins || 0, l: s.losses || 0, d: s.draws || 0, cards };
  }).filter((r) => r.deck);
  if (!rows.length) return null;
  const at = Number(t.startDate);
  return eventOf({ id: t.TID, format, day: new Date(at < 1e12 ? at * 1000 : at).toISOString().slice(0, 10), name: String(t.tournamentName || "").trim(), players: standings.length, url: `https://topdeck.gg/bracket/${t.TID}` }, rows);
}

// ---------- what the site reads ----------
export function prune(state, from) {
  state.events = state.events.filter((e) => e.day >= from);
  state.lists = state.lists.filter((l) => l.day >= from);
  for (const k of Object.keys(state.weeks)) if (k.split("|")[1] < from) delete state.weeks[k];
  state.seen = state.seen.slice(-3000);
}
/** Star Wars leaders with one subtitle in the results go by their name alone. */
function shortNames(decks) {
  const subs = new Map();
  const cut = (n) => { const [who, on] = n.split(" / "); const i = who.indexOf(", "); return i < 0 ? null : { first: who.slice(0, i), sub: who.slice(i + 2), on }; };
  for (const d of decks) { const c = cut(d.name); if (c) (subs.get(c.first) || subs.set(c.first, new Set()).get(c.first)).add(c.sub); }
  for (const d of decks) { const c = cut(d.name); if (c) d.name = `${c.first}${subs.get(c.first).size > 1 ? ` (${c.sub})` : ""}, ${c.on}`; }
}
/** state → { meta: { format: { weeks, decks, marks } }, lists: { names, formats: { format: [list…] } } }. */
export function publish(game, state, weeks) {
  const by = new Map(); // format → { weeks: [{ from, events, lists }], decks: Map }
  const slot = (format) => by.get(format) || by.set(format, { weeks: weeks.map((from) => ({ from, events: 0, lists: 0 })), decks: new Map() }).get(format);
  const count = (format, week, decks, events, lists) => {
    const f = slot(format);
    const i = weeks.indexOf(week);
    if (i < 0) return;
    f.weeks[i].events += events;
    f.weeks[i].lists += lists;
    for (const [id, [name, ...n]] of Object.entries(decks)) {
      if (id === "other") continue; // no deck, but part of the total
      if (!f.decks.has(id)) f.decks.set(id, { id, name, w: weeks.map(() => [0, 0, 0, 0, 0]) });
      const row = f.decks.get(id).w[i];
      n.forEach((v, k) => { row[k] += v; });
    }
  };
  for (const e of state.events) count(e.format, weekOf(e.day), e.decks, 1, Object.values(e.decks).reduce((a, d) => a + d[1], 0));
  for (const [k, w] of Object.entries(state.weeks)) { const [format, week] = k.split("|"); count(format, week, w.decks, w.events, w.lists); }
  const every = [...state.lists, ...state.events.flatMap((e) => e.lists)];
  const names = {};
  const meta = {};
  const formats = {};
  for (const [format, f] of by) {
    const decks = [...f.decks.values()].sort((a, b) => sum(b.w) - sum(a.w));
    const lists = every.filter((l) => l.format === format && f.decks.has(l.deck));
    if (!sum(decks.flatMap((d) => d.w))) continue;
    if (game === "swu") shortNames(decks);
    meta[format] = { weeks: f.weeks, decks: decks.map((d) => ({ ...d, face: faceOf(lists.filter((l) => l.deck === d.id), d.name) })), marks: state.marks.filter((m) => m.format === format).map(({ day, label }) => ({ day, label })) };
    const n = {};
    // The best and newest of each deck: a good place in a big event counts for more than being a week newer.
    const worth = (l) => Date.parse(l.day) / 604800000 + Math.log2((l.of || 32) / l.place);
    formats[format] = lists.sort((a, b) => worth(b) - worth(a)).filter((l) => (n[l.deck] = (n[l.deck] || 0) + 1) <= LISTS_PER_DECK).map(({ names: own, format: _, name: __, ...l }) => { Object.assign(names, own); return l; });
  }
  return { meta, lists: { names, formats } };
}
const sum = (rows) => rows.reduce((a, w) => a + w[0], 0);
/** The card a deck is shown by: its leader, else the card named most like the deck. → { key, name, section } or null */
function faceOf(lists, name) {
  const words = new Set(slug(name).split("-").filter((w) => w.length > 2));
  const seen = new Map();
  for (const l of lists) for (const [q, section, key] of l.cards) {
    if (section === "base" || section === "energy" || section === "side" || key.startsWith("?")) continue;
    const s = seen.get(key) || { key, name: l.names[key], section, n: 0 };
    s.n += q;
    seen.set(key, s);
  }
  const score = (c) => (c.section === "leader" ? 1e6 : c.section === "pokemon" ? 2e4 : 0) + 1e4 * slug(c.name).split("-").filter((w) => words.has(w)).length + (/ (ex|V|VSTAR|VMAX)$/.test(c.name) ? 5e3 : 0) + Math.min(c.n, 4e3);
  const best = [...seen.values()].sort((a, b) => score(b) - score(a))[0];
  return best ? { key: best.key, name: best.name, section: best.section } : null;
}
