// Run with: node --test mods/db-explorer/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  allColumnsSql, authOf, cellText, clampScroll, columnsSql, diagramInput, foreignKeysSql, indexesSql, parseColumns, parseForeignKeys,
  parseIndexes, parseTables, sqliteArgs, sqliteConnections, sqliteFindArgs, sqlitePlaces, tablesSql, columnWidths, thumbOf, visibleRange, dockerArgs, engineOf, errorText, filterTables, firstWord, formatBytes,
  isReadOnly, matchProject, parseContainers, scopePlaces, parseCsv, parseOutput, projectOf, rowsSql, splitStatements, statementAt, treeRows,
} from "./logic.js";

test("engineOf knows MySQL, MariaDB, Postgres and DDEV images", () => {
  assert.equal(engineOf("mysql:8.0"), "mysql");
  assert.equal(engineOf("mariadb:11"), "mysql");
  assert.equal(engineOf("ddev/ddev-dbserver-mysql-8.4:v1.25.6-x-built"), "mysql");
  assert.equal(engineOf("ddev/ddev-dbserver-postgres-16:v1"), "pg");
  assert.equal(engineOf("postgres:17-alpine"), "pg");
  assert.equal(engineOf("postgis/postgis:16-3.4"), "pg");
  assert.equal(engineOf("nginx:1.25"), null);
  assert.equal(engineOf("redis:7"), null);
  assert.equal(engineOf("myapp-mysqlproxy"), null);
});

test("authOf names the password variable and never its value", () => {
  assert.deepEqual(authOf("mysql", "mysql:8", { MYSQL_ROOT_PASSWORD: "s3cret", MYSQL_DATABASE: "app" }),
    { user: "root", password: { env: "MYSQL_ROOT_PASSWORD" }, database: "app" });
  assert.deepEqual(authOf("mysql", "mariadb:11", { MARIADB_ROOT_PASSWORD: "x" }).password, { env: "MARIADB_ROOT_PASSWORD" });
  assert.deepEqual(authOf("mysql", "mysql:8", { MYSQL_RANDOM_ROOT_PASSWORD: "1", MYSQL_USER: "u", MYSQL_PASSWORD: "p" }),
    { user: "u", password: { env: "MYSQL_PASSWORD" }, database: "" });
  assert.deepEqual(authOf("mysql", "ddev/ddev-dbserver-mysql-8.0:v1", {}).password, { literal: "root" });
  assert.deepEqual(authOf("pg", "postgres:17", { POSTGRES_HOST_AUTH_METHOD: "trust" }), { user: "postgres", password: null, database: "postgres" });
  assert.deepEqual(authOf("pg", "postgres:16", { POSTGRES_USER: "app", POSTGRES_PASSWORD: "p" }).password, { env: "POSTGRES_PASSWORD" });
});

test("projectOf reads DDEV and Compose labels", () => {
  assert.deepEqual(projectOf({ "com.ddev.site-name": "site", "com.ddev.approot": "/home/a/site" }), { project: "site", folder: "/home/a/site", kind: "ddev" });
  assert.deepEqual(projectOf({ "com.docker.compose.project": "app", "com.docker.compose.project.working_dir": "/home/a/app/.ddev" }), { project: "app", folder: "/home/a/app", kind: "compose" });
  assert.equal(projectOf(null).project, "");
});

test("parseContainers keeps database containers only", () => {
  const json = JSON.stringify([
    { Name: "/db", Config: { Image: "mysql:8", Env: ["MYSQL_ROOT_PASSWORD=x"], Labels: { "com.docker.compose.project": "app" } }, State: { Running: true, Status: "running" } },
    { Name: "/web", Config: { Image: "nginx", Env: [], Labels: {} }, State: { Running: true } },
  ]);
  const list = parseContainers(json);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "db");
  assert.equal(list[0].project, "app");
  assert.equal(parseContainers("not json").length, 0);
});

