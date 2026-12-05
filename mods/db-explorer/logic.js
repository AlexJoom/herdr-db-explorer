// The rules of DB Explorer, with no app imports, so `node --test` can run them.
//
// Parts of this file are adapted from herdr-postgres by Thies Edeling
// (https://github.com/tedeling/herdr-postgres, MIT License): the CSV parser,
// the Postgres catalog queries, the row query with search, and the column widths.

export const ROW_LIMIT = 200;
export const RESULT_LIMIT = 1000;
export const SHOWN_LIMIT = 500;
export const CELL_LIMIT = 500;
export const OUTPUT_LIMIT = 8_000_000;
export const TIMEOUT_MS = 30_000;
export const NULL_MARK = "<<NULL>>";
const MIN_WIDTH = 70;
const MAX_WIDTH = 360;

// ---------------------------------------------------------------------------
// Discovery of database containers

const ENGINE_PATTERNS = [
  [/ddev-dbserver-(mysql|mariadb)|(^|\/)(mysql|mariadb|percona)(:|$|-)/i, "mysql"],
  [/ddev-dbserver-postgres|(^|\/)(postgres|postgis|timescaledb|pgvector)(:|$|-)|postgis\/postgis|timescale\//i, "pg"],
];

export function engineOf(image) {
  for (const [pattern, engine] of ENGINE_PATTERNS) if (pattern.test(image ?? "")) return engine;
  return null;
}

const envMap = (list) => Object.fromEntries((list ?? []).map((line) => {
  const i = line.indexOf("=");
  return i < 0 ? [line, ""] : [line.slice(0, i), line.slice(i + 1)];
}));

const isDdev = (image) => /ddev-dbserver/i.test(image ?? "");

// How to sign in inside the container. Passwords stay in the container: the
// command names the environment variable that holds the password, never its value.
// `read` is the application's own user, when the container has one: reads use it, so browsing
// gets only the rights the application has; root is kept for "Allow changes".
export function authOf(engine, image, env) {
  if (engine === "mysql") {
    if (isDdev(image)) return { user: "root", password: { literal: "root" }, database: "db", read: { user: "db", password: { literal: "db" } } };
    const appUser = env.MYSQL_USER ? ["MYSQL_USER", "MYSQL_PASSWORD"] : env.MARIADB_USER ? ["MARIADB_USER", "MARIADB_PASSWORD"] : null;
    const read = appUser && env[appUser[1]] ? { user: env[appUser[0]], password: { env: appUser[1] } } : null;
    for (const name of ["MYSQL_ROOT_PASSWORD", "MARIADB_ROOT_PASSWORD"]) {
      if (env[name]) return { user: "root", password: { env: name }, database: env.MYSQL_DATABASE || env.MARIADB_DATABASE || "", ...(read ? { read } : {}) };
    }
    if (env.MYSQL_ALLOW_EMPTY_PASSWORD || env.MARIADB_ALLOW_EMPTY_ROOT_PASSWORD) {
      return { user: "root", password: null, database: env.MYSQL_DATABASE || env.MARIADB_DATABASE || "", ...(read ? { read } : {}) };
    }
    for (const [user, pass, db] of [["MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_DATABASE"], ["MARIADB_USER", "MARIADB_PASSWORD", "MARIADB_DATABASE"]]) {
      if (env[user]) return { user: env[user], password: env[pass] ? { env: pass } : null, database: env[db] || "" };
    }
    return { user: "root", password: null, database: "" };
  }
  if (isDdev(image)) return { user: "db", password: { literal: "db" }, database: "db" };
  const user = env.POSTGRES_USER || "postgres";
  return { user, password: env.POSTGRES_PASSWORD ? { env: "POSTGRES_PASSWORD" } : null, database: env.POSTGRES_DB || user };
}

const HOME_PATTERN = /^\/home\/[^/]+|^\/Users\/[^/]+/;

// The project of a container: DDEV first, then Docker Compose.
export function projectOf(labels) {
  const l = labels ?? {};
  const site = l["com.ddev.site-name"];
  if (site) return { project: site, folder: l["com.ddev.approot"] ?? "", kind: "ddev" };
  const name = l["com.docker.compose.project"];
  if (name) return { project: name, folder: (l["com.docker.compose.project.working_dir"] ?? "").replace(/\/\.ddev$/, ""), kind: "compose" };
  return { project: "", folder: "", kind: "" };
}

export const shortFolder = (folder) => (folder ?? "").replace(HOME_PATTERN, "~");

// A container with no labels: the folder it mounts from the home folder names the project.
function guessFromMounts(c) {
  const bind = (c?.Mounts ?? []).find((m) => m.Type === "bind" && HOME_PATTERN.test(m.Source ?? "") && !/\/\.[^/]+$/.test(m.Source));
  if (!bind) return null;
  return { project: bind.Source.split("/").at(-1), folder: bind.Source, kind: "guess" };
}

const privateNetworks = (c) => Object.keys(c?.NetworkSettings?.Networks ?? {}).filter((n) => !["bridge", "host", "none"].includes(n));

// `docker inspect` output → connections, sorted by project then name.
export function parseContainers(inspectJson) {
  let list;
  try { list = JSON.parse(inspectJson); } catch { return []; }
  // Projects of every container, so a database container can take the project of its network neighbours.
  const byNetwork = new Map();
  for (const c of list ?? []) {
    const p = projectOf(c?.Config?.Labels);
    const known = p.project ? p : guessFromMounts(c);
    if (known) for (const n of privateNetworks(c)) if (!byNetwork.has(n) || byNetwork.get(n).kind === "guess") byNetwork.set(n, known);
  }
  const out = [];
  for (const c of list ?? []) {
    const image = c?.Config?.Image ?? "";
    const engine = engineOf(image);
    if (!engine) continue;
    const env = envMap(c.Config.Env);
    out.push({
      id: (c.Name ?? "").replace(/^\//, ""),
      engine,
      image,
      running: Boolean(c.State?.Running),
      state: c.State?.Status ?? "",
      auth: authOf(engine, image, env),
      ...projectOf(c.Config.Labels),
    });
    out.at(-1).production = looksLikeProduction(out.at(-1).id, out.at(-1).project, c.Config.Labels, env);
    const conn = out.at(-1);
    if (!conn.project) {
      const n = privateNetworks(c).find((x) => byNetwork.has(x));
      const guess = n ? byNetwork.get(n) : guessFromMounts(c);
      if (guess) Object.assign(conn, guess, { kind: "guess" });
    }
  }
  return out.sort((a, b) => (a.project || "~").localeCompare(b.project || "~") || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Commands

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

// The script runs inside the container with `sh -c`. User, database and SQL arrive
// as positional arguments, so no value is ever parsed by a shell.
function passwordLine(password, variable) {
  if (!password) return `${variable}=""`;
  // A password typed in the sign-in form: docker passes it in as DBX_PW, never on a command line.
  if (password.session) return `${variable}="\${DBX_PW:-}"`;
  if (password.env) {
    if (!ENV_NAME.test(password.env)) throw new Error("Not a valid variable name.");
    return `${variable}="\${${password.env}:-}"`;
  }
  return `${variable}="$4"`;
}

export function mysqlScript(auth, { readOnly, limitRows }) {
  const flags = ["-X", "--default-character-set=utf8mb4", "--connect-timeout=5"];
  // Application users are often created for network connections only ('db'@'%' in DDEV): connect
  // over TCP inside the container. Root keeps the local socket, where it is usually allowed.
  // An option file in the container (DDEV's ~/.my.cnf) can set root's password and beat MYSQL_PWD:
  // application users start without option files.
  const app = auth.user !== "root" || Boolean(auth.host);
  if (auth.host) flags.push("--protocol=TCP", `-h${safeHost(auth.host)}`, `-P${safePort(auth.port, 3306)}`);
  else if (app) flags.push("--protocol=TCP", "-h127.0.0.1");
  const setup = [];
  if (readOnly) setup.push("SET SESSION TRANSACTION READ ONLY;");
  if (limitRows) setup.push(`SET SESSION sql_select_limit=${RESULT_LIMIT};`);
  return [
    'C=$(command -v mariadb || command -v mysql) || { echo "ERROR: No MySQL client in this container." >&2; exit 127; }',
    passwordLine(auth.password, "P"),
    `S="$3"`,
    setup.length ? `S="${setup.join(" ")}
$S"` : "",
    `if [ -n "$2" ]; then D="-D$2"; else D=""; fi`,
    `MYSQL_PWD="$P" "$C" ${app ? "--no-defaults " : ""}-u"$1" $D ${flags.join(" ")} -e "$S" | head -c ${OUTPUT_LIMIT}`,
  ].filter(Boolean).join("\n");
}

export function pgScript(auth, { readOnly }) {
  const where = auth.host ? ` -h ${safeHost(auth.host)} -p ${safePort(auth.port, 5432)}` : "";
  const options = readOnly
    ? `-c default_transaction_read_only=on -c statement_timeout=${TIMEOUT_MS}`
    : `-c statement_timeout=${TIMEOUT_MS * 4}`;
  return [
    passwordLine(auth.password, "PGPASSWORD"),
    `export PGPASSWORD PGOPTIONS='${options}' PGCONNECT_TIMEOUT=5 PGAPPNAME=herdr-db-explorer`,
    `psql${where} -X -w -q --csv -P null='${NULL_MARK}' -v ON_ERROR_STOP=1 -U "$1" -d "\${2:-$1}" -c "$3" | head -c ${OUTPUT_LIMIT}`,
  ].join("\n");
}

// The full argument list for `docker`.
export function dockerArgs(conn, database, sql, { readOnly = true, limitRows = false } = {}) {
  // Reads go through the application's user when there is one; root only when changes are allowed.
  const auth = readOnly && conn.auth.read ? { ...conn.auth, ...conn.auth.read } : conn.auth;
  const script = conn.engine === "mysql" ? mysqlScript(auth, { readOnly, limitRows }) : pgScript(auth, { readOnly });
  const literal = auth.password?.literal ?? "";
  const env = auth.password?.session ? ["-e", "DBX_PW"] : [];
  return ["exec", ...env, conn.id, "sh", "-c", script, "sh", auth.user, database ?? "", sql, literal];
}

// ---------------------------------------------------------------------------
// SQLite files

// SQLite runs on this computer with Python 3 and its built-in sqlite3 module: the sqlite3 command is
// often not installed. "find" lists the SQLite files in folders (or checks single files); "query"
// runs SQL in one file and writes CSV in the psql form, so the Postgres parser reads it.
export const SQLITE_EXTENSIONS = [".sqlite", ".sqlite3", ".db", ".db3", ".s3db"];
const SQLITE_SKIP = ["node_modules", "vendor", "venv", "__pycache__", "target", "dist", "build", "Library", "site-packages"];
export const SQLITE_PY = `import sys, os, json, csv, time, sqlite3, urllib.parse
MAGIC = b"SQLite format 3\\x00"
def is_sqlite(p):
    try:
        with open(p, "rb") as h:
            return h.read(16) == MAGIC
    except OSError:
        return False
def repo(p, stop):
    d = os.path.dirname(p)
    while d.startswith(stop) and d != os.path.dirname(d):
        if os.path.exists(os.path.join(d, ".git")): return d
        if d == stop: break
        d = os.path.dirname(d)
    return ""
def find(roots, depth, ext, skip):
    found, start = {}, time.monotonic()
    for root in roots:
        root = os.path.abspath(root)
        if os.path.isfile(root):
            if is_sqlite(root): found[root] = repo(root, os.sep)
            continue
        base = root.rstrip(os.sep).count(os.sep)
        for d, dirs, files in os.walk(root):
            if time.monotonic() - start > 8: break
            deep = d.count(os.sep) - base >= depth
            dirs[:] = [] if deep else [x for x in dirs if not x.startswith(".") and x not in skip]
            for f in files:
                if f.lower().endswith(ext):
                    p = os.path.join(d, f)
                    if is_sqlite(p): found[p] = repo(p, root)
    print(json.dumps(sorted([p, r] for p, r in found.items())))
def split(sql):
    out, buf = [], ""
    for part in sql.split(";"):
        buf += part
        if sqlite3.complete_statement(buf + ";"):
            if buf.strip(): out.append(buf)
            buf = ""
        else:
            buf += ";"
    if buf.strip(): out.append(buf)
    return out
def cell(v, null):
    if v is None: return null
    if isinstance(v, bytes): return "[%d bytes]" % len(v)
    return str(v)
def query(path, sql, read_only, limit, timeout_ms, null, out_limit):
    uri = "file:" + urllib.parse.quote(os.path.abspath(path)) + ("?mode=ro" if read_only else "?mode=rw")
    con = sqlite3.connect(uri, uri=True, timeout=5, isolation_level=None)
    start = time.monotonic()
    con.set_progress_handler(lambda: 1 if (time.monotonic() - start) * 1000 > timeout_ms else 0, 10000)
    if read_only: con.execute("PRAGMA query_only = ON")
    result, before = None, con.total_changes
    for st in split(sql):
        cur = con.execute(st)
        if cur.description:
            result = ([c[0] for c in cur.description], cur.fetchmany(limit) if limit else cur.fetchall())
        else:
            result = None
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if result is None:
        print("ROWS CHANGED %d" % (con.total_changes - before))
        return
    w = csv.writer(sys.stdout, lineterminator="\\n")
    w.writerow(result[0])
    size = 0
    for row in result[1]:
        line = [cell(v, null) for v in row]
        size += sum(len(x) for x in line) + len(line)
        if size > out_limit: break
        w.writerow(line)
try:
    a = sys.argv
    if a[1] == "find": find(a[5:], int(a[2]), tuple(json.loads(a[3])), set(json.loads(a[4])))
    else: query(a[2], a[3], a[4] == "1", int(a[5]), int(a[6]), a[7], int(a[8]))
except sqlite3.OperationalError as e:
    msg = str(e)
    print("ERROR: " + ("statement timeout" if msg == "interrupted" else msg), file=sys.stderr)
    sys.exit(1)
except Exception as e:
    print("ERROR: " + str(e), file=sys.stderr)
    sys.exit(1)
`;

// The arguments for python3 that run SQL in a SQLite file. The file opens read-only unless changes
// are allowed. SQL and path are arguments, so no shell reads them.
export function sqliteArgs(path, sql, { readOnly = true, limitRows = false } = {}) {
  return ["-c", SQLITE_PY, "query", path, sql, readOnly ? "1" : "0", String(limitRows ? RESULT_LIMIT : 0),
    String(readOnly ? TIMEOUT_MS : TIMEOUT_MS * 4), NULL_MARK, String(OUTPUT_LIMIT)];
}

// The arguments for python3 that list the SQLite files in folders (and check single files).
export function sqliteFindArgs(places, depth = 4) {
  return ["-c", SQLITE_PY, "find", String(depth), JSON.stringify(SQLITE_EXTENSIONS), JSON.stringify(SQLITE_SKIP), ...places];
}

// The folders to look in for SQLite files: the folders of the spaces and terminals, without the
// home folder and / (too large), and without folders inside another one in the list.
export function sqlitePlaces(folders, home) {
  const norm = (p) => String(p ?? "").replace(/^~(?=\/|$)/, home ?? "~").replace(/\/+$/, "");
  const list = [...new Set(folders.map(norm))].filter((p) => p.startsWith("/") && p !== norm(home) && p.split("/").length > 2);
  list.sort((a, b) => a.length - b.length);
  const out = [];
  for (const p of list) if (!out.some((q) => p === q || p.startsWith(`${q}/`))) out.push(p);
  return out;
}

// SQLite files ([path, git repository folder or ""]) → connections. A file belongs to the project
// with the closest folder: a container's project, its git repository (by its name), or a space's folder.
export function sqliteConnections(found, projects, home) {
  const short = (p) => (home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  return found.map((entry) => {
    const [path, repo] = Array.isArray(entry) ? entry : [entry, ""];
    const options = [...projects, ...(repo ? [{ project: repo.split("/").at(-1), folder: repo }] : [])];
    // The longest folder wins; at the same length, the one listed first (a container's project).
    const owner = options.filter((p) => path.startsWith(`${p.folder}/`)).sort((a, b) => b.folder.length - a.folder.length)[0];
    const name = path.split("/").at(-1);
    const rel = owner ? path.slice(owner.folder.length + 1) : short(path);
    return {
      id: `sqlite:${path}`, engine: "sqlite", path, name: owner ? rel : name, image: short(path), running: true, state: "file",
      auth: { user: "", database: "main" }, project: owner?.project ?? "", folder: owner?.folder ?? "", production: false,
    };
  });
}

// Host and port go into the script as text, so only plain values pass.
export function safeHost(host) {
  const h = String(host ?? "").trim();
  if (!/^[A-Za-z0-9._:-]+$/.test(h)) throw new Error("The host may hold only letters, digits, dots, dashes, colons and underscores.");
  return h;
}

export function safePort(port, fallback) {
  const p = String(port ?? "").trim() || String(fallback);
  if (!/^\d{1,5}$/.test(p) || Number(p) < 1 || Number(p) > 65535) throw new Error("The port must be a number from 1 to 65535.");
  return p;
}

// The sign-in a person typed: the same user reads and writes (sessions stay read-only unless changes
// are allowed), the password arrives as DBX_PW.
export function manualAuth({ host, port, user, password, database }) {
  const u = String(user ?? "").trim();
  if (!u) throw new Error("Enter a user.");
  return {
    user: u,
    password: password ? { session: true } : null,
    database: String(database ?? "").trim(),
    host: host && String(host).trim() ? safeHost(host) : "",
    port: host && String(host).trim() && String(port ?? "").trim() ? safePort(port, "") : "",
    manual: true,
  };
}

// Does an error mean the sign-in was refused?
export const isAuthError = (message) => /access denied|authentication failed|no password supplied|password authentication|role ".*" does not exist|unknown user|not allowed to connect/i.test(String(message ?? ""));

export const versionSql = (engine) => (engine === "sqlite" ? "SELECT sqlite_version() AS version, '' AS who" : engine === "mysql" ? "SELECT VERSION() AS version, CURRENT_USER() AS who" : "select version() as version, current_user as who");

export const signedInAs = (conn, readOnly = true) => (readOnly && conn.auth.read ? conn.auth.read.user : conn.auth.user);

// ---------------------------------------------------------------------------
// Safety

// The shell line that says where docker talks to: "name|host". DOCKER_HOST wins over the context.
export const DOCKER_TARGET_SCRIPT = 'if [ -n "$DOCKER_HOST" ]; then printf "DOCKER_HOST|%s" "$DOCKER_HOST"; '
  + 'else n=$(docker context show 2>/dev/null || echo default); '
  + 'h=$(docker context inspect "$n" --format "{{.Endpoints.docker.Host}}" 2>/dev/null); printf "%s|%s" "$n" "$h"; fi';

// Only a local socket counts as this computer; tcp:// and ssh:// may be anywhere, a tunnel included.
export function parseDockerTarget(text) {
  const [name = "default", host = ""] = String(text ?? "").trim().split("|");
  const local = host === "" || /^(unix|npipe):\/\//.test(host);
  return { name, host, remote: !local, key: `${name}|${host}` };
}

const PROD_WORD = /(^|[^a-z])(prod|production|prd|live)([^a-z]|$)/i;
const PROD_ENV = ["APP_ENV", "NODE_ENV", "RAILS_ENV", "DJANGO_ENV", "ENVIRONMENT", "ENV", "STAGE", "SPRING_PROFILES_ACTIVE", "ASPNETCORE_ENVIRONMENT"];

// Does a container look like production? Its name, project or labels say so, or its environment does.
export function looksLikeProduction(name, project, labels, env) {
  if (PROD_WORD.test(name ?? "") || PROD_WORD.test(project ?? "")) return true;
  for (const [k, v] of Object.entries(labels ?? {})) if (/env|stage|tier/i.test(k) && PROD_WORD.test(String(v))) return true;
  for (const k of PROD_ENV) if (env?.[k] && /^(prod|production|prd|live)$/i.test(env[k])) return true;
  return false;
}

// Errors arrive on stderr; notices and warnings do not count.
export function errorText(stderr) {
  const lines = String(stderr ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const hit = lines.find((l) => /^ERROR\b|^psql: error:|^FATAL:|^error:|No such container|is not running/i.test(l));
  if (!hit) return null;
  if (/statement timeout|max_execution_time|maximum statement execution time/i.test(stderr)) return "The query stopped: it ran longer than the time limit.";
  return hit
    .replace(/^ERROR \d+ \(\w+\)( at line \d+)?:\s*/, "")
    .replace(/^(psql: error: |ERROR:\s+|FATAL:\s+|Error response from daemon:\s*)/, "")
    .trim();
}

// ---------------------------------------------------------------------------
// Output parsers

export function parseCsv(text) {
  const lines = [];
  let line = [];
  let field = "";
  let quoted = false;
  let pending = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') { quoted = true; pending = true; }
    else if (c === ",") { line.push(field); field = ""; pending = true; }
    else if (c === "\n") { line.push(field); lines.push(line); line = []; field = ""; pending = false; }
    else { field += c; pending = true; }
  }
  if (pending) { line.push(field); lines.push(line); }
  return lines;
}

function parsePgOutput(text) {
  const [header = [], ...rows] = parseCsv(text);
  return { header, rows: rows.map((row) => row.map((v) => (v === NULL_MARK ? null : v))) };
}

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e] ?? m;
});

// The `mysql -X` format. It may hold several result sets; the last one counts.
// A cut-off document still gives the rows before the cut.
function parseMysqlOutput(text) {
  const sets = text.split(/<resultset\b/).slice(1);
  const last = sets.at(-1) ?? "";
  const header = [];
  const rows = [];
  const rowPattern = /<row>([\s\S]*?)<\/row>/g;
  const fieldPattern = /<field name="([^"]*)"(\s+xsi:nil="true"\s*\/>|>([\s\S]*?)<\/field>)/g;
  let m;
  let first = true;
  while ((m = rowPattern.exec(last))) {
    const row = [];
    let f;
    fieldPattern.lastIndex = 0;
    while ((f = fieldPattern.exec(m[1]))) {
      if (first) header.push(decode(f[1]));
      row.push(f[3] === undefined ? null : decode(f[3]));
    }
    first = false;
    rows.push(row);
  }
  return { header, rows };
}

