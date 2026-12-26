// Sharing a deck by link or QR code (window.tcgShare). The deck is inside the link, after "#deck=", so nothing is
// uploaded and only people with the link can see it. It holds the name, game, format and cards: no matches or notes.
(() => {
  "use strict";
  const F = window.tcgFeatures;
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, field, safe, openDlg, closeDlg } = U;
  const btn = (text, onclick, cls = "", more = {}) => h("button", { type: "button", class: `btn btn-sm ${cls}`, onclick, ...more }, text);
  const MAX = 20000; // characters; a real deck is a few hundred

  // ---------- packing ----------
  const pipe = async (bytes, stream, max) => {
    const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
    const parts = [];
    for (let n = 0; ;) {
      const { done, value } = await reader.read();
      if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
      n += value.length;
      if (n > max) { reader.cancel(); throw new Error("Too large"); } // a tiny link can unpack to gigabytes
      parts.push(value);
    }
  };
  const to64 = (b) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const from64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  async function link(d, list) {
    const code = to64(await pipe(new TextEncoder().encode(F.deckPack(d, L.merge(list))), new CompressionStream("deflate-raw"), 1e6));
    return `${location.origin}${location.pathname}#deck=${code}`;
  }
  /** A link, or just its code → { name, game, format, list }, with card names filled in where they can be. */
  async function read(text) {
    const code = (/#deck=([A-Za-z0-9_-]+)/.exec(text) || /^\s*([A-Za-z0-9_-]{20,})\s*$/.exec(text) || [])[1];
    if (!code || code.length > MAX) throw new Error("That isn't a Sideboard deck link.");
    let json;
    try { json = new TextDecoder().decode(await pipe(from64(code), new DecompressionStream("deflate-raw"), 100000)); } catch { throw new Error("That deck link is damaged. Ask for it again."); }
    const d = F.deckUnpack(json);
    try {
      if (d.game === "yugioh") d.list = await U.ygoNames(d.list);
      else { const { find } = await window.tcgCards.load(d.game); d.list = d.list.map((c) => { const hit = c.name ? null : find(c); return hit ? { ...c, name: hit.name } : c; }); }
    } catch (e) { console.warn(e); } // offline: the codes are enough to save it
    return d;
  }

  // ---------- giving ----------
  function qr(text) {
    const code = window.qrcode(0, "L");
    code.addData(text, "Byte");
    code.make();
    const n = code.getModuleCount();
    let path = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (code.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    const size = n + 8; // a quiet edge of 4, which scanners need
    for (const [k, v] of Object.entries({ viewBox: `0 0 ${size} ${size}`, class: "x-qr", role: "img", "aria-label": "QR code of the deck link", "shape-rendering": "crispEdges" })) svg.setAttribute(k, v);
    for (const [tag, a] of [["rect", { width: size, height: size, fill: "#fff" }], ["path", { d: path, fill: "#000" }]]) { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) el.setAttribute(k, v); svg.append(el); }
    return svg;
  }
  async function open(d, v) {
    const list = U.listOf(v);
    if (!list.length) return platform.notify("This version has no cards to share yet.", "info");
    const url = await link(d, list);
    const box = h("input", { class: "input w-full", readonly: true, value: url, "aria-label": "Deck link", onclick: (e) => e.target.select() });
    let code = null;
    try { code = qr(url); } catch { /* a huge list doesn't fit a code; the link still works */ }
    return openDlg(`Share ${d.name} (${v.label})`, code ? h("div", { class: "x-qr-box" }, code) : h("p", { class: "muted" }, "This list is too long for a QR code. The link works."), h("div", { "data-free": true }, box),
      h("p", { class: "muted" }, "Anyone with the link can see this list as it is now. Your matches and notes aren't in it, and later changes to the deck aren't either."),
      h("div", { class: "row justify-end" }, btn("Copy link", safe(async () => { try { await navigator.clipboard.writeText(url); platform.notify("Link copied.", "success"); } catch { box.select(); platform.notify("Copy the selected link.", "info"); } }), navigator.share ? "" : "btn-primary"),
        navigator.share ? btn("Send…", safe(() => navigator.share({ title: d.name, url }).catch((e) => { if (e.name !== "AbortError") throw e; })), "btn-primary") : null));
  }

  // ---------- getting ----------
  async function offer(text) {
    const s = await read(text);
    const secs = L.SECTIONS[s.game];
    const groups = secs.map((sec) => [sec, s.list.filter((c) => c.section === sec)]).filter(([, l]) => l.length);
    const ok = await openDlg(s.name, h("p", { class: "muted" }, [L.GAMES[s.game], s.format, `${L.total(s.list)} cards`].filter(Boolean).join(", ")),
      h("div", { class: "x-lists" }, groups.map(([sec, l]) => h("div", {}, h("h4", {}, `${L.SECTION_NAME[sec]}, ${L.total(l)}`), h("ul", {}, l.map((c) => h("li", {}, h("b", { class: "x-num" }, c.qty), " ", c.name || c.passcode || `${c.set} ${c.number}`)))))),
      h("div", { class: "row justify-end" }, btn("Not now", () => closeDlg(false), "btn-ghost"), btn("Save to my decks", () => closeDlg(true), "btn-primary")));
    if (ok !== true) return;
    const id = await U.addDeck({ name: s.name, game: s.game, format: s.format });
    const v = await U.addVersion(id, s.list, "From a shared link");
    platform.notify(`${s.name} is in your decks.`, "success");
    await U.openDeck(id, v);
  }
  /** Paste a link: a home-screen app on iPhone can't be opened by one. */
  async function paste() {
    const box = h("textarea", { class: "textarea w-full", rows: 3, placeholder: "https://…#deck=…" });
    if (await openDlg("Open a shared deck", field("Deck link", box), h("div", { class: "row justify-end" }, btn("Open", () => closeDlg(true), "btn-primary")))) await offer(box.value);
  }
  /** A link was opened: take it out of the address, so a reload doesn't ask again, then show the deck. */
  const arrive = (hash) => {
    if (!hash.startsWith("#deck=")) return;
    if (location.hash === hash) history.replaceState(null, "", location.pathname + location.search);
    offer(hash).catch(U.fail);
  };
  addEventListener("hashchange", (e) => arrive(new URL(e.newURL).hash));
  arrive(location.hash);

  window.tcgShare = Object.freeze({ open, read, link, paste });
})();
