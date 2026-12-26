// Keeps a copy of the app itself (sw.js), so it opens without a connection.
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch((e) => console.warn("offline copy", e));
