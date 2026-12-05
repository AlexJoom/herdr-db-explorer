// DB Explorer: browse and query the MySQL, MariaDB and Postgres databases in your Docker containers.
// The sidebar layout and the table grid follow herdr-postgres by Thies Edeling (MIT).
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, EditorState, Editor, Scrollbar, v_virtual_list } from "gpui-base";
import { appHome, checking, exec, home, notify, panes, props, readTextFile, run, settings, spaces, theme, writeTextFile } from "herdr";
import * as L from "./logic.js";
import { Diagram } from "./diagram-view.js";
import { checkForUpdate, installVersion, openLink, skipVersion, stopChecking } from "./update.js";

const ROW_H = 26;
const GRID_ROW_H = 24;
const GRID_HEAD_H = 26;
const NUM_W = 48; // the row number column of the grid
const BAR_W = 12; // a grid scroll bar
const SIDEBAR_W = 300;
const INSPECTOR_W = 340;
const STARTER_SQL = "-- Ctrl+Enter runs the statement under the cursor.\n-- Read-only until you switch on \"Allow changes\".\n";

const messageOf = (e) => String(e?.message ?? e);
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is a convenience */ } },
};

async function docker(args, timeout = 60000) {
  if (checking()) throw new Error("The app is checking this mod. It runs no command.");
  const r = await exec("docker", args, { timeout }).catch((e) => { throw new Error(`Could not run docker: ${messageOf(e)}`); });
  return r;
}

// docker, with a typed password. The password lives only in this tab's memory. For each command it is
// written to a new file in a private folder (mode 700), and the shell reads the file and deletes it at
// once, before docker starts; `docker exec -e DBX_PW` passes it on. So no password file stays on disk,
// and the password never appears in a command line.
async function dockerWith(secret, args, timeout = 60000) {
  if (!secret) return docker(args, timeout);
  if (checking()) throw new Error("The app is checking this mod. It runs no command.");
  if (secret.password == null && secret.keyring) {
    secret.password = await keyringLookup(secret.keyring);
    if (secret.password == null) throw new Error("The keyring has no password for this sign-in, or it stayed locked. Sign in again.");
  }
  await exec("sh", ["-c", 'umask 077; mkdir -p "$1" && chmod 700 "$1"', "sh", secret.dir]);
  const file = `${secret.dir}/${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  await writeTextFile(file, secret.password, null);
  try {
    return await exec("sh", ["-c", 'DBX_PW="$(cat "$1")"; rm -f "$1"; export DBX_PW; shift; exec docker "$@"', "sh", file, ...args], { timeout });
  } catch (e) {
    throw new Error(`Could not run docker: ${messageOf(e)}`);
  } finally {
    exec("rm", ["-f", file]).catch(() => {});
  }
}

// Safety gates every query passes: a remote Docker connection must be allowed first, and a
// container that looks like production must be confirmed in this session.
const gate = { blocked: null };
const allowedFile = () => `${appHome()}/data/db-explorer/allowed-docker.json`;

// Remembered sign-ins: the password goes to the system keyring (libsecret, through secret-tool); the
// rest (host, port, user, database) goes to a small file that holds no password.
const KEYRING_SERVICE = "herdr-db-explorer";
const signinsFile = () => `${appHome()}/data/db-explorer/signins.json`;
const keyringAttrs = (k) => ["service", KEYRING_SERVICE, "container", k.container, "user", k.user];

async function keyringLookup(k) {
  const r = await exec("secret-tool", ["lookup", ...keyringAttrs(k)], { timeout: 60000 }).catch(() => null);
  return r && r.code === 0 && r.stdout ? r.stdout : null;
}

// secret-tool reads the password from standard input: the same private file, read and deleted at once.
async function keyringStore(k, password, dir) {
  await exec("sh", ["-c", 'umask 077; mkdir -p "$1" && chmod 700 "$1"', "sh", dir]);
  const file = `${dir}/${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  await writeTextFile(file, password, null);
  try {
    const r = await exec("sh", ["-c", 'f="$1"; shift; secret-tool store "$@" < "$f"; s=$?; rm -f "$f"; exit $s', "sh", file,
      `--label=DB Explorer: ${k.user} on ${k.container}`, ...keyringAttrs(k)], { timeout: 60000 });
    if (r.code !== 0) throw new Error(r.stderr.trim() || "The keyring did not take the password.");
  } finally {
    exec("rm", ["-f", file]).catch(() => {});
  }
}

const keyringClear = (k) => exec("secret-tool", ["clear", ...keyringAttrs(k)], { timeout: 30000 }).catch(() => null);

async function readSignins() {
  try { return JSON.parse((await readTextFile(signinsFile())) || "[]"); } catch { return []; }
}

async function writeSignins(change) {
  await exec("mkdir", ["-p", `${appHome()}/data/db-explorer`]);
  const old = await readTextFile(signinsFile()).catch(() => null);
  let list = [];
  try { list = JSON.parse(old || "[]"); } catch { list = []; }
  await writeTextFile(signinsFile(), JSON.stringify(change(list), null, 2), old);
}

// A SQLite file runs on this computer, with Python 3.
const NO_PYTHON = "SQLite files need Python 3 (python3). Install it, then click Load again.";
const sqliteFilesFile = () => `${appHome()}/data/db-explorer/sqlite-files.json`;

async function python(args, timeout) {
  const r = await exec("python3", args, { timeout }).catch(() => null);
  if (!r || r.code === 127) throw new Error(NO_PYTHON);
  return r;
}

async function runSql(conn, database, sql, options) {
  if (conn.engine === "sqlite") {
    const r = await python(L.sqliteArgs(conn.path, sql, options), L.TIMEOUT_MS * 4 + 10000);
    const err = L.errorText(r.stderr);
    if (err) throw new Error(err);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `python3 stopped with code ${r.code}.`);
    return r.stdout;
  }
  if (gate.blocked) throw new Error(gate.blocked);
  if (conn.production && !conn.confirmed) throw new Error("This container looks like production. Confirm it in the sidebar first.");
  const r = await dockerWith(conn.auth.password?.session ? conn.secret : null, L.dockerArgs(conn, database, sql, options));
  const err = L.errorText(r.stderr);
  if (err) throw new Error(err);
  if (r.code !== 0 && !r.stdout) throw new Error(r.stderr.trim() || `The command stopped with code ${r.code}.`);
  return r.stdout;
}

const emptyGrid = () => ({ header: [], rows: [], widths: [], selected: null });
const makeGrid = (header, rows) => ({ header, rows, widths: L.columnWidths(header, rows), selected: null });

