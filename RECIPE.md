# DB Explorer

A database browser and SQL client in a Herdr tab, to view and query your data. It finds the MySQL,
MariaDB and PostgreSQL (Postgres) databases in your Docker and DDEV containers, and the SQLite files
in your projects. It needs no passwords. On the left, the databases and tables, grouped by project.
On the right, the rows, the schema, an ER diagram or an SQL editor. Read-only by default.

## What you see

- **Sidebar, 300px, chrome background.** A 42px header: "DB Explorer", "6/11 running" (containers
  only, not SQLite files), a `sys`
  toggle (show system databases) and a refresh icon that spins while anything loads. Below it, a
  filter box for table names. Then one list with 26px rows:
  - A project row: the project name in small uppercase, dim, and its folder with `~` for home.
  - A container row: a chevron, a 7px dot (theme `done` color when running, `dim` when stopped),
    the container name in semibold, and an engine badge: `mysql`, `maria` or `pg`. A SQLite file
    row is the same, with its path in the project (`database/app.sqlite`) and the badge `sqlite`;
    under it the database `main`, which opens by itself. A dropped file, when expanded, has a dim
    row "Dropped on the sidebar. Click to remove it from the list."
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
  (70–360px). It scrolls both ways by itself: the wheel moves it (Shift+wheel and a sideways
  touchpad move go sideways), and a 12px bar on the right and at the bottom shows when the content
  does not fit (drag the thumb; a click beside it moves one view). The row numbers and the header
  stay in place. Only the rows and columns in view are drawn (`visibleRange`, `clampScroll`,
  `thumbOf` in `logic.js`). A click selects a row and opens a 340px inspector on the right
  with every column name and its full value; a click on a value copies it; **Copy row** copies
  tab-separated values; Esc or × closes it.
- **Structure.** Three sections: Columns (name with PK/UNI/FK pills, type, null, default, extra,
  comment; the comment wraps and its row grows, so all of it shows), Indexes (name, unique, definition) and Foreign keys (column → target table.column as an
  accent link, constraint name).
- **SQL.** The Herdr code editor (language `sql`, line numbers, theme colors for keywords, strings,
  numbers and comments), about a third of the height. Below it: a solid **Run ⌃↵** button, an
  **Allow changes** switch (red when on, with a red banner "Changes are allowed on … Statements run
  for real."), and "9 rows · 970 ms" on the right. Errors appear in a red line. Then the grid.

- **Diagram.** A 40px toolbar: **All tables**, **Around <table>** (when a table is picked), zoom
  − / 100% / + / **Fit**, "37 tables · 36 foreign keys" and **Load again**. Below it a canvas on the
  theme `canvas` color. Space + left-button drag moves the drawing (grab cursor while Space is held,
  as in Figma); the wheel moves it too,
  Shift+wheel sideways, Ctrl+wheel zooms around the pointer. A drawing smaller than the canvas sits in
  the middle. Each table is a box on `surface` with a 28px header on
  `raised` (the focused table: `selected` header and a 2px accent border), then up to 14 rows of 20px:
  a PK (yellow, ansi3) or FK (magenta, ansi5) marker, the name (semibold for keys) and the short type
  on the right; "… 12 more columns" below (dim, accent on hover, a click shows all columns). A box that
  shows all columns of a long table ends with "Show fewer columns". A minimized box is only its header
  (no bottom border). Lines are 1.25px in `input` color; lines of the focused
  or hovered table are 2px accent and drawn on top. A 6px dot marks the foreign key end, a 2×10px bar
  the referenced end.

- **Diagram toolbar**, 52px, controls on the bottom line. Each group has a 9.5px semibold dim label
  above it, and each choice is a segmented control (joined buttons in one 24px rounded border, the
  chosen one `selected` and semibold). Left to right: LAYOUT **Untangled** / **Clustered** /
  **Layered** (by default Clustered for all tables, Untangled around one; picking All or Around goes
  back to that default); SHOW **All tables** / **Around "<table>"** (the name in quotes); NEIGHBOUR LEVELS 1 / 2 / 3 (only
  in Around; tooltips say what each level adds and how many tables it holds); ZOOM − /
  37% / + / **Fit**; before ZOOM, COLUMNS **Titles** / **First 14** / **All**; then "57 tables · 61 links · 14 crossings" (it shortens when the pane is narrow;
  the tooltip shows it all and says what a crossing is) (or "Untangling… 40%"); **Reset positions**
  (when tables are moved), **Export**, **Load again**, **Full screen** and **?**. **Load again** reads the
  columns and foreign keys again. Each read of a database gets a new key ("conn/db#epoch.gen") in the
  in-memory caches (finished searches, quick layouts, level counts), so a drawing of the old tables is
  never used again; the old entries are dropped. The sidebar's refresh button marks all databases to
  read again (and reloads the diagram when it shows); a statement in the SQL tab that changes data
  marks its database, and the diagram reads it again when it shows next. **Full screen** (lit when on)
  hides the sidebar, the header and the tabs, so the diagram and its bar fill the tab; it becomes
  **Exit full screen**. A mod cannot make the OS window full screen, so this is the pane only.
  **?** opens a help card over the top
  right of the canvas (470px, `popover`, as tall as the canvas allows, scrolls): what each option and
  each mouse action does, and what the line ends mean; ✕ or Esc closes it (Esc closes the card first,
  then clears the selection, then leaves Around, then leaves full screen). The `help: true` prop opens it. Below 30% zoom the
  boxes show only their titles.

## How it behaves

- Discovery: `docker ps -aq` and `docker inspect`. An image counts as MySQL when it matches
  mysql, mariadb, percona or `ddev-dbserver-mysql|mariadb`; as PostgreSQL for postgres, postgis,
  timescaledb, pgvector or `ddev-dbserver-postgres`.
- Your project: at the first discovery (not with a `container` prop), the places are the `cwd` of
  the panes in the shown space's tabs (the focused pane first, then those of the shown tab, then the
  rest), and last the space's `folder` (`scopePlaces`; `spaces()`, `panes()`; a space on another
  machine gives none). The space's folder comes last: it is only where new terminals start, and it can
  be another project's folder. `matchProject` picks a project: a place inside a project's folder (the longest
  folder wins); else a place that holds exactly one project's folder (never the home folder); else a
  place whose last folder name is a project's name. A match puts that project first (`treeRows`
  `pinned`): its project row in the accent color with a "this project" pill, its container rows with a
  2px accent bar on the left; its first running container opens. Then a row "OTHER DATABASES" (top
  border, muted) and every other project as before. No box for a match. No match: a box "No database
  for this project", "No database container belongs to <place>. All databases show." (or "This space
  has no project folder.") with ✕ to hide it. Load again keeps the choice.
