import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMoves, boxesInRect, routeBetween } from "./moves.js";
import { layout } from "./diagram.js";

const table = (id, cols) => ({ id, name: id, label: id, columns: cols.map((name) => ({ name, type: "int" })) });
const tables = [table("users", ["id", "name"]), table("orders", ["id", "user_id"])];
const links = [{ from: "orders", fromColumn: "user_id", to: "users", toColumn: "id" }];

test("routeBetween leaves the parent and ends on the child, in both directions", () => {
  const pt = tables[0];
  const ct = tables[1];
  const right = routeBetween({ x: 0, y: 0, w: 100, h: 80 }, pt, "id", { x: 300, y: 100, w: 100, h: 80 }, ct, "user_id");
  assert.equal(right[0][0], 100);
  assert.equal(right.at(-1)[0], 300);
  const left = routeBetween({ x: 300, y: 0, w: 100, h: 80 }, pt, "id", { x: 0, y: 100, w: 100, h: 80 }, ct, "user_id");
  assert.equal(left[0][0], 300);
  assert.equal(left.at(-1)[0], 100);
  const over = routeBetween({ x: 0, y: 0, w: 100, h: 80 }, pt, "id", { x: 20, y: 200, w: 100, h: 80 }, ct, "user_id");
  assert.ok(over[1][0] > 120, "overlapping boxes: the line goes round on the right");
  for (const r of [right, left, over]) {
    for (let i = 1; i < r.length; i++) assert.ok(r[i][0] === r[i - 1][0] || r[i][1] === r[i - 1][1], "orthogonal");
  }
});

test("applyMoves moves a box and draws only its lines again", () => {
  const res = layout(tables, links);
  const out = applyMoves(res, { orders: { x: 900, y: 500 }, gone: { x: 1, y: 1 } });
  const b = out.boxes.find((x) => x.id === "orders");
  assert.deepEqual([b.x, b.y], [900, 500]);
  assert.equal(out.routes[0].points.at(-1)[0], 900);
  assert.ok(out.width >= 900 + b.w);
  assert.equal(out.moved, 1);
  assert.equal(applyMoves(res, {}), res);
});

test("applyMoves keeps boxes inside the drawing", () => {
  const res = layout(tables, links);
  const b = applyMoves(res, { users: { x: -50, y: -10 } }).boxes.find((x) => x.id === "users");
  assert.deepEqual([b.x, b.y], [0, 0]);
});

test("boxesInRect finds the tables a selection box touches, from any corner", () => {
  const boxes = [{ id: "a", x: 0, y: 0, w: 100, h: 50 }, { id: "b", x: 200, y: 0, w: 100, h: 50 }, { id: "c", x: 0, y: 200, w: 100, h: 50 }];
  assert.deepEqual(boxesInRect(boxes, { x1: 250, y1: 60, x2: 50, y2: 10 }), ["a", "b"]);
  assert.deepEqual(boxesInRect(boxes, { x1: 110, y1: 60, x2: 190, y2: 190 }), []);
});

test("applyShows makes a box only a title, or shows all its columns, in place", async () => {
  const { applyShows } = await import("./moves.js");
  const { BOX, boxSize, rowY, shownColumns } = await import("./diagram.js");
  const cols = Array.from({ length: 20 }, (_, i) => (i === 17 ? "user_id" : `c${i}`));
  const big = { id: "orders", name: "orders", label: "orders", columns: cols.map((name) => ({ name, type: "int" })) };
  const res = layout([tables[0], big], links);
  const before = res.boxes.find((b) => b.id === "orders");
  // By default: 14 columns and "… 6 more"; user_id is hidden, so its line ends at the title.
  assert.equal(shownColumns(big).length, BOX.maxRows);
  assert.equal(rowY(big, "user_id"), BOX.header / 2);

  const all = applyShows(res, { orders: "all" });
  const b = all.boxes.find((x) => x.id === "orders");
  assert.deepEqual([b.x, b.y, b.w], [before.x, before.y, before.w]);
  assert.equal(b.h, boxSize({ ...big, show: "all" }).h);
  assert.ok(b.h > before.h);
  assert.equal(all.routes[0].points.at(-1)[1], b.y + BOX.header + 17 * BOX.row + BOX.row / 2);
  assert.equal(all.tables.get("orders").show, "all");
  assert.equal(res.tables.get("orders").show, undefined, "the drawing it came from stays as it was");

  const min = applyShows(res, { users: "min" });
  const u = min.boxes.find((x) => x.id === "users");
  assert.equal(u.h, BOX.header);
  assert.equal(min.routes[0].points[0][1], u.y + BOX.header / 2);

  assert.equal(applyShows(res, {}), res);
  assert.equal(applyShows(res, { orders: "some", gone: "min" }), res, "no change: the same drawing");
});