test("dockerArgs passes SQL as an argument and keeps passwords out", () => {
  const conn = { id: "db", engine: "mysql", auth: { user: "root", password: { env: "MYSQL_ROOT_PASSWORD" } } };
  const args = dockerArgs(conn, "app", "SELECT 'a;b'");
  assert.deepEqual(args.slice(0, 4), ["exec", "db", "sh", "-c"]);
  assert.equal(args[7], "app");
  assert.equal(args[8], "SELECT 'a;b'");
  assert.match(args[4], /\$\{MYSQL_ROOT_PASSWORD:-\}/);
  assert.match(args[4], /READ ONLY/);
  assert.doesNotMatch(dockerArgs(conn, "app", "x", { readOnly: false })[4], /READ ONLY/);
  assert.throws(() => dockerArgs({ ...conn, auth: { user: "r", password: { env: "X; rm -rf /" } } }, "", "x"));
  const pg = dockerArgs({ id: "p", engine: "pg", auth: { user: "postgres", password: null } }, "db", "select 1");
  assert.match(pg[4], /default_transaction_read_only=on/);
});

test("errorText finds the error line and skips notices", () => {
  assert.equal(errorText("ERROR 1146 (42S02) at line 1: Table 'db.x' doesn't exist"), "Table 'db.x' doesn't exist");
  assert.equal(errorText('ERROR:  relation "x" does not exist\nLINE 1: select * from x'), 'relation "x" does not exist');
  assert.equal(errorText("NOTICE:  table does not exist, skipping"), null);
  assert.equal(errorText("mysql: [Warning] Using a password"), null);
  assert.equal(errorText("Error response from daemon: No such container: db"), "No such container: db");
});

test("parseOutput reads mysql -X with NULL and entities", () => {
  const xml = `<?xml version="1.0"?>
<resultset statement="x" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <row>
	<field name="a">1 &lt; 2 &amp; &quot;q&quot;</field>
	<field name="b" xsi:nil="true" />
	<field name="c"></field>
  </row>
  <row>
	<field name="a">line1
line2</field>
	<field name="b">x</field>
	<field name="c">&#233;</field>
  </row>
</resultset>`;
  const r = parseOutput("mysql", xml);
  assert.deepEqual(r.header, ["a", "b", "c"]);
  assert.deepEqual(r.rows[0], ['1 < 2 & "q"', null, ""]);
  assert.deepEqual(r.rows[1], ["line1\nline2", "x", "é"]);
  assert.deepEqual(parseOutput("mysql", "").rows, []);
});

test("parseOutput reads psql CSV with NULL mark", () => {
  const r = parseOutput("pg", 'a,b\n1,<<NULL>>\n"x,y",""\n');
  assert.deepEqual(r.header, ["a", "b"]);
  assert.deepEqual(r.rows, [["1", null], ["x,y", ""]]);
  assert.deepEqual(parseCsv('"a""b"'), [['a"b']]);
});

test("rowsSql quotes names, searches and orders by key", () => {
  const cols = [{ name: "id", key: "PRI" }, { name: "na`me", key: "" }];
  const my = rowsSql("mysql", { name: "t", schema: "" }, cols, "50%");
  assert.match(my, /`na``me`/);
  assert.match(my, /LIKE '%50\\\\%%'/);
  assert.match(my, /ORDER BY t\.`id` LIMIT 200$/);
  const pg = rowsSql("pg", { name: "t", schema: "s" }, cols, "");
  assert.match(pg, /FROM "s"\."t" AS t/);
  assert.doesNotMatch(pg, /WHERE/);
});

test("splitStatements respects quotes, comments and dollar quotes", () => {
  assert.deepEqual(splitStatements("select 1; select ';' -- x;\n; /* ; */ select 2"), ["select 1", "select ';'", "select 2"]);
  assert.deepEqual(splitStatements("do $$ begin; end $$; select 1"), ["do $$ begin; end $$", "select 1"]);
  assert.deepEqual(splitStatements("select 'it''s; ok'"), ["select 'it''s; ok'"]);
});

