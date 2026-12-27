// TCG tracker: a deck's page (window.tcgDecks): its record, and four parts: Cards, Matchups, Test hands (lab.js) and
// Versions. Cards is the deck builder, laid out like Dueling Book's. Left: the card you point at, with its text. Middle:
// the deck as pictures. Right: card search.
// Card data, filters and list editing are in catalog.js (tcgCards); helpers and dialogs come from app.js (tcgUI).
// Edits go into a draft that is kept (settings `draft:<versionId>`) until you save it over the version or as a new one.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const C = window.tcgCards;
  const P = window.tcgPics;
  const U = window.tcgUI;
  const { h, fill, option, field, fail, safe, openDlg, closeDlg, confirmBox, ask, q, x, T, changed, D } = U;
  const { seg, matchupRows, track, when, button, head, pctOf, recOf } = window.tcgParts;
  const $ = (id) => document.getElementById(id);
  const TOUCH = matchMedia("(pointer: coarse)").matches;
  const BATCH = 40; // search results added at a time while scrolling

  const B = { d: null, vs: [], v: null, list: [], saved: "[]", hist: [], cat: null, catFor: "", catNote: "", picked: null, shown: null, stacked: true };
  const S = {}; // per game: { f: filters, page, rows, total, remote: Map, query }
  const find = (e) => (B.cat && e ? B.cat.find(e) : null);
  const dirty = () => JSON.stringify(B.list) !== B.saved;
  const draftKey = () => `draft:${B.v ? B.v.id : `deck${B.d.id}`}`;
  const rowsOf = (v) => { try { return JSON.parse((v && v.list) || "[]"); } catch { return []; } }; // as arranged; U.listOf puts copies together
  const leadersOf = (d) => (/^twin/i.test(d.format) ? 2 : 1);

  // ---------- what each game's deck looks like ----------
  /** The deck's rows of cards: { id, label, sections, cols (one line), slots (empty places shown), wide (landscape) }. */
  function zones(d, list) {
    const n = (s) => L.total(list, s);
    if (d.game === "pokemon") return [{ id: "main", label: "Deck", sections: ["pokemon", "trainer", "energy"], slots: 60 }];
    if (d.game === "yugioh") return [{ id: "main", label: "Deck", sections: ["main"], slots: 40 }, { id: "side", label: "Side", sections: ["side"], cols: 15 }, { id: "extra", label: "Extra", sections: ["extra"], cols: 15 }];
    const twin = /^twin/i.test(d.format);
    return [{ id: "lead", label: twin ? "Leaders" : "Leader", sections: ["leader", "base"], wide: true }, { id: "main", label: "Deck", sections: ["main"], slots: twin ? 80 : /^(sealed|draft)/i.test(d.format) ? 30 : 50 },
      ...(twin && !n("side") ? [] : [{ id: "side", label: "Side", sections: ["side"], cols: 10 }])];
  }
  /** Sections a card may be put in by hand, with their names. */
  function targets(c) {
    const main = C.sectionFor(c, "main");
    const canSide = B.d.game === "yugioh" || (B.d.game === "swu" && main === "main" && !/^twin/i.test(B.d.format));
    return [main, ...(canSide ? ["side"] : [])];
  }

  // ---------- pictures ----------
  const flipped = new Set(); // ids of leaders showing their unit side
  const canFlip = (e) => B.d.game === "swu" && P.urlsOf("swu", e).length > 1;
  const pictureOf = (game, e, size) => {
    const url = P.urlsOf(game, e)[flipped.has(L.cardId(e)) ? 1 : 0] || ""; // a leader has two
    return !size ? url : game === "pokemon" ? url.replace(/_LG\.png$/, `_${size}.png`) : game === "yugioh" ? url.replace("/cards/", "/cards_small/") : url;
  };
  /** Put a card's picture in `el`; until it's there (or for good) its name shows. The browser keeps pictures it has loaded. */
  function showPicture(el, game, e, size) {
    const url = pictureOf(game, e, size);
    if (!url) return;
    const img = h("img", { src: url, alt: e.name || "", draggable: "false", decoding: "async" });
    img.onload = () => { el.classList.add("has-pic"); window.tcgParts.sharpen(img); };
    img.onerror = () => img.remove();
    if (img.complete && img.naturalWidth) el.classList.add("has-pic");
    el.prepend(img);
  }

  // ---------- one card on the page ----------
  const meta = new WeakMap(); // tile → { e: list row, zone: section or "", c: card or null }
  function tile(e, section, c, extra) {
    const name = e.name || String(e.passcode || `${e.set || ""} ${e.number || ""}`);
    const el = h("div", { class: "bt", tabindex: "0", role: "button", "aria-label": name, "data-context": `Card: ${name}` }, h("span", { class: "bt-name" }, name), extra,
      canFlip(e) ? h("button", { class: "b-flip btn btn-xs", tabindex: "-1", title: "Show the other side", "aria-label": `Flip ${name}` }, "⟲") : null);
    meta.set(el, { e, section, c: c || null });
    return el;
  }

  /** Leaders and bases lie sideways, except a leader's unit side. */
  function shape(el) {
    const { e, c } = meta.get(el);
    const side = ["leader", "base"].includes((c && c.kind) || e.section);
    el.classList.toggle("wide", side && !flipped.has(L.cardId(e)));
    el.classList.toggle("tall", side && flipped.has(L.cardId(e)));
  }
  /** Turn a leader over, everywhere it shows. */
  function flip(e) {
    const id = L.cardId(e);
    if (!flipped.delete(id)) flipped.add(id);
    for (const el of view.querySelectorAll(".bt")) {
      const m = meta.get(el);
      if (L.cardId(m.e) !== id) continue;
      for (const pic of el.querySelectorAll("img, canvas")) pic.remove();
      el.classList.remove("has-pic");
      shape(el);
      showPicture(el, B.d.game, m.e, "SM");
    }
    drawPreview();
  }

  // ---------- changing the deck ----------
  let draftTimer = 0;
  let waiting = null; // the draft not written yet
  async function flushDraft() { clearTimeout(draftTimer); const w = waiting; waiting = null; if (w) await platform.settings.set(w.key, w.value); }
  function keepDraft() {
    clearTimeout(draftTimer);
    const key = draftKey();
    const value = dirty() ? B.list : null;
    waiting = { key, value };
    draftTimer = setTimeout(() => flushDraft().catch(fail), 300);
  }
  function setList(list, noUndo) {
    if (list === B.list) return;
    if (!noUndo) { B.hist.push(B.list); if (B.hist.length > 100) B.hist.shift(); }
    B.list = list;
    keepDraft();
    told();
    drawMiddle();
    drawButtons();
    drawPreview();
    markCounts();
  }
  /** Other files can follow the open list: they hear this, and read it with tcgDecks.current(). */
  const told = () => document.dispatchEvent(new CustomEvent("deck-list-changed"));
  function undo() {
    if (!B.hist.length) return;
    setList(B.hist.pop(), true);
  }
  /** Add a copy, unless the deck already has as many as the format allows. c: its card, or null for one the catalogue lacks.
   *  spot: { sections, pos } where it was dropped; without it, it goes after its section's last card. */
  function addCard(e, c, section, spot) {
    if (!["leader", "base"].includes(section)) {
      const max = C.maxCopies(B.d.game, B.d.format, e, c);
      if (C.copiesOf(B.list, e) >= max) return platform.notify(`${B.d.format || "This format"} allows ${max} ${max === 1 ? "copy" : "copies"} of ${e.name || "a card"}.`, "info");
    }
    const clean = { ...e };
    delete clean.qty;
    delete clean.section;
    setList(spot && spot.sections && !["leader", "base"].includes(section) ? C.place(B.list, clean, section, spot.sections, spot.pos) : C.add(B.list, clean, section, leadersOf(B.d)));
  }
  const cardOrRow = (m) => m.c || find(m.e) || (m.section ? { game: B.d.game, kind: m.section, extra: m.section === "extra" } : null);
  const addFrom = (m, zone, spot) => { const c = cardOrRow(m); addCard(m.section ? m.e : C.toEntry(m.c), c, zone || (m.section ? m.section : C.sectionFor(c, "main")), spot); };

  // ---------- the card on the left ----------
  function pick(m) { B.picked = m; B.shown = m; drawPreview(); }
  function hover(m) { if (B.shown !== m) { B.shown = m; drawPreview(); } }
  let drawn = "";
  function drawPreview() {
    const box = $("b-card");
    if (!box) return;
    const m = B.shown || B.picked;
    if (!m) { drawn = ""; return fill(box, h("div", { class: "b-pic b-pic-empty muted text-xs" }, "Point at a card to see it here. Click it to keep it here.")); }
    const { e } = m;
    const c = cardOrRow(m);
    const full = m.c || find(e);
    const id = L.cardId(e);
    const face = id + (flipped.has(id) ? "|back" : "");
    if (drawn !== face) {
      drawn = face;
      const pic = h("div", { class: "b-pic" + (["leader", "base"].includes(c && c.kind) && !flipped.has(id) ? " wide" : "") }, h("span", { class: "bt-name" }, e.name || "Unknown card"),
        canFlip(e) ? h("button", { class: "b-turn btn btn-sm", title: "Show the other side", onclick: () => flip(e) }, "⟲ Flip") : null);
      const text = h("div", { class: "b-text", tabindex: "0" });
      fill(box, pic, text, h("div", { class: "b-qty", id: "b-qty" }));
      showPicture(pic, B.d.game, e, "");
      const lines = (rows, body) => fill(text, h("b", {}, e.name || String(e.passcode || "Unknown card")), rows.map((r) => h("div", { class: "text-xs muted" }, r)), body ? h("p", {}, body) : null, e.set ? h("div", { class: "text-xs muted" }, `${e.set} ${e.number || ""}`) : null);
      lines(full ? C.facts(full) : [], full ? full.text : B.cat ? "Not in the card list." : B.catNote);
    }
    if (c) fill($("b-qty"), targets(c).map((s) => {
      const n = B.list.filter((y) => y.section === s && L.cardId(y) === id).reduce((a, y) => a + y.qty, 0);
      return h("div", { class: "row-tight" }, h("span", { class: "text-xs muted" }, L.SECTION_NAME[s]), h("span", { class: "spacer" }),
        h("button", { class: "btn btn-xs", disabled: !n, "aria-label": `One fewer in ${L.SECTION_NAME[s]}`, onclick: () => setList(C.remove(B.list, e, s)) }, "−"),
        h("b", { class: "b-n" }, n),
        h("button", { class: "btn btn-xs", "aria-label": `One more in ${L.SECTION_NAME[s]}`, onclick: () => addCard(m.section ? e : C.toEntry(m.c), c, s) }, "+"));
    }), h("div", { class: "row-tight" }, h("button", { class: "lk text-sm", onclick: safe(() => window.tcgDeckTools.keep({ ...(m.section ? e : C.toEntry(m.c)), section: m.section || C.sectionFor(c, "main") })) }, "Maybe"),
      h("button", { class: "lk text-sm", onclick: safe(() => openTool("synergy", { ...(m.section ? e : C.toEntry(m.c)), section: m.section || C.sectionFor(c, "main") })) }, "Synergy")));
  }

  // ---------- the deck in the middle ----------
  function drawMiddle() {
    const d = B.d;
    const mid = $("b-mid");
    if (!d || !mid) return;
    const problems = B.list.length ? L.legality(L.merge(B.list), d.game, d.format) : [];
    const kept = mid.querySelector(".b-zones");
    const top = kept ? kept.scrollTop : 0;
    const act = document.activeElement;
    const had = act && meta.has(act) && meta.get(act).section ? [...mid.querySelectorAll(".bt")].indexOf(act) : -1;
    const sorts = [["type", "Type", d.game === "swu" ? "Sort by type, then cost" : d.game === "yugioh" ? "Sort by type, then level" : "Sort Pokémon, Trainers, Energy by name"], ["name", "A–Z", "Sort by name"], ...(d.game === "swu" ? [["level", "Cost", "Sort by cost"]] : [])];
    const strip = h("div", { class: "b-strip" },
      C.tally(B.list, d.game, find).map((t, i) => h("span", { class: "b-count" }, h("b", { class: "num" }, i && !B.cat && d.game !== "pokemon" ? "…" : t.n), ` ${t.label}`)), h("span", { class: "spacer" }),
      h("button", { class: "lk text-sm", onclick: safe(async () => { B.stacked = !B.stacked; drawMiddle(); await platform.settings.set("stacked", B.stacked); }) }, B.stacked ? "Show every copy" : "Stack copies"),
      h("span", { class: "row-tight text-sm" }, h("span", { class: "muted" }, "Sort"), sorts.map(([how, label, title]) => h("button", { class: "lk", title, disabled: !B.list.length || (how !== "name" && d.game !== "pokemon" && !B.cat), onclick: () => setList(C.sortList(B.list, d.game, how, find)) }, label))));
    const rows = zones(d, B.list).map((z) => {
      const tiles = [];
      let i = 0; // which copy of the whole list
      for (const e of B.list) {
        if (!z.sections.includes(e.section)) { i += e.qty; continue; }
        const c = find(e);
        for (let k = 0; k < e.qty; k++) {
          const el = tile(e, e.section, c, B.stacked && !k && e.qty > 1 ? h("span", { class: "q num" }, e.qty) : null);
          if (B.stacked && k) el.classList.add("dup"); // still in its place, so dragging counts right
          meta.get(el).i = i++;
          tiles.push(el);
        }
      }
      const n = tiles.length;
      const blanks = B.stacked ? 0 : Math.max(0, (z.cols || z.slots) - n);
      const cells = h("div", { class: "b-cells" }, tiles, z.wide ? null : Array.from({ length: blanks }, () => h("i", { class: "b-slot" })));
      if (z.cols) cells.dataset.cols = z.cols;
      if (z.cols && !z.wide && !B.stacked) cells.style.gridTemplateColumns = `repeat(${Math.max(z.cols, n)}, minmax(0, 1fr))`;
      if (!n && (z.wide || B.stacked)) cells.append(h("span", { class: "muted text-sm b-empty" }, z.wide ? "Find a leader and a base in the card search." : z.id === "main" ? "Nothing here yet. Search for cards to add, or import a list from the More menu." : `No ${z.label.toLowerCase()} cards.`));
      return h("section", { class: `b-zone b-${z.id}`, "data-zone": z.id, "data-sections": z.sections.join(" "), "aria-label": z.label }, h("h3", { class: "b-label" }, z.label, z.wide ? null : h("span", { class: "muted num" }, n)), cells);
    });
    fill(mid,
      h("div", { class: "row b-head" }, B.list.length ? h("button", { class: "lk", title: "Deck check", onclick: safe(() => deckCheck(problems)) },
        problems.length ? `Not legal: ${problems[0]}${problems.length > 1 ? ` (+${problems.length - 1})` : ""}` : `Legal in ${d.format || "this format"} (size and copies)`) : null, h("span", { class: "spacer" }), dirty() ? h("span", { class: "muted text-sm" }, "Not saved yet") : null),
      h("div", { class: `b-deck${B.stacked ? " stacked" : ""}` }, strip, h("div", { class: "b-zones" }, rows)));
    for (const el of mid.querySelectorAll(".bt")) { shape(el); showPicture(el, d.game, meta.get(el).e, "SM"); }
    mid.querySelector(".b-zones").scrollTop = top;
    if (had >= 0) { const all = mid.querySelectorAll(".bt"); if (all.length) all[Math.min(had, all.length - 1)].focus({ preventScroll: true }); }
  }
  function deckCheck(problems) {
    const prev = B.v ? B.vs[B.vs.indexOf(B.v) - 1] : null;
    const dif = prev ? L.diff(U.listOf(prev), B.list) : [];
    return openDlg("Deck check", problems.length ? h("ul", {}, problems.map((p) => h("li", {}, p))) : h("p", {}, "Deck size and copies are fine."),
      h("p", { class: "muted text-xs" }, "Banned and limited cards, and set rotation, aren't checked."),
      prev ? h("p", {}, `Changes from ${prev.label}: ${dif.length ? dif.map((y) => `${y.to > y.from ? "+" : "−"}${Math.abs(y.to - y.from)} ${y.name}`).join(", ") : "none"}`) : null);
  }

  // ---------- the buttons under the card ----------
  const asVersion = () => ({ ...(B.v || { id: null, label: "" }), list: JSON.stringify(B.list) });
  async function writeVersion(note, label) {
    const id = await U.addVersion(B.d.id, B.list, note, label);
    await dropDraft();
    D.versionId = id;
    await draw();
  }
  async function dropDraft() { clearTimeout(draftTimer); waiting = null; await platform.settings.set(draftKey(), null); }
  async function saveNew() {
    const note = h("input", { class: "input input-sm w-lg", placeholder: "What changed (optional)" });
    const label = h("input", { class: "input input-sm w-sm", placeholder: `v${B.vs.length + 1}` });
    if (await openDlg(`${B.d.name}: save as a new version`, h("div", { class: "row" }, field("Change", note), field("Label", label)), h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg(true) }, "Save version")))) await writeVersion(note.value.trim(), label.value.trim());
  }
  async function save() {
    if (!B.v) return writeVersion("", "");
    const n = (await q(`SELECT COUNT(*) AS n FROM ${T("matches")} WHERE version_id = $1`, [B.v.id]))[0].n;
    if (n) {
      const r = await openDlg(`${B.v.label} has ${n} ${n === 1 ? "match" : "matches"}`, h("p", {}, "Saving over it counts those matches for the changed list. A new version keeps its win rate apart."),
        h("div", { class: "row justify-end" }, h("button", { class: "btn btn-sm", onclick: () => closeDlg("over") }, `Save over ${B.v.label}`), h("button", { class: "btn btn-sm btn-primary", onclick: () => closeDlg("new") }, "Save as a new version…")));
      if (r === "new") return saveNew();
      if (r !== "over") return;
    }
    await x(`UPDATE ${T("versions")} SET list = $1 WHERE id = $2`, [JSON.stringify(B.list), B.v.id]);
    changed();
    await dropDraft();
    await draw();
  }
  async function removeDeck(d) {
    const used = (await q(`SELECT COUNT(*) AS n FROM ${T("matches")} WHERE deck_id = $1`, [d.id]))[0].n;
    if (!(await confirmBox(`Delete ${d.name}?`, used ? `Its ${used} matches stay in your stats, without a deck.` : "It has no matches.", "Delete deck"))) return;
    await dropDraft();
    for (const v of B.vs) await platform.settings.set(`draft:${v.id}`, null);
    await x(`UPDATE ${T("matches")} SET deck_id = NULL, version_id = NULL WHERE deck_id = $1`, [d.id]);
    await x(`DELETE FROM ${T("side_plans")} WHERE version_id IN (SELECT id FROM ${T("versions")} WHERE deck_id = $1)`, [d.id]);
    await x(`DELETE FROM ${T("versions")} WHERE deck_id = $1`, [d.id]);
    await x(`DELETE FROM ${T("decks")} WHERE id = $1`, [d.id]);
    await window.tcgShow.drop(d.id);
    D.id = null;
    changed();
    platform.notify(`${d.name} is deleted.`, "info");
    await U.showTab("decks");
  }
  async function copyDeck(d) {
    const name = await ask("Save as another deck", "Name", `${d.name} copy`);
    if (!name) return;
    const list = B.list;
    const id = await U.addDeck({ name, game: d.game, format: d.format, archetype: d.archetype });
    const v = await U.addVersion(id, list, "");
    await window.tcgShow.copy(d.id, id);
    await U.openDeck(id, v);
  }
  /** The toolbar: the version, and what can be done with the list. */
  function drawButtons() {
    const { d, v, vs } = B;
    const vsel = h("select", { class: "select select-sm", "aria-label": "Version" }, vs.map((y) => option(y.id, `${y.label}${y.change_note ? `: ${y.change_note}` : ""}`, y === v)));
    vsel.onchange = () => { D.versionId = Number(vsel.value); draw().catch(fail); };
    const more = (label, fn, cls) => h("button", { class: cls || "", onclick: safe(fn) }, label);
    const none = !B.list.length;
    const cards = D.part === "cards";
    const set = (label, value, col) => async () => { await x(`UPDATE ${T("decks")} SET ${col} = $1 WHERE id = $2`, [value, d.id]); changed(); if (label) platform.notify(label, "info"); await draw(); };
    fill($("b-buttons"), vs.length > 1 ? vsel : null,
      cards ? [h("button", { class: "btn btn-sm", title: "Undo the last change (Ctrl+Z)", disabled: !B.hist.length, onclick: undo }, "Undo"),
        dirty() ? [button("Save", save, "btn-sm"), v ? button(`Save as v${vs.length + 1}`, saveNew, "btn-sm btn-primary") : null] : null] : null,
      h("details", { class: "dropdown dropdown-end" }, h("summary", { class: "btn btn-sm" }, "More ▾"), h("div", { class: "dropdown-content more-menu" },
        more("Import a list…", () => U.newVersion(d, B.list)),
        none ? null : more("Export…", () => U.exportList(d, asVersion())),
        none ? null : more("Share by link or QR code…", () => window.tcgShare.open(d, asVersion())),
        none ? null : more("Print proxies…", () => window.tcgProxies.open(d, asVersion())),
        v ? more("Side plans…", () => editPlans(d, v)) : null,
        v ? more("Side plan sheet…", () => window.tcgInsight.sheet(d, v)) : null,
        h("div", { class: "menu-head" }, "This list"),
        none || dirty() ? null : more("Save as a new version…", saveNew),
        dirty() ? more("Discard unsaved changes", async () => { await dropDraft(); await draw(); }) : null,
        none ? null : more("Clear the list", () => setList([])),
        v ? more("Rename this version…", () => renameVersion(v)) : null,
        h("div", { class: "menu-head" }, "This deck"),
        more("Rename deck…", async () => { const n = await ask("Rename deck", "Name", d.name); if (n) await set("", n, "name")(); }),
        v ? more("Choose cards to show…", async () => { if (await window.tcgShow.pick(d)) platform.notify("Saved. They fan out when you click the deck on Home or Decks.", "info"); }) : null,
        none ? null : more("Save as another deck…", () => copyDeck(d)),
        d.active ? more("Retire this deck", set("Retired. Find it on the Decks page under Show retired decks.", 0, "active")) : more("Make active again", set("", 1, "active")),
        more("Delete deck…", () => removeDeck(d), "danger"))));
  }
  async function renameVersion(v) {
    const label = await ask("Rename version", "Label", v.label);
    if (!label) return;
    await x(`UPDATE ${T("versions")} SET label = $1 WHERE id = $2`, [label, v.id]);
    changed();
    await draw();
  }

  // ---------- search on the right ----------
  const opts = (rows, any) => [["", any || "Any"], ...rows.map((r) => (Array.isArray(r) ? r : [r, r]))];
  const YGO_SUBS = { monster: ["Normal", "Effect", "Ritual", "Fusion", "Synchro", "Xyz", "Link", "Pendulum", "Tuner", "Flip", "Gemini", "Spirit", "Toon", "Union"], spell: ["Normal", "Quick-Play", "Continuous", "Equip", "Field", "Ritual"], trap: ["Normal", "Continuous", "Counter"] };
  const ASPECTS = ["Vigilance", "Command", "Aggression", "Cunning", "Heroism", "Villainy"];
  const ORDER = { yugioh: [["name", "A–Z"], ["level", "Level"], ["atk", "ATK"], ["def", "DEF"], ["new", "Newest"]], swu: [["name", "A–Z"], ["cost", "Cost"], ["power", "Power"], ["hp", "HP"]], pokemon: [["set", "Newest"], ["name", "A–Z"], ["type", "Type"], ["rarity", "Rarity"]] };
  const state = (game) => (S[game] ||= { f: { legal: true, order: ORDER[game][0][0] }, rows: null, total: 0 });
  function drawSearch() {
    const d = B.d;
    const { game } = d;
    const s = state(game);
    const { f } = s;
    let timer = 0;
    const soon = (now) => { clearTimeout(timer); timer = setTimeout(() => search().catch(fail), now ? 0 : 200); };
    const text = (key, placeholder) => { const i = h("input", { class: "input input-sm", placeholder, value: f[key] || "", "aria-label": placeholder }); i.oninput = () => { f[key] = i.value; soon(); }; i.onkeydown = (e) => { if (e.key === "Enter") soon(true); }; return i; };
    const sel = (key, label, rows, after) => { const i = h("select", { class: "select select-sm", "aria-label": label }, rows.map(([v, t]) => option(v, t, (f[key] || "") === v))); i.onchange = () => { f[key] = i.value; if (after) after(); soon(true); }; return i; };
    const num = (key, label) => { const i = h("input", { class: "input input-sm", type: "number", min: 0, value: f[key] ?? "", "aria-label": label }); i.oninput = () => { f[key] = i.value; soon(); }; return i; };
    const span = (key, label) => h("div", { class: "b-range" }, num(`${key}Min`, `${label} at least`), h("span", { class: "text-xs" }, `≤ ${label} ≤`), num(`${key}Max`, `${label} at most`));
    const line = (label, ...els) => h("div", { class: "b-line" }, h("span", { class: "text-xs muted" }, label), ...els);
    const check = (key, label) => { const i = h("input", { type: "checkbox", class: "checkbox checkbox-xs" }); i.checked = !!f[key]; i.onchange = () => { f[key] = i.checked; soon(true); }; return h("label", { class: "row-tight text-xs" }, i, label); };
    const again = () => drawSearch();
    const cat = B.cat || { races: [], traits: [], sets: [] };
    const sets = h("datalist", { id: "b-traits" }, cat.traits.map((t) => h("option", { value: t })));
    const lines = {
      yugioh: () => [
        line("Card", sel("card", "Card", opts([["monster", "Monster"], ["spell", "Spell"], ["trap", "Trap"]]), () => { f.sub = ""; if (f.card === "spell" || f.card === "trap") for (const k of ["race", "attribute", "levelMin", "levelMax", "atkMin", "atkMax", "defMin", "defMax"]) f[k] = ""; again(); }),
          sel("sub", "Kind", opts(f.card ? YGO_SUBS[f.card] : [...new Set(Object.values(YGO_SUBS).flat())]))),
        ...(f.card === "spell" || f.card === "trap" ? [] : [
          line("Type", sel("race", "Type", opts(cat.races)), sel("attribute", "Attribute", opts(["DARK", "DIVINE", "EARTH", "FIRE", "LIGHT", "WATER", "WIND"], "Any attribute"))),
          span("level", "Level / Rank / Link"), span("atk", "ATK"), span("def", "DEF")]),
      ],
      swu: () => [
        line("Card", sel("card", "Card", opts([["leader", "Leader"], ["base", "Base"], ["unit", "Unit"], ["event", "Event"], ["upgrade", "Upgrade"]])), sel("arena", "Arena", opts(["Ground", "Space"], "Any arena"))),
        line("Aspect", sel("aspect", "Aspect", opts(ASPECTS)), sel("aspect2", "Second aspect", opts(ASPECTS, "and…"))),
        line("", sel("aspect3", "Third aspect", opts(ASPECTS, "and a third…"))),
        line("Trait", (() => { const i = text("trait", "e.g. IMPERIAL"); i.setAttribute("list", "b-traits"); return i; })(), sel("set", "Set", opts(cat.sets, "Any set"))),
        span("cost", "Cost"), span("power", "Power"), span("hp", "HP"),
      ],
      pokemon: () => [
        line("Card", sel("card", "Card", opts([["pokemon", "Pokémon"], ["item", "Item"], ["supporter", "Supporter"], ["tool", "Tool"], ["stadium", "Stadium"], ["basic", "Basic Energy"], ["special", "Special Energy"]])), sel("energy", "Type", opts(Object.entries(C.ENERGY), "Any type"))),
        line("Stage", sel("stage", "Stage", opts([["basic", "Basic"], ["stage1", "Stage 1"], ["stage2", "Stage 2"], ["vmax", "VMAX"], ["vstar", "VSTAR"], ["mega", "Mega"]])), sel("mech", "Rule", opts([["ex", "ex"], ["v", "V"], ["gx", "GX"], ["ace-spec", "ACE SPEC"], ["radiant", "Radiant"], ["prism-star", "Prism Star"]], "Any rule"))),
        line("Set", text("set", "Code or name")),
        span("hp", "HP"), span("rc", "Retreat"),
      ],
    }[game]();
    const custom = d.format && !L.FORMATS[game].includes(d.format);
    const fmt = h("select", { class: "select select-sm", "aria-label": "Format" }, [...L.FORMATS[game], ...(custom ? [d.format] : [])].map((y) => option(y, y, y === d.format)), d.format ? null : option("", "No format", true), option("custom", "Custom…"));
    fmt.onchange = safe(async () => {
      const to = fmt.value === "custom" ? await ask("Custom format", "Format name", custom ? d.format : "") : fmt.value;
      if (to) { await x(`UPDATE ${T("decks")} SET format = $1 WHERE id = $2`, [to, d.id]); changed(); }
      await draw();
    });
    fill($("b-search"),
      h("div", { class: "b-form" },
        line("Name", Object.assign(text("name", "Search cards"), { type: "search" })), sets,
        h("details", { class: "b-more", open: !!s.open, ontoggle: (e) => (s.open = e.target.open) }, h("summary", { class: "btn btn-sm" }, "Filters"), h("div", { class: "b-form" },
        line("Text", text("text", "Words on the card")), ...lines,
        h("div", { class: "row b-opts" }, line("Order", sel("order", "Order", ORDER[game])), h("span", { class: "spacer" }), h("button", { class: "btn btn-xs btn-ghost", onclick: () => { s.f = { legal: f.legal, order: f.order, mine: f.mine }; drawSearch(); search().catch(fail); } }, "Clear filters")))),
        C.knowsFormat(game, d.format) ? check("legal", `Only cards in ${d.format}`) : null,
        game === "swu" ? check("mine", "Only my leader and base's aspects") : null),
      h("div", { class: "b-found text-xs muted", id: "b-found", role: "status" }), h("div", { class: "b-results", id: "b-results", onscroll: grow }),
      h("div", { class: "b-line b-format" }, h("span", { class: "text-xs muted" }, "Format"), fmt));
    drawResults();
  }
  /** Run the search. */
  async function search() {
    const d = B.d;
    if (!d) return;
    const s = state(d.game);
    if (!B.cat) return drawResults();
    const asked = Object.entries(s.f).some(([k, v]) => v && !["legal", "order"].includes(k));
    const icons = C.deckAspects(B.list.filter((e) => e.section === "leader" || e.section === "base").map(find).filter(Boolean));
    s.rows = asked ? C.filterCards(B.cat.cards, s.f, d.format, icons) : null;
    s.total = s.rows ? s.rows.length : 0;
    drawResults();
  }
  const drawFound = (s) => fill($("b-found"), s.rows ? `${s.total} ${s.total === 1 ? "card" : "cards"}` : "");
  function drawResults() {
    const box = $("b-results");
    if (!box || !B.d) return;
    const s = state(B.d.game);
    drawFound(s);
    seen.disconnect();
    box.scrollTop = 0;
    const none = !s.rows || !s.rows.length;
    const note = !B.cat ? B.catNote : !s.rows ? TOUCH ? "Type a name or pick a filter. Tap + to add a card, or tap the card to read it." : "Type a name or pick a filter. Right-click a card, double-click it or drag it to add it to the deck." : none ? "No cards match. Try fewer filters." : "";
    fill(box, note ? h("p", { class: "muted text-xs b-note", id: "b-note" }, note) : null);
    if (!note) grow();
  }
  /** Keep the results filled a little past what's on screen: more rows as you scroll down. */
  function grow() {
    const box = $("b-results");
    if (!box || !B.d) return;
    const s = state(B.d.game);
    if (!s.rows) return;
    while (box.scrollTop + box.clientHeight * 2 > box.scrollHeight - 40) {
      const from = box.querySelectorAll(".bt").length;
      const cards = s.rows.slice(from, from + BATCH);
      if (!cards.length) break;
      for (const c of cards) {
        const el = tile({ ...C.toEntry(c), section: C.sectionFor(c, "main") }, "", c, [h("span", { class: "b-have" }), h("button", { class: "b-add btn btn-xs btn-primary", tabindex: "-1", title: "Add to the deck", "aria-label": `Add ${c.name}` }, "+")]);
        box.append(el);
        shape(el);
        seen.observe(el);
      }
      markCounts(from);
      if (!box.clientHeight) return; // hidden: one batch will do
    }
  }
  // Pictures load when a result scrolls into view.
  const seen = new IntersectionObserver((rows) => {
    for (const { target: el, isIntersecting } of rows) {
      if (isIntersecting && B.d && !el.querySelector("img")) showPicture(el, B.d.game, meta.get(el).e, "SM");
    }
  }, { rootMargin: "150px" });
  /** On each search result: how many the deck already has. */
  function markCounts(from = 0) {
    for (const el of [...document.querySelectorAll("#b-results .bt")].slice(from)) {
      const n = C.copiesOf(B.list, meta.get(el).e);
      el.querySelector(".b-have").textContent = n || "";
    }
  }

  // ---------- pointing, clicking, dragging, keys ----------
  const view = $("dk-cards");
  const tileAt = (t) => { const el = t && t.closest && t.closest(".bt"); return el && meta.has(el) ? el : null; };
  let hoverTimer = 0;
  view.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch" || drag) return;
    const el = tileAt(e.target);
    clearTimeout(hoverTimer);
    if (el) hoverTimer = setTimeout(() => hover(meta.get(el)), 60);
    else if (B.picked && B.shown !== B.picked) hoverTimer = setTimeout(() => hover(B.picked), 250);
  });
  view.addEventListener("focusin", (e) => { const el = tileAt(e.target); if (el && el.matches(":focus-visible")) hover(meta.get(el)); });
  let dragged = false;
  view.addEventListener("click", (e) => {
    if (dragged) { dragged = false; return; }
    const el = tileAt(e.target);
    if (!el) return;
    if (e.target.closest(".b-flip")) flip(meta.get(el).e);
    const adding = e.target.closest(".b-add");
    if (adding) addFrom(meta.get(el));
    pick(meta.get(el));
    if (!adding && !e.target.closest(".b-flip")) view.classList.add("sheet"); // only phones show it as one
  });
  view.addEventListener("dblclick", (e) => { const el = tileAt(e.target); if (el && !meta.get(el).section && !e.target.closest(".b-add, .b-flip")) addFrom(meta.get(el)); });
  // Right-click takes a card out of the deck, or adds one from the search, as on Dueling Book; Shift + right-click (or the menu key) opens the menu.
  view.addEventListener("contextmenu", (e) => {
    const el = tileAt(e.target);
    if (el && lastPointer === "touch") return e.preventDefault(); // holding a card drags it
    if (!el || e.button !== 2 || e.shiftKey) return;
    e.preventDefault();
    if (drag) return;
    const m = meta.get(el);
    if (m.section) setList(C.removeAt(B.list, m.i)); else addFrom(m);
  });
  // Dragging uses pointer events: they work for mouse and touch alike. With a finger, hold a card first. The other cards make room while you drag.
  let lastPointer = "";
  let hold = null; // a finger resting on a card
  let holdTimer = 0;
  view.addEventListener("pointerdown", (e) => (lastPointer = e.pointerType), true);
  let drag = null; // { m, el, x, y, ghost, mark (the card's place in the deck), home, plan }
  view.addEventListener("dragstart", (e) => e.preventDefault());
  view.addEventListener("pointerdown", (e) => {
    dragged = false;
    const el = tileAt(e.target);
    if (!el || e.button !== 0 || e.target.closest(".b-add, .b-flip")) return;
    const start = { m: meta.get(el), el, x: e.clientX, y: e.clientY, ghost: null, id: e.pointerId };
    clearTimeout(holdTimer);
    hold = null;
    if (e.pointerType !== "touch") { drag = start; return; }
    // A finger scrolls, unless it stays on the card a moment first.
    hold = start;
    holdTimer = setTimeout(() => {
      if (!hold || !hold.el.isConnected) return;
      drag = hold;
      hold = null;
      if (navigator.vibrate) navigator.vibrate(15);
      lift();
      aim();
    }, 350);
  });
  view.addEventListener("touchmove", (e) => { if (drag && drag.ghost && e.cancelable) e.preventDefault(); }, { passive: false });
  /** A one-line zone gets a column for each card, however many. */
  function fitCols(cells) {
    const cols = Number(cells.dataset.cols);
    if (cols && !B.stacked) cells.style.gridTemplateColumns = `repeat(${Math.max(cols, cells.querySelectorAll(".bt").length)}, minmax(0, 1fr))`;
  }
  /** What follows a card, or its whole stack. */
  function pastStack(t) {
    let next = t.nextSibling;
    while (next && (next === drag.mark || (next.classList.contains("dup") && L.cardId(meta.get(next).e) === L.cardId(meta.get(t).e)))) next = next.nextSibling;
    return next;
  }
  function putMark(cells, before) {
    const { mark, home } = drag;
    const was = mark.parentElement;
    if (was === cells && (mark.nextSibling === before || mark === before)) return;
    cells.insertBefore(mark, before);
    mark.classList.toggle("b-new", !home || cells !== home.cells);
    if (was && was !== cells) fitCols(was);
    fitCols(cells);
  }
  /** Take the card's place back out: to where it came from, or away for one from the search. */
  function unmark() {
    const { mark, home } = drag;
    if (home) return putMark(home.cells, home.next);
    const was = mark.parentElement;
    mark.remove();
    if (was) fitCols(was);
  }
  /** Where the card would go at this point: drag.plan = { to, zone, pos } or { remove } or null. */
  function aim() {
    const { x, y, m } = drag;
    const el = document.elementFromPoint(x, y);
    let zone = el && el.closest("[data-zone]");
    drag.plan = null;
    if (zone) {
      const to = C.sectionFor(cardOrRow(m), zone.dataset.zone);
      const own = zone.dataset.sections.split(" ").includes(to);
      if (!own) { // an extra deck card over the main deck: it goes to its own row
        unmark();
        zone = [...view.querySelectorAll("[data-zone]")].find((z) => z.dataset.sections.split(" ").includes(to)) || null;
        if (to !== m.section) drag.plan = { to };
      } else {
        const cells = zone.querySelector(".b-cells");
        const others = [...cells.querySelectorAll(".bt")].filter((t) => t !== drag.mark && !t.classList.contains("dup"));
        const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        if (!others.length) putMark(cells, cells.firstChild);
        else if (el.closest(".b-slot")) putMark(cells, pastStack(others[others.length - 1]));
        else if (drag.mark.parentElement !== cells || !inside(drag.mark.getBoundingClientRect())) {
          let best = null;
          for (const t of others) {
            const r = t.getBoundingClientRect();
            const far = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
            if (!best || far < best.far) best = { t, r, far };
          }
          putMark(cells, x < (best.r.left + best.r.right) / 2 ? best.t : pastStack(best.t));
        }
        drag.plan = { to, sections: zone.dataset.sections.split(" "), pos: [...cells.querySelectorAll(".bt")].indexOf(drag.mark) };
      }
    } else {
      unmark();
      if (m.section && el && !el.closest("#b-mid")) drag.plan = { remove: true };
    }
    for (const z of view.querySelectorAll("[data-zone]")) z.classList.toggle("over", z === zone);
    drag.ghost.classList.toggle("off", !!(drag.plan && drag.plan.remove));
  }
  /** Near the top or bottom of the deck, scroll it. */
  function scrollNear() {
    if (!drag || !drag.ghost) return;
    const box = view.querySelector(".b-zones");
    const r = box.getBoundingClientRect();
    if (drag.x > r.left && drag.x < r.right && drag.y > r.top - 10 && drag.y < r.bottom + 10) {
      const by = drag.y < r.top + 40 ? -10 : drag.y > r.bottom - 40 ? 10 : 0;
      const was = box.scrollTop;
      if (by) box.scrollTop += by;
      if (box.scrollTop !== was) aim();
    }
    requestAnimationFrame(scrollNear);
  }
  /** Pick the card up: a copy follows the pointer, and its place in the deck stays marked. */
  function lift() {
      const { el, m } = drag;
      const r = el.getBoundingClientRect();
      drag.ghost = el.cloneNode(true);
      drag.ghost.classList.add("b-ghost");
      drag.ghost.style.width = `${r.width}px`;
      drag.ghost.style.height = `${r.height}px`;
      drag.dx = drag.x - r.left;
      drag.dy = drag.y - r.top;
      drag.home = m.section ? { cells: el.parentElement, next: el.nextSibling } : null;
      drag.mark = m.section ? el : el.cloneNode(true);
      const under = drag.home && drag.home.next;
      if (under && under.classList && under.classList.contains("dup")) under.classList.remove("dup"); // the next copy of its stack shows
      drag.mark.classList.add("b-mark");
      document.body.append(drag.ghost);
      document.body.classList.add("b-dragging");
      view.classList.toggle("b-taking", !!m.section);
      drag.ghost.style.transform = `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px)`;
      requestAnimationFrame(scrollNear);
  }
  window.addEventListener("pointermove", (e) => {
    if (hold && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) { hold = null; clearTimeout(holdTimer); }
    if (!drag || e.pointerId !== drag.id) return;
    if (!(e.buttons & 1) || !drag.el.isConnected) return endDrag();
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      lift();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.ghost.style.transform = `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px)`;
    aim();
  });
  function endDrag() {
    hold = null;
    clearTimeout(holdTimer);
    if (drag && drag.ghost) {
      unmark();
      drag.mark.classList.remove("b-mark", "b-new");
      drag.ghost.remove();
    }
    document.body.classList.remove("b-dragging");
    view.classList.remove("b-taking");
    for (const z of view.querySelectorAll("[data-zone].over")) z.classList.remove("over");
    drag = null;
  }
  /** A stack taken apart by a drag that changed nothing goes back together. */
  const restack = () => { if (B.stacked) drawMiddle(); };
  window.addEventListener("pointerup", (e) => {
    if (hold) { hold = null; clearTimeout(holdTimer); }
    if (!drag || e.button !== 0 || e.pointerId !== drag.id) return;
    const { m, ghost, plan, el } = drag;
    const live = el.isConnected;
    endDrag();
    if (!ghost) return;
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    if (!plan || !live) return restack();
    if (plan.remove) return setList(C.removeAt(B.list, m.i));
    if (!m.section) return addFrom(m, plan.to, plan);
    if (!plan.sections) return setList(C.move(B.list, m.e, m.section, plan.to));
    const next = C.place(B.list, m.e, plan.to, plan.sections, plan.pos, m.i);
    if (JSON.stringify(next) !== JSON.stringify(B.list)) setList(next); else restack();
  });
  window.addEventListener("pointercancel", () => { const had = drag && drag.ghost; endDrag(); if (had) restack(); });
  document.addEventListener("keydown", (e) => {
    if (!view.offsetParent || document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); return undo(); }
    const el = tileAt(e.target);
    if (!el || e.ctrlKey || e.altKey || e.metaKey) return;
    const m = meta.get(el);
    if (e.key === "+" || e.key === "=") addFrom(m);
    else if ((e.key === "-" || e.key === "Delete" || e.key === "Backspace") && m.section) setList(C.removeAt(B.list, m.i));
    else if (e.key === "Enter" || e.key === " ") { if (m.section) pick(m); else addFrom(m); } else return;
    e.preventDefault();
  });
  platform.menu.onContext((ctx) => {
    const el = tileAt(ctx.target);
    if (!el) return [];
    const m = meta.get(el);
    const c = cardOrRow(m);
    const n = B.list.filter((y) => y.section === m.section && L.cardId(y) === L.cardId(m.e)).reduce((a, y) => a + y.qty, 0);
    const turn = canFlip(m.e) ? [{ id: "flip", label: "Show the other side", run: () => flip(m.e) }] : [];
    if (!m.section) return turn.concat(targets(c).map((s) => ({ id: `add-${s}`, label: `Add to ${s === "side" ? "side" : s === "extra" ? "extra deck" : "deck"}`, run: () => addFrom(m, s) })));
    return [...turn, { id: "more", label: "Add another copy", run: () => addFrom(m) },
      ...targets(c).filter((s) => s !== m.section).map((s) => ({ id: `to-${s}`, label: `Move one to ${L.SECTION_NAME[s].toLowerCase()}`, run: () => setList(C.move(B.list, m.e, m.section, s)) })),
      { id: "less", label: "Remove one", run: () => setList(C.removeAt(B.list, m.i)) },
      ...(n > 1 ? [{ id: "none", label: `Remove all ${n}`, danger: true, run: () => setList(C.remove(B.list, m.e, m.section, true)) }] : [])];
  });

  // ---------- phones: the deck and the search take turns, and a tapped card opens as a sheet ----------
  function showPane(p) {
    view.dataset.pane = p;
    view.classList.remove("sheet");
    for (const b of view.querySelectorAll(".b-panes button")) b.setAttribute("aria-pressed", String(b.dataset.pane === p));
    if (p === "search") grow();
  }
  const panes = () => h("div", { class: "b-panes join choice" }, [["deck", "Deck"], ["search", "Add cards"]].map(([p, t]) => h("button", { class: "btn join-item", "data-pane": p, "aria-pressed": String((view.dataset.pane || "deck") === p), onclick: () => showPane(p) }, t)));
  view.dataset.pane = "deck";

  // ---------- the other parts ----------
  /** Side plans are made in the planner, or as plain text for a list with no side deck to pick from. */
  async function editPlans(d, v) {
    if (B.list.some((c) => c.section === "side")) return openTool("side");
    await U.sidePlans(d, v);
    await draw();
  }
  async function drawMatchups(ms, games) {
    const { d, v } = B;
    const plans = v ? await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1 ORDER BY opp LIMIT 200`, [v.id]) : [];
    const rows = L.matchups(ms, games, 0);
    const [weak, goals] = await Promise.all([window.tcgInsight.weakSpots({ deckId: d.id }), window.tcgInsight.goalsPanel({ deckId: d.id, empty: true })]);
    if (B.d !== d) return;
    fill($("dk-matchups"), weak, goals,
      h("section", {}, head("Match win rate by opponent", h("span", { class: "muted text-sm" }, "Thin line: likely range for that many matches")), rows.length ? matchupRows(rows) : h("p", { class: "muted" }, "No finished matches with this deck yet.")),
      v ? h("section", {}, head(`Side plans for ${v.label}`, plans.length ? button("Open as a sheet", () => window.tcgInsight.sheet(d, v), "btn-sm") : null, button(plans.length ? "Edit side plans" : "Add a side plan", () => editPlans(d, v), "btn-sm")),
        plans.length ? h("div", { class: "pls" }, plans.map((p) => h("div", { class: "pl" }, h("b", { class: "pl-t" }, L.planTitle(plans, p)), h("b", {}, "In"), h("span", {}, p.cards_in || "Nothing"), h("b", {}, "Out"), h("span", {}, p.cards_out || "Nothing"), p.note ? [h("b", {}, "Note"), h("span", {}, p.note)] : null)))
          : h("p", { class: "muted" }, "Write down what to swap in and out against a deck. It comes up before game 2 when you log a match.")) : null);
  }
  function drawVersions(ms, games) {
    const { vs, v } = B;
    const steps = new Map(L.versionSteps(ms, games, vs).map((s) => [s.version_id, s]));
    const made = (y) => (y.created_at ? when(new Date(y.created_at - new Date(y.created_at).getTimezoneOffset() * 60000).toISOString().slice(0, 10)) : "");
    const row = (y, i) => {
      const mine = ms.filter((m) => m.version_id === y.id && m.result);
      const r = { w: mine.filter((m) => m.result === "win").length, n: mine.length };
      const s = steps.get(y.id);
      const dif = i ? L.diff(U.listOf(vs[i - 1]), U.listOf(y)).map((c) => `${c.to > c.from ? "+" : "−"}${Math.abs(c.to - c.from)} ${c.name}`) : [];
      return h("div", { class: "vr" }, h("b", { class: "vr-l" }, y.label), h("div", {}, h("p", {}, y.change_note || (i ? dif.length ? "" : "No list change" : "First version")), dif.length ? h("p", { class: "text-sm" }, dif.join(", ")) : null,
        h("p", { class: "muted text-sm" }, [made(y), s && s.matchDelta != null ? `${s.matchDelta < 0 ? "−" : "+"}${Math.abs(s.matchDelta)} points in matches` : ""].filter(Boolean).join(", ")),
        h("div", { class: "row vr-go" }, y === v ? h("span", { class: "muted text-sm" }, "Open now") : button("Open", async () => { D.versionId = y.id; D.part = "cards"; await draw(); }, "btn-xs"), button("Rename", () => renameVersion(y), "btn-xs btn-ghost"))),
      r.n ? track(r) : h("span", { class: "muted text-sm" }, "No matches"), h("span", { class: "r num" }, r.n ? [h("b", {}, pctOf(r)), h("br"), h("span", { class: "muted text-sm" }, recOf(r))] : null));
    };
    fill($("dk-versions"), h("section", {}, head("Which change helped", vs.length > 1 ? button("Compare two versions", () => window.tcgInsight.compare(B.d), "btn-sm") : null), vs.length ? vs.map(row).reverse() : h("p", { class: "muted" }, "Save the list and it becomes the first version.")));
  }

  // ---------- the page ----------
  const PARTS = [["cards", "Cards"], ["matchups", "Matchups"], ["hands", "Test hands"], ["tools", "Tools"], ["versions", "Versions"]];
  let drawRun = 0;
  async function draw() {
    const run = ++drawRun;
    await flushDraft();
    const d = (await U.decks()).find((y) => y.id === D.id) || null;
    if (!d) return U.showTab("decks");
    const vs = await U.versions(d.id);
    const v = vs.find((y) => y.id === D.versionId) || vs[vs.length - 1] || null;
    const draft = await platform.settings.get(`draft:${v ? v.id : `deck${d.id}`}`);
    const all = await U.loadAll(d.game);
    const stacked = (await platform.settings.get("stacked")) !== false;
    if (run !== drawRun) return;
    const ms = all.matches.filter((m) => m.deck_id === d.id);
    const same = B.d && B.d.id === d.id && (B.v ? B.v.id : null) === (v ? v.id : null);
    const sameGame = B.d && B.d.game === d.game && $("b-search") && B.d.format === d.format;
    D.versionId = v ? v.id : null;
    const list = rowsOf(v).map((e) => ({ ...e, section: e.section || L.SECTIONS[d.game][0] }));
    const was = JSON.stringify(B.list);
    Object.assign(B, { d, vs, v, stacked, saved: JSON.stringify(list), list: Array.isArray(draft) ? draft : list });
    if (!same) { B.hist = []; B.picked = null; B.shown = null; }
    drawn = "";
    platform.settings.set("lastDeck", d.id).catch(() => {});
    if (!PARTS.some(([p]) => p === D.part)) D.part = "cards";
    const s = L.summary(ms, all.games);
    const num = (r, t) => h("div", {}, h("b", { class: "num" }, pctOf(r)), h("span", {}, t));
    fill($("dk-head"), h("button", { class: "ic dh-back", "aria-label": "Back to decks", onclick: () => U.showTab("decks") }, "‹"),
      h("div", { class: "dh-name" }, h("h1", {}, d.name), h("p", { class: "muted" }, [L.GAMES[d.game], d.format, v && v.label, d.active ? "" : "retired"].filter(Boolean).join(", "))),
      s.matches.n ? h("div", { class: "st" }, num(s.matches, `${recOf(s.matches)} matches`), num(s.first, "going first"), num(s.second, "going second")) : null);
    $("dk-tabs").replaceChildren(...seg(PARTS, D.part, (p) => { D.part = p; draw().catch(fail); }).children);
    for (const [p] of PARTS) $(`dk-${p}`).classList.toggle("hidden", p !== D.part);
    $("dk-strip").classList.toggle("hidden", D.part !== "cards");
    document.querySelector("main").classList.toggle("fit", D.part === "cards");
    drawButtons();
    if (!same || was !== JSON.stringify(B.list)) told();
    if (D.part === "matchups") return drawMatchups(ms, all.games);
    if (D.part === "versions") return drawVersions(ms, all.games);
    if (D.part === "tools") return window.tcgDeckTools.drawPart($("dk-tools"));
    if (D.part === "hands") { window.tcgLab.show(d.id, v ? v.id : null, dirty()); return window.tcgLab.draw(); }
    if (!sameGame) {
      fill(view, panes(), h("div", { class: "b-left" }, h("button", { class: "b-close btn btn-sm btn-circle", "aria-label": "Close the card", onclick: () => view.classList.remove("sheet") }, "✕"), h("div", { id: "b-card", class: "b-card" })), h("div", { id: "b-mid", class: "b-mid" }), h("div", { id: "b-search", class: "b-search" }));
    }
    loadCatalogue(d.game);
    if (!B.picked && B.list.length) B.picked = B.shown = { e: B.list[0], section: B.list[0].section, c: null };
    drawMiddle();
    drawPreview();
    if (!sameGame) { drawSearch(); search().catch(fail); } else markCounts();
    await window.tcgDeckTools.drawStrip($("dk-strip"), () => openTool());
  }
  /** Go to the Tools part; tool and row: which one, and the card to look up. */
  function openTool(tool, row) {
    if (tool) window.tcgDeckTools.aim(tool, row);
    D.part = "tools";
    return draw();
  }
  /** The game's card list: at once when it's here already, else after a one-off download. */
  function loadCatalogue(game) {
    if (B.catFor === game && (B.cat || B.loading)) return;
    Object.assign(B, { cat: null, catFor: game, catNote: "Opening the card list…", loading: true });
    const note = (t) => { if (B.catFor !== game) return; B.catNote = t; const el = $("b-note"); if (el && !B.cat) el.textContent = t; };
    const p = C.load(game, (n, of) => note(`Getting every card, once: ${n} of ${of}${game === "swu" ? " sets" : ""}…`));
    B.ready = p.catch(() => {});
    p.then((cat) => {
      if (B.catFor !== game) return;
      B.cat = cat;
      B.loading = false;
      if (!cat || !B.d || B.d.game !== game || !$("b-mid")) return;
      drawn = "";
      drawMiddle();
      drawPreview();
      drawSearch();
      return search();
    }).catch((e) => { if (B.catFor === game) B.loading = false; note(`Couldn't get the card list (${String((e && e.message) || e)}). Open this deck again to retry; your decks still work.`); });
  }

  addEventListener("pagehide", () => flushDraft().catch(() => {}));
  window.tcgDecks = Object.freeze({
    draw,
    /** What's open: the deck, its version, the list as edited (treat it as read-only) and the card list's find. */
    current: () => (B.d ? { deck: B.d, version: B.v, list: B.list, saved: !dirty(), find } : null),
    /** Change the open list, as one step that Undo takes back. */
    setList: (list) => setList(list),
  });
})();