- SQLite files: `python3` runs `SQLITE_PY` (in `logic.js`) with `-c`; the mod needs no file of its
  own and no `sqlite3` command. `find <depth> <extensions> <skip> <places…>` walks the places (the
  `folder` of every space on this computer and the `cwd` of their panes, by `sqlitePlaces`: no home
  folder, no /, no folder inside another one), 4 levels deep, without hidden folders and
  `node_modules`, `vendor`, `venv`, `__pycache__`, `target`, `dist`, `build`, `Library`,
  `site-packages`, and stops after 8 s. A file counts when its name ends in `.sqlite`, `.sqlite3`,
  `.db`, `.db3` or `.s3db` and its first 16 bytes are "SQLite format 3\0". It prints
  `[[path, git folder or ""], …]`. `sqliteConnections` gives each file the project with the longest
  folder that holds it: a container's Compose project, the git repository (its folder name), or a
  space folder. The connection id is `sqlite:<path>`, `name` the path inside the project, `image` the
  path with `~`, `auth.database` "main", `running` true. Files dropped on the sidebar (`on_drop`) are
  checked with depth 0 and kept in `data/db-explorer/sqlite-files.json`; a "Not a SQLite file"
  notification refuses others. Discovery lists containers first, then files, per project. Without
  Docker, the files still show. Without `python3`: "SQLite files need Python 3 (python3). Install
  it, then click Load again."
