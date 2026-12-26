// Light or dark: follows the device until you pick one with the switch. Loaded in the head, so the page never flashes.
(() => {
  "use strict";
  const KEY = "sideboard-theme"; // "light", "dark" or absent (follow the device)
  const wantsDark = matchMedia("(prefers-color-scheme: dark)");
  let memory = "";
  const picked = () => { try { return localStorage.getItem(KEY) || ""; } catch { return memory; } };
  const now = () => picked() || (wantsDark.matches ? "dark" : "light");
  function apply() {
    const t = now();
    document.documentElement.dataset.theme = `sideboard-${t}`;
    document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#383838" : "#e2e2e2";
    dispatchEvent(new CustomEvent("sideboard-theme", { detail: t }));
  }
  function set(t) {
    memory = t;
    try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch { /* private window: until it closes */ }
    apply();
  }
  wantsDark.addEventListener("change", apply);
  apply();
  window.tcgTheme = Object.freeze({ set, now, picked });
})();
