# DB Explorer

A database browser in a Herdr tab. On the left, the MySQL, MariaDB and PostgreSQL containers of
this computer, grouped by project, with their databases and tables. On the right, the rows, the
structure or an SQL editor for the picked table or database.

## What you see

- **Sidebar, 300px, chrome background.** A 42px header: "DB Explorer", "6/11 running", a `sys`
  toggle (show system databases) and a refresh icon that spins while anything loads. Below it, a
  filter box for table names. Then one list with 26px rows:
  - A project row: the project name in small uppercase, dim, and its folder with `~` for home.
  - A container row: a chevron, a 7px dot (theme `done` color when running, `dim` when stopped),
    the container name in semibold, and an engine badge: `mysql`, `maria` or `pg`.
  - A database row, indented, with the number of tables once loaded. System databases are muted.
  - A table row, indented more, with the estimated row count (1.2k, 3.4M) or `view`.
  - Note rows: "Loading…", errors in red, and "Stopped. Click to start it" in the accent color.
- **Main area.** With nothing picked: a centered "DB Explorer", the number of containers and a hint.
  Otherwise a 42px header (project › container › database › **table**, and "≈ 2.0k rows · 5.5 MB"
  on the right), then a 34px tab bar: **Data**, **Structure**, **SQL**. Data and Structure are dim
  until a table is picked. The active tab has a 2px accent underline.
- **Data.** A search box (320px) and "first 200 rows" / "12 matches", a **Query in SQL** button,
  then the grid.
- **Grid.** Monospace, 11px. A 26px header row on `raised`, a 48px row-number column, 24px rows
  striped `surface`/`background`. NULL shows as dim "NULL". Column widths follow the content
  (70–360px). It scrolls both ways. A click selects a row and opens a 340px inspector on the right
  with every column name and its full value; a click on a value copies it; **Copy row** copies
  tab-separated values; Esc or × closes it.
- **Structure.** Three sections: Columns (name with PK/UNI/FK pills, type, null, default, extra,
  comment), Indexes (name, unique, definition) and Foreign keys (column → target table.column as an
  accent link, constraint name).