- A SQLite query: `python3 -c SQLITE_PY query <path> <sql> <read-only 1|0> <row limit> <ms> <NULL
  marker> <byte limit>`. It opens `file:<path>?mode=ro` (or `mode=rw` with Allow changes) and sets
  `PRAGMA query_only = ON` when read-only; a progress handler stops it after the time limit
  ("statement timeout"). It splits statements with `sqlite3.complete_statement`, runs them in order,
  and writes the last result as CSV in the psql form (header, NULL marker), so `parsePgOutput` reads
  it; a blob is "[N bytes]". Without a result: "ROWS CHANGED N". Errors: "ERROR: …" on stderr. The
  catalog queries use `sqlite_master`, `pragma_table_xinfo`, `pragma_index_list`/`pragma_index_info`
  and `pragma_foreign_key_list` (a key without a target column takes the target's primary key). A
  single `INTEGER PRIMARY KEY` is NOT NULL, with extra "rowid". The row query shows a blob as its
  size and uses `LIKE … ESCAPE '\'`. `PRAGMA` counts as a read.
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
- Picking a database opens the SQL tab; picking a table opens Data (or stays on Structure). In the
  Diagram tab, picking a base table stays there and sets `diagram.reveal`: at the next drawing the
  canvas pans so that table's box is in the middle (the zoom stays; the clamp keeps the drawing on
  screen). A view still opens Data. A click on a box in the diagram does not pan.
  The SQL text is kept in `localStorage` per container and database.
- Props: `container`, `database`, `table`, `tab`, `sql` open that place directly; `signin` opens the
  sign-in form for `container`; `diagram`
  (`all`, `around`), `depth` (1–3), `layout` and `export` set up the diagram.
- PostgreSQL partitions: every catalog query leaves out `relispartition` tables. A recursive query over
  `pg_inherits` gives each partitioned root its leaf count and the sum of `reltuples` and
  `pg_total_relation_size`; the sidebar shows "28 parts", the header "28 partitions", a diagram box
  "logs_logevent · 28 partitions". Foreign keys between partitions (inherited copies) are left out.
- Around: the level buttons 1, 2, 3 beside "Around <table>" (tooltip: how many tables that level
  holds) switch to that many levels of neighbours; a click on a box makes it the centre.
- The quick (layered) layout: in the window for up to 20 tables; for more, `untangle-cli.mjs` with the
  style `layered` makes it in Node.js or Bun, and the canvas shows "Drawing 64 tables…" until it is
  ready (in the window as a last try when there is no runtime). A finished untangled or clustered drawing
  in the cache needs no quick layout. `countCrossings` sorts the verticals by x and tests each horizontal
  only against the verticals between its ends.
- Diagram data: all columns of the base tables and all foreign keys of the database, in two queries.
  "Around" is the default when a table is picked and the database has more than 40 tables; "All" with
  more than 120 tables asks first. Layout (`diagram.js`): break cycles with a depth-first search;
  longest-path layers with the referenced table to the left, sources moved next to their first child;
  dummy nodes on long links; 8 barycenter sweeps; columns as wide as their widest box plus a routing
  gap of max(72, tracks × 8 + 40); rows pulled to the middle of their neighbours, then shifted so the
  top box is at y = 0; each link leaves the child's left side at the foreign key row and enters the
  parent's right side at the referenced row, and each vertical segment gets its own track in its gap.
  Tables without foreign keys go in a grid below. Self references get a small loop on the right.
  Ctrl+wheel and pinch zoom (5%–200%); a click on a box makes it the focus.
- Untangle (`untangle.js`, run by `untangle-cli.mjs` in Node.js or Bun, else in the app in 60 ms
  slices): state = columns of tables in order plus a preferred top y per table; boxes stack in their
  column; a link uses one gap (the one with fewer boxes in the way), its vertical gets a track, and the
  verticals of a gap are sorted by which order of each pair crosses less. Cost = 1000 × crossings of
  drawn segments + 600 × lines through boxes + 400 × overlapping lines from different ports + 12 × bends
  + 0.15 × length + max(width, 1.6 × height). Moves (70% on tables with a crossing): swap in a column,
  move to a nearby column, swap across columns, line a link up straight, pull up, shift. Before the
  search, a start column taller than 1.6 × √(area ÷ 1.6) is split into neighbouring columns. Simulated
  annealing, 3 restarts with their own seeds, the step count fitted to a 15 s wall-clock budget, then a
  pass that lifts each table as long as nothing gets worse. Results are files keyed by a hash of the
  schema. Fit divides `on_size_change` sizes by `settings().zoom`.
- Clustered (`cluster.js`): fold tables with one neighbour again and again (two tables left only with
  each other: the one with more links stays). Each remaining table becomes a cluster: lookups left,
  details right (a side more than 360 px taller than the other gives tables away), sorted by the row the
  line starts from; more than 8 on a side go in up to 3 columns, outer columns first, whose rows become
  free bands for the inner ones. Tables hanging on a row at or above the table's first row with an outer
  link stack upwards, at or below its last such row downwards, the rest in between, skipping ±9 px bands
  at those rows. The clusters go to the untangle search as boxes with fixed port rows, and their own
  lines go with them as fixed segments, so the search counts crossings with them; lines between clusters
  are extended from the cluster's edge to the table.
