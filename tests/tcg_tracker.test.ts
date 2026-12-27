// tcg_tracker: deck files, match results, the old testing sheet, and stats (logic.js); the deck builder's cards (catalog.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "./helpers/collection.ts";

const L = loadScripts(["docs/js/logic.js"]).tcgLogic;
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));

test("tracker: Bo3 closes at 2 wins, Bo1 at 1; the score is worked out", () => {
  const s = (games: string[], bo: number) => plain(L.matchState(games.map((result) => ({ result })), bo));
  assert.deepEqual([s(["win"], 1).done, s(["win"], 1).result, s(["win"], 1).score], [true, "win", "1-0"]);
  assert.equal(s(["win"], 3).done, false);
  assert.deepEqual([s(["win", "loss"], 3).done, s(["win", "loss", "win"], 3).result, s(["win", "loss", "win"], 3).score], [false, "win", "2-1"]);
  assert.deepEqual([s(["loss", "loss"], 3).done, s(["loss", "loss"], 3).result], [true, "loss"]);
  assert.deepEqual([s(["win", "draw", "loss"], 3).done, s(["win", "draw", "loss"], 3).result], [true, "draw"], "all three played, level: a draw");
  // Who goes first: game 1 from the roll; then the loser of the last game goes first.
  assert.equal(L.nextWent([], "won", "second"), "second");
  assert.equal(L.nextWent([], "lost", ""), "second");
  assert.equal(L.nextWent([{ result: "loss", went: "first" }], "won", "first"), "first");
  assert.equal(L.nextWent([{ result: "win", went: "first" }], "won", "first"), "second");
});

