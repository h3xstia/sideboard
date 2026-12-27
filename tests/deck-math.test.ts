// The deck building tools: brick meter, combo odds, maybe pile, balance, side deck grid, list comparer (deck-math.js)
// and the synergy finder (synergy.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadScripts, root } from "./helpers/collection.ts";

const win = loadScripts(["docs/js/logic.js", "docs/js/tools.js", "docs/js/catalog.js", "docs/js/deck-math.js", "docs/js/synergy.js"]);
const { tcgDeckMath: K, tcgSynergy: S, tcgCards: C, tcgTools: M, tcgLogic: L } = win;
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));
const near = (a: number, b: number, e = 1e-9, m = "") => assert.ok(Math.abs(a - b) <= e, `${m} ${a} is not ${b}`);
const row = (qty: number, name: string, section = "main") => ({ qty, name, section });
const pileOf = (o: Record<string, number>) => Object.entries(o).map(([name, qty]) => ({ key: name.toLowerCase(), name, qty, card: { name } }));

test("brick meter: exact odds, and the reasons add up to 1", () => {
  const pile = pileOf({ A: 12, B: 10, C: 3, D: 15 });
  const roles = { a: "starter", b: "extender", c: "brick" };
  const r = K.brickMeter(pile, roles, { hand: 5 });
  near(r.noStarter, 1 - M.atLeast(40, 12, 5, 1));
  near(r.p, M.allOf(40, [{ K: 12, min: 1 }, { K: 3, min: 0, max: 1 }], 5));
  near(r.p + r.noStarter + r.noExtender + r.bricked, 1);
  assert.deepEqual(plain(r.copies), { starter: 12, extender: 10, brick: 3, other: 15 });
  const strict = K.brickMeter(pile, roles, { hand: 5, rule: { extenders: 1, bricks: 0 } });
  near(strict.p, M.allOf(40, [{ K: 12, min: 1 }, { K: 10, min: 1 }, { K: 3, min: 0, max: 0 }], 5));
  assert.ok(strict.p < r.p);
  assert.equal(K.brickMeter(pile, {}, { hand: 5 }).tagged, 0);
});

test("brick meter: a Pokémon hand without a Basic is drawn again, so the odds are for the hand you keep", () => {
  const pile = pileOf({ Dreepy: 4, Drakloak: 4, Poffin: 4, Other: 48 });
  const basics = new Set(["dreepy"]);
  const r = K.brickMeter(pile, { poffin: "starter" }, { hand: 7, basics });
  near(r.redraw, M.mulligan(60, 4, 7).p);
  near(r.p, M.allOf(60, [{ K: 4, min: 1 }, { K: 4, min: 1 }], 7) / (1 - r.redraw));
  near(K.brickMeter(pile, { dreepy: "starter" }, { hand: 7, basics }).p, 1, 1e-9, "the kept hand always has the Basic");
});

test("combo odds: A with B or C, searchers as extra copies, one card never fills two pieces", () => {
  const pile = pileOf({ A: 3, B: 3, C: 2, S: 3, Rest: 29 });
  const both = [{ any: ["a"] }, { any: ["b", "c"] }];
  near(K.comboOdds(pile, both, 5), M.allOf(40, [{ K: 3, min: 1 }, { K: 5, min: 1 }], 5));
  const via = [{ any: ["a"], via: ["s"] }, { any: ["b", "c"] }];
  near(K.comboOdds(pile, via, 5), M.allOf(40, [{ K: 6, min: 1 }, { K: 5, min: 1 }], 5));
  near(K.comboOdds(pile, K.withoutSearchers(via), 5), K.comboOdds(pile, both, 5));
  // A searcher for either piece: two of them make the combo, one doesn't. Checked against simulated hands.
  const shared = [{ any: ["a"], via: ["s"] }, { any: ["b"], via: ["s"] }];
  const sim = M.simulate(pile, [{ reqs: [{ keys: ["a", "s"], min: 1 }, { keys: ["b", "s"], min: 1 }] }], 5, 60000, 7);
  near(K.comboOdds(pile, shared, 5), sim.any, 0.01);
  near(K.comboOdds(pile, [{ any: ["a"], min: 2 }], 5), M.atLeast(40, 3, 5, 2));
  assert.equal(K.comboOdds(pile, [{ any: [] }], 5), 0);
  assert.deepEqual(plain(K.pieceCopies(pile, { any: ["a"], via: ["s", "a"] })), { own: 3, via: 3 });
});