- Export (`diagram-svg.js`): a light SVG with the title, boxes, PK/FK marks and lines; PNG through
  rsvg-convert, magick, inkscape, then headless Chrome/Chromium with `--user-data-dir` in the mod's
  data folder and an HTML page that scales the SVG (max 16000 px a side). Files go to
  `$(xdg-user-dir PICTURES)/DB Explorer/<container>-<db>[-around-<table>]-<local time>.svg|png`.

- New versions (`update.js`, `version.js`): `mod.json` has `"version"`. At start, unless
  `data/db-explorer/updates.json` says `off`, and at most once in 24 h, `git ls-remote --tags --refs`
  on the repository gives the newest `vX.Y.Z` tag (pre-releases left out); the result is kept in
  `updates.json` with the time. A newer release than the installed one, and newer than a skipped one,
  shows a box under the sidebar header on `raised`: "A new version of DB Explorer", "Version 1.5.0 is
  available. You have 1.4.0.", then **Update** (solid), **What's new** (opens the release page),
  **Not now** (skips that version) and **Stop checking** (sets `off`). Update: `git clone --depth 1
  --branch v<version>` into `data/db-explorer/update/`, the new `mod.json` must say that version,
  `herdr-app check` must pass, then `mv` the mod folder to `<folder>.old`, `cp -R` the new one, and
  remove `.old` (or move it back when the copy fails). Afterwards: "Version 1.5.0 is installed. Open a
  new tab to use it." with **Open a new tab** (`run("tab.new", …)`). A mod folder that is a symbolic link
  gets no Update button; the text says to run `git pull` in the link's target.

- Moving tables (`moves.js`): a left-button drag on a box (without Space, 4 px before it counts) sets
  that table's {x, y} in `diagram.moves` for the drawing's key (`<style>-<schema hash>`) and saves it on
  release to `layouts/<key>.moves.json`. `applyMoves` puts the moved boxes there (never above or left
  of 0) and draws their lines again: parent side → middle vertical → child side when the boxes are
  apart sideways, else round the right sides 24 px out; self loops move with the box; the crossings are
  counted again. The other lines stay as the layout drew them. Boxes move only on a finished drawing,
  not while the search runs. **Reset positions** (toolbar, when tables are moved) clears the file. The
  bar at the referenced end sits on the side the line leaves. A moved table does not make Fit run.
- Columns shown (`t.show`, `shownColumns` in `diagram.js`): `min` shows no rows (box height = header),
  `some` the first 14 and a "… N more columns" row, `all` every column and, for more than 14, a "Show
  fewer columns" row. The width always comes from the first 14 columns, so it never changes. `rowY` of a
  column that is not shown is the middle of the header. The COLUMNS choice (`diagram.columns`, prop
  `columns`) sets `show` on every table before the layout, so the layouts make room; it is part of the
  layout key, the drawing's file name (`<style>-<columns>-<hash>`, nothing for `some`) and so of the
  moves. Choosing COLUMNS clears the changes of single tables. One table: `diagram.shows` (per drawing
  key, in memory only) holds { tableId: show }; `applyShows` changes those boxes' heights in place,
  keeps x, y and width, and draws their lines again as `applyMoves` does (self loops on the right).
  It runs before `applyMoves`. A box taller than the layout planned is drawn after the others, on top.
  On the hovered box (from 30% zoom, on a finished drawing), **−** before **⋯** minimizes it, and **+**
  on a minimized box shows its columns again. These and the menu work on every selected table when the
  box is selected.
- Table menu: right-click a box, or click the **⋯** at the right of its header (shown on the hovered
  box, from 30% zoom), to open a 230px menu (`popover`, 8px radius) at the pointer or under the ⋯, kept
  inside the canvas: the table name (dim), **Show neighbours** (Around this table; "Neighbours shown"
  and dim when it already is), then **Open data** / **Open structure** / **Query in SQL** / **Copy
  name**, then **Minimize** ("title only"; **Show columns** on a minimized box) and **Show all columns**
  (with the number of columns; **Show fewer columns** when all show; dim when nothing more shows), each
  with "(3 tables)" when several are selected, then **Reset position** (dim unless the table was moved). A press outside, Esc or an action closes it. Esc order: menu, help card,
  selection, Around, full screen. Before an action picks a table, `pinMode()` turns `auto` into the mode on screen, so
  picking a table (here or in the sidebar) never switches the view to Around by itself.