test("isReadOnly accepts reads and refuses writes", () => {
  assert.equal(isReadOnly("SELECT 1; show tables; (select 2)"), true);
  assert.equal(isReadOnly("with x as (select 1) select * from x"), true);
  assert.equal(isReadOnly("select 1; delete from t"), false);
  assert.equal(isReadOnly("UPDATE t SET a = 1"), false);
  assert.equal(isReadOnly("-- comment\nselect 1"), true);
  assert.equal(firstWord("  (SELECT 1)"), "select");
});

test("statementAt picks the statement under the cursor", () => {
  const sql = "select 1;\nselect 2;\nselect 3";
  assert.equal(statementAt(sql, 0), "select 1");
  assert.equal(statementAt(sql, 12), "select 2");
  assert.equal(statementAt(sql, sql.length), "select 3");
  assert.equal(statementAt("select ';'", 3), "select ';'");
  assert.equal(statementAt("select 1;", 3), "select 1;");
});

test("display helpers", () => {
  assert.equal(cellText("a\nb\tc"), "a b c");
  assert.equal(cellText(null), null);
  assert.equal(formatBytes(1500), "1.5 kB");
  assert.equal(columnWidths(["id"], [["1"]])[0], 70);
  assert.deepEqual(filterTables("pg", [{ name: "users", schema: "public" }, { name: "orders", schema: "shop" }], "shop").map((t) => t.name), ["orders"]);
});

test("treeRows groups by project and hides system databases", () => {
  const conn = { id: "db", engine: "mysql", project: "app", folder: "/x" };
  const open = { db: { expanded: true, databases: ["app", "mysql"], dbs: { app: { expanded: true, tables: [{ name: "users", schema: "" }] } } } };
  const rows = treeRows([conn], open, "", false);
  assert.deepEqual(rows.map((r) => r.kind), ["project", "conn", "db", "table"]);
  assert.equal(treeRows([conn], open, "", true).filter((r) => r.kind === "db").length, 2);
  assert.equal(treeRows([conn], open, "nomatch", false).filter((r) => r.kind === "table").length, 0);
});

test("parseContainers takes the project of a network neighbour", () => {
  const json = JSON.stringify([
    { Name: "/shop-app", Config: { Image: "shop-php", Env: [], Labels: {} }, Mounts: [{ Type: "bind", Source: "/home/a/Projects/storefront" }], NetworkSettings: { Networks: { "shop-net": {} } }, State: {} },
    { Name: "/shop-db", Config: { Image: "mariadb:11", Env: [], Labels: {} }, Mounts: [], NetworkSettings: { Networks: { "shop-net": {} } }, State: { Running: true } },
  ]);
  const [db] = parseContainers(json);
  assert.equal(db.project, "storefront");
  assert.equal(db.kind, "guess");
});

test("diagramInput builds tables and links for both engines", async () => {
  const { diagramInput } = await import("./logic.js");
  const cols = 'tbl,sch,name,type,key\nusers,public,id,integer,PRI\nposts,public,id,integer,PRI\nposts,public,user_id,bigint,\nposts,public,made,timestamp without time zone,\n';
  const fks = 'name,from_table,from_column,to_table,to_column,from_schema,to_schema\nfk1,posts,user_id,users,id,public,public\nfk2,posts,x,gone,id,public,public\n';
  const d = diagramInput("pg", cols, fks);
  assert.deepEqual(d.tables.map((t) => t.id), ["public.users", "public.posts"]);
  assert.equal(d.links.length, 1);
  assert.equal(d.tables[1].columns[1].fk, true);
  assert.equal(d.tables[1].columns[2].type, "timestamp");
  assert.equal(d.tables[0].label, "users");
});

