// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { cluster, fold } from "./cluster.js";
import { untangle } from "./untangle.js";

const table = (id, cols) => ({ id, label: id, columns: cols.map((name) => ({ name, type: "int" })) });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const gap = (A, B) => Math.hypot(Math.max(0, Math.max(A.x, B.x) - Math.min(A.x + A.w, B.x + B.w)), Math.max(0, Math.max(A.y, B.y) - Math.min(A.y + A.h, B.y + B.h)));

function check(r) {
  for (const route of r.routes) {
    for (const p of route.points) assert.ok(p.every(Number.isFinite), "finite points");
    for (let i = 1; i < route.points.length; i++) {
      const [a, b] = [route.points[i - 1], route.points[i]];
      assert.ok(a[0] === b[0] || a[1] === b[1], "orthogonal steps");
    }
  }
  for (let i = 0; i < r.boxes.length; i++) for (let j = i + 1; j < r.boxes.length; j++) assert.ok(!overlap(r.boxes[i], r.boxes[j]), `${r.boxes[i].id} overlaps ${r.boxes[j].id}`);
}

// Two hubs linked to each other, each with lookups and details, and a chain on one lookup.
function schema() {
  const tables = [table("a", ["id", "l1_id", "l2_id", "b_id"]), table("b", ["id", "l3_id", "a_id"])];
  const links = [{ from: "a", to: "b", fromColumn: "b_id", toColumn: "id" }];
  for (const [hub, lk] of [["a", "l1"], ["a", "l2"], ["b", "l3"]]) {
    tables.push(table(lk, ["id", "name"]));
    links.push({ from: hub, to: lk, fromColumn: `${lk}_id`, toColumn: "id" });
  }
  for (let i = 0; i < 4; i++) for (const hub of ["a", "b"]) {
    tables.push(table(`${hub}d${i}`, ["id", `${hub}_id`]));
    links.push({ from: `${hub}d${i}`, to: hub, fromColumn: `${hub}_id`, toColumn: "id" });
  }
  tables.push(table("deep", ["id", "ad0_id"]));
  links.push({ from: "deep", to: "ad0", fromColumn: "ad0_id", toColumn: "id" });
  return { tables, links };
}

test("fold removes tables with one neighbour, also chains; a tree folds into one table", () => {
  const { tables, links } = schema();
  const parent = fold(tables, links);
  assert.equal(parent.get("l1"), "a");
  assert.equal(parent.get("deep"), "ad0");
  assert.equal(parent.get("ad0"), "a");
  assert.equal(tables.filter((t) => !parent.has(t.id)).length, 1);
  // A cycle does not fold.
  const ring = ["p", "q", "r"].map((id) => table(id, ["id", "next_id"]));
  const ringLinks = [["p", "q"], ["q", "r"], ["r", "p"]].map(([from, to]) => ({ from, to, fromColumn: "next_id", toColumn: "id" }));
  assert.equal(fold(ring, ringLinks).size, 0);
});

test("a single chain keeps one table", () => {
  const parent = fold([table("x", ["id"]), table("y", ["id", "x_id"])], [{ from: "y", to: "x", fromColumn: "x_id", toColumn: "id" }]);
  assert.equal(parent.size, 1);
});

test("clustered: neighbours sit close, no overlaps, no crossings in a tree-like schema", () => {
  const { tables, links } = schema();
  const r = cluster(tables, links, { iterations: 2000 });
  check(r);
  const box = new Map(r.boxes.map((b) => [b.id, b]));
  for (const [leaf, up] of fold(tables, links)) assert.ok(gap(box.get(leaf), box.get(up)) < 320, `${leaf} near ${up}`);
  assert.equal(r.crossings, 0);
  assert.equal(r.routes.length, links.length);
});

test("clustered and untangled draw the same tables and links", () => {
  const { tables, links } = schema();
  const a = cluster(tables, links, { iterations: 1500 });
  const b = untangle(tables, links, { iterations: 1500 });
  assert.deepEqual(a.boxes.map((x) => x.id).sort(), b.boxes.map((x) => x.id).sort());
  assert.equal(a.routes.length, b.routes.length);
});

test("a hub with many satellites uses several columns", () => {
  const tables = [table("hub", ["id"])];
  const links = [];
  for (let i = 0; i < 20; i++) {
    tables.push(table(`d${i}`, ["id", "hub_id"]));
    links.push({ from: `d${i}`, to: "hub", fromColumn: "hub_id", toColumn: "id" });
  }
  const r = cluster(tables, links);
  check(r);
  const xs = new Set(r.boxes.filter((b) => b.id !== "hub").map((b) => Math.round(b.x)));
  assert.ok(xs.size >= 2, "more than one column");
});
