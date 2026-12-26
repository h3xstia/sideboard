// The Meta page (window.tcgMeta): what is played at tournaments, how it changes, each deck's top lists; and "What's
// winning" in a deck's Tools. The results are collected every day by scripts/meta.mjs into the repository's `meta-data`
// branch and read from there. The numbers come from meta-math.js.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const C = window.tcgCards;
  const K = window.tcgDeckMath;
  const M = window.tcgMetaMath;
  const U = window.tcgUI;
  const { h, fill, option, safe } = U;
  const { seg, card, when, button, link, head } = window.tcgParts;
  const view = document.getElementById("view-meta");
  const FROM = "https://raw.githubusercontent.com/h3xstia/sideboard/meta-data/";
  const KEPT = "sideboard-meta"; // the last results, for when there's no connection
  const GAMES = ["yugioh", "pokemon", "swu"];
  const TOP = 12;
  const at = { game: "", format: "", deck: "" }; // what the page shows; also in the address
  const pct = (p) => (p > 0 && p < 0.01 ? "<1%" : `${Math.round(100 * p)}%`);
  const pts = (d) => { const n = Math.round(100 * d); return n ? `${n > 0 ? "+" : "−"}${Math.abs(n)}` : "0"; };
  const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

  // ---------- the results ----------
  const memo = new Map();
  /** A file of results: null when the game has none yet. */
  function load(file) {
    if (!memo.has(file)) {
      const p = (async () => {
        const url = `${FROM}${file}.json`;
        const kept = "caches" in window ? await caches.open(KEPT).catch(() => null) : null;
        try {
          const r = await fetch(url);
          if (r.status === 404) return null;
          if (!r.ok) throw new Error(`the results answered ${r.status}`);
          if (kept) kept.put(url, r.clone()).catch(() => {});
          return await r.json();
        } catch (e) {
          const old = kept && (await kept.match(url));
          if (old) return old.json();
          throw e;
        }
      })();
      p.catch(() => memo.delete(file));
      memo.set(file, p);
    }
    return memo.get(file);
  }
  const results = (game) => load(`meta-${game}`);
  /** A format's top lists, best first, with their rows. */
  async function listsOf(game, format) {
    const j = await load(`lists-${game}`);
    return ((j && j.formats[format]) || []).map((l) => ({ ...l, rows: M.rowsOf(game, l, j.names) }));
  }
  const cards = async (game) => (await C.load(game)).find;
  /** The formats a game has results for, in the site's order, the busiest first to open with. */
  const formatsOf = (r) => L.FORMATS[r.game].filter((f) => r.formats[f]);

  // ---------- pieces ----------
  const NS = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };
  /** Points → path data; a week without results leaves a gap. */
  const path = (vals, X, Y) => vals.map((v, i) => (v == null ? "" : `${i && vals[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`)).join("");
  /** A deck's share over the weeks as one small line. top: the share at the full height, the same for a whole table. */
  function spark(vals, top) {
    const X = (i) => 3 + (i / (vals.length - 1)) * 90;
    const Y = (v) => 25 - (v / top) * 22;
    const last = vals.reduce((a, v, i) => (v == null ? a : i), 0);
    return svg("svg", { viewBox: "0 0 96 28", class: "me-spark", "aria-hidden": "true" }, svg("path", { d: "M0 25.5H96", class: "tr-mid" }), svg("path", { d: path(vals, X, Y), class: "tr-line" }), svg("circle", { cx: X(last), cy: Y(vals[last] || 0), r: 2.5, class: "me-dot" }));
  }
  const faceOf = (game, deck, small = true) => card(game, deck.face ? M.rowsOf(game, { cards: [[1, deck.face.section, deck.face.key]] }, { [deck.face.key]: deck.face.name })[0] : null, { small, name: deck.name });
  const day = (d) => when(d).replace(/^(Today|Yesterday|Tomorrow)$/, (w) => w.toLowerCase());
  const span = (f, at) => (at.length ? `${day(f.weeks[at[0]].from)} to ${day(addDays(f.weeks[at[at.length - 1]].from, 6))}` : "");
  function addDays(day, n) { const d = new Date(`${day}T00:00`); d.setDate(d.getDate() + n); const t = U.today(); const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return s > t ? t : s; }
  const source = (r) => h("p", { class: "muted text-sm" }, `${r.about}. Results from `, h("a", { class: "lk", href: r.source.url, target: "_blank", rel: "noopener" }, r.source.name), `, updated ${day(r.at)}.`);
  const go = (game, format = "", deck = "") => { setGame(game); Object.assign(at, { game, format, deck }); return U.showTab("meta"); };

  function rows(r, format, list) {
    const f = r.formats[format];
    const lines = list.map((x) => M.shares(f, x.deck));
    const top = Math.max(0.01, ...lines.flat().filter((v) => v != null));
    return h("div", { class: "me-t" }, h("div", { class: "me-r me-h muted text-sm", "aria-hidden": "true" }, h("span", {}), h("span", {}, "Deck"), h("span", { class: "me-wk" }, `${f.weeks.length} weeks`), h("span", { class: "r" }, "Share"), h("span", { class: "r" }, "Change"), h("span", { class: "r me-win" }, "Win rate")),
      list.map((x, i) => h("button", { class: "me-r", onclick: safe(() => go(r.game, format, x.deck.id)), "aria-label": `${x.deck.name}: ${pct(x.share)} of decks${x.delta == null ? "" : `, ${pts(x.delta)} points`}${x.win == null ? "" : `, wins ${pct(x.win)}`}` },
        faceOf(r.game, x.deck), h("b", {}, x.deck.name), h("span", { class: "me-wk" }, spark(lines[i], top)), h("b", { class: "r num" }, pct(x.share)), h("span", { class: `r num${x.delta >= 0.005 ? " me-up" : " muted"}` }, x.delta == null ? "" : pts(x.delta)), h("span", { class: "r num me-win" }, x.win == null ? "–" : pct(x.win)))));
  }
  const NONE = { yugioh: "Yu-Gi-Oh results aren't connected yet." };
  const nothing = (game) => h("p", { class: "muted" }, NONE[game] || "No results for this game yet.");

  // ---------- the page ----------
  let run = 0;
  let more = false;
  async function draw() {
    const mine = ++run;
    sync();
    const G = at.game;
    if (!view.childElementCount) fill(view, h("p", { class: "muted" }, "Getting the results…"));
    let done;
    try {
      done = !G ? await everyGame() : at.deck ? await oneDeck() : await oneGame();
    } catch (e) {
      console.warn("meta", e);
      done = h("p", {}, "The results couldn't load. Check your connection. ", button("Try again", () => draw(), "btn-sm"));
    }
    if (mine === run) fill(view, done);
  }
  async function everyGame() {
    const all = await Promise.all(GAMES.map(results));
    return GAMES.map((g, i) => {
      const r = all[i];
      const format = r && formatsOf(r)[0];
      if (!format) return h("section", {}, head(L.GAMES[g]), nothing(g));
      return h("section", {}, head(`${L.GAMES[g]}, ${format}`, link("All decks", () => go(g))), rows(r, format, M.table(r.formats[format]).slice(0, 5)));
    });
  }
  function finding(list, format) {
    const { up } = M.movers(list);
    const first = list[0];
    const lead = `${first.deck.name} is the most played ${format} deck, at ${pct(first.share)}.`;
    return up && up !== first ? `${lead} ${up.deck.name} is climbing fastest.` : up ? `${lead} It's also climbing fastest.` : lead;
  }
  async function oneGame() {
    const r = await results(at.game);
    const formats = r ? formatsOf(r) : [];
    if (!formats.length) return nothing(at.game);
    if (!formats.includes(at.format)) at.format = formats[0];
    const f = r.formats[at.format];
    const list = M.table(f);
    const { now, before } = M.windows(f.weeks);
    const n = now.reduce((a, i) => a + f.weeks[i].lists, 0);
    const events = now.reduce((a, i) => a + f.weeks[i].events, 0);
    const small = 1 - list.slice(0, TOP).reduce((a, x) => a + x.share, 0);
    const { down } = M.movers(list);
    return [formats.length > 1 ? seg(formats.map((x) => [x, x]), at.format, (x) => go(at.game, x), "Format") : null,
      h("div", {}, h("h2", { class: "find" }, finding(list, at.format)), h("p", { class: "muted me-sub" }, `${plural(n, "deck")} at ${plural(events, "event")}, ${span(f, now)}.${down ? ` ${down.deck.name} fell the most, by ${Math.round(-100 * down.delta)} points.` : ""}`)),
      n < 100 ? h("p", {}, "That's a small sample, so these numbers swing a lot.") : null,
      h("section", {}, rows(r, at.format, more ? list.filter((x) => x.n) : list.slice(0, TOP)),
        list.length > TOP ? h("div", { class: "row" }, h("span", { class: "muted text-sm" }, more ? "" : `All other decks together: ${pct(small)}`), link(more ? "Show fewer" : `Show all ${list.filter((x) => x.n).length}`, () => { more = !more; return draw(); })) : null,
        h("p", { class: "muted text-sm" }, `${before.length ? `Change is in points, against ${span(f, before)}. ` : ""}Win rates leave out draws.${at.game === "swu" ? " A deck is its leader and base; a colour stands for any plain base in it, and splash and Force for the 27 and 28 HP ones." : ""}`)),
      source(r)];
  }

  // ---------- one deck ----------
  async function oneDeck() {
    const { game, format } = at;
    const [r, lists, find] = await Promise.all([results(game), listsOf(game, format), game === "yugioh" ? null : cards(game).catch(() => null)]);
    const f = r && r.formats[format];
    const deck = f && f.decks.find((d) => d.id === at.deck);
    const back = link(`‹ All ${format} decks`, () => go(game, format));
    if (!deck) return [back, h("p", { class: "muted" }, "This deck hasn't been played in the last weeks.")];
    const x = M.table(f).find((y) => y.deck === deck) || { n: 0, share: 0, delta: null, win: null, top8: 0 };
    const mine = lists.filter((l) => l.deck === deck.id);
    const stat = (big, t) => h("div", {}, h("b", {}, big), h("span", {}, t));
    return [h("div", { class: "me-top" }, h("div", {}, back, h("h2", { class: "find" }, deck.name),
      h("div", { class: "kp num" }, stat(pct(x.share), "of decks in the last two weeks with results"), x.delta == null ? null : stat(pts(x.delta), "points since the two before"), stat(x.win == null ? "–" : pct(x.win), x.win == null ? "too few matches for a win rate" : `win rate, ${x.w}–${x.l}`), stat(x.top8, "top 8 finishes"))),
    h("span", { class: "tilt me-face" }, faceOf(game, deck, false))),
    h("div", { class: "g2" }, h("section", {}, head("Top lists"), mine.length ? topLists(game, format, deck, mine) : h("p", { class: "muted" }, "No public lists from a top 8 yet.")),
      h("div", {}, trend(f, deck))),
    mine.length ? h("section", {}, head("What they play", h("span", { class: "muted text-sm" }, `From ${plural(mine.length, "top list")}`)), usually(game, M.common(mine.map((l) => l.rows), game, find), mine.length)) : null,
    source(r)];
  }
  const eventLine = (l) => `${when(l.day)}, ${l.event}`;
  const placeOf = (l) => `${nth(l.place)}${l.of ? ` of ${l.of}` : ""}`;
  function topLists(game, format, deck, lists, ctx) {
    const box = h("div", {});
    let all = false;
    const show = () => fill(box, h("div", { class: "ml" }, (all ? lists : lists.slice(0, 6)).map((l) => h("button", { class: "mt me-l", onclick: safe(() => openList(game, format, deck, l, ctx)) }, h("b", {}, placeOf(l)), h("span", { class: "me-ev" }, eventLine(l)), ctx && ctx.list().length ? h("span", { class: "muted text-sm r" }, `${pct(M.alike(ctx.list(), l.rows, ctx.find))} like yours`) : null))),
      lists.length > 6 ? link(all ? "Show fewer" : `Show all ${lists.length}`, () => { all = !all; show(); }) : null);
    show();
    return box;
  }
  /** Share by week: point at it, or use the arrow keys, to read a week. */
  function trend(f, deck) {
    const vals = M.shares(f, deck);
    const have = vals.flatMap((v, i) => (v == null ? [] : [i]));
    if (have.length < 2) return h("section", {}, head("Share by week"), h("p", { class: "muted text-sm" }, "This needs two weeks with results."));
    const W = 400;
    const H = 170;
    const first = have[0];
    const end = have[have.length - 1];
    const top = Math.max(0.02, ...vals.filter((v) => v != null)) * 1.1;
    const X = (i) => 5 + ((i - first) / (end - first)) * (W - 10);
    const Y = (v) => H - 6 - (v / top) * (H - 12);
    const value = h("b", { class: "num tr-v" });
    const label = h("span", {});
    const dot = svg("circle", { r: 4.5, class: "tr-dot" });
    const hair = svg("path", { class: "tr-hair" });
    const week = (day) => f.weeks.findIndex((w, i) => day >= w.from && (!f.weeks[i + 1] || day < f.weeks[i + 1].from));
    const marks = (f.marks || []).filter((m) => { const i = week(m.day); return i > first && i <= end; });
    const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "tr", role: "img", tabindex: "0", "aria-label": `Share by week: now ${pct(vals[end])}, highest ${pct(Math.max(...vals.filter((v) => v != null)))}` },
      svg("path", { d: `M0 ${H - 6}H${W}`, class: "tr-mid" }), ...marks.map((m) => svg("path", { d: `M${X(week(m.day)).toFixed(1)} 0V${H - 6}`, class: "me-mark" })), hair, svg("path", { d: path(vals.map((v, i) => (i < first || i > end ? null : v)), X, Y), class: "tr-line" }), dot);
    let now = have.length - 1;
    const show = (k, held) => {
      now = Math.max(0, Math.min(have.length - 1, k));
      const i = have[now];
      value.textContent = pct(vals[i]);
      label.textContent = `Week of ${when(f.weeks[i].from)}`;
      dot.setAttribute("cx", X(i));
      dot.setAttribute("cy", Y(vals[i]));
      hair.setAttribute("d", held ? `M${X(i)} 0V${H}` : "");
    };
    const near = (e) => { const b = chart.getBoundingClientRect(); const x = ((e.clientX - b.left) / b.width) * W; show(have.reduce((a, i, k) => (Math.abs(X(i) - x) < Math.abs(X(have[a]) - x) ? k : a), 0), true); };
    chart.addEventListener("pointermove", near);
    chart.addEventListener("pointerdown", near);
    chart.addEventListener("pointerleave", () => show(have.length - 1));
    chart.addEventListener("blur", () => show(have.length - 1));
    chart.addEventListener("keydown", (e) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by) { e.preventDefault(); show(now + by, true); } });
    show(now);
    return h("section", {}, h("div", { class: "hd" }, h("h2", {}, "Share by week"), value), chart, h("div", { class: "tr-x muted text-sm" }, h("span", {}, when(f.weeks[first].from)), label),
      marks.length ? h("p", { class: "muted text-sm" }, `Dashed: ${marks.map((m) => `${m.label}, ${when(m.day)}`).join("; ")}`) : null,
      h("details", {}, h("summary", { class: "muted text-sm" }, "Numbers by week"), h("div", { class: "tbl-wrap" }, U.table(["Week of", "Decks", "Share", "Top 8"], have.map((i) => { const w = deck.w[i] || [0, 0, 0, 0, 0]; return [when(f.weeks[i].from), w[0], pct(vals[i]), w[4]]; })))));
  }
  /** The cards of a deck's lists: how many lists play each and how many copies. */
  function usually(game, usual, n) {
    const shown = usual.filter((u) => u.share >= Math.max(0.1, 2 / n) || n < 3);
    return h("div", { class: "me-cards" }, L.SECTIONS[game].map((s) => {
      const own = shown.filter((u) => u.section === s);
      return own.length ? h("section", {}, h("h3", {}, L.SECTION_NAME[s]), own.map((u) => h("div", { class: "me-c" }, h("b", { class: "num" }, u.copies), h("span", {}, u.name), h("span", { class: "me-bar", "aria-hidden": "true" }, h("i", { style: `width:${100 * u.share}%` })), h("span", { class: "r num muted" }, pct(u.share))))) : null;
    }));
  }

  // ---------- one list ----------
  /** The rows with the site's own names and prints, where the card is known. */
  const clean = (game, list, find) => list.map((e) => { const c = find && find(e); return c ? { ...e, ...(game === "yugioh" || !e.set ? C.toEntry(c) : { name: c.name }) } : e; });
  async function openList(game, format, deck, l, ctx) {
    const find = ctx ? ctx.find : game === "yugioh" ? null : await cards(game).catch(() => null);
    const list = clean(game, l.rows, find);
    const mine = ctx && ctx.list().length ? ctx.list() : null;
    const dif = mine ? K.compareLists(mine, list, game, find) : null;
    const col = (s) => { const own = list.filter((e) => e.section === s); return own.length ? h("section", {}, h("h3", {}, `${L.SECTION_NAME[s]} `, h("span", { class: "muted num" }, L.total(own))), own.map((e) => h("div", { class: "card-line" }, h("span", { class: "q num" }, e.qty), h("span", {}, e.name)))) : null; };
    const make = async () => {
      U.closeDlg(null);
      const id = await U.addDeck({ name: deck.name, game, format, archetype: deck.name });
      await U.openDeck(id, await U.addVersion(id, list, `From ${placeOf(l)}, ${l.event}`));
      window.platform.notify(`${deck.name} is in your decks. Change it however you like.`, "info");
    };
    const use = () => { U.closeDlg(null); ctx.setList(list); window.platform.notify("The list is in your deck. Undo brings the old one back.", "info"); };
    return U.openDlg(`${deck.name}, ${placeOf(l)}`, h("p", { class: "muted" }, eventLine(l)),
      dif ? h("section", {}, h("h3", {}, dif.rows.length ? `${pct(dif.alike)} the same as yours` : "The same as yours"), dif.rows.length ? h("p", {}, dif.rows.map((y) => `${y.theirs > y.mine ? "+" : "−"}${Math.abs(y.theirs - y.mine)} ${y.name}`).join(", ")) : null) : null,
      h("div", { class: "me-list" }, L.SECTIONS[game].map(col)),
      h("div", { class: "row justify-end" }, h("a", { class: "lk", href: l.url, target: "_blank", rel: "noopener" }, "See it at the source"), h("span", { class: "spacer" }), ctx ? button(mine ? "Replace my list with this" : "Start from this list", use, mine ? "btn-sm" : "btn-sm btn-primary") : button("Start a deck from this", make, "btn-sm btn-primary")));
  }

  // ---------- in a deck's Tools ----------
  /** ctx: what deck-tools.js gives every tool. */
  function panel(el, ctx) {
    const { game, format } = ctx.deck;
    let r = null;
    let lists = null;
    let find = null;
    let picked = ""; // chosen by hand
    const title = head("What's winning");
    const drawNow = () => {
      if (!el.isConnected && lists) return;
      if (!lists) return fill(el, title, h("p", { class: "muted" }, "Getting the results…"));
      const f = r && r.formats[format];
      if (!f || !lists.length) return fill(el, title, h("p", { class: "muted" }, r ? `No tournament results for ${format || "a deck without a format"} yet.` : NONE[game] || "No results for this game yet."));
      const list = ctx.list();
      const near = list.length ? M.closest(list, lists, find) : null;
      const have = M.table(f).map((x) => x.deck).filter((d) => lists.some((l) => l.deck === d.id));
      for (const d of f.decks) if (!have.includes(d) && lists.some((l) => l.deck === d.id)) have.push(d);
      const deck = have.find((d) => d.id === (picked || (near && near.deck))) || have[0];
      const theirs = lists.filter((l) => l.deck === deck.id);
      const pick = h("select", { class: "dt-select", "aria-label": "Deck to compare with" }, have.map((d) => option(d.id, d.name, d === deck)));
      pick.onchange = () => { picked = pick.value; drawNow(); };
      const x = M.table(f).find((y) => y.deck === deck);
      const says = [near && deck.id === near.deck && !picked ? "The closest match to your list." : "", x && x.n ? `${pct(x.share)} of ${format} decks lately${x.win == null ? "" : `, winning ${pct(x.win)}`}.` : ""].filter(Boolean).join(" ");
      const usual = M.common(theirs.map((l) => l.rows), game, find);
      const dif = list.length ? M.against(list, usual, find) : null;
      const line = (u, add) => h("tr", {}, h("th", { scope: "row" }, u.name, u.section === "side" ? h("span", { class: "dt-mute" }, " side") : null), h("td", {}, u.mine), h("td", {}, u.copies || "–"), h("td", {}, pct(u.share)),
        add ? h("td", {}, h("button", { type: "button", class: "dt-btn", "aria-label": `Put ${u.name} in the maybe pile`, onclick: safe(() => window.tcgDeckTools.keep(clean(game, [{ ...u.entry }], find)[0])) }, "Maybe")) : h("td", {}));
      const tbl = (name, some, add) => (some.length ? h("section", {}, h("table", { class: "dt-diff me-diff" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, name), h("th", { scope: "col" }, "Yours"), h("th", { scope: "col" }, "Usual"), h("th", { scope: "col" }, "Lists"), h("td", {}))), h("tbody", {}, some.map((u) => line(u, add))))) : null);
      fill(el, title, h("div", { class: "dt-row" }, pick, link("Open in Meta", () => go(game, format, deck.id))), says ? h("p", { class: "dt-mute" }, says) : null,
        h("section", {}, h("h3", {}, `${plural(theirs.length, "top list")}`), topLists(game, format, deck, theirs, { ...ctx, find: find || (() => null) })),
        dif && theirs.length < 3 ? h("p", { class: "dt-mute" }, "Too few lists to say what's usual.") : null,
        dif && theirs.length >= 3 ? [tbl("Most of them play more", dif.less, true), tbl("Few of them play", dif.more, false), !dif.less.length && !dif.more.length ? h("p", {}, "Your list has everything most of them play.") : null] : null,
        list.length ? null : h("section", {}, h("h3", {}, "What they play"), usually(game, usual, theirs.length)),
        source(r));
    };
    drawNow();
    Promise.all([results(game), listsOf(game, format), cards(game).catch(() => null)]).then(([a, b, c]) => { r = a; lists = b; find = c; if (el.isConnected) drawNow(); })
      .catch((e) => { console.warn("meta", e); fill(el, title, h("p", { class: "muted" }, "The results couldn't load. Check your connection.")); });
    return drawNow;
  }

  // ---------- moving about ----------
  function setGame(game) { if (U.game() !== game) U.setGame(game); }
  /** The game picker at the top leads, and going to another game leaves the open deck. */
  function sync() { if (U.game() !== at.game) Object.assign(at, { game: U.game(), format: "", deck: "" }); }
  /** The page's place in the address, after "#meta". */
  const place = () => (sync(), [at.game, at.format, at.deck].filter(Boolean).map((s) => `/${encodeURIComponent(s)}`).join(""));
  /** Take the place from the address. */
  function follow(parts) {
    const [game, format, deck] = parts.map((s) => { try { return decodeURIComponent(s); } catch { return ""; } });
    const g = GAMES.includes(game) ? game : "";
    setGame(g);
    Object.assign(at, { game: g, format: (g && format) || "", deck: (g && format && deck) || "" });
  }
  window.tcgMeta = Object.freeze({ draw, panel, place, follow, open: go });
})();
