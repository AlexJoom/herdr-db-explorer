// Layout of an entity-relationship diagram, with no app imports, so `node --test` can run it.
//
// The method follows the diagram of DBeaver (https://github.com/dbeaver/dbeaver, Apache License 2.0),
// which uses a layered graph layout (Sugiyama style, as in Eclipse Draw2D's DirectedGraphLayout) with
// orthogonal connections. This file is a new implementation of that method in JavaScript:
//
//   1. Break cycles, so that the foreign keys form a directed acyclic graph.
//   2. Put each table in a layer (a column): a referenced table sits left of the tables that reference it.
//   3. Add dummy nodes where a connection crosses more than one layer.
//   4. Order the tables in each layer with barycenter sweeps, to reduce crossings.
//   5. Place the tables: columns from left to right, rows from top to bottom, pulled towards their neighbours.
//   6. Route each connection with horizontal and vertical segments only, each on its own track.
//
// Tables without foreign keys go in a grid below the connected part.

export const BOX = { header: 28, row: 20, padX: 12, charW: 7, minW: 160, maxW: 320, maxRows: 14 };
const LAYER_GAP_MIN = 72;
const TRACK_GAP = 8;
const NODE_GAP = 28;
const SWEEPS = 8;

// How much of a table a box shows (`t.show`): "min" only the title, "all" every column, else the
// first BOX.maxRows columns and a row "… 12 more columns".
export function shownColumns(t) {
  if (t.show === "min") return [];
  return t.show === "all" ? t.columns : t.columns.slice(0, BOX.maxRows);
}

// The rows of a box: its columns, and one more ("… 12 more" or "Show fewer") for a long table.
const boxRows = (t) => (t.show === "min" ? 0 : shownColumns(t).length + (t.columns.length > BOX.maxRows ? 1 : 0));

export function boxSize(t) {
  if (t.size) return { w: t.size.w, h: t.size.h }; // a cluster drawn as one box
  // The width comes from the first columns only, whatever the box shows, so a box keeps its width.
  let chars = t.label.length + 4;
  for (const c of t.columns.slice(0, BOX.maxRows)) chars = Math.max(chars, c.name.length + (c.type ?? "").length + 6);
  return {
    w: Math.min(BOX.maxW, Math.max(BOX.minW, chars * BOX.charW + BOX.padX * 2)),
    h: t.show === "min" ? BOX.header : BOX.header + boxRows(t) * BOX.row + 6,
  };
}

// The y of a column's row inside its box; a hidden column attaches to the header.
export function rowY(t, column) {
  if (t.ports && column in t.ports) return t.ports[column];
  const i = t.columns.findIndex((c) => c.name === column);
  if (i < 0 || i >= shownColumns(t).length) return BOX.header / 2;
  return BOX.header + i * BOX.row + BOX.row / 2;
}

/**
 * @param {{id: string, label: string, columns: {name: string, type?: string}[]}[]} tables
 * @param {{from: string, to: string, fromColumn: string, toColumn: string}[]} links  from = the table with the foreign key
 */
