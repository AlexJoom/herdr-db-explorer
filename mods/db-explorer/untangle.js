// Untangle: move the tables of a diagram until its lines cross as little as possible, with no app
// imports, so `node --test` can run it.
//
// The layered layout (diagram.js) orders tables to reduce crossings between abstract edges. The lines
// a person sees are different: they leave a box at a column's row, run through the gaps between
// columns and pass other boxes. This module counts the crossings of the drawn lines themselves and
// lowers that count with a seeded local search (simulated annealing):
//
//   state     the tables in columns, in order, each with a preferred top y
//   geometry  boxes stacked in their columns; every link routed with horizontal and vertical
//             segments through one gap; the vertical segments of a gap ordered so that pairs that
//             can avoid a crossing do
//   cost      crossings, then lines through boxes, then bends, then length and size
//   moves     swap two tables, move a table to another column or place, shift a table up or down,
//             or line a table up with a neighbour so that their link becomes one straight line
//
// A drawing with no crossings at all exists only for a planar graph; for the rest the search finds
// a low count. The search is deterministic for a given seed.

import { BOX, boxSize, layout, rowY } from "./diagram.js";

const GAP_MIN = 64;
const TRACK = 10;
const NODE_GAP = 28;
const COST = { cross: 1000, hit: 600, overlap: 400, bend: 12, length: 0.15, size: 1 };
const ASPECT = 1.6; // the shape to aim for: width over height

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// Proper crossings between the horizontal and vertical segments of different routes.
export function countCrossings(routes) {
  const H = [];
  const V = [];
  routes.forEach((r, k) => {
    if (r.from === r.to) return;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [x1, y1] = r.points[i];
      const [x2, y2] = r.points[i + 1];
      if (y1 === y2 && x1 !== x2) H.push([Math.min(x1, x2), Math.max(x1, x2), y1, k]);
      else if (x1 === x2 && y1 !== y2) V.push([x1, Math.min(y1, y2), Math.max(y1, y2), k]);
    }
  });
  // Verticals sorted by x: each horizontal looks only at the verticals between its ends. Comparing
  // every pair took seconds in the app's script engine for a few hundred lines.
  V.sort((a, b) => a[0] - b[0]);
  const vx = V.map((v) => v[0]);
  let n = 0;
  for (const h of H) {
    let lo = 0;
    let hi = vx.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vx[mid] > h[0] + 0.5) hi = mid; else lo = mid + 1; }
    for (let i = lo; i < V.length && vx[i] < h[1] - 0.5; i++) {
      const v = V[i];
      if (h[3] !== v[3] && h[2] > v[1] + 0.5 && h[2] < v[2] - 0.5) n++;
    }
  }
  return n;
}

/**
 * Prepares a search. `step(ms)` runs it for about that long and returns the progress, 0 to 1;
 * `result()` gives the best drawing so far, in the shape `layout()` returns, with `crossings`.
 */