test("partitions: counted on their table, and in the diagram label", async () => {
  const { parseTables, diagramInput, tablesSql, foreignKeysSql, allColumnsSql } = await import("./logic.js");
  const t = parseTables("pg", "name,schema,kind,est_rows,bytes,partitions\nlogs,public,table,120,9000,28\nusers,public,table,5,100,<<NULL>>\n");
  assert.equal(t[0].partitions, 28);
  assert.equal(t[1].partitions, null);
  assert.equal(parseTables("mysql", '<resultset><row><field name="name">a</field><field name="schema"></field><field name="kind">table</field><field name="est_rows">1</field><field name="bytes">2</field><field name="partitions" xsi:nil="true" /></row></resultset>')[0].partitions, null);
  const d = diagramInput("pg", "tbl,sch,name,type,key,parts\nlogs,public,id,uuid,PRI,28\nusers,public,id,int,PRI,<<NULL>>\n", "name,from_table,from_column,to_table,to_column,from_schema,to_schema\n");
  assert.equal(d.tables[0].label, "logs · 28 partitions");
  assert.equal(d.tables[1].label, "users");
  assert.match(tablesSql("pg", "x"), /not c\.relispartition/);
  assert.match(allColumnsSql("pg", "x"), /not c\.relispartition/);
  assert.match(foreignKeysSql("pg", "x", null), /not rf\.relispartition and not rt\.relispartition/);
});

test("reads use the application's user; root only when changes are allowed", async () => {
  const { authOf, dockerArgs, signedInAs } = await import("./logic.js");
  const auth = authOf("mysql", "mysql:8", { MYSQL_ROOT_PASSWORD: "r", MYSQL_USER: "app", MYSQL_PASSWORD: "p", MYSQL_DATABASE: "shop" });
  assert.deepEqual(auth.read, { user: "app", password: { env: "MYSQL_PASSWORD" } });
  const conn = { id: "db", engine: "mysql", auth };
  assert.equal(dockerArgs(conn, "shop", "select 1")[6], "app");
  assert.match(dockerArgs(conn, "shop", "select 1")[4], /MYSQL_PASSWORD/);
  assert.equal(dockerArgs(conn, "shop", "delete from t", { readOnly: false })[6], "root");
  assert.equal(signedInAs(conn), "app");
  assert.equal(authOf("mysql", "ddev/ddev-dbserver-mysql-8.0:v1", {}).read.user, "db");
  assert.equal(authOf("mysql", "mysql:8", { MYSQL_ROOT_PASSWORD: "r" }).read, undefined);
  assert.equal(authOf("pg", "postgres:16", { POSTGRES_PASSWORD: "x" }).read, undefined);
});

test("parseDockerTarget: only a local socket is this computer", async () => {
  const { parseDockerTarget } = await import("./logic.js");
  assert.equal(parseDockerTarget("default|unix:///var/run/docker.sock").remote, false);
  assert.equal(parseDockerTarget("desktop-linux|unix:///home/a/.docker/desktop/docker.sock").remote, false);
  assert.equal(parseDockerTarget("staging|ssh://deploy@staging.example.com").remote, true);
  assert.equal(parseDockerTarget("DOCKER_HOST|tcp://127.0.0.1:2375").remote, true);
  assert.equal(parseDockerTarget("").remote, false);
});

test("looksLikeProduction", async () => {
  const { looksLikeProduction } = await import("./logic.js");
  assert.equal(looksLikeProduction("shop-prod-db", "", {}, {}), true);
  assert.equal(looksLikeProduction("db", "billing-production", {}, {}), true);
  assert.equal(looksLikeProduction("db", "", { "com.example.environment": "live" }, {}), true);
  assert.equal(looksLikeProduction("db", "", {}, { APP_ENV: "production" }), true);
  assert.equal(looksLikeProduction("product-db", "products", {}, { NODE_ENV: "development" }), false);
  assert.equal(looksLikeProduction("ddev-shop-db", "shop", {}, {}), false);
});

