// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { layout } from "./diagram.js";
import { countCrossings, untangle } from "./untangle.js";
import { toSvg } from "./diagram-svg.js";

const table = (id, cols) => ({ id, label: id, columns: cols.map((name) => ({ name, type: "int" })) });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function check(r) {
  for (const route of r.routes) {
    for (const p of route.points) assert.ok(p.every(Number.isFinite), "finite points");
    for (let i = 1; i < route.points.length; i++) {
      const [a, b] = [route.points[i - 1], route.points[i]];
      assert.ok(a[0] === b[0] || a[1] === b[1], "orthogonal steps");
    }
  }
  for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) assert.ok(!overlap(r.boxes[i], r.boxes[j]), "no overlapping boxes");
}

// A star of lookups around a hub, the shape that tangles a layered layout: it is planar.
function hub(n) {
  const tables = [table("hub", ["id", ...Array.from({ length: n }, (_, i) => `l${i}_id`)])];
  const links = [];
  for (let i = 0; i < n; i++) {
    tables.push(table(`l${i}`, ["id", "name"]));
    tables.push(table(`c${i}`, ["id", "hub_id"]));
    links.push({ from: "hub", to: `l${i}`, fromColumn: `l${i}_id`, toColumn: "id" });
    links.push({ from: `c${i}`, to: "hub", fromColumn: "hub_id", toColumn: "id" });
  }
  return { tables, links };
}

test("countCrossings counts proper crossings only", () => {
  const routes = [
    { from: "a", to: "b", points: [[0, 10], [100, 10]] },
    { from: "c", to: "d", points: [[50, 0], [50, 20]] },
    { from: "e", to: "f", points: [[100, 0], [100, 20]] }, // touches an end: not a crossing
  ];
  assert.equal(countCrossings(routes), 1);
});

test("a planar schema gets no crossings, and fewer than the layered layout", () => {
  const { tables, links } = hub(6);
  const before = countCrossings(layout(tables, links).routes);
  const r = untangle(tables, links, { iterations: 6000 });
  assert.equal(r.crossings, 0);
  assert.ok(r.crossings <= before);
  check(r);
});

test("never worse than the layered start, and the same for the same seed", () => {
  const tables = Array.from({ length: 30 }, (_, i) => table(`t${i}`, ["id", "a_id", "b_id"]));
  const links = [];
  for (let i = 1; i < 30; i++) {
    links.push({ from: `t${i}`, to: `t${Math.floor(i / 2)}`, fromColumn: "a_id", toColumn: "id" });
    if (i % 4 === 0) links.push({ from: `t${i}`, to: `t${(i * 7) % 29}`, fromColumn: "b_id", toColumn: "id" });
  }
  const before = countCrossings(layout(tables, links).routes);
  const a = untangle(tables, links, { iterations: 3000, seed: 3 });
  const b = untangle(tables, links, { iterations: 3000, seed: 3 });
  assert.ok(a.crossings <= before, `${a.crossings} <= ${before}`);
  assert.deepEqual(a.boxes, b.boxes);
  check(a);
});

test("tables without links and self references are kept", () => {
  const tables = [table("a", ["id"]), table("b", ["id", "a_id"]), table("tree", ["id", "parent_id"]), table("loose", ["id"])];
  const links = [{ from: "b", to: "a", fromColumn: "a_id", toColumn: "id" }, { from: "tree", to: "tree", fromColumn: "parent_id", toColumn: "id" }];
  const r = untangle(tables, links, { iterations: 500 });
  assert.deepEqual(r.boxes.map((x) => x.id).sort(), ["a", "b", "loose", "tree"]);
  assert.equal(r.routes.length, 2);
  check(r);
});

test("toSvg draws every table and line, and escapes names", () => {
  const tables = [table("a<b", ["id"]), table("c", ["id", "a_id"])];
  const links = [{ from: "c", to: "a<b", fromColumn: "a_id", toColumn: "id" }];
  const { svg, width, height } = toSvg(layout(tables, links), { title: "x & y", focus: "c" });
  assert.match(svg, /^<svg /);
  assert.match(svg, /a&lt;b/);
  assert.match(svg, /x &amp; y/);
  assert.equal((svg.match(/fill="none" stroke=/g) ?? []).length, 1);
  assert.ok(width > 0 && height > 0);
});

