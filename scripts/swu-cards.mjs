// Makes docs/data/cards-swu.json from swu-db.com: every card of the main sets, one row per card with all its prints.
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const win = {};
win.window = win;
for (const f of ["logic", "catalog"]) vm.runInNewContext(readFileSync(new URL(`../docs/js/${f}.js`, import.meta.url), "utf8"), { window: win, console });
async function get(path) {
  const r = await fetch(`https://api.swu-db.com${path}`);
  if (!r.ok) throw new Error(`swu-db answered ${r.status} for ${path}`);
  return r.json();
}
const day = (s) => { const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(String(s || "").trim()); return m ? Number(m[3]) * 10000 + Number(m[1]) * 100 + Number(m[2]) : 999999; };
const sets = (await get("/sets")).filter((s) => s.isBaseSet).sort((a, b) => day(a.releaseDate) - day(b.releaseDate));
const rows = [];
for (const s of sets) {
  const data = (await get(`/cards/${encodeURIComponent(s.setId.toLowerCase())}`)).data || [];
  // Plain prints first, so the others find their card.
  rows.push(...data.filter((c) => c.VariantType === "Normal"), ...data.filter((c) => c.VariantType !== "Normal"));
}
const cards = win.tcgCards.swuCards(rows);
if (cards.length < 1500) throw new Error(`only ${cards.length} cards: something is wrong with the source`);
writeFileSync(new URL("../docs/data/cards-swu.json", import.meta.url), `{"cards":[\n${cards.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
console.log(`${rows.length} prints, ${cards.length} cards, ${sets.map((s) => s.setId).join(" ")}`);
