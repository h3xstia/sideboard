// TCG tracker: card pictures (window.tcgPics) and the proxy printer (window.tcgProxies).
// The card sites let a page show their pictures but not all of them let it read the bytes, so pictures are shown
// straight from the web and the browser keeps them. The printed page is a file of its own that loads its pictures
// when opened. The pure parts (urls, sheets, page) are tested in tests/tcg_tracker.test.ts.
(() => {
  "use strict";
  const root = typeof window !== "undefined" ? window : globalThis;
  const L = root.tcgLogic;

  // ---------------- where a card's picture is ----------------
  const LIMITLESS = "https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpci";
  // Pokémon TCG Live names the promo sets differently from Limitless.
  const PROMOS = { "PR-SV": "SVP", "PR-SW": "SP", "PR-SM": "SMP", "PR-XY": "XYP", "PR-BLW": "BWP", "PR-ME": "MEP" };
  /** Picture URLs of a list card: one, or two for a Star Wars leader (front and back); [] if it can't be known. */
  function urlsOf(game, c) {
    if (game === "yugioh") return c.passcode ? [`https://images.ygoprodeck.com/images/cards/${Number(c.passcode)}.jpg`] : [];
    if (!c.set || !c.number) return [];
    const set = String(c.set).toUpperCase();
    if (game === "pokemon") {
      const s = PROMOS[set] || set;
      const n = String(c.number).toUpperCase();
      return [`${LIMITLESS}/${s}/${s}_${/^\d+$/.test(n) ? n.padStart(3, "0") : n}_R_EN_LG.png`];
    }
    // Two sets are numbered without leading zeros there ("TS26/39", "IBH/1").
    const n = L.swuNum(c.number).replace(/F$/, "");
    const front = `https://cdn.swu-db.com/images/cards/${set}/${/^(TS26|IBH)$/.test(set) ? n.replace(/^0+/, "") : n}`;
    return c.section === "leader" ? [`${front}.png`, `${front}-b.png`] : [`${front}.png`];
  }

  // ---------------- the printed page ----------------
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const PER_SHEET = 9;
  const SIZE = { pokemon: [63, 88], yugioh: [59, 86], swu: [63, 88] }; // mm
  /** faces in print order → sheets of 9. */
  const sheets = (faces) => Array.from({ length: Math.ceil(faces.length / PER_SHEET) }, (_, i) => faces.slice(i * PER_SHEET, (i + 1) * PER_SHEET));
  const css = ([w, hgt]) => `
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html { background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; font: 10pt/1.3 "Segoe UI", system-ui, sans-serif; }
    .screen { display: flex; gap: 1em; align-items: center; padding: 0.8em 1em; background: #eee; }
    .screen button { font: inherit; padding: 0.3em 0.9em; }
    .sheet { width: 210mm; height: 296mm; margin: 0 auto; display: grid; grid-template-columns: repeat(3, ${w}mm); grid-auto-rows: ${hgt}mm; align-content: start; padding-top: ${((296 - 3 * hgt) / 2).toFixed(1)}mm; justify-content: center; break-after: page; overflow: hidden; }
    .sheet:last-of-type { break-after: auto; }
    .card { width: ${w}mm; height: ${hgt}mm; outline: 0.2mm solid #999; overflow: hidden; }
    .card img { width: 100%; height: 100%; display: block; }
    .card { position: relative; }
    .card img.side { position: absolute; left: ${w}mm; top: 0; width: ${hgt}mm; height: ${w}mm; transform-origin: 0 0; transform: rotate(90deg); }
    .card::after { content: "PLAYTEST PROXY, NOT FOR SALE"; position: absolute; left: 0; right: 0; bottom: 0; padding: 0.4mm 0; background: #fff; color: #000; font: 700 5.5pt/1.2 "Segoe UI", system-ui, sans-serif; text-align: center; }
    .text { padding: 5mm 4mm; display: flex; flex-direction: column; gap: 2mm; }
    .text b { font-size: 12pt; }
    @media print { .screen { display: none; } }`;
  /**
   * The page. faces: [{ pic, name, code }] with pic an index into `pics` (addresses), or null for a card with
   * no picture, printed as its name. A picture that lies sideways (Star Wars leaders and bases) is turned.
   */
  function page(title, game, faces, pics) {
    const card = (f) => (f.pic == null ? `<div class="card text"><b>${esc(f.name)}</b><span>${esc(f.code)}</span></div>` : `<div class="card"><img data-p="${f.pic}" alt="${esc(f.name)}"></div>`);
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${css(SIZE[game])}</style></head>
<body>
<div class="screen"><span>Playtest proxies. Print at 100% ("Actual size"), not "Fit to page", so the cards come out the right size.</span><button onclick="print()">Print…</button></div>
${sheets(faces).map((s) => `<div class="sheet">${s.map(card).join("")}</div>`).join("\n")}
<script>
var P = ${JSON.stringify(pics)};
var I = [].slice.call(document.querySelectorAll("img[data-p]"));
Promise.all(I.map(function (i) { return new Promise(function (done) {
  i.onload = function () { if (i.naturalWidth > i.naturalHeight) i.className = "side"; done(); };
  i.onerror = function () { var b = document.createElement("b"); b.textContent = i.alt; i.parentNode.className = "card text"; i.replaceWith(b); done(); };
  i.src = P[i.dataset.p];
}); })).then(function () { setTimeout(function () { print(); }, 300); });
</script>
</body></html>`;
  }

  /** picked: [{ card, qty }] → the page. */
  function build(title, game, picked) {
    const urls = [...new Set(picked.flatMap((p) => urlsOf(game, p.card)))];
    const faces = [];
    for (const { card: c, qty } of picked) {
      const name = c.name || String(c.passcode || `${c.set} ${c.number}`);
      const code = c.set ? `${c.set} ${c.number || ""}` : c.passcode ? String(c.passcode) : "";
      const mine = urlsOf(game, c);
      for (let i = 0; i < qty; i++) for (const u of mine.length ? mine : [null]) faces.push({ pic: u ? urls.indexOf(u) : null, name, code });
    }
    return page(title, game, faces, urls);
  }

  // ---------------- the dialog ----------------
  async function open(d, v) {
    const U = root.tcgUI;
    const { h, fill, openDlg, closeDlg, table } = U;
    let list = U.listOf(v);
    // Older lists may lack the passcode or number a picture needs.
    try { list = d.game === "yugioh" ? await U.ygoNames(list) : d.game === "swu" ? await U.swuNames(list) : list; } catch (e) { console.warn(e); }
    const inputs = list.map((c) => h("input", { class: "input input-xs w-sm", type: "number", min: 0, max: 60, value: c.qty, "aria-label": `Copies of ${c.name}` }));
    const count = h("span", { class: "muted text-xs" });
    const qty = (i) => Math.min(60, Math.max(0, Math.floor(Number(inputs[i].value) || 0)));
    const recount = () => {
      const n = list.reduce((a, c, i) => a + qty(i) * Math.max(1, urlsOf(d.game, c).length), 0);
      count.textContent = `${n} ${n === 1 ? "card" : "cards"} on ${Math.ceil(n / PER_SHEET)} A4 ${n <= PER_SHEET ? "sheet" : "sheets"}`;
      go.disabled = !n;
    };
    const set = (f) => { inputs.forEach((i, k) => (i.value = f(k))); recount(); };
    const go = h("button", { class: "btn btn-sm btn-primary" }, "Make the print page");
    const status = h("p", { class: "muted text-xs" }, "A card without a picture prints as its name.");
    for (const i of inputs) i.oninput = recount;
    recount();
    go.onclick = U.safe(async () => {
      const picked = list.map((card, i) => ({ card, qty: qty(i) })).filter((p) => p.qty);
      const name = `${d.name} ${v.label} proxies`;
      const saved = await platform.files.save(`${name.replace(/[^\p{L}\p{N} _.-]+/gu, "").trim() || "proxies"}.html`, build(name, d.game, picked));
      if (!saved.saved) return;
      closeDlg(null);
      platform.notify(`Saved ${saved.name}. Open it while you're online and the print dialog comes up; print at 100% (Actual size).`, "success");
    });
    await openDlg(`Print proxies · ${d.name} (${v.label})`,
      h("div", { class: "row" },
        h("button", { class: "btn btn-sm", onclick: () => set((i) => list[i].qty) }, "Whole deck"),
        h("button", { class: "btn btn-sm btn-ghost", onclick: () => set(() => 0) }, "None"),
        h("span", { class: "spacer" }), count),
      h("div", { class: "tbl-wrap" }, table(["Print", "Card", "In the deck"], list.map((c, i) => [inputs[i], `${c.name || c.passcode || ""}${c.set ? ` · ${c.set} ${c.number || ""}` : ""}`, `${c.qty} (${L.SECTION_NAME[c.section] || "Main"})`]))),
      status, h("div", { class: "row justify-end" }, go));
  }

  root.tcgPics = Object.freeze({ urlsOf });
  root.tcgProxies = Object.freeze({ open, sheets, page });
})();