export function createUntangler(tables, links, { seed = 7, iterations, budget = Infinity, inner = null } = {}) {
  const base = layout(tables, links);
  const byId = base.tables;
  const edges = links.filter((l) => byId.has(l.from) && byId.has(l.to) && l.from !== l.to);
  const connected = new Set(edges.flatMap((e) => [e.from, e.to]));
  const size = new Map([...byId].map(([id, t]) => [id, { w: t.w, h: t.h }]));
  const port = new Map(); // "table\0column" → y inside the box
  for (const e of edges) {
    port.set(`${e.from}\u0000${e.fromColumn}`, rowY(byId.get(e.from), e.fromColumn));
    port.set(`${e.to}\u0000${e.toColumn}`, rowY(byId.get(e.to), e.toColumn));
  }
  const portY = (id, col) => port.get(`${id}\u0000${col}`);
  for (const e of edges) { e._p = portY(e.to, e.toColumn); e._c = portY(e.from, e.fromColumn); }

  // The start: the columns of the layered layout, each table where it was drawn.
  const boxOf = new Map(base.boxes.map((b) => [b.id, b]));
  let cols = (base.columns ?? []).map((c) => c.filter((id) => connected.has(id))).filter((c) => c.length);
  // A column much taller than the aimed shape allows is split into neighbouring columns, so the
  // search starts from a landscape drawing instead of one long strip.
  let area = 0;
  for (const id of connected) { const z = byId.get(id); area += (z.w + GAP_MIN) * (z.h + NODE_GAP); }
  const maxColumn = Math.max(1200, Math.sqrt(area / ASPECT) * 1.6);
  const split = [];
  let splitAny = false;
  for (const c of cols) {
    let part = [];
    let h = 0;
    for (const id of c) {
      const z = byId.get(id).h + NODE_GAP;
      if (part.length && h + z > maxColumn) { split.push(part); part = []; h = 0; splitAny = true; }
      part.push(id);
      h += z;
    }
    if (part.length) split.push(part);
  }
  cols = split;
  cols.push([]);
  cols.unshift([]);
  // After a split, tables start stacked from the top of their column.
  let pref = new Map([...connected].map((id) => [id, splitAny ? 0 : boxOf.get(id)?.y ?? 0]));
  const nodes = [...connected];
  let total = nodes.length < 2 ? 0 : iterations ?? Math.min(36000, 4500 + edges.length * 150);
  const RESTARTS = 3;
  let random = rng(seed);

  // Geometry of a state. Returns the cost and, when `full`, the drawing.
  function evaluate(columns, prefs, full = false) {
    const colOf = new Map();
    const y = new Map();
    const colW = columns.map((c) => Math.max(0, ...c.map((id) => size.get(id).w)));
    columns.forEach((c, ci) => {
      let bottom = -NODE_GAP;
      for (const id of c) {
        colOf.set(id, ci);
        const top = Math.max(bottom + NODE_GAP, prefs.get(id));
        y.set(id, top);
        bottom = top + size.get(id).h;
      }
    });
    // Route: which gap each link uses (gap g sits right of column g).
    const routes = [];
    const perGap = columns.map(() => []);
    for (const e of edges) {
      const pc = colOf.get(e.to);
      const cc = colOf.get(e.from);
      const py = y.get(e.to) + e._p;
      const cy = y.get(e.from) + e._c;
      let r;
      if (pc === cc) r = { e, gap: pc, kind: "loop", py, cy };
      else if (pc < cc) r = { e, kind: "right", py, cy, gaps: [pc, cc - 1] };
      else r = { e, kind: "left", py, cy, gaps: [cc, pc - 1] };
      routes.push(r);
    }
    // Column x positions from the number of vertical tracks each gap needs; choose gaps first.
    const xOf = (ci, colX) => (id) => colX[ci] + (colW[ci] - size.get(id).w) / 2;
    const roughX = [];
    let rx = 0;
    for (let c = 0; c < columns.length; c++) { roughX.push(rx); rx += colW[c] + GAP_MIN; }
    const hitsAt = (yy, fromCol, toCol) => {
      let n = 0;
      for (let c = fromCol; c <= toCol; c++) for (const id of columns[c]) {
        const t = y.get(id);
        if (yy > t - 2 && yy < t + size.get(id).h + 2) n++;
      }
      return n;
    };
    for (const r of routes) {
      if (r.kind === "loop") { perGap[r.gap].push(r); continue; }
      const [a, b] = r.gaps;
      if (a === b) { r.gap = a; perGap[a].push(r); continue; }
      // Near the parent: the horizontal at the child's row crosses the columns between; near the child, the parent's row does.
      const lo = Math.min(a, b) + 1;
      const hi = Math.max(a, b);
      const nearParent = r.kind === "right" ? a : b;
      const nearChild = r.kind === "right" ? b : a;
      const hp = hitsAt(r.cy, lo, hi);
      const hc = hitsAt(r.py, lo, hi);
      r.gap = hp <= hc ? nearParent : nearChild;
      r.hits = Math.min(hp, hc);
      perGap[r.gap].push(r);
    }
    const gapW = perGap.map((g) => Math.max(GAP_MIN, g.length * TRACK + 36));
    const colX = [];
    let x = 0;
    for (let c = 0; c < columns.length; c++) { colX.push(x); x += colW[c] + gapW[c]; }
    // Each route's horizontal pieces and its vertical, before the tracks are known.
    for (const r of routes) {
      const P = xOf(colOf.get(r.e.to), colX)(r.e.to);
      const C = xOf(colOf.get(r.e.from), colX)(r.e.from);
      const pw = size.get(r.e.to).w;
      const cw = size.get(r.e.from).w;
      if (r.kind === "loop") { r.start = P + pw; r.end = C + cw; r.sides = ["L", "L"]; }
      else if (r.kind === "right") {
        r.start = P + pw; r.end = C;
        r.sides = [colOf.get(r.e.to) <= r.gap ? "L" : "R", colOf.get(r.e.from) > r.gap ? "R" : "L"];
      } else {
        r.start = P; r.end = C + cw;
        r.sides = [colOf.get(r.e.to) > r.gap ? "R" : "L", colOf.get(r.e.from) <= r.gap ? "L" : "R"];
      }
    }
    // Order the verticals of each gap: for a pair, the order with fewer crossings between them.
    const lo = (r) => Math.min(r.py, r.cy);
    const hi = (r) => Math.max(r.py, r.cy);
    const pairCross = (a, b) => { // crossings when a is left of b
      let n = 0;
      // a's pieces on the right side of its track cross b's vertical; b's pieces on the left cross a's.
      if (a.sides[0] === "R" && a.py > lo(b) && a.py < hi(b)) n++;
      if (a.sides[1] === "R" && a.cy > lo(b) && a.cy < hi(b)) n++;
      if (b.sides[0] === "L" && b.py > lo(a) && b.py < hi(a)) n++;
      if (b.sides[1] === "L" && b.cy > lo(a) && b.cy < hi(a)) n++;
      return n;
    };
    perGap.forEach((g, gi) => {
      g.sort((a, b) => (pairCross(a, b) - pairCross(b, a)) || ((a.py + a.cy) - (b.py + b.cy)));
      const left = colX[gi] + colW[gi];
      const step = Math.min(TRACK * 2, (gapW[gi] - 24) / Math.max(1, g.length));
      const start = left + (gapW[gi] - step * (g.length - 1)) / 2;
      g.forEach((r, i) => { r.track = start + i * step; });
    });
    // Cost: exact crossings of the drawn segments, lines through boxes, bends, length, size.
    const H = [];
    const V = [];
    let length = 0;
    let bends = 0;
    // Boxes that stand for clusters: their own lines are fixed segments that move with them, and a
    // line between clusters runs on from the cluster's edge to the table inside.
    if (inner) {
      const xs = new Map();
      for (const id of nodes) xs.set(id, colX[colOf.get(id)] + (colW[colOf.get(id)] - size.get(id).w) / 2);
      const ext = (id, edge, yy, r) => {
        const c = inner.get(id);
        if (!c) return;
        const x0 = xs.get(id);
        if (Math.abs(edge - (x0 + size.get(id).w)) < 0.5) H.push([x0 + c.right, edge, yy, r]);
        else if (Math.abs(edge - x0) < 0.5) H.push([x0, x0 + c.left, yy, r]);
      };
      for (const r of routes) { ext(r.e.to, r.start, r.py, r); ext(r.e.from, r.end, r.cy, r); }
      for (const id of nodes) {
        const c = inner.get(id);
        if (!c) continue;
        const x0 = xs.get(id);
        const y0 = y.get(id);
        for (const h of c.H) H.push([x0 + h[0], x0 + h[1], y0 + h[2], c]);
        for (const v of c.V) V.push([x0 + v[0], y0 + v[1], y0 + v[2], c]);
      }
    }
    for (const r of routes) {
      H.push([Math.min(r.start, r.track), Math.max(r.start, r.track), r.py, r]);
      H.push([Math.min(r.end, r.track), Math.max(r.end, r.track), r.cy, r]);
      if (r.py !== r.cy) { V.push([r.track, lo(r), hi(r), r]); bends += 2; }
      length += Math.abs(r.start - r.track) + Math.abs(r.end - r.track) + Math.abs(r.py - r.cy);
    }
    // Horizontals sorted by y: each vertical checks only those inside its span.
    H.sort((a, b) => a[2] - b[2]);
    let crossings = 0;
    const hot = [];
    for (const v of V) {
      let a = 0;
      let b = H.length;
      const top = v[1] + 0.5;
      while (a < b) { const m = (a + b) >> 1; if (H[m][2] <= top) a = m + 1; else b = m; }
      for (let i = a; i < H.length && H[i][2] < v[2] - 0.5; i++) {
        const h = H[i];
        if (h[3] !== v[3] && v[0] > h[0] + 0.5 && v[0] < h[1] - 0.5) {
          crossings++;
          if (hot.length < 64) for (const o of [h[3], v[3]]) { if (o.e) hot.push(o.e.from, o.e.to); else if (o.id) hot.push(o.id); }
        }
      }
    }
    let hits = 0;
    for (const r of routes) {
      if (r.hits) { hits += r.hits; if (hot.length < 64) hot.push(r.e.from, r.e.to); }
    }
    // Horizontals of different ports on one line read as one line: count the overlapping pairs.
    let overlaps = 0;
    for (let i = 0; i < H.length; i++) {
      for (let j = i + 1; j < H.length && H[j][2] - H[i][2] < 3; j++) {
        const a = H[i];
        const b = H[j];
        if (a[3] === b[3] || !a[3].e || !b[3].e) continue;
        const samePort = (a[3].e.to === b[3].e.to && a[3].e.toColumn === b[3].e.toColumn && Math.abs(a[2] - b[2]) < 0.5);
        if (!samePort && Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 4) overlaps++;
      }
    }
    const height = Math.max(0, ...nodes.map((id) => y.get(id) + size.get(id).h));
    const cost = COST.cross * crossings + COST.hit * hits + COST.overlap * overlaps + COST.bend * bends + COST.length * length + COST.size * Math.max(x, height * ASPECT);
    if (!full) return { cost, crossings, hits, overlaps, length, hot };
    return { cost, crossings, hits, overlaps, length, hot, routes, y, colOf, colX, colW };
  }

  const clonePrefs = (m) => new Map(m);
  const cloneCols = (c) => c.map((col) => col.slice());
  let current = { cols, pref, ...evaluate(cols, pref) };
  let best = current;
  const start = current;
  let per = Math.ceil(total / RESTARTS);
  let spent = 0;
  let wallStart = 0;
  let done = 0;
  const T0 = 400;
  const T1 = 2;

  function propose() {
    const c = cloneCols(current.cols);
    const p = clonePrefs(current.pref);
    // Most moves go to a table with a crossing line or a line through a box.
    const hotList = current.hot;
    const pick = hotList.length && random() < 0.7 ? hotList[Math.floor(random() * hotList.length)] : nodes[Math.floor(random() * nodes.length)];
    const ci = c.findIndex((col) => col.includes(pick));
    const r = random();
    if (r < 0.3) { // swap within the column
      const col = c[ci];
      if (col.length < 2) return null;
      const i = col.indexOf(pick);
      const j = Math.floor(random() * col.length);
      [col[i], col[j]] = [col[j], col[i]];
      const pi = p.get(col[i]);
      p.set(col[i], p.get(col[j]));
      p.set(col[j], pi);
    } else if (r < 0.55) { // move to another column, near where its links are
      const target = Math.max(0, Math.min(c.length - 1, ci + (random() < 0.5 ? -1 : 1) * (1 + Math.floor(random() * 2))));
      if (target === ci) return null;
      c[ci].splice(c[ci].indexOf(pick), 1);
      const pos = Math.floor(random() * (c[target].length + 1));
      c[target].splice(pos, 0, pick);
    } else if (r < 0.7) { // swap with a table in another column
      const other = nodes[Math.floor(random() * nodes.length)];
      const oi = c.findIndex((col) => col.includes(other));
      if (oi === ci) return null;
      c[ci][c[ci].indexOf(pick)] = other;
      c[oi][c[oi].indexOf(pick === other ? pick : other)] = pick;
      const pp = p.get(pick);
      p.set(pick, p.get(other));
      p.set(other, pp);
    } else if (r < 0.85) { // line up one link: the table moves so that the link is straight
      const mine = edges.filter((e) => e.from === pick || e.to === pick);
      if (!mine.length) return null;
      const e = mine[Math.floor(random() * mine.length)];
      const geo = evaluate(current.cols, current.pref, true);
      const other = e.from === pick ? e.to : e.from;
      const otherPort = geo.y.get(other) + portY(other, e.from === pick ? e.toColumn : e.fromColumn);
      const myPort = portY(pick, e.from === pick ? e.fromColumn : e.toColumn);
      p.set(pick, Math.max(0, otherPort - myPort));
    } else if (r < 0.9) { // pull up as far as the column allows
      p.set(pick, 0);
    } else { // shift up or down
      p.set(pick, Math.max(0, p.get(pick) + (Math.floor(random() * 7) - 3) * BOX.row * 2));
    }
    // Keep an empty column at both ends, so the diagram can grow sideways.
    if (c[0].length) c.unshift([]);
    if (c[c.length - 1].length) c.push([]);
    while (c.length > 2 && !c[0].length && !c[1].length) c.shift();
    while (c.length > 2 && !c[c.length - 1].length && !c[c.length - 2].length) c.pop();
    return { c, p };
  }

  function step(ms = 30) {
    const began = Date.now();
    if (!wallStart) wallStart = began;
    const until = began + ms;
    while (done < total && Date.now() < until) {
      // After a first sample, fit the number of steps to the time budget.
      if (done === 300 && Number.isFinite(budget)) {
        // Wall time, so waiting between slices counts too.
        const each = (Date.now() - wallStart) / done;
        total = Math.max(done + 1, Math.min(total, Math.floor(budget / Math.max(each, 0.001))));
        per = Math.ceil(total / RESTARTS);
      }
      // Each restart begins at the layered layout with its own seed; the best drawing of all wins.
      if (done > 0 && done % per === 0) { current = start; random = rng(seed + done / per); }
      const T = T0 * Math.pow(T1 / T0, (done % per) / per);
      const next = propose();
      done++;
      if (!next) continue;
      const geo = evaluate(next.c, next.p);
      const delta = geo.cost - current.cost;
      if (delta <= 0 || random() < Math.exp(-delta / T)) {
        current = { cols: next.c, pref: next.p, ...geo };
        if (current.cost < best.cost) best = current;
      }
    }
    spent += Date.now() - began;
    return done / total;
  }

  // Lift each table as far as it goes without a new crossing or a line through a box.
  function compact(columns, prefs) {
    let cur = evaluate(columns, prefs);
    for (let pass = 0; pass < 2; pass++) {
      for (const col of columns) for (const id of col) {
        const old = prefs.get(id);
        if (old === 0) continue;
        for (const tryY of [0, old * 0.5, old * 0.8]) {
          prefs.set(id, tryY);
          const g = evaluate(columns, prefs);
          if (g.crossings <= cur.crossings && g.hits <= cur.hits && g.cost <= cur.cost + COST.bend * 2) { cur = g; break; }
          prefs.set(id, old);
        }
      }
    }
    return prefs;
  }

  function result() {
    const cols2 = best.cols.filter((c) => c.length);
    const prefs = compact(cols2, clonePrefs(best.pref));
    const geo = evaluate(cols2, prefs, true);
    const top = nodes.length ? Math.min(...nodes.map((id) => geo.y.get(id))) : 0;
    const boxes = [];
    for (const id of nodes) {
      const ci = geo.colOf.get(id);
      const s = size.get(id);
      boxes.push({ id, x: geo.colX[ci] + (geo.colW[ci] - s.w) / 2, y: geo.y.get(id) - top, w: s.w, h: s.h });
    }
    const routes = geo.routes.map((r) => ({
      ...r.e,
      points: (r.py === r.cy
        ? [[r.start, r.py], [r.end, r.cy]]
        : [[r.start, r.py], [r.track, r.py], [r.track, r.cy], [r.end, r.cy]]).map(([px, py]) => [px, py - top]),
    }));
    // Self references and tables with no links, as the layered layout draws them.
    let gy = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) + 60 : 0;
    const width = Math.max(900, ...boxes.map((b) => b.x + b.w));
    let gx = 0;
    let rowH = 0;
    for (const t of tables.filter((tb) => !connected.has(tb.id)).sort((a, b) => a.label.localeCompare(b.label))) {
      const s = size.get(t.id);
      if (gx > 0 && gx + s.w > width) { gx = 0; gy += rowH + NODE_GAP; rowH = 0; }
      boxes.push({ id: t.id, x: gx, y: gy, w: s.w, h: s.h });
      gx += s.w + NODE_GAP + 16;
      rowH = Math.max(rowH, s.h);
    }
    const all = new Map(boxes.map((b) => [b.id, b]));
    for (const e of links) {
      if (e.from !== e.to || !all.has(e.from)) continue;
      const b = all.get(e.from);
      const t = byId.get(e.from);
      const y1 = b.y + rowY(t, e.fromColumn);
      let y2 = b.y + rowY(t, e.toColumn);
      if (y2 === y1) y2 += 6;
      routes.push({ ...e, points: [[b.x + b.w, y1], [b.x + b.w + 14, y1], [b.x + b.w + 14, y2], [b.x + b.w, y2]] });
    }
    const W = Math.max(0, ...boxes.map((b) => b.x + b.w), ...routes.flatMap((r) => r.points.map((p) => p[0])));
    const Hh = Math.max(0, ...boxes.map((b) => b.y + b.h), ...routes.flatMap((r) => r.points.map((p) => p[1])));
    const out = { boxes, routes, width: W, height: Hh, tables: byId };
    out.crossings = countCrossings(routes);
    out.hits = geo.hits;
    out.overlaps = geo.overlaps;
    out.length = Math.round(geo.length);
    return out;
  }

  return {
    step,
    result,
    get progress() { return done / total; },
    get done() { return done >= total; },
    get crossings() { return best.crossings; },
    startCrossings: start.crossings,
  };
}

/** Runs a whole search at once (for tests and small diagrams). */
export function untangle(tables, links, options) {
  const u = createUntangler(tables, links, options);
  while (!u.done) u.step(1000);
  return u.result();
}

export { boxSize };