export const parseOutput = (engine, text) => (engine === "mysql" ? parseMysqlOutput(text) : parsePgOutput(text));

// ---------------------------------------------------------------------------
// SQL helpers

export const quoteLiteral = (text) => `'${String(text).replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
const pgLiteral = (text) => `'${String(text).replace(/'/g, "''")}'`;
export const literal = (engine, text) => (engine === "mysql" ? quoteLiteral(text) : pgLiteral(text));
export const ident = (engine, name) => (engine === "mysql" ? `\`${String(name).replace(/`/g, "``")}\`` : `"${String(name).replace(/"/g, '""')}"`);
const likePattern = (term) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

export const SYSTEM_DATABASES = {
  mysql: new Set(["information_schema", "mysql", "performance_schema", "sys"]),
  pg: new Set(["postgres"]),
  sqlite: new Set(),
};

export function databasesSql(engine) {
  if (engine === "sqlite") return "SELECT 'main' AS name";
  return engine === "mysql"
    ? "SELECT schema_name AS name FROM information_schema.schemata ORDER BY schema_name"
    : "select datname as name from pg_database where datallowconn and not datistemplate order by datname";
}

// PostgreSQL partitions, collected under the table they belong to: how many leaf partitions, and
// the sum of their rows and sizes. Works with nested partitions.
const PG_PARTS = `with recursive tree(root, oid) as (
  select i.inhparent, i.inhrelid from pg_inherits i join pg_class p on p.oid = i.inhparent
  where p.relkind = 'p' and not p.relispartition
  union all
  select t.root, i.inhrelid from pg_inherits i join tree t on i.inhparent = t.oid
), parts as (
  select t.root, count(*) filter (where x.relkind <> 'p') as n, sum(greatest(x.reltuples, 0))::bigint as rows,
    sum(pg_total_relation_size(x.oid)) as bytes
  from tree t join pg_class x on x.oid = t.oid group by t.root
)
`;

