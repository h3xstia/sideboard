// Tournament results: other sites' answers → kept events (scripts/meta-lib.mjs), and what the Meta page says about them (meta-math.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Lib from "../scripts/meta-lib.mjs";
import { loadScripts } from "./helpers/collection.ts";

const { tcgMetaMath: M } = loadScripts(["docs/js/logic.js", "docs/js/meta-math.js"]) as any;
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("weeks start on Mondays and end with this one", () => {
  assert.equal(Lib.weekOf("2026-12-26"), "2026-12-21");
  assert.equal(Lib.weekOf("2026-12-21"), "2026-12-21");
  assert.equal(Lib.weekOf("2026-12-27"), "2026-12-21");
  const w = Lib.weeksUntil("2026-12-26");
  assert.equal(w.length, Lib.WEEKS);
  assert.equal(w.at(-1), "2026-12-21");
  assert.equal(w[0], "2026-10-19");
});

const player = (placing: number, deck: string, wins: number, losses: number) => ({ name: "Someone", player: "someone", country: "AU", placing, deck: { id: deck, name: deck.toUpperCase() }, record: { wins, losses, ties: 1 },
  decklist: { pokemon: [{ count: 4, set: "TWM", number: "128", name: "Dreepy" }], trainer: [{ count: 60 - 4, set: "MEG", number: "119", name: "Lillie's Determination" }], energy: [] } });

test("Limitless: decks are counted, the top 8 keep their lists, and players' names are dropped", () => {
  const e = Lib.limitlessEvent({ id: "x1", name: " Cup ", date: "2026-12-22T11:00:00Z", players: 10 }, "Standard", Array.from({ length: 10 }, (_, i) => player(i + 1, i < 6 ? "a" : "b", 9 - i, i)))!;
  assert.deepEqual(e.decks.a, ["A", 6, 39, 15, 6, 6]);
  assert.deepEqual(e.decks.b.slice(1, 2).concat(e.decks.b[5]), [4, 2]);
  assert.equal(e.lists.length, 8);
  assert.deepEqual(e.lists[0].cards[0], [4, "pokemon", "TWM 128"]);
  assert.ok(!/someone/i.test(JSON.stringify(e)));
  assert.equal(Lib.limitlessEvent({ id: "x2", name: "", date: "2026-12-22", players: 2 }, "Standard", [{ placing: 1, record: {} }, { placing: 2, record: {} }]), null, "no lists, no event");
});

test("Star Wars: a deck is its leader and base, and cards are found despite other spelling", () => {
  assert.equal(Lib.swuDeck("Darth Vader | Dark Lord", "Kachirho", "Generic30HP", "Aggression").on, "Red");
  assert.equal(Lib.swuDeck("Darth Vader | Dark Lord", "x", "Splash27HP", "Command").on, "Green splash");
  assert.equal(Lib.swuDeck("Darth Vader | Dark Lord", "x", "Force28HP", "Cunning").on, "Yellow Force");
  assert.equal(Lib.swuDeck("Darth Vader | Dark Lord", "Data Vault", "Data Vault", "Command").on, "Data Vault");
  const find = Lib.swuFinder([{ name: "K-2SO, Evacuate", kind: "unit" }, { name: "Kachirho, Kashyyyk", kind: "base" }, { name: "Jar Jar Binks, Mesa Propose Something", kind: "unit" }] as any);
  assert.equal(find("K-2SO | Evacuate")!.name, "K-2SO, Evacuate");
  assert.equal(find("Kachirho")!.name, "Kachirho, Kashyyyk");
  assert.equal(find("Jar Jar Binks | Mesa Propose…")!.name, "Jar Jar Binks, Mesa Propose Something");
  assert.equal(find("Nobody"), null);
});

test("TopDeck.gg: sections and passcodes; an event with no deck names is left out", () => {
  const e = Lib.topdeckEvent({ TID: "t", tournamentName: "Locals", startDate: 1797638400, standings: [{ archetype: "Snake-Eye", wins: 4, losses: 1, draws: 0, deckObj: { "Main Deck": { "Ash Blossom & Joyous Spring": { id: "14558127", count: 3 } }, "Side Deck": { Mystery: { count: 2 } } } }] }, "Edison")!;
  assert.deepEqual(e.lists[0].cards, [[3, "main", "14558127"], [2, "side", "? Mystery"]]);
  assert.equal(e.decks["snake-eye"][1], 1);
  assert.equal(Lib.topdeckEvent({ TID: "t", startDate: 1, standings: [{ wins: 1 }] }, "Edison"), null);
});

