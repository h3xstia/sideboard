// platformKit.charts: small SVG bar and line charts in the kit's colours. Doc: kit/lib/charts.md
(() => {
  "use strict";
  const kit = (window.platformKit = window.platformKit || {});
  if (kit.charts) return;

  const NS = "http://www.w3.org/2000/svg";
  const SERIES = ["var(--color-primary)", "var(--color-secondary)", "var(--color-accent)", "var(--color-info)", "var(--color-warning)"];

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }

  function fmt(n) {
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
    if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "k";
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
  }

  function frame(target, o) {
    const w = o.width || target.clientWidth || 320;
    const h = o.height || 160;
    target.textContent = "";
    const svg = el("svg", { viewBox: `0 0 ${w} ${h}`, width: "100%", height: h, role: "img" }, target);
    if (o.label) el("title", {}, svg).textContent = o.label;
    return { svg, w, h, pad: { l: 36, r: 8, t: 8, b: o.labels === false ? 8 : 22 } };
  }

  function text(svg, x, y, anchor, s) {
    const t = el("text", { x, y, "text-anchor": anchor, "font-size": 10, fill: "currentColor", opacity: 0.6 }, svg);
    t.textContent = s;
  }

  function axis(svg, x0, x1, y, max, pad, min, format) {
    // The chart's own format when it is short enough for the margin ("80%"), else the plain number.
    const f = (v) => { const s = format ? String(format(v)) : ""; return s && s.length <= 6 ? s : fmt(v); };
    el("line", { x1: x0, x2: x1, y1: y, y2: y, stroke: "var(--color-base-300)" }, svg);
    text(svg, pad.l - 6, pad.t + 10, "end", f(max));
    if (min !== undefined && f(min) !== f(max)) text(svg, pad.l - 6, y, "end", f(min));
  }

  /**
   * Draw again when the box gets a different width: a chart drawn in a hidden tab has none yet,
   * and the window can be resized. Only the latest chart in a box is redrawn.
   */
  const live = new WeakMap(); // target -> { width, draw }
  const watcher = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const c = live.get(target);
      const w = target.clientWidth;
      if (!c || !w || Math.abs(w - c.width) < 2) continue;
      if (!target.contains(c.svg)) { live.delete(target); watcher.unobserve(target); continue; } // replaced by other content
      c.width = w;
      c.svg = c.draw();
    }
  }) : null;
  function keep(target, svg, draw, o) {
    if (!watcher || o.width) return svg;
    live.set(target, { width: target.clientWidth, svg, draw });
    watcher.observe(target);
    return svg;
  }

  /**
   * Bars. data: [{ label, value }]. options: { height, label (for screen readers),
   * labels: false to hide x labels, format(v) for tooltips }.
   */
  function bar(target, data, options) {
    const o = options || {};
    return keep(target, drawBar(target, data, o), () => drawBar(target, data, o), o);
  }
  function drawBar(target, data, o) {
    const { svg, w, h, pad } = frame(target, o);
    const top = Math.max(0, ...data.map((d) => d.value));
    const max = top || 1; // all zero: no bars, and a plain 0 on the axis
    const plotH = h - pad.t - pad.b;
    const step = (w - pad.l - pad.r) / Math.max(1, data.length);
    const bw = Math.max(2, step * 0.7);
    data.forEach((d, i) => {
      const bh = Math.max(0, (d.value / max) * plotH);
      const x = pad.l + i * step + (step - bw) / 2;
      const r = el("rect", { x, y: h - pad.b - bh, width: bw, height: bh, rx: 2, fill: d.color || SERIES[0] }, svg);
      el("title", {}, r).textContent = `${d.label}: ${o.format ? o.format(d.value) : fmt(d.value)}`;
      if (o.labels !== false && step > 24) {
        const t = el("text", { x: x + bw / 2, y: h - 6, "text-anchor": "middle", "font-size": 10, fill: "currentColor", opacity: 0.7 }, svg);
        t.textContent = String(d.label).slice(0, Math.floor(step / 6));
      }
    });
    axis(svg, pad.l, w - pad.r, h - pad.b, top, pad, undefined, o.format);
    return svg;
  }

  /**
   * Lines. series: [{ name, points: [{ x, y }] }] or one array of numbers. x may be numbers
   * or Dates. options: { height, label, format(y), zero: true to always start the axis at 0 }.
   * Values that stay close together (all above half the highest) get an axis fitted to them.
   */
  function line(target, series, options) {
    const o = options || {};
    return keep(target, drawLine(target, series, o), () => drawLine(target, series, o), o);
  }
  function drawLine(target, series, o) {
    const list = Array.isArray(series) && typeof series[0] === "number" ? [{ name: "", points: series.map((y, x) => ({ x, y })) }] : series;
    const all = list.flatMap((s) => s.points);
    const dates = all.length > 1 && all.every((p) => p.x instanceof Date);
    const { svg, w, h, pad } = frame(target, Object.assign({ labels: dates }, o));
    if (!all.length) return svg;
    const xs = all.map((p) => +p.x);
    const ys = all.map((p) => p.y);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    let [y0, y1] = [Math.min(0, ...ys), Math.max(1e-9, ...ys)];
    const low = Math.min(...ys);
    if (!o.zero && low > y1 / 2 && y1 > low) y0 = Math.max(0, low - (y1 - low) * 0.15);
    const sx = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r);
    const sy = (y) => h - pad.b - ((y - y0) / (y1 - y0 || 1)) * (h - pad.t - pad.b);
    list.forEach((s, i) => {
      const pts = s.points.slice().sort((a, b) => +a.x - +b.x);
      const color = s.color || SERIES[i % SERIES.length];
      el("polyline", { points: pts.map((p) => `${sx(+p.x)},${sy(p.y)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round" }, svg);
      for (const p of pts) {
        const c = el("circle", { cx: sx(+p.x), cy: sy(p.y), r: 2.5, fill: color }, svg);
        const when = p.x instanceof Date ? p.x.toLocaleDateString() : p.x;
        el("title", {}, c).textContent = `${s.name ? s.name + " " : ""}${when}: ${o.format ? o.format(p.y) : fmt(p.y)}`;
      }
    });
    axis(svg, pad.l, w - pad.r, h - pad.b, y1, pad, y0, o.format);
    if (dates && o.labels !== false && x1 > x0) {
      const day = (x) => new Date(x).toLocaleDateString(undefined, { day: "numeric", month: "short" });
      text(svg, pad.l, h - 6, "start", day(x0));
      text(svg, w - pad.r, h - 6, "end", day(x1));
    }
    return svg;
  }

  kit.charts = Object.freeze({ bar, line, format: fmt });
})();
