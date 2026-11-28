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