- **SQL.** The Herdr code editor (language `sql`, line numbers, theme colors for keywords, strings,
  numbers and comments), about a third of the height. Below it: a solid **Run ⌃↵** button, an
  **Allow changes** switch (red when on, with a red banner "Changes are allowed on … Statements run
  for real."), and "9 rows · 970 ms" on the right. Errors appear in a red line. Then the grid.

- **Diagram.** A 40px toolbar: **All tables**, **Around <table>** (when a table is picked), zoom
  − / 100% / + / **Fit**, "37 tables · 36 foreign keys" and **Load again**. Below it a canvas on the
  theme `canvas` color that scrolls both ways. Each table is a box on `surface` with a 28px header on
  `raised` (the focused table: `selected` header and a 2px accent border), then up to 14 rows of 20px:
  a PK (yellow, ansi3) or FK (magenta, ansi5) marker, the name (semibold for keys) and the short type
  on the right; "… 12 more columns" below. Lines are 1.25px in `input` color; lines of the focused
  or hovered table are 2px accent and drawn on top. A 6px dot marks the foreign key end, a 2×10px bar
  the referenced end.

## How it behaves

- Discovery: `docker ps -aq` and `docker inspect`. An image counts as MySQL when it matches
  mysql, mariadb, percona or `ddev-dbserver-mysql|mariadb`; as PostgreSQL for postgres, postgis,
  timescaledb, pgvector or `ddev-dbserver-postgres`.
- Sign-in: DDEV uses root/root (MySQL) or db/db (PostgreSQL). Otherwise the root password variable,
  then the app user variables, then no password. The command only names the variable.
- Every query is `docker exec <container> sh -c <script> sh <user> <database> <sql> <literal>`.
  Values are positional arguments, never shell text. Output goes through `head -c 8000000`.
  MySQL uses `-X` (XML: NULL is `xsi:nil`); PostgreSQL uses `--csv` with a NULL marker.
  Errors are the first `ERROR`/`FATAL`/`psql: error` line on stderr.
- Read-only: MySQL/MariaDB prepend `SET SESSION TRANSACTION READ ONLY;`, PostgreSQL sets
  `PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=30000`. Before a query goes
  out, the statements are split (quotes, comments and dollar quotes respected) and each must start
  with select, show, describe, explain, with, values or table; otherwise the message asks for
  **Allow changes**. Reads in the SQL tab get `sql_select_limit=1000` on MySQL.
- A write on MySQL appends `SELECT ROW_COUNT() AS affected_rows`; on PostgreSQL the command tag
  ("DELETE 3") shows as the result. After a write, the table list loads again.
- Picking a database opens the SQL tab; picking a table opens Data (or stays on Structure).
  The SQL text is kept in `localStorage` per container and database.
- Props: `container`, `database`, `table`, `tab`, `sql` open that place directly.
- Diagram data: all columns of the base tables and all foreign keys of the database, in two queries.
  "Around" is the default when a table is picked and the database has more than 40 tables; "All" with
  more than 120 tables asks first. Layout (`diagram.js`): break cycles with a depth-first search;
  longest-path layers with the referenced table to the left, sources moved next to their first child;
  dummy nodes on long links; 8 barycenter sweeps; columns as wide as their widest box plus a routing
  gap of max(72, tracks × 8 + 40); rows pulled to the middle of their neighbours, then shifted so the
  top box is at y = 0; each link leaves the child's left side at the foreign key row and enters the
  parent's right side at the referenced row, and each vertical segment gets its own track in its gap.
  Tables without foreign keys go in a grid below. Self references get a small loop on the right.
  Ctrl+wheel and pinch zoom (25%–200%); a click on a box makes it the focus.

## Built from

- `main.js`: the view. `v_virtual_list` for the sidebar and both grids (clicks through
  `on_item_click`), `InputState` for the filter and search, `EditorState`/`Editor` for SQL,
  `exec("docker", …)`, `notify` for "Copied", `localStorage`.
- `diagram.js`: the layout, pure functions. `diagram-view.js`: the Diagram tab, boxes and line
  segments as absolutely placed divs (`.absolute().left().top()`) inside one `overflow_scrollbar` area
  with an explicit size from `on_size_change`.
- `logic.js`: everything that can run under `node --test`: discovery, sign-in, scripts, parsers,
  SQL for both engines, the statement splitter, the read-only check, the tree rows.
- `mod.json`: `place: none` and a palette entry. `refresh.svg`.
- Credits: adapted from herdr-postgres by Thies Edeling (MIT).

## Watch out

- `mariadb:11` images have no `mysql` binary: the script tries `mariadb` first.
- `max_execution_time` exists only in MySQL; MariaDB rejects it. Do not add it to the shared setup.
- `--safe-updates` also sets `max_join_size` and breaks reads of big tables. Use `sql_select_limit`.
- zsh does not split unquoted variables; build argument lists in code, not in shell strings.
- `herdr-app check` runs `init()`: every `docker` call goes through a `checking()` guard.
- A virtual list refuses click handlers inside rows. Use one `on_item_click` on the list.
- The diagram's scroll area needs an explicit width and height; with only `flex_1()` nothing shows.
- Normalise y by the smallest y, not by min(0, …): the neighbour pull can move the whole stack down.
- A mod folder linked with `ln -s` does not reload copies that are already open. Open a new tab.

## Done when

- The sidebar lists every database container with its project and folder, and running ones expand
  to their databases and tables.
- A table shows its first rows, a search narrows them, and a row click opens the inspector.
- Structure shows columns, indexes and foreign keys, and a foreign key opens its target table.
- `SELECT` runs and shows rows with a count and a time; `DELETE` is refused until
  **Allow changes** is on, and the server refuses a write in read-only mode too.
- The diagram of a database with foreign keys shows boxes and orthogonal lines that start at the
  foreign key row and end at the referenced row, with no overlapping boxes; Fit shows all of it.
- `npm test` passes.