test("application users connect over TCP without option files; root keeps the socket", async () => {
  const { dockerArgs } = await import("./logic.js");
  const conn = { id: "db", engine: "mysql", auth: { user: "root", password: { literal: "root" }, read: { user: "db", password: { literal: "db" } } } };
  const read = dockerArgs(conn, "db", "select 1")[4];
  assert.match(read, /--no-defaults -u"\$1"/);
  assert.match(read, /--protocol=TCP -h127\.0\.0\.1/);
  const write = dockerArgs(conn, "db", "delete from t", { readOnly: false })[4];
  assert.doesNotMatch(write, /--no-defaults|--protocol=TCP/);
});

test("manual sign-in: password through DBX_PW, host and port checked", async () => {
  const { manualAuth, dockerArgs, isAuthError } = await import("./logic.js");
  const auth = manualAuth({ host: "127.0.0.1", port: "3307", user: "report", password: "s3cret", database: "shop" });
  assert.deepEqual(auth.password, { session: true });
  const args = dockerArgs({ id: "db", engine: "mysql", auth }, "shop", "select 1");
  assert.deepEqual(args.slice(0, 4), ["exec", "-e", "DBX_PW", "db"]);
  assert.match(args[6], /P="\$\{DBX_PW:-\}"/);
  assert.match(args[6], /--no-defaults/);
  assert.match(args[6], /-h127\.0\.0\.1 -P3307/);
  assert.ok(!args.join(" ").includes("s3cret"), "the password never appears in the arguments");
  const pg = dockerArgs({ id: "p", engine: "pg", auth: manualAuth({ host: "db.internal", port: "", user: "app", password: "x" }) }, "app", "select 1");
  assert.match(pg[6], /psql -h db\.internal -p 5432/);
  assert.match(pg[6], /PGPASSWORD="\$\{DBX_PW:-\}"/);
  assert.throws(() => manualAuth({ host: "x; rm -rf /", user: "a" }));
  assert.throws(() => manualAuth({ host: "h", port: "99999", user: "a" }));
  assert.throws(() => manualAuth({ user: "" }));
  assert.equal(manualAuth({ user: "a" }).host, "");
  assert.equal(isAuthError("Access denied for user 'db'@'127.0.0.1' (using password: YES)"), true);
  assert.equal(isAuthError('password authentication failed for user "app"'), true);
  assert.equal(isAuthError("Table 'x' doesn't exist"), false);
});

test("matchProject finds the project of the folders you work in", async () => {
  const { matchProject } = await import("./logic.js");
  const conns = [
    { id: "ddev-shop-db", project: "shop", folder: "/home/u/Projects/shop" },
    { id: "blog-db-1", project: "blog", folder: "/home/u/Projects/sites/blog" },
    { id: "blog-cache", project: "blog", folder: "/home/u/Projects/sites/blog" },
    { id: "wiki-db", project: "wiki", folder: "/home/u/Projects/sites/wiki" },
    { id: "loose", project: "", folder: "" },
  ];
  const home = "/home/u";
  const m = matchProject(conns, ["/home/u/Projects/sites/blog/src/app"], home);
  assert.equal(m.project, "blog");
  assert.deepEqual(m.ids, ["blog-db-1", "blog-cache"]);
  assert.equal(matchProject(conns, ["~/Projects/shop"], home).project, "shop");
  // A parent folder matches only when one project is inside it.
  assert.equal(matchProject(conns, ["/home/u/Projects/sites"], home), null);
  assert.equal(matchProject(conns, ["/home/u/Projects/sites/blog/.."].map((p) => p.replace("/blog/..", "")), home), null);
  // The home folder matches nothing.
  assert.equal(matchProject(conns, [home, ""], home), null);
  // A folder with the project's name, elsewhere.
  assert.equal(matchProject(conns, ["/srv/Shop"], home).project, "shop");
  assert.equal(matchProject(conns, ["/tmp/other"], home), null);
});

