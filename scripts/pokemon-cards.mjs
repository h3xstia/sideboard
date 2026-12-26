// Makes docs/data/cards-pokemon.json from TCGdex's card database (https://github.com/tcgdex/cards-database, MIT).
// Usage: node scripts/pokemon-cards.mjs <cards-database folder> [pokemon-tcg-data folder]
// The second folder (https://github.com/PokemonTCG/pokemon-tcg-data) only fills in card text TCGdex doesn't have yet.
// The .ts files are parsed as data, never run.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import ts from "typescript";

const [db, extra] = process.argv.slice(2);
const SERIES = ["Black & White", "XY", "Sun & Moon", "Sword & Shield", "Scarlet & Violet", "Mega Evolution"]; // Expanded and newer
const EXPANDED = new Set(SERIES);

/** The object a data file declares, as plain values. */
function objectIn(file) {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const val = (n) => {
    if (ts.isObjectLiteralExpression(n)) return Object.fromEntries(n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.text, val(p.initializer)]));
    if (ts.isArrayLiteralExpression(n)) return n.elements.map(val);
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isNumericLiteral(n)) return Number(n.text);
    if (ts.isAsExpression(n) || ts.isParenthesizedExpression(n)) return val(n.expression);
    return n.kind === ts.SyntaxKind.TrueKeyword ? true : undefined;
  };
  for (const s of src.statements) if (ts.isVariableStatement(s)) { const i = s.declarationList.declarations[0].initializer; if (i && ts.isObjectLiteralExpression(i)) return val(i); }
  return null;
}
const standardMarks = (() => {
  const m = /export const standard[\s\S]*?regulationMark:\s*\[([^\]]*)\]/.exec(readFileSync(join(db, "meta/legals.ts"), "utf8"));
  const marks = m ? [...m[1].matchAll(/'([A-Z])'/g)].map((x) => x[1]) : [];
  if (!marks.length) throw new Error("meta/legals.ts has no Standard marks: its layout changed");
  return new Set(marks);
})();

// Text from the second source, by set code and number.
const fill = new Map();
if (extra && existsSync(join(extra, "sets/en.json"))) {
  for (const s of JSON.parse(readFileSync(join(extra, "sets/en.json"), "utf8"))) {
    if (!s.ptcgoCode) continue;
    for (const c of JSON.parse(readFileSync(join(extra, `cards/en/${s.id}.json`), "utf8"))) fill.set(`${s.ptcgoCode} ${c.number.replace(/^0+(?=\d)/, "")}|${c.name}`, c);
  }
}