export function tablesSql(engine, database) {
  if (engine === "sqlite") {
    return `SELECT name, '' AS schema, type AS kind, NULL AS est_rows, NULL AS bytes, NULL AS partitions
FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`;
  }
  if (engine === "mysql") {
    return `SELECT table_name AS name, '' AS \`schema\`, CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind,
  table_rows AS est_rows, data_length + index_length AS bytes, NULL AS partitions
FROM information_schema.tables WHERE table_schema = ${quoteLiteral(database)} ORDER BY table_name`;
  }
  // Partitions are left out; their table shows their count, rows and size.
  return `${PG_PARTS}select c.relname as name, n.nspname as schema,
  case c.relkind when 'v' then 'view' when 'm' then 'matview' when 'f' then 'foreign' else 'table' end as kind,
  coalesce(parts.rows, greatest(c.reltuples, 0)::bigint) as est_rows,
  coalesce(parts.bytes, 0) + pg_total_relation_size(c.oid) as bytes, parts.n as partitions
from pg_class c join pg_namespace n on n.oid = c.relnamespace left join parts on parts.root = c.oid
where c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
  and n.nspname not in ('pg_catalog', 'information_schema')
  and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp%'
order by 2, 1`;
}

export const parseTables = (engine, text) => parseOutput(engine, text).rows.map(([name, schema, kind, rows, bytes, partitions]) => ({
  name, schema: schema || "", kind, estRows: rows == null ? null : Number(rows), bytes: bytes == null ? null : Number(bytes),
  partitions: partitions == null || partitions === "" ? null : Number(partitions),
}));