test("tracker: the sample row of the old sheet gives a Win 2-1 match: 1st-Win, 2nd-Lose, 1st-Win", () => {
  const row = { "Game no.": "1", "Deck variation": "Deck List A", Date: "23/01/25", Opponent: "Deck", "Win/Loss": "Win", "Match Record": "Win 2-1", "Die Roll": "Win",
    "G1 Notes": "1st                                                       Win", "G2 Notes": "2nd                                                 Lose", "G3 Notes": "1st                                                 Win" };
  const m = plain(L.sheetRow(row));
  assert.deepEqual([m.day, m.version, m.opp, m.roll, m.chose, m.bestOf, m.result, m.score, m.flag], ["2025-01-23", "Deck List A", "Deck", "won", "first", 3, "win", "2-1", ""]);
  assert.deepEqual(m.games.map((g: { went: string; result: string }) => `${g.went}-${g.result}`), ["first-win", "second-loss", "first-win"]);
  assert.equal(L.sheetRow({ "Game no.": "2", "Deck variation": "", Date: "" }), null, "an empty numbered row is skipped");
  const bad = plain(L.sheetRow(Object.assign({}, row, { "G3 Notes": "1st Lose" })));
  assert.match(bad.flag, /don't add up/, "games that don't match the record are flagged");
  assert.equal(L.sheetDate("45678"), "2025-01-21", "an Excel day number");
  assert.deepEqual(plain(L.sheetGame("2nd  Lose  bricked hard")), { went: "second", result: "loss", note: "bricked hard" });
});

test("tracker: .ydk files round-trip; Pokémon TCG Live text round-trips; diffs", () => {
  const ydk = "#created by YGOPRODeck\n#main\n14558127\n14558127\n14558127\n23434538\n#extra\n86066372\n!side\n97268402\n97268402\n";
  const p = plain(L.parseYdk(ydk));
  assert.deepEqual(p.list.map((c: { qty: number; passcode: number; section: string }) => [c.qty, c.passcode, c.section]), [[3, 14558127, "main"], [1, 23434538, "main"], [1, 86066372, "extra"], [2, 97268402, "side"]]);
  assert.deepEqual(plain(L.parseYdk(L.toYdk(p.list)).list), p.list, "export then import gives the same deck");
  assert.equal(L.parseAny(ydk, "yugioh").format, "ydk");

  const ptcgl = "Pokémon: 3\n2 Dragapult ex TWM 130\n1 Drakloak TWM 129\n\nTrainer: 4\n4 Arven SVI 166\n\nEnergy: 2\n2 Basic {P} Energy SVE 5\n\nTotal Cards: 9\n";
  const t = plain(L.parseText(ptcgl, "pokemon"));
  assert.deepEqual(t.list.map((c: { qty: number; name: string; set: string; number: string; section: string }) => [c.qty, c.name, c.set, c.number, c.section]),
    [[2, "Dragapult ex", "TWM", "130", "pokemon"], [1, "Drakloak", "TWM", "129", "pokemon"], [4, "Arven", "SVI", "166", "trainer"], [2, "Basic {P} Energy", "SVE", "5", "energy"]]);
  assert.deepEqual(plain(L.parseText(L.toPtcgl(t.list), "pokemon").list), t.list, "TCG Live export then import gives the same deck");
  const odd = plain(L.parseText("1 Charizard 30C CC2\n1 Pikachu SVP 027", "pokemon")).list;
  assert.deepEqual(odd.map((c: { name: string; set: string; number: string }) => [c.name, c.set, c.number]), [["Charizard", "30C", "CC2"], ["Pikachu", "SVP", "27"]], "set codes may start with a digit");
  const ygoText = plain(L.parseText("Main Deck:\n3 Ash Blossom & Joyous Spring\nExtra Deck:\n1 Accesscode Talker", "yugioh"));
  assert.deepEqual(ygoText.list.map((c: { section: string; name: string }) => `${c.section}:${c.name}`), ["main:Ash Blossom & Joyous Spring", "extra:Accesscode Talker"]);

  const d = plain(L.diff([{ qty: 3, name: "Arven", set: "SVI", number: "166" }, { qty: 1, name: "Iono", set: "PAL", number: "185" }], [{ qty: 4, name: "Arven", set: "SVI", number: "166" }]));
  assert.deepEqual(d.map((x: { name: string; from: number; to: number }) => [x.name, x.from, x.to]), [["Arven", 3, 4], ["Iono", 1, 0]]);
});

test("tracker: legality — sizes and copy limits", () => {
  const main = Array.from({ length: 13 }, (_, i) => ({ qty: 3, name: `C${i}`, section: "main", passcode: 1000 + i })).concat([{ qty: 1, name: "Pot", section: "main", passcode: 99 }]);
  assert.deepEqual(plain(L.legality(main, "yugioh")), []);
  assert.ok(L.FORMATS.yugioh.includes("HAT"));
  assert.match(L.legality([{ qty: 4, name: "Ash", section: "main", passcode: 5 }], "yugioh").join(" "), /needs 40 to 60.*at most 3/);
  const poke = [{ qty: 4, name: "Arven", section: "trainer" }, { qty: 52, name: "Basic {P} Energy", section: "energy" }, { qty: 4, name: "Dragapult ex", section: "pokemon" }];
  assert.deepEqual(plain(L.legality(poke, "pokemon")), [], "basic energy has no limit");
  assert.match(L.legality([{ qty: 5, name: "Arven", section: "trainer" }], "pokemon").join(" "), /5 cards.*5 copies of arven/);
});

test("tracker: stats — win rates, first/second, game 1 vs 2-3, die roll, matchups with a minimum, tags, trend", () => {
  const matches = [
    { id: 1, day: "2025-01-01", opp: "Snake-Eye", result: "win", best_of: 3, roll: "won", chose: "first", tags: "close game" },
    { id: 2, day: "2025-01-02", opp: "Snake-Eye", result: "loss", best_of: 3, roll: "lost", chose: "", tags: "" },
    { id: 3, day: "2025-01-03", opp: "Yubel", result: "win", best_of: 1, roll: "won", chose: "second", tags: "" },
    { id: 4, day: "2025-01-04", opp: "Yubel", result: "", best_of: 3, roll: "", chose: "", tags: "" },
  ];
  const games = [
    { match_id: 1, n: 1, went: "first", result: "win", tags: "" }, { match_id: 1, n: 2, went: "second", result: "loss", tags: "bricked" }, { match_id: 1, n: 3, went: "first", result: "win", tags: "" },
    { match_id: 2, n: 1, went: "second", result: "loss", tags: "" }, { match_id: 2, n: 2, went: "first", result: "loss", tags: "" },
    { match_id: 3, n: 1, went: "second", result: "win", tags: "" },
    { match_id: 4, n: 1, went: "first", result: "win", tags: "" },
  ];
  const s = plain(L.summary(matches, games));
  assert.deepEqual([s.matches.w, s.matches.n, s.matches.pct], [2, 3, 66.7], "unfinished match left out");
  assert.deepEqual([s.games.w, s.games.n], [3, 6]);
  assert.deepEqual([s.first.w, s.first.n, s.second.w, s.second.n], [2, 3, 1, 3]);
  assert.deepEqual([s.game1.w, s.game1.n, s.game23.w, s.game23.n], [1, 2, 1, 3], "Bo3 only");
  assert.deepEqual([s.rollWon.pct, s.rollLost.pct, s.choseFirst.pct], [100, 0, 50]);
  const mu = plain(L.matchups(matches, games, 2));
  assert.deepEqual(mu.map((r: { opp: string; hidden: boolean }) => [r.opp, r.hidden]), [["Snake-Eye", false], ["Yubel", true]], "under the minimum: hidden");
  assert.deepEqual(plain(L.matchups(matches, games, 5)).map((r: { opp: string; hidden: boolean }) => r.hidden), [false, true], "the minimum counts games: Snake-Eye has 5");

  // Which version change helped: v2 (+1 Droll) against v1.
  const versions = [
    { id: 10, deck_id: 1, label: "v1", list: JSON.stringify([{ qty: 3, name: "Ash", section: "main" }]), change_note: "" },
    { id: 11, deck_id: 1, label: "v2", list: JSON.stringify([{ qty: 3, name: "Ash", section: "main" }, { qty: 1, name: "Droll", section: "main" }]), change_note: "more hand traps" },
  ];
  const vm = [Object.assign({}, matches[1], { version_id: 10 }), Object.assign({}, matches[0], { version_id: 11 }), Object.assign({}, matches[2], { version_id: 11 })];
  const steps = plain(L.versionSteps(vm, games, versions));
  assert.deepEqual(steps.map((s: { label: string; prev: string; matchDelta: number | null }) => [s.label, s.prev, s.matchDelta]), [["v1", "", null], ["v2", "v1", 100]]);
  assert.deepEqual([steps[1].note, steps[1].changes], ["more hand traps", ["+1 Droll"]]);
  assert.ok(L.DEFAULT_TAGS.includes("opened hand traps"));

  const tags = plain(L.tagStats(matches, games));
  assert.deepEqual(tags.map((t: { tag: string; count: number }) => [t.tag, t.count]).sort(), [["bricked", 1], ["close game", 1]]);
  assert.deepEqual(plain(L.trend(matches, 2)).map((p: { pct: number }) => p.pct), [100, 50, 50]);
});

test("tracker: Star Wars Unlimited lists — swudb.com JSON round trip, text forms, legality per format", () => {
  assert.equal(L.GAMES.swu, "Star Wars Unlimited");
  assert.deepEqual(plain(L.SECTIONS.swu), ["leader", "base", "main", "side"]);
  const json = JSON.stringify({ metadata: { name: "Vader" }, leader: { id: "SOR_010", count: 1 }, base: { id: "SOR_029", count: 1 },
    deck: [{ id: "SOR_087", count: 3 }, { id: "SHD_123", count: 2 }, { id: "bad" }], sideboard: [{ id: "TWI_5", count: 1 }] });
  const p = L.parseAny(json, "swu");
  assert.equal(p.format, "json");
  assert.deepEqual(plain(p.list.map((c: { qty: number; section: string; set: string; number: string }) => `${c.qty} ${c.section} ${c.set} ${c.number}`)),
    ["1 leader SOR 010", "1 base SOR 029", "3 main SOR 087", "2 main SHD 123", "1 side TWI 005"]);
  assert.equal(p.bad.length, 1);
  const back = JSON.parse(L.toSwuJson(p.list, "Vader"));
  assert.deepEqual([back.leader.id, back.base.id, back.deck[0], back.sideboard[0].id], ["SOR_010", "SOR_029", { id: "SOR_087", count: 3 }, "TWI_005"]);
  const t = L.parseAny("Leader\n1 Darth Vader, Dark Lord of the Sith\nBase\n1 SOR 029\nDeck\n3 SOR_087\n2 | Admiral Piett | Commanding the Armada\nSideboard\n1 Vader's Lightsaber", "swu");
  assert.equal(t.format, "text");
  assert.deepEqual(plain(t.list.map((c: { qty: number; section: string; name: string; set?: string; number?: string }) => [c.qty, c.section, c.name, c.set || "", c.number || ""])), [
    [1, "leader", "Darth Vader, Dark Lord of the Sith", "", ""], [1, "base", "", "SOR", "029"], [3, "main", "", "SOR", "087"],
    [2, "main", "Admiral Piett, Commanding the Armada", "", ""], [1, "side", "Vader's Lightsaber", "", ""]]);
  // Premier: 1 leader, 1 base, 50+, sideboard up to 10, 3 copies by name across prints.
  const deck = (n: number, extra: object[] = []) => [{ qty: 1, name: "L", section: "leader" }, { qty: 1, name: "B", section: "base" },
    ...Array.from({ length: n }, (_, i) => ({ qty: 1, name: `Card ${i}`, section: "main" })), ...extra];
  assert.deepEqual(plain(L.legality(deck(50), "swu", "Premier")), []);
  assert.match(L.legality(deck(49), "swu", "Premier").join(" "), /at least 50/);
  assert.match(L.legality(deck(50, [{ qty: 3, name: "Card 1", section: "side", set: "SOR", number: "001" }]), "swu", "Premier").join(" "), /4 copies of Card 1; at most 3/);
  assert.match(L.legality(deck(80), "swu", "Twin Suns").join(" "), /1 leader; it needs 2/);
  assert.deepEqual(plain(L.legality([{ qty: 1, name: "L2", section: "leader" }, ...deck(80)], "swu", "Twin Suns")), []);
  assert.match(L.legality([{ qty: 1, name: "L2", section: "leader" }, ...deck(80, [{ qty: 2, name: "X", section: "main" }])], "swu", "Twin Suns").join(" "), /2 copies of X; at most 1/);
  assert.deepEqual(plain(L.legality(deck(30, [{ qty: 5, name: "Card 2", section: "main" }]), "swu", "Sealed")), [], "limited: no copy limit");
});

test("tracker tools: draw odds, combos, turns, mulligans, prizes", () => {
  const M = loadScripts(["docs/js/tools.js"]).tcgTools;
  const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
  near(M.atLeast(40, 3, 5, 1), 0.3376, 1e-4); // a 3-of in a 40-card deck, 5-card hand
  near(M.atLeast(60, 4, 7, 1), 0.3995, 1e-4); // a 4-of in 60, 7-card hand
  near(M.atLeast(40, 3, 5, 0), 1);
  near(M.allOf(40, [{ K: 3, min: 1 }, { K: 3, min: 1 }], 5), 0.0980, 1e-4);
  near(M.allOf(40, [{ K: 9, min: 1 }], 5), M.atLeast(40, 9, 5, 1), 1e-12);
  // The simulator agrees with the exact answer, and one card never fills two needs of a combo.
  const s = M.simulate([{ key: "a", qty: 3 }, { key: "b", qty: 3 }, { key: "x", qty: 34 }], [{ reqs: [{ keys: ["a"], min: 1 }, { keys: ["b"], min: 1 }] }], 5, 100000, 7);
  near(s.any, 0.098, 0.006);
  assert.equal(M.meets(["a"], { reqs: [{ keys: ["a", "b"], min: 1 }, { keys: ["a"], min: 1 }] }), false);
  assert.equal(M.meets(["a", "b"], { reqs: [{ keys: ["a", "b"], min: 1 }, { keys: ["a"], min: 1 }] }), true);
  // Cards seen on your first turn.
  assert.deepEqual([M.seen(M.RULES.yugioh, 1, true), M.seen(M.RULES.yugioh, 1, false), M.seen(M.RULES.pokemon, 2, true), M.seen(M.RULES.swu, 3, true)], [5, 6, 9, 10]);
  near(M.mulligan(60, 10, 7).p, 0.2586, 1e-4);
  near(M.prized(60, 1, 6).any, 0.1);
  assert.equal(M.copiesFor(40, 5, 0.8, 40), 11);
});

test("tracker tools: SWU aspect penalties and win-rate statistics", () => {
  const M = loadScripts(["docs/js/tools.js"]).tcgTools;
  assert.deepEqual([...M.missingAspects(["Vigilance", "Vigilance", "Villainy"], ["Vigilance", "Villainy", "Command"])], ["Vigilance"]);
  const r = M.swuCurve([{ qty: 3, name: "A", cost: "2", type: "Unit", aspects: ["Command"], arenas: ["Ground"] }, { qty: 2, name: "B", cost: "9", type: "Event", aspects: ["Heroism"] }], ["Command", "Villainy"]);
  assert.deepEqual([r.curve[2], r.curve[7], r.arenas.Ground, r.off.length, r.off[0].penalty], [3, 2, 3, 1, 2]);
  const w = M.wilson(6, 10);
  assert.ok(w[0] > 0.31 && w[0] < 0.32 && w[1] > 0.83 && w[1] < 0.84);
  assert.ok(Math.abs(M.compare(30, 50, 20, 50).p - 0.0455) < 1e-3);
  assert.equal(M.matchesNeeded(0.05), 385);
  assert.ok(Math.abs(M.bo3(0.6) - 0.648) < 1e-9);
  assert.ok(Math.abs(M.records(4, 0.5).reduce((a: number, x: { p: number }) => a + x.p, 0) - 1) < 1e-9);
});

test("tracker proxies: picture addresses, sheets of 9, missing copies, the page", () => {
  const w = loadScripts(["docs/js/logic.js", "docs/js/proxies.js"]);
  const urls = (g: string, c: unknown) => plain(w.tcgPics.urlsOf(g, c));
  assert.match(urls("pokemon", { set: "TWM", number: "25" })[0], /tpci\/TWM\/TWM_025_R_EN_LG\.png$/);
  assert.match(urls("pokemon", { set: "PR-SV", number: "149" })[0], /\/SVP\/SVP_149_/);
  assert.match(urls("pokemon", { set: "CRZ", number: "GG44" })[0], /CRZ_GG44_/);
  assert.deepEqual(urls("yugioh", { passcode: 14558127 }), ["https://images.ygoprodeck.com/images/cards/14558127.jpg"]);
  assert.deepEqual(urls("yugioh", { name: "No passcode" }), []);
  assert.deepEqual(urls("swu", { set: "SOR", number: "10", section: "leader" }).map((u: string) => u.split("/").pop()), ["010.png", "010-b.png"]);
  assert.deepEqual(urls("swu", { set: "SOR", number: "087F", section: "main" }).map((u: string) => u.split("/").pop()), ["087.png"]);
  assert.deepEqual(plain(w.tcgProxies.sheets(Array(20).fill(0))).map((s: number[]) => s.length), [9, 9, 2]);
  // 3 owned cover the main deck's 2 and one of the side deck's 2; the other card is not owned.
  const own = [{ card: { qty: 2, name: "Ash", passcode: 1 }, any: 3 }, { card: { qty: 2, name: "Ash", passcode: 1 }, any: 3 }, { card: { qty: 1, name: "Bob" }, any: 0 }];
  assert.deepEqual(plain(w.tcgLogic.shortfall(own)), [0, 1, 1]);
  // Deck check: the deck box first, then the fewest places; no copy is used twice.
  const ash = { card: { qty: 2, name: "Ash", passcode: 1 }, places: [{ where: "Binder p.3", n: 1, deck: false }, { where: "Box", n: 1, deck: false }, { where: "My deck", n: 1, deck: true }] };
  assert.deepEqual(plain(w.tcgLogic.packing([ash, ash, { card: { qty: 1, name: "Bob" }, places: [] }])), {
    total: 5, ready: 1, toFetch: 2, short: 2, missing: [{ qty: 1, name: "Ash" }, { qty: 1, name: "Bob" }],
    fetch: [{ where: "Binder p.3", cards: [{ qty: 1, name: "Ash" }] }, { where: "Box", cards: [{ qty: 1, name: "Ash" }] }],
  });
  const html = w.tcgProxies.page("T", "swu", [{ pic: 0, name: "A" }, { pic: 0, name: "A" }, { pic: null, name: "<B>", code: "" }], ["data:image/jpeg;base64,QUJD"]);
  assert.equal(html.split("QUJD").length, 2); // the picture is stored once for both copies
  assert.equal(html.split("data-p=").length, 3);
  assert.ok(html.includes("&lt;B&gt;"));
});

// ---- the deck builder (catalog.js) ----
const builder = () => loadScripts(["docs/js/logic.js", "docs/js/catalog.js"]).tcgCards;
const ygoRow = (o: object) => ({ id: 1, name: "X", type: "Effect Monster", frameType: "effect", desc: "", race: "Dragon", card_images: [], misc_info: [{ formats: ["TCG"], tcg_date: "2026-01-01" }], ...o });

test("builder: Yu-Gi-Oh cards, filters and where a card goes", () => {
  const C = builder();
  const barrage = C.ygoCard(ygoRow({ id: 10, name: "Rokket Barrage", typeline: ["Dragon", "Effect"], attribute: "DARK", level: 5, atk: 1500, def: 1600, desc: "Special Summon this card." }));
  const link = C.ygoCard(ygoRow({ id: 11, name: "Borrelsword Dragon", type: "Link Monster", frameType: "link", attribute: "DARK", linkval: 4, atk: 3000, card_images: [{ id: 11 }, { id: 12 }] }));
  const spell = C.ygoCard(ygoRow({ id: 13, name: "Quick Launch", type: "Spell Card", frameType: "spell", race: "Quick-Play", misc_info: [{ formats: ["TCG", "Edison"], tcg_date: "2014-08-13" }] }));
  const odd = C.ygoCard(ygoRow({ id: 14, name: "Odd", atk: -1, def: 0, level: 1 }));
  assert.equal(C.ygoCard(ygoRow({ type: "Token", frameType: "token" })), null);
  const all = [barrage, link, spell, odd];
  const names = (f: object, format = "Advanced (TCG)") => plain(C.filterCards(all, f, format)).map((c: { name: string }) => c.name);
  assert.deepEqual(names({ name: "dragon bor" }), ["Borrelsword Dragon"], "words in any order");
  assert.deepEqual(names({ card: "spell", sub: "Quick-Play" }), ["Quick Launch"]);
  assert.deepEqual(names({ sub: "Link" }), ["Borrelsword Dragon"]);
  assert.deepEqual(names({ atkMin: "0", atkMax: "1500" }), ["Rokket Barrage"], "a ? ATK and spells are not in a range");
  assert.deepEqual(names({ text: "special summon", levelMin: 5 }), ["Rokket Barrage"]);
  assert.deepEqual([names({ legal: true }, "Edison"), names({ legal: true }, "HAT")], [["Quick Launch"], ["Quick Launch"]]);
  assert.deepEqual(names({ order: "atk" })[0], "Borrelsword Dragon");
  assert.deepEqual([C.sectionFor(link, "main"), C.sectionFor(link, "side"), C.sectionFor(barrage, "extra")], ["extra", "side", "main"]);
  assert.deepEqual(plain(C.facts(barrage)), ["Level 5 · DARK · Dragon / Effect", "ATK 1500 · DEF 1600"]);
  assert.match(C.facts(odd)[1], /ATK \? · DEF 0/);
  const { find } = C.index("yugioh", all);
  assert.equal(find({ passcode: 12 }).name, "Borrelsword Dragon", "an alternate art is the same card");
  const list = [{ qty: 1, name: "Quick Launch", passcode: 13, section: "main" }, { qty: 2, name: "Rokket Barrage", passcode: 10, section: "main" }, { qty: 1, name: "Borrelsword Dragon", passcode: 12, section: "extra" }];
  assert.deepEqual(plain(C.tally(list, "yugioh", find)).map((t: { n: number }) => t.n), [3, 2, 1, 0], "the extra deck isn't counted");
  assert.deepEqual(plain(C.sortList(list, "yugioh", "type", find)).map((e: { name: string }) => e.name), ["Rokket Barrage", "Quick Launch", "Borrelsword Dragon"]);
});

test("builder: adding, moving, reordering and removing copies", () => {
  const C = builder();
  const a = { name: "A", passcode: 1 }, b = { name: "B", passcode: 2 };
  const show = (l: unknown) => plain(l).map((e: { qty: number; name: string; section: string }) => `${e.qty}${e.name}:${e.section}`);
  const l0: unknown[] = [];
  const l1 = C.add(C.add(C.add(l0, a, "main"), a, "main"), b, "main");
  assert.deepEqual([show(l1), l0.length], [["2A:main", "1B:main"], 0], "the old list is left alone, for Undo");
  assert.deepEqual(show(C.move(l1, a, "main", "side")), ["1A:main", "1B:main", "1A:side"]);
  const main = ["main"];
  const split = C.place(l1, a, "main", main, 1, 0); // past the other A: the list is the same
  assert.deepEqual(show(split), ["2A:main", "1B:main"]);
  const apart = C.place(l1, a, "main", main, 2, 0);
  assert.deepEqual(show(apart), ["1A:main", "1B:main", "1A:main"], "one copy moves, not all of them");
  assert.deepEqual(show(C.place(apart, a, "main", main, 0, 2)), ["2A:main", "1B:main"], "and joins the others again");
  assert.deepEqual(show(C.place(l1, b, "main", main, 1)), ["1A:main", "1B:main", "1A:main", "1B:main"], "a new card lands where it's dropped");
  assert.deepEqual(show(C.place(l1, a, "side", ["side"], 0, 1)), ["1A:main", "1B:main", "1A:side"]);
  assert.deepEqual([show(C.removeAt(apart, 2)), show(C.remove(apart, a, "main", true))], [["1A:main", "1B:main"], ["1B:main"]]);
  assert.deepEqual(show(loadScripts(["docs/js/logic.js"]).tcgLogic.merge(apart)), ["2A:main", "1B:main"], "exports and hands see one row per card");
  const mixed = C.place([{ ...a, qty: 1, section: "pokemon" }, { ...b, qty: 1, section: "energy" }], a, "pokemon", ["pokemon", "trainer", "energy"], 1, 0);
  assert.deepEqual(show(mixed), ["1B:energy", "1A:pokemon"], "a Pokémon deck is one row of cards");
  assert.deepEqual([show(C.remove(l1, a, "main")), show(C.remove(l1, a, "main", true))], [["1A:main", "1B:main"], ["1B:main"]]);
  assert.equal(C.copiesOf(C.move(l1, a, "main", "side"), a), 2, "main and side together");
  let s = C.add(C.add([], { name: "L1" }, "leader", 2), { name: "L2" }, "leader", 2);
  s = C.add(C.add(C.add(s, { name: "L3" }, "leader", 2), { name: "B1" }, "base"), { name: "B2" }, "base");
  assert.deepEqual(show(s), ["1L1:leader", "1L3:leader", "1B2:base"], "a leader too many and a second base replace the last one");
  assert.deepEqual([C.maxCopies("yugioh", "", a), C.maxCopies("pokemon", "", { name: "Psychic Energy" }), C.maxCopies("pokemon", "", { name: "Arven" }), C.maxCopies("swu", "Twin Suns", a), C.maxCopies("swu", "Premier", a), C.maxCopies("swu", "Premier", a, { text: "A deck can have up to 15 copies of this card." }), C.maxCopies("swu", "Draft", a)], [3, Infinity, 4, 1, 3, 15, Infinity]);
});

test("builder: Star Wars cards, one per name, and aspects without a penalty", () => {
  const C = builder();
  const row = (o: object) => ({ Set: "SOR", Number: "087", Name: "Darth Vader", Subtitle: "Commanding the First Legion", Type: "Unit", Aspects: ["Command", "Villainy"], Traits: ["SITH"], Arenas: ["Ground"], Cost: "7", Power: "5", HP: "7", FrontText: "AMBUSH", VariantType: "Normal", ...o });
  const cards = C.swuCards([row({}), row({ Set: "JTL", Number: "9" }), row({ Number: "351", VariantType: "Hyperspace" }), row({ Name: "Clone", Subtitle: "", Type: "Token Unit" }), row({ Name: "Double", Subtitle: "", Aspects: ["Command", "Command"], Cost: "2" })]);
  assert.deepEqual(plain(cards).map((c: { name: string; prints: string[] }) => [c.name, c.prints]), [["Darth Vader, Commanding the First Legion", ["SOR 087", "JTL 009"]], ["Double", ["SOR 087"]]]);
  const mine = (icons: string[]) => plain(C.filterCards(cards, { mine: true }, "Premier", icons)).length;
  assert.deepEqual([mine(["Command", "Villainy"]), mine(["Command", "Villainy", "Command"]), mine(["Cunning"])], [1, 2, 0], "two of an icon need two");
  const three = C.swuCards([row({}), row({ Name: "Three", Aspects: ["Command", "Cunning", "Villainy"] }), row({ Name: "Double", Aspects: ["Command", "Command"] })]);
  const having = (...a: string[]) => plain(C.filterCards(three, { aspect: a[0], aspect2: a[1], aspect3: a[2] }, "Premier")).map((c: { name: string }) => c.name.split(",")[0]).sort();
  assert.deepEqual([having("Command", "Villainy"), having("Villainy", "Command", "Cunning"), having("", "", "Cunning"), having("Command", "", "Command"), having("Command", "Command", "Command"), having().length], [["Darth Vader", "Three"], ["Three"], ["Three"], ["Double"], [], 3]);
  assert.equal(plain(C.filterCards(cards, { trait: "sit", costMin: 5, set: "JTL" }, "Premier")).length, 1);
  const P = loadScripts(["docs/js/logic.js", "docs/js/proxies.js"]).tcgPics;
  assert.deepEqual(["TS26", "IBH", "SOR"].map((set) => P.urlsOf("swu", { set, number: "039", section: "main" })[0].split("cards/")[1]), ["TS26/39.png", "IBH/39.png", "SOR/039.png"]);
});

test("builder: Pokémon search in the kept list, and finding a print", () => {
  const C = builder();
  const row = (o: object) => C.ptcgCard({ name: "Dragapult ex", set: "ASC", number: "160", kind: "pokemon", sub: "Stage 2", types: "N", hp: 320, rc: 1, from: "Drakloak", mech: ["ex"], rarity: "Double rare", text: "Phantom Dive 200", std: true, date: "2026-01-30", prints: ["TWM 130", "ASC 160"], ...o });
  const all = [row({}), row({ name: "Nest Ball", set: "SVI", number: "181", kind: "trainer", sub: "Item", types: "", hp: null, rc: null, from: "", mech: [], std: false, prints: ["SVI 181", "SVP 7"], text: "Bench" })];
  const names = (f: object, format = "Standard") => plain(C.filterCards(all, { order: "set", ...f }, format)).map((c: { name: string }) => c.name);
  assert.deepEqual([names({ name: "ex drag" }), names({ card: "item" }), names({ stage: "stage2", hpMin: 300 }), names({ set: "twm" })], [["Dragapult ex"], ["Nest Ball"], ["Dragapult ex"], ["Dragapult ex"]]);
  assert.deepEqual([names({ legal: true }), names({ legal: true }, "GLC"), names({ legal: true }, "Expanded").length], [["Dragapult ex"], ["Nest Ball"], 2]);
  const { find } = C.index("pokemon", all);
  assert.equal(find({ name: "x", set: "TWM", number: "130" }).name, "Dragapult ex", "an older print is the same card");
  assert.equal(find({ set: "PR-SV", number: "007" }).name, "Nest Ball", "TCG Live names promos its own way");
  assert.equal(find({ name: "Dragapult ex", set: "ZZZ", number: "1" }), null, "an unknown print isn't guessed from its name");
  assert.deepEqual(plain(C.facts(all[0])), ["Stage 2 · Dragon · HP 320", "Evolves from Drakloak"]);
});

test("Star Wars: swudb numbers TS26 without leading zeros", () => {
  const list = [{ qty: 1, name: "a", section: "main", set: "TS26", number: "039" }, { qty: 1, name: "b", section: "main", set: "SOR", number: "039" }];
  const json = L.toSwuJson(list, "x");
  assert.deepEqual(JSON.parse(json).deck.map((c: { id: string }) => c.id), ["TS26_39", "SOR_039"]);
  assert.deepEqual(plain(L.parseSwuJson(json).list).map((c: { number: string }) => c.number), ["039", "039"], "and reads them back");
});
