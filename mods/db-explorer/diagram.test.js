// Run with: node --test mods/db-explorer/
import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, neighbourhood, rowY, segments } from "./diagram.js";

const table = (id, cols) => ({ id, label: id, columns: cols.map((name) => ({ name, type: "int" })) });

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function check(result) {
  for (const r of result.routes) {
    for (const p of r.points) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]), `finite point in ${r.from}→${r.to}`);
    for (let i = 1; i < r.points.length; i++) {
      const [a, b] = [r.points[i - 1], r.points[i]];
      assert.ok(a[0] === b[0] || a[1] === b[1], `orthogonal step in ${r.from}→${r.to}`);
    }
  }
  const bs = result.boxes;
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) assert.ok(!overlap(bs[i], bs[j]), `${bs[i].id} and ${bs[j].id} overlap`);
}

test("a referenced table sits left of the tables that reference it", () => {
  const r = layout(
    [table("users", ["id", "name"]), table("posts", ["id", "user_id"]), table("comments", ["id", "post_id", "user_id"])],
    [
      { from: "posts", to: "users", fromColumn: "user_id", toColumn: "id" },
      { from: "comments", to: "posts", fromColumn: "post_id", toColumn: "id" },
      { from: "comments", to: "users", fromColumn: "user_id", toColumn: "id" },
    ],
  );
  const x = Object.fromEntries(r.boxes.map((b) => [b.id, b.x]));
  assert.ok(x.users < x.posts && x.posts < x.comments);
  assert.equal(r.routes.length, 3);
  check(r);
});

test("a connection starts at the foreign key row and ends at the referenced row", () => {
  const users = table("users", ["id", "name"]);
  const posts = table("posts", ["id", "title", "user_id"]);
  const r = layout([users, posts], [{ from: "posts", to: "users", fromColumn: "user_id", toColumn: "id" }]);
  const box = Object.fromEntries(r.boxes.map((b) => [b.id, b]));
  const pts = r.routes[0].points;
  assert.deepEqual(pts[0], [box.users.x + box.users.w, box.users.y + rowY(users, "id")]);
  assert.deepEqual(pts.at(-1), [box.posts.x, box.posts.y + rowY(posts, "user_id")]);
  check(r);
});

test("cycles, self references and long links still give an orthogonal layout", () => {
  const tables = ["a", "b", "c", "d", "e"].map((n) => table(n, ["id", "ref", "parent_id"]));
  const links = [
    { from: "b", to: "a", fromColumn: "ref", toColumn: "id" },
    { from: "c", to: "b", fromColumn: "ref", toColumn: "id" },
    { from: "d", to: "c", fromColumn: "ref", toColumn: "id" },
    { from: "a", to: "d", fromColumn: "ref", toColumn: "id" },
    { from: "d", to: "a", fromColumn: "parent_id", toColumn: "id" },
    { from: "e", to: "e", fromColumn: "parent_id", toColumn: "id" },
  ];
  const r = layout(tables, links);
  assert.equal(r.routes.length, links.length);
  check(r);
});

test("tables without foreign keys go in a grid below", () => {
  const r = layout([table("a", ["id"]), table("b", ["id", "a_id"]), table("loose", ["id"])], [{ from: "b", to: "a", fromColumn: "a_id", toColumn: "id" }]);
  const box = Object.fromEntries(r.boxes.map((b) => [b.id, b]));
  assert.ok(box.loose.y > Math.max(box.a.y + box.a.h, box.b.y + box.b.h));
  check(r);
});

test("a big schema lays out quickly and without overlaps", () => {
  const tables = Array.from({ length: 300 }, (_, i) => table(`t${i}`, ["id", "a_id", "b_id"]));
  const links = [];
  for (let i = 1; i < 300; i++) {
    links.push({ from: `t${i}`, to: `t${Math.floor(i / 3)}`, fromColumn: "a_id", toColumn: "id" });
    if (i % 7 === 0) links.push({ from: `t${i}`, to: `t${(i * 13) % i}`, fromColumn: "b_id", toColumn: "id" });
  }
  const started = Date.now();
  const r = layout(tables, links);
  assert.ok(Date.now() - started < 1500, "under 1.5 s");
  check(r);
});

test("segments and neighbourhood", () => {
  assert.equal(segments([[0, 0], [10, 0], [10, 20]]).length, 2);
  const n = neighbourhood(["a", "b", "c", "d"], [{ from: "b", to: "a" }, { from: "c", to: "b" }, { from: "d", to: "c" }], "b");
  assert.deepEqual([...n.ids].sort(), ["a", "b", "c"]);
  assert.equal(n.links.length, 2);
});

test("the drawing starts at the top left", () => {
  const tables = [table("hub", ["id"]), ...Array.from({ length: 30 }, (_, i) => table(`c${i}`, ["id", "hub_id"]))];
  const links = tables.slice(1).map((t) => ({ from: t.id, to: "hub", fromColumn: "hub_id", toColumn: "id" }));
  const r = layout(tables, links);
  assert.equal(Math.min(...r.boxes.map((b) => b.y)), 0);
  assert.equal(Math.min(...r.boxes.map((b) => b.x)), 0);
  check(r);
});

test("neighbourhood by levels", () => {
  const links = [{ from: "b", to: "a" }, { from: "c", to: "b" }, { from: "d", to: "c" }, { from: "e", to: "d" }];
  const ids = ["a", "b", "c", "d", "e"];
  assert.deepEqual([...neighbourhood(ids, links, "c", 1).ids].sort(), ["b", "c", "d"]);
  assert.deepEqual([...neighbourhood(ids, links, "c", 2).ids].sort(), ["a", "b", "c", "d", "e"]);
  assert.equal(neighbourhood(ids, links, "a", 2).links.length, 2);
});
