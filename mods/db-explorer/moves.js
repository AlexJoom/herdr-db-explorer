// Tables moved by hand: positions on top of a finished drawing. The lines of a moved table are drawn
// again, simply: out of one box's side, one vertical, into the other box. Pure, so `node --test` runs it.
import { boxSize, rowY } from "./diagram.js";
import { countCrossings } from "./untangle.js";

const STUB = 16; // the shortest horizontal piece at a box side
const LOOP = 24; // how far a line goes past the right sides when the boxes overlap sideways

// A line from the referenced table (parent) to the table with the foreign key (child). The first point
// is on the parent, the last on the child, as the layouts draw them.
export function routeBetween(pb, pt, pcol, cb, ct, ccol) {
  const py = pb.y + rowY(pt, pcol);
  const cy = cb.y + rowY(ct, ccol);
  const elbow = (sx, ex) => {
    const mx = Math.round((sx + ex) / 2);
    return py === cy ? [[sx, py], [ex, cy]] : [[sx, py], [mx, py], [mx, cy], [ex, cy]];
  };
  if (pb.x + pb.w + STUB * 2 <= cb.x) return elbow(pb.x + pb.w, cb.x);
  if (cb.x + cb.w + STUB * 2 <= pb.x) return elbow(pb.x, cb.x + cb.w);
  const rx = Math.max(pb.x + pb.w, cb.x + cb.w) + LOOP;
  return [[pb.x + pb.w, py], [rx, py], [rx, cy], [cb.x + cb.w, cy]];
}

// The drawing with some tables at new places. `moves` is { tableId: { x, y } }; ids not drawn are ignored.
export function applyMoves(res, moves) {
  const ids = Object.keys(moves ?? {}).filter((id) => res.boxes.some((b) => b.id === id));
  if (!ids.length) return res;
  const moved = new Set(ids);
  const old = new Map(res.boxes.map((b) => [b.id, b]));
  const boxes = res.boxes.map((b) => (moved.has(b.id) ? { ...b, x: Math.max(0, moves[b.id].x), y: Math.max(0, moves[b.id].y) } : b));
  const box = new Map(boxes.map((b) => [b.id, b]));
  const routes = res.routes.map((r) => {
    if (!moved.has(r.from) && !moved.has(r.to)) return r;
    if (r.from === r.to) {
      const dx = box.get(r.from).x - old.get(r.from).x;
      const dy = box.get(r.from).y - old.get(r.from).y;
      return { ...r, points: r.points.map(([x, y]) => [x + dx, y + dy]) };
    }
    return { ...r, points: routeBetween(box.get(r.to), res.tables.get(r.to), r.toColumn, box.get(r.from), res.tables.get(r.from), r.fromColumn) };
  });
  return { ...res, boxes, routes, ...extent(boxes, routes), crossings: countCrossings(routes), moved: ids.length };
}

const extent = (boxes, routes) => ({
  width: Math.max(0, ...boxes.map((b) => b.x + b.w), ...routes.flatMap((r) => r.points.map((p) => p[0]))),
  height: Math.max(0, ...boxes.map((b) => b.y + b.h), ...routes.flatMap((r) => r.points.map((p) => p[1]))),
});

// The drawing with some tables shown smaller or larger, in place. `shows` is { tableId: "min" | "some" |
// "all" } (see shownColumns). A box keeps its place and width; only its height changes, so a taller box
// can cover the boxes below it. The lines of a changed table are drawn again to the rows it shows.
export function applyShows(res, shows) {
  const ids = Object.keys(shows ?? {}).filter((id) => res.tables.has(id) && (res.tables.get(id).show ?? "some") !== shows[id]);
  if (!ids.length) return res;
  const changed = new Set(ids);
  const tables = new Map(res.tables);
  for (const id of ids) tables.set(id, { ...tables.get(id), show: shows[id] });
  const boxes = res.boxes.map((b) => (changed.has(b.id) ? { ...b, h: boxSize(tables.get(b.id)).h } : b));
  const box = new Map(boxes.map((b) => [b.id, b]));
  const routes = res.routes.map((r) => {
    if (!changed.has(r.from) && !changed.has(r.to)) return r;
    if (r.from === r.to) {
      // A self reference: a small loop on the right, between the two rows.
      const b = box.get(r.from);
      const t = tables.get(r.from);
      const y1 = b.y + rowY(t, r.fromColumn);
      let y2 = b.y + rowY(t, r.toColumn);
      if (y2 === y1) y2 += 6;
      return { ...r, points: [[b.x + b.w, y1], [b.x + b.w + 14, y1], [b.x + b.w + 14, y2], [b.x + b.w, y2]] };
    }
    return { ...r, points: routeBetween(box.get(r.to), tables.get(r.to), r.toColumn, box.get(r.from), tables.get(r.from), r.fromColumn) };
  });
  return { ...res, tables, boxes, routes, ...extent(boxes, routes), crossings: countCrossings(routes), shown: ids.length };
}

// The tables a selection box touches. `rect` is { x1, y1, x2, y2 } in drawing coordinates, any corner order.
export function boxesInRect(boxes, rect) {
  const x1 = Math.min(rect.x1, rect.x2);
  const x2 = Math.max(rect.x1, rect.x2);
  const y1 = Math.min(rect.y1, rect.y2);
  const y2 = Math.max(rect.y1, rect.y2);
  return boxes.filter((b) => b.x < x2 && b.x + b.w > x1 && b.y < y2 && b.y + b.h > y1).map((b) => b.id);
}
