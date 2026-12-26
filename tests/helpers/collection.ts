// Loads plain browser scripts into a fresh window for the tests.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Load plain browser scripts (no SDK) into a fresh window. */
export function loadScripts(files: string[]) {
  const win: any = {};
  win.window = win;
  for (const f of files) vm.runInNewContext(readFileSync(join(root, f), "utf8"), { window: win, console, JSON, Math, Number, String, Object, Array, Map, Set, RegExp });
  return win;
}
