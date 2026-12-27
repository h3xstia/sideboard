// The pieces every page is made of (window.tcgParts): card pictures, a deck's picture, win rate bars, match rows.
(() => {
  "use strict";
  const L = window.tcgLogic;
  const M = window.tcgTools;
  const { h, fail } = window.tcgUI;
  const pctOf = (r) => (r && r.n ? `${Math.round((100 * r.w) / r.n)}%` : "–");
  const recOf = (r) => `${r.w}–${r.n - r.w}`;

  /** A row of words to pick one from, the picked one underlined: opts [[value, text]]. */
  function seg(opts, value, onPick, label) {
    const box = h("div", { class: "seg", role: "group", "aria-label": label });
    box.append(...opts.map(([v, t]) => h("button", { "data-v": v, "aria-pressed": String(v === value), onclick: () => { for (const b of box.children) b.setAttribute("aria-pressed", String(b.dataset.v === String(v))); onPick(v); } }, t)));
    return box;
  }

  // ---------- cards ----------
  const GLYPH = {
    monster: "M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z", unit: "M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z", pokemon: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 6a4 4 0 1 1 0 8 4 4 0 0 1 0-8z",
    energy: "M13 2L4 14h6l-1 8 9-12h-6z", trainer: "M5 3h14v18H5zM8 7v2h8V7zm0 4v2h8v-2z", leader: "M3 7l5 4 4-7 4 7 5-4-2 12H5z", base: "M4 21V9l8-6 8 6v12h-6v-6h-4v6z",
  };
  const KIND = { pokemon: "Pokémon", trainer: "Trainer", energy: "Energy", leader: "Leader", base: "Base" };
  /** Where a card's upright picture is; "" if it can't be known. small: the smaller file. */
  function pictureOf(game, e, small) {
    const urls = window.tcgPics.urlsOf(game, e);
    const url = urls[urls.length - 1] || ""; // a leader's unit side stands upright, like other cards
    return !small ? url : game === "pokemon" ? url.replace(/_LG\.png$/, "_SM.png") : game === "yugioh" ? url.replace("/cards/", "/cards_small/") : url;
  }
  // Star Wars pictures only come large (up to 1120 × 1560). Some browsers shrink a picture that much by skipping pixels, which
  // leaves the text and lines jagged. So a picture shown at under half its size gets a copy drawn over it, made by halving.
  const shrunk = new Map(); // "address size" → small canvas, the last used at the end
  let turn = Promise.resolve(); // one at a time, so that opening a deck doesn't hold up the page
  async function shrink(img, w, hgt) {
    const key = `${img.src} ${w}`;
    let c = shrunk.get(key);
    if (!c) {
      const big = await createImageBitmap(img); // decodes away from the page's own work
      let from = big, fw = big.width, fh = big.height;
      while (fw > w) {
        const nw = fw >= 2 * w ? Math.ceil(fw / 2) : w, nh = fw >= 2 * w ? Math.ceil(fh / 2) : hgt;
        const to = h("canvas", { width: nw, height: nh });
        const g = to.getContext("2d");
        g.imageSmoothingQuality = "high";
        g.drawImage(from, 0, 0, fw, fh, 0, 0, nw, nh);
        [from, fw, fh] = [to, nw, nh];
      }
      big.close();
      c = from;
    }
    shrunk.delete(key);
    shrunk.set(key, c);
    if (shrunk.size > 160) shrunk.delete(shrunk.keys().next().value);
    return c;
  }
  /** Keep a sharp copy over a loaded card picture, made for the size it's shown at. */
  function sharpen(img) {
    if (!window.ResizeObserver || !window.createImageBitmap) return;
    let over = null, had = 0;
    const put = (c) => {
      if (!img.isConnected) return;
      const next = h("canvas", { class: "sharp", width: c.width, height: c.height, "aria-hidden": "true" });
      next.getContext("2d").drawImage(c, 0, 0);
      const { objectFit, objectPosition } = getComputedStyle(img);
      Object.assign(next.style, { objectFit, objectPosition });
      if (over) over.remove();
      img.after(next);
      over = next;
    };
    new ResizeObserver(() => {
      const { naturalWidth: nw, naturalHeight: nh, clientWidth: cw, clientHeight: ch } = img;
      if (!cw || !ch || !nw) return;
      const fit = getComputedStyle(img).objectFit === "cover" ? Math.max : Math.min;
      const k = fit(cw / nw, ch / nh) * (window.devicePixelRatio || 1);
      const w = Math.round(nw * k * 1.4), hgt = Math.round(nh * k * 1.4); // a little to spare looks crisper than an exact fit
      if (w === had) return;
      had = w;
      if (k > 0.5) { if (over) over.remove(); over = null; return; }
      const ready = shrunk.get(`${img.src} ${w}`);
      if (ready) return put(ready);
      turn = turn.then(async () => { if (had === w && img.isConnected) put(await shrink(img, w, hgt)); }).catch(() => {}); // the picture itself still shows
    }).observe(img);
  }

  /** A card: drawn with its name, and its picture over that once it has loaded. e: a list row, or null for a plain one. */
  function card(game, e, { small = true, name } = {}) {
    const said = name || (e && e.name) || "";
    const kind = (e && e.section) || "";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", GLYPH[kind] || GLYPH[{ pokemon: "pokemon", swu: "unit" }[game]] || GLYPH.monster);
    svg.append(path);
    const el = h("span", { class: kind === "base" ? "cd across" : "cd" }, h("span", { class: "dr" }, h("b", {}, said), h("i", {}, svg), h("em", {}, KIND[kind] || L.GAMES[game])));
    const url = e ? pictureOf(game, e, small) : "";
    if (url) {
      const img = h("img", { src: url, alt: "", decoding: "async", loading: "lazy" });
      img.onload = () => { el.classList.add("has-pic"); sharpen(img); };
      img.onerror = () => img.remove();
      el.append(img);
    }
    return el;
  }
  /** A deck's cards, the best to show first: its leader, then those whose names are most like the deck's, then as listed. */
  function ranked(deck, list) {
    const words = (s) => String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
    const mine = new Set(words(`${deck.name} ${deck.archetype || ""}`));
    const upright = list.filter((e) => e.section !== "base" && e.section !== "energy" && pictureOf(deck.game, e));
    const score = (e) => (e.section === "leader" ? 100 : 0) + 4 * words(e.name).filter((w) => mine.has(w)).length + (deck.game === "pokemon" && e.section === "pokemon" ? 1 : 0) + (deck.game === "pokemon" && /\b(ex|V|VSTAR|VMAX|GX)$/.test(e.name || "") ? 1 : 0);
    return upright.sort((a, b) => score(b) - score(a));
  }
  const coverOf = (deck, list) => ranked(deck, list)[0] || null;
  /** One tilted card. */
  const tilted = (deck, list, opts) => h("span", { class: "tilt" }, card(deck.game, coverOf(deck, list || []), { name: deck.name, ...opts }));

  // ---------- win rates ----------
  /** A bar from 50%: right of the middle for winning, left for losing; the thin line is the likely range. */
  function track(r) {
    const p = r.w / r.n;
    const [a, b] = M.wilson(r.w, r.n, 1.28);
    const line = h("u", { style: `left:${100 * a}%;width:${100 * (b - a)}%` });
    const bar = h("i", { class: p >= 0.5 ? "" : "m", style: p >= 0.5 ? `left:50%;width:${Math.max(0.6, 100 * (p - 0.5))}%` : `left:${100 * p}%;width:${100 * (0.5 - p)}%` });
    return h("span", { class: "trk", title: `Won ${r.w} of ${r.n}. Likely between ${Math.round(100 * a)}% and ${Math.round(100 * b)}%.` }, bar, line);
  }
  /** Matchup rows from tcgLogic.matchups: name, bar, win rate and record. Each opens to its games. */
  function matchupRows(rows) {
    return h("div", { class: "mrs" }, rows.map((r) => h("details", { class: "mrd" },
      h("summary", { class: "mr" }, h("span", { class: "mr-name" }, r.opp), track(r.matches), h("b", { class: "r num" }, pctOf(r.matches)), h("span", { class: "r num muted text-sm" }, recOf(r.matches))),
      h("p", { class: "muted text-sm mr-more" }, `Games ${L.pctText(r.games)}. Going first ${L.pctText(r.first)}, going second ${L.pctText(r.second)}.`))));
  }
  /** Small upright marks, one per match, filled for a win: the oldest first. */
  function pips(matches) {
    const won = matches.filter((m) => m.result === "win").length;
    return h("span", { class: "pips", role: "img", "aria-label": `Last ${matches.length}: ${won} won` }, matches.map((m) => h("i", { class: m.result === "win" ? "w" : "" })));
  }

  // ---------- matches ----------
  const dayOf = (s) => new Date(`${s}T00:00`);
  /** "Today", "Yesterday", "12 Dec", and the year when it isn't this one. */
  function when(day) {
    if (!day) return "";
    const today = dayOf(window.tcgUI.today());
    const n = Math.round((dayOf(day) - today) / 86400000);
    if (n >= -1 && n <= 1) return ["Yesterday", "Today", "Tomorrow"][n + 1];
    const d = dayOf(day);
    return Number.isNaN(+d) ? day : d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
  }
  const score = (m) => h("span", { class: `sc num${m.result === "win" ? " w" : ""}`, title: L.resultWord(m.result) || "Not finished" }, String(m.score || "0-0").replaceAll("-", "–"));
  const button = (text, fn, cls) => h("button", { class: `btn ${cls || ""}`, onclick: () => Promise.resolve().then(fn).catch(fail) }, text);
  const link = (text, fn) => h("button", { type: "button", class: "lk", onclick: () => Promise.resolve().then(fn).catch(fail) }, text);
  const head = (title, ...right) => h("div", { class: "hd" }, h("h2", {}, title), ...right);

  window.tcgParts = Object.freeze({ seg, card, sharpen, ranked, tilted, track, matchupRows, pips, when, score, button, link, head, pctOf, recOf });
})();