const pgRegclass = (schema, table) => pgLiteral(`"${schema.replace(/"/g, '""')}"."${table.replace(/"/g, '""')}"`);

export function columnsSql(engine, database, table) {
  if (engine === "sqlite") {
    // A single INTEGER PRIMARY KEY is the rowid: it is never NULL.
    const t = pgLiteral(table.name);
    const rowid = `p.pk = 1 AND upper(p.type) = 'INTEGER' AND (SELECT count(*) FROM pragma_table_info(${t}) k WHERE k.pk > 0) = 1`;
    return `SELECT p.name, p.type, CASE WHEN p."notnull" OR (${rowid}) THEN 'NO' ELSE 'YES' END AS nullable, p.dflt_value AS dflt,
  CASE WHEN p.pk > 0 THEN 'PRI' ELSE '' END AS key,
  CASE WHEN ${rowid} THEN 'rowid' WHEN p.hidden = 2 THEN 'generated' WHEN p.hidden = 3 THEN 'generated, stored' ELSE '' END AS extra, '' AS comment
FROM pragma_table_xinfo(${t}) p WHERE p.hidden <> 1 ORDER BY p.cid`;
  }
  if (engine === "mysql") {
    return `SELECT column_name AS name, column_type AS type, is_nullable AS nullable, column_default AS dflt,
  column_key AS \`key\`, extra, column_comment AS comment
FROM information_schema.columns
WHERE table_schema = ${quoteLiteral(database)} AND table_name = ${quoteLiteral(table.name)} ORDER BY ordinal_position`;
  }
  return `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
  case when a.attnotnull then 'NO' else 'YES' end as nullable,
  pg_get_expr(d.adbin, d.adrelid) as dflt,
  case when i.indisprimary is not null and a.attnum = any(i.indkey) then 'PRI' else '' end as key,
  case when a.attidentity <> '' then 'identity' else '' end as extra,
  col_description(a.attrelid, a.attnum) as comment
from pg_attribute a
left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
left join pg_index i on i.indrelid = a.attrelid and i.indisprimary
where a.attrelid = to_regclass(${pgRegclass(table.schema, table.name)}) and a.attnum > 0 and not a.attisdropped
order by a.attnum`;
}

