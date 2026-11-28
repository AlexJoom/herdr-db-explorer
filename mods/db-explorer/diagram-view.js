// The Diagram tab: tables as boxes, foreign keys as orthogonal lines. The layout is in diagram.js.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { settings } from "herdr";
import * as L from "./logic.js";
import { BOX, layout, neighbourhood, segments } from "./diagram.js";

const ALL_LIMIT = 120;
const MARGIN = 40;
const ZOOMS = [0.25, 0.33, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];

export class Diagram {
  constructor() {
    this.key = null;
    this.input = null;
    this.loading = false;
    this.error = null;
    this.zoom = 1;
    this.mode = "auto"; // auto | all | around
    this.hover = null;
    this.cache = null;
  }

  // Loads the columns and foreign keys of a database once; `run` executes SQL there.
  load(conn, db, run, cx, force = false) {
    const key = `${conn.id}/${db}`;
    if (!force && this.key === key && (this.input || this.loading)) return;
    this.key = key;
    this.input = null;
    this.cache = null;
    this.loading = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const [cols, fks] = await Promise.all([
          run(conn, db, L.allColumnsSql(conn.engine, db)),
          run(conn, db, L.foreignKeysSql(conn.engine, db, null)),
        ]);
        if (this.key !== key) return;
        this.input = L.diagramInput(conn.engine, cols, fks);
      } catch (e) {
        if (this.key !== key) return;
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  focusId(conn, sel) {
    return sel?.table && sel.table.kind === "table" ? L.tableId(conn.engine, sel.table.schema, sel.table.name) : null;
  }

  effectiveMode(focus) {
    if (this.mode !== "auto") return this.mode === "around" && !focus ? "all" : this.mode;
    if (focus && this.input.tables.length > 40) return "around";
    return "all";
  }

  // The layout is cached for the same tables and links.
  computed(focus) {
    const mode = this.effectiveMode(focus);
    const cacheKey = `${mode}|${mode === "around" ? focus : ""}`;
    if (this.cache?.key === cacheKey) return this.cache;
    const { ids, links } = mode === "around" ? neighbourhood(this.input.tables.map((t) => t.id), this.input.links, focus) : { ids: null, links: this.input.links };
    const tables = ids ? this.input.tables.filter((t) => ids.has(t.id)) : this.input.tables;
    const tooMany = mode === "all" && tables.length > ALL_LIMIT && !this.forceAll;
    const result = tooMany ? null : layout(tables, links);
    this.cache = { key: cacheKey, mode, result, tooMany, count: tables.length, linkCount: links.length };
    return this.cache;
  }

  setZoom(z, cx) {
    this.zoom = Math.min(2, Math.max(0.25, Math.round(z * 100) / 100));
    cx.notify();
  }

  step(dir, cx) {
    const i = ZOOMS.findIndex((z) => z >= this.zoom - 0.001);
    const next = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))];
    this.setZoom(next, cx);
  }

  area(view) {
    const size = view.size ?? { width: 1200, height: 800 };
    return { w: Math.max(200, size.width - 300), h: Math.max(200, size.height - 42 - 34 - 40) };
  }

  fit(view, cx) {
    const res = this.cache?.result;
    if (!res) return;
    const a = this.area(view);
    this.setZoom(Math.min(1, (a.w - 20) / (res.width + MARGIN * 2), (a.h - 20) / (res.height + MARGIN * 2)), cx);
  }

  toolbar(view, t, info, focus) {
    const button = (id, label, tooltip, onClick, active = false) => div().id(id).h(24).px(8).flex().items_center().rounded(5).text_size(11)
      .border_1().border_color(active ? t.accent : t.border).text_color(active ? t.foreground : t.muted).bg(active ? t.selected : t.background)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tooltip).on_click((_e, cx) => onClick(cx)).child(label);
    const mode = info?.mode;
    const focusLabel = focus ? view.sel.table.name : null;
    return h_flex().h(40).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(button("dbx-dg-all", "All tables", "Draw every table of the database", (cx) => { this.mode = "all"; this.cache = null; cx.notify(); }, mode === "all"))
      .when(Boolean(focusLabel), (e) => e.child(button("dbx-dg-around", `Around ${focusLabel}`, "Draw this table and the tables it links to", (cx) => { this.mode = "around"; this.cache = null; cx.notify(); }, mode === "around")))
      .child(div().w(10))
      .child(button("dbx-dg-out", "−", "Zoom out (Ctrl+wheel or pinch)", (cx) => this.step(-1, cx)))
      .child(button("dbx-dg-reset", `${Math.round(this.zoom * 100)}%`, "Back to 100%", (cx) => this.setZoom(1, cx)))
      .child(button("dbx-dg-in", "+", "Zoom in", (cx) => this.step(1, cx)))
      .child(button("dbx-dg-fit", "Fit", "Fit the diagram in the window", (cx) => this.fit(view, cx)))
      .child(div().flex_1())
      .child(div().text_size(11).text_color(t.muted).child(info ? `${info.count} tables · ${info.linkCount} foreign keys` : ""))
      .child(button("dbx-dg-reload", "Load again", "Read the tables and foreign keys again", (cx) => { this.load(view.conn(view.sel.connId), view.sel.db, view.runner, cx, true); }));
  }

  render(view, t) {
    const conn = view.conn(view.sel.connId);
    const focus = this.focusId(conn, view.sel);
    const wrap = (body, info) => v_flex().flex_1().min_h(0).child(this.toolbar(view, t, info, focus)).child(body);
    const center = (text, extra) => v_flex().flex_1().min_h(0).items_center().justify_center().gap(10).text_color(t.dim).text_size(12).child(text).when(Boolean(extra), (e) => e.child(extra));
    if (this.error) return wrap(center(this.error));
    if (this.loading || !this.input) return wrap(center("Reading tables and foreign keys…"));
    if (!this.input.tables.length) return wrap(center("This database has no tables."));
    const info = this.computed(focus);
    if (info.tooMany) {
      return wrap(center(`This database has ${info.count} tables. A diagram of all of them is slow to draw and hard to read.`,
        h_flex().gap(8)
          .child(div().id("dbx-dg-force").h(26).px(10).flex().items_center().rounded(6).bg(t.accent).text_color(t.accent_foreground).cursor_pointer()
            .on_click((_e, cx) => { this.forceAll = true; this.cache = null; cx.notify(); }).child(`Draw all ${info.count} tables`))
          .child(div().text_size(11).child("or pick a table and use \"Around\"."))), info);
    }
    return wrap(this.canvas(view, t, conn, info.result, focus), info);
  }

  canvas(view, t, conn, res, focus) {
    const z = this.zoom;
    const mono = settings().font_family ?? "JetBrains Mono";
    const X = (v) => (v + MARGIN) * z;
    const hot = new Set([this.hover, focus].filter(Boolean));
    const lines = [];
    const hotLines = [];
    for (const r of res.routes) {
      const isHot = hot.has(r.from) || hot.has(r.to);
      const color = isHot ? t.accent : t.input;
      const target = isHot ? hotLines : lines;
      for (const s of segments(r.points, isHot ? 2 : 1.25)) {
        target.push(div().absolute().left(X(s.x)).top(X(s.y)).w(Math.max(1, s.w * z)).h(Math.max(1, s.h * z)).bg(color));
      }
      const [ex, ey] = r.points.at(-1);
      const [sx, sy] = r.points[0];
      // A dot marks the foreign key end; a bar marks the referenced end.
      target.push(div().absolute().left(X(ex) - 3 * z).top(X(ey) - 3 * z).w(6 * z).h(6 * z).rounded(3 * z).bg(color));
      target.push(div().absolute().left(X(sx) + 3 * z).top(X(sy) - 5 * z).w(2 * z).h(10 * z).bg(color));
    }
    const boxes = res.boxes.map((b) => {
      const tb = res.tables.get(b.id);
      const isFocus = b.id === focus;
      const isHover = b.id === this.hover;
      const shown = tb.columns.slice(0, BOX.maxRows);
      const more = tb.columns.length - shown.length;
      return v_flex().id(`dbx-box-${b.id}`).absolute().left(X(b.x)).top(X(b.y)).w(b.w * z).h(b.h * z)
        .rounded(6 * z).border(isFocus ? 2 : 1).border_color(isFocus || isHover ? t.accent : t.border).bg(t.surface).overflow_hidden()
        .cursor_pointer()
        .on_hover((h, cx) => { const next = h ? b.id : this.hover === b.id ? null : this.hover; if (next !== this.hover) { this.hover = next; cx.notify(); } })
        .tooltip(`${tb.label} · ${tb.columns.length} columns. Click to open.`)
        .on_click((_e, cx) => view.openFromDiagram(tb, cx))
        .child(h_flex().h(BOX.header * z).flex_none().px(BOX.padX * z).items_center().bg(isFocus ? t.selected : t.raised).border_b(1).border_color(t.border)
          .child(div().truncate().font_semibold().text_size(12 * z).child(tb.label)))
        .children(shown.map((c) => h_flex().h(BOX.row * z).flex_none().px(BOX.padX * z).gap(6 * z).items_center().font_family(mono).text_size(10.5 * z)
          .child(div().w(18 * z).flex_none().text_size(8.5 * z).text_color(c.key === "PRI" ? t.ansi3 : c.fk ? t.ansi5 : t.dim).child(c.key === "PRI" ? "PK" : c.fk ? "FK" : ""))
          .child(div().flex_1().min_w(0).truncate().text_color(c.key === "PRI" ? t.foreground : t.foreground).when(c.key === "PRI", (e) => e.font_semibold()).child(c.name))
          .child(div().flex_none().text_color(t.dim).child(c.type.length > 16 ? `${c.type.slice(0, 15)}…` : c.type))))
        .when(more > 0, (e) => e.child(div().h(BOX.row * z).flex_none().px(BOX.padX * z).flex().items_center().text_size(10 * z).text_color(t.dim).child(`… ${more} more columns`)));
    });
    const a = this.area(view);
    return div().id("dbx-diagram").w(a.w).h(a.h).flex_none().overflow_scrollbar().bg(t.canvas)
      .on_scroll_wheel((e, cx) => {
        if (!(e.modifiers?.control || e.modifiers?.platform)) return;
        const dy = e.delta?.y ?? 0;
        if (dy) { this.setZoom(this.zoom * (dy > 0 ? 1.08 : 1 / 1.08), cx); cx.stop_propagation(); }
      })
      .on_pinch((e, cx) => { this.setZoom(this.zoom * (1 + e.delta), cx); cx.stop_propagation(); })
      .child(div().relative().w((res.width + MARGIN * 2) * z).h((res.height + MARGIN * 2) * z)
        .children(lines).children(boxes).children(hotLines));
  }
}
