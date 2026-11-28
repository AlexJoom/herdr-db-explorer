// Clustered layout: tables with only one neighbour sit right next to it. No app imports, so
// `node --test` can run it.
//
// A table with a single link never has to cause a crossing: next to its neighbour, nothing can come
// between them. So these tables leave the hard part of the work (leaf folding):
//
//   1. fold    remove the tables with one neighbour, again and again, so small branches fold too;
//              each folded table remembers the table it hangs on
//   2. cluster each remaining table becomes a cluster: the table, the tables it points to (lookups)
//              in a block on its left, the tables that point to it (details) in a block on its right,
//              each block in the order of the rows its lines start from, so these lines cannot cross;
//              blocks leave free bands at the rows where the table's other links start
//   3. untangle the clusters, as boxes, with the search in untangle.js
//   4. unfold  place every table at its cluster's position and extend the outer lines to the table
//
// A cluster's own lines add no crossings among themselves; lines between clusters may still cross
// them, and the result counts every crossing of the finished drawing.

import { BOX, boxSize, rowY } from "./diagram.js";
import { countCrossings, createUntangler } from "./untangle.js";

const STACK_GAP = 16;
const TRACK = 8;
const BAND = 9; // half the height of a free band for an outer line
const BALANCE = 360; // a block may grow this much taller than the other side before tables move over
const PER_COLUMN = 8; // more tables than this on one side go in several columns
const COLUMN_GAP = 28;

// Orders the lines of a gap so that pairs which can avoid a crossing do. `inner` is the side of the
// table the lines start from; tracks are numbered from that side outwards.
function orderTracks(lines) {
  const span = (l) => [Math.min(l.py, l.cy), Math.max(l.py, l.cy)];
  const inside = (y, l) => { const [a, b] = span(l); return y > a + 0.5 && y < b - 0.5; };
  // a nearer the table than b: a's piece on the far side crosses b's vertical; b's near piece crosses a's.
  const cost = (a, b) => (inside(a.cy, b) ? 1 : 0) + (inside(b.py, a) ? 1 : 0);
  return lines.slice().sort((a, b) => (cost(a, b) - cost(b, a)) || ((a.py + a.cy) - (b.py + b.cy)));
}

// The tables that fold, each with the table it hangs on.
export function fold(tables, links) {
  const ids = new Set(tables.map((t) => t.id));
  const nb = new Map([...ids].map((id) => [id, new Set()]));
  for (const l of links) {
    if (l.from === l.to || !ids.has(l.from) || !ids.has(l.to)) continue;
    nb.get(l.from).add(l.to);
    nb.get(l.to).add(l.from);
  }
  const degree = new Map([...nb].map(([id, s]) => [id, s.size]));
  const original = new Map(degree);
  const parent = new Map();
  const removed = new Set();
  const queue = [...ids].filter((id) => degree.get(id) === 1).sort();
  while (queue.length) {
    const leaf = queue.shift();
    if (removed.has(leaf) || degree.get(leaf) !== 1) continue;
    const up = [...nb.get(leaf)].find((n) => !removed.has(n));
    // Two tables left only with each other: the one with more links stays.
    if (degree.get(up) === 1 && (original.get(up) < original.get(leaf) || (original.get(up) === original.get(leaf) && up > leaf))) continue;
    removed.add(leaf);
    parent.set(leaf, up);
    degree.set(up, degree.get(up) - 1);
    if (degree.get(up) === 1) queue.push(up);
  }
  return parent;
}

/**
 * Same interface as createUntangler: step(ms), result(), progress, done, crossings, startCrossings.
 */