export function layout(tables, links) {
  const byId = new Map(tables.map((t) => [t.id, { ...t, ...boxSize(t) }]));
  const edges = links.filter((l) => byId.has(l.from) && byId.has(l.to));
  const connected = new Set();
  for (const e of edges) if (e.from !== e.to) { connected.add(e.from); connected.add(e.to); }

  // Parent → child arcs: the referenced table (to) comes first. One arc per pair of tables.
  const arcKey = new Set();
  const arcs = [];
  for (const e of edges) {
    if (e.from === e.to) continue;
    const k = `${e.to}\u0000${e.from}`;
    if (!arcKey.has(k)) { arcKey.add(k); arcs.push([e.to, e.from]); }
  }
  const nodes = [...connected].sort();

  // 1. Cycles: depth-first search, reverse back arcs.
  const out = new Map(nodes.map((n) => [n, []]));
  for (const [a, b] of arcs) out.get(a).push(b);
  const state = new Map();
  const dag = [];
  const visit = (n) => {
    state.set(n, 1);
    for (const m of out.get(n)) {
      if (state.get(m) === 1) dag.push([m, n]);
      else { dag.push([n, m]); if (!state.get(m)) visit(m); }
    }
    state.set(n, 2);
  };
  for (const n of nodes) if (!state.get(n)) visit(n);

  // 2. Layers: longest path from the sources.
  const preds = new Map(nodes.map((n) => [n, []]));
  const succs = new Map(nodes.map((n) => [n, []]));
  for (const [a, b] of dag) { succs.get(a).push(b); preds.get(b).push(a); }
  const layerOf = new Map();
  const indeg = new Map(nodes.map((n) => [n, preds.get(n).length]));
  const queue = nodes.filter((n) => indeg.get(n) === 0);
  for (const n of queue) layerOf.set(n, 0);
  while (queue.length) {
    const n = queue.shift();
    for (const m of succs.get(n)) {
      layerOf.set(m, Math.max(layerOf.get(m) ?? 0, layerOf.get(n) + 1));
      indeg.set(m, indeg.get(m) - 1);
      if (indeg.get(m) === 0) queue.push(m);
    }
  }
  // Pull sources right, next to their first child, so they do not all pile up in layer 0.
  for (const n of nodes) {
    if (preds.get(n).length === 0 && succs.get(n).length) {
      layerOf.set(n, Math.min(...succs.get(n).map((m) => layerOf.get(m))) - 1);
    }
  }

  // 3. Dummy nodes for arcs over several layers.
  const layerCount = nodes.length ? Math.max(...nodes.map((n) => layerOf.get(n))) + 1 : 0;
  const layers = Array.from({ length: layerCount }, () => []);
  for (const n of nodes) layers[layerOf.get(n)].push(n);
  const chains = new Map(); // "a\0b" → node ids from a to b, dummies between
  const up = new Map(nodes.map((n) => [n, []]));
  const down = new Map(nodes.map((n) => [n, []]));
  let dummyId = 0;
  for (const [a, b] of dag) {
    const chain = [a];
    let prev = a;
    for (let l = layerOf.get(a) + 1; l < layerOf.get(b); l++) {
      const d = `\u0001${dummyId++}`;
      layerOf.set(d, l);
      layers[l].push(d);
      up.set(d, [prev]);
      down.set(d, []);
      down.get(prev).push(d);
      chain.push(d);
      prev = d;
    }
    down.get(prev).push(b);
    up.get(b).push(prev);
    chain.push(b);
    chains.set(`${a}\u0000${b}`, chain);
  }

  // 4. Crossings: barycenter sweeps down and up.
  const pos = new Map();
  const reindex = (l) => layers[l].forEach((n, i) => pos.set(n, i));
  layers.forEach((_, l) => reindex(l));
  const bary = (n, side) => {
    const ns = side.get(n);
    return ns.length ? ns.reduce((s, m) => s + pos.get(m), 0) / ns.length : pos.get(n);
  };
  for (let s = 0; s < SWEEPS; s++) {
    const forward = s % 2 === 0;
    for (let i = 1; i < layerCount; i++) {
      const l = forward ? i : layerCount - 1 - i;
      const side = forward ? up : down;
      layers[l].sort((x, y) => bary(x, side) - bary(y, side));
      reindex(l);
    }
  }

  // 5. Placement. Columns: widest box of the layer plus a gap for the routing tracks.
  const sizeOf = (n) => (byId.has(n) ? byId.get(n) : { w: 0, h: 12 });
  const tracksIn = new Array(layerCount).fill(0);
  for (const chain of chains.values()) {
    for (let i = 0; i < chain.length - 1; i++) tracksIn[layerOf.get(chain[i])]++;
  }
  const colX = [];
  let x = 0;
  const colW = layers.map((ns) => Math.max(0, ...ns.map((n) => sizeOf(n).w)));
  for (let l = 0; l < layerCount; l++) {
    colX.push(x);
    x += colW[l] + Math.max(LAYER_GAP_MIN, tracksIn[l] * TRACK_GAP + 40);
  }
  const y = new Map();
  for (const ns of layers) {
    let cy = 0;
    for (const n of ns) { y.set(n, cy); cy += sizeOf(n).h + NODE_GAP; }
  }
  // Pull each node towards the middle of its neighbours, keeping the order and the gaps.
  const center = (n) => y.get(n) + sizeOf(n).h / 2;
  for (let s = 0; s < 6; s++) {
    for (let l = 0; l < layerCount; l++) {
      const ns = layers[l];
      const want = ns.map((n) => {
        const nb = [...up.get(n), ...down.get(n)];
        return nb.length ? nb.reduce((sum, m) => sum + center(m), 0) / nb.length - sizeOf(n).h / 2 : y.get(n);
      });
      // Forward pass keeps gaps, backward pass pulls the stack up again.
      for (let i = 0; i < ns.length; i++) {
        const min = i ? y.get(ns[i - 1]) + sizeOf(ns[i - 1]).h + NODE_GAP : 0;
        y.set(ns[i], Math.max(min, want[i]));
      }
      for (let i = ns.length - 2; i >= 0; i--) {
        const max = y.get(ns[i + 1]) - NODE_GAP - sizeOf(ns[i]).h;
        if (y.get(ns[i]) > max) y.set(ns[i], Math.max(i ? y.get(ns[i - 1]) + sizeOf(ns[i - 1]).h + NODE_GAP : 0, max));
      }
    }
  }
  const minY = y.size ? Math.min(...y.values()) : 0;
  for (const [n, v] of y) y.set(n, v - minY);

  const boxes = [];
  for (const n of nodes) {
    const t = byId.get(n);
    const l = layerOf.get(n);
    boxes.push({ id: n, x: colX[l] + (colW[l] - t.w) / 2, y: y.get(n), w: t.w, h: t.h });
  }
  const boxOf = new Map(boxes.map((b) => [b.id, b]));
  const dummyY = (d) => y.get(d) + 6;

  // 6. Routing. Each connection leaves the child's left side at the foreign key row and enters the
  // parent's right side at the referenced row. Vertical segments in a gap each get their own track.
  const routes = [];
  const gapUse = new Array(layerCount).fill(0);
  const segmentsByGap = new Map();
  for (const e of edges) {
    if (e.from === e.to) continue;
    const forward = chains.get(`${e.to}\u0000${e.from}`);
    const chain = forward ?? [...(chains.get(`${e.from}\u0000${e.to}`) ?? [])].reverse();
    if (!chain.length) continue;
    // Points along the chain, from parent (to) to child (from).
    const parent = boxOf.get(e.to);
    const child = boxOf.get(e.from);
    const anchors = chain.map((n, i) => {
      if (i === 0) return { n, y: parent.y + rowY(byId.get(e.to), e.toColumn) };
      if (i === chain.length - 1) return { n, y: child.y + rowY(byId.get(e.from), e.fromColumn) };
      return { n, y: dummyY(n) };
    });
    const pts = [];
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      const la = layerOf.get(a.n);
      const lb = layerOf.get(b.n);
      const left = Math.min(la, lb);
      const xa = la < lb ? colX[la] + colW[la] : colX[la];
      const xb = la < lb ? colX[lb] : colX[lb] + colW[lb];
      const startX = byId.has(a.n) ? (la < lb ? boxOf.get(a.n).x + boxOf.get(a.n).w : boxOf.get(a.n).x) : xa;
      const endX = byId.has(b.n) ? (la < lb ? boxOf.get(b.n).x : boxOf.get(b.n).x + boxOf.get(b.n).w) : xb;
      if (!pts.length) pts.push([startX, a.y]);
      const segment = { y1: a.y, y2: b.y, route: routes.length, at: pts.length };
      if (!segmentsByGap.has(left)) segmentsByGap.set(left, []);
      segmentsByGap.get(left).push(segment);
      gapUse[left]++;
      pts.push([NaN, a.y], [NaN, b.y], [endX, b.y]);
    }
    routes.push({ ...e, points: pts });
  }
  // Tracks: in each gap, segments sorted by their middle get evenly spaced x values.
  for (const [l, segs] of segmentsByGap) {
    segs.sort((a, b) => (a.y1 + a.y2) - (b.y1 + b.y2));
    const gapW = (colX[l + 1] ?? colX[l] + colW[l] + LAYER_GAP_MIN) - (colX[l] + colW[l]);
    const step = Math.min(TRACK_GAP * 2, (gapW - 24) / Math.max(1, segs.length));
    const start = colX[l] + colW[l] + (gapW - step * (segs.length - 1)) / 2;
    segs.forEach((s, i) => {
      const tx = start + i * step;
      const p = routes[s.route].points;
      p[s.at][0] = tx;
      p[s.at + 1][0] = tx;
    });
  }
  // Leave out zero-length steps.
  for (const r of routes) {
    r.points = r.points.filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
  }

  // Tables without foreign keys: a grid below.
  const width = Math.max(x - LAYER_GAP_MIN, 900);
  let gy = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) + 60 : 0;
  let gx = 0;
  let rowH = 0;
  const loose = tables.filter((t) => !connected.has(t.id)).sort((a, b) => a.label.localeCompare(b.label));
  for (const t of loose) {
    const s = byId.get(t.id);
    if (gx > 0 && gx + s.w > width) { gx = 0; gy += rowH + NODE_GAP; rowH = 0; }
    boxes.push({ id: t.id, x: gx, y: gy, w: s.w, h: s.h });
    gx += s.w + NODE_GAP + 16;
    rowH = Math.max(rowH, s.h);
  }

  // Self references: a small loop on the right side of the box.
  const allBoxes = new Map(boxes.map((bx) => [bx.id, bx]));
  for (const e of edges) {
    if (e.from !== e.to) continue;
    const bx = allBoxes.get(e.from);
    const t = byId.get(e.from);
    const y1 = bx.y + rowY(t, e.fromColumn);
    let y2 = bx.y + rowY(t, e.toColumn);
    if (y2 === y1) y2 += 6;
    routes.push({ ...e, points: [[bx.x + bx.w, y1], [bx.x + bx.w + 14, y1], [bx.x + bx.w + 14, y2], [bx.x + bx.w, y2]] });
  }

  const W = Math.max(0, ...boxes.map((b) => b.x + b.w), ...routes.flatMap((r) => r.points.map((p) => p[0])));
  const H = Math.max(0, ...boxes.map((b) => b.y + b.h), ...routes.flatMap((r) => r.points.map((p) => p[1])));
  return { boxes, routes, width: W, height: H, tables: byId, columns: layers.map((ns) => ns.filter((n) => byId.has(n))) };
}

// Horizontal and vertical segments of a route, as rectangles of a given thickness.
export function segments(points, thickness = 1.5) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    if (y1 === y2) out.push({ x: Math.min(x1, x2), y: y1 - thickness / 2, w: Math.abs(x2 - x1) + thickness / 2, h: thickness });
    else out.push({ x: x1 - thickness / 2, y: Math.min(y1, y2), w: thickness, h: Math.abs(y2 - y1) + thickness / 2 });
  }
  return out;
}

// The tables to draw: all of them, or one table with the tables it links to and from.
export function neighbourhood(tableIds, links, focus, depth = 1) {
  if (!focus) return { ids: new Set(tableIds), links };
  let ids = new Set([focus]);
  for (let d = 0; d < depth; d++) {
    const next = new Set(ids);
    for (const l of links) {
      if (ids.has(l.from)) next.add(l.to);
      if (ids.has(l.to)) next.add(l.from);
    }
    ids = next;
  }
  return { ids, links: links.filter((l) => ids.has(l.from) && ids.has(l.to)) };
}