export default class DbExplorer extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.conns = [];
    this.connsError = null;
    this.discovering = false;
    this.open = {};
    this.listIndex = new Map();
    this.showSystem = store.get("showSystem", false);
    this.sel = null;
    this.tab = "data";
    this.data = { grid: emptyGrid(), loading: false, error: null, search: "" };
    this.struct = { columns: [], indexes: [], fks: [], loading: false, error: null };
    this.sql = { grid: emptyGrid(), loading: false, error: null, info: "", allowWrites: false };
    this.loads = { data: 0, struct: 0, sql: 0 };
    this.typing = {};
    this.diagram = new Diagram();
    this.runner = runSql;

    this.filterInput = this.input("filter", "Filter tables", { change: (v) => { this.filter = v; } });
    this.filter = "";
    this.searchInput = this.input("search", "Search all rows, press Enter", { submit: (v, cx) => { this.data.search = v.trim(); this.loadRows(cx); } });
    // The sign-in form, for when the automatic sign-in does not work.
    this.signin = null;
    this.form = {
      host: this.input("f-host", "", {}),
      port: this.input("f-port", "", {}),
      user: this.input("f-user", "", {}),
      password: this.input("f-password", "", { submit: (_v, cx) => this.testSignin(cx) }),
      database: this.input("f-database", "", {}),
    };
    this.form.password.set_masked(true);
    this.secretDir = `${appHome()}/data/db-explorer/secrets/${Math.random().toString(36).slice(2, 10)}`;
    this.keyring = { available: false, mac: false };
    this.remember = false;
    if (!checking()) {
      exec("sh", ["-c", 'command -v secret-tool >/dev/null && echo yes; uname -s']).then((r) => {
        this.keyring = { available: r.stdout.includes("yes"), mac: r.stdout.includes("Darwin") };
      }).catch(() => {});
    }
    if (!checking()) {
      // Private files of tabs that ended without closing (a crash) go after a day.
      exec("sh", ["-c", 'd="$1"; [ -d "$d" ] && find "$d" -mindepth 1 -maxdepth 1 -mtime +0 -exec rm -rf {} + ; true', "sh", `${appHome()}/data/db-explorer/secrets`]).catch(() => {});
    }

    const t = theme();
    this.editor = EditorState.new({
      language: "sql",
      value: STARTER_SQL,
      font_family: settings().font_family ?? undefined,
      line_numbers: true,
      folding: false,
      tab_size: 2,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, number: t.ansi3, function: t.ansi4, operator: t.muted, punctuation: t.muted, type: t.ansi6, constant: t.ansi3, boolean: t.ansi3 },
    });
    this.editor.on("change", () => { if (this.sqlKey) store.set(this.sqlKey, this.editor.value()); });
    this.editor.on("submit", (_e, cx) => this.runQuery(cx));
    this.editor.on("focus", (_e, cx) => { this.typing.editor = true; cx.notify(); });
    this.editor.on("blur", (_e, cx) => { this.typing.editor = false; cx.notify(); });

    if (!checking()) this.discover(cx);
    // Once a day at most: is a newer release on GitHub?
    this.update = null;
    if (!checking()) cx.spawn(async (cx) => { this.update = await checkForUpdate().catch(() => null); cx.notify(); });
  }

  input(name, placeholder, { change, submit }) {
    const state = InputState.new({ placeholder });
    if (change) state.on("change", (_e, cx) => { change(state.value(), cx); cx.notify(); });
    if (submit) state.on("submit", (_e, cx) => submit(state.value(), cx));
    state.on("focus", (_e, cx) => { this.typing[name] = true; cx.notify(); });
    state.on("blur", (_e, cx) => { this.typing[name] = false; cx.notify(); });
    return state;
  }

  // ---------------------------------------------------------------- loading

  discover(cx) {
    this.discovering = true;
    cx.spawn(async (cx) => {
      try {
        // Where docker talks to. A server, not this computer, needs a yes before any query.
        const target = checking() ? null : await exec("sh", ["-c", L.DOCKER_TARGET_SCRIPT], { timeout: 15000 }).catch(() => null);
        this.target = L.parseDockerTarget(target?.stdout ?? "");
        const allowed = JSON.parse((await readTextFile(allowedFile()).catch(() => null)) || "[]");
        this.target.allowed = !this.target.remote || allowed.includes(this.target.key);
        gate.blocked = this.target.allowed ? null
          : `Docker talks to "${this.target.name}" (${this.target.host}), not to this computer. Allow it in the sidebar first.`;
        let containers = [];
        let dockerError = null;
        try {
          const ids = (await docker(["ps", "-aq"], 20000)).stdout.split(/\s+/).filter(Boolean);
          const inspect = ids.length ? (await docker(["inspect", ...ids], 20000)).stdout : "[]";
          containers = L.parseContainers(inspect);
        } catch (e) {
          dockerError = messageOf(e);
        }
        const files = await this.findSqlite(containers).catch((e) => { this.sqliteError = messageOf(e); return []; });
        this.conns = [...containers, ...files].sort((a, b) => (a.project || "~").localeCompare(b.project || "~")
          || (a.engine === "sqlite") - (b.engine === "sqlite") || a.id.localeCompare(b.id));
        for (const saved of await readSignins()) {
          const conn = this.conns.find((c) => c.id === saved.container);
          if (!conn) continue;
          try {
            conn.autoAuth = conn.auth;
            conn.auth = L.manualAuth({ ...saved, password: saved.password ? "keyring" : "" });
            conn.secret = saved.password ? { dir: this.secretDir, password: null, keyring: { container: conn.id, user: saved.user } } : null;
            conn.remembered = true;
          } catch { /* an entry that no longer passes the checks is ignored */ }
        }
        this.connsError = this.conns.length ? null : dockerError ?? "No MySQL, MariaDB or Postgres containers and no SQLite files found.";
        const wanted = props()?.container;
        // The first time: show the databases of the project you work in, or say that there is none.
        if (!this.scope && !wanted) this.scope = this.findScope();
        const mine = this.scope?.project ? this.conns.filter((c) => c.project === this.scope.project) : [];
        const first = this.conns.find((c) => c.id === wanted) ?? mine.find((c) => c.running)
          ?? (this.conns.filter((c) => c.running).length === 1 ? this.conns.find((c) => c.running) : null);
        // (A file counts as running: it opens on its own when it is the only database, or in your project.)
        if (first && !this.open[first.id]) this.toggleConn(first, cx);
        // A file just dropped on the sidebar opens.
        const dropped = this.afterDiscover && this.conns.find((c) => c.id === this.afterDiscover);
        this.afterDiscover = null;
        if (dropped && !this.open[dropped.id]?.expanded) this.toggleConn(dropped, cx);
        if (first && props()?.signin) this.openSignin(first, cx);
      } catch (e) {
        this.connsError = messageOf(e);
      }
      this.discovering = false;
      cx.notify();
    });
  }

  // The SQLite files in the folders of the spaces and terminals on this computer, and the files
  // dropped on the sidebar. A file in a project's folder belongs to that project.
  async findSqlite(containers) {
    if (checking()) return [];
    this.sqliteError = null;
    let folders = [];
    let projects = [];
    try {
      const local = spaces().filter((sp) => !sp.machine);
      const tabs = new Set(local.flatMap((sp) => sp.tabs.map((tb) => tb.id)));
      folders = [...local.map((sp) => sp.folder), ...panes().filter((p) => tabs.has(p.tab) && p.cwd).map((p) => p.cwd)].filter(Boolean);
    } catch { /* no window information */ }
    const places = L.sqlitePlaces(folders, home());
    // A project is a container's project with its folder, or else the folder of a space, by its name.
    const seen = new Set();
    for (const c of containers) if (c.project && c.folder && !seen.has(c.folder)) { seen.add(c.folder); projects.push({ project: c.project, folder: c.folder }); }
    for (const p of places) if (!seen.has(p)) { seen.add(p); projects.push({ project: p.split("/").at(-1), folder: p }); }
    this.droppedSqlite = JSON.parse((await readTextFile(sqliteFilesFile()).catch(() => null)) || "[]");
    const look = [...places, ...this.droppedSqlite];
    if (!look.length) return [];
    const r = await python(L.sqliteFindArgs(look), 20000);
    if (r.code !== 0) throw new Error(L.errorText(r.stderr) ?? r.stderr.trim());
    return L.sqliteConnections(JSON.parse(r.stdout || "[]"), projects, home());
  }

  // Files dropped on the sidebar: the SQLite ones are kept, and show from now on.
  dropSqlite(paths, cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await python(L.sqliteFindArgs(paths, 0), 20000);
        const found = JSON.parse(r.stdout || "[]").map(([path]) => path);
        if (!found.length) { notify({ title: "Not a SQLite file", body: paths.length === 1 ? paths[0] : `${paths.length} files`, level: "warning" }); return; }
        await exec("mkdir", ["-p", `${appHome()}/data/db-explorer`]);
        const old = await readTextFile(sqliteFilesFile()).catch(() => null);
        const list = [...new Set([...JSON.parse(old || "[]"), ...found])];
        await writeTextFile(sqliteFilesFile(), JSON.stringify(list, null, 2), old);
        this.afterDiscover = `sqlite:${found[0]}`;
        this.refresh(cx);
      } catch (e) {
        notify({ title: "Could not add the file", body: messageOf(e), level: "error" });
      }
      cx.notify();
    });
  }

  // Removes a dropped file from the list. The file itself stays.
  forgetSqlite(conn, cx) {
    cx.spawn(async (cx) => {
      const old = await readTextFile(sqliteFilesFile()).catch(() => null);
      const list = JSON.parse(old || "[]").filter((p) => p !== conn.path);
      await writeTextFile(sqliteFilesFile(), JSON.stringify(list, null, 2), old).catch(() => {});
      if (this.sel?.connId === conn.id) this.sel = null;
      this.refresh(cx);
    });
  }

  // The folders you work in: the shown space's folder and the folders of its terminals.
  findScope() {
    let places = [];
    let label = "";
    try {
      const space = spaces().find((s) => s.active);
      if (space && !space.machine) {
        const tabs = new Set(space.tabs.map((tb) => tb.id));
        places = [space.folder, ...panes().filter((p) => tabs.has(p.tab) && p.cwd).map((p) => p.cwd)].filter(Boolean);
        label = space.name;
      }
    } catch { /* no window information: show everything */ }
    const m = L.matchProject(this.conns, places, home());
    const short = (p) => (p ?? "").replace(home(), "~");
    if (m) return { project: m.project, folder: short(m.folder), place: short(m.place) };
    return { none: true, place: short(places[0] ?? ""), space: label };
  }

  refresh(cx) {
    this.discover(cx);
    for (const conn of this.conns) {
      const cs = this.open[conn.id];
      if (!cs?.expanded) continue;
      this.loadDatabases(conn, cx);
      for (const [db, ds] of Object.entries(cs.dbs ?? {})) if (ds.tables) this.loadTables(conn, db, cx);
    }
    if (this.sel?.table) this.openTable(this.sel, cx);
    this.diagram.invalidate();
    if (this.tab === "diagram" && this.sel) this.diagram.load(this.conn(this.sel.connId), this.sel.db, runSql, cx);
    cx.notify();
  }

  conn(id) { return this.conns.find((c) => c.id === id); }

  toggleConn(conn, cx) {
    const cs = this.open[conn.id];
    if (cs) { cs.expanded = !cs.expanded; cx.notify(); return; }
    this.open[conn.id] = { expanded: true, dbs: {} };
    if (conn.running && (!conn.production || conn.confirmed)) this.loadDatabases(conn, cx);
    cx.notify();
  }

  confirmProduction(conn, cx) {
    conn.confirmed = true;
    if (conn.running) this.loadDatabases(conn, cx);
    cx.notify();
  }

  // Remembers a remote Docker connection as allowed, in the mod's data folder.
  allowTarget(cx) {
    const key = this.target?.key;
    if (!key) return;
    cx.spawn(async (cx) => {
      try {
        await exec("mkdir", ["-p", `${appHome()}/data/db-explorer`]);
        const old = await readTextFile(allowedFile()).catch(() => null);
        const list = JSON.parse(old || "[]");
        if (!list.includes(key)) list.push(key);
        await writeTextFile(allowedFile(), JSON.stringify(list, null, 2), old);
        this.target.allowed = true;
        gate.blocked = null;
        for (const conn of this.conns) if (this.open[conn.id]?.expanded && conn.running) this.loadDatabases(conn, cx);
      } catch (e) {
        notify({ title: "Could not save", body: messageOf(e), level: "error" });
      }
      cx.notify();
    });
  }

  forgetTarget(cx) {
    const key = this.target?.key;
    cx.spawn(async (cx) => {
      const old = await readTextFile(allowedFile()).catch(() => null);
      const list = JSON.parse(old || "[]").filter((k) => k !== key);
      await writeTextFile(allowedFile(), JSON.stringify(list, null, 2), old).catch(() => {});
      this.target.allowed = false;
      gate.blocked = `Docker talks to "${this.target.name}" (${this.target.host}), not to this computer. Allow it in the sidebar first.`;
      cx.notify();
    });
  }

  loadDatabases(conn, cx) {
    const cs = this.open[conn.id];
    cs.loading = true;
    cs.error = null;
    cx.spawn(async (cx) => {
      try {
        const out = await runSql(conn, conn.auth.database, L.databasesSql(conn.engine));
        cs.databases = L.parseOutput(conn.engine, out).rows.map((r) => r[0]);
        const db = props()?.database ?? conn.auth.database;
        if (db && cs.databases.includes(db) && !cs.dbs[db]) this.toggleDb(conn, db, cx);
      } catch (e) {
        cs.error = messageOf(e);
      }
      cs.loading = false;
      cx.notify();
    });
  }

  startContainer(conn, cx) {
    const cs = this.open[conn.id];
    cs.loading = true;
    cs.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await docker(["start", conn.id], 60000);
        if (r.code !== 0) throw new Error(L.errorText(r.stderr) ?? r.stderr.trim());
        conn.running = true;
        conn.state = "running";
        // A database server needs a moment after the container starts.
        for (let i = 0; i < 15; i++) {
          try { await runSql(conn, conn.auth.database, "SELECT 1"); break; } catch { await cx.sleep(1000); }
        }
        this.loadDatabases(conn, cx);
      } catch (e) {
        cs.error = messageOf(e);
        cs.loading = false;
      }
      cx.notify();
    });
  }

  toggleDb(conn, db, cx) {
    const cs = this.open[conn.id];
    const ds = cs.dbs[db];
    this.selectContext(conn, db, null, cx);
    if (ds) { ds.expanded = !ds.expanded; cx.notify(); return; }
    cs.dbs[db] = { expanded: true };
    this.loadTables(conn, db, cx);
  }

  loadTables(conn, db, cx) {
    const ds = this.open[conn.id].dbs[db];
    ds.loading = true;
    ds.error = null;
    cx.spawn(async (cx) => {
      try {
        ds.tables = L.parseTables(conn.engine, await runSql(conn, db, L.tablesSql(conn.engine, db)));
        const p = props();
        if (p?.table && p.container === conn.id && (p.database ?? conn.auth.database) === db && !this.openedFromProps) {
          const table = ds.tables.find((x) => x.name === p.table);
          if (table) {
            this.openedFromProps = true;
            this.openTable({ connId: conn.id, db, table }, cx);
            if (p.diagram) this.diagram.mode = p.diagram;
            if (p.layout) this.diagram.style = p.layout;
            if (p.depth) this.diagram.depth = Number(p.depth);
            if (["min", "some", "all"].includes(p.columns)) this.diagram.columns = p.columns;
            if (p.help) this.diagram.help = true;
            if (p.tab) this.showTab(p.tab, cx);
            if (p.sql) { this.editor.set_value(p.sql); this.tab = "sql"; this.runQuery(cx); }
          }
        }
      } catch (e) {
        ds.error = messageOf(e);
      }
      ds.loading = false;
      cx.notify();
    });
  }

  selectContext(conn, db, table, cx) {
    const changedConn = this.sel?.connId !== conn.id;
    this.sel = { connId: conn.id, db, table };
    if (changedConn) this.sql.allowWrites = false;
    const key = `sql:${conn.id}/${db}`;
    if (key !== this.sqlKey) {
      this.sqlKey = key;
      this.editor.set_value(store.get(key, STARTER_SQL));
      this.sql.grid = emptyGrid();
      this.sql.error = null;
      this.sql.info = "";
    }
    if (!table && this.tab !== "sql" && this.tab !== "diagram") this.tab = "sql";
    if (this.tab === "diagram") this.diagram.load(conn, db, runSql, cx);
    cx.notify();
  }

  openTable({ connId, db, table }, cx, { reveal = true } = {}) {
    const conn = this.conn(connId);
    if (!conn) return;
    this.selectContext(conn, db, table, cx);
    // In the diagram, a table picked in the list stays in the diagram, moved to the middle of the canvas.
    if (this.tab === "diagram" && table.kind === "table") {
      this.diagram.pinMode();
      if (reveal) this.diagram.reveal = L.tableId(conn.engine, table.schema, table.name);
    } else if (this.tab === "sql" || this.tab === "diagram") this.tab = "data";
    this.searchInput.set_value("");
    this.data.search = "";
    this.loadStructure(cx);
  }

  loadStructure(cx) {
    const { connId, db, table } = this.sel;
    const conn = this.conn(connId);
    const load = ++this.loads.struct;
    Object.assign(this.struct, { loading: true, error: null });
    this.data.grid = emptyGrid();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [cols, idx, fks] = await Promise.all([
          runSql(conn, db, L.columnsSql(conn.engine, db, table)),
          runSql(conn, db, L.indexesSql(conn.engine, db, table)),
          runSql(conn, db, L.foreignKeysSql(conn.engine, db, table)),
        ]);
        if (load !== this.loads.struct) return;
        this.struct.columns = L.parseColumns(conn.engine, cols);
        this.struct.indexes = L.parseIndexes(conn.engine, idx);
        this.struct.fks = L.parseForeignKeys(conn.engine, fks);
        this.loadRows(cx);
      } catch (e) {
        if (load !== this.loads.struct) return;
        this.struct.error = messageOf(e);
        this.struct.columns = [];
      }
      this.struct.loading = false;
      cx.notify();
    });
  }

  loadRows(cx) {
    if (!this.sel?.table) return;
    const { connId, db, table } = this.sel;
    const conn = this.conn(connId);
    const load = ++this.loads.data;
    Object.assign(this.data, { loading: true, error: null });
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const out = await runSql(conn, db, L.rowsSql(conn.engine, table, this.struct.columns, this.data.search));
        if (load !== this.loads.data) return;
        const r = L.parseOutput(conn.engine, out);
        this.data.grid = makeGrid(r.header.length ? r.header : this.struct.columns.map((c) => c.name), r.rows);
      } catch (e) {
        if (load !== this.loads.data) return;
        this.data.error = messageOf(e);
        this.data.grid = makeGrid(this.struct.columns.map((c) => c.name), []);
      }
      this.data.loading = false;
      cx.notify();
    });
  }

  runQuery(cx) {
    if (!this.sel || this.sql.loading) return;
    const conn = this.conn(this.sel.connId);
    const text = this.editor.value();
    const range = this.editor.selected_range();
    const picked = range && range.end > range.start ? text.slice(range.start, range.end).trim() : L.statementAt(text, range?.start ?? text.length);
    const statement = picked.replace(/;\s*$/, "");
    if (!statement.trim() || !L.splitStatements(statement).length) { this.sql.error = "Write a statement first."; cx.notify(); return; }
    const reads = L.isReadOnly(statement);
    if (!reads && !this.sql.allowWrites) {
      this.sql.error = "This statement can change the database. Switch on \"Allow changes\" to run it.";
      this.sql.grid = emptyGrid();
      this.sql.info = "";
      cx.notify();
      return;
    }
    let sql = statement;
    if (!reads && conn.engine === "mysql") sql = `${statement};\nSELECT ROW_COUNT() AS affected_rows`;
    const load = ++this.loads.sql;
    Object.assign(this.sql, { loading: true, error: null, info: "" });
    cx.notify();
    const started = Date.now();
    cx.spawn(async (cx) => {
      try {
        const out = await runSql(conn, this.sel.db, sql, { readOnly: !this.sql.allowWrites, limitRows: reads });
        if (load !== this.loads.sql) return;
        const ms = Date.now() - started;
        const r = L.parseOutput(conn.engine, out);
        const tag = !r.rows.length && r.header.length === 1 && /^[A-Z][A-Z ]*\d*( \d+)*$/.test(r.header[0]);
        if (tag || (!r.header.length && !r.rows.length)) {
          this.sql.grid = emptyGrid();
          this.sql.info = `${tag ? r.header[0] : reads ? "No rows" : "Done"} · ${ms} ms`;
        } else {
          const shown = r.rows.slice(0, L.RESULT_LIMIT);
          this.sql.grid = makeGrid(r.header, shown);
          const capped = reads && r.rows.length >= L.RESULT_LIMIT ? ` (limit ${L.RESULT_LIMIT})` : "";
          this.sql.info = `${r.rows.length} row${r.rows.length === 1 ? "" : "s"}${capped} · ${ms} ms`;
        }
        if (!reads) this.refreshTablesQuietly(conn, cx);
      } catch (e) {
        if (load !== this.loads.sql) return;
        this.sql.error = messageOf(e);
        this.sql.grid = emptyGrid();
      }
      this.sql.loading = false;
      cx.notify();
    });
  }

  refreshTablesQuietly(conn, cx) {
    const ds = this.open[conn.id]?.dbs?.[this.sel.db];
    if (ds?.tables) this.loadTables(conn, this.sel.db, cx);
    // A statement can add or change tables: the diagram reads them again when it shows next.
    this.diagram.invalidate(`${conn.id}/${this.sel.db}`);
  }

  queryTable(cx) {
    const conn = this.conn(this.sel.connId);
    const t = this.sel.table;
    const name = conn.engine === "mysql" ? L.ident("mysql", t.name) : `${L.ident("pg", t.schema)}.${L.ident("pg", t.name)}`;
    const text = `${this.editor.value().replace(/\s*$/, "")}\n\nSELECT * FROM ${name} LIMIT 100;\n`;
    this.editor.set_value(text);
    this.editor.set_selected_range({ start: text.length - 2, end: text.length - 2 });
    if (this.sqlKey) store.set(this.sqlKey, text);
    this.tab = "sql";
    this.editor.focus();
    cx.notify();
  }

  showTab(id, cx) {
    this.tab = id;
    if (id === "diagram" && this.sel) this.diagram.load(this.conn(this.sel.connId), this.sel.db, runSql, cx);
    cx.notify();
  }

  openFromDiagram(tb, cx) {
    const ds = this.open[this.sel.connId]?.dbs?.[this.sel.db];
    const table = ds?.tables?.find((x) => x.name === tb.name && (x.schema || "") === (tb.schema || "")) ?? { name: tb.name, schema: tb.schema, kind: "table", estRows: null, bytes: null };
    const keep = this.tab;
    this.openTable({ connId: this.sel.connId, db: this.sel.db, table }, cx, { reveal: false });
    if (keep === "diagram") this.tab = "diagram";
    cx.notify();
  }

  // ---------------------------------------------------------------- events

  // Space is the diagram's hand tool, unless an input box or the SQL editor has the keyboard.
  diagramSpace(e, down, cx) {
    if (!down && e.key === "space" && this.diagram.space) { this.diagram.spaceKey(false, cx); return true; }
    if (this.tab !== "diagram" || e.key !== "space" || Object.values(this.typing).some(Boolean)) return false;
    if (down && e.modifiers && (e.modifiers.control || e.modifiers.alt || e.modifiers.platform)) return false;
    this.diagram.spaceKey(down, cx);
    cx.stop_propagation();
    return true;
  }

  onKey(e, cx) {
    if (this.diagramSpace(e, true, cx)) return;
    const k = e.keystroke;
    if ((k === "ctrl-enter" || k === "cmd-enter") && this.tab === "sql") { this.runQuery(cx); cx.stop_propagation(); return; }
    if (e.key === "escape") {
      if (this.tab === "diagram" && (this.diagram.closeMenu(cx) || this.diagram.closeHelp(cx) || this.diagram.clearSelection(cx) || this.diagram.exitAround(cx) || this.diagram.exitFull(cx))) { cx.stop_propagation(); return; }
      const grid = this.activeGrid();
      if (grid?.selected !== null && grid?.selected !== undefined) { grid.selected = null; cx.stop_propagation(); cx.notify(); }
    }
  }

  // ---------------------------------------------------------------- manual sign-in

  openSignin(conn, cx) {
    const f = this.form;
    const a = conn.auth;
    f.host.set_value(a.manual ? a.host : "");
    f.port.set_value(a.manual ? String(a.port || "") : "");
    f.user.set_value(a.manual ? a.user : L.signedInAs(conn));
    f.password.set_value("");
    f.database.set_value(a.database ?? "");
    this.signin = { connId: conn.id, testing: false, result: null };
    this.remember = Boolean(conn.remembered);
    cx.notify();
  }

  candidate() {
    const f = this.form;
    return L.manualAuth({ host: f.host.value(), port: f.port.value(), user: f.user.value(), password: f.password.value(), database: f.database.value() });
  }

  testSignin(cx) {
    const sg = this.signin;
    const conn = sg && this.conn(sg.connId);
    if (!conn || sg.testing) return;
    let auth;
    try { auth = this.candidate(); } catch (e) { sg.result = { ok: false, text: messageOf(e) }; cx.notify(); return; }
    sg.testing = true;
    sg.result = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (gate.blocked) throw new Error(gate.blocked);
        const secret = auth.password ? { dir: this.secretDir, password: this.form.password.value() } : null;
        const probe = { ...conn, auth };
        const r = await dockerWith(secret, L.dockerArgs(probe, auth.database, L.versionSql(conn.engine)), 20000);
        const err = L.errorText(r.stderr);
        if (err) throw new Error(err);
        const [version, who] = L.parseOutput(conn.engine, r.stdout).rows[0] ?? [];
        sg.result = { ok: true, text: `Connected: ${String(version ?? "").split(" ")[0]} as ${who ?? auth.user}` };
      } catch (e) {
        const m = messageOf(e);
        sg.result = { ok: false, text: L.isAuthError(m) ? `${m}. Check the user and the password.` : m };
      }
      sg.testing = false;
      cx.notify();
    });
  }

  useSignin(cx) {
    const sg = this.signin;
    const conn = sg && this.conn(sg.connId);
    if (!conn) return;
    let auth;
    try { auth = this.candidate(); } catch (e) { sg.result = { ok: false, text: messageOf(e) }; cx.notify(); return; }
    cx.spawn(async (cx) => {
      try {
        const password = this.form.password.value();
        const k = { container: conn.id, user: auth.user };
        if (conn.remembered && conn.auth.manual && (conn.auth.user !== auth.user || !this.remember)) await this.forgetSignin(conn);
        if (this.remember && this.keyring.available) {
          if (auth.password) await keyringStore(k, password, this.secretDir);
          await writeSignins((list) => [...list.filter((x) => x.container !== conn.id),
            { container: conn.id, host: auth.host, port: auth.port, user: auth.user, database: auth.database, password: Boolean(auth.password) }]);
          conn.remembered = true;
        }
        conn.secret = auth.password ? { dir: this.secretDir, password, keyring: conn.remembered ? k : null } : null;
        conn.autoAuth ??= conn.auth;
        conn.auth = auth;
        this.form.password.set_value("");
        this.signin = null;
        this.open[conn.id] = { expanded: true, dbs: {} };
        if (conn.running) this.loadDatabases(conn, cx);
      } catch (e) {
        sg.result = { ok: false, text: messageOf(e) };
      }
      cx.notify();
    });
  }

  automaticSignin(cx) {
    const conn = this.conn(this.signin?.connId);
    if (!conn?.autoAuth) return;
    conn.auth = conn.autoAuth;
    delete conn.autoAuth;
    delete conn.secret;
    if (conn.remembered) this.forgetSignin(conn);
    this.signin = null;
    this.open[conn.id] = { expanded: true, dbs: {} };
    if (conn.running) this.loadDatabases(conn, cx);
    cx.notify();
  }

  // Takes a remembered sign-in out of the keyring and the sign-ins file.
  async forgetSignin(conn) {
    const saved = (await readSignins()).find((x) => x.container === conn.id);
    if (saved) await keyringClear({ container: conn.id, user: saved.user });
    await writeSignins((list) => list.filter((x) => x.container !== conn.id)).catch(() => {});
    conn.remembered = false;
  }

  // The typed passwords leave with the tab: memory is dropped, and the private folder goes (it holds a
  // file only for the moment a command starts).
  async close() {
    for (const conn of this.conns ?? []) delete conn.secret;
    await exec("rm", ["-rf", this.secretDir]).catch(() => {});
  }

  // "Remember": only with a system keyring. Without one, say what to install; nothing is saved then.
  rememberRow(t) {
    const kr = this.keyring;
    const on = this.remember && kr.available;
    const toggle = h_flex().id("dbx-remember").gap(8).items_center().px(6).h(28).rounded(6)
      .when(kr.available, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.remember = !this.remember; cx.notify(); }))
      .child(div().w(28).h(16).rounded(8).p(2).flex().bg(on ? t.accent : t.border).when(on, (e) => e.justify_end())
        .child(div().w(12).h(12).rounded(6).bg(t.background)))
      .child(div().text_size(12).text_color(kr.available ? t.foreground : t.dim).child("Remember in the system keyring"));
    const hint = kr.available
      ? (on ? "The password goes to your keyring (GNOME Keyring or KWallet); host, port, user and database go to a file without it." : "Off: the sign-in is forgotten when the tab closes.")
      : kr.mac
        ? "Remembering sign-ins is not available on macOS yet. The sign-in is forgotten when the tab closes."
        : "To remember sign-ins, install secret-tool: sudo apt install libsecret-tools (Fedora: sudo dnf install libsecret, Arch: sudo pacman -S libsecret), then open a new tab. Until then, the sign-in works and is forgotten when the tab closes.";
    return v_flex().gap(4).child(toggle).child(div().max_w(560).pl(6).text_size(11).text_color(kr.available ? t.dim : t.ansi3).child(hint));
  }

  signinView(t) {
    const sg = this.signin;
    const conn = this.conn(sg.connId);
    const field = (label, key, hint) => v_flex().gap(4)
      .child(h_flex().gap(8).items_baseline().child(div().text_size(11).text_color(t.muted).child(label)).when(Boolean(hint), (e) => e.child(div().text_size(10).text_color(t.dim).child(hint))))
      .child(this.inputBox(`f-${key}`, this.form[key], t, 360));
    const button = (id, label, onClick, primary = false) => div().id(id).h(28).px(12).flex().items_center().rounded(6).text_size(12)
      .border_1().border_color(primary ? t.accent : t.border).bg(primary ? t.accent : t.background)
      .text_color(primary ? t.accent_foreground : t.foreground).cursor_pointer().hover((s) => s.bg(primary ? t.accent : t.hover))
      .on_click((_e, cx) => onClick(cx)).child(label);
    const r = sg.result;
    return v_flex().id("dbx-signin").flex_1().min_w(0).h_full().overflow_y_scrollbar().p(28).gap(18)
      .child(v_flex().gap(6)
        .child(div().text_size(16).font_semibold().child(`Sign in to ${conn.id}`))
        .child(div().text_size(12).text_color(t.muted).child("Use this when the automatic sign-in does not work, or to connect as another user.")))
      .child(v_flex().gap(12)
        .child(field("Host", "host", "seen from inside the container; empty means its own server"))
        .child(field("Port", "port", conn.engine === "mysql" ? "empty means 3306" : "empty means 5432"))
        .child(field("User", "user"))
        .child(field("Password", "password", "Enter tests the connection"))
        .child(field("Database", "database", "optional")))
      .child(this.rememberRow(t))
      .child(h_flex().gap(8)
        .child(button("dbx-test", sg.testing ? "Testing…" : "Test connection", (cx) => this.testSignin(cx)))
        .child(button("dbx-use", "Use this sign-in", (cx) => this.useSignin(cx), true))
        .when(Boolean(conn.autoAuth), (e) => e.child(button("dbx-auto", "Back to automatic sign-in", (cx) => this.automaticSignin(cx))))
        .child(button("dbx-cancel", "Cancel", (cx) => { this.signin = null; cx.notify(); })))
      .when(Boolean(r), (e) => e.child(div().text_size(12).text_color(r.ok ? t.done : t.ansi1).child(r.text)))
      .child(div().text_size(11).text_color(t.dim).max_w(560).child("Unless it is remembered in the keyring, the password stays only in this tab's memory and is forgotten when the tab closes. For each query it passes through a private file that is deleted the moment it is read. It never appears in a command line. Sessions stay read-only unless you allow changes."));
  }

  activeGrid() { return this.tab === "data" ? this.data.grid : this.tab === "sql" ? this.sql.grid : null; }

  clickTree(key, cx) {
    const row = this.listIndex.get(key);
    if (!row) return;
    if (row.kind === "conn") this.toggleConn(row.conn, cx);
    else if (row.kind === "db") this.toggleDb(row.conn, row.db, cx);
    else if (row.kind === "table") this.openTable({ connId: row.conn.id, db: row.db, table: row.table }, cx);
    else if (row.kind === "start") this.startContainer(row.conn, cx);
    else if (row.kind === "confirm") this.confirmProduction(row.conn, cx);
    else if (row.kind === "signin") this.openSignin(row.conn, cx);
    else if (row.kind === "forget") this.forgetSqlite(row.conn, cx);
  }

  copy(text, cx) {
    cx.write_to_clipboard(text ?? "NULL");
    notify({ title: "Copied", level: "success", timeout: 1000 });
  }

  // ---------------------------------------------------------------- view parts

  inputBox(id, state, t, width) {
    const focused = this.typing[id];
    const box = div().id(`dbx-${id}`).h(28).px(8).flex().items_center().rounded(6).border_1().border_color(focused ? t.accent : t.border).bg(t.background).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(state).h_full().w_full().text_size(12).text_color(t.foreground));
    return width ? box.w(width).flex_none() : box.flex_1().min_w(0);
  }

  iconButton(id, label, tooltip, t, onClick, { active = false, danger = false } = {}) {
    return div().id(id).h(26).px(10).flex_none().flex().items_center().justify_center().rounded(6).text_size(12)
      .border_1().border_color(active ? (danger ? t.ansi1 : t.accent) : t.border)
      .bg(active ? (danger ? t.ansi1 : t.accent) : t.background)
      .text_color(active ? t.accent_foreground : t.foreground)
      .cursor_pointer().hover((s) => s.bg(active ? (danger ? t.ansi1 : t.accent) : t.hover))
      .tooltip(tooltip).on_click((_e, cx) => onClick(cx)).child(label);
  }

  engineBadge(conn, t) {
    const label = conn.engine === "pg" ? "pg" : conn.engine === "sqlite" ? "sqlite" : /maria/i.test(conn.image) ? "maria" : "mysql";
    return div().flex_none().px(5).rounded(3).text_size(9).border_1().border_color(t.border).text_color(t.muted).child(label);
  }

  treeRow(row, t) {
    const base = h_flex().id(row.key).w_full().h(ROW_H).flex_none().pr(8).gap(6).items_center().rounded(5).text_size(12);
    const chevron = (open) => div().w(10).flex_none().text_size(10).text_color(t.dim).child(open ? "▾" : "▸");
    const sel = this.sel;
    if (row.kind === "section") {
      return base.pl(8).pt(8).border_t(1).border_color(t.border).rounded(0)
        .child(div().flex_none().text_size(10.5).font_semibold().text_color(t.muted).child(row.text.toUpperCase()));
    }
    if (row.kind === "project") {
      const color = row.pinned ? t.accent : t.dim;
      return base.pl(8).pt(4).tooltip(row.pinned ? "The project you work in" : "")
        .child(div().flex_none().text_size(10).font_semibold().text_color(color).child(row.project.toUpperCase()))
        .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(color).child(L.shortFolder(row.folder)))
        .when(Boolean(row.pinned), (e) => e.child(div().flex_none().px(5).rounded(3).text_size(9).border_1().border_color(t.accent).text_color(t.accent).child("this project")));
    }
    if (row.kind === "note" || row.kind === "start" || row.kind === "confirm" || row.kind === "signin" || row.kind === "forget") {
      const color = row.kind === "start" || row.tone === "accent" ? t.accent : row.kind === "confirm" ? t.ansi1 : row.tone === "error" ? t.ansi1 : t.dim;
      return base.pl(14 + row.depth * 14).text_size(11).text_color(color).tooltip(row.text)
        .when(row.kind === "start" || row.kind === "confirm" || row.kind === "signin" || row.kind === "forget", (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)))
        .child(div().min_w(0).truncate().child(row.text));
    }
    if (row.kind === "conn") {
      const c = row.conn;
      return base.pl(8).cursor_pointer().hover((s) => s.bg(t.hover))
        .when(Boolean(row.pinned), (e) => e.pl(6).border_l(2).border_color(t.accent).rounded_l(0))
        .when(sel?.connId === c.id && !sel?.db, (e) => e.bg(t.selected))
        .child(chevron(row.expanded))
        .child(div().w(7).h(7).flex_none().rounded(4).bg(c.running ? t.done : t.dim))
        .tooltip(c.engine === "sqlite" ? `${c.image} · SQLite file, read-only until you allow changes`
          : `${c.image} · reads as ${L.signedInAs(c)}${c.auth.read ? `, changes as ${c.auth.user}` : ""}${c.production ? " · looks like production" : ""}`)
        .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(c.running ? t.foreground : t.muted).child(c.name ?? c.id))
        .when(Boolean(c.production), (e) => e.child(div().flex_none().px(5).rounded(3).text_size(9).bg(t.ansi1).text_color(t.accent_foreground).child("prod")))
        .child(this.engineBadge(c, t));
    }
    if (row.kind === "db") {
      const active = sel?.connId === row.conn.id && sel?.db === row.db && !sel?.table;
      return base.pl(22).cursor_pointer().hover((s) => s.bg(t.hover)).when(active, (e) => e.bg(t.selected))
        .child(chevron(row.expanded))
        .child(div().flex_1().min_w(0).truncate().text_color(row.system ? t.muted : t.foreground).child(row.db))
        .when(row.count !== null, (e) => e.child(div().flex_none().text_size(10).text_color(t.dim).child(String(row.count))));
    }
    const tb = row.table;
    const active = sel?.connId === row.conn.id && sel?.db === row.db && sel?.table?.name === tb.name && sel?.table?.schema === tb.schema;
    return base.pl(44).cursor_pointer().hover((s) => s.bg(t.hover)).when(active, (e) => e.bg(t.selected))
      .child(div().flex_1().min_w(0).truncate().child(L.tableLabel(row.conn.engine, tb)))
      .when(tb.kind !== "table", (e) => e.child(div().flex_none().text_size(9).text_color(t.dim).child(tb.kind)))
      .when(Boolean(tb.partitions), (e) => e.child(div().flex_none().text_size(9).text_color(t.dim).tooltip(`${tb.partitions} partitions, shown as one table`).child(`${tb.partitions} parts`)))
      .when(tb.estRows !== null && tb.kind === "table" && !tb.partitions, (e) => e.child(div().flex_none().text_size(10).text_color(t.dim).child(L.formatCount(tb.estRows))));
  }

  sidebar(t, spinning) {
    const rows = L.treeRows(this.conns, this.open, this.filter, this.showSystem, { pinned: this.scope?.project ?? null });
    // A stopped container gets a row that starts it.
    const withStart = [];
    for (const row of rows) {
      withStart.push(row);
      if (row.kind === "conn" && row.expanded && row.conn.running && row.conn.engine !== "sqlite" && !(row.conn.production && !row.conn.confirmed)) {
        const cs = this.open[row.conn.id];
        const refused = cs?.error && L.isAuthError(cs.error);
        withStart.push({
          kind: "signin", key: `g/${row.conn.id}`, depth: 1, conn: row.conn, tone: refused ? "error" : row.conn.auth.manual ? "accent" : "dim",
          text: refused ? "Sign-in refused. Click to enter user and password." : row.conn.auth.manual ? `Signed in as ${row.conn.auth.user}${row.conn.remembered ? " (remembered)" : ""}. Click to change.` : "Sign in as another user…",
        });
      }
      if (row.kind === "conn" && row.expanded && row.conn.engine === "sqlite" && this.droppedSqlite?.includes(row.conn.path)) {
        withStart.push({ kind: "forget", key: `f/${row.conn.id}`, depth: 1, conn: row.conn, text: "Dropped on the sidebar. Click to remove it from the list." });
      }
      if (row.kind === "conn" && row.expanded && row.conn.production && !row.conn.confirmed) {
        withStart.push({ kind: "confirm", key: `p/${row.conn.id}`, depth: 1, text: "Looks like production. Click to connect (read-only).", conn: row.conn });
        continue;
      }
      if (row.kind === "conn" && row.expanded && !row.conn.running) {
        const cs = this.open[row.conn.id];
        withStart.push(cs?.loading
          ? { kind: "note", key: `s/${row.conn.id}`, depth: 1, text: "Starting…" }
          : { kind: "start", key: `s/${row.conn.id}`, depth: 1, text: `Stopped. Click to start it (docker start).`, conn: row.conn });
      }
    }
    this.listIndex = new Map(withStart.map((r) => [r.key, r]));
    const icon = svg("mods/db-explorer/refresh.svg").size(14).flex_none().text_color(t.muted);
    return v_flex().w(SIDEBAR_W).flex_none().h_full().min_h(0).bg(t.chrome).border_r(1).border_color(t.border)
      .on_drop((event, cx) => this.dropSqlite(event.paths, cx))
      .child(h_flex().h(42).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("DB Explorer"))
        .child(div().text_size(11).text_color(t.dim).tooltip("Containers that run, of all database containers")
          .child(`${this.conns.filter((c) => c.running && c.engine !== "sqlite").length}/${this.conns.filter((c) => c.engine !== "sqlite").length} running`))
        .child(div().flex_1())
        .child(div().id("dbx-system").h(22).px(6).flex().items_center().rounded(5).text_size(10).cursor_pointer()
          .text_color(this.showSystem ? t.foreground : t.dim).hover((s) => s.bg(t.hover))
          .tooltip(this.showSystem ? "Hide system databases" : "Show system databases")
          .on_click((_e, cx) => { this.showSystem = !this.showSystem; store.set("showSystem", this.showSystem); cx.notify(); })
          .child("sys"))
        .child(div().id("dbx-refresh").w(24).h(24).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip("Load again").on_click((_e, cx) => this.refresh(cx))
          .child(spinning ? icon.spin(900) : icon)))
      .when(Boolean(this.target?.remote), (e) => e.child(this.targetBanner(t)))
      .when(Boolean(this.update), (e) => e.child(this.updateBanner(t)))
      .when(Boolean(this.scope?.none) && !this.scope?.hidden, (e) => e.child(this.scopeBanner(t)))
      .child(h_flex().flex_none().px(8).py(6).border_b(1).border_color(t.border).child(this.inputBox("filter", this.filterInput, t)))
      .when(Boolean(this.connsError), (e) => e.child(div().flex_none().p(12).text_size(11).text_color(t.ansi1).child(this.connsError)))
      .when(Boolean(this.sqliteError), (e) => e.child(div().flex_none().px(12).py(6).text_size(11).text_color(t.ansi1).child(this.sqliteError)))
      .when(!this.connsError && this.discovering && !this.conns.length, (e) => e.child(div().flex_none().p(12).text_size(11).text_color(t.dim).child("Looking for database containers and SQLite files…")))
      .child(div().flex_1().min_h(0).relative().px(6).py(4)
        .child(v_virtual_list("dbx-tree", withStart.length, ROW_H, (i) => withStart[i]?.key ?? String(i),
          (range) => withStart.slice(range.start, range.end).map((row) => this.treeRow(row, t))).size_full()
          .on_item_click((key, cx) => this.clickTree(key, cx)))
        .child(Scrollbar.vertical("dbx-tree").absolute().inset_0()));
  }

  // No database container belongs to the project you work in: say so, once, so the full list is no surprise.
  scopeBanner(t) {
    const s = this.scope;
    return h_flex().flex_none().gap(6).px(12).py(8).items_start().bg(t.raised).border_b(1).border_color(t.border).text_size(11)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().font_semibold().child("No database for this project"))
        .child(div().text_color(t.muted).child(s.place
          ? `No database container belongs to ${s.place}. All databases show.`
          : "This space has no project folder. All databases show.")))
      .child(div().id("dbx-scope-close").flex_none().px(6).rounded(5).text_color(t.muted).cursor_pointer().hover((x) => x.bg(t.hover))
        .tooltip("Hide this message").on_click((_e, cx) => { this.scope = { ...s, hidden: true }; cx.notify(); }).child("✕"));
  }

  // A newer release is on GitHub: what it is, and a way to install it, read about it, or hush.
  updateBanner(t) {
    const u = this.update;
    const link = (id, label, tooltip, onClick, solid = false) => div().id(id).flex_none().px(8).h(22).flex().items_center().rounded(5).text_size(11)
      .when(solid, (e) => e.bg(t.accent).text_color(t.accent_foreground).font_semibold())
      .when(!solid, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover)))
      .cursor_pointer().tooltip(tooltip).on_click((_e, cx) => onClick(cx)).child(label);
    const hide = (cx, fn) => { this.update = null; cx.notify(); cx.spawn(async () => { await fn(); }); };
    const body = u.done
      ? `Version ${u.latest} is installed. Open a new tab to use it.`
      : u.busy ? `Installing version ${u.latest}…`
        : u.kind === "link" ? `Version ${u.latest} is available (you have ${u.current}). This mod is a link to a folder: run "git pull" in ${u.target}.`
          : `Version ${u.latest} is available. You have ${u.current}.`;
    return v_flex().flex_none().gap(6).px(12).py(8).bg(t.raised).border_b(1).border_color(t.border).text_size(11)
      .child(div().font_semibold().child(u.done ? "DB Explorer is up to date" : "A new version of DB Explorer"))
      .child(div().text_color(t.muted).child(body))
      .when(Boolean(u.error), (e) => e.child(div().text_color(t.ansi1).child(u.error)))
      .when(!u.busy, (e) => e.child(h_flex().gap(4).flex_wrap()
        .when(Boolean(u.done), (e) => e
          .child(link("dbx-up-open", "Open a new tab", "Open DB Explorer again, with the new version", (cx) => { run("tab.new", { mod: "db-explorer", name: "DB Explorer" }); this.update = null; cx.notify(); }, true)))
        .when(!u.done && u.kind !== "link", (e) => e
          .child(link("dbx-up-install", "Update", `Download release ${u.latest} from GitHub and install it in place of ${u.current}`, (cx) => this.installUpdate(cx), true)))
        .when(!u.done, (e) => e
          .child(link("dbx-up-notes", "What's new", u.notes, () => { openLink(u.notes); }))
          .child(link("dbx-up-skip", "Not now", `Say nothing until a version newer than ${u.latest}`, (cx) => hide(cx, () => skipVersion(u.latest))))
          .child(link("dbx-up-off", "Stop checking", "No more checks for new versions. Delete data/db-explorer/updates.json to check again.", (cx) => hide(cx, stopChecking))))));
  }

  installUpdate(cx) {
    const u = this.update;
    if (!u || u.busy) return;
    u.busy = true;
    u.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await installVersion(u.latest);
        u.done = true;
        notify({ title: `DB Explorer ${u.latest} installed`, body: "Open a new DB Explorer tab to use it.", level: "success", timeout: 8000 });
      } catch (e) {
        u.error = `The update failed, nothing changed: ${messageOf(e)}`;
      }
      u.busy = false;
      cx.notify();
    });
  }

  // Docker talks to another machine: say so plainly, and ask before the first query.
  targetBanner(t) {
    const tg = this.target;
    const link = (id, label, onClick) => div().id(id).flex_none().px(8).h(22).flex().items_center().rounded(5).text_size(11).font_semibold()
      .bg(t.background).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)).child(label);
    return v_flex().flex_none().gap(6).px(12).py(8).bg(t.ansi1).text_color(t.accent_foreground).text_size(11)
      .child(div().font_semibold().child(`Docker talks to "${tg.name}", not to this computer`))
      .child(div().truncate().tooltip(tg.host).child(tg.host))
      .child(div().child(tg.allowed ? "Allowed. Queries run on that machine." : "The containers below are on that machine. Nothing runs until you allow it."))
      .child(h_flex().gap(6).child(tg.allowed ? link("dbx-forget", "Forget", (cx) => this.forgetTarget(cx)) : link("dbx-allow", "Allow this connection", (cx) => this.allowTarget(cx))));
  }

  // The result grid scrolls itself on both axes: a list that scrolls inside a sideways scroll area
  // takes the sideways wheel for itself. It draws only the rows and columns in view.
  grid(id, grid, t, emptyText) {
    const mono = settings().font_family ?? "JetBrains Mono";
    if (!grid.header.length) return v_flex().flex_1().min_h(0).items_center().justify_center().text_color(t.dim).text_size(12).child(emptyText);
    const zoom = settings().zoom || 1;
    const rows = grid.rows;
    const widths = grid.widths;
    const content = { w: widths.reduce((a, b) => a + b, 0), h: rows.length * GRID_ROW_H };
    const area = grid.area ?? { w: 800, h: 400 }; // the grid, in script px, from its last layout
    const wide = content.w > area.w - NUM_W;
    const view = { w: Math.max(0, area.w - NUM_W), h: Math.max(0, area.h - GRID_HEAD_H - (wide ? BAR_W : 0)) };
    const tall = content.h > view.h;
    grid.sx = L.clampScroll(grid.sx ?? 0, content.w, view.w);
    grid.sy = L.clampScroll(grid.sy ?? 0, content.h, view.h);
    const rowRange = L.visibleRange(grid.sy, view.h, GRID_ROW_H, rows.length);
    const colRange = L.visibleRange(grid.sx, view.w, widths, widths.length);
    let left = 0;
    for (let i = 0; i < colRange.first; i++) left += widths[i];
    const cols = [];
    for (let i = colRange.first; i < colRange.end; i++) cols.push(i);
    const scrollTo = (sx, sy, cx) => {
      const x = L.clampScroll(sx, content.w, view.w);
      const y = L.clampScroll(sy, content.h, view.h);
      if (x === grid.sx && y === grid.sy) return false;
      grid.sx = x;
      grid.sy = y;
      cx.notify();
      return true;
    };
    // The cells of one line, moved sideways by the scroll; the # column stays.
    const line = (cells) => div().flex_1().min_w(0).h_full().relative().overflow_hidden()
      .child(h_flex().absolute().top(0).h_full().left(left - grid.sx).children(cells));
    const header = h_flex().h(GRID_HEAD_H).flex_none().bg(t.raised).border_b(1).border_color(t.border)
      .child(div().w(NUM_W).flex_none().h_full().flex().items_center().justify_end().pr(8).text_color(t.dim).child("#"))
      .child(line(cols.map((i) => div().w(widths[i]).flex_none().h_full().flex().items_center().px(8)
        .font_semibold().text_color(t.muted).child(div().truncate().child(grid.header[i])))));
    const body = [];
    for (let r = rowRange.first; r < rowRange.end; r++) {
      const row = rows[r];
      const picked = grid.selected === r;
      body.push(h_flex().id(`${id}-${r}`).absolute().left(0).right(0).top(r * GRID_ROW_H - grid.sy).h(GRID_ROW_H)
        .border_b(1).border_color(t.border).cursor_pointer()
        .bg(picked ? t.selected : r % 2 ? t.surface : t.background).hover((s) => s.bg(picked ? t.selected : t.hover))
        .on_click((_e, cx) => { if (grid.bar?.moved) return; grid.selected = grid.selected === r ? null : r; cx.notify(); })
        .child(div().w(NUM_W).flex_none().h_full().flex().items_center().justify_end().pr(8).text_color(t.dim).child(String(r + 1)))
        .child(line(cols.map((i) => {
          const text = L.cellText(row[i]);
          return div().w(widths[i] ?? 100).flex_none().h_full().flex().items_center().px(8)
            .child(div().truncate().text_color(text === null ? t.dim : t.foreground).child(text ?? "NULL"));
        }))));
    }
    // A scroll bar that always shows when the content does not fit. Drag the thumb, or click the track.
    const bar = (axis) => {
      const x = axis === "x";
      const track = x ? view.w : view.h;
      const th = L.thumbOf(x ? grid.sx : grid.sy, x ? content.w : content.h, track, track);
      const dragging = grid.bar?.axis === axis;
      const thumb = div().id(`${id}-thumb-${axis}`).absolute().rounded(4).bg(dragging ? t.muted : t.dim).hover((s) => s.bg(t.muted))
        .when(x, (e) => e.left(th.start).w(th.size).top(2).bottom(2))
        .when(!x, (e) => e.top(th.start).h(th.size).left(2).right(2))
        .on_mouse_down("left", (e, cx) => {
          grid.bar = { axis, at: x ? e.position.x / zoom : e.position.y / zoom, from: x ? grid.sx : grid.sy, scale: (x ? content.w - view.w : content.h - view.h) / Math.max(1, track - th.size), moved: false };
          cx.stop_propagation();
          cx.notify();
        });
      return div().id(`${id}-bar-${axis}`).absolute().bg(t.surface)
        .when(x, (e) => e.left(NUM_W).right(0).bottom(0).h(BAR_W).border_t(1).border_color(t.border))
        .when(!x, (e) => e.right(0).top(GRID_HEAD_H).w(BAR_W).bottom(wide ? BAR_W : 0).border_l(1).border_color(t.border))
        .on_mouse_down("left", (e, cx) => {
          // A click beside the thumb moves one view.
          if (!e.local_position) return;
          const at = (x ? e.local_position.x : e.local_position.y) / zoom;
          const page = (x ? view.w : view.h) * 0.9;
          const before = at < th.start;
          if (x) scrollTo(grid.sx + (before ? -page : page), grid.sy, cx);
          else scrollTo(grid.sx, grid.sy + (before ? -page : page), cx);
          cx.stop_propagation();
        })
        .child(thumb);
    };
    const table = div().id(`${id}-area`).flex_1().min_w(0).h_full().min_h(0).relative().overflow_hidden().font_family(mono).text_size(11)
      .on_size_change((size, cx) => {
        const next = { w: size.width / zoom, h: size.height / zoom };
        if (grid.area && Math.abs(grid.area.w - next.w) < 0.5 && Math.abs(grid.area.h - next.h) < 0.5) return;
        grid.area = next;
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => {
        let dx = e.delta?.x ?? 0;
        let dy = e.delta?.y ?? 0;
        if (e.modifiers?.shift && !dx) { dx = dy; dy = 0; }
        scrollTo(grid.sx - dx, grid.sy - dy, cx);
        cx.stop_propagation();
      })
      .on_mouse_move((e, cx) => {
        const b = grid.bar;
        if (!b) return;
        if (e.pressed_button !== "left") { grid.bar = null; cx.notify(); return; }
        const at = b.axis === "x" ? e.position.x / zoom : e.position.y / zoom;
        const to = b.from + (at - b.at) * b.scale;
        b.moved = true;
        if (b.axis === "x") scrollTo(to, grid.sy, cx);
        else scrollTo(grid.sx, to, cx);
      })
      .on_mouse_up("left", (_e, cx) => { if (grid.bar) { grid.bar = null; cx.notify(); } })
      .child(v_flex().size_full()
        .child(header)
        .child(div().flex_1().min_h(0).relative().overflow_hidden().children(body)))
      .when(wide, (e) => e.child(bar("x")))
      .when(tall, (e) => e.child(bar("y")));
    return h_flex().flex_1().min_h(0).min_w(0).child(table).when(grid.selected !== null && rows[grid.selected], (e) => e.child(this.inspector(grid, t)));
  }

  inspector(grid, t) {
    const row = grid.rows[grid.selected];
    return v_flex().id("dbx-inspector").w(INSPECTOR_W).flex_none().h_full().min_h(0).border_l(1).border_color(t.border).bg(t.surface)
      .child(h_flex().h(32).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_size(12).child(`Row ${grid.selected + 1}`))
        .child(div().flex_1())
        .child(this.iconButton("dbx-copy-row", "Copy row", "Copy as tab-separated values", t, (cx) => this.copy(row.map((v) => v ?? "NULL").join("\t"), cx)))
        .child(div().id("dbx-close-inspector").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip("Close (Esc)").on_click((_e, cx) => { grid.selected = null; cx.notify(); }).child("×")))
      .child(v_flex().id("dbx-inspector-body").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(6)
        .children(grid.header.map((name, i) => {
          const value = row[i];
          return v_flex().id(`dbx-field-${i}`).gap(2).p(6).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
            .tooltip("Click to copy").on_click((_e, cx) => this.copy(value, cx))
            .child(div().text_size(10).text_color(t.dim).child(name))
            .child(div().text_size(12).font_family(settings().font_family ?? "JetBrains Mono")
              .text_color(value === null ? t.dim : t.foreground).child(value === null ? "NULL" : value.length > 2000 ? `${value.slice(0, 2000)}…` : value || " "));
        })));
  }

  tabs(t) {
    const tab = (id, label, enabled) => div().id(`dbx-tab-${id}`).h_full().px(12).flex().items_center().text_size(12)
      .border_b(2).border_color(this.tab === id ? t.accent : t.chrome)
      .text_color(!enabled ? t.dim : this.tab === id ? t.foreground : t.muted)
      .when(this.tab === id, (e) => e.font_semibold())
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.showTab(id, cx)))
      .when(!enabled, (e) => e.tooltip("Pick a table first"))
      .child(label);
    const hasTable = Boolean(this.sel?.table);
    return h_flex().h(34).flex_none().px(6).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(tab("data", "Data", hasTable))
      .child(tab("structure", "Structure", hasTable))
      .child(tab("sql", "SQL", true))
      .child(tab("diagram", "Diagram", true));
  }

  header(t) {
    const conn = this.conn(this.sel.connId);
    const tb = this.sel.table;
    const parts = [conn.project, conn.name ?? conn.id, conn.engine === "sqlite" ? null : this.sel.db].filter(Boolean);
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_color(t.dim).text_size(12).child(parts.join("  ›  ")))
      .when(Boolean(tb), (e) => e.child(div().text_color(t.dim).child("›")).child(div().min_w(0).truncate().font_semibold().child(L.tableLabel(conn.engine, tb))))
      .child(div().flex_1())
      .when(Boolean(tb), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim)
        .child([tb.partitions ? `${tb.partitions} partitions` : "", tb.estRows != null ? `≈ ${L.formatCount(tb.estRows)} rows` : "", tb.bytes ? L.formatBytes(tb.bytes) : ""].filter(Boolean).join(" · "))));
  }

  dataView(t) {
    const d = this.data;
    const n = d.grid.rows.length;
    const label = d.loading || this.struct.loading ? "Loading…" : d.error ? "" : n === 0 ? (d.search ? "no matches" : "no rows")
      : n >= L.ROW_LIMIT ? `first ${L.ROW_LIMIT} ${d.search ? "matches" : "rows"}` : `${n} ${d.search ? "match" : "row"}${n === 1 ? "" : d.search ? "es" : "s"}`;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(42).flex_none().px(10).gap(10).items_center().border_b(1).border_color(t.border)
        .child(this.inputBox("search", this.searchInput, t, 320))
        .child(div().flex_none().text_size(11).text_color(t.muted).child(label))
        .child(div().flex_1())
        .child(this.iconButton("dbx-to-sql", "Query in SQL", "Open a SELECT for this table in the SQL tab", t, (cx) => this.queryTable(cx))))
      .when(Boolean(d.error || this.struct.error), (e) => e.child(this.errorBar(d.error || this.struct.error, t)))
      .child(this.grid("dbx-data", d.grid, t, d.loading || this.struct.loading ? "Loading…" : "No columns"));
  }

  errorBar(text, t) {
    return div().flex_none().px(14).py(8).border_b(1).border_color(t.border).text_size(12).text_color(t.ansi1).child(text);
  }

  structureView(t) {
    const s = this.struct;
    const mono = settings().font_family ?? "JetBrains Mono";
    const th = (w, label) => div().w(w).flex_none().px(8).text_size(10).text_color(t.dim).child(label);
    const td = (w, text, color) => div().w(w).flex_none().px(8).truncate().text_color(color ?? t.foreground).child(text ?? "");
    const section = (title, count) => h_flex().flex_none().gap(8).items_center().pt(14).pb(6).px(8)
      .child(div().font_semibold().text_size(12).child(title)).child(div().text_size(11).text_color(t.dim).child(String(count)));
    const pill = (text, color) => div().flex_none().px(4).rounded(3).text_size(9).bg(color).text_color(t.accent_foreground).child(text);
    const conn = this.conn(this.sel.connId);
    return v_flex().id("dbx-structure").flex_1().min_h(0).overflow_y_scrollbar().px(10).pb(16).text_size(12)
      .when(Boolean(s.error), (e) => e.child(this.errorBar(s.error, t)))
      .when(s.loading, (e) => e.child(div().p(12).text_color(t.dim).child("Loading…")))
      .child(section("Columns", s.columns.length))
      .child(h_flex().h(22).flex_none().items_center().border_b(1).border_color(t.border)
        .child(th(240, "NAME")).child(th(200, "TYPE")).child(th(60, "NULL")).child(th(180, "DEFAULT")).child(th(120, "EXTRA")).child(div().flex_1().px(8).text_size(10).text_color(t.dim).child("COMMENT")))
      .children(s.columns.map((c) => h_flex().min_h(24).py(4).flex_none().items_start().border_b(1).border_color(t.border).font_family(mono).text_size(11)
        .child(h_flex().w(240).flex_none().px(8).gap(6).items_center().child(div().min_w(0).truncate().child(c.name))
          .when(c.key === "PRI", (e) => e.child(pill("PK", t.accent)))
          .when(c.key === "UNI", (e) => e.child(pill("UNI", t.ansi4)))
          .when(s.fks.some((f) => f.fromColumn === c.name), (e) => e.child(pill("FK", t.ansi5))))
        .child(td(200, c.type, t.muted)).child(td(60, c.nullable ? "yes" : "no", t.muted))
        .child(td(180, c.default ?? "", t.dim)).child(td(120, c.extra, t.dim))
        // The comment wraps, so all of it shows; the row grows for it.
        .child(div().flex_1().min_w(0).px(8).whitespace_normal().text_color(t.dim).child(c.comment ?? ""))))
      .child(section("Indexes", s.indexes.length))
      .children(s.indexes.map((x) => h_flex().h(24).flex_none().items_center().border_b(1).border_color(t.border).font_family(mono).text_size(11)
        .child(td(340, x.name)).child(td(80, x.kind, t.muted)).child(div().flex_1().min_w(0).px(8).truncate().text_color(t.muted).child(x.columns))))
      .child(section("Foreign keys", s.fks.length))
      .children(s.fks.map((f, i) => {
        const target = this.open[conn.id]?.dbs?.[this.sel.db]?.tables?.find((x) => x.name === f.toTable && (!f.toSchema || x.schema === f.toSchema));
        return h_flex().id(`dbx-fk-${i}`).h(24).flex_none().items_center().border_b(1).border_color(t.border).font_family(mono).text_size(11)
          .child(td(240, f.fromColumn)).child(div().w(30).flex_none().text_color(t.dim).child("→"))
          .child(div().px(8).truncate().text_color(target ? t.accent : t.muted).child(`${f.toSchema && f.toSchema !== "public" ? `${f.toSchema}.` : ""}${f.toTable}.${f.toColumn}`)
            .when(Boolean(target), (e) => e.cursor_pointer().hover((st) => st.underline()).tooltip("Open this table")
              .on_click((_e, cx) => this.openTable({ connId: conn.id, db: this.sel.db, table: target }, cx))))
          .child(div().flex_1().min_w(0).px(8).truncate().text_color(t.dim).child(f.name));
      }));
  }

  sqlView(t) {
    const q = this.sql;
    const writes = q.allowWrites;
    const height = Math.max(140, Math.min(320, Math.round((this.size?.height ?? 700) * 0.32)));
    return v_flex().flex_1().min_h(0)
      .child(div().h(height).flex_none().border_b(1).border_color(this.typing.editor ? t.accent : t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Editor.new(this.editor).size_full()))
      .child(h_flex().h(40).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border)
        .child(this.iconButton("dbx-run", q.loading ? "Running…" : "Run  ⌃↵", "Run the selection, or the statement under the cursor", t, (cx) => this.runQuery(cx), { active: true }))
        .child(h_flex().id("dbx-writes").gap(6).items_center().cursor_pointer().px(6).h(26).rounded(6).hover((s) => s.bg(t.hover))
          .tooltip(writes ? "Statements can change the database" : "Only statements that read run")
          .on_click((_e, cx) => { this.sql.allowWrites = !this.sql.allowWrites; this.sql.error = null; cx.notify(); })
          .child(div().w(28).h(16).rounded(8).p(2).flex().bg(writes ? t.ansi1 : t.border).when(writes, (e) => e.justify_end())
            .child(div().w(12).h(12).rounded(6).bg(t.background)))
          .child(div().text_size(12).text_color(writes ? t.ansi1 : t.muted).child(writes ? "Changes allowed" : "Allow changes")))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.muted).child(q.info)))
      .when(writes, (e) => e.child(div().flex_none().px(14).py(4).bg(t.ansi1).text_color(t.accent_foreground).text_size(11)
        .child(`Changes are allowed on ${this.conn(this.sel.connId)?.engine === "sqlite" ? this.conn(this.sel.connId).image : `${this.sel.connId} / ${this.sel.db}`}. Statements run for real.`)))
      .when(Boolean(q.error), (e) => e.child(this.errorBar(q.error, t)))
      .child(this.grid("dbx-sql", q.grid, t, q.loading ? "Running…" : q.info ? q.info : "Results appear here."));
  }

  welcome(t) {
    const containers = this.conns.filter((c) => c.engine !== "sqlite");
    const running = containers.filter((c) => c.running).length;
    const files = this.conns.length - containers.length;
    const found = [
      containers.length ? `${containers.length} database container${containers.length === 1 ? "" : "s"} found, ${running} running.` : "",
      files ? `${files} SQLite file${files === 1 ? "" : "s"} found.` : "",
    ].filter(Boolean).join(" ");
    return v_flex().flex_1().min_w(0).h_full().items_center().justify_center().gap(8).text_color(t.muted)
      .child(div().text_size(16).font_semibold().text_color(t.foreground).child("DB Explorer"))
      .child(div().text_size(12).child(found || (this.discovering ? "Looking for database containers and SQLite files…" : "No databases found.")))
      .child(div().text_size(12).text_color(t.dim).child("Pick a container or a file, then a database or a table on the left."))
      .child(div().text_size(12).text_color(t.dim).child("To add a SQLite file, drop it on the sidebar."));
  }

  render(cx) {
    const t = theme();
    const busy = this.discovering || Object.values(this.open).some((c) => c.loading || Object.values(c.dbs ?? {}).some((d) => d.loading));
    const main = this.signin ? this.signinView(t) : !this.sel
      ? this.welcome(t)
      : v_flex().flex_1().min_w(0).h_full().min_h(0)
        .when(!(this.tab === "diagram" && this.diagram.full), (e) => e.child(this.header(t)).child(this.tabs(t)))
        .child(this.tab === "data" && this.sel.table ? this.dataView(t)
          : this.tab === "structure" && this.sel.table ? this.structureView(t)
            : this.tab === "diagram" ? this.diagram.render(this, t, cx)
              : this.sqlView(t));
    const full = this.sel && this.tab === "diagram" && this.diagram.full;
    return h_flex().id("dbx").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_key_up((e, cx) => { this.diagramSpace(e, false, cx); })
      .when(!full, (e) => e.child(this.sidebar(t, busy)))
      .child(main);
  }
}