test("treeRows puts the pinned project first and the rest under Other databases", async () => {
  const { treeRows } = await import("./logic.js");
  const conn = (id, project) => ({ id, project, folder: `/p/${project}`, engine: "mysql", running: true });
  const conns = [conn("a-db", "alpha"), conn("b-db", "beta"), conn("c-db", "gamma")];
  const rows = treeRows(conns, {}, "", false, { pinned: "beta" });
  assert.deepEqual(rows.map((r) => r.kind === "section" ? "—" : r.kind === "project" ? r.project : r.conn.id),
    ["beta", "b-db", "—", "alpha", "a-db", "gamma", "c-db"]);
  assert.equal(rows[0].pinned, true);
  assert.equal(rows[1].pinned, true);
  assert.equal(rows[4].pinned, false);
  // No pinned project, or one with no containers: no heading.
  assert.ok(!treeRows(conns, {}, "", false).some((r) => r.kind === "section"));
  assert.ok(!treeRows(conns, {}, "", false, { pinned: "zeta" }).some((r) => r.kind === "section"));
});

test("the grid scroll stays inside the content", () => {
  assert.equal(clampScroll(-5, 1000, 300), 0);
  assert.equal(clampScroll(900, 1000, 300), 700);
  assert.equal(clampScroll(50, 200, 300), 0);
});

test("only the rows and columns in view are drawn", () => {
  assert.deepEqual(visibleRange(0, 100, 24, 1000), { first: 0, end: 5 });
  assert.deepEqual(visibleRange(48, 100, 24, 3), { first: 2, end: 3 });
  assert.deepEqual(visibleRange(0, 150, [100, 100, 100], 3), { first: 0, end: 2 });
  assert.deepEqual(visibleRange(150, 100, [100, 100, 100, 100], 4), { first: 1, end: 3 });
  assert.deepEqual(visibleRange(0, 1000, [100, 100], 2), { first: 0, end: 2 });
});

test("the thumb shows how much of the content is in view", () => {
  assert.deepEqual(thumbOf(0, 200, 300, 100), { start: 0, size: 100 });
  assert.deepEqual(thumbOf(0, 1000, 500, 100), { start: 0, size: 50 });
  assert.deepEqual(thumbOf(500, 1000, 500, 100), { start: 50, size: 50 });
  assert.equal(thumbOf(0, 100000, 100, 100).size, 24);
});

test("SQLite: the folders to search leave out home, / and folders inside others", () => {
  const places = sqlitePlaces(["/home/a/p", "/home/a/p/sub", "~", "/", "~/q/", "/home/a", "relative", "/tmp"], "/home/a");
  assert.deepEqual(places, ["/home/a/p", "/home/a/q"]);
});

test("SQLite: a file in a project's folder belongs to that project", () => {
  const conns = sqliteConnections([["/home/a/p/database/app.sqlite", ""], ["/home/a/x.db", ""], ["/home/a/p/r/data/b.db", "/home/a/p/r"]],
    [{ project: "p", folder: "/home/a/p" }, { project: "compose-r", folder: "/home/a/p/r" }], "/home/a");
  assert.equal(conns[2].project, "compose-r");
  assert.equal(conns[2].name, "data/b.db");
  assert.equal(sqliteConnections([["/home/a/p/s/x.db", "/home/a/p/s"]], [{ project: "p", folder: "/home/a/p" }], "/home/a")[0].project, "s");
  assert.equal(conns[0].project, "p");
  assert.equal(conns[0].name, "database/app.sqlite");
  assert.equal(conns[0].engine, "sqlite");
  assert.equal(conns[0].auth.database, "main");
  assert.equal(conns[1].project, "");
  assert.equal(conns[1].name, "x.db");
  assert.equal(conns[1].image, "~/x.db");
});

