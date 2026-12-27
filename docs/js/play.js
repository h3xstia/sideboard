// At an event (window.tcgPlay): the event's record and what the cut needs, the table (round clock and counters), and
// quick notes with photos. An event's numbers and the notes are synced settings ("event:<id>", "note:<id>"); the
// clock and counters stay on this device; photos go to the account's own table when signed in.
(() => {
  "use strict";
  const F = window.tcgFeatures;
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const { h, fill, field, safe, openDlg, closeDlg, confirmBox, q, x, T } = U;
  const { button, link, head, when } = window.tcgParts;
  const { clock } = F;
  const set = platform.settings;
  const local = platform.storage;
  const btn = (text, onclick, cls = "", more = {}) => h("button", { type: "button", class: `btn btn-sm ${cls}`, onclick, ...more }, text);
  const int = (el, max) => Math.min(max, Math.max(0, Math.floor(Number(el.value) || 0)));

  // ---------- the event ----------
  const eventSet = async (id) => (await set.get(`event:${id}`)) || {};
  async function eventNumbers(id) {
    const s = await eventSet(id);
    const players = h("input", { class: "input w-full", type: "number", inputmode: "numeric", min: 0, max: 9999, value: s.players || "" });
    const rounds = h("input", { class: "input w-full", type: "number", inputmode: "numeric", min: 0, max: 20, value: s.rounds || "" });
    const cut = h("select", { class: "select w-full" }, [[0, "No top cut"], [2, "Top 2"], [4, "Top 4"], [8, "Top 8"], [16, "Top 16"], [32, "Top 32"], [64, "Top 64"]].map(([v, t]) => U.option(v, t, v === (s.cut || 0))));
    let own = !!s.rounds; // once you've set the rounds, the player count stops suggesting them
    rounds.oninput = cut.onchange = () => (own = true);
    players.oninput = () => { if (own) return; const n = int(players, 9999); rounds.value = F.swissRounds(n) || ""; cut.value = F.usualCut(n); };
    if (!(await openDlg("Rounds and top cut", h("div", { class: "x-three" }, field("Players", players), field("Rounds", rounds), field("Top cut", cut)),
      h("p", { class: "muted" }, "Rounds and cut are filled in from the player count. Change them if the organiser says otherwise."),
      h("div", { class: "row justify-end" }, btn("Save", () => closeDlg(true), "btn-primary"))))) return;
    await set.set(`event:${id}`, { ...s, players: int(players, 9999), rounds: int(rounds, 20), cut: Number(cut.value) });
  }
  /** An event as a section: record, what the cut needs, rounds and notes. link: its name opens its page. */
  async function eventPanel(e, { link: linked } = {}) {
    const s = await eventSet(e.id);
    const ms = await q(`SELECT * FROM ${T("matches")} WHERE event_id = $1 ORDER BY id LIMIT 100`, [e.id]);
    const rec = F.record(ms, s);
    const need = F.forCut(rec, s);
    const open = ms.find((m) => !m.done);
    const free = async (key, by) => { const now = await eventSet(e.id); await set.set(`event:${e.id}`, { ...now, [key]: Math.max(0, (Number(now[key]) || 0) + by) }); U.redraw(); };
    const extra = (key, one, big) => (s[key] ? h("button", { class: `rd${key === "byes" ? " w" : ""}`, title: `Remove a ${one}`, onclick: safe(async () => { if (await confirmBox(`Remove a ${one}?`, "It stops counting towards your record.", "Remove")) await free(key, -1); }) }, h("b", {}, s[key] > 1 ? `${big} × ${s[key]}` : big), h("span", {}, key === "byes" ? "counts as a win" : "agreed draw")) : null);
    const over = s.rounds && rec.played >= s.rounds;
    const where = s.rounds ? (over ? `all ${s.rounds} rounds played` : `round ${Math.min(s.rounds, rec.played + 1)} of ${s.rounds}`) : "";
    return h("section", { class: "x-event" }, head(e.name, h("span", { class: "muted text-sm" }, [when(e.day), where].filter(Boolean).join(", ")), linked ? link("Open event", () => U.openEvent(e.id)) : null),
      h("div", { class: "x-record" }, h("b", { class: "x-big num" }, rec.text.replaceAll("-", "–")), h("div", {}, h("p", {}, need ? need.text.replace(/(\d+)-(\d+)(?:-(\d+))?/g, (t) => t.replaceAll("-", "–")) : s.rounds && !s.cut ? `${F.plural(rec.points, "point")}. This event has no top cut.` : "Add the number of players to see what you need for top cut."),
        need && need.paths.length ? h("p", { class: "muted text-sm" }, `Estimated from ${s.players} players. Draws and people dropping out can shift it.`) : null, link(s.rounds ? "Change players and rounds" : "Set players and rounds", async () => { await eventNumbers(e.id); U.redraw(); }))),
      h("div", { class: "rnd" }, ms.map((m) => h("button", { class: `rd${m.result === "win" ? " w" : ""}`, onclick: safe(() => (m.done ? U.editMatch(m.id) : window.tcgLog.open({ matchId: m.id }))) }, h("b", { class: "num" }, String(m.score || "0-0").replaceAll("-", "–")), h("span", {}, m.opp || "Unknown"))), extra("byes", "bye", "Bye"), extra("ids", "intentional draw", "ID"),
        open || over ? null : h("button", { class: "rd nx", onclick: safe(() => window.tcgLog.open({ eventId: e.id })) }, h("b", {}, "+"), h("span", {}, `Round ${rec.played + 1}`))),
      h("div", { class: "row x-acts" }, open ? button("Clock and counters", () => openTable(open.id, U.redraw), "btn-primary") : null, button("Add a note", async () => { if (await noteDialog({ event: e.id, match: open ? open.id : null })) U.redraw(); }),
        open || over ? null : [button("I have a bye", () => free("byes", 1), "btn-ghost"), button("Intentional draw", () => free("ids", 1), "btn-ghost")]),
      await notesList({ event: e.id }));
  }
  let run = 0;
  /** An event's own page. */
  async function drawEvent(view, id) {
    const mine = ++run;
    const e = (await q(`SELECT * FROM ${T("events")} WHERE id = $1`, [id]))[0];
    if (!e) return U.showTab("home");
    const panel = await eventPanel(e);
    if (mine !== run) return;
    fill(view, h("div", { class: "row" }, h("button", { class: "ic dh-back", "aria-label": "Back to Home", onclick: () => U.showTab("home") }, "‹"), h("span", { class: "muted" }, [e.format, e.placing].filter(Boolean).join(", ")), h("span", { class: "spacer" }), button("Edit event", async () => { await U.eventDialog(e); U.redraw(); }, "btn-sm btn-ghost")), panel);
  }

  // ---------- the table: clock and counters, full screen ----------
  const box = h("dialog", { class: "x-table", "aria-label": "Table" });
  document.body.append(box);
  let ticking = 0;
  let awake = null;
  const stayAwake = async () => { try { if (navigator.wakeLock && box.open && !document.hidden) awake = await navigator.wakeLock.request("screen"); } catch { /* the phone may refuse on low battery */ } };
  document.addEventListener("visibilitychange", stayAwake);
  box.addEventListener("close", () => { clearInterval(ticking); if (awake) awake.release().catch(() => {}); awake = null; });

  async function openTable(matchId, after) {
    const m = (await q(`SELECT m.*, d.name AS deck FROM ${T("matches")} m LEFT JOIN ${T("decks")} d ON d.id = m.deck_id WHERE m.id = $1`, [matchId]))[0];
    if (!m) return;
    const C = F.COUNTERS[m.game];
    const games = () => q(`SELECT * FROM ${T("games")} WHERE match_id = $1 ORDER BY n`, [matchId]);
    let played = await games();
    let went = L.nextWent(played, m.roll, m.chose);
    const kept = await local.get("table", String(matchId));
    let t = kept && kept.n === played.length + 1 ? kept.t : F.table(m.game, kept && kept.t.hp);
    // One clock a match. It keeps running when the phone sleeps or the app closes.
    let c = (await local.get("clock", String(matchId))) || clock.fresh(F.roundMinutes(m.game, m.best_of));
    const keepTable = () => local.set("table", String(matchId), { n: played.length + 1, t });
    const keepClock = (v) => { c = v; drawClock(); return local.set("clock", String(matchId), c); };

    const face = h("button", { type: "button", class: "x-clock", onclick: safe(() => keepClock(c.end ? clock.pause(c, Date.now()) : clock.start(c, Date.now()))) });
    const said = h("span", { class: "x-sr", role: "status" });
    let warned = "";
    function drawClock() {
      const left = clock.left(c, Date.now());
      const state = left <= 0 ? "over" : left <= 5 * 60000 ? "soon" : "";
      fill(face, h("b", {}, clock.text(left)), h("span", {}, left <= 0 ? "Time" : c.end ? "Tap to pause" : "Tap to start"));
      face.className = `x-clock ${state ? `x-${state}` : ""} ${c.end ? "" : "x-paused"}`;
      if (state !== warned) { warned = state; said.textContent = state === "over" ? "Time in the round." : state ? "Five minutes left." : ""; if (state && c.end && navigator.vibrate) navigator.vibrate(300); }
    }
    const clockDialog = async () => {
      const mins = h("input", { class: "input w-full", type: "number", inputmode: "numeric", min: 1, max: 180, value: Math.max(1, Math.ceil(clock.left(c, Date.now()) / 60000)) });
      box.close();
      const r = await openDlg("Round clock", field("Minutes left", mins), h("div", { class: "row justify-end" }, btn("+3 minutes", () => closeDlg("add"), "btn-ghost"), btn("Set", () => closeDlg("set"), "btn-primary")));
      const run = !!c.end;
      if (r === "add") await keepClock(clock.add(c, 3));
      if (r === "set") { const v = clock.fresh(Math.max(1, int(mins, 180))); await keepClock(run ? clock.start(v, Date.now()) : v); }
      show();
    };

    const hpDialog = async (name, i) => {
      const hp = h("input", { class: "input w-full", type: "number", inputmode: "numeric", min: 1, max: 999, value: t.hp[i] });
      box.close();
      if (await openDlg(`${name}: base`, field("Base HP", hp), h("div", { class: "row justify-end" }, btn("Set", () => closeDlg(true), "btn-primary")))) change({ ...t, hp: t.hp.map((v, k) => (k === i ? Math.max(1, int(hp, 999)) : v)) });
      show();
    };

    const board = h("div", { class: "x-board" });
    const change = (v) => { t = v; keepTable(); drawBoard(); };
    function side(who, name, i) {
      const type = h("input", { class: "input x-type", type: "number", inputmode: "numeric", placeholder: "Amount", "aria-label": `${name}: amount` });
      const by = (n) => change(F.count(t, who, t[who] + n));
      const typed = (sign) => { const n = Math.abs(Number(type.value) || 0); if (n) by(sign * n); };
      return h("div", { class: `x-side ${who === "opp" ? "x-opp" : ""}` }, h("span", { class: "x-name" }, name, h("span", { class: "x-what" }, C.name, C.hp ? h("button", { type: "button", class: "x-hp", onclick: safe(() => hpDialog(name, i)) }, `of ${t.hp[i]}`) : null)), h("output", { class: "x-count", "aria-label": `${name}: ${C.name}` }, String(t[who])),
        h("div", { class: "x-steps" }, C.steps.map((n) => h("button", { type: "button", class: "x-step", onclick: () => by(n) }, `${n > 0 ? "+" : "−"}${Math.abs(n)}`)), C.half ? h("button", { type: "button", class: "x-step", onclick: () => change(F.count(t, who, Math.ceil(t[who] / 2))) }, "Half") : null),
        C.half ? h("div", { class: "x-any" }, h("button", { type: "button", class: "x-step", "aria-label": `${name}: lose the amount`, onclick: () => typed(-1) }, "−"), type, h("button", { type: "button", class: "x-step", "aria-label": `${name}: gain the amount`, onclick: () => typed(1) }, "+")) : null);
    }
    const save = safe(async (result) => {
      await x(`INSERT INTO ${T("games")} (match_id, n, went, result) VALUES ($1, $2, $3, $4)`, [matchId, played.length + 1, went, result]);
      const s = await U.settle(matchId);
      played = await games();
      if (s.done) {
        await local.set("table", String(matchId), null);
        await local.set("clock", String(matchId), null);
        box.close();
        platform.notify(`Saved: ${L.resultWord(s.result).toLowerCase()} ${s.score.replaceAll("-", "–")} against ${m.opp}.`, "success");
        return after && after();
      }
      went = L.nextWent(played, m.roll, m.chose);
      t = F.table(m.game, t.hp);
      await keepTable();
      drawBoard();
    });
    function drawBoard() {
      const s = L.matchState(played, m.best_of);
      const got = F.decided(t);
      const end = (r, text) => h("button", { type: "button", class: `btn ${got === r ? "btn-primary" : ""}`, onclick: () => save(r) }, text);
      fill(board, side("opp", m.opp_name || m.opp || "Opponent", 1), side("you", "You", 0),
        h("div", { class: "x-foot" }, h("div", { class: "row" }, h("span", { class: "muted" }, `Game ${played.length + 1}, ${s.score.replaceAll("-", "–")}`), U.choice([["first", "I went first"], ["second", "Second"]], went, (v) => (went = v)), h("span", { class: "spacer" }),
          btn("Undo", () => change(F.uncount(t)), "btn-ghost", { disabled: !t.log.length })),
        h("div", { class: "x-ends" }, end("win", "I won"), end("loss", "I lost"), end("draw", "Draw"))));
    }
    const plan = async () => {
      const plans = m.version_id ? await q(`SELECT * FROM ${T("side_plans")} WHERE version_id = $1`, [m.version_id]) : [];
      const { first, second } = L.plansFor(plans, m.opp);
      const mine = (went === "second" ? [second, first] : [first, second]).filter(Boolean).map((p) => ({ ...p, opp: L.planTitle(plans, p) })); // the one for this game on top
      box.close();
      if (!mine.length) await openDlg(`Side plan against ${m.opp}`, h("p", {}, "There's no side plan for this matchup yet. You can write one from the deck's page."));
      else await openDlg(`Side plan against ${m.opp}`, F.planSheet(mine, m.game).plans.map(window.tcgInsight.planCard));
      show();
    };
    fill(box, h("div", { class: "x-top" }, h("button", { type: "button", class: "btn btn-sm", onclick: () => { box.close(); if (after) after(); } }, "Close"), face,
      h("details", { class: "x-more" }, h("summary", { class: "btn btn-sm" }, "More"), h("div", { class: "x-menu", onclick: (e) => { e.currentTarget.parentElement.open = false; } }, h("button", { type: "button", onclick: safe(clockDialog) }, "Change the clock"), h("button", { type: "button", onclick: safe(plan) }, "Side plan"),
        h("button", { type: "button", onclick: safe(async () => { box.close(); await noteDialog({ event: m.event_id, match: m.id }); show(); }) }, "Add a note"), h("button", { type: "button", onclick: () => change(F.table(m.game, t.hp)) }, "Reset the counters")))), said, board);
    function show() { if (!box.open) box.showModal(); clearInterval(ticking); ticking = setInterval(drawClock, 500); drawClock(); stayAwake(); }
    drawBoard();
    show();
  }

  // ---------- quick notes ----------
  const notes = async () => (await q("SELECT key, value FROM settings WHERE key LIKE 'note:%'")).map((r) => ({ id: r.key.slice(5), ...JSON.parse(r.value) })).sort((a, b) => b.at - a.at);
  /** A phone photo made small: at most 1100 px, as JPEG text under the size the account table takes. */
  async function shrink(file) {
    let pic;
    try { pic = await createImageBitmap(file); } catch { throw new Error("That picture can't be read here. Try a JPEG or PNG."); }
    for (const [size, quality] of [[1100, 0.72], [900, 0.6], [700, 0.5]]) {
      const k = Math.min(1, size / Math.max(pic.width, pic.height));
      const cv = h("canvas", { width: Math.round(pic.width * k), height: Math.round(pic.height * k) });
      cv.getContext("2d").drawImage(pic, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL("image/jpeg", quality);
      if (url.length <= 400000) return url;
    }
    throw new Error("That picture is too large.");
  }
  const pickPhoto = () => new Promise((done) => {
    const i = h("input", { type: "file", accept: "image/*", style: "display:none" });
    i.onchange = () => { i.remove(); done(i.files[0] || null); };
    i.addEventListener("cancel", () => { i.remove(); done(null); });
    document.body.append(i);
    i.click();
  });
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const installed = navigator.standalone === true; // iPhone home-screen apps have the button but it never hears anything
  async function noteDialog(to, old) {
    const text = h("textarea", { class: "textarea w-full", rows: 4, maxlength: 4000, placeholder: "What happened? Cards seen, misplays, reads…" });
    text.value = old ? old.text : "";
    let photo = null;
    const shown = h("img", { class: "x-photo hidden", alt: "Photo for this note" });
    if (old && old.photo) photoOf(old.photo).then((u) => { if (u && !photo) { shown.src = u; shown.classList.remove("hidden"); } });
    let ear = null;
    const talk = Speech && !installed ? btn("Dictate", () => {
      if (ear) return ear.stop();
      ear = new Speech();
      ear.lang = navigator.language;
      ear.continuous = true;
      ear.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text.value = `${text.value.trim()} ${e.results[i][0].transcript.trim()}`.trim(); };
      ear.onerror = (e) => { if (e.error !== "aborted" && e.error !== "no-speech") platform.notify(e.error === "not-allowed" ? "Allow the microphone to dictate." : "Dictation isn't available. Use the microphone on your keyboard.", "warning"); };
      ear.onend = () => { ear = null; talk.textContent = "Dictate"; };
      ear.start();
      talk.textContent = "Stop dictating";
    }) : null;
    const r = await openDlg(old ? "Edit note" : "New note", text, shown, h("div", { class: "row" }, btn(old && old.photo ? "Change photo" : "Add a photo", safe(async () => {
      const f = await pickPhoto();
      if (!f) return;
      photo = await shrink(f);
      shown.src = photo;
      shown.classList.remove("hidden");
    })), talk, h("span", { class: "spacer" }), old ? btn("Delete", () => closeDlg("del"), "btn-ghost") : null, btn("Save", () => closeDlg("save"), "btn-primary")),
      talk ? null : h("p", { class: "muted text-xs" }, "To speak a note, use the microphone on your keyboard."));
    if (ear) ear.stop();
    if (r === "del") {
      if (!(await confirmBox("Delete this note?", old.photo ? "Its photo goes too." : "It can't be brought back.", "Delete"))) return false;
      await set.set(`note:${old.id}`, null);
      if (old.photo) await dropPhoto(old.photo);
      return true;
    }
    if (r !== "save" || (!text.value.trim() && !photo && !(old && old.photo))) return false;
    const id = old ? old.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    let photoId = old && old.photo;
    if (photo) {
      if (photoId) await dropPhoto(photoId);
      photoId = `${id}-${Date.now().toString(36)}`;
      await local.set("photo", photoId, photo);
      await later("up", photoId);
    }
    await set.set(`note:${id}`, { event: to.event || null, match: to.match || null, at: old ? old.at : Date.now(), text: text.value.trim(), ...(photoId ? { photo: photoId } : {}) });
    sendPhotos().catch(() => {});
    return true;
  }
  /** The notes of an event or a match, newest first. */
  async function notesList(to) {
    const mine = (await notes()).filter((n) => (to.match ? n.match === to.match : n.event === to.event));
    if (!mine.length) return null;
    const opps = new Map((await q(`SELECT id, opp FROM ${T("matches")} WHERE id IN (${mine.map((n) => Number(n.match) || 0).join(",")})`)).map((m) => [m.id, m.opp]));
    return h("ul", { class: "x-notes" }, mine.map((n) => {
      const pic = n.photo ? h("img", { class: "x-thumb", alt: "Photo in this note" }) : null;
      if (pic) photoOf(n.photo).then((u) => { if (u) pic.src = u; else pic.replaceWith(h("span", { class: "muted text-xs" }, "The photo is on the device that took it.")); });
      return h("li", {}, h("button", { type: "button", class: "x-note", onclick: safe(async () => { if (await noteDialog(n, n)) U.redraw(); }) }, pic, h("span", {}, n.text ? h("span", { class: "x-text" }, n.text) : null,
        h("span", { class: "muted text-xs" }, [!to.match && opps.get(n.match) ? `Against ${opps.get(n.match)}` : "", new Date(n.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })].filter(Boolean).join(", ")))));
    }));
  }

  // ---------- photos: kept here, and in your account when signed in ----------
  const queue = async () => (await local.get("photos", "queue")) || [];
  const later = async (what, id) => local.set("photos", "queue", [...(await queue()).filter((j) => j.id !== id), { what, id }]);
  async function dropPhoto(id) { await local.set("photo", id, null); await later("del", id); sendPhotos().catch(() => {}); }
  async function photoOf(id) {
    const here = await local.get("photo", id);
    if (here || !window.tcgSync.user()) return here;
    try {
      const got = await window.tcgSync.call(`/rest/v1/tracker_photos?select=data&id=eq.${encodeURIComponent(id)}`);
      const url = got && got[0] && got[0].data;
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url || "")) return null;
      await local.set("photo", id, url);
      return url;
    } catch { return null; }
  }
  let sending = null;
  function sendPhotos() {
    return (sending ||= (async () => {
      for (const j of await queue()) {
        if (!window.tcgSync.user()) return;
        if (j.what === "del") await window.tcgSync.call(`/rest/v1/tracker_photos?id=eq.${encodeURIComponent(j.id)}`, { method: "DELETE" });
        else {
          const data = await local.get("photo", j.id);
          if (data) await window.tcgSync.call("/rest/v1/tracker_photos?on_conflict=user_id,id", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: { id: j.id, data } });
        }
        await local.set("photos", "queue", (await queue()).filter((k) => k.id !== j.id || k.what !== j.what));
      }
    })().finally(() => (sending = null)));
  }

  /** An event was deleted: its numbers and its notes go too, except notes about a match, which stay with the match. */
  async function forget(eventId) {
    await set.set(`event:${eventId}`, null);
    for (const n of (await notes()).filter((y) => y.event === eventId && !y.match)) { await set.set(`note:${n.id}`, null); if (n.photo) await dropPhoto(n.photo); }
  }

  window.tcgPlay = Object.freeze({ forget, eventPanel, drawEvent, openTable, noteDialog, notesList, notes, sendPhotos });
})();