export const parseColumns = (engine, text) => parseOutput(engine, text).rows.map(([name, type, nullable, dflt, key, extra, comment]) => ({
  name, type, nullable: nullable === "YES", default: dflt, key: key || "", extra: extra || "", comment: comment || "",
}));

export function indexesSql(engine, database, table) {
  if (engine === "sqlite") {
    return `SELECT il.name, CASE WHEN il."unique" THEN 'unique' ELSE '' END AS kind,
  (SELECT group_concat(n, ', ') FROM (SELECT coalesce(ii.name, '(expression)') AS n FROM pragma_index_info(il.name) ii ORDER BY ii.seqno)) AS columns
FROM pragma_index_list(${pgLiteral(table.name)}) il ORDER BY il.origin = 'pk' DESC, il.name`;
  }
  if (engine === "mysql") {
    return `SELECT index_name AS name, IF(non_unique = 0, 'unique', '') AS kind,
  GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ', ') AS columns
FROM information_schema.statistics
WHERE table_schema = ${quoteLiteral(database)} AND table_name = ${quoteLiteral(table.name)}
GROUP BY index_name, non_unique ORDER BY index_name = 'PRIMARY' DESC, index_name`;
  }
  return `select ic.relname as name, case when x.indisunique then 'unique' else '' end as kind,
  pg_get_indexdef(x.indexrelid) as columns
from pg_index x join pg_class ic on ic.oid = x.indexrelid
where x.indrelid = to_regclass(${pgRegclass(table.schema, table.name)})
order by x.indisprimary desc, ic.relname`;
}

export const parseIndexes = (engine, text) => parseOutput(engine, text).rows.map(([name, kind, columns]) => ({
  name, kind, columns: engine === "pg" ? columns.replace(/^.*? USING \w+ /, "") : columns,
}));

