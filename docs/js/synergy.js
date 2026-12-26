// The synergy finder (window.tcgSynergy): reads card text to say which cards search which, and which name each other.
// Pure, no DOM; tested in tests/deck-math.test.ts. Takes cards as catalog.js shapes them.
// It reads the usual wordings ("add 1 Level 4 or lower "X" monster from your Deck", "search your deck for a Basic
// Pokémon", "search the top 8 cards of your deck for a Force unit"). A condition it can't read makes a match "maybe".
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const low = (s) => String(s ?? "").trim().toLowerCase();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const clean = (s) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\r/g, "");
  const same = (a, b) => a === b || low(a.name) === low(b.name);

  /** Take what `re` finds out of a description: { s: what's left, m: the match or null }. */
  function taker(text) {
    let s = ` ${text} `;
    return { take: (re) => { const m = re.exec(s); if (m) s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; return m; }, left: () => s };
  }
  /** Words left over that say something the reader didn't understand. */
  const FILLER = /\b(?:up to|any number of|an amount of|in any combination of|any combination of|with different names?|different|names?|each|other|a|an|the|of|and|or|and\/or|cards?|monsters?|units?|pokémon|either|also|\d+|that many|same|from|your|to|face-up|directly|as many|them|it|you|can|may|then)\b/gi;
  const leftover = (s) => s.replace(FILLER, " ").replace(/pokémon/gi, " ").replace(/[^\p{L}\d]+/gu, " ").trim();

  // ---------------- Yu-Gi-Oh ----------------
  const RACES = ["Winged Beast", "Beast-Warrior", "Divine-Beast", "Sea Serpent", "Spellcaster", "Warrior", "Machine", "Fiend", "Dragon", "Fairy", "Beast", "Cyberse", "Aqua", "Insect", "Zombie", "Rock", "Plant", "Psychic", "Reptile", "Pyro", "Thunder", "Dinosaur", "Fish", "Wyrm", "Illusion"];
  const RACE = RACES.join("|").replace(/-/g, "[- ]");
  const SUBS = "Normal|Effect|Ritual|Fusion|Synchro|Xyz|Link|Pendulum|Tuner|Flip|Gemini|Spirit|Toon|Union|Quick-Play|Continuous|Equip|Field|Counter";
  /** Put quoted names aside, so that dots and commas in them don't end a sentence: { s: text with ‹n›, names }. */
  function quotes(text) {
    const names = [];
    const s = clean(text).replace(/\s*\n\s*/g, " ¶ ").replace(/"([^"]+"[^"]+")"|"([^"]+)"/g, (_, a, b) => `‹${names.push(a || b) - 1}›`);
    return { s, names };
  }
  const PLACES = "(?:hand|face-up field|field|GY|Graveyard|banishment|Main Deck|Deck|Spell & Trap Zone|face-up Extra Deck)";
  const FROM_DECK = new RegExp(`\\b(add|special summon|set|send|place|equip|banish|take|attach|activate|ritual summon|normal summon)\\s+((?:(?!\\b(?:add|special summon|set|send|place|equip|banish|take|attach|activate)\\b)[^.;:¶●])*?)\\s*(?:directly )?from your (${PLACES}(?:(?:,? (?:and/or|or|and) |, )${PLACES})*)([^.;:¶●]*)`, "gi");
  const HOW = { add: "Adds it to your hand", "special summon": "Summons it from the deck", "ritual summon": "Summons it from the deck", "normal summon": "Summons it from the deck", set: "Sets it from the deck", send: "Sends it from the deck to the GY", place: "Places it from the deck", equip: "Equips it from the deck", banish: "Banishes it from the deck", take: "Takes it from the deck", attach: "Attaches it from the deck", activate: "Activates it from the deck" };

  /** One described card ("1 Level 4 or lower ‹0› monster") → a spec to match cards with. */
  function ygoSpec(desc, names, except) {
    const t = taker(desc);
    const spec = { names: [], arch: [], mentions: [], races: [], attrs: [], subs: [], not: [], kinds: [], except };
    let m;
    while ((m = t.take(/\bthat (?:specifically )?(?:mentions?|lists?)(?: the card)?((?:(?:,| or| and)?\s*‹\d+›)+)(?: in its text)?/i))) for (const q of m[1].matchAll(/‹(\d+)›/g)) spec.mentions.push(names[q[1]]);
    while ((m = t.take(new RegExp(`\\bnon-(${SUBS}|${RACE}|LIGHT|DARK|EARTH|WATER|FIRE|WIND|DIVINE)\\b`, "i")))) spec.not.push(low(m[1]));
    if ((m = t.take(/\b(?:Level|Rank|Link)[- ](\d+)(?: or |~)(lower|higher|(\d+))\b/i))) spec.level = m[3] ? [Number(m[1]), Number(m[3])] : m[2].toLowerCase() === "lower" ? [0, Number(m[1])] : [Number(m[1]), 99];
    else if ((m = t.take(/\b(?:Level|Rank|Link)[- ](\d+)\b/i))) spec.level = [Number(m[1]), Number(m[1])];
    if ((m = t.take(/\bwith (?:exactly )?(\d+) ATK\s*(?:\/|and)\s*(\d+) DEF\b/i))) { spec.atk = [Number(m[1]), Number(m[1])]; spec.def = [Number(m[2]), Number(m[2])]; }
    for (const k of ["atk", "def"]) {
      const K = k.toUpperCase();
      if ((m = t.take(new RegExp(`\\b(?:(?:with|and|or)(?: an?)? )?(?:original )?(?:(\\d+) or (less|more) ${K}|${K} of (\\d+) or (less|more)|${K} (\\d+) or (less|more))\\b`, "i")))) {
        const n = Number(m[1] || m[3] || m[5]);
        spec[k] = low(m[2] || m[4] || m[6]) === "less" ? [0, n] : [n, 1e9];
      } else if ((m = t.take(new RegExp(`\\bwith (?:exactly )?(\\d+) ${K}\\b`, "i")))) spec[k] = [Number(m[1]), Number(m[1])];
    }
    // A quoted name before a noun ("‹0› or ‹1› monster") is part of a name; alone, it is the card.
    while ((m = t.take(new RegExp(`‹\\d+›(?:(?:,| or|,? or) ‹\\d+›)*(?=\\s+(?:(?:${SUBS}|${RACE}|LIGHT|DARK|EARTH|WATER|FIRE|WIND|DIVINE|non-\\S+)\\s+)*(?:monster|card|spell|trap))`, "i")))) for (const q of m[0].matchAll(/‹(\d+)›/g)) spec.arch.push(names[q[1]]);
    while ((m = t.take(/‹(\d+)›/))) spec.names.push(names[m[1]]);
    while ((m = t.take(new RegExp(`\\b(${RACE})(?:[- ]Type)?\\b`)))) spec.races.push(low(m[1]).replace("beast warrior", "beast-warrior"));
    while ((m = t.take(/\b(LIGHT|DARK|EARTH|WATER|FIRE|WIND|DIVINE)\b/))) spec.attrs.push(m[1]);
    if (t.take(/\bSpells?\s*(?:\/|and\/or|or|and)\s*Traps?\b(?: Cards?)?/i)) spec.kinds.push("spell", "trap");
    if (t.take(/\bSpells?\b(?: Cards?)?/i)) spec.kinds.push("spell");
    if (t.take(/\bTraps?\b(?: Cards?)?/i)) spec.kinds.push("trap");
    if (t.take(/\bmonsters?\b(?: Cards?)?/i)) spec.kinds.push("monster");
    while ((m = t.take(new RegExp(`\\b(${SUBS})\\b`, "i")))) spec.subs.push(low(m[1]));
    if (spec.races.length || spec.attrs.length || spec.level || spec.atk || spec.def) if (!spec.kinds.length) spec.kinds.push("monster");
    spec.unread = leftover(t.left());
    return spec;
  }
  /** Names a card counts as ("This card is always treated as a "Fire King" card"). */
  const treated = (c) => [...clean(c.text).matchAll(/always treated as an? "([^"]+)"/gi)].map((m) => low(m[1]));
  const within = (v, r) => !r || (v != null && v >= r[0] && v <= r[1]);
  function ygoFits(spec, c) {
    const name = low(c.name);
    if (spec.except.some((n) => low(n) === name)) return false;
    if (spec.names.length && !spec.arch.length && !spec.mentions.length) return spec.names.some((n) => low(n) === name);
    if (c.extra) return false; // the Extra Deck is another deck
    const subs = c.subs.map(low);
    if (spec.arch.length && !spec.arch.some((a) => name.includes(low(a)) || treated(c).some((t) => t.includes(low(a))))) return false;
    if (spec.mentions.length && !spec.mentions.some((n) => mentionsQuoted(c, n))) return false;
    if (spec.kinds.length && !spec.kinds.includes(c.kind)) return false;
    if (spec.races.length && !spec.races.includes(low(c.race))) return false;
    if (spec.attrs.length && !spec.attrs.includes(c.attribute)) return false;
    if (spec.subs.length && !(spec.kinds.length === 1 && spec.kinds[0] === "monster" ? spec.subs.every((s) => subs.includes(s)) : spec.subs.some((s) => subs.includes(s)))) return false;
    if (spec.not.some((s) => subs.includes(s) || low(c.race) === s || low(c.attribute) === s)) return false;
    return within(c.level, spec.level) && within(c.atk, spec.atk) && within(c.def, spec.def);
  }
  const mentionsQuoted = (c, n) => clean(c.text).toLowerCase().includes(`"${low(n)}"`);
  function ygoSearches(c) {
    const { s, names } = quotes(c.text);
    const words = (t) => t.replace(/‹(\d+)›/g, (_, i) => `"${names[i]}"`).replace(/\s+/g, " ").trim();
    const out = [];
    for (const m of s.matchAll(FROM_DECK)) {
      if (!/deck/i.test(m[3].replace(/face-up extra deck/i, "")) || /\b(?:opponent|they)\b/i.test(m[2])) continue;
      const except = [];
      const rest = `${m[2]} # ${m[4]}`.replace(/,?\s*except ((?:‹\d+›(?:,| or| and)*\s*)+)/gi, (_, q) => { for (const y of q.matchAll(/‹(\d+)›/g)) except.push(names[y[1]]); return " "; });
      const [before, after] = rest.split("#");
      // "add 1 ‹0› monster from your Deck with 1500 or less ATK": conditions may come after the deck.
      const tail = /^\s*(?:to your hand,?\s*)?((?:with|that|whose|\()(?!\s+(?:many|effect)\b).*?)(?=,? (?:also|then|and if|but|instead|when|during)\b|$)/i.exec(after || "");
      const alts = `${before} ${tail ? tail[1] : ""}`.replace(/\b(Level|Rank|Link)([- ]\d+)(?:, \d+)*,? or (\d+)\b/gi, "$1$2~$3").split(/,?\s*(?:\band\/or\b|\bor\b|\band\b|,|\+)\s+(?=(?:up to )?\d+ )/i).filter((y) => y.trim());
      out.push({ how: HOW[low(m[1])], hand: low(m[1]) === "add", line: words(m[0]), specs: alts.map((y, i) => ygoSpec(i && /\b(?:mentions?|lists?) it\b/i.test(y) ? y.replace(/\bit\b/i, (alts[0].match(/‹\d+›/) || ["it"])[0]) : y, names, except)) });
    }
    return out;
  }

  // ---------------- Pokémon ----------------
  const ENERGY = { G: "Grass", R: "Fire", W: "Water", L: "Lightning", P: "Psychic", F: "Fighting", D: "Darkness", M: "Metal", Y: "Fairy", N: "Dragon", C: "Colorless" };
  const RULE_BOX = ["ex", "v", "gx", "mega", "radiant", "prism-star"];
  const letterOf = (w) => Object.keys(ENERGY).find((k) => low(ENERGY[k]) === low(w));
  const PTYPE = `\\{([${Object.keys(ENERGY).join("")}])\\}|\\b(${Object.values(ENERGY).join("|")})\\b`;
  function ptcgSpec(desc, self) {
    const t = taker(desc);
    const spec = { names: [], types: [], subs: [], kinds: [], has: [], owner: "", self };
    let m;
    if (t.take(/\bcards? that evolves? from (?:this|that) Pokémon\b/i)) { spec.from = /that Pokémon/i.test(desc) ? "*" : self; spec.kinds.push("pokemon"); }
    if (t.take(/\b(?:that|which) (?:doesn't|don't) have a Rule Box\b/i)) spec.noRule = true;
    if ((m = t.take(/\bwith (\d+) HP or (less|more)\b/i))) spec.hp = low(m[2]) === "less" ? [0, Number(m[1])] : [Number(m[1]), 1e9];
    while ((m = t.take(/\b(?:that (?:has|have)|with) "([^"]+)" in (?:its|their) names?\b/i))) spec.has.push(low(m[1]));
    if (t.take(/\bMega Evolution Pokémon ex\b/i)) { spec.mega = true; spec.kinds.push("pokemon"); }
    if (t.take(/\bPokémon ex\b/)) { spec.mech = "ex"; spec.kinds.push("pokemon"); }
    if ((m = t.take(/\bPokémon (V|GX)\b/))) { spec.mech = low(m[1]); spec.kinds.push("pokemon"); }
    if (t.take(/\bPokémon Tools?\b(?: cards?)?/i)) spec.subs.push("Tool");
    if (t.take(/\bBasic Energy\b(?: cards?)?/i)) spec.subs.push("Basic Energy");
    while ((m = t.take(new RegExp(`\\bBasic (?:${PTYPE}) Energy\\b(?: cards?)?`)))) { spec.subs.push("Basic Energy"); spec.energy = [...(spec.energy || []), m[1] || letterOf(m[2])]; }
    if (t.take(/\bSpecial Energy\b(?: cards?)?/i)) spec.subs.push("Special Energy");
    if (t.take(/\bEnergy cards?\b|\bEnergy\b/)) spec.kinds.push("energy");
    for (const s of ["Item", "Supporter", "Stadium"]) if (t.take(new RegExp(`\\b${s}s?\\b(?: cards?)?`))) spec.subs.push(s);
    if (t.take(/\bTrainers?\b(?: cards?)?/)) spec.kinds.push("trainer");
    if ((m = t.take(/([A-Z][\p{L}.]*(?: [A-Z][\p{L}.]*)*'s) (?=Pokémon)/u))) spec.owner = low(m[1]);
    while ((m = t.take(/\b(Stage [12]|VMAX|VSTAR)\b/))) spec.subs.push(m[1]);
    if (t.take(/\bEvolution\b/)) spec.evolved = true;
    while ((m = t.take(new RegExp(PTYPE)))) spec.types.push(m[1] || letterOf(m[2]));
    if (t.take(/\bPokémon\b/)) spec.kinds.push("pokemon");
    if (spec.kinds.includes("pokemon") && t.take(/\bBasic\b/)) spec.subs.push("Basic");
    // Capital letters left over are a card's name ("up to 3 Lampent").
    while ((m = t.take(/(?:[A-Z][\p{L}.'-]*|(?<=\p{L} )(?:ex|V))(?: (?:[A-Z][\p{L}.'-]*|ex|of|the))*/u))) spec.names.push(low(m[0]).replace(/ (?:of|the)$/, ""));
    spec.unread = leftover(t.left());
    return spec;
  }
  function ptcgFits(spec, c) {
    const name = low(clean(c.name));
    if (spec.names.length) return spec.names.some((n) => n === name);
    if (spec.from) return spec.from !== "*" ? low(c.from) === low(spec.from) : !!c.from;
    if (spec.has.length && !spec.has.some((n) => name.includes(n))) return false;
    if (spec.owner && !name.startsWith(`${spec.owner} `)) return false;
    if (spec.kinds.length || spec.subs.length) if (!spec.kinds.includes(c.kind) && !spec.subs.includes(c.sub)) return false;
    if (spec.kinds.includes("pokemon") && c.kind === "pokemon") {
      const stages = spec.subs.filter((s) => /^(Basic|Stage|VMAX|VSTAR)/.test(s) && s !== "Basic Energy");
      if (stages.length && !stages.includes(c.sub)) return false;
      if (spec.evolved && !c.from) return false;
      if (spec.types.length && !spec.types.some((t) => c.types.includes(t))) return false;
      if (spec.noRule && c.mech.some((k) => RULE_BOX.includes(k))) return false;
      if (spec.mega && !(c.mech.includes("mega") || /^mega /.test(name))) return false;
      if (spec.mech && !c.mech.includes(spec.mech)) return false;
      if (spec.hp && !within(c.hp, spec.hp)) return false;
    }
    if (spec.energy && c.kind === "energy") return c.sub === "Basic Energy" && spec.energy.some((t) => name.includes(low(ENERGY[t])));
    return true;
  }
  function ptcgSearches(c) {
    const out = [];
    for (const m of clean(c.text).matchAll(/\bsearch your deck for ((?:"[^"]*"|[^.])+?)(?=,? (?:reveal|and (?:put|attach|switch|discard))|, (?:shuffle|then)|\.|\n|$)([^.\n]*)/gi)) {
      const alts = m[1].split(/,?\s+(?:and|or)\s+(?=an? |up to |\d)|,\s+(?=an? )/i).flatMap((y) => { // "Supporter and Stadium cards", "Silcoon or a Cascoon"
        const pair = /^(.*\b(?:combination of|up to \d+)\s+)(.+?) and (.+)$/i.exec(y);
        return pair ? [pair[2], pair[3]] : [y];
      });
      const hand = /into your hand|onto your bench/i.test(m[2]);
      out.push({ how: /into your hand/i.test(m[2]) ? "Searches it to your hand" : /onto your bench/i.test(m[2]) ? "Puts it onto your Bench" : /attach/i.test(m[2]) ? "Attaches it from the deck" : /evolve/i.test(m[2]) ? "Evolves into it from the deck" : "Searches it from the deck",
        hand, line: `${m[0]}`.replace(/\s+/g, " ").trim(), specs: alts.map((y) => ptcgSpec(y, c.name)) });
    }
    return out;
  }

  // ---------------- Star Wars Unlimited ----------------
  const ASPECTS = ["Vigilance", "Command", "Aggression", "Cunning", "Heroism", "Villainy"];
  const TRAITS = ["BOUNTY HUNTER", "CAPITAL SHIP", "FIRST ORDER", "NEW REPUBLIC", "VEHICLE", "UNDERWORLD", "FORCE", "IMPERIAL", "REBEL", "REPUBLIC", "OFFICIAL", "TROOPER", "FIGHTER", "TRANSPORT", "TACTIC", "SEPARATIST", "JEDI", "FRINGE", "DROID", "MANDALORIAN", "CREATURE", "INNATE", "ITEM", "CLONE", "SITH", "RESISTANCE", "PILOT", "TRICK", "WEAPON", "PLAN", "SPECTRE", "SUPPLY", "GAMBIT", "LEARNED", "WOOKIEE", "NIGHT", "NABOO", "WALKER", "CONDITION", "TWI'LEK", "LAW", "DISASTER", "LIGHTSABER", "SPEEDER", "TANK", "INQUISITOR", "EWOK", "GUNGAN", "FORTIFICATION", "TUSKEN", "MODIFICATION", "BOUNTY", "ARMOR", "HUTT", "JAWA", "NIHIL", "KAMINOAN", "UNDEAD", "KASHYYYK", "ENDOR", "TATOOINE", "MUSICIAN", "OFFICER"];
  const title = (t) => t.toLowerCase().replace(/(^|[ ])\S/g, (x) => x.toUpperCase());
  const TRAIT = TRAITS.flatMap((t) => [t, title(t)]).map(esc).join("|"); // cards write them "Force" or "FORCE", never "force"
  function swuSpec(desc) {
    const t = taker(desc);
    const spec = { traits: [], aspects: [], kinds: [], not: [], arenas: [], named: "", words: [] };
    let m;
    if ((m = t.take(/\bcards? named (.+?)\s*$/i))) spec.named = low(m[1]);
    if (t.take(/\b(?:with|and) (?:a )?combined cost (?:of )?(\d+) or less\b/i)) spec.cost = [0, Number(/combined cost (?:of )?(\d+)/i.exec(desc)[1])];
    if ((m = t.take(/\b(?:that )?(?:each )?costs? (\d+) or (less|more)\b/i))) spec.cost = low(m[2]) === "less" ? [0, Number(m[1])] : [Number(m[1]), 99];
    while ((m = t.take(new RegExp(`\\bnon-(unit|event|upgrade|leader|unique|${TRAIT})\\b`, "i")))) spec.not.push(low(m[1]));
    if ((m = t.take(/\bwith (Plot|Ambush|Sentinel|Shielded|Raid|Restore|Overwhelm|Saboteur|Grit|Bounty|Smuggle|Coordinate|Exploit|Piloting|Hidden|Support)\b/))) spec.words.push(low(m[1]));
    while ((m = t.take(new RegExp(`(?<![\\p{L}-])(${TRAIT})s?(?![\\p{L}-])`, "u")))) spec.traits.push(m[1].toUpperCase());
    while ((m = t.take(new RegExp(`\\b(${ASPECTS.join("|")})\\b`)))) spec.aspects.push(m[1]);
    while ((m = t.take(/\b(ground|space)\b/i))) spec.arenas.push(low(m[1]));
    while ((m = t.take(/\b(unit|event|upgrade)s?\b/i))) spec.kinds.push(low(m[1]));
    if (t.take(/(?<!non-)\bunique\b/i)) spec.unique = true;
    spec.unread = leftover(t.left());
    return spec;
  }
  function swuFits(spec, c) {
    if (["leader", "base"].includes(c.kind)) return false;
    if (spec.named) return low(c.name) === spec.named || low(c.name).startsWith(`${spec.named},`);
    if (spec.traits.length && !spec.traits.some((t) => c.traits.includes(t))) return false;
    if (spec.aspects.length && !spec.aspects.some((a) => c.aspects.includes(a))) return false;
    if (spec.kinds.length && !spec.kinds.includes(c.kind)) return false;
    if (spec.arenas.length && !spec.arenas.some((a) => c.arenas.map(low).includes(a))) return false;
    if (spec.not.some((s) => c.kind === s || (s === "unique" && c.unique) || c.traits.map(low).includes(s))) return false;
    if (spec.unique && !c.unique) return false;
    if (spec.words.some((w) => !new RegExp(`\\b${w}\\b`, "i").test(c.text))) return false;
    return !spec.cost || within(c.cost, spec.cost);
  }
  function swuSearches(c) {
    const out = [];
    for (const m of clean(c.text).matchAll(/\bsearch (?:the top (\d+) cards of your deck|your deck) for ([^.\n]+?)(?=,? (?:reveal|and (?:draw|play|put|discard|resource|you may))|, (?:play|then|draw|discard|shuffle)|\.|\n|$)([^.\n]*)/gi)) {
      out.push({ how: `${/discard (?:it|them)\b/i.test(m[3]) ? "Can discard it" : /\bplay\b/i.test(m[3]) ? "Can play it" : /resource/i.test(m[3]) ? "Can resource it" : "Can draw it"}${m[1] ? ` from the top ${m[1]} cards` : " from the deck"}`,
        hand: !/discard (?:it|them)\b|resource/i.test(m[3]), top: m[1] ? Number(m[1]) : 0, line: m[0].replace(/\s+/g, " ").trim(), specs: [swuSpec(m[2])] });
    }
    return out;
  }

  // ---------------- all games ----------------
  const READ = { yugioh: ygoSearches, pokemon: ptcgSearches, swu: swuSearches };
  const FITS = { yugioh: ygoFits, pokemon: ptcgFits, swu: swuFits };
  const memo = new WeakMap();
  const searchesOf = (c) => { if (!memo.has(c)) memo.set(c, READ[c.game](c)); return memo.get(c); };
  const isAny = (s) => !Object.entries(s).some(([k, v]) => !["unread", "self", "except", "kinds"].includes(k) && (Array.isArray(v) ? v.length : v)) && !(s.kinds || []).length;
  /** How narrow a description is: a card's own searcher lists above one that finds any monster. */
  const NARROW = { names: 9, named: 9, from: 9, arch: 7, mentions: 7, has: 7, owner: 7, traits: 4, words: 3, energy: 3, mega: 3, mech: 3, races: 2, types: 2, aspects: 1, subs: 1, attrs: 1, level: 1, atk: 1, def: 1, hp: 1, cost: 1, arenas: 1, noRule: 1, evolved: 1, unique: 1 };
  const narrow = (s) => Object.entries(NARROW).reduce((a, [k, n]) => a + (Array.isArray(s[k]) ? (s[k].length ? n : 0) : s[k] ? n : 0), 0);
  const worth = (h) => (h.any ? 0 : 100) + (h.sure ? 50 : 0) + (h.hand ? 20 : 0) + h.narrow;
  /** Can `a` get `b` out of the deck? → { how, line, sure, any, hand } or null. any: it can get any card at all. */
  function searches(a, b) {
    if (a.game !== b.game || (a.game === "swu" && ["leader", "base"].includes(b.kind))) return null;
    let best = null;
    for (const s of searchesOf(a)) for (const spec of s.specs) {
      if (!FITS[a.game](spec, b)) continue;
      const hit = { how: s.how, line: s.line, sure: !spec.unread, any: isAny(spec), hand: s.hand, narrow: narrow(spec) };
      if (!best || worth(hit) > worth(best)) best = hit;
    }
    return best;
  }

  /** Does the text use this name as a card's name? */
  function namesIt(a, b) {
    const text = clean(a.text);
    if (a.game === "yugioh") return mentionsQuoted(a, b.name);
    if (a.game === "swu") { const n = b.name.split(",")[0]; return n.includes(" ") && new RegExp(`(?<![\\p{L}-])${esc(clean(n))}(?![\\p{L}-])`, "u").test(text); }
    const n = clean(b.name);
    if (b.kind === "energy" || (b.kind === "trainer" && !n.includes(" ")) || n.length < 3) return false; // "Switch" and "N" are words too
    return new RegExp(`(?<![\\p{L}-]|\\p{L} )${esc(n)}(?![\\p{L}-]| (?:ex|EX|GX|V|VMAX|VSTAR|BREAK)\\b)|(?<=\\b(?:your|a|an|named|with|and|or|of|any) )${esc(n)}(?![\\p{L}-]| (?:ex|EX|GX|V|VMAX|VSTAR|BREAK)\\b)`, "u").test(text);
  }
  /** Quoted parts of names in a Yu-Gi-Oh text: "X" monsters, "X" or "Y" cards. A name on its own is one card, not a series. */
  const series = new WeakMap();
  function seriesOf(c) {
    if (!series.has(c)) {
      const { s, names } = quotes(c.text);
      const found = [...s.matchAll(new RegExp(`((?:‹\\d+›(?:,? (?:or|and|and/or) |, ))*‹\\d+›)\\s+(?:(?:${SUBS}|${RACE}|[A-Z]+|non-\\S+)\\s+)*(?:monster|card|spell|trap)`, "gi"))];
      series.set(c, [...new Set(found.flatMap((m) => [...m[1].matchAll(/‹(\d+)›/g)].map((q) => names[q[1]])))].filter((n) => n.length > 1));
    }
    return series.get(c);
  }
  const NOUN = "(?:unit|card|event|upgrade|leader)s?";
  /** What `a`'s text asks for that `b` is: [{ score, why }], from a to b only. */
  function asks(a, b) {
    const out = [];
    if (namesIt(a, b)) out.push({ score: 5, why: `${a.name} names ${a.game === "swu" ? b.name.split(",")[0] : b.name}` });
    if (a.game === "yugioh") {
      if (!out.length) {
        const own = low(a.name);
        const hit = seriesOf(a).find((n) => low(n) !== own && (low(b.name).includes(low(n)) || treated(b).includes(low(n))));
        if (hit) out.push({ score: 4, why: `${a.name} works with "${hit}" cards` });
      }
      if (b.kind === "monster" && a.name !== b.name) {
        const t = clean(a.text).replace(/"[^"]*"/g, " ");
        const race = b.race && new RegExp(`\\b${esc(b.race)}(?:-Type)? (?:\\w+ )?monsters?\\b`).test(t);
        const attr = b.attribute && new RegExp(`\\b${b.attribute} (?:\\w+ )?monsters?\\b`).test(t);
        if (race) out.push({ score: 2, why: `${a.name} mentions ${b.race} monsters` });
        else if (attr) out.push({ score: 1, why: `${a.name} mentions ${b.attribute} monsters` });
      }
    } else if (a.game === "pokemon") {
      if (a.from && low(a.from) === low(b.name)) out.push({ score: 6, why: `${a.name} evolves from ${b.name}` });
      const text = clean(a.text);
      if (b.kind === "energy" && b.sub === "Basic Energy" && a.kind === "pokemon") {
        const t = Object.keys(ENERGY).find((k) => low(b.name).includes(low(ENERGY[k])));
        if (t && [...text.matchAll(/^\[([A-Z]+)\]/gm)].some((m) => m[1].includes(t))) out.push({ score: 3, why: `Pays for ${a.name}'s attacks` });
      }
      if (a.kind !== "pokemon" || /^Ability/m.test(text)) {
        if (b.kind === "pokemon" && b.types && b.types.split("").some((t) => text.includes(`{${t}} Pokémon`))) out.push({ score: 2, why: `${a.name} mentions ${b.types.split("").map((t) => ENERGY[t]).join(" / ")} Pokémon` });
        if (b.sub === "Stage 2" && /\bStage 2\b/.test(text)) out.push({ score: 2, why: `${a.name} mentions Stage 2 Pokémon` });
      }
    } else {
      const text = clean(a.text);
      const hit = (b.traits || []).filter((t) => new RegExp(`(?<![\\p{L}-])(?:${esc(t)}|${esc(title(t))})(?=(?:(?:,|,? or|,? and) (?:${TRAIT}))*(?: (?:ground|space|unique|non-\\w+))* ${NOUN}\\b)`, "u").test(text));
      if (hit.length) out.push({ score: 3, why: `${a.name} mentions ${hit.map(title).join(" and ")} cards` });
    }
    return out;
  }
  /** Do these two belong together, whichever way round? → { score, why } or null. */
  function worksWith(a, b) {
    const all = [...asks(a, b), ...asks(b, a)].sort((x, y) => y.score - x.score);
    return all.length ? { score: all[0].score + (all.length > 1 ? 0.5 : 0), why: all[0].why } : null;
  }
  /**
   * Everything for one card. cards: the ones to look through; inDeck(card): copies in your deck, to list those first.
   * → { searchedBy, searches, works }: [{ card, have, … }], best first. A card in one of the first two isn't repeated in works.
   */
  function find(card, cards, inDeck = () => 0) {
    const out = { searchedBy: [], searches: [], works: [] };
    for (const c of cards) {
      if (same(c, card)) continue;
      const have = inDeck(c);
      const by = searches(c, card);
      const to = searches(card, c);
      if (by) out.searchedBy.push({ card: c, have, ...by });
      if (to) out.searches.push({ card: c, have, ...to });
      const w = (!by || by.any) && (!to || to.any) ? worksWith(card, c) : null;
      if (w) out.works.push({ card: c, have, ...w });
    }
    const first = (a, b) => (b.have > 0) - (a.have > 0);
    for (const k of ["searchedBy", "searches"]) out[k].sort((a, b) => first(a, b) || worth(b) - worth(a) || a.card.name.localeCompare(b.card.name));
    out.works.sort((a, b) => first(a, b) || b.score - a.score || a.card.name.localeCompare(b.card.name));
    return out;
  }

  root.tcgSynergy = Object.freeze({ searchesOf, searches, worksWith, find });
})();
