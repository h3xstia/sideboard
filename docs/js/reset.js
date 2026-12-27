// reset.html: where the link in a password email leads. Supabase adds a short-lived key for the account after the "#".
// A page of its own, so it works while Sideboard is open in another tab, and never touches the decks on this device.
(() => {
  "use strict";
  const box = document.getElementById("reset");
  const got = new URLSearchParams(location.hash.slice(1));
  const access = got.get("access_token");
  history.replaceState(null, "", location.pathname); // keep the key out of the address and the history
  addEventListener("hashchange", () => location.reload()); // another link opened in this tab
  const make = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };
  const title = (t) => make("h1", { className: "find" }, t);
  const open = (t) => make("a", { className: "btn btn-primary w-full", href: "./#account" }, t);
  const show = (...kids) => box.replaceChildren(...kids);
  const stale = () => show(title("This link doesn't work any more"), make("p", {}, "A link works once, and only for an hour. Ask for a new one: choose Sign in, then Forgot your password?"), open("Get a new link"));
  /** Whose account it is, as the key says. */
  function owner() {
    try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))).email || ""; } catch { return ""; }
  }
  const conf = window.tcgConfig;
  const ask = (path, method, body) => fetch(conf.supabaseUrl.trim().replace(/\/+$/, "") + path, { method, credentials: "omit", cache: "no-store", headers: { apikey: conf.supabaseKey.trim(), Authorization: `Bearer ${access}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });

  if (!access || got.get("type") !== "recovery") return stale();
  const email = owner();
  const input = (name) => make("input", { className: "input w-full", type: "password", name, autocomplete: "new-password", required: true });
  const field = (t, el) => make("label", { className: "field" }, make("span", { className: "text-xs muted" }, t), el);
  const pass = input("password");
  pass.minLength = 8;
  const again = input("again");
  const line = make("p", { className: "text-sm bad" });
  line.setAttribute("role", "status");
  const go = make("button", { className: "btn btn-primary w-full", type: "submit" }, "Save new password");
  const form = make("form", { className: "ab-form" }, make("input", { type: "email", autocomplete: "username", value: email, hidden: true, readOnly: true }),
    field("New password", pass), field("New password again", again), make("p", { className: "muted text-sm" }, "At least 8 characters. Your devices will ask you to sign in again within an hour."), line, go);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (pass.value !== again.value) { line.textContent = "The two passwords don't match."; return; }
    go.disabled = true;
    line.textContent = "";
    try {
      const r = await ask("/auth/v1/user", "PUT", { password: pass.value });
      if (r.status === 401 || r.status === 403) return stale();
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        line.textContent = `${String(j.msg || j.message || `Supabase answered ${r.status}`).replace(/\.$/, "")}.`;
        return;
      }
      await ask("/auth/v1/logout?scope=global", "POST").catch(() => {}); // whoever knew the old password is signed out too
      show(title("Password changed"), make("p", {}, "Sign in with your new password on each of your devices. If you use Sideboard from your Home Screen, open it there."), open("Sign in"));
    } catch { line.textContent = "Couldn't reach the server. Check your connection and try again."; } finally { go.disabled = false; }
  };
  show(title("Set a new password"), ...(email ? [make("p", { className: "muted" }, `For the account ${email}.`)] : []), form);
})();
