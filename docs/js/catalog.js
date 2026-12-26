// TCG tracker: every card, for the deck builder (window.tcgCards). Three sources, one card shape:
//   Yu-Gi-Oh: the whole YGOPRODeck list, fetched once and kept (they ask for that rather than a request per search).
//   Star Wars: every card of the main sets from swu-db.com, one row per card; the list comes with the site
//     (docs/data/cards-swu.json, made by scripts/swu-cards.mjs), because swu-db doesn't let web pages read it.
//   Pokémon: a list that comes with the site (docs/data/cards-pokemon.json), one row per card with all its prints.
// The kept Yu-Gi-Oh list is a stored JSON file, pointed at by settings `cards:yugioh` { id, at }.
// Card: { game, id, name, kind, sub, text, line, stats, ...search fields }. The top half is pure and tested.
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const L = root.tcgLogic;
  const norm = (s) => String(s ?? "").trim();
  const low = (s) => norm(s).toLowerCase();
  const words = (s) => low(s).split(/\s+/).filter(Boolean);
  const numOr = (v, d) => (v == null || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));

  // ---------------- Yu-Gi-Oh ----------------
  const YGO_ORDER = { monster: 0, spell: 1, trap: 2 };
  /** A YGOPRODeck row (misc=yes) → a card; null for tokens and Speed Duel skills. */
  function ygoCard(c) {
    const type = norm(c.type);
    const frame = norm(c.frameType);
    if (/token|skill/i.test(`${type} ${frame}`)) return null;
    const kind = /spell/i.test(type) ? "spell" : /trap/i.test(type) ? "trap" : "monster";
    const misc = (c.misc_info || [])[0] || {};
    const ids = (c.card_images || []).map((i) => Number(i.id)).filter((i) => i && i !== c.id);
    const extra = /fusion|synchro|xyz|link/i.test(frame);
    const subs = kind !== "monster" ? [norm(c.race)]
      : ["Normal", "Effect", "Ritual", "Fusion", "Synchro", "Xyz", "Link", "Pendulum", "Tuner", "Flip", "Gemini", "Spirit", "Toon", "Union"].filter((s) => new RegExp(`\\b${s}\\b`, "i").test(`${type} ${frame.replace(/_/g, " ")} ${(c.typeline || []).join(" ")}`));
    return {
      game: "yugioh", id: c.id, ids, name: norm(c.name), kind, subs, extra, race: kind === "monster" ? norm(c.race) : "", attribute: norm(c.attribute),
      level: c.linkval ?? c.level ?? null, atk: c.atk ?? null, def: c.def ?? null, scale: c.scale ?? null, text: norm(c.desc),
      formats: misc.formats || [], date: norm(misc.tcg_date),
    };
  }
  const has = (c, s) => c.subs.includes(s);
  const point = (v) => (v == null ? "" : v < 0 ? "?" : String(v));

  // ---------------- Star Wars Unlimited ----------------
  /** swu-db rows of the main sets, oldest set first → one card per name (its first plain print), tokens left out. */
  function swuCards(rows) {
    const by = new Map();
    for (const c of rows) {
      const type = norm(c.Type);
      if (/token/i.test(type)) continue;
      const name = norm(c.Subtitle) ? `${norm(c.Name)}, ${norm(c.Subtitle)}` : norm(c.Name);
      const set = norm(c.Set).toUpperCase();
      const print = `${set} ${L.swuNum(c.Number)}`;
      const have = by.get(low(name));
      if (norm(c.VariantType) !== "Normal") { if (have) (have.alts ||= []).push(print); continue; } // hyperspace, showcase…: same card
      if (have) { have.prints.push(print); continue; }
      by.set(low(name), {
        game: "swu", id: print, prints: [print], set, number: L.swuNum(c.Number), name, kind: low(type), aspects: c.Aspects || [], traits: (c.Traits || []).map((t) => norm(t).toUpperCase()), arenas: c.Arenas || [],
        cost: numOr(c.Cost, null), power: numOr(c.Power, null), hp: numOr(c.HP, null), unique: !!c.Unique, rarity: norm(c.Rarity),
        text: [c.FrontText, c.EpicAction, c.BackText ? `Deployed:\n${c.BackText}` : ""].map(norm).filter(Boolean).join("\n\n"),
      });
    }
    return [...by.values()];
  }
  /** Aspect icons a leader and base give, as a list with repeats. */
  const deckAspects = (cards) => cards.flatMap((c) => c.aspects || []);
  /** Does the card cost no aspect penalty with these icons? Every icon on it needs its own. */
  function inAspects(card, icons) {
    const left = icons.slice();
    return card.aspects.every((a) => { const i = left.indexOf(a); if (i < 0) return false; left.splice(i, 1); return true; });
  }

  // ---------------- Pokémon (docs/data/cards-pokemon.json, made by scripts/pokemon-cards.mjs) ----------------
  const ENERGY = { G: "Grass", R: "Fire", W: "Water", L: "Lightning", P: "Psychic", F: "Fighting", D: "Darkness", M: "Metal", Y: "Fairy", N: "Dragon", C: "Colorless" };
  /** A row of the kept file → a card. */
  const ptcgCard = (r) => ({ game: "pokemon", id: `${r.set} ${r.number}`, ...r });
  const PROMOS = { "PR-SV": "SVP", "PR-SW": "SP", "PR-SM": "SMP", "PR-XY": "XYP", "PR-BLW": "BWP", "PR-ME": "MEP" };
  /** "PR-SV 007" and "SVP 7" are the same print. */
  const ptcgPrint = (set, number) => { const s = norm(set).toUpperCase(); return `${PROMOS[s] || s} ${norm(number).toUpperCase().replace(/^0+(?=\d)/, "")}`; };
  const PTCG_CARD = { pokemon: (c) => c.kind === "pokemon", item: (c) => c.sub === "Item", supporter: (c) => c.sub === "Supporter", tool: (c) => c.sub === "Tool", stadium: (c) => c.sub === "Stadium", basic: (c) => c.sub === "Basic Energy", special: (c) => c.sub === "Special Energy" };
  const LEGAL = { pokemon: { Standard: true, GLC: true }, yugioh: { "Advanced (TCG)": "TCG", OCG: "OCG", Edison: "Edison", Goat: "GOAT", HAT: "HAT" } };
  const HAT_LAST = "2014-08-13"; // the day before Duelist Alliance
  /** Can the search leave out cards that aren't in this format? */
  const knowsFormat = (game, format) => !!(LEGAL[game] || {})[format];
  // ---------------- searching a kept list ----------------
  const between = (v, lo, hi) => {
    const a = numOr(lo, null);
    const b = numOr(hi, null);
    if (a == null && b == null) return true;
    return v != null && v >= 0 && (a == null || v >= a) && (b == null || v <= b);
  };
  const byName = (a, b) => a.name.localeCompare(b.name);
  const desc = (k) => (a, b) => (b[k] ?? -9) - (a[k] ?? -9) || byName(a, b);
  const asc = (k) => (a, b) => (a[k] ?? 99) - (b[k] ?? 99) || byName(a, b);
  const ORDERS = { name: byName, level: desc("level"), atk: desc("atk"), def: desc("def"), cost: asc("cost"), power: desc("power"), hp: desc("hp"), new: (a, b) => b.date.localeCompare(a.date) || byName(a, b), set: () => 0, type: (a, b) => a.types.localeCompare(b.types) || byName(a, b), rarity: (a, b) => a.rarity.localeCompare(b.rarity) || byName(a, b) };
  /** Cards that match every filter, in the chosen order. icons: the deck's aspects (Star Wars, "only my aspects"). */
  function filterCards(cards, f, format, icons) {
    const name = words(f.name);
    const text = low(f.text);
    const legal = f.legal ? (LEGAL.yugioh[format] || "") : "";
    const out = cards.filter((c) => {
      if (name.length) { const n = low(c.name); if (!name.every((w) => n.includes(w))) return false; }
      if (text && !low(c.text).includes(text)) return false;
      if (c.game === "pokemon") {
        if (f.card && !PTCG_CARD[f.card](c)) return false;
        if (f.energy && !c.types.includes(f.energy)) return false;
        if (f.stage && low(c.sub).replace(" ", "") !== f.stage) return false;
        if (f.mech && !c.mech.includes(f.mech)) return false;
        if (f.set && !c.prints.some((p) => p.startsWith(`${norm(f.set).toUpperCase()} `))) return false;
        if (!between(c.hp, f.hpMin, f.hpMax) || !between(c.rc, f.rcMin, f.rcMax)) return false;
        return !f.legal || (format === "Standard" ? c.std : format === "GLC" ? !c.mech.length : true); // GLC: no cards with a rule box
      }
      if (f.card && c.kind !== f.card) return false;
      if (c.game === "yugioh") {
        if (f.sub && !has(c, f.sub)) return false;
        if (f.race && c.race !== f.race) return false;
        if (f.attribute && c.attribute !== f.attribute) return false;
        if (!between(c.level, f.levelMin, f.levelMax) || !between(c.atk, f.atkMin, f.atkMax) || !between(c.def, f.defMin, f.defMax)) return false;
        if (legal && !(legal === "HAT" ? c.date && c.date <= HAT_LAST : c.formats.includes(legal))) return false;
        return true;
      }
      if (f.aspect && !c.aspects.includes(f.aspect)) return false;
      if (f.aspect2 && !(f.aspect2 === f.aspect ? c.aspects.filter((a) => a === f.aspect).length > 1 : c.aspects.includes(f.aspect2))) return false;
      if (f.trait && !c.traits.some((t) => t.includes(norm(f.trait).toUpperCase()))) return false;
      if (f.arena && !c.arenas.includes(f.arena)) return false;
      if (f.set && !c.prints.some((p) => p.startsWith(`${f.set} `))) return false;
      if (!between(c.cost, f.costMin, f.costMax) || !between(c.power, f.powerMin, f.powerMax) || !between(c.hp, f.hpMin, f.hpMax)) return false;
      if (f.mine && icons && icons.length && !["leader", "base"].includes(c.kind) && !inAspects(c, icons)) return false;
      return true;
    });
    return out.sort(ORDERS[f.order] || byName);
  }

  // ---------------- describing a card ----------------
  /** The lines above a card's text: ["Level 5 · DARK · Dragon / Effect", "ATK 1500 · DEF 1600"]. */
  function facts(c) {
    if (c.game === "yugioh") {
      if (c.kind !== "monster") return [`${c.subs[0] || ""} ${c.kind === "spell" ? "Spell" : "Trap"}`.trim()];
      const link = has(c, "Link");
      return [`${link ? "Link" : has(c, "Xyz") ? "Rank" : "Level"} ${c.level ?? 0} · ${c.attribute} · ${[c.race, ...c.subs].join(" / ")}`, `ATK ${point(c.atk)}${link ? "" : ` · DEF ${point(c.def)}`}${c.scale != null ? ` · Scale ${c.scale}` : ""}`];
    }
    if (c.game === "swu") {
      const kind = c.kind[0].toUpperCase() + c.kind.slice(1);
      return [[c.arenas.length && c.kind === "unit" ? `${c.arenas.join(" / ")} unit` : kind, c.aspects.join(", ") || "No aspect", c.rarity].filter(Boolean).join(" · "),
        [c.cost != null ? `Cost ${c.cost}` : "", c.power != null ? `Power ${c.power}` : "", c.hp != null ? `HP ${c.hp}` : ""].filter(Boolean).join(" · "), c.traits.join(", ")].filter(Boolean);
    }
    return [[c.sub, c.types.split("").map((t) => ENERGY[t]).join(" / "), c.hp ? `HP ${c.hp}` : ""].filter(Boolean).join(" · "), c.from ? `Evolves from ${c.from}` : ""].filter(Boolean);
  }

  // ---------------- editing a list ----------------
  /** A card → its list row (without a count). */
  const toEntry = (c) => (c.game === "yugioh" ? { name: c.name, passcode: c.id } : { name: c.name, set: c.set, number: c.number });
  /** The section a card goes to when it is dropped on (or added to) `zone`. A Yu-Gi-Oh extra deck card never lands in the main deck. */
  function sectionFor(c, zone) {
    if (c.game === "pokemon") return c.kind;
    if (c.game === "swu" && (c.kind === "leader" || c.kind === "base")) return c.kind;
    if (zone === "side") return "side";
    return c.game === "yugioh" && c.extra ? "extra" : "main";
  }
  const at = (list, e, section) => list.findIndex((x) => x.section === section && L.cardId(x) === L.cardId(e));
  /** Copies allowed of a card (Infinity for none set). card: its catalogue row, for cards that say how many. */
  function maxCopies(game, format, entry, card) {
    if (game === "yugioh") return 3;
    if (game === "pokemon") return L.isBasicEnergy(entry.name) ? Infinity : 4;
    const f = low(format);
    if (/^(sealed|draft)/.test(f)) return Infinity;
    const own = /deck can have up to (\d+) copies/i.exec((card && card.text) || "");
    return own ? Number(own[1]) : f.startsWith("twin") ? 1 : 3;
  }
  /** Copies of a card in the whole list, any print or section. */
  const copiesOf = (list, e) => list.filter((x) => (e.name && x.name ? low(x.name) === low(e.name) : L.cardId(x) === L.cardId(e))).reduce((a, x) => a + x.qty, 0);
  const ORDER_OF = ["pokemon", "trainer", "energy", "leader", "base", "main", "extra", "side"];
  /** One more copy in a section. leaders: how many leaders the format has; a new base or a leader too many replaces the last one. */
  function add(list, entry, section, leaders = 1) {
    let out = list.map((x) => ({ ...x }));
    if (section === "base") out = out.filter((x) => x.section !== "base");
    if (section === "leader") {
      if (at(out, entry, "leader") >= 0) return out;
      const mine = out.filter((x) => x.section === "leader");
      if (mine.length >= leaders) out.splice(out.indexOf(mine[mine.length - 1]), 1);
    }
    const i = at(out, entry, section);
    if (i >= 0) out[i].qty++;
    else {
      // After its section's last card, else after the sections that come before it.
      const rank = (x) => ORDER_OF.indexOf(x.section);
      let last = out.map((x) => x.section).lastIndexOf(section);
      if (last < 0) out.forEach((x, k) => { if (rank(x) < ORDER_OF.indexOf(section)) last = k; });
      out.splice(last + 1, 0, { ...entry, qty: 1, section });
    }
    return out;
  }
  /** One copy fewer (or all of them) in a section. */
  function remove(list, entry, section, every) {
    const out = list.map((x) => ({ ...x }));
    const i = at(out, entry, section);
    if (i < 0) return out;
    if (every) return out.filter((x) => x.section !== section || L.cardId(x) !== L.cardId(entry));
    if (out[i].qty <= 1) out.splice(i, 1); else out[i].qty--;
    return out;
  }
  /** Move one copy to another section. */
  const move = (list, entry, from, to) => (from === to || at(list, entry, from) < 0 ? list : add(remove(list, entry, from), strip(entry), to));
  const strip = ({ qty, section, ...e }) => e;
  /** A list as single copies (qty 1 each), and back: neighbours of the same card and section become one row. */
  const copies = (list) => list.flatMap((e) => Array.from({ length: e.qty }, () => ({ ...e, qty: 1 })));
  function pack(all) {
    const out = [];
    for (const e of all) {
      const last = out[out.length - 1];
      if (last && last.section === e.section && L.cardId(last) === L.cardId(e)) last.qty++; else out.push({ ...e });
    }
    return out;
  }
  /** Put one copy at place `pos` among the cards of `sections` (what one row of the screen shows), as `section`.
   *  from: which copy of the list to move (counted over the whole list); without it, `entry` is a new copy. */
  function place(list, entry, section, sections, pos, from = -1) {
    const all = copies(list);
    const one = from >= 0 ? { ...all.splice(from, 1)[0], section } : { ...strip(entry), qty: 1, section };
    const shown = all.flatMap((e, i) => (sections.includes(e.section) ? [i] : []));
    all.splice(pos < shown.length ? shown[pos] : shown.length ? shown[shown.length - 1] + 1 : all.length, 0, one);
    return pack(all);
  }
  /** The list without its copy number `from`. */
  const removeAt = (list, from) => pack(copies(list).filter((_, i) => i !== from));
  /** The list sorted by "type" (kind, then level or cost, then name), "name" or "level" (level or cost first). find: row → card or null. */
  function sortList(list, game, how, find) {
    const order = L.SECTIONS[game];
    const rank = { yugioh: YGO_ORDER, swu: { unit: 0, event: 1, upgrade: 2 }, pokemon: {} }[game];
    const key = (e) => {
      const c = find(e);
      const lv = !c ? 99 : game === "yugioh" ? (c.kind === "monster" ? -(c.level || 0) : 50) : game === "swu" ? c.cost ?? 99 : 0;
      return { kind: c ? rank[c.kind] ?? 0 : 9, lv, name: e.name || "" };
    };
    return list.map((e) => ({ e, k: key(e) })).sort((a, b) => order.indexOf(a.e.section) - order.indexOf(b.e.section)
      || (how === "type" ? a.k.kind - b.k.kind : 0) || (how === "name" ? 0 : a.k.lv - b.k.lv) || a.k.name.localeCompare(b.k.name)).map((x) => x.e);
  }
  /** Count badges beside the deck: [{ label, n }], the total first. */
  function tally(list, game, find) {
    const sum = (rows) => rows.reduce((a, e) => a + e.qty, 0);
    if (game === "pokemon") return [{ label: "Cards", n: sum(list) }, ...L.SECTIONS.pokemon.map((s) => ({ label: s === "trainer" ? "Trainers" : L.SECTION_NAME[s], n: sum(list.filter((e) => e.section === s)) }))];
    const main = list.filter((e) => e.section === "main");
    const kinds = game === "yugioh" ? [["monster", "Monsters"], ["spell", "Spells"], ["trap", "Traps"]] : [["unit", "Units"], ["event", "Events"], ["upgrade", "Upgrades"]];
    return [{ label: "Cards", n: sum(main) }, ...kinds.map(([k, label]) => ({ label, n: sum(main.filter((e) => (find(e) || {}).kind === k)) }))];
  }

  // ---------------- loading (SDK from here on) ----------------
  const DAY = 86400000;
  const STALE = { yugioh: 14 * DAY };
  const YGO_PAGE = 1000; // about 1.7 MB; the core takes answers up to 2 MB
  const memo = new Map(); // game → promise of the catalogue
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Card pictures share the core's 30 requests a minute: wait for room rather than fail. */
  async function patient(fn) {
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        if (i >= 14 || !/requests a minute/.test(String(e && e.message))) throw e;
        await wait(5000);
      }
    }
  }
  async function getJson(url) {
    const r = await patient(() => platform.net.fetch(url, { as: "json" }));
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    return r.body;
  }
  async function fetchYgo(step) {
    const out = [];
    for (let off = 0; ;) {
      const j = await getJson(`https://db.ygoprodeck.com/api/v7/cardinfo.php?misc=yes&num=${YGO_PAGE}&offset=${off}`);
      out.push(...(j.data || []).map(ygoCard).filter(Boolean));
      off += YGO_PAGE;
      const all = (j.meta && j.meta.total_rows) || 0;
      step(Math.min(off, all), all);
      if (off >= all || !(j.data || []).length) return out;
    }
  }
  /** Lookups over a kept list. find(row): the card for a list row, by passcode or print, else by name. */
  function index(game, cards) {
    const ids = new Map();
    const names = new Map();
    for (const c of cards) {
      if (game !== "pokemon" || !names.has(low(c.name))) names.set(low(c.name), c); // Pokémon: the newest of that name
      for (const id of game === "yugioh" ? [c.id, ...c.ids] : [...(c.alts || []), ...c.prints]) ids.set(id, c);
    }
    const uniq = (f) => [...new Set(cards.flatMap(f).filter(Boolean))].sort();
    return {
      cards, find: (e) => game === "pokemon" ? (e.set ? ids.get(ptcgPrint(e.set, e.number)) : names.get(low(e.name))) || null : (game === "yugioh" ? ids.get(Number(e.passcode)) : e.set ? ids.get(`${norm(e.set).toUpperCase()} ${L.swuNum(e.number)}`) : null) || names.get(low(e.name)) || null,
      races: game === "yugioh" ? uniq((c) => [c.race]) : [], traits: game === "swu" ? uniq((c) => c.traits) : [], sets: game !== "yugioh" ? [...new Set(cards.flatMap((c) => c.prints.map((p) => p.split(" ")[0])))] : [],
    };
  }
  async function refresh(game, old, step) {
    const cards = await fetchYgo(step);
    if (!cards.length) throw new Error("the card list came back empty");
    const a = await platform.assets.put(JSON.stringify(cards), { name: `cards-${game}.json`, type: "application/json" });
    await platform.settings.set(`cards:${game}`, { id: a.id, at: Date.now() });
    if (old && old.id) await platform.assets.remove(old.id).catch(() => {});
    return cards;
  }
  /** The game's catalogue ({ cards, find, races, traits, sets }). The first call downloads it; an old one is used and refreshed for next time. */
  function load(game, step) {
    if (!memo.has(game)) {
      const p = (async () => {
        if (game !== "yugioh") {
          const r = await fetch(`data/cards-${game}.json`);
          if (!r.ok) throw new Error(`the site answered ${r.status}`);
          return index(game, (await r.json()).cards.map(game === "pokemon" ? ptcgCard : (c) => c));
        }
        const kept = await platform.settings.get(`cards:${game}`);
        if (kept && kept.id) {
          try {
            const cards = JSON.parse(await platform.assets.read(kept.id, "text"));
            if (Date.now() - kept.at > STALE[game]) refresh(game, kept, () => {}).then((c) => memo.set(game, Promise.resolve(index(game, c)))).catch((e) => console.warn("card list", e));
            return index(game, cards);
          } catch (e) { console.warn("card list", e); }
        }
        return index(game, await refresh(game, null, step || (() => {})));
      })();
      p.catch(() => memo.delete(game));
      memo.set(game, p);
    }
    return memo.get(game);
  }

  root.tcgCards = Object.freeze({ ENERGY, ygoCard, swuCards, ptcgCard, deckAspects, inAspects, knowsFormat, filterCards, facts, toEntry, sectionFor, maxCopies, copiesOf, add, remove, removeAt, move, place, sortList, tally, index, load });
})();
