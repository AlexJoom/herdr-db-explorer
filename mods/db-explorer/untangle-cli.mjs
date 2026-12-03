// Runs an untangle search outside the app, where it is faster and never blocks the window.
//   node untangle-cli.mjs <input.json> <budget ms> [progress.json] [untangled|clustered|layered]
// The input holds { tables, links }; the drawing goes to stdout as JSON. While it runs, the progress
// file holds { progress, crossings, start }, so the app can show how far it is.
import { readFileSync, writeFileSync } from "node:fs";
import { countCrossings, createUntangler } from "./untangle.js";
import { createClusterer } from "./cluster.js";
import { layout } from "./diagram.js";

const [file, budget = "15000", progressFile, style = "untangled"] = process.argv.slice(2);
const { tables, links } = JSON.parse(readFileSync(file, "utf8"));
if (style === "layered") {
  // The quick layout: too slow for a large database in the window's script engine. No process.exit
  // here: it ends the process before a pipe has taken all of the output (64 KiB).
  const r = layout(tables, links);
  process.stdout.write(JSON.stringify({ boxes: r.boxes, routes: r.routes, width: r.width, height: r.height, crossings: countCrossings(r.routes) }));
} else {
  untangle();
}

function untangle() {
  const u = (style === "clustered" ? createClusterer : createUntangler)(tables, links, { budget: Number(budget) });
  const report = () => {
    if (!progressFile) return;
    try { writeFileSync(progressFile, JSON.stringify({ progress: u.progress, crossings: u.crossings, start: u.startCrossings })); } catch { /* progress is a convenience */ }
  };
  report();
  while (!u.done) { u.step(300); report(); }
  const r = u.result();
  process.stdout.write(JSON.stringify({ boxes: r.boxes, routes: r.routes, width: r.width, height: r.height, crossings: r.crossings, start: u.startCrossings }));
}
