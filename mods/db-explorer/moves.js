// Tables moved by hand: positions on top of a finished drawing. The lines of a moved table are drawn
// again, simply: out of one box's side, one vertical, into the other box. Pure, so `node --test` runs it.
import { rowY } from "./diagram.js";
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
  const width = Math.max(0, ...boxes.map((b) => b.x + b.w), ...routes.flatMap((r) => r.points.map((p) => p[0])));
  const height = Math.max(0, ...boxes.map((b) => b.y + b.h), ...routes.flatMap((r) => r.points.map((p) => p[1])));
  return { ...res, boxes, routes, width, height, crossings: countCrossings(routes), moved: ids.length };
}

// The tables a selection box touches. `rect` is { x1, y1, x2, y2 } in drawing coordinates, any corner order.
export function boxesInRect(boxes, rect) {
  const x1 = Math.min(rect.x1, rect.x2);
  const x2 = Math.max(rect.x1, rect.x2);
  const y1 = Math.min(rect.y1, rect.y2);
  const y2 = Math.max(rect.y1, rect.y2);
  return boxes.filter((b) => b.x < x2 && b.x + b.w > x1 && b.y < y2 && b.y + b.h > y1).map((b) => b.id);
}