// Foreign keys of one table, or of the whole database (table = null), one row per column pair.
export function foreignKeysSql(engine, database, table) {
  if (engine === "sqlite") {
    // SQLite keys have no names. A key without a target column points to the primary key.
    const where = table ? ` AND m.name = ${pgLiteral(table.name)}` : "";
    return `SELECT '' AS name, m.name AS from_table, f."from" AS from_column, f."table" AS to_table,
  coalesce(f."to", (SELECT p.name FROM pragma_table_info(f."table") p WHERE p.pk = f.seq + 1)) AS to_column, '' AS from_schema, '' AS to_schema
FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
WHERE m.type = 'table'${where} ORDER BY m.name, f.id, f.seq`;
  }
  if (engine === "mysql") {
    const where = table ? ` AND table_name = ${quoteLiteral(table.name)}` : "";
    return `SELECT constraint_name AS name, table_name AS from_table, column_name AS from_column,
  referenced_table_name AS to_table, referenced_column_name AS to_column, '' AS from_schema, '' AS to_schema
FROM information_schema.key_column_usage
WHERE table_schema = ${quoteLiteral(database)} AND referenced_table_name IS NOT NULL${where}
ORDER BY table_name, constraint_name, ordinal_position`;
  }
  const where = table ? ` and c.conrelid = to_regclass(${pgRegclass(table.schema, table.name)})` : "";
  return `select c.conname as name, rf.relname as from_table, af.attname as from_column,
  rt.relname as to_table, at.attname as to_column, nf.nspname as from_schema, nt.nspname as to_schema
from pg_constraint c
cross join lateral unnest(c.conkey, c.confkey) with ordinality as k(col, refcol, n)
join pg_class rf on rf.oid = c.conrelid join pg_namespace nf on nf.oid = rf.relnamespace
join pg_class rt on rt.oid = c.confrelid join pg_namespace nt on nt.oid = rt.relnamespace
join pg_attribute af on af.attrelid = c.conrelid and af.attnum = k.col
join pg_attribute at on at.attrelid = c.confrelid and at.attnum = k.refcol
where c.contype = 'f' and not rf.relispartition and not rt.relispartition${where}
order by 2, 1, k.n`;
}

export const parseForeignKeys = (engine, text) => parseOutput(engine, text).rows.map(([name, fromTable, fromColumn, toTable, toColumn, fromSchema, toSchema]) => ({
  name, fromTable, fromColumn, toTable, toColumn, fromSchema: fromSchema || "", toSchema: toSchema || "",
}));

export function rowsSql(engine, table, columns, search) {
  if (engine === "sqlite") return sqliteRowsSql(table, columns, search);
  const q = (n) => ident(engine, n);
  const from = engine === "mysql" ? q(table.name) : `${q(table.schema)}.${q(table.name)}`;
  const text = (c) => (engine === "mysql" ? `CAST(t.${q(c.name)} AS CHAR)` : `t.${q(c.name)}::text`);
  const select = columns.map((c) => `${engine === "mysql" ? "LEFT" : "left"}(${text(c)}, ${CELL_LIMIT}) AS ${q(c.name)}`).join(", ");
  const parts = [`SELECT ${select || "*"} FROM ${from} AS t`];
  const term = (search ?? "").trim();
  if (term && columns.length) {
    const pattern = literal(engine, likePattern(term));
    const op = engine === "mysql" ? "LIKE" : "ilike";
    parts.push(`WHERE ${columns.map((c) => `${text(c)} ${op} ${pattern}`).join(" OR ")}`);
  }
  const key = columns.filter((c) => c.key === "PRI");
  if (key.length) parts.push(`ORDER BY ${key.map((c) => `t.${q(c.name)}`).join(", ")}`);
  parts.push(`LIMIT ${ROW_LIMIT}`);
  return parts.join(" ");
}

// SQLite: a blob shows as its size, text is cut like on the servers, LIKE needs its escape character.
function sqliteRowsSql(table, columns, search) {
  const q = (n) => ident("sqlite", n);
  const text = (c) => `CAST(t.${q(c.name)} AS TEXT)`;
  const select = columns.map((c) => `CASE WHEN typeof(t.${q(c.name)}) = 'blob' THEN '[' || length(t.${q(c.name)}) || ' bytes]' ELSE substr(${text(c)}, 1, ${CELL_LIMIT}) END AS ${q(c.name)}`).join(", ");
  const parts = [`SELECT ${select || "*"} FROM ${q(table.name)} AS t`];
  const term = (search ?? "").trim();
  if (term && columns.length) {
    const pattern = pgLiteral(likePattern(term));
    parts.push(`WHERE ${columns.map((c) => `${text(c)} LIKE ${pattern} ESCAPE '\\'`).join(" OR ")}`);
  }
  const key = columns.filter((c) => c.key === "PRI");
  if (key.length) parts.push(`ORDER BY ${key.map((c) => `t.${q(c.name)}`).join(", ")}`);
  parts.push(`LIMIT ${ROW_LIMIT}`);
  return parts.join(" ");
}

export function countSql(engine, table) {
  const from = engine === "mysql" || engine === "sqlite" ? ident(engine, table.name) : `${ident(engine, table.schema)}.${ident(engine, table.name)}`;
  return `SELECT COUNT(*) AS n FROM ${from}`;
}

// ---------------------------------------------------------------------------
// Statements