test("maybe pile: swap one copy at a time; the old card takes its place in the pile when it's gone", () => {
  let list = [row(2, "Old"), row(3, "Keep")];
  let maybe = K.maybeAim(K.maybeAdd(K.maybeAdd([], row(1, "New")), row(1, "New")), "new", "old");
  assert.equal(maybe.length, 1, "a card is in the pile once");
  let r = K.maybeSwap(list, maybe, "new", C);
  assert.deepEqual(plain(r.list.map((c: any) => [c.qty, c.name])).sort(), [[1, "New"], [1, "Old"], [3, "Keep"]]);
  assert.equal(r.went, "Old");
  assert.equal(r.maybe.length, 1, "still there for the next copy");
  r = K.maybeSwap(r.list, r.maybe, "new", C);
  assert.deepEqual(plain(r.list.map((c: any) => [c.qty, c.name])).sort(), [[2, "New"], [3, "Keep"]]);
  assert.deepEqual(plain(r.maybe), [{ name: "Old", section: "main", out: "new" }], "and back again is one tap");
  const plainAdd = K.maybeSwap([row(3, "Keep")], [{ name: "New", section: "side" }], "new", C);
  assert.deepEqual(plain(plainAdd), { list: [row(3, "Keep"), { name: "New", qty: 1, section: "side" }], maybe: [], went: "" });
});

test("side deck grid: unused side cards, plans that don't add up, matchups without a plan", () => {
  const list = [row(3, "Pot of Prosperity"), row(2, "Luke Skywalker, Faithful Friend"), row(2, "Droll & Lock Bird", "side"), row(1, "Cosmic Cyclone", "side"), row(3, "Nibiru, the Primal Being", "side")];
  const plans = [{ opp: "Snake-Eye", cards_in: "2 Droll & Lock Bird, 1 cosmic", cards_out: "+3 Pot of Prosperity" }, { opp: "Labrynth", cards_in: "2 Cosmic Cyclone", cards_out: "1 Luke Skywalker, Faithful Friend; 1 Missing Card" }];
  const g = K.sideGrid(list, "yugioh", plans, { "snake-eye": 6, Labrynth: 2, Tenpai: 4, Runick: 1 });
  assert.deepEqual(plain(g.side.map((r: any) => [r.name, r.cells, r.used, r.share])), [["Droll & Lock Bird", [2, 0], 1, 0.75], ["Cosmic Cyclone", [1, 2], 2, 1], ["Nibiru, the Primal Being", [0, 0], 0, 0]]);
  assert.deepEqual(plain(g.unused), ["Nibiru, the Primal Being"]);
  assert.deepEqual(plain(g.cols[0].problems), []);
  assert.deepEqual(plain(g.cols[1].problems), ["Takes in 2 Cosmic Cyclone, but your side deck has 1.", "Missing Card isn't in your main deck."]);
  assert.deepEqual(plain(g.cols.map((c: any) => c.need)), [[], []]);
  assert.deepEqual(plain(g.unplanned), [{ opp: "Tenpai", faced: 4 }, { opp: "Runick", faced: 1 }]);
  assert.deepEqual(plain(K.sideGrid(list, "yugioh", [], {}).unused), [], "no plans yet: nothing to flag");
  assert.equal(K.planText(K.planCards("2x Droll & Lock Bird\n1 Luke Skywalker, Faithful Friend")), "2 Droll & Lock Bird, 1 Luke Skywalker, Faithful Friend");
  assert.equal(K.planSet(plans[0].cards_in, g.side, "cosmic cyclone", 0), "2 Droll & Lock Bird");
  assert.equal(K.planSet("2 Unknown", g.side, "cosmic cyclone", 1), "2 Unknown, 1 Cosmic Cyclone", "names it can't place stay");
});

test("side deck grid: what a plan still needs, by each game's rules", () => {
  const list = [row(3, "Pot of Prosperity"), { ...row(1, "Accesscode Talker"), section: "extra" }, row(2, "Droll & Lock Bird", "side"), row(1, "S:P Little Knight", "side")];
  const need = (game: string, cards_in: string, cards_out: string) => plain(K.sideGrid(list, game, [{ opp: "A", cards_in, cards_out }], {}, (c: any) => /Knight/.test(c.name)).cols[0].need);
  assert.deepEqual(need("yugioh", "2 Droll & Lock Bird", "1 Pot of Prosperity"), ["Take out 1 more"]);
  assert.deepEqual(need("yugioh", "1 Droll & Lock Bird", "3 Pot of Prosperity"), ["Bring in 2 more"]);
  assert.deepEqual(need("yugioh", "1 S:P Little Knight", "1 Pot of Prosperity"), ["Bring in 1 more for the main deck", "Take out 1 more from the extra deck"], "each deck keeps its own size");
  assert.deepEqual(need("yugioh", "1 S:P Little Knight", "1 Accesscode Talker"), []);
  assert.deepEqual(need("swu", "2 Droll & Lock Bird", ""), [], "a Star Wars deck may grow");
  assert.deepEqual(need("swu", "", "1 Pot of Prosperity"), ["Bring in 1 more"], "its sideboard may not");
});

