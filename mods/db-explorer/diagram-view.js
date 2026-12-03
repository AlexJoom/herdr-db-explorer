// The Diagram tab: tables as boxes, foreign keys as orthogonal lines. The layout is in diagram.js.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, home, notify, props, readTextFile, settings, writeTextFile } from "herdr";
import * as L from "./logic.js";
import { BOX, layout, neighbourhood, segments, shownColumns } from "./diagram.js";
import { countCrossings, createUntangler } from "./untangle.js";
import { createClusterer } from "./cluster.js";
import { toSvg } from "./diagram-svg.js";
import { applyMoves, applyShows, boxesInRect } from "./moves.js";

const ALL_LIMIT = 120;
const MARGIN = 40;
const ZOOMS = [0.05, 0.08, 0.1, 0.15, 0.2, 0.25, 0.33, 0.4, 0.5, 0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
const MIN_ZOOM = 0.05;
const UNTANGLE_BUDGET = 15000;
const ROWS_FROM_ZOOM = 0.3;
const TOOLBAR_H = 52;
const MENU_W = 230;
// Herdr stops a script that runs longer than about 50 ms at a time, in render and in tasks alike.
// The quick layout of more tables than this runs outside the window (Node.js or Bun).
const WINDOW_LAYOUT_MAX = 20;

// A short, stable key for a schema, so a finished drawing can be kept and reused.
function schemaHash(tables, links) {
  const text = JSON.stringify([tables.map((t) => [t.id, t.columns.length]), links.map((l) => [l.from, l.fromColumn, l.to, l.toColumn])]);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// Finished drawings are files, so every tab (whatever its props) finds them.
const cacheDir = () => `${appHome()}/data/db-explorer/layouts`;
const saved = {
  async get(key) {
    try { const text = await readTextFile(`${cacheDir()}/${key}.json`); return text ? JSON.parse(text) : null; } catch { return null; }
  },
  async set(key, value) {
    try {
      await exec("mkdir", ["-p", cacheDir()]);
      const path = `${cacheDir()}/${key}.json`;
      await writeTextFile(path, JSON.stringify(value), await readTextFile(path).catch(() => null));
    } catch { /* a cache is a convenience */ }
  },
};

// Tables moved by hand, per drawing: { tableId: { x, y } }, next to the drawing's own file.
const movesFile = (hash) => `${cacheDir()}/${hash}.moves.json`;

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
    this.depth = 1; // levels of neighbours in "Around"
    this.style = "auto"; // auto | untangled | clustered | layered; auto: clustered for all tables, untangled around one
    this.layered = new Map(); // layout key → the quick layout
    this.layering = new Set(); // layout keys whose quick layout is made outside the window
    this.jobs = new Map(); // cache key → running search
    this.done = new Map(); // cache key → finished drawing
    this.fitPending = true;
    this.pan = { x: 0, y: 0 }; // how far the drawing is moved, in script px
    this.drag = null; // a mouse drag in progress
    this.dragged = false; // the last press moved the drawing, so it is not a click
    this.moves = new Map(); // drawing key → { tableId: { x, y } }, once read from its file
    this.boxDrag = null; // tables being moved
    this.selection = { hash: null, ids: new Set() }; // selected tables, for one drawing
    this.marquee = null; // a selection box being drawn
    this.menu = null; // the open table menu: { id, x, y } in canvas px
    this.reveal = null; // a table to move to the middle of the canvas at the next drawing
    this.space = false; // Space is held: a drag moves the drawing, as in Figma
    this.columns = "some"; // what every box shows: min (titles) | some (the first 14 columns) | all
    this.shows = new Map(); // drawing key → { tableId: "min" | "some" | "all" }, one table changed by hand
    this.gens = new Map(); // "conn/db" → how many times its tables were read again
    this.epoch = 0; // how many times the tables of all databases were read again
  }

  // Loads the columns and foreign keys of a database once; `run` executes SQL there.
  load(conn, db, run, cx, force = false) {
    const key = `${conn.id}/${db}`;
    if (force) this.invalidate(key);
    const inputKey = `${key}#${this.epoch}.${this.gens.get(key) ?? 0}`;
    if (this.key === key && this.loadKey === inputKey && (this.input || this.loading)) return;
    const token = (this.loads = (this.loads ?? 0) + 1);
    this.loadKey = inputKey;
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
        if (this.loads !== token) return;
        this.input = L.diagramInput(conn.engine, cols, fks);
        this.inputKey = inputKey;
        // Drop the drawings of the tables read before.
        for (const map of [this.done, this.layered, this.levels ?? new Map()]) {
          for (const k of map.keys()) if (k.startsWith(`${key}#`) && !k.startsWith(`${inputKey}|`)) map.delete(k);
        }
      } catch (e) {
        if (this.loads !== token) return;
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  // The tables of one database (key "conn/db"), or of all, can be different now: the next load
  // reads them again. The drawings of the old tables have a different key, so none is used again.
  invalidate(key = null) {
    if (key) this.gens.set(key, (this.gens.get(key) ?? 0) + 1);
    else this.epoch++;
  }

  focusId(conn, sel) {
    return sel?.table && sel.table.kind === "table" ? L.tableId(conn.engine, sel.table.schema, sel.table.name) : null;
  }

  // How many tables a level of neighbours holds, for the level buttons.
  levelCount(focus, depth) {
    if (!this.input || !focus) return 0;
    this.levels ??= new Map();
    const key = `${this.inputKey}|${focus}|${depth}`;
    if (!this.levels.has(key)) this.levels.set(key, neighbourhood(this.input.tables.map((t) => t.id), this.input.links, focus, depth).ids.size);
    return this.levels.get(key);
  }

  effectiveMode(focus) {
    if (this.mode !== "auto") return this.mode === "around" && !focus ? "all" : this.mode;
    if (focus && this.input.tables.length > 40) return "around";
    return "all";
  }

  // The drawing for the current tables, style and focus. Untangling runs in the background;
  // until it ends, the layered drawing shows.
  // The layout style in use: the chosen one, or for "auto" the one that suits the drawing best.
  styleFor(mode) {
    return this.style !== "auto" ? this.style : mode === "around" ? "untangled" : "clustered";
  }

  computed(focus, cx) {
    const mode = this.effectiveMode(focus);
    const style = this.styleFor(mode);
    const set = `${this.inputKey}|${mode}|${mode === "around" ? `${focus}|${this.depth}` : ""}|${this.columns}`;
    const cacheKey = `${set}|${style}`;
    const run = `${set}|${style}`;
    const job = this.jobs.get(run);
    const finished = this.done.get(run);
    if (this.cache?.key === cacheKey && !(style !== "layered" && finished && this.cache.base !== finished.result)) {
      if (job) this.cache.progress = job.progress;
      this.cache.result = this.withMoves(this.cache.hash, this.cache.base, cx);
      return this.cache;
    }
    const { ids, links } = mode === "around" ? neighbourhood(this.input.tables.map((t) => t.id), this.input.links, focus, this.depth) : { ids: null, links: this.input.links };
    const some = ids ? this.input.tables.filter((t) => ids.has(t.id)) : this.input.tables;
    // The COLUMNS choice changes every box, so the layout makes room for it.
    const tables = this.columns === "some" ? some : some.map((t) => ({ ...t, show: this.columns }));
    const tooMany = mode === "all" && tables.length > ALL_LIMIT && !this.forceAll;
    let result = null;
    let progress = null;
    let hash = null;
    if (!tooMany) {
      hash = `${style}${this.columns === "some" ? "" : `-${this.columns}`}-${schemaHash(tables, links)}`;
      if (style !== "layered" && finished) result = finished.result;
      else {
        if (style !== "layered") { this.untangle(run, hash, tables, links, cx); progress = this.jobs.get(run)?.progress ?? -1; }
        result = this.layeredFor(set, tables, links, cx);
        // Not drawn yet: say so, and keep nothing, so the next render looks again.
        if (!result) return { key: cacheKey, mode, style, run, pending: true, result: null, count: tables.length, linkCount: links.length, progress };
      }
    }
    if (this.cache?.base !== result) this.fitPending = true;
    // While the search runs, the quick drawing shows: tables move only on the finished one.
    const base = result;
    if (progress != null) hash = null;
    result = this.withMoves(hash, base, cx);
    this.cache = { key: cacheKey, mode, style, run, base, hash, result, tooMany, count: tables.length, linkCount: links.length, progress };
    return this.cache;
  }

  // The drawing with the tables moved by hand. Reads the moves file once per drawing.
  withMoves(hash, base, cx) {
    if (!hash || !base) return base;
    if (!this.moves.has(hash)) {
      this.moves.set(hash, {});
      if (!checking()) cx.spawn(async (cx) => {
        try {
          const text = await readTextFile(movesFile(hash));
          const m = text ? JSON.parse(text) : null;
          if (m && typeof m === "object" && Object.keys(m).length && !Object.keys(this.moves.get(hash)).length) { this.moves.set(hash, m); cx.notify(); }
        } catch { /* no file: nothing moved */ }
      });
    }
    const m = this.moves.get(hash);
    const s = this.shows.get(hash);
    if (this.moved?.base === base && this.moved.m === m && this.moved.s === s) return this.moved.out;
    const out = applyMoves(applyShows(base, s), m);
    this.moved = { base, m, s, out };
    return out;
  }

  // Show tables as a title only ("min"), with the first columns ("some") or with all columns ("all"),
  // in place: the other tables stay where they are. Only for the drawing on screen.
  setShow(ids, show, cx) {
    const hash = this.cache?.hash;
    if (!hash) return;
    const next = { ...(this.shows.get(hash) ?? {}) };
    for (const id of ids) { if (show === this.columns) delete next[id]; else next[id] = show; }
    this.shows.set(hash, next);
    cx.notify();
  }

  // What a box shows now.
  showOf(id) {
    return this.cache?.result?.tables.get(id)?.show ?? "some";
  }

  saveMoves(hash) {
    if (checking()) return;
    const m = this.moves.get(hash) ?? {};
    const path = movesFile(hash);
    (async () => {
      try {
        await exec("mkdir", ["-p", cacheDir()]);
        if (!Object.keys(m).length) { await exec("rm", ["-f", path]); return; }
        await writeTextFile(path, JSON.stringify(m), await readTextFile(path).catch(() => null));
      } catch { /* positions are a convenience */ }
    })();
  }

  // The selected tables of the drawing on screen.
  selected() {
    return this.selection.hash && this.selection.hash === this.cache?.hash ? this.selection.ids : new Set();
  }

  select(ids, cx) {
    this.selection = { hash: this.cache?.hash ?? null, ids: new Set(ids) };
    cx.notify();
  }

  // The table menu, at a point of the canvas (kept inside it).
  openMenu(id, x, y, cx) {
    const a = this.lastArea ?? { w: 800, h: 600 };
    this.menu = { id, x: Math.max(4, Math.min(x, a.w - MENU_W - 4)), y: Math.max(4, Math.min(y, a.h - 400)) };
    if (!this.selected().has(id)) this.select([id], cx);
    cx.notify();
  }

  closeMenu(cx) {
    if (!this.menu) return false;
    this.menu = null;
    cx.notify();
    return true;
  }

  // In "auto", the view depends on the picked table. Before an action picks a table, keep the view on screen.
  pinMode() {
    if (this.mode === "auto" && this.cache?.mode) this.mode = this.cache.mode;
  }

  tableMenu(view, t) {
    const m = this.menu;
    const res = this.cache?.result;
    const tb = res?.tables.get(m.id);
    if (!tb) return div();
    const close = () => { this.menu = null; };
    const item = (id, label, hint, onClick, enabled = true) => h_flex().id(`dbx-menu-${id}`).h(28).px(10).gap(8).items_center().rounded(5).text_size(12)
      .text_color(enabled ? t.foreground : t.dim)
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { close(); onClick(cx); }))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(hint), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(hint)));
    const line = () => div().h(1).my(4).bg(t.border);
    const conn = view.conn(view.sel.connId);
    const focus = this.focusId(conn, view.sel);
    const around = this.cache?.mode === "around" && focus === m.id;
    const moved = Boolean(this.cache?.hash && this.moves.get(this.cache.hash)?.[m.id]);
    // The size actions work on every selected table (the menu's table is always one of them).
    const sel = this.selected();
    const ids = sel.has(m.id) ? [...sel] : [m.id];
    const many = ids.length > 1 ? ` (${ids.length} tables)` : "";
    const show = this.showOf(m.id);
    const long = tb.columns.length > BOX.maxRows;
    const open = (tab) => (cx) => { this.pinMode(); view.openFromDiagram(tb, cx); if (tab !== "diagram") view.showTab(tab, cx); };
    return v_flex().id("dbx-dg-menu").absolute().left(m.x).top(m.y).w(MENU_W).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover)
      .on_mouse_down_out((_e, cx) => this.closeMenu(cx))
      .child(div().px(10).pt(4).pb(6).text_size(11).font_semibold().text_color(t.dim).truncate().child(tb.label))
      .child(item("around", around ? "Neighbours shown" : "Show neighbours", "", (cx) => {
        view.openFromDiagram(tb, cx);
        this.mode = "around";
        this.style = this.style === "layered" ? "layered" : "auto";
        this.cache = null;
        cx.notify();
      }, !around))
      .child(line())
      .child(item("data", "Open data", "rows", open("data")))
      .child(item("structure", "Open structure", "columns", open("structure")))
      .child(item("sql", "Query in SQL", "SELECT", (cx) => { this.pinMode(); view.openFromDiagram(tb, cx); view.queryTable(cx); }))
      .child(item("copy", "Copy name", "", (cx) => view.copy(tb.schema && conn.engine !== "mysql" ? `${tb.schema}.${tb.name}` : tb.name, cx)))
      .child(line())
      .child(show === "min"
        ? item("restore", `Show columns${many}`, "", (cx) => this.setShow(ids, this.columns === "min" ? "some" : this.columns, cx))
        : item("min", `Minimize${many}`, "title only", (cx) => this.setShow(ids, "min", cx)))
      .child(show === "all" && long
        ? item("fewer", `Show fewer columns${many}`, `first ${BOX.maxRows}`, (cx) => this.setShow(ids, "some", cx))
        : item("all", `Show all columns${many}`, `${tb.columns.length} columns`, (cx) => this.setShow(ids, "all", cx), show !== "all" && (long || show === "min")))
      .child(line())
      .child(item("reset", "Reset position", "", (cx) => {
        const all = { ...(this.moves.get(this.cache.hash) ?? {}) };
        delete all[m.id];
        this.moves.set(this.cache.hash, all);
        this.saveMoves(this.cache.hash);
        cx.notify();
      }, moved));
  }

  // Esc: close the help card first. True when it was open.
  closeHelp(cx) {
    if (!this.help) return false;
    this.help = false;
    cx.notify();
    return true;
  }

  // Esc: drop the selection first. True when there was one.
  clearSelection(cx) {
    if (!this.selected().size) return false;
    this.select([], cx);
    return true;
  }

  // A table was let go: keep its place in the drawing's moves file.
  endBoxDrag(cx) {
    const m = this.boxDrag;
    this.boxDrag = null;
    if (m?.moved) { this.saveMoves(m.hash); cx.notify(); }
  }

  // Put every table back where the layout drew it.
  resetMoves(cx) {
    const hash = this.cache?.hash;
    if (!hash) return;
    this.moves.set(hash, {});
    this.saveMoves(hash);
    cx.notify();
  }

  // The quick layout, or null while it is made outside the window.
  layeredFor(set, tables, links, cx) {
    if (this.layered.has(set)) return this.layered.get(set);
    if (tables.length <= WINDOW_LAYOUT_MAX) {
      const res = layout(tables, links);
      res.crossings = countCrossings(res.routes);
      this.layered.set(set, res);
      return res;
    }
    if (this.layering.has(set) || checking()) return null;
    this.layering.add(set);
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      let res = await runOutside(tables, links, null, cx, "layered").catch(() => null);
      if (res) res.tables = new Map(tables.map((t) => [t.id, t]));
      else {
        // No Node.js or Bun: try in the window. Herdr can stop this for a large database.
        res = layout(tables, links);
        await cx.sleep(0);
        res.crossings = countCrossings(res.routes);
      }
      this.layered.set(set, res);
      this.layering.delete(set);
      cx.notify();
    });
    return null;
  }

  async restore(hash, tables) {
    const s = await saved.get(hash);
    if (!s) return null;
    const byId = new Map(tables.map((t) => [t.id, t]));
    if (!s.boxes.every((b) => byId.has(b.id))) return null;
    return { ...s, tables: byId };
  }

  untangle(set, hash, tables, links, cx) {
    if (this.jobs.has(set) || checking()) return;
    const style = set.slice(set.lastIndexOf("|") + 1);
    const base = set.slice(0, set.lastIndexOf("|"));
    const job = { progress: -1, started: Date.now(), crossings: null, start: this.layered.get(base)?.crossings ?? null, tables: tables.length, style };
    this.jobs.set(set, job);
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const byId = new Map(tables.map((t) => [t.id, t]));
      // A drawing saved before; else a separate JavaScript runtime, which is faster and leaves the window
      // alone; the window's own runtime is the fallback.
      const restored = await this.restore(hash, tables);
      if (restored) {
        this.done.set(set, { result: restored });
        this.jobs.delete(set);
        cx.notify();
        return;
      }
      let result = await runOutside(tables, links, job, cx, style).catch(() => null);
      if (!result) {
        job.progress = 0;
        const u = (style === "clustered" ? createClusterer : createUntangler)(tables, links, { budget: UNTANGLE_BUDGET });
        job.start ??= u.startCrossings;
        let shown = Date.now();
        while (!u.done) {
          job.progress = u.step(60);
          job.crossings = u.crossings;
          await cx.sleep(0);
          if (Date.now() - shown > 500) { shown = Date.now(); cx.notify(); }
        }
        result = u.result();
      }
      result.tables = byId;
      this.done.set(set, { result });
      saved.set(hash, { boxes: result.boxes, routes: result.routes, width: result.width, height: result.height, crossings: result.crossings });
      this.jobs.delete(set);
      cx.notify();
    });
  }

  // Zoom around a point of the canvas (the centre by default), so that point stays where it is.
  setZoom(z, cx, anchor) {
    const old = this.zoom;
    this.zoom = Math.min(2, Math.max(MIN_ZOOM, Math.round(z * 1000) / 1000));
    const a = anchor ?? (this.lastArea ? { x: this.lastArea.w / 2, y: this.lastArea.h / 2 } : { x: 0, y: 0 });
    const k = this.zoom / old;
    this.pan = { x: (this.pan.x + a.x) * k - a.x, y: (this.pan.y + a.y) * k - a.y };
    cx.notify();
  }

  // Space down and up, from the view's key handlers. True when the key was for the diagram.
  spaceKey(down, cx) {
    if (this.space === down) return true;
    this.space = down;
    if (!down && this.drag) this.drag = null;
    cx.notify();
    return true;
  }

  // Back from one table with its neighbours to the whole database. True when there was something to leave.
  // Full screen: the diagram and its bar fill the whole tab, without the sidebar and the tabs.
  toggleFull(cx) { this.full = !this.full; this.fitPending = true; cx.notify(); }

  exitFull(cx) {
    if (!this.full) return false;
    this.toggleFull(cx);
    return true;
  }

  exitAround(cx) {
    if (this.cache?.mode !== "around") return false;
    this.mode = "all";
    this.style = this.style === "layered" ? "layered" : "auto";
    this.cache = null;
    cx.notify();
    return true;
  }

  // Keep the drawing on screen: a drawing smaller than the canvas sits in the middle.
  clampPan(a, cw, ch) {
    const axis = (p, size, view) => (size <= view ? (size - view) / 2 : Math.min(size - view, Math.max(0, p)));
    this.pan = { x: axis(this.pan.x, cw, a.w), y: axis(this.pan.y, ch, a.h) };
  }

  step(dir, cx) {
    const i = ZOOMS.findIndex((z) => z >= this.zoom - 0.001);
    const next = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))];
    this.setZoom(next, cx);
  }

  // The canvas size in the px a mod writes: on_size_change reports window px, so divide by the app zoom.
  area(view) {
    const size = view.size ?? { width: 1200, height: 800 };
    const zoom = settings().zoom || 1;
    return { w: Math.max(200, size.width / zoom - 300), h: Math.max(200, size.height / zoom - 42 - 34 - TOOLBAR_H) };
  }

  // Zoom in or out until the whole diagram fits in the window.
  fitZoom(view, res) {
    const a = this.area(view);
    return Math.min(2, Math.max(MIN_ZOOM, Math.min((a.w - 20) / (res.width + MARGIN * 2), (a.h - 20) / (res.height + MARGIN * 2))));
  }

  fit(view, cx) {
    const res = this.cache?.result;
    if (!res) return;
    this.zoom = this.fitZoom(view, res);
    this.pan = { x: 0, y: 0 };
    cx.notify();
  }

  // One SVG of the whole diagram, and a PNG when a converter is on the computer.
  exportImage(view, cx) {
    const res = this.cache?.result;
    if (!res || checking()) return;
    const conn = view.conn(view.sel.connId);
    const focus = this.focusId(conn, view.sel);
    const around = this.cache.mode === "around" && focus ? `-around-${focus}-${this.depth}level${this.depth === 1 ? "" : "s"}` : "";
    const aroundText = around ? ` · around ${focus} · ${this.depth} level${this.depth === 1 ? "" : "s"}` : "";
    const d = new Date();
    const two = (n) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
    const name = `${conn.id}-${view.sel.db}${around}-${stamp}`.replace(/[^A-Za-z0-9._-]+/g, "_");
    const title = `${conn.project ? `${conn.project} · ` : ""}${conn.id} · ${view.sel.db}${aroundText} · ${this.cache.count} tables`;
    this.exporting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { svg, width, height } = toSvg(res, { focus, title });
        const work = `${appHome()}/data/db-explorer`;
        await exec("mkdir", ["-p", work]);
        const svgTmp = `${work}/export.svg`;
        await writeTextFile(svgTmp, svg, await readTextFile(svgTmp));
        const pictures = (await exec("sh", ["-c", 'd=$(xdg-user-dir PICTURES 2>/dev/null); [ -d "$d" ] || d="$HOME/Pictures"; [ -d "$d" ] || d="$HOME"; printf %s "$d"'])).stdout.trim() || home();
        const dir = `${pictures}/DB Explorer`;
        await exec("mkdir", ["-p", dir]);
        const svgOut = `${dir}/${name}.svg`;
        await exec("cp", [svgTmp, svgOut]);
        const pngOut = `${dir}/${name}.png`;
        const ok = await toPng(work, svgTmp, pngOut, width, height);
        notify({ title: "Diagram exported", body: ok ? `${pngOut}\n${svgOut}` : `${svgOut}\nNo PNG converter found (rsvg-convert, ImageMagick, Inkscape or Chrome).`, level: "success", timeout: 8000 });
      } catch (e) {
        notify({ title: "Export failed", body: String(e?.message ?? e), level: "error", timeout: 8000 });
      }
      this.exporting = false;
      cx.notify();
    });
  }

  // Groups of choices, each with a small label above it, so the bar reads as "Layout: …, Show: …".
  toolbar(view, t, info, focus) {
    const button = (id, label, tooltip, onClick, active = false) => div().id(id).h(24).px(8).flex_none().flex().items_center().rounded(5).text_size(11)
      .border_1().border_color(active ? t.accent : t.border).text_color(active ? t.foreground : t.muted).bg(active ? t.selected : t.background)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tooltip).on_click((_e, cx) => onClick(cx)).child(label);
    // One choice out of several: joined buttons, the chosen one filled.
    const segment = (items) => h_flex().h(24).flex_none().rounded(5).border_1().border_color(t.border).overflow_hidden()
      .children(items.map((it, i) => div().id(it.id).h_full().px(8).flex().items_center().text_size(11)
        .when(i > 0, (e) => e.border_l(1).border_color(t.border))
        .bg(it.active ? t.selected : t.background).text_color(it.active ? t.foreground : t.muted).when(Boolean(it.active), (e) => e.font_semibold())
        .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(it.tooltip).on_click((_e, cx) => it.onClick(cx)).child(it.label)));
    const group = (label, control) => v_flex().flex_none().gap(3)
      .child(div().text_size(9.5).font_semibold().text_color(t.dim).child(label))
      .child(control);
    const mode = info?.mode;
    const focusLabel = focus ? view.sel.table.name : null;
    const res = info?.result;
    const status = info?.progress != null
      ? `${info.style === "clustered" ? "Clustering" : "Untangling"}…${info.progress < 0 ? "" : ` ${Math.round(info.progress * 100)}%`}`
      : info?.pending ? "Drawing…"
      : res ? `${res.crossings ?? countCrossings(res.routes)} crossings${this.selected().size ? ` · ${this.selected().size} selected` : ""}` : "";
    const setStyle = (style) => (cx) => { this.style = style; this.cache = null; cx.notify(); };
    // A COLUMNS choice also puts back the tables changed one by one.
    const setColumns = (c) => (cx) => { this.columns = c; this.cache = null; this.shows = new Map(); cx.notify(); };
    const setMode = (m, depth) => (cx) => { this.mode = m; if (depth) this.depth = depth; this.style = this.style === "layered" ? "layered" : "auto"; this.cache = null; cx.notify(); };
    return h_flex().h(TOOLBAR_H).flex_none().px(10).pb(6).gap(14).items_end().border_b(1).border_color(t.border)
      .child(group("LAYOUT", segment([
        { id: "dbx-dg-untangled", label: "Untangled", tooltip: "Place the tables so that lines cross as little as possible", onClick: setStyle("untangled"), active: info?.style === "untangled" },
        { id: "dbx-dg-clustered", label: "Clustered", tooltip: "Put each table with one link next to its neighbour, then untangle the rest. Good for all tables", onClick: setStyle("clustered"), active: info?.style === "clustered" },
        { id: "dbx-dg-layered", label: "Layered", tooltip: "The quick layout: referenced tables on the left, in columns", onClick: setStyle("layered"), active: info?.style === "layered" },
      ])))
      .child(group("SHOW", segment([
        { id: "dbx-dg-all", label: "All tables", tooltip: "Show every table of the database (Esc goes back here)", onClick: setMode("all"), active: mode === "all" },
        ...(focusLabel ? [{ id: "dbx-dg-around", label: `Around "${focusLabel.length > 18 ? `${focusLabel.slice(0, 17)}…` : focusLabel}"`, tooltip: "Show this table and its neighbours. Click a table in the diagram to make it the centre", onClick: setMode("around"), active: mode === "around" }] : []),
      ])))
      .when(mode === "around", (e) => e.child(group("NEIGHBOUR LEVELS", segment([1, 2, 3].map((d) => {
        const count = this.levelCount(focus, d);
        const what = d === 1 ? "the tables linked to it" : d === 2 ? "also the tables linked to those" : "three steps out";
        return { id: `dbx-dg-level-${d}`, label: String(d), tooltip: `${d} level${d === 1 ? "" : "s"}: ${what} (${count} tables)`, onClick: setMode("around", d), active: mode === "around" && this.depth === d };
      })))))
      .child(group("COLUMNS", segment([
        { id: "dbx-dg-cols-min", label: "Titles", tooltip: "Show only the table names. The tables are placed again, closer together", onClick: setColumns("min"), active: this.columns === "min" },
        { id: "dbx-dg-cols-some", label: `First ${BOX.maxRows}`, tooltip: `Show the first ${BOX.maxRows} columns of each table`, onClick: setColumns("some"), active: this.columns === "some" },
        { id: "dbx-dg-cols-all", label: "All", tooltip: "Show every column of each table. The tables are placed again, to make room", onClick: setColumns("all"), active: this.columns === "all" },
      ])))
      .child(group("ZOOM", h_flex().gap(4)
        .child(button("dbx-dg-out", "−", "Zoom out (Ctrl+wheel or pinch)", (cx) => this.step(-1, cx)))
        .child(button("dbx-dg-reset", `${Math.round(this.zoom * 100)}%`, "The zoom now. Click to go back to 100%", (cx) => this.setZoom(1, cx)))
        .child(button("dbx-dg-in", "+", "Zoom in", (cx) => this.step(1, cx)))
        .child(button("dbx-dg-fit", "Fit", "Zoom in or out so the whole diagram fits", (cx) => this.fit(view, cx)))))
      .child(div().flex_1().min_w(0).h(24).flex().items_center().justify_end().text_size(11).text_color(t.muted)
        .tooltip(info ? `${info.count} tables · ${info.linkCount} foreign keys · ${status}. A crossing is a place where two lines cross: fewer is easier to read.` : "")
        .child(div().truncate().child(info ? `${info.count} tables · ${info.linkCount} links · ${status}` : "")))
      .child(h_flex().flex_none().gap(4)
        .when(Boolean(res?.moved), (e) => e.child(button("dbx-dg-reset-moves", "Reset positions", `Put the ${res.moved} moved table${res.moved === 1 ? "" : "s"} back where the layout drew ${res.moved === 1 ? "it" : "them"}`, (cx) => this.resetMoves(cx))))
        .child(button("dbx-dg-export", this.exporting ? "Exporting…" : "Export", "Save the whole diagram as SVG and PNG in Pictures/DB Explorer", (cx) => this.exportImage(view, cx)))
        .child(button("dbx-dg-reload", "Load again", "Read the tables and foreign keys again, for example after you add a table", (cx) => { this.load(view.conn(view.sel.connId), view.sel.db, view.runner, cx, true); }))
        .child(button("dbx-dg-full", this.full ? "Exit full screen" : "Full screen", this.full ? "Show the sidebar and the tabs again (Esc)" : "Show only the diagram and its bar, in the whole tab", (cx) => this.toggleFull(cx), this.full))
        .child(button("dbx-dg-help", "?", this.help ? "Close the help" : "What the options and the mouse do", (cx) => { this.help = !this.help; cx.notify(); }, this.help)));
  }

  // The help card: each option of the bar and each mouse action, in a few words.
  helpCard(view, t) {
    const section = (title, rows) => v_flex().gap(4)
      .child(div().text_size(10).font_semibold().text_color(t.dim).child(title))
      .children(rows.map(([k, v]) => h_flex().gap(10).items_start().text_size(12)
        .child(div().w(118).flex_none().font_semibold().text_color(t.foreground).child(k))
        .child(div().flex_1().min_w(0).text_color(t.muted).child(v))));
    return div().id("dbx-dg-helpcard").absolute().top(8).right(10).w(470).max_h(Math.max(200, this.area(view).h - 16)).overflow_y_scroll()
      .rounded(10).border_1().border_color(t.border).bg(t.popover).p(16)
      .child(v_flex().gap(14)
        .child(h_flex().items_center()
          .child(div().flex_1().text_size(14).font_semibold().child("How to use the diagram"))
          .child(div().id("dbx-dg-help-close").px(6).rounded(5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.help = false; cx.notify(); }).child("✕")))
        .child(section("LAYOUT: HOW THE TABLES ARE PLACED", [
          ["Untangled", "Lines cross as little as possible. Good around one table."],
          ["Clustered", "Each table with one link sits next to its neighbour. Good for all tables."],
          ["Layered", "The quick layout. Referenced tables are on the left."],
        ]))
        .child(section("SHOW: WHICH TABLES", [
          ["All tables", "Every table of the database."],
          ["Around <table>", "The table you picked, and its neighbours."],
          ["Levels 1 · 2 · 3", "1: the tables linked to it. 2: also the tables linked to those. 3: one more step."],
        ]))
        .child(section("COLUMNS: WHAT EACH TABLE SHOWS", [
          ["Titles", "Only the table names. The diagram gets smaller."],
          [`First ${BOX.maxRows}`, `The first ${BOX.maxRows} columns, then "… 6 more columns".`],
          ["All", "Every column. The tables are placed again to make room."],
          ["One table", "Use − in its title to minimize it. Click \"… more columns\" to show all its columns. The menu has both."],
        ]))
        .child(section("ZOOM", [
          ["− 37% +", "Zoom out or in. Click the percentage to go back to 100%."],
          ["Fit", "Show the whole diagram."],
        ]))
        .child(section("ON THE RIGHT", [
          ["Load again", "Read the tables and foreign keys again, for example after you add a table."],
          ["Full screen", "Show only the diagram and its bar. Esc or Exit full screen goes back."],
        ]))
        .child(section("MOUSE AND KEYS", [
          ["Click a table", "Select it: its lines light up."],
          ["Right-click or ⋯", "The table's menu: show neighbours, open data or structure, query in SQL, copy the name, minimize, show all columns."],
          ["Drag a table", "Move it. Reset positions puts the tables back."],
          ["Drag on empty space", "Select the tables in the box. Shift+click adds or removes one table."],
          ["Space + drag", "Move the whole diagram. The wheel moves it too."],
          ["Ctrl + wheel", "Zoom where the pointer is."],
          ["Esc", "Clear the selection. Press again to show all tables, then again to leave full screen."],
        ]))
        .child(div().text_size(11).text_color(t.dim).child("The line ends: a dot at the foreign key, a bar at the table it points to.")));
  }


  render(view, t, cx) {
    const conn = view.conn(view.sel.connId);
    const focus = this.focusId(conn, view.sel);
    const wrap = (body, info) => v_flex().flex_1().min_h(0).child(this.toolbar(view, t, info, focus))
      .child(div().relative().flex_1().min_h(0).child(body).when(Boolean(this.help), (e) => e.child(this.helpCard(view, t)))
      .when(Boolean(this.menu), (e) => e.child(this.tableMenu(view, t))));
    const center = (text, extra) => v_flex().flex_1().min_h(0).items_center().justify_center().gap(10).text_color(t.dim).text_size(12).child(text).when(Boolean(extra), (e) => e.child(extra));
    if (this.error) return wrap(center(this.error));
    if (this.loading || !this.input) return wrap(center("Reading tables and foreign keys…"));
    if (!this.input.tables.length) return wrap(center("This database has no tables."));
    const info = this.computed(focus, cx);
    if (info.tooMany) {
      return wrap(center(`This database has ${info.count} tables. A diagram of all of them is slow to draw and hard to read.`,
        h_flex().gap(8)
          .child(div().id("dbx-dg-force").h(26).px(10).flex().items_center().rounded(6).bg(t.accent).text_color(t.accent_foreground).cursor_pointer()
            .on_click((_e, cx) => { this.forceAll = true; this.cache = null; cx.notify(); }).child(`Draw all ${info.count} tables`))
          .child(div().text_size(11).child("or pick a table and use \"Around\"."))), info);
    }
    // props.export: save the finished drawing once, for scripts that want a picture.
    if (props()?.export && !this.autoExported && info.result && info.progress == null) {
      this.autoExported = true;
      cx.spawn(async (cx) => { await cx.sleep(0); this.exportImage(view, cx); });
    }
    const job = info.progress != null ? this.jobs.get(info.run) : null;
    if (info.pending) return wrap(job ? div().relative().flex_1().min_h(0).child(this.working(view, t, job)) : center(`Drawing ${info.count} tables…`), info);
    if (job) return wrap(div().relative().flex_none().child(div().opacity(0.22).child(this.canvas(view, t, conn, info.result, focus))).child(this.working(view, t, job)), info);
    return wrap(this.canvas(view, t, conn, info.result, focus), info);
  }

  // The card in front of the drawing while the tables are reorganised: a small scene of tables
  // trading places, the crossings found so far, progress and time. Native loops, no redraw timer.
  working(view, t, job) {
    const a = this.area(view);
    const W = 380;
    const box = (x, y, accent = false) => div().absolute().left(x).top(y).w(34).h(22).rounded(4).border_1()
      .border_color(accent ? t.accent : t.input).bg(t.surface)
      .child(div().h(6).rounded_t(3).bg(accent ? t.accent : t.raised));
    const line = (x, y, w, h, color = t.input) => div().absolute().left(x).top(y).w(w).h(h).bg(color);
    // Two tables on the right swap places again and again; their links follow them.
    const swapA = { from: 6, to: 52, period: 2400, easing: "ease-in-out" };
    const swapB = { from: 52, to: 6, period: 2400, easing: "ease-in-out" };
    const scene = div().relative().w(200).h(80).flex_none()
      .child(box(8, 6)).child(box(8, 52))
      .child(line(42, 16, 54, 2)).child(line(42, 62, 54, 2))
      .child(line(96, 16, 2, 48))
      .child(line(98, 16, 2, 2, t.accent).loop("top", { from: 16, to: 62, period: 2400 }))
      .child(div().absolute().left(98).w(58).h(2).bg(t.accent).loop("top", { ...swapA, from: 17, to: 63 }))
      .child(div().absolute().left(98).w(58).h(2).bg(t.input).loop("top", { ...swapB, from: 63, to: 17 }))
      .child(box(156, 6, true).loop("top", swapA))
      .child(box(156, 52).loop("top", swapB));
    const elapsed = Math.round((Date.now() - job.started) / 1000);
    const pct = job.progress >= 0 ? Math.round(job.progress * 100) : null;
    const numbers = job.crossings != null && job.start != null
      ? `${job.start} → ${job.crossings} crossings`
      : job.start != null ? `${job.start} crossings to remove` : "Counting crossings…";
    return div().absolute().left(Math.max(0, (a.w - W) / 2)).top(Math.max(16, a.h / 2 - 130)).w(W)
      .rounded(12).border_1().border_color(t.border).bg(t.popover).p(22)
      .child(v_flex().gap(14).items_center()
        .child(scene)
        .child(v_flex().gap(4).items_center()
          .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Reorganising the tables"))
          .child(div().text_size(12).text_color(t.muted).child(job.style === "clustered"
            ? `Placing ${job.tables} tables next to their neighbours, with few crossings.`
            : `Moving ${job.tables} tables so their lines cross as little as possible.`)))
        .child(div().text_size(18).font_semibold().text_color(t.foreground).child(numbers))
        .child(div().w(W - 44).h(4).rounded(2).bg(t.raised).overflow_hidden()
          .child(pct == null
            ? div().h_full().w(80).rounded(2).bg(t.accent).loop("left", { from: -80, to: W - 44, period: 1600, easing: "linear" })
            : div().h_full().rounded(2).bg(t.accent).w(Math.max(4, (W - 44) * job.progress)).transition("width", { duration: 400, easing: "ease-out" })))
        .child(div().text_size(11).text_color(t.dim).child(`${pct == null ? "Starting" : `${pct}%`} · ${elapsed} s of at most ${Math.round(UNTANGLE_BUDGET / 1000)} s · the quick layout shows behind`)));
  }

  canvas(view, t, conn, res, focus) {
    if (this.fitPending) { this.fitPending = false; this.zoom = this.fitZoom(view, res); this.pan = { x: 0, y: 0 }; }
    const z = this.zoom;
    const rows = z >= ROWS_FROM_ZOOM;
    const mono = settings().font_family ?? "JetBrains Mono";
    const X = (v) => (v + MARGIN) * z;
    const hot = new Set([this.hover, focus, ...this.selected()].filter(Boolean));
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
      const out = r.points[1] && r.points[1][0] < sx ? -1 : 1; // which way the line leaves the box
      target.push(div().absolute().left(X(sx) + (out > 0 ? 3 : -5) * z).top(X(sy) - 5 * z).w(2 * z).h(10 * z).bg(color));
    }
    // Tables move on a finished drawing (not while the search runs), and not while Space is held.
    const editable = Boolean(this.cache?.hash);
    const moving = this.boxDrag?.moved ? this.boxDrag.id : null;
    const selected = this.selected();
    // A box that shows more than the layout planned for may cover others: draw it last, on top.
    const planned = res.shown ? new Map((this.cache?.base?.boxes ?? []).map((b) => [b.id, b.h])) : null;
    const taller = (b) => (b.h > (planned.get(b.id) ?? Infinity) ? 1 : 0);
    const order = res.shown ? [...res.boxes].sort((p, q) => taller(p) - taller(q)) : res.boxes;
    const boxes = order.map((b) => {
      const tb = res.tables.get(b.id);
      const isFocus = b.id === focus;
      const isHover = b.id === this.hover;
      const isSelected = selected.has(b.id);
      const shown = shownColumns(tb);
      const show = tb.show ?? "some";
      const more = show === "min" ? 0 : tb.columns.length - shown.length;
      const fewer = show === "all" && tb.columns.length > BOX.maxRows;
      const ids = () => (selected.has(b.id) ? [...selected] : [b.id]);
      // A small button in the title: − makes the box a title only, + shows its columns again.
      const sizeButton = (id, label, tooltip, onClick) => div().id(`dbx-box-${id}-${b.id}`).flex_none().px(Math.max(3, 5 * z)).h(Math.min(BOX.header * z, Math.max(12, 18 * z)))
        .flex().items_center().rounded(4).text_size(Math.max(11, 13 * z)).text_color(t.muted)
        .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tooltip)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
        .child(label);
      const textRow = (id, text, tooltip, onClick) => div().id(`dbx-box-${id}-${b.id}`).h(BOX.row * z).flex_none().px(BOX.padX * z).flex().items_center().text_size(10 * z).text_color(t.dim)
        .cursor_pointer().hover((s) => s.text_color(t.accent)).tooltip(tooltip)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
        .child(text);
      return v_flex().id(`dbx-box-${b.id}`).absolute().left(X(b.x)).top(X(b.y)).w(b.w * z).h(b.h * z)
        .rounded(6 * z).border(isFocus || isSelected ? 2 : 1).border_color(isFocus || isHover || isSelected ? t.accent : t.border).bg(isSelected ? t.selected : t.surface).overflow_hidden()
        .when(!this.space && !moving, (e) => e.cursor_pointer())
        .when(this.space && !this.drag?.moved, (e) => e.cursor_grab())
        .when(Boolean(this.drag?.moved) || moving === b.id, (e) => e.cursor_grabbing())
        .on_mouse_down("left", (e) => {
          if (this.space || !editable || e.modifiers?.shift) return;
          // A selected table takes the whole selection with it; another table moves alone.
          const ids = selected.has(b.id) ? [...selected] : [b.id];
          const from = Object.fromEntries(res.boxes.filter((x) => ids.includes(x.id)).map((x) => [x.id, { x: x.x, y: x.y }]));
          this.boxDrag = { id: b.id, hash: this.cache.hash, x: e.position.x, y: e.position.y, from, moved: false };
        })
        .on_hover((h, cx) => { const next = h ? b.id : this.hover === b.id ? null : this.hover; if (next !== this.hover) { this.hover = next; cx.notify(); } })
        .tooltip(`${tb.label} · ${tb.columns.length} columns. Click to open${editable ? ", drag to move" : ""}.`)
        .on_click((e, cx) => {
          if (this.dragged || this.space) return;
          // A click selects the table (its lines light up); Shift+click adds it or takes it out.
          // Everything else is in the table's menu: right-click or ⋯.
          if (e.modifiers?.shift) {
            const ids = new Set(selected);
            if (ids.has(b.id)) ids.delete(b.id); else ids.add(b.id);
            this.select(ids, cx);
            return;
          }
          this.select([b.id], cx);
        })
        .on_mouse_down("right", () => { this.menuFor = b.id; })
        .child(h_flex().h(BOX.header * z).flex_none().px(BOX.padX * z).items_center().bg(isFocus ? t.selected : t.raised).when(show !== "min", (e) => e.border_b(1).border_color(t.border))
          .child(div().min_w(0).truncate().font_semibold().text_size(12 * z).child(tb.partitions ? tb.label.replace(/ · \d+ partitions?$/, "") : tb.label))
          .when(Boolean(tb.partitions), (e) => e.child(div().flex_none().pl(4 * z).text_size(10.5 * z).text_color(t.dim).child(`· ${tb.partitions} partition${tb.partitions === 1 ? "" : "s"}`)))
          // ⋯ opens the table's menu, under the button; shown on the hovered table and the one with the menu.
          .when(rows && (isHover || this.menu?.id === b.id), (e) => e.child(div().flex_1())
            .when(editable, (e) => e.child(show === "min"
              ? sizeButton("grow", "+", "Show the columns", (cx) => this.setShow(ids(), this.columns === "min" ? "some" : this.columns, cx))
              : sizeButton("shrink", "−", "Minimize: show only the title", (cx) => this.setShow(ids(), "min", cx))))
            .child(div().id(`dbx-box-more-${b.id}`).flex_none().px(Math.max(3, 5 * z)).h(Math.min(BOX.header * z, Math.max(12, 18 * z))).flex().items_center().rounded(4).text_size(Math.max(11, 13 * z)).text_color(t.muted)
              .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Options for this table (or right-click)")
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.openMenu(b.id, X(b.x + b.w) - this.pan.x - MENU_W, X(b.y) + BOX.header * z - this.pan.y, cx);
              })
              .child("⋯"))))
        .children((rows ? shown : []).map((c) => h_flex().h(BOX.row * z).flex_none().px(BOX.padX * z).gap(6 * z).items_center().font_family(mono).text_size(10.5 * z)
          .child(div().w(18 * z).flex_none().text_size(8.5 * z).text_color(c.key === "PRI" ? t.ansi3 : c.fk ? t.ansi5 : t.dim).child(c.key === "PRI" ? "PK" : c.fk ? "FK" : ""))
          .child(div().flex_1().min_w(0).truncate().text_color(c.key === "PRI" ? t.foreground : t.foreground).when(c.key === "PRI", (e) => e.font_semibold()).child(c.name))
          .child(div().flex_none().text_color(t.dim).child(c.type.length > 16 ? `${c.type.slice(0, 15)}…` : c.type))))
        .when(rows && more > 0, (e) => e.child(editable
          ? textRow("all", `… ${more} more columns`, "Click to show all columns", (cx) => this.setShow(ids(), "all", cx))
          : div().h(BOX.row * z).flex_none().px(BOX.padX * z).flex().items_center().text_size(10 * z).text_color(t.dim).child(`… ${more} more columns`)))
        .when(rows && fewer && editable, (e) => e.child(textRow("fewer", "Show fewer columns", `Show the first ${BOX.maxRows} columns`, (cx) => this.setShow(ids(), "some", cx))));
    });
    const a = this.area(view);
    this.lastArea = a;
    const cw = (res.width + MARGIN * 2) * z;
    const ch = (res.height + MARGIN * 2) * z;
    // A table picked in the list: put its box in the middle (the clamp keeps the drawing on screen).
    if (this.reveal) {
      const b = res.boxes.find((x) => x.id === this.reveal);
      if (b) this.pan = { x: X(b.x + b.w / 2) - a.w / 2, y: X(b.y + b.h / 2) - a.h / 2 };
      this.reveal = null;
    }
    this.clampPan(a, cw, ch);
    // Event positions are window px; the drawing is in script px.
    const px = (v) => v / (settings().zoom || 1);
    const local = (e) => (e.local_position ? { x: px(e.local_position.x), y: px(e.local_position.y) } : undefined);
    // A pointer position in drawing coordinates.
    const at = (e) => { const l = local(e); return l ? { x: (l.x + this.pan.x) / z - MARGIN, y: (l.y + this.pan.y) / z - MARGIN } : null; };
    const q = this.marquee?.moved ? this.marquee : null;
    const marquee = q ? [
      div().absolute().left(X(Math.min(q.x1, q.x2))).top(X(Math.min(q.y1, q.y2))).w(Math.abs(q.x2 - q.x1) * z).h(Math.abs(q.y2 - q.y1) * z).bg(t.accent).opacity(0.12),
      div().absolute().left(X(Math.min(q.x1, q.x2))).top(X(Math.min(q.y1, q.y2))).w(Math.abs(q.x2 - q.x1) * z).h(Math.abs(q.y2 - q.y1) * z).border_1().border_color(t.accent),
    ] : [];
    // Hold Space and drag with the left button to move the drawing, as in Figma; the wheel moves it too
    // (Shift: sideways). The canvas takes the keyboard when the pointer comes in, so Space reaches it,
    // unless an input box has it.
    const typing = () => Object.values(view.typing ?? {}).some(Boolean);
    return div().id("dbx-diagram").relative().w(a.w).h(a.h).flex_none().overflow_hidden().bg(t.canvas)
      .when(Boolean(this.drag?.moved), (e) => e.cursor_grabbing())
      .when(this.space && !this.drag?.moved, (e) => e.cursor_grab())
      .on_hover((h) => { if (h && !typing() && !view.handle?.is_focused()) view.handle?.focus(); })
      .on_mouse_down("left", (e, cx) => {
        this.dragged = false;
        // A Space press that went elsewhere leaves no key-up here: trust it only while the view has the keyboard.
        if (this.space && view.handle && !view.handle.is_focused()) { this.space = false; cx.notify(); }
        if (!this.space) {
          if (!typing()) view.handle?.focus();
          // On the empty canvas, a drag draws a selection box (Shift: adds to the selection).
          if (!this.boxDrag && editable) {
            const p = at(e);
            if (p) this.marquee = { x1: p.x, y1: p.y, x2: p.x, y2: p.y, moved: false, add: Boolean(e.modifiers?.shift), before: [...this.selected()] };
          }
          return;
        }
        this.drag = { x: e.position.x, y: e.position.y, px: this.pan.x, py: this.pan.y, moved: false };
      })
      .on_mouse_down("right", (e, cx) => {
        const id = this.menuFor;
        this.menuFor = null;
        if (!id) return;
        const l = local(e);
        if (l) this.openMenu(id, l.x, l.y, cx);
      })
      .on_window_mouse_move((e, cx) => {
        const m = this.boxDrag;
        if (m) {
          if (e.pressed_button !== "left") { this.endBoxDrag(cx); return; }
          const dx = px(e.position.x - m.x);
          const dy = px(e.position.y - m.y);
          if (!m.moved && Math.hypot(dx, dy) < 4) return;
          m.moved = true;
          this.dragged = true;
          const all = { ...(this.moves.get(m.hash) ?? {}) };
          for (const [id, p] of Object.entries(m.from)) all[id] = { x: Math.round(p.x + dx / this.zoom), y: Math.round(p.y + dy / this.zoom) };
          this.moves.set(m.hash, all);
          cx.notify();
          return;
        }
        const q = this.marquee;
        if (q) {
          if (e.pressed_button !== "left") { this.marquee = null; cx.notify(); return; }
          const p = at(e);
          if (!p) return;
          if (!q.moved && Math.hypot((p.x - q.x1) * this.zoom, (p.y - q.y1) * this.zoom) < 4) return;
          q.moved = true;
          q.x2 = p.x;
          q.y2 = p.y;
          const hit = boxesInRect(res.boxes, q);
          this.select(q.add ? [...q.before, ...hit] : hit, cx);
          return;
        }
        const d = this.drag;
        if (!d) return;
        if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
        const dx = px(e.position.x - d.x);
        const dy = px(e.position.y - d.y);
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        this.dragged = true;
        this.pan = { x: d.px - dx, y: d.py - dy };
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.boxDrag) { this.endBoxDrag(cx); return; }
        if (this.marquee) {
          const q = this.marquee;
          this.marquee = null;
          // A press on the empty canvas that did not draw a box clears the selection.
          if (!q.moved && !q.add) this.select([], cx); else cx.notify();
          return;
        }
        if (!this.drag) return;
        const moved = this.drag.moved;
        this.drag = null;
        if (moved) cx.notify();
      })
      .on_scroll_wheel((e, cx) => {
        const dx = e.delta?.x ?? 0;
        const dy = e.delta?.y ?? 0;
        if (e.modifiers?.control || e.modifiers?.platform) {
          if (dy) this.setZoom(this.zoom * (dy > 0 ? 1.08 : 1 / 1.08), cx, local(e));
        } else if (e.modifiers?.shift && !dx) {
          this.pan = { x: this.pan.x - dy, y: this.pan.y };
          cx.notify();
        } else {
          this.pan = { x: this.pan.x - dx, y: this.pan.y - dy };
          cx.notify();
        }
        cx.stop_propagation();
      })
      .on_pinch((e, cx) => { this.setZoom(this.zoom * (1 + e.delta), cx, local(e)); cx.stop_propagation(); })
      .child(div().absolute().left(-this.pan.x).top(-this.pan.y).w(cw).h(ch)
        .children(lines).children(boxes).children(hotLines).children(marquee));
  }
}

