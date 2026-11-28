// Runs an untangle search outside the app, where it is faster and never blocks the window.
//   node untangle-cli.mjs <input.json> <budget ms> [progress.json] [untangled|clustered]
// The input holds { tables, links }; the drawing goes to stdout as JSON. While it runs, the progress
// file holds { progress, crossings, start }, so the app can show how far it is.
import { readFileSync, writeFileSync } from "node:fs";
import { createUntangler } from "./untangle.js";
import { createClusterer } from "./cluster.js";

const [file, budget = "15000", progressFile, style = "untangled"] = process.argv.slice(2);
const { tables, links } = JSON.parse(readFileSync(file, "utf8"));
const u = (style === "clustered" ? createClusterer : createUntangler)(tables, links, { budget: Number(budget) });
const report = () => {
  if (!progressFile) return;
  try { writeFileSync(progressFile, JSON.stringify({ progress: u.progress, crossings: u.crossings, start: u.startCrossings })); } catch { /* progress is a convenience */ }
};
report();
while (!u.done) { u.step(300); report(); }
const r = u.result();
process.stdout.write(JSON.stringify({ boxes: r.boxes, routes: r.routes, width: r.width, height: r.height, crossings: r.crossings, start: u.startCrossings }));