test("toSvg keeps long names inside their box", async () => {
  const { fit } = await import("./diagram-svg.js");
  assert.equal(fit("short", 100, 7), "short");
  assert.equal(fit("projects_transactioneventprojecthourlystatistic · 10 partitions", 140, 7), "projects_transactio…");
  const long = { id: "t", label: "projects_transactioneventprojecthourlystatistic · 10 partitions", columns: [{ name: "a_really_long_column_name_that_goes_on", type: "timestamp with time zone" }] };
  const { svg } = toSvg(layout([long], []));
  assert.match(svg, /…</);
  assert.doesNotMatch(svg, /10 partitions</);
});

test("box titles keep the partition count when the name shortens", async () => {
  const { boxTitle } = await import("./diagram-svg.js");
  const t = { label: "projects_transactioneventprojecthourlystatistic · 10 partitions", partitions: 10 };
  const title = boxTitle(t, 300);
  assert.match(title, /… · 10 partitions$/);
  assert.equal(boxTitle({ label: "users", partitions: null }, 300), "users");
});

test("countCrossings gives the same count as comparing every pair", async () => {
  const { countCrossings } = await import("./untangle.js");
  const slow = (routes) => {
    const H = [], V = [];
    routes.forEach((r, k) => {
      if (r.from === r.to) return;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x1, y1] = r.points[i], [x2, y2] = r.points[i + 1];
        if (y1 === y2 && x1 !== x2) H.push([Math.min(x1, x2), Math.max(x1, x2), y1, k]);
        else if (x1 === x2 && y1 !== y2) V.push([x1, Math.min(y1, y2), Math.max(y1, y2), k]);
      }
    });
    let n = 0;
    for (const h of H) for (const v of V) if (h[3] !== v[3] && v[0] > h[0] + 0.5 && v[0] < h[1] - 0.5 && h[2] > v[1] + 0.5 && h[2] < v[2] - 0.5) n++;
    return n;
  };
  let seed = 3;
  const rnd = (m) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  for (let round = 0; round < 20; round++) {
    const routes = Array.from({ length: 40 }, (_, k) => {
      // Orthogonal lines on a coarse grid, so that ends meet and lines touch as well as cross.
      let x = rnd(30) * 10, y = rnd(30) * 10;
      const points = [[x, y]];
      for (let i = 0; i < 4; i++) { if (i % 2) y = rnd(30) * 10; else x = rnd(30) * 10; points.push([x, y]); }
      return { from: `a${k}`, to: k % 9 ? `b${k}` : `a${k}`, points };
    });
    assert.equal(countCrossings(routes), slow(routes));
  }
});

test("untangle-cli gives the whole quick layout through a pipe, also above 64 KiB", async () => {
  const { execFileSync } = await import("node:child_process");
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const cols = Array.from({ length: 14 }, (_, i) => ({ name: `column_${i}`, type: "integer" }));
  const tables = Array.from({ length: 90 }, (_, i) => ({ id: `t${i}`, name: `t${i}`, label: `t${i}`, columns: cols }));
  const links = tables.slice(1).flatMap((t, i) => [0, 1, 2].map((k) => ({ from: t.id, fromColumn: `column_${k + 1}`, to: tables[(i * 7 + k) % (i + 1)].id, toColumn: "column_0" })));
  const file = `${mkdtempSync(`${tmpdir()}/dbx-`)}/input.json`;
  writeFileSync(file, JSON.stringify({ tables, links }));
  // The reader waits before it reads, as the app's can: output still in the pipe must not be lost.
  const cli = new URL("./untangle-cli.mjs", import.meta.url).pathname;
  const out = execFileSync("sh", ["-c", '"$0" "$1" "$2" 1000 "" layered | (sleep 0.5; cat)', process.execPath, cli, file], { maxBuffer: 1e8 }).toString();
  assert.ok(out.length > 65536, `the output is ${out.length} bytes`);
  const r = JSON.parse(out);
  assert.equal(r.boxes.length, 90);
  assert.equal(typeof r.crossings, "number");
});
