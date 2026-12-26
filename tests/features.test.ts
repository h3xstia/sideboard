// Events, testing and sharing (features.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "./helpers/collection.ts";

const F = loadScripts(["docs/js/logic.js", "docs/js/tools.js", "docs/js/features.js"]).tcgFeatures;
const plain = (o: unknown) => JSON.parse(JSON.stringify(o));
const res = (s: string) => [...s].map((c) => ({ result: c === "w" ? "win" : c === "l" ? "loss" : "draw" }));

test("event: the record counts byes as wins and intentional draws as draws", () => {
  const r = plain(F.record([...res("wwl"), { result: "" }], { byes: 1, ids: 1 }));
  assert.deepEqual([r.text, r.points, r.played], ["3-1-1", 10, 5]);
  assert.equal(F.record(res("wl")).text, "1-1");
});

test("event: rounds and cut for a number of players", () => {
  assert.deepEqual([8, 9, 16, 32, 33, 64, 128].map(F.swissRounds), [3, 4, 4, 5, 6, 6, 7]);
  assert.deepEqual([8, 16, 17].map(F.usualCut), [0, 4, 8]);
});

test("event: what you need for the cut, 32 players, 5 rounds, top 8", () => {
  const set = { players: 32, rounds: 5, cut: 8 };
  const say = (s: string, x = {}) => plain(F.forCut(F.record(res(s), x), set));
  // Even matches spread 32 players 1, 5, 10, 10, 5, 1: 4-1 is in, 3-2 shares two places between ten.
  assert.match(say("www").text, /^Win 1 of your last 2 rounds to make top 8\./);
  assert.match(say("www").text, /Without a win you'd be on the bubble \(about 20% on tiebreaks\)/);
  assert.match(say("wwl").text, /^Win your last 2 rounds to make top 8\./);
  assert.equal(say("wwll").state, "live");
  assert.match(say("wwll").text, /^Even if you win your last round, you'd be on the bubble/);
  assert.equal(say("wlll").state, "out");
  assert.equal(say("wwwwl").state, "in");
  assert.equal(say("wwwll").state, "bubble");
  assert.equal(say("wwwl").text.includes("A draw is enough too."), true, "3-1-1 is above every 3-2");
  assert.equal(say("wwww").state, "in", "4-0 cannot fall out");
  assert.equal(say("www", { byes: 1 }).state, "in", "a bye counts");
  assert.equal(F.forCut(F.record([]), { players: 32, rounds: 5, cut: 0 }), null);
  assert.equal(F.forCut(F.record([]), { players: 6, rounds: 3, cut: 8 }).state, "in");
});

test("table: the clock runs, pauses and counts past zero", () => {
  const { clock } = F;
  let c = clock.start(clock.fresh(50), 1000);
  assert.equal(clock.text(clock.left(c, 1000)), "50:00");
  c = clock.pause(c, 61000);
  assert.equal(clock.text(clock.left(c, 999999)), "49:00");
  c = clock.add(clock.start(c, 0), 3);
  assert.equal(clock.text(clock.left(c, 0)), "52:00");
  assert.equal(clock.text(-80000), "+1:20");
  assert.equal(clock.text(0), "0:00");
});

test("table: counters stop at their limits, undo, and know who won", () => {
  let t = F.table("yugioh");
  t = F.count(t, "opp", t.opp - 9000);
  assert.deepEqual([t.opp, F.decided(t)], [0, "win"]);
  t = F.uncount(t);
  assert.deepEqual([t.opp, F.decided(t), t.log.length], [8000, "", 0]);
  let p = F.table("pokemon");
  assert.equal(F.count(p, "you", 7), p, "never above six prizes");
  p = F.count(p, "opp", 0);
  assert.equal(F.decided(p), "loss", "the opponent took their last prize");
  let s = F.table("swu", [30, 25]);
  s = F.count(s, "opp", 25);
  assert.equal(F.decided(s), "win");
  assert.equal(F.decided(F.count(s, "you", 30)), "", "both at once is for the players to say");
});

const played = (deck: number, opp: string, version: number, went: string, results: string, at = 0) => {
  const matches: any[] = [], games: any[] = [];
  [...results].forEach((c, i) => {
    const id = at + i + 1;
    matches.push({ id, deck_id: deck, version_id: version, opp, day: "2026-12-20", result: c === "w" ? "win" : "loss", best_of: 1, created_at: 100 + i });
    games.push({ match_id: id, n: 1, went, result: c === "w" ? "win" : "loss" });
  });
  return { matches, games };
};
const join = (...p: any[]) => ({ matches: p.flatMap((x) => x.matches), games: p.flatMap((x) => x.games) });

test("alerts: only matchups that are clearly bad, and the side of the roll that causes it", () => {
  const d = join(played(1, "Maliss", 1, "second", "wwlllllll"), played(1, "maliss", 1, "first", "wwwlw", 100), played(1, "Ryzeal", 1, "first", "wlll", 200), played(2, "Yummy", 1, "first", "llllllll", 300));
  const a = plain(F.alerts(d.matches, d.games, { deckId: 1 }));
  assert.deepEqual(a.map((x: any) => [x.opp, x.went, x.w, x.l]), [["Maliss", "second", 2, 7]]);
  assert.equal(F.alertText(a[0]), "You're 2–7 in games against Maliss going second.");
  assert.equal(F.alerts(d.matches, d.games, {}).length, 2, "every deck: Yummy once, not again for one side");
});

test("versions: results side by side, and no verdict from a handful of games", () => {
  const d = join(played(1, "A", 1, "first", "wlll"), played(1, "A", 2, "first", "wwwl", 50), played(1, "B", 2, "second", "w", 90));
  const v = plain(F.versus({ id: 1, list: [{ qty: 3, name: "X", section: "main" }] }, { id: 2, list: [{ qty: 1, name: "X", section: "main" }, { qty: 2, name: "Y", section: "main" }] }, d.matches, d.games));
  assert.deepEqual(v.cards.map((c: any) => [c.name, c.from, c.to]), [["Y", 0, 2], ["X", 3, 1]]);
  assert.deepEqual([v.rows[0].a.pct, v.rows[0].b.pct, v.rows[0].change], [25, 80, 55]);
  assert.deepEqual(v.matchups.map((m: any) => [m.opp, m.change]), [["A", 50], ["B", null]]);
  assert.match(v.verdict, /keep playing|luck/);
  assert.match(F.versus({ id: 8 }, { id: 9 }, [], []).verdict, /Play some matches/);
});

test("goals: games against one deck since the goal was set", () => {
  const d = join(played(1, "Maliss", 1, "first", "wlw"), played(1, "Other", 1, "first", "www", 50));
  const g = { deck: 1, opp: "maliss", games: 4, by: "2026-12-27", from: "2026-12-20", at: 101 };
  assert.deepEqual(plain(F.goalProgress(g, d.matches, d.games, "2026-12-26")), { done: 2, left: 2, pct: 50, days: 1, state: "open", w: 1, l: 1 });
  assert.equal(F.goalProgress(g, d.matches, d.games, "2026-12-28").state, "late");
  assert.equal(F.goalProgress({ ...g, opp: "", games: 4 }, d.matches, d.games, "2026-12-28").state, "done");
});

test("side plans: the written plan is read card by card", () => {
  assert.deepEqual(plain(F.planCards("2 Droll & Lock Bird, 1x Cosmic Cyclone; Called by the Grave")), [{ qty: 2, name: "Droll & Lock Bird" }, { qty: 1, name: "Cosmic Cyclone" }, { qty: 1, name: "Called by the Grave" }]);
  assert.deepEqual(plain(F.planCards("1 Admiral Piett, Commanding the Armada, 2 Vader")).map((c: any) => c.name), ["Admiral Piett, Commanding the Armada", "Vader"]);
  assert.deepEqual(plain(F.planCards("")), []);
  const s = plain(F.planSheet([{ opp: "A", cards_in: "2 X", cards_out: "2 Y" }, { opp: "B", cards_in: "1 x", cards_out: "" }]));
  assert.deepEqual(s.cards, [{ name: "Y", moves: [-2, 0] }, { name: "X", moves: [2, 1] }]);
  assert.deepEqual(s.plans.map((p: any) => p.even), [true, false]);
});

test("deck links: a deck comes back the same; anything else is refused", () => {
  const list = [{ qty: 3, name: "Ash", section: "main", passcode: 14558127 }, { qty: 1, name: "Odd | card", section: "main" }, { qty: 2, name: "", section: "side", passcode: 97268402 }];
  const back = plain(F.deckUnpack(F.deckPack({ name: "Snake-Eye", game: "yugioh", format: "HAT" }, [list[0], list[1], list[2]])));
  assert.deepEqual([back.name, back.game, back.format], ["Snake-Eye", "yugioh", "HAT"]);
  assert.deepEqual(back.list, [{ qty: 3, name: "", section: "main", passcode: 14558127 }, { qty: 1, name: "Odd / card", section: "main" }, { qty: 2, name: "", section: "side", passcode: 97268402 }]);
  const swu = plain(F.deckUnpack(F.deckPack({ name: "", game: "swu", format: "Premier" }, [{ qty: 1, section: "leader", set: "SOR", number: "010" }])));
  assert.deepEqual([swu.name, swu.list[0].number], ["Shared deck", "010"]);
  for (const t of ["", "{}", "[1]", '[1,"y","n","f","99999*1","",""]', '[1,"q","n","f","","",""]', '[1,"y","n","f","<b>","",""]']) assert.throws(() => F.deckUnpack(t), /damaged/);
  assert.throws(() => F.deckUnpack('[2,"y"]'), /newer version/);
});

test("groups: only totals leave the device, and friends' totals add up", () => {
  const d = played(1, "Maliss", 1, "first", "wwl");
  d.matches[0].notes = "secret"; d.matches[0].opp_name = "Sam";
  const rows = plain(F.groupRows([{ id: 1, as: "Snake-Eye" }], d.matches, d.games, [{ id: 1, name: "My deck", game: "yugioh" }, { id: 2, name: "Hidden", game: "yugioh" }]));
  assert.deepEqual(rows, [{ game: "yugioh", deck: "Snake-Eye", opp: "Maliss", n: 3, w: 2, first_n: 3, first_w: 2, second_n: 0, second_w: 0 }]);
  const p = plain(F.pool([{ ...rows[0], name: "Me" }, { ...rows[0], deck: "snake-eye", opp: "maliss", name: "Lee", n: 1, w: 0 }]));
  assert.deepEqual([p.length, p[0].n, p[0].w, p[0].opps[0].by], [1, 4, 2, [{ name: "Me", n: 3, w: 2 }, { name: "Lee", n: 1, w: 0 }]]);
});