- Selection: a left-button drag on the empty canvas (no Space) draws a selection box (accent border,
  accent fill at 12%); every box it touches (`boxesInRect`) is selected while it grows; Shift keeps the
  earlier selection. Selected boxes: 2px accent border, `selected` background. Shift+click on a box adds
  or removes it (and does not open it). A drag on a selected box moves all selected boxes; a drag on
  another box moves it alone. A plain click on a box selects only that box; it does not open the table
  (the menu does). Lines of selected boxes are drawn like those of the focused table. A press on the empty canvas without a drag, or Esc, clears the selection (Esc first clears the
  selection, then leaves Around). The selection belongs to one drawing; the toolbar adds "· 3 selected".

- Diagram moving: the canvas is `overflow_hidden` with the drawing in an absolute div at
  (−pan.x, −pan.y). Hold Space, then a left-button drag moves it; while Space is held, a click on a box
  does not open the table. Space comes from the root's `on_key_down`/`on_key_up` (`key === "space"`),
  only in the Diagram tab and only when no input box or the SQL editor has the keyboard; any Space
  key-up clears it. The canvas focuses the view's handle when the pointer comes in (unless an input
  has the keyboard), so Space reaches it; a press while the view does not have the keyboard clears a
  stale Space. `on_window_mouse_move` follows the pointer outside the canvas and
  `on_window_mouse_up` ends the drag. The wheel moves it, Shift+wheel sideways, Ctrl+wheel and pinch
  zoom around the pointer, the toolbar zoom around the middle. A drawing smaller than the canvas sits in
  the middle. Esc in the Diagram tab, or **All tables**, goes back to all tables.

- Safety: before discovery, `sh -c` prints "context|host" (DOCKER_HOST wins over `docker context
  show` + `docker context inspect`); anything but `unix://` or `npipe://` is remote. A remote target
  shows a red banner under the sidebar header ("Docker talks to "<name>", not to this computer", the
  host, **Allow this connection** / **Forget**) and every query refuses until it is allowed; allowed
  keys live in `data/db-explorer/allowed-docker.json`. `looksLikeProduction` checks the name and
  project for prod/production/prd/live as a word, labels with env/stage/tier in the key, and APP_ENV,
  NODE_ENV, RAILS_ENV, DJANGO_ENV, ENVIRONMENT, ENV, STAGE, SPRING_PROFILES_ACTIVE,
  ASPNETCORE_ENVIRONMENT; such a container gets a red "prod" badge and a red line "Looks like
  production. Click to connect (read-only)." before its databases load. `authOf` adds `read` (the
  application user: MYSQL_USER/MARIADB_USER with its password variable, DDEV db/db); reads use it,
  root only with Allow changes. Application users run `mysql --no-defaults --protocol=TCP -h127.0.0.1`,
  because DDEV's `~/.my.cnf` holds root's password and beats MYSQL_PWD.

- Manual sign-in: an expanded, running container gets a line after it: "Sign-in refused. Click to
  enter user and password." (red, when loading failed with an authentication error), "Signed in as
  <user>. Click to change." (accent) or "Sign in as another user…" (dim). The form replaces the main
  area: Host (hint: seen from inside the container), Port (empty: 3306 or 5432), User, Password
  (masked; Enter tests), Database, then **Test connection** (runs `SELECT VERSION(), CURRENT_USER()`
  and shows "Connected: 8.4.13 as db@%" in green or the error in red), **Use this sign-in** (solid),
  **Back to automatic sign-in** (when a typed sign-in is in use) and **Cancel**. Host and port must be
  plain (letters, digits, `.`, `-`, `_`, `:`; port 1–65535) because they go into the script. The
  password stays in the tab's memory only. For each command it is written to a new random file in
  `data/db-explorer/secrets/<tab id>/` (folder 700), and the command runs as
  `sh -c 'DBX_PW="$(cat "$1")"; rm -f "$1"; export DBX_PW; shift; exec docker "$@"'` with
  `docker exec -e DBX_PW`: the file is gone before docker starts, and the password is never in a command
  line. `close()` drops it from memory and removes the folder; at start, folders older than a day go.