// Splits SQL into statements. Quotes, comments and Postgres dollar quotes may hold semicolons.
export function splitStatements(sql) {
  const out = [];
  let cur = "";
  let i = 0;
  const s = String(sql ?? "");
  while (i < s.length) {
    const c = s[i];
    const two = s.slice(i, i + 2);
    if (two === "--" || c === "#") {
      const end = s.indexOf("\n", i);
      i = end < 0 ? s.length : end;
      continue;
    }
    if (two === "/*") {
      const end = s.indexOf("*/", i + 2);
      i = end < 0 ? s.length : end + 2;
      cur += " ";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < s.length) {
        if (s[j] === "\\" && c !== "`") { j += 2; continue; }
        if (s[j] === c) { if (s[j + 1] === c) { j += 2; continue; } break; }
        j++;
      }
      cur += s.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const dollar = c === "$" ? s.slice(i).match(/^\$[A-Za-z_]*\$/) : null;
    if (dollar) {
      const end = s.indexOf(dollar[0], i + dollar[0].length);
      const stop = end < 0 ? s.length : end + dollar[0].length;
      cur += s.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === ";") {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    cur += c;
    i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const READ_WORDS = new Set(["select", "show", "describe", "desc", "explain", "with", "values", "table", "help", "pragma"]);

export const firstWord = (statement) => (String(statement).match(/^[\s(]*([A-Za-z]+)/)?.[1] ?? "").toLowerCase();

// Is every statement a read? The server enforces read-only mode too; this check only
// gives a clear message before the query goes out.
export const isReadOnly = (sql) => splitStatements(sql).every((st) => READ_WORDS.has(firstWord(st)));

// The statement under the cursor (UTF-16 offset), or the whole text when there is one statement.
export function statementAt(sql, offset) {
  const s = String(sql ?? "");
  const parts = [];
  let start = 0;
  // Reuse the splitter on growing prefixes would be slow; scan semicolons outside quotes instead.
  const marks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const two = s.slice(i, i + 2);
    if (two === "--" || c === "#") { const e = s.indexOf("\n", i); i = e < 0 ? s.length : e; continue; }
    if (two === "/*") { const e = s.indexOf("*/", i + 2); i = e < 0 ? s.length : e + 2; continue; }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < s.length) { if (s[j] === "\\" && c !== "`") { j += 2; continue; } if (s[j] === c) { if (s[j + 1] === c) { j += 2; continue; } break; } j++; }
      i = j + 1;
      continue;
    }
    if (c === ";") marks.push(i);
    i++;
  }
  for (const m of marks) { parts.push([start, m]); start = m + 1; }
  parts.push([start, s.length]);
  const nonEmpty = parts.filter(([a, b]) => s.slice(a, b).trim());
  if (nonEmpty.length <= 1) return s.trim();
  const hit = nonEmpty.find(([a, b]) => offset >= a && offset <= b + 1) ?? nonEmpty.at(-1);
  return s.slice(hit[0], hit[1]).trim();
}

// ---------------------------------------------------------------------------
// Display

export const cellText = (value) => (value === null || value === undefined ? null : String(value).replace(/[\r\n\t]+/g, " "));

export function columnWidths(header, rows) {
  return header.map((name, i) => {
    let longest = String(name).length;
    for (let r = 0; r < Math.min(rows.length, 200); r++) longest = Math.max(longest, Math.min(60, rows[r][i]?.length ?? 4));
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest * 7 + 22));
  });
}

// The grid scrolls itself on both axes. `offset` stays between 0 and the part that does not fit.
export function clampScroll(offset, content, view) {
  return Math.max(0, Math.min(offset, content - view));
}

// The items (rows, or columns of the given widths) that a window from `offset`, `view` long, shows:
// [first, end). `size` is one number for rows of the same height, or an array of widths.
export function visibleRange(offset, view, size, count) {
  if (typeof size === "number") {
    return { first: Math.max(0, Math.floor(offset / size)), end: Math.min(count, Math.ceil((offset + view) / size)) };
  }
  let x = 0;
  let first = count;
  let end = count;
  for (let i = 0; i < count; i++) {
    if (first === count && x + size[i] > offset) first = i;
    if (x >= offset + view) { end = i; break; }
    x += size[i];
  }
  return { first: Math.min(first, end), end };
}

// A scroll bar's thumb: where it starts and how long it is, in a track `track` long.
export function thumbOf(offset, content, view, track) {
  if (content <= view) return { start: 0, size: track };
  const size = Math.max(24, Math.round(track * view / content));
  return { start: Math.round((track - size) * offset / (content - view)), size };
}

export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return "";
  if (n < 1000) return `${n} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let v = n;
  let u = -1;
  while (v >= 1000 && u < units.length - 1) { v /= 1000; u++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[u]}`;
}