test("side plans: one for both, or one each for going first and second", () => {
  const one = [{ opp: "Labrynth" }], two = [{ opp: "Labrynth" }, { opp: "labrynth (Going second)" }, { opp: "Yubel (going second)" }];
  const pick = (plans: any[], opp: string, went: string) => (L.planFor(plans, opp, went) || {}).opp || null;
  assert.deepEqual(["first", "second", ""].map((w) => pick(one, "labrynth ", w)), ["Labrynth", "Labrynth", "Labrynth"]);
  assert.deepEqual(["first", "second", ""].map((w) => pick(two, "LABRYNTH", w)), ["Labrynth", "labrynth (Going second)", "Labrynth"]);
  assert.deepEqual(["first", "second", ""].map((w) => pick(two, "Yubel", w)), [null, "Yubel (going second)", "Yubel (going second)"]);
  assert.equal(L.planTitle(two, two[0]), "Labrynth (going first)");
  assert.equal(L.planTitle(one, one[0]), "Labrynth");
});

const pokemon = C.index("pokemon", JSON.parse(readFileSync(join(root, "docs/data/cards-pokemon.json"), "utf8")).cards.map(C.ptcgCard));
const swu = C.index("swu", JSON.parse(readFileSync(join(root, "docs/data/cards-swu.json"), "utf8")).cards);
const poke = (qty: number, name: string, section: string, set?: string, number?: string) => ({ qty, name, section, set, number });

test("comparer: prints of one card match, main and side are apart", () => {
  const mine = [poke(3, "Drakloak", "pokemon", "TWM", "129"), poke(4, "Arven", "trainer", "SVI", "166"), poke(1, "Rare Candy", "trainer", "SVI", "191")];
  const theirs = [poke(4, "Drakloak", "pokemon", "PRE", "72"), poke(4, "Arven", "trainer", "OBF", "186"), poke(2, "Ultra Ball", "trainer", "SVI", "196")];
  const r = plain(K.compareLists(mine, theirs, "pokemon", pokemon.find));
  assert.deepEqual(r.rows.map((x: any) => [x.name, x.mine, x.theirs]), [["Drakloak", 3, 4], ["Ultra Ball", 0, 2], ["Rare Candy", 1, 0]]);
  assert.deepEqual(r.same.map((x: any) => x.name), ["Arven"]);
  assert.deepEqual(r.only, { mine: 1, theirs: 3 });
  near(r.alike, 0.7);
  const side = K.compareLists([row(2, "Droll"), row(1, "Droll", "side")], [row(3, "Droll")], "yugioh");
  assert.deepEqual(plain(side.rows.map((x: any) => [x.section, x.mine, x.theirs])), [["main", 2, 3], ["side", 1, 0]]);
});

test("balance: Pokémon kinds, stages and energy; Star Wars curve; Yu-Gi-Oh levels", () => {
  const rows = (b: any, title: string) => Object.fromEntries(b.charts.find((c: any) => c.title === title).rows.map((r: any) => [r.label, r.n]));
  const deck = [poke(4, "Dreepy", "pokemon", "PRE", "71"), poke(3, "Drakloak", "pokemon", "PRE", "72"), poke(3, "Dragapult ex", "pokemon", "TWM", "130"), poke(4, "Arven", "trainer", "SVI", "166"), poke(4, "Ultra Ball", "trainer", "SVI", "196"), poke(5, "Basic {P} Energy", "energy", "SVE", "5")];
  const b = K.balance(deck, "pokemon", pokemon.find);
  assert.equal(b.total, 23);
  assert.deepEqual(rows(b, "Card types"), { "Pokémon": 10, Items: 4, Supporters: 4, Tools: 0, Stadiums: 0, Energy: 5 });
  assert.deepEqual(rows(b, "Pokémon by stage"), { Basic: 4, "Stage 1": 3, "Stage 2": 3 });
  assert.deepEqual(rows(b, "Basic Energy by type"), { Psychic: 5 });
  assert.match(b.notes.join(" "), /No Basic Fire Energy/, "Phantom Dive costs Fire and Psychic");
  const y = (name: string, o: object) => ({ game: "yugioh", id: name, name, kind: "monster", subs: ["Effect"], extra: false, race: "Pyro", attribute: "FIRE", level: 1, atk: 0, def: 0, text: "", ...o });
  const cards: Record<string, any> = { Ash: y("Ash", {}), Boss: y("Boss", { level: 8 }), Spell: y("Spell", { kind: "spell", subs: ["Normal"] }) };
  const g = K.balance([row(3, "Ash"), row(1, "Boss"), row(3, "Spell"), row(1, "Mystery")], "yugioh", (c: any) => cards[c.name] || null);
  assert.deepEqual(rows(g, "Card types"), { Monsters: 4, Spells: 3, Traps: 0 });
  assert.deepEqual(plain(g.unknown), ["Mystery"]);
  assert.match(g.notes[0], /^1 monster is Level 5 or higher/);
  const s = K.balance([{ qty: 3, name: "2-1B Surgical Droid", set: "SOR", number: "059", section: "main" }], "swu", swu.find);
  assert.equal(rows(s, "Cards by cost")["1"], 3);
});