const L = { Grass: "G", Fire: "R", Water: "W", Lightning: "L", Psychic: "P", Fighting: "F", Darkness: "D", Metal: "M", Fairy: "Y", Dragon: "N", Colorless: "C" };
const CODES = { "SWSH Black Star Promos": "SP", "Hidden Fates Shiny Vault": "HIF" }; // no code of their own there
const icons = (cost) => (cost || []).map((c) => L[c] || "").join("");
const by = new Map(); // same name and text: one card with several prints
let count = 0;
for (const series of SERIES) {
  for (const f of readdirSync(join(db, "data", series)).filter((x) => x.endsWith(".ts"))) {
    const set = objectIn(join(db, "data", series, f));
    const dir = join(db, "data", series, basename(f, ".ts"));
    const code = CODES[basename(f, ".ts")] || String((set.abbreviations && set.abbreviations.official) || set.tcgOnline || "").split(":")[0]; // "LOR:TG" is printed LOR
    if (!code || !existsSync(dir)) { console.warn("left out:", series, "/", f); continue; }
    const date = typeof set.releaseDate === "string" ? set.releaseDate : (set.releaseDate || {}).en || "";
    for (const file of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const c = objectIn(join(dir, file));
      const name = c && c.name && c.name.en;
      if (!name) continue;
      const number = basename(file, ".ts").replace(/^0+(?=\d)/, "");
      const more = fill.get(`${code} ${number}|${name}`);
      const kind = { Pokemon: "pokemon", Trainer: "trainer", Energy: "energy" }[c.category];
      const basicEnergy = kind === "energy" && (c.energyType === "Normal" || /^(Basic )?(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy$/.test(name));
      const en = (x) => (x && x.en) || "";
      const text = [];
      for (const a of c.abilities || []) text.push(`${a.type || "Ability"}: ${en(a.name)}\n${en(a.effect)}`.trim());
      for (const a of c.attacks || []) text.push(`[${icons(a.cost)}] ${en(a.name)}${a.damage ? ` ${a.damage}` : ""}${en(a.effect) ? `\n${en(a.effect)}` : ""}`);
      if (en(c.effect)) text.push(en(c.effect));
      if (!text.length && more) text.push(...(more.rules || []).filter((r) => !/^(You may play|You may have only)/.test(r)));
      if (kind === "pokemon") text.push([`Weakness: ${(c.weaknesses || []).map((w) => `${w.type} ${w.value || ""}`.trim()).join(", ") || "none"}`, (c.resistances || []).length ? `Resistance: ${c.resistances.map((w) => `${w.type} ${w.value || ""}`.trim()).join(", ")}` : "", `Retreat: ${c.retreat || 0}`].filter(Boolean).join("\n"));
      const stage = { Basic: "Basic", Stage1: "Stage 1", Stage2: "Stage 2", VMAX: "VMAX", VSTAR: "VSTAR", MEGA: "Mega", BREAK: "BREAK", RESTORED: "Restored", "V-UNION": "V-UNION", LEVEL_UP: "Level Up" }[c.stage] || c.stage || "Basic";
      const ace = /ACE SPEC/i.test(c.rarity || "") || /ACE SPEC/i.test(c.trainerType || "") || (more && (more.subtypes || []).includes("ACE SPEC"));
      const mech = [/\bex$/.test(name) && "ex", /-EX$/.test(name) && "ex", /[ -]GX$/.test(name) && "gx", /\b(V|VMAX|VSTAR|V-UNION)$/.test(name) && "v", /^Radiant /.test(name) && "radiant", ace && "ace-spec", (/◇|Prism Star/.test(name) || c.rarity === "Prism Star") && "prism-star", /^Mega .* ex$/.test(name) && "mega"].filter(Boolean);
      const sub = kind === "pokemon" ? stage : kind === "trainer" ? c.trainerType || "Trainer" : basicEnergy ? "Basic Energy" : "Special Energy";
      const print = `${code} ${number}`;
      count++;
      const key = basicEnergy ? name.replace(/^Basic /, "") : `${name}|${c.hp || ""}|${(c.attacks || []).map((a) => en(a.name) + (a.damage || "")).join("|")}|${(c.abilities || []).map((a) => en(a.name)).join("|")}`;
      const std = basicEnergy ? !/Fairy/.test(name) : standardMarks.has(c.regulationMark);
      const row = { name: basicEnergy ? name.replace(/^Basic /, "") : name, set: code, number, kind, sub, types: (c.types || []).map((t) => L[t]).join("") || (kind === "energy" ? L[(name.match(/Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy/) || [])[0]] || "" : ""),
        hp: c.hp || null, rc: kind === "pokemon" ? c.retreat || 0 : null, from: en(c.evolveFrom), mech, rarity: c.rarity === "None" ? "" : c.rarity || "", text: text.join("\n\n").replace(/([a-z)])\.([A-Z][a-z])/g, "$1. $2"), std, date };
      const have = by.get(key);
      if (!have) { by.set(key, { ...row, prints: [print] }); continue; }
      const prints = [...have.prints, print];
      // The newest plain print stands for the card: secret rares have numbers past the end of the set.
      const plain = (r) => !/(secret|illustration|hyper|shiny|ultra|full art|rainbow|gold|promo|special)/i.test(r.rarity) && !/^(SP|SVP|MEP|SMP|XYP|BWP)$/.test(r.set);
      const better = (plain(row) && !plain(have)) || (plain(row) === plain(have) && row.date > have.date);
      by.set(key, { ...(better ? row : have), text: (better ? row.text || have.text : have.text || row.text), std: have.std || std, prints });
    }
  }
}
const cards = [...by.values()].sort((a, b) => b.date.localeCompare(a.date) || a.set.localeCompare(b.set) || Number(a.number) - Number(b.number) || (a.name < b.name ? -1 : 1));
if (cards.length < 5000) throw new Error(`only ${cards.length} cards: something is wrong with the source`);
writeFileSync(new URL("../docs/data/cards-pokemon.json", import.meta.url), `{"standard":${JSON.stringify([...standardMarks].join(""))},"newest":${JSON.stringify(cards[0].date)},"cards":[\n${cards.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
console.log(`${count} prints, ${cards.length} cards, newest ${cards[0].date}, no text: ${cards.filter((c) => !c.text && c.sub !== "Basic Energy").length}`);