export function createClusterer(tables, links, options = {}) {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const plain = links.filter((l) => l.from !== l.to && byId.has(l.from) && byId.has(l.to));
  const selfLinks = links.filter((l) => l.from === l.to && byId.has(l.from));
  const parent = fold(tables, plain);
  const children = new Map();
  for (const [leaf, up] of parent) {
    if (!children.has(up)) children.set(up, []);
    children.get(up).push(leaf);
  }
  const core = tables.filter((t) => !parent.has(t.id));
  const coreIds = new Set(core.map((t) => t.id));
  const coreLinks = plain.filter((l) => coreIds.has(l.from) && coreIds.has(l.to));
  const size = (id) => boxSize(byId.get(id));
  // Links between a table and one folded neighbour, seen from the table.
  const linksTo = (n, child) => plain.filter((l) => (l.from === n && l.to === child) || (l.from === child && l.to === n));

  // A cluster laid out around its table at (0, 0); `sides` says where its folded tables may go.
  function build(n, sides, reserved) {
    const s = size(n);
    const kids = (children.get(n) ?? []).map((c) => {
      const ls = linksTo(n, c);
      const first = ls[0];
      const lookup = first.from === n; // n points to c
      const py = rowY(byId.get(n), lookup ? first.fromColumn : first.toColumn);
      return { id: c, links: ls, lookup, py };
    }).sort((a, b) => a.py - b.py);
    // Lookups left, details right; a block that grows much taller than the other gives tables away.
    const block = { left: [], right: [] };
    const height = { left: 0, right: 0 };
    for (const k of kids) {
      let side = sides.length === 1 ? sides[0] : (k.lookup ? "left" : "right");
      const other = side === "left" ? "right" : "left";
      if (sides.length === 2 && height[side] > height[other] + BALANCE) side = other;
      k.sub = build(k.id, [side], []);
      block[side].push(k);
      height[side] += k.sub.h + STACK_GAP;
    }
    const members = [{ id: n, x: 0, y: 0 }];
    const routes = [];
    for (const side of ["left", "right"]) {
      const list = block[side];
      if (!list.length) continue;
      // Stack a column so that no line of it crosses a row where an outer line comes in: tables that
      // hang on a row at or above the first such row stack upwards, those at or below the last one
      // downwards, the rest in between (skipping the free bands).
      const stack = (items, rows) => {
        const minR = rows.length ? Math.min(...rows) : Infinity;
        const maxR = rows.length ? Math.max(...rows) : -Infinity;
        const up = items.filter((k) => rows.length && k.py <= minR).sort((a, b) => b.py - a.py);
        const rest = items.filter((k) => !up.includes(k));
        let ceiling = Infinity;
        for (const k of up) {
          k.top = Math.min(k.py - k.portRel, ceiling - STACK_GAP - k.sub.h, minR - BAND - k.sub.h);
          ceiling = k.top;
        }
        let bottom = rows.length ? minR + BAND - STACK_GAP : -Infinity;
        for (const k of rest) {
          const floor = rows.length && k.py >= maxR ? maxR + BAND : -Infinity;
          let top = Math.max(bottom + STACK_GAP, k.py - k.portRel, floor);
          for (let guard = 0; guard < 80; guard++) {
            const hit = rows.find((y) => y + BAND > top && y - BAND < top + k.sub.h);
            if (hit === undefined) break;
            top = hit + BAND;
          }
          k.top = top;
          bottom = top + k.sub.h;
        }
      };
      for (const k of list) {
        const ln = k.links[0];
        k.portRel = k.sub.root.y + rowY(byId.get(k.id), k.lookup ? ln.toColumn : ln.fromColumn);
      }
      // Many tables: several columns, taken in turn so the lines interleave. The outer columns go
      // first; their rows become free bands in the columns nearer the table.
      const cols = list.length > PER_COLUMN ? Math.min(3, Math.ceil(list.length / PER_COLUMN)) : 1;
      const byCol = Array.from({ length: cols }, (_, c) => list.filter((_, i) => i % cols === c));
      let rows = reserved.slice();
      for (let c = cols - 1; c >= 0; c--) {
        stack(byCol[c], rows);
        rows = rows.concat(byCol[c].map((k) => k.top + k.portRel));
      }
      const colW = byCol.map((items) => Math.max(...items.map((k) => k.sub.w)));
      byCol.forEach((items, c) => {
        let offset = 0;
        for (let j = 0; j < c; j++) offset += colW[j] + COLUMN_GAP;
        for (const k of items) k.offset = offset;
      });
      const lines = list.flatMap((k) => k.links.map((l) => {
        const nCol = l.from === n ? l.fromColumn : l.toColumn;
        const cCol = l.from === n ? l.toColumn : l.fromColumn;
        return { k, l, py: rowY(byId.get(n), nCol), cy: k.top + k.sub.root.y + rowY(byId.get(k.id), cCol) };
      }));
      const gap = Math.max(36, lines.length * TRACK + 24);
      const blockW = Math.max(...list.map((k) => k.sub.w));
      const ordered = orderTracks(lines);
      const step = Math.min(TRACK * 2, (gap - 16) / Math.max(1, ordered.length));
      const first = (gap - step * (ordered.length - 1)) / 2;
      ordered.forEach((ln, i) => {
        const k = ln.k;
        const nEdge = side === "left" ? 0 : s.w;
        const track = side === "left" ? -first - i * step : s.w + first + i * step;
        // The folded cluster sits against the gap: right-aligned on the left, left-aligned on the right.
        const cx = side === "left" ? -gap - k.offset - k.sub.w : s.w + gap + k.offset;
        const cEdge = side === "left" ? cx + k.sub.root.x + size(k.id).w : cx + k.sub.root.x;
        const pts = ln.py === ln.cy ? [[nEdge, ln.py], [cEdge, ln.cy]] : [[nEdge, ln.py], [track, ln.py], [track, ln.cy], [cEdge, ln.cy]];
        // Points run from the referenced table to the one with the foreign key.
        routes.push({ ...ln.l, points: ln.l.to === n ? pts : pts.slice().reverse() });
        k.x = cx;
      });
      for (const k of list) {
        for (const m of k.sub.members) members.push({ id: m.id, x: k.x + m.x, y: k.top + m.y });
        for (const r of k.sub.routes) routes.push({ ...r, points: r.points.map(([x, y]) => [k.x + x, k.top + y]) });
      }
      void blockW;
    }
    // Bounds, then move everything so the cluster starts at (0, 0).
    let minX = 0, minY = 0, maxX = s.w, maxY = s.h;
    for (const m of members) {
      const z = size(m.id);
      minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
      maxX = Math.max(maxX, m.x + z.w); maxY = Math.max(maxY, m.y + z.h);
    }
    for (const r of routes) for (const [x, y] of r.points) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    return {
      w: maxX - minX,
      h: maxY - minY,
      root: { x: -minX, y: -minY },
      members: members.map((m) => ({ ...m, x: m.x - minX, y: m.y - minY })),
      routes: routes.map((r) => ({ ...r, points: r.points.map(([x, y]) => [x - minX, y - minY]) })),
    };
  }

  // Each core table: its cluster, with free bands at the rows of its links to other core tables.
  const clusters = new Map();
  const innerLines = new Map();
  const pseudo = core.map((t) => {
    const rows = coreLinks.filter((l) => l.from === t.id || l.to === t.id)
      .map((l) => rowY(t, l.from === t.id ? l.fromColumn : l.toColumn));
    const c = build(t.id, ["left", "right"], [...new Set(rows)]);
    clusters.set(t.id, c);
    // The cluster's own lines, for the search to avoid.
    const H = [];
    const V = [];
    for (const r of c.routes) for (let i = 0; i < r.points.length - 1; i++) {
      const [x1, y1] = r.points[i];
      const [x2, y2] = r.points[i + 1];
      if (y1 === y2 && x1 !== x2) H.push([Math.min(x1, x2), Math.max(x1, x2), y1]);
      else if (x1 === x2 && y1 !== y2) V.push([x1, Math.min(y1, y2), Math.max(y1, y2)]);
    }
    innerLines.set(t.id, { id: t.id, H, V, left: c.root.x, right: c.root.x + size(t.id).w });
    const ports = {};
    for (const col of t.columns) ports[col.name] = c.root.y + rowY(t, col.name);
    return { ...t, size: { w: c.w, h: c.h }, ports };
  });
  const inner = createUntangler(pseudo, coreLinks, { ...options, inner: innerLines });

  function result() {
    const res = inner.result();
    const at = new Map(res.boxes.map((b) => [b.id, b]));
    const boxes = [];
    const routes = [];
    for (const [id, c] of clusters) {
      const b = at.get(id);
      for (const m of c.members) { const z = size(m.id); boxes.push({ id: m.id, x: b.x + m.x, y: b.y + m.y, w: z.w, h: z.h }); }
      for (const r of c.routes) routes.push({ ...r, points: r.points.map(([x, y]) => [b.x + x, b.y + y]) });
    }
    // Lines between clusters start at a cluster's edge: extend them to the table itself.
    const real = new Map(boxes.map((b) => [b.id, b]));
    for (const r of res.routes) {
      if (r.from === r.to) continue;
      const pts = r.points.map((p) => p.slice());
      const fix = (p, id) => {
        const cb = at.get(id);
        const tb = real.get(id);
        if (Math.abs(p[0] - (cb.x + cb.w)) < 0.5) p[0] = tb.x + tb.w;
        else if (Math.abs(p[0] - cb.x) < 0.5) p[0] = tb.x;
      };
      fix(pts[0], r.to);
      fix(pts[pts.length - 1], r.from);
      routes.push({ ...r, points: pts });
    }
    for (const e of selfLinks) {
      const b = real.get(e.from);
      if (!b) continue;
      const t = byId.get(e.from);
      const y1 = b.y + rowY(t, e.fromColumn);
      let y2 = b.y + rowY(t, e.toColumn);
      if (y2 === y1) y2 += 6;
      routes.push({ ...e, points: [[b.x + b.w, y1], [b.x + b.w + 14, y1], [b.x + b.w + 14, y2], [b.x + b.w, y2]] });
    }
    const all = [...boxes.map((b) => [b.x, b.y, b.x + b.w, b.y + b.h]), ...routes.flatMap((r) => r.points.map(([x, y]) => [x, y, x, y]))];
    const minX = Math.min(0, ...all.map((a) => a[0]));
    const minY = Math.min(0, ...all.map((a) => a[1]));
    const shift = (b) => ({ ...b, x: b.x - minX, y: b.y - minY });
    const out = {
      boxes: boxes.map(shift),
      routes: routes.map((r) => ({ ...r, points: r.points.map(([x, y]) => [x - minX, y - minY]) })),
      width: Math.max(...all.map((a) => a[2])) - minX,
      height: Math.max(...all.map((a) => a[3])) - minY,
      tables: new Map(tables.map((t) => [t.id, { ...t, ...boxSize(t) }])),
    };
    out.crossings = countCrossings(out.routes);
    out.folded = parent.size;
    return out;
  }

  return {
    step: (ms) => inner.step(ms),
    result,
    get progress() { return inner.progress; },
    get done() { return inner.done; },
    get crossings() { return inner.crossings; },
    startCrossings: inner.startCrossings,
  };
}

/** Runs a whole clustered layout at once. */
export function cluster(tables, links, options) {
  const c = createClusterer(tables, links, options);
  while (!c.done) c.step(1000);
  return c.result();
}

export { BOX };