const hasPython = (() => { try { execFileSync("python3", ["-c", "import sqlite3"]); return true; } catch { return false; } })();

test("SQLite: the helper finds files and runs the catalog queries", { skip: !hasPython }, () => {
  const dir = mkdtempSync(join(tmpdir(), "dbx-sqlite-"));
  try {
    mkdirSync(join(dir, "database"));
    mkdirSync(join(dir, "node_modules"));
    const file = join(dir, "database", "app.sqlite");
    execFileSync("python3", ["-c", `import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.executescript("""create table users(id integer primary key, name text not null, pic blob);
create table posts(id integer primary key, user_id integer references users, title text);
create index posts_title on posts(title);
insert into users(name, pic) values ('Ana', x'0102'), ('Bob, "B"', null);""")
c.commit()
sqlite3.connect(sys.argv[2]).execute("create table a(b)")`, file, join(dir, "node_modules", "x.sqlite")]);
    writeFileSync(join(dir, "fake.db"), "not a database");
    mkdirSync(join(dir, ".git"));
    assert.deepEqual(JSON.parse(execFileSync("python3", sqliteFindArgs([dir]), { encoding: "utf8" })), [[file, dir]]);
    const run = (sql, o) => execFileSync("python3", sqliteArgs(file, sql, o), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const tables = parseTables("sqlite", run(tablesSql("sqlite", "main")));
    assert.deepEqual(tables.map((t) => t.name), ["posts", "users"]);
    const users = tables[1];
    const cols = parseColumns("sqlite", run(columnsSql("sqlite", "main", users)));
    assert.deepEqual(cols.map((c) => [c.name, c.key, c.nullable, c.extra]), [["id", "PRI", false, "rowid"], ["name", "", false, ""], ["pic", "", true, ""]]);
    assert.deepEqual(parseIndexes("sqlite", run(indexesSql("sqlite", "main", tables[0]))).map((x) => x.columns), ["title"]);
    const fks = parseForeignKeys("sqlite", run(foreignKeysSql("sqlite", "main", null)));
    assert.deepEqual(fks.map((f) => [f.fromTable, f.fromColumn, f.toTable, f.toColumn]), [["posts", "user_id", "users", "id"]]);
    const rows = parseOutput("sqlite", run(rowsSql("sqlite", users, cols, "")));
    assert.deepEqual(rows.rows, [["1", "Ana", "[2 bytes]"], ["2", 'Bob, "B"', null]]);
    assert.equal(parseOutput("sqlite", run(rowsSql("sqlite", users, cols, "_"))).rows.length, 0);
    assert.throws(() => run("insert into users(name) values ('x')"), /readonly/);
    assert.equal(run("insert into users(name) values ('x')", { readOnly: false }).trim(), "ROWS CHANGED 1");
    assert.equal(diagramInput("sqlite", run(allColumnsSql("sqlite", "main")), run(foreignKeysSql("sqlite", "main", null))).links.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the terminals' folders count before the space's folder", () => {
  const space = { folder: "/h/myleanda", tabs: [{ id: "t1", active: false }, { id: "t2", active: true }] };
  const panes = [
    { tab: "t1", cwd: "/h/other", focused: false },
    { tab: "t2", cwd: "/h/janhus", focused: false },
    { tab: "t9", cwd: "/h/elsewhere", focused: true },
    { tab: "t2", cwd: null, focused: false },
  ];
  const places = scopePlaces(space, panes);
  assert.deepEqual(places, ["/h/janhus", "/h/other", "/h/myleanda"]);
  const conns = [{ id: "a", project: "myleanda", folder: "/h/myleanda" }, { id: "b", project: "janhus", folder: "/h/janhus" }];
  assert.equal(matchProject(conns, places, "/h").project, "janhus");
  assert.deepEqual(scopePlaces(space, [{ tab: "t1", cwd: "/h/other", focused: true }, ...panes]).slice(0, 2), ["/h/other", "/h/janhus"]);
});