test("publishing adds events up by week, prunes old ones, and names leaders shortly", () => {
  const weeks = Lib.weeksUntil("2026-12-26");
  const event = (id: string, day: string) => ({ id, format: "Premier", day, name: "E", decks: { x: ["Luke, Hero / Red", 3, 5, 4, 0, 1], y: ["Luke, Friend / Red", 1, 2, 2, 0, 1], z: ["Vader, Dark Lord / Blue", 4, 4, 4, 0, 1] }, lists: [] });
  const state: any = { seen: [], events: [event("1", "2026-12-22"), event("2", "2026-12-23"), event("old", "2026-09-01")], lists: [], weeks: {}, marks: [] };
  Lib.prune(state, weeks[0]);
  assert.equal(state.events.length, 2);
  const f = Lib.publish("swu", state, weeks).meta.Premier;
  assert.deepEqual(f.weeks.at(-1), { from: "2026-12-21", events: 2, lists: 16 });
  assert.deepEqual(f.decks.map((d: any) => d.name), ["Vader, Blue", "Luke (Hero), Red", "Luke (Friend), Red"]);
  assert.deepEqual(f.decks[0].w.at(-1), [8, 8, 8, 0, 2]);
});

const wk = (lists: number[]) => lists.map((n, i) => ({ from: `2026-12-0${i + 1}`, events: n ? 1 : 0, lists: n }));
test("shares compare the last two weeks with results to the two before, skipping empty weeks", () => {
  const f = { weeks: wk([100, 100, 0, 100, 100, 0]), decks: [{ id: "a", name: "A", w: [[10, 5, 5, 0, 1], [10, 5, 5, 0, 1], [0, 0, 0, 0, 0], [30, 30, 10, 5, 4], [20, 10, 10, 0, 2], [0, 0, 0, 0, 0]] }, { id: "b", name: "B", w: [[40, 1, 1, 0, 0], [20, 1, 1, 0, 0], [0, 0, 0, 0, 0], [10, 1, 1, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]] }] };
  const t = M.table(f);
  near(t[0].share, 0.25); near(t[0].delta, 0.15); near(t[0].win, 40 / 60);
  assert.equal(t[0].top8, 6);
  assert.equal(t[1].win, null, "too few matches");
  const m = M.movers(t);
  assert.deepEqual([m.up.deck.id, m.down.deck.id], ["a", "b"]);
  assert.deepEqual(plain(M.shares(f, f.decks[0])), [0.1, 0.1, null, 0.3, 0.2, null]);
  assert.equal(M.table({ weeks: wk([50]), decks: [{ id: "a", name: "A", w: [[5, 0, 0, 0, 0]] }] })[0].delta, null);
});

test("what lists have in common, and how yours differs", () => {
  const r = (qty: number, name: string, section = "main") => ({ qty, name, section });
  const lists = [[r(3, "Core"), r(3, "Often")], [r(3, "Core"), r(2, "Often")], [r(2, "Core"), r(2, "Often"), r(1, "Rare", "side")], [r(3, "Core")]];
  const u = M.common(lists, "yugioh");
  assert.deepEqual(plain(u.map((c: any) => [c.name, c.share, c.copies])), [["Core", 1, 3], ["Often", 0.75, 2], ["Rare", 0.25, 1]]);
  const d = M.against([r(1, "core"), r(2, "Often"), r(3, "Pet card")], u);
  assert.deepEqual(plain(d.less.map((c: any) => [c.name, c.mine, c.copies])), [["Core", 1, 3]]);
  assert.deepEqual(plain(d.more.map((c: any) => [c.name, c.mine, c.share])), [["Pet card", 3, 0]]);
  near(M.alike(lists[0], lists[0]), 1);
  near(M.alike(lists[0], lists[3]), 0.5);
  assert.equal(M.closest(lists[1], [{ deck: "x", rows: [r(3, "Else")] }, { deck: "y", rows: lists[0] }]).deck, "y");
  assert.equal(M.closest([r(3, "New")], [{ deck: "x", rows: lists[0] }]), null);
});

test("a kept list becomes rows; a card the site doesn't know keeps its name", () => {
  const rows = M.rowsOf("swu", { cards: [[3, "main", "SOR 087"], [1, "side", "? New Card"]] }, { "SOR 087": "Piett" });
  assert.deepEqual(plain(rows), [{ qty: 3, section: "main", name: "Piett", set: "SOR", number: "087" }, { qty: 1, section: "side", name: "New Card" }]);
  assert.deepEqual(plain(M.rowsOf("yugioh", { cards: [[3, "main", "14558127"]] }, { 14558127: "Ash" })), [{ qty: 3, section: "main", name: "Ash", passcode: 14558127 }]);
});
