// Keeps a copy of the app itself (sw.js), so it opens at once and without a connection. The copy is checked against the
// site after the app has opened, and again when you come back to it after a while.
(() => {
  "use strict";
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  const AGAIN = 10 * 60000;
  let last = 0;
  let told = false;
  function check() {
    const app = navigator.serviceWorker.controller; // none on the first visit: that copy is being made now
    if (!app || Date.now() - last < AGAIN) return;
    last = Date.now();
    app.postMessage("check");
  }
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data !== "new-version" || told) return;
    told = true;
    platform.notify("There's a new version of Sideboard.", "info", { label: "Reload", run: async () => { await window.tcgData.flush(); location.reload(); } });
  });
  // Only once everything has loaded, so it never slows down opening.
  addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch((e) => console.warn("offline copy", e)); check(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();
