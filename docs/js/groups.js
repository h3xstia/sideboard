// Testing groups (window.tcgGroups): friends pool their results per deck and matchup. You pick which decks each group
// sees; only totals are sent (F.groupRows). Your picks are synced settings ("group:<id>": { decks: [{ id, as }] }).
(() => {
  "use strict";
  const F = window.tcgFeatures;
  const L = window.tcgLogic;
  const U = window.tcgUI;
  const S = window.tcgSync;
  const { h, fill, field, safe, openDlg, closeDlg, confirmBox, table } = U;
  const btn = (text, onclick, cls = "", more = {}) => h("button", { type: "button", class: `btn btn-sm ${cls}`, onclick, ...more }, text);
  const rpc = async (fn, body = {}) => {
    try { return await S.call(`/rest/v1/rpc/${fn}`, { method: "POST", body }); } catch (e) {
      if (e.status === 404 || e.code === "PGRST202") throw Object.assign(new Error("Testing groups aren't switched on yet"), { off: true });
      throw e;
    }
  };
  const picks = async (id) => ((await platform.settings.get(`group:${id}`)) || { decks: [] }).decks;
  const mine = async () => { const g = await rpc("tracker_groups_mine"); await platform.storage.set("groups", S.user(), g); return g; };

  // ---------- sending your totals ----------
  async function send(id) {
    const decks = await picks(id);
    const { matches, games } = await U.loadAll("");
    const results = F.groupRows(decks, matches, games, await U.decks());
    const now = JSON.stringify(results);
    const key = `${S.user()}:${id}`;
    if ((await platform.storage.get("group-sent", key)) === now) return;
    await rpc("tracker_group_share", { grp: id, results });
    await platform.storage.set("group-sent", key, now);
  }
  /** After each sync: every group gets the newest totals. */
  async function sendAll() {
    if (!S.user()) return;
    const rows = await platform.db.query("SELECT key FROM settings WHERE key LIKE 'group:%'");
    for (const r of rows) {
      const id = r.key.slice(6);
      try { await send(id); } catch (e) {
        if (/not in that group/i.test(e.message)) await platform.settings.set(r.key, null); // left, or removed
        else throw e;
      }
    }
  }

  // ---------- dialogs ----------
  const nameBox = async () => h("input", { class: "input w-full", maxlength: 40, value: (await platform.settings.get("group-name")) || "", placeholder: "Your name or nickname", autocomplete: "nickname" });
  async function start(join, code) {
    const name = await nameBox();
    const what = h("input", { class: "input w-full", maxlength: join ? 30 : 60, value: code || "", placeholder: join ? "e.g. 3F9A 01BC 77DE" : "e.g. Thursday testing", autocapitalize: join ? "characters" : "sentences", autocomplete: "off" });
    const ok = await openDlg(join ? "Join a group" : "New testing group", field(join ? "Group code" : "Group name", what), field("The group sees you as", name),
      h("div", { class: "row justify-end" }, btn(join ? "Join" : "Create", () => (what.value.trim() && name.value.trim() ? closeDlg(true) : (what.value.trim() ? name : what).focus()), "btn-primary")));
    if (!ok) return;
    const me = name.value.trim();
    const id = join ? await rpc("tracker_group_join", { join_code: what.value, my_name: me }) : await rpc("tracker_group_create", { group_name: what.value.trim(), my_name: me });
    await platform.settings.set("group-name", me);
    await choose(id);
  }
  async function choose(id) {
    const ds = await U.decks();
    const now = new Map((await picks(id)).map((d) => [d.id, d.as]));
    const rows = ds.map((d) => {
      const on = h("input", { type: "checkbox", class: "checkbox", checked: now.has(d.id) || null });
      const as = h("input", { class: "input input-sm w-full", maxlength: 60, value: now.get(d.id) || d.archetype || d.name, "aria-label": `Name for ${d.name}` });
      return { d, on, as };
    });
    const ok = await openDlg("Decks to share", h("p", {}, "The group sees how often each deck you tick won and lost against each opponent. It never sees your lists, notes, dates or events."),
      ds.length ? h("ul", { class: "x-share" }, rows.map((r) => h("li", {}, h("label", {}, r.on, h("span", {}, r.d.name, h("span", { class: "muted" }, ` ${L.GAMES[r.d.game]}`))), r.as))) : h("p", { class: "muted" }, "You have no decks yet."),
      h("p", { class: "muted" }, "Use the same deck name as your friends so your results are added together."),
      h("div", { class: "row justify-end" }, btn("Save", () => closeDlg(true), "btn-primary")));
    if (!ok) return;
    await platform.settings.set(`group:${id}`, { decks: rows.filter((r) => r.on.checked).map((r) => ({ id: r.d.id, as: r.as.value.trim() || r.d.name })) });
    await send(id);
  }

  // ---------- the screen ----------
  let openId = null;
  async function draw(box) {
    const again = () => draw(box);
    const act = (fn) => safe(async () => { await fn(); await again(); });
    if (!S.user()) return fill(box, h("section", { class: "panel" }, h("h3", {}, "Testing groups"), h("p", {}, "Pool your results with friends to learn matchups faster. Sign in to make or join a group.")));
    let groups;
    let old = false;
    try { groups = await mine(); } catch (e) {
      if (e.off) return fill(box, h("section", { class: "panel" }, h("h3", {}, "Testing groups"), h("p", { class: "muted" }, `${e.message}.`)));
      groups = await platform.storage.get("groups", S.user());
      if (!groups) throw e;
      old = true;
    }
    const g = groups.find((y) => y.id === openId) || groups[0];
    const head = h("div", { class: "row" }, h("h3", {}, "Testing groups"), h("span", { class: "spacer" }), btn("Join a group", act(() => start(true)), "btn-ghost"), btn("New group", act(() => start(false)), groups.length ? "btn-ghost" : "btn-primary"));
    if (!g) return fill(box, h("section", { class: "panel" }, head, h("p", {}, "Pool your results with friends to learn matchups faster. Make a group and send them its code, or join with a code they send you.")));
    openId = g.id;
    const code = g.code.replace(/(.{4})(?=.)/g, "$1 ");
    const game = U.game();
    const decks = F.pool(g.results).filter((d) => !game || d.game === game);
    const rate = (w, n) => (n ? `${Math.round((100 * w) / n)}% (${w}/${n})` : "");
    fill(box, h("section", { class: "panel" }, head, old ? h("p", { class: "muted" }, "You're offline, so this may be out of date.") : null,
      groups.length > 1 ? U.choice(groups.map((y) => [y.id, y.name]), g.id, (v) => { openId = v; again().catch(U.fail); }) : null,
      h("div", { class: "row" }, h("h2", {}, g.name), h("span", { class: "spacer" }), btn("Decks I share", act(() => choose(g.id)))),
      h("p", {}, g.members.map((m) => m.name).join(", ")),
      h("div", { class: "row" }, h("span", {}, "Code to join: ", h("b", { class: "x-code" }, code)), btn(navigator.share ? "Send code" : "Copy code", safe(async () => {
        const text = `Join my testing group "${g.name}" on Sideboard with the code ${code}: ${location.origin}${location.pathname}`;
        if (navigator.share) return navigator.share({ text }).catch(() => {});
        await navigator.clipboard.writeText(text);
        platform.notify("Copied.", "success");
      }), "btn-ghost"), g.lead ? btn("New code", act(async () => { if (await confirmBox("Make a new code?", "The old code stops working. Everyone already in the group stays.", "New code")) await rpc("tracker_group_code", { grp: g.id }); }), "btn-ghost") : null)),
      decks.length ? decks.map((d) => h("section", { class: "panel" }, h("div", { class: "row" }, h("h3", {}, d.deck), h("span", { class: "muted" }, `${game ? "" : `${L.GAMES[d.game]}, `}${rate(d.w, d.n)} of matches`)),
        h("div", { class: "tbl-wrap" }, table(["Opponent", "Matches", "Going first", "Going second", "Played by"], d.opps.map((o) => [o.opp, rate(o.w, o.n), rate(o.first_w, o.first_n), rate(o.second_w, o.second_n), o.by.map((b) => `${b.name} ${b.w}–${b.n - b.w}`).join(", ")])))))
        : h("section", { class: "panel" }, h("p", { class: "muted" }, "No results shared yet. Pick the decks you want to share, and log some matches with them.")),
      h("section", { class: "panel" }, h("details", {}, h("summary", {}, "Members and leaving"), h("ul", { class: "x-list" }, g.members.map((m) => h("li", {}, h("span", {}, m.name, m.lead ? h("span", { class: "muted" }, " runs the group") : null, m.id === g.me ? h("span", { class: "muted" }, " (you)") : null), h("span", { class: "spacer" }),
        g.lead && m.id !== g.me ? btn("Remove", act(async () => { if (await confirmBox(`Remove ${m.name}?`, "Their results leave the group, and the code changes so they can't rejoin with the old one.", "Remove")) await rpc("tracker_group_remove", { grp: g.id, member: m.id }); }), "btn-ghost") : null,
        m.id === g.me ? btn("Leave group", act(async () => {
          if (!(await confirmBox(`Leave ${g.name}?`, "Your results leave with you.", "Leave"))) return;
          await rpc("tracker_group_leave", { grp: g.id });
          await platform.settings.set(`group:${g.id}`, null);
          openId = null;
        }), "btn-ghost") : null))))));
  }

  S.after.push(sendAll, () => window.tcgPlay.sendPhotos());
  window.tcgGroups = Object.freeze({ draw, sendAll });
})();
