// platformKit.csv: read and write CSV (Excel exports, spreadsheets). Doc: kit/lib/csv.md
(() => {
  "use strict";
  const kit = (window.platformKit = window.platformKit || {});
  if (kit.csv) return;

  /** Guess the delimiter from the first line: comma, semicolon (European Excel) or tab. */
  function guess(line) {
    const n = (c) => line.split(c).length - 1;
    const best = [",", ";", "\t"].map((c) => [c, n(c)]).sort((a, b) => b[1] - a[1])[0];
    return best[1] ? best[0] : ",";
  }

  /**
   * Parse CSV text. Handles quotes, "" inside quotes, CRLF, a BOM and blank lines.
   * options.header (default true): rows become objects keyed by the first line.
   * options.delimiter: "," ";" or "\t" (default: guessed).
   * Returns { headers, rows }.
   */
  function parse(text, options) {
    const o = Object.assign({ header: true }, options || {});
    let s = String(text).replace(/^﻿/, "");
    const firstLine = s.slice(0, s.search(/\r?\n|$/));
    const d = o.delimiter || guess(firstLine);
    const out = [];
    let row = [];
    let field = "";
    let quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i++;
          } else quoted = false;
        } else field += c;
      } else if (c === '"' && field === "") quoted = true;
      else if (c === d) {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && s[i + 1] === "\n") i++;
        row.push(field);
        field = "";
        if (row.length > 1 || row[0] !== "") out.push(row);
        row = [];
      } else field += c;
    }
    row.push(field);
    if (row.length > 1 || row[0] !== "") out.push(row);
    if (!o.header) return { headers: [], rows: out };
    const headers = (out.shift() || []).map((h, i) => h.trim() || `column${i + 1}`);
    const rows = out.map((r) => {
      const obj = {};
      headers.forEach((h, i) => (obj[h] = r[i] === undefined ? "" : r[i]));
      return obj;
    });
    return { headers, rows };
  }

  function cell(v, d, safe) {
    let s = v === null || v === undefined ? "" : String(v);
    // Excel runs cells starting with = + - @ as formulas; prefix them unless numbers.
    if (safe && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /["\r\n]/.test(s) || s.includes(d) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /**
   * Make CSV text from objects (or arrays). options.headers: column order (default: keys
   * of the first object). options.delimiter (default ","). options.safe (default true):
   * guard against spreadsheet formulas. Ends with CRLF so Excel is happy.
   */
  function stringify(rows, options) {
    const o = Object.assign({ delimiter: ",", safe: true }, options || {});
    const d = o.delimiter;
    if (!rows.length) return "";
    if (Array.isArray(rows[0])) return rows.map((r) => r.map((v) => cell(v, d, o.safe)).join(d)).join("\r\n") + "\r\n";
    const headers = o.headers || Object.keys(rows[0]);
    const lines = [headers.map((h) => cell(h, d, false)).join(d)];
    for (const r of rows) lines.push(headers.map((h) => cell(r[h], d, o.safe)).join(d));
    return lines.join("\r\n") + "\r\n";
  }

  /** "1,234.50", "1.234,50", "$12" -> number, or null if not a number. */
  function number(v) {
    let s = String(v == null ? "" : v).replace(/[^\d.,-]/g, "");
    if (!s) return null;
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  kit.csv = Object.freeze({ parse, stringify, number });
})();