export function formatCount(n) {
  if (n == null || Number.isNaN(n)) return "";
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export const tableLabel = (engine, t) => (engine === "pg" && t.schema && t.schema !== "public" ? `${t.schema}.${t.name}` : t.name);

export function filterTables(engine, tables, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return tables;
  return tables.filter((t) => { const s = tableLabel(engine, t).toLowerCase(); return words.every((w) => s.includes(w)); });
}

// The sidebar as flat rows of one height: projects, connections, databases, tables.
// `pinned`: the project you work in. Its containers come first and are marked; the rest follow under
// an "Other databases" heading.
export function treeRows(connections, open, filter, showSystem, { pinned = null } = {}) {
  const rows = [];
  const filtering = String(filter ?? "").trim() !== "";
  let lastProject = null;
  const mine = pinned ? connections.filter((c) => c.project === pinned) : [];
  const rest = mine.length ? connections.filter((c) => c.project !== pinned) : connections;
  const ordered = [...mine, ...(mine.length && rest.length ? [null] : []), ...rest];
  for (const conn of ordered) {
    if (!conn) {
      rows.push({ kind: "section", key: "sec/other", text: "Other databases" });
      lastProject = null;
      continue;
    }
    const isMine = Boolean(mine.length) && conn.project === pinned;
    const project = conn.project || (conn.engine === "sqlite" ? "Other SQLite files" : "Other containers");
    if (project !== lastProject) {
      rows.push({ kind: "project", key: `p/${project}`, project, folder: conn.folder, pinned: isMine });
      lastProject = project;
    }
    const cs = open[conn.id];
    const expanded = Boolean(cs?.expanded);
    rows.push({ kind: "conn", key: `c/${conn.id}`, conn, expanded, pinned: isMine });
    if (!expanded) continue;
    if (cs.loading && !cs.databases) rows.push({ kind: "note", key: `cn/${conn.id}`, depth: 1, text: "Loading databases…" });
    if (cs.error) rows.push({ kind: "note", key: `ce/${conn.id}`, depth: 1, text: cs.error, tone: "error" });
    const system = SYSTEM_DATABASES[conn.engine];
    const dbs = (cs.databases ?? []).filter((d) => showSystem || !system.has(d) || cs.dbs?.[d]?.expanded);
    for (const db of dbs) {
      const ds = cs.dbs?.[db];
      const dbOpen = Boolean(ds?.expanded) || (filtering && ds?.tables);
      const tables = ds?.tables ? filterTables(conn.engine, ds.tables, filter) : null;
      if (filtering && ds?.tables && !tables.length) continue;
      rows.push({ kind: "db", key: `d/${conn.id}/${db}`, conn, db, expanded: dbOpen, count: tables ? tables.length : null, system: system.has(db) });
      if (!dbOpen) continue;
      if (ds?.loading && !ds.tables) rows.push({ kind: "note", key: `dn/${conn.id}/${db}`, depth: 2, text: "Loading tables…" });
      if (ds?.error) rows.push({ kind: "note", key: `de/${conn.id}/${db}`, depth: 2, text: ds.error, tone: "error" });
      for (const t of tables ?? []) rows.push({ kind: "table", key: `t/${conn.id}/${db}/${t.schema}/${t.name}`, conn, db, table: t });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Diagram data

// Every column of every table in a database, for the diagram.
export function allColumnsSql(engine, database) {
  if (engine === "sqlite") {
    return `SELECT m.name AS tbl, '' AS sch, p.name, p.type, CASE WHEN p.pk > 0 THEN 'PRI' ELSE '' END AS key, NULL AS parts
FROM sqlite_master m JOIN pragma_table_info(m.name) p
WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY m.name, p.cid`;
  }
  if (engine === "mysql") {
    return `SELECT c.table_name AS tbl, '' AS sch, c.column_name AS name, c.column_type AS type, c.column_key AS \`key\`, NULL AS parts
FROM information_schema.columns c JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
WHERE c.table_schema = ${quoteLiteral(database)} ORDER BY c.table_name, c.ordinal_position`;
  }
  return `${PG_PARTS}select c.relname as tbl, n.nspname as sch, a.attname as name, format_type(a.atttypid, a.atttypmod) as type,
  case when exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary and a.attnum = any(i.indkey)) then 'PRI' else '' end as key,
  parts.n as parts
from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  left join parts on parts.root = c.oid
where c.relkind in ('r', 'p') and not c.relispartition and a.attnum > 0 and not a.attisdropped
  and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp%'
order by 2, 1, a.attnum`;
}

export const tableId = (engine, schema, name) => (engine === "pg" ? `${schema}.${name}` : name);

// Columns and foreign keys → the input of the diagram layout.
export function diagramInput(engine, columnsText, fksText) {
  const tables = new Map();
  for (const [tbl, sch, name, type, key, parts] of parseOutput(engine, columnsText).rows) {
    const id = tableId(engine, sch, tbl);
    if (!tables.has(id)) {
      const n = parts ? Number(parts) : 0;
      const label = tableLabel(engine, { name: tbl, schema: sch }) + (n ? ` · ${n} partition${n === 1 ? "" : "s"}` : "");
      tables.set(id, { id, name: tbl, schema: sch || "", label, partitions: n || null, columns: [] });
    }
    tables.get(id).columns.push({ name, type: shortType(type), key: key || "" });
  }
  const links = parseForeignKeys(engine, fksText)
    .map((f) => ({ from: tableId(engine, f.fromSchema, f.fromTable), to: tableId(engine, f.toSchema, f.toTable), fromColumn: f.fromColumn, toColumn: f.toColumn, name: f.name }))
    .filter((l) => tables.has(l.from) && tables.has(l.to));
  for (const l of links) {
    const col = tables.get(l.from).columns.find((c) => c.name === l.fromColumn);
    if (col) col.fk = true;
  }
  return { tables: [...tables.values()], links };
}

export const shortType = (type) => String(type ?? "")
  .replace(/^character varying/, "varchar").replace(/^timestamp(\(\d\))? without time zone/, "timestamp")
  .replace(/^timestamp(\(\d\))? with time zone/, "timestamptz").replace(/ unsigned$/, " uns.").replace(/^double precision/, "double");

// ---------------------------------------------------------------- the project you work in

// The folders you work in, the most telling first: the terminals of the space (the focused one, then
// those of the shown tab, then the rest), and last the space's folder. The space's folder is only where
// new terminals start, and it can be another project's folder.
export function scopePlaces(space, panes) {
  const tabs = new Map(space.tabs.map((tb) => [tb.id, tb]));
  const rank = (p) => (p.focused ? 0 : tabs.get(p.tab)?.active ? 1 : 2);
  const mine = panes.filter((p) => tabs.has(p.tab) && p.cwd).sort((a, b) => rank(a) - rank(b));
  return [...new Set([...mine.map((p) => p.cwd), space.folder].filter(Boolean))];
}

// The project whose databases match the folders you work in (the shown space's folder and the folders
// of its terminals). Most specific first: a folder inside a project's folder; then one project's folder
// inside a folder (not the home folder, not /); then a folder named like a project. Null: no match.
export function matchProject(connections, places, home) {
  const norm = (p) => String(p ?? "").replace(/^~(?=\/|$)/, home ?? "~").replace(/\/+$/, "");
  const where = [...new Set(places.map(norm).filter((p) => p && p !== norm(home) && p !== ""))];
  const projects = new Map();
  for (const c of connections) {
    if (!c.project) continue;
    const p = projects.get(c.project) ?? { project: c.project, folder: norm(c.folder), ids: [] };
    if (!p.folder && c.folder) p.folder = norm(c.folder);
    p.ids.push(c.id);
    projects.set(c.project, p);
  }
  const list = [...projects.values()];
  const inside = (child, parent) => Boolean(parent) && (child === parent || child.startsWith(`${parent}/`));
  for (const place of where) {
    const hits = list.filter((p) => inside(place, p.folder)).sort((a, b) => b.folder.length - a.folder.length);
    if (hits.length) return { ...hits[0], place, how: "inside" };
  }
  for (const place of where) {
    const hits = list.filter((p) => inside(p.folder, place));
    if (hits.length === 1) return { ...hits[0], place, how: "contains" };
  }
  for (const place of where) {
    const base = place.split("/").at(-1).toLowerCase();
    const hits = list.filter((p) => p.project.toLowerCase() === base);
    if (hits.length === 1) return { ...hits[0], place, how: "name" };
  }
  return null;
}
