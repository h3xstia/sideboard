// The three cards a deck shows (window.tcgShow): spread out on a click, and picked for each deck.
// Picks are a setting, "show:<deck id>": [left, middle, right], each a list row without its count, or null for an automatic one.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const { h, fill, q, T, safe, openDlg, closeDlg, listOf } = window.tcgUI;
  const { card, ranked } = window.tcgParts;
  const key = (d) => `show:${d.id}`;
  const FRONT = 1; // the middle card, on top of the other two
  const PLACE = ["Left", "Front", "Right"];
  const same = (a, b) => !!a && !!b && L.cardId(a) === L.cardId(b);

  /** Every deck's picks, by deck id. */
  async function all() {
    return new Map((await q("SELECT key, value FROM settings WHERE key LIKE 'show:%'")).map((r) => [Number(r.key.slice(5)), JSON.parse(r.value)]));
  }
  /** The three cards to show, [left, front, right]. A pick that left the deck, or was never made, gives its place to the best card not shown yet. */
  function cardsOf(deck, list, picks) {
    const rows = list || [];
    const out = PLACE.map((_, i) => { const p = picks && picks[i]; return (p && rows.find((e) => same(e, p))) || null; });
    const spare = ranked(deck, rows).filter((e) => !out.some((o) => o && (same(o, e) || o.name === e.name)));
    for (const i of [FRONT, 0, 2]) if (!out[i]) out[i] = spare.shift() || null;
    return out;
  }

  let opened = null; // the deck whose cards are spread out; it stays so when the page is drawn again
  function spread(box, deck) {
    for (const b of document.querySelectorAll(".fanned")) if (b !== box) { b.classList.remove("fanned"); b.querySelector(".fan").setAttribute("aria-label", b.querySelector(".fan").dataset.shut); }
    opened = box ? deck.id : null;
    if (box) { box.classList.add("fanned"); box.querySelector(".fan").setAttribute("aria-label", `Open ${deck.name}`); }
  }
  // A click anywhere else brings them back together.
  document.addEventListener("click", (e) => { if (opened !== null && !e.target.closest("[data-fan], dialog")) spread(null); });
  /** A deck's three cards. The first click spreads them out, marking the [data-fan] box around them "fanned"; the next opens the deck. */
  function fan(deck, list, picks, opts) {
    const [left, front, right] = cardsOf(deck, list, picks);
    const more = !!(left || right);
    const says = more ? `Spread out the cards from ${deck.name}` : `Open ${deck.name}`;
    const el = h("button", { type: "button", class: "fan", "aria-label": says, "data-shut": says }, card(deck.game, front, { name: front ? "" : deck.name, ...opts }));
    for (const [e, cls] of [[right, "fan-r"], [left, "fan-l"]]) if (e) { const c = card(deck.game, e, opts); c.classList.add(cls); el.prepend(c); }
    el.onclick = safe(async () => {
      const box = el.closest("[data-fan]");
      if (more && !box.classList.contains("fanned")) return spread(box, deck);
      spread(null);
      await window.tcgUI.openDeck(deck.id);
    });
    if (more && opened === deck.id) queueMicrotask(() => { const box = el.closest("[data-fan]"); if (box) spread(box, deck); });
    return el;
  }

  /** Choose the three cards. Answers true when something was saved. */
  async function pick(deck) {
    const v = (await q(`SELECT list FROM ${T("versions")} WHERE deck_id = $1 ORDER BY id DESC LIMIT 1`, [deck.id]))[0];
    const list = listOf(v);
    const seen = new Set();
    const cards = list.filter((e) => !seen.has(L.cardId(e)) && seen.add(L.cardId(e)));
    if (!cards.length) { platform.notify("Add cards to this deck and save it first, then choose which ones to show.", "info"); return false; }
    const now = cardsOf(deck, list, await platform.settings.get(key(deck)));
    let at = FRONT;
    const slots = h("div", { class: "sh-slots" });
    const grid = h("div", { class: "sh-grid" });
    const drawPicks = () => {
      fill(slots, now.map((e, i) => h("button", { type: "button", class: "sh-slot", "aria-pressed": String(i === at), "aria-label": `${PLACE[i]} card: ${e ? e.name : "none"}`, onclick: () => { at = i; drawPicks(); } }, e ? card(deck.game, e) : h("span", { class: "sh-none" }), h("span", { class: "text-sm" }, PLACE[i]))));
      for (const b of grid.children) { const i = now.findIndex((e) => e && L.cardId(e) === b.dataset.card); b.setAttribute("aria-pressed", String(i >= 0)); }
    };
    const choose = (e) => {
      const was = now.findIndex((o) => same(o, e));
      if (was >= 0) now[was] = now[at]; // already shown in another place: the two swap
      now[at] = e;
      at = [2, 0, 1][at]; // front, left, right, and round again
      grid.dispatchEvent(new Event("input", { bubbles: true })); // the dialog now holds something unsaved
      drawPicks();
    };
    fill(grid, cards.map((e) => h("button", { type: "button", "data-card": L.cardId(e), "aria-label": e.name, title: e.name, onclick: () => choose(e) }, card(deck.game, e))));
    drawPicks();
    const r = await openDlg(`Cards to show for ${deck.name}`, h("p", { class: "muted" }, "Pick a place, then a card from the deck. The front one is also the deck's picture."), slots, grid,
      h("div", { class: "row sh-save" }, h("button", { class: "btn btn-sm btn-ghost", onclick: () => closeDlg("auto") }, "Choose for me"), h("span", { class: "spacer" }), h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("save") }, "Save")));
    if (r !== "save" && r !== "auto") return false;
    const bare = (e) => { if (!e) return null; const c = { ...e }; delete c.qty; return c; };
    await platform.settings.set(key(deck), r === "auto" ? null : now.map(bare));
    opened = deck.id;
    return true;
  }
  const copy = async (from, to) => platform.settings.set(key({ id: to }), await platform.settings.get(key({ id: from })));
  const drop = (id) => platform.settings.set(key({ id }), null);

  window.tcgShow = Object.freeze({ all, cardsOf, fan, pick, copy, drop });
})();
