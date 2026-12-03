// A diagram as one SVG document, for export. No app imports, so `node --test` can run it.
import { BOX, segments, shownColumns } from "./diagram.js";

const MARGIN = 40;
// Average glyph widths of the fonts in use, to keep text inside its box.
const TITLE_CHAR = 7.4;
const NAME_CHAR = 6.4;
const TYPE_CHAR = 6.1;
export const fit = (text, room, charW) => {
  const max = Math.max(1, Math.floor(room / charW));
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
};

// A box title that fits: the table name shortens, the partition count stays.
export function boxTitle(t, room) {
  const suffix = t.partitions ? ` · ${t.partitions} partition${t.partitions === 1 ? "" : "s"}` : "";
  const name = suffix && t.label.endsWith(suffix) ? t.label.slice(0, -suffix.length) : t.label;
  if (!suffix) return fit(name, room, TITLE_CHAR);
  return fit(name, room - suffix.length * TITLE_CHAR, TITLE_CHAR) + suffix;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const LIGHT = {
  canvas: "#f6f7f9", box: "#ffffff", header: "#eef0f4", focusHeader: "#dde8ff", border: "#c9ced8",
  text: "#1d2330", dim: "#7a8291", line: "#8f97a6", hot: "#2f6fea", pk: "#b7791f", fk: "#8b5cf6",
};

/**
 * @param {ReturnType<import("./diagram.js").layout>} res  a laid out diagram
 * @param {{ colors?: typeof LIGHT, focus?: string | null, title?: string, font?: string, mono?: string }} options
 */
export function toSvg(res, { colors = LIGHT, focus = null, title = "", font = "Inter, Segoe UI, Helvetica, Arial, sans-serif", mono = "JetBrains Mono, SFMono-Regular, Menlo, Consolas, monospace" } = {}) {
  const c = colors;
  const titleH = title ? 44 : 0;
  const W = Math.ceil(res.width + MARGIN * 2);
  const H = Math.ceil(res.height + MARGIN * 2 + titleH);
  const X = (v) => (v + MARGIN).toFixed(1);
  const Y = (v) => (v + MARGIN + titleH).toFixed(1);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`);
  out.push(`<rect width="100%" height="100%" fill="${c.canvas}"/>`);
  if (title) out.push(`<text x="${MARGIN}" y="${MARGIN + 6}" font-family="${esc(font)}" font-size="18" font-weight="600" fill="${c.text}">${esc(title)}</text>`);
  const lines = [];
  const hot = [];
  for (const r of res.routes) {
    const isHot = focus && (r.from === focus || r.to === focus);
    const color = isHot ? c.hot : c.line;
    const target = isHot ? hot : lines;
    const d = r.points.map(([x, y], i) => `${i ? "L" : "M"}${X(x)} ${Y(y)}`).join(" ");
    target.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${isHot ? 2 : 1.4}"/>`);
    const [ex, ey] = r.points.at(-1);
    const [sx, sy] = r.points[0];
    target.push(`<circle cx="${X(ex)}" cy="${Y(ey)}" r="3" fill="${color}"/>`);
    const dir = r.points[1] && r.points[1][0] < sx ? -1 : 1;
    target.push(`<rect x="${(Number(X(sx)) + dir * 4 - 1).toFixed(1)}" y="${(Number(Y(sy)) - 5).toFixed(1)}" width="2" height="10" fill="${color}"/>`);
  }
  out.push(...lines);
  for (const b of res.boxes) {
    const t = res.tables.get(b.id);
    const isFocus = b.id === focus;
    const x = Number(X(b.x));
    const y = Number(Y(b.y));
    out.push(`<g>`);
    out.push(`<rect x="${x}" y="${y}" width="${b.w}" height="${b.h}" rx="6" fill="${t.show === "min" ? (isFocus ? c.focusHeader : c.header) : c.box}" stroke="${isFocus ? c.hot : c.border}" stroke-width="${isFocus ? 2 : 1}"/>`);
    if (t.show !== "min") out.push(`<path d="M${x} ${y + BOX.header} V${y + 6} a6 6 0 0 1 6 -6 H${x + b.w - 6} a6 6 0 0 1 6 6 V${y + BOX.header} Z" fill="${isFocus ? c.focusHeader : c.header}"/>`);
    if (t.show !== "min") out.push(`<line x1="${x}" y1="${y + BOX.header}" x2="${x + b.w}" y2="${y + BOX.header}" stroke="${c.border}"/>`);
    out.push(`<text x="${x + BOX.padX}" y="${y + BOX.header / 2 + 4.5}" font-family="${esc(font)}" font-size="12.5" font-weight="600" fill="${c.text}">${esc(boxTitle(t, b.w - BOX.padX * 2))}</text>`);
    const shown = shownColumns(t);
    shown.forEach((col, i) => {
      const ry = y + BOX.header + i * BOX.row + BOX.row / 2 + 3.5;
      const mark = col.key === "PRI" ? ["PK", c.pk] : col.fk ? ["FK", c.fk] : null;
      if (mark) out.push(`<text x="${x + BOX.padX}" y="${ry - 0.5}" font-family="${esc(font)}" font-size="8.5" font-weight="700" fill="${mark[1]}">${mark[0]}</text>`);
      const type = col.type.length > 16 ? `${col.type.slice(0, 15)}…` : col.type;
      const nameRoom = b.w - BOX.padX * 2 - 22 - type.length * TYPE_CHAR - 8;
      out.push(`<text x="${x + BOX.padX + 22}" y="${ry}" font-family="${esc(mono)}" font-size="10.5" ${col.key === "PRI" ? 'font-weight="700" ' : ""}fill="${c.text}">${esc(fit(col.name, nameRoom, NAME_CHAR))}</text>`);
      out.push(`<text x="${x + b.w - BOX.padX}" y="${ry}" text-anchor="end" font-family="${esc(mono)}" font-size="10" fill="${c.dim}">${esc(type)}</text>`);
    });
    const more = t.show === "min" ? 0 : t.columns.length - shown.length;
    if (more > 0) out.push(`<text x="${x + BOX.padX}" y="${y + BOX.header + shown.length * BOX.row + BOX.row / 2 + 3.5}" font-family="${esc(font)}" font-size="10" fill="${c.dim}">… ${more} more columns</text>`);
    out.push(`</g>`);
  }
  out.push(...hot);
  out.push(`</svg>`);
  return { svg: out.join("\n"), width: W, height: H };
}

export { segments };