// Converters, in order of preference. Chrome runs with its own profile, so it never touches a running browser.
async function toPng(work, svg, png, width, height) {
  const scale = Math.min(2, 16000 / Math.max(width, height));
  const tries = [
    ["rsvg-convert", ["-z", String(scale), "-o", png, svg]],
    ["magick", ["-density", String(Math.round(96 * scale)), svg, png]],
    ["inkscape", [svg, "--export-type=png", `--export-filename=${png}`, `--export-dpi=${Math.round(96 * scale)}`]],
  ];
  for (const [cmd, args] of tries) {
    const r = await exec(cmd, args, { timeout: 120000 }).catch(() => null);
    if (r && r.code === 0) return true;
  }
  const w = Math.ceil(width * scale);
  const h = Math.ceil(height * scale);
  const html = `${work}/export.html`;
  await writeTextFile(html, `<html><body style="margin:0"><img src="export.svg" style="display:block;width:${w}px;height:${h}px"></body></html>`, await readTextFile(html));
  for (const cmd of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const r = await exec(cmd, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${work}/chrome`, `--window-size=${w},${h}`, `--screenshot=${png}`, `file://${html}`], { timeout: 180000 }).catch(() => null);
    if (r && r.code === 0) return true;
  }
  return false;
}

let runtime; // a promise of the path of node or bun (null: none), looked for once

// Every caller waits for the same search: the layout and the untangle search ask at the same time.
function findRuntime() {
  runtime ??= searchRuntime();
  return runtime;
}

async function searchRuntime() {
  const probes = [
    ["sh", ["-c", "command -v node || command -v bun"]],
    ["sh", ["-c", 'exec "${SHELL:-sh}" -ilc "command -v node || command -v bun" 2>/dev/null']],
  ];
  for (const [cmd, args] of probes) {
    const r = await exec(cmd, args, { timeout: 15000 }).catch(() => null);
    const path = r?.stdout.trim().split("\n").filter((l) => l.startsWith("/")).pop();
    if (path) return path;
  }
  return null;
}

// Runs a layout in Node.js or Bun: an untangle search (with `job` for its progress) or the quick layout.
async function runOutside(tables, links, job, cx, style) {
  const bin = await findRuntime();
  if (!bin) return null;
  const work = `${appHome()}/data/db-explorer`;
  await exec("mkdir", ["-p", work]);
  const id = Math.random().toString(36).slice(2, 8);
  const file = `${work}/untangle-${id}.json`;
  const progress = `${work}/untangle-${id}.progress.json`;
  await writeTextFile(file, JSON.stringify({ tables, links }), null);
  const cli = `${appHome()}/mods/db-explorer/untangle-cli.mjs`;
  // Read the progress the other process writes, until it ends.
  let running = Boolean(job);
  if (job) cx.spawn(async (cx) => {
    while (running) {
      await cx.sleep(400);
      const text = await readTextFile(progress).catch(() => null);
      if (!running) break;
      try {
        const p = JSON.parse(text);
        job.progress = p.progress;
        job.crossings = p.crossings;
        job.start ??= p.start;
      } catch { /* not written yet */ }
      cx.notify();
    }
  });
  try {
    const r = await exec(bin, [cli, file, String(UNTANGLE_BUDGET), progress, style], { timeout: UNTANGLE_BUDGET * 4 + 30000 });
    if (r.code !== 0) return null;
    return JSON.parse(r.stdout);
  } finally {
    running = false;
    await exec("rm", ["-f", file, progress]).catch(() => {});
  }
}