const ygo = (name: string, text: string, o: object = {}) => ({ game: "yugioh", id: name, name, kind: "monster", subs: ["Effect"], extra: false, race: "Pyro", attribute: "FIRE", level: 1, atk: 800, def: 1000, text, ...o });

test("synergy: Yu-Gi-Oh search texts", () => {
  const ash = ygo("Snake-Eye Ash", 'If this card is Normal or Special Summoned: You can add 1 Level 1 FIRE monster from your Deck to your hand. You can only use this effect of "Snake-Eye Ash" once per turn.');
  const boss = ygo("Snake-Eyes Flamberge Dragon", "", { level: 8, race: "Dragon" });
  const by = (text: string, target = ash) => S.searches(ygo("Searcher", text, { kind: "spell", subs: ["Normal"], race: "" }), target);
  assert.ok(S.searches(ash, ygo("Poplar", "")));
  assert.equal(S.searches(ash, boss), null, "Level 8");
  assert.equal(by("Add 1 Level 4 or lower Pyro monster from your Deck to your hand.").sure, true);
  assert.equal(by("Add 1 Level 4 or lower Pyro monster from your Deck to your hand.", boss), null);
  assert.ok(by('Add 1 "Snake-Eye" monster from your Deck to your hand.', boss), "a quoted part of the name");
  assert.equal(by('Add 1 "Snake-Eye" from your Deck to your hand.', boss), null, "a quoted name alone is that card");
  assert.equal(by('Add 1 "Snake-Eye" card from your Deck to your hand, except "Snake-Eye Ash".'), null);
  assert.equal(by("Add 1 Level 3 or 4 Fish monster from your Deck to your hand."), null, "both levels belong to one card");
  assert.ok(by("Special Summon 1 FIRE monster with 1500 or less ATK from your hand or Deck."));
  assert.equal(by("Add 1 monster from your Extra Deck to your hand."), null);
  assert.equal(by("Add 1 monster from your Deck to your hand with the same Attribute as that target.").sure, false, "a condition it can't check");
  assert.equal(by("Add 1 Spell/Trap from your Deck to your hand."), null);
  const mention = ygo("Branded", 'A card about "Fallen of Albaz".', { kind: "spell" });
  assert.ok(by('Add 1 "Fallen of Albaz", or 1 card that mentions it, from your Deck to your hand.', mention));
  assert.match(S.worksWith(mention, ygo("Fallen of Albaz", "")).why, /names Fallen of Albaz/);
});

test("synergy: Pokémon and Star Wars, on the real card lists", () => {
  const p = (name: string) => pokemon.find({ name });
  assert.ok(S.searches(p("Buddy-Buddy Poffin"), p("Dreepy")));
  assert.equal(S.searches(p("Buddy-Buddy Poffin"), p("Drakloak")), null, "not a Basic");
  assert.equal(S.searches(p("Poké Pad"), p("Dragapult ex")), null, "it has a Rule Box");
  assert.ok(S.searches(p("Poké Pad"), p("Drakloak")));
  assert.ok(S.searches(p("Arven"), p("Rare Candy")));
  assert.equal(S.searches(p("Arven"), p("Boss's Orders")), null);
  assert.match(S.worksWith(p("Drakloak"), p("Dreepy")).why, /evolves from/);
  const s = (name: string) => swu.find({ name });
  const droid = s("2-1B Surgical Droid");
  assert.ok(S.searches(s("Recruit"), droid));
  assert.ok(S.searches(s("Mon Mothma, Voice of the Rebellion"), s("Luke Skywalker, Jedi Knight")), "a Rebel card");
  assert.equal(S.searches(s("Mon Mothma, Voice of the Rebellion"), droid), null);
  const found = S.find(p("Dreepy"), pokemon.cards.filter((c: any) => c.std), (c: any) => (c.name === "Applin" ? 1 : 0));
  assert.equal(found.searchedBy[0].card.name, "Applin", "cards in your deck come first");
});