- Remember: a switch "Remember in the system keyring" above the buttons, usable only when
  `command -v secret-tool` succeeds. Without it the switch is grey and a yellow line says how to install
  it (apt `libsecret-tools`, dnf/pacman `libsecret`; on macOS: not available yet). On **Use**, the
  password goes to `secret-tool store --label="DB Explorer: <user> on <container>" service
  herdr-db-explorer container <id> user <user>` through standard input (the read-and-delete file), and
  `data/db-explorer/signins.json` gets {container, host, port, user, database, password: true}. At
  discovery, a saved entry becomes the container's sign-in; the password is looked up with
  `secret-tool lookup` at the first query and kept in memory. The sidebar line says "(remembered)".
  Turning the switch off, another user, or **Back to automatic sign-in** clears the keyring entry and
  the file entry.

## Built from

- `main.js`: the view. `v_virtual_list` for the sidebar (clicks through `on_item_click`); the
  grids draw their own rows, `InputState` for the filter and search, `EditorState`/`Editor` for SQL,
  `exec("docker", …)`, `notify` for "Copied", `localStorage`.
- `diagram.js`: the layout, pure functions. `diagram-view.js`: the Diagram tab, boxes and line
  segments as absolutely placed divs (`.absolute().left().top()`) inside one `overflow_hidden` area
  with an explicit size from `on_size_change`, moved by a pan offset (a scroll area cannot be moved
  from code).
- `update.js`: the check for new versions and the update; `version.js`: version and tag parsing,
  pure functions.
- `logic.js`: everything that can run under `node --test`: discovery, sign-in, scripts, parsers,
  SQL for the three engines, the SQLite helper (`SQLITE_PY`), the statement splitter, the read-only check, the tree rows.
- `mod.json`: `place: none` and a palette entry. `refresh.svg`.
- Credits: adapted from herdr-postgres by Thies Edeling (MIT).

## Watch out

- `mariadb:11` images have no `mysql` binary: the script tries `mariadb` first.
- `max_execution_time` exists only in MySQL; MariaDB rejects it. Do not add it to the shared setup.
- `--safe-updates` also sets `max_join_size` and breaks reads of big tables. Use `sql_select_limit`.
- zsh does not split unquoted variables; build argument lists in code, not in shell strings.
- `herdr-app check` runs `init()`: every `docker` call goes through a `checking()` guard, and the
  SQLite search too.
- `exec` cannot set environment variables. Give the Python helper its values as arguments.
- In SQLite, `LIKE` has no escape character unless the query names one: `ESCAPE '\'`.
- `sqlite3.connect` with a `file:` URI needs `uri=True`, and the path must be URL-quoted.
- A virtual list refuses click handlers inside rows. Use one `on_item_click` on the list.
- Do not put a vertical list inside a sideways scroll area: the list turns a sideways wheel or
  touchpad move into a vertical scroll and keeps it, so the area never scrolls sideways. The
  grids scroll both axes in one `on_scroll_wheel` handler instead.
- The diagram's scroll area needs an explicit width and height; with only `flex_1()` nothing shows.
- Normalise y by the smallest y, not by min(0, …): the neighbour pull can move the whole stack down.
- A mod folder linked with `ln -s` does not reload copies that are already open. Open a new tab.
- Herdr stops mod script that runs longer than about 50 ms at a time, in `render` and in `cx.spawn`
  tasks alike ("This view could not be re-rendered … interrupted"). The window's script engine is about
  3 times slower than Node.js. Keep each piece of work in the window short. Run large layouts outside.
- Look for Node.js or Bun once, and give every caller the same promise: the quick layout and the
  untangle search ask at the same time, and a caller that gets "none" runs the work in the window.
- `untangle-cli.mjs` must not call `process.exit` after `stdout.write`: the process ends before the
  pipe takes the output, and the app gets only the first 64 KiB.

## Done when

- The sidebar lists every database container with its project and folder, and running ones expand
  to their databases and tables. The SQLite files of the spaces show under their projects, and
  open to their tables.
- A table shows its first rows, a search narrows them, and a row click opens the inspector.
- Structure shows columns, indexes and foreign keys, and a foreign key opens its target table.
- `SELECT` runs and shows rows with a count and a time; `DELETE` is refused until
  **Allow changes** is on, and the server refuses a write in read-only mode too.
- The diagram of a database with foreign keys shows boxes and orthogonal lines that start at the
  foreign key row and end at the referenced row, with no overlapping boxes; Fit shows all of it.
- A drag moves the diagram, and Esc leaves Around.
- With an older version in `mod.json`, the sidebar offers the newest release, and **Update** installs it.
- `npm test` passes.
