# DB Explorer for Herdr

> Tested with MySQL 8.0 and 8.4, MariaDB 11 and PostgreSQL 17, in Docker and DDEV, and with SQLite
> 3.45 files, on Linux.
> Please report problems in the issues.

![DB Explorer: browse a table, run SQL, a refused DELETE, the database diagram](media/demo.gif)

A database browser for the [Herdr](https://herdr.dev) app. It finds the MySQL, MariaDB and
PostgreSQL databases in your Docker containers and the SQLite files in your projects, and shows their
tables, columns and rows next to your terminals and agents. You can also run SQL.

If DB Explorer helps you, please star this repository. The [Herdr gallery](https://herdr.dev/gallery/?type=mods)
sorts mods by stars, so a star helps other people find it.

## What it does

- **Finds your databases.** It lists every MySQL, MariaDB and PostgreSQL container, also stopped
  ones, grouped by project. The project comes from the DDEV and Docker Compose labels. For a
  container without labels, it comes from the folder that a container on the same network mounts.
- **Finds your SQLite files.** It looks in the folders of your Herdr spaces and terminals, 4 levels
  deep, for files that end in `.sqlite`, `.sqlite3`, `.db`, `.db3` or `.s3db` and start with the SQLite
  header. It does not look in the home folder itself, in hidden folders, or in `node_modules`, `vendor`,
  `venv`, `target`, `dist` and `build`. A file shows under the project of its git repository (or of
  the Compose project in that folder), with its path in the project, for example `database/app.sqlite`.
  To add another file, drop it on the sidebar. A dropped file stays in the list; click the line under
  it to remove it. SQLite needs Python 3 (`python3`), which runs the queries with its built-in
  `sqlite3` module.
- **Starts with your project.** When it opens, it looks at the folder of the Herdr space you are in
  and the folders of its terminals. If a database container belongs to that project, that project
  comes first in the sidebar, marked **this project**, and its first running container opens. All
  other databases follow under **Other databases**. If no container belongs to the project, a
  message says so.
- **Needs no passwords and no client programs.** It runs `mysql`, `mariadb` or `psql` inside the
  container with `docker exec`. The password stays in the container: the command names the
  environment variable that holds it (`MYSQL_ROOT_PASSWORD`, `POSTGRES_PASSWORD` and others).
  DDEV databases use the DDEV defaults.
- **Browses.** Databases, tables and views with their estimated row counts. PostgreSQL partitions
  show as one table, as PostgreSQL treats them: the table shows how many partitions it has, and the
  sum of their rows and sizes. The first 200 rows of
  a table, with a search in all columns. Click a row to see all its values; click a value to copy it.
- **Shows the structure.** Columns with types, keys, defaults and comments. Indexes. Foreign keys,
  with a link to the table they point to.
- **Runs SQL.** An editor with syntax highlighting. Ctrl+Enter (or **Run**) runs the selection, or
  the statement under the cursor. Each database keeps its own SQL text. Results show up to 1,000 rows.
- **Draws the database diagram.** Tables as boxes with their columns, keys and types; foreign keys as
  lines with only horizontal and vertical segments. Draw all tables, or one table with its neighbours
  ("Around"), with 1, 2 or 3 levels of neighbours; click a table in the diagram to move the centre
  there. A click on a table in the diagram selects it and lights up its lines. Right-click a table, or
  click its **⋯**, for its menu: **Show neighbours**, **Open data**, **Open structure**, **Query in SQL**,
  **Copy name** and **Reset position**. In the Diagram tab, a click on a table in the sidebar keeps the diagram and moves that
  table to the middle. To go back to all tables, click **All tables** or press Esc.
  Drag a table to move it; its lines are drawn again, and **Reset positions** puts the tables back.
  To move several tables, drag on an empty part of the diagram to draw a selection box (Shift+click
  adds or removes one table), then drag one of them. Esc or a click on an empty part clears the selection.
  After you add or change tables, click **Load again** (the sidebar's refresh button and a statement
  in the SQL tab that changes the database also make the diagram read the tables again). **Full
  screen** hides the sidebar and the tabs, so the diagram and its bar fill the tab; Esc goes back.
  Moved tables are kept per drawing. Hold Space and drag with the mouse to move the diagram, as in Figma; the wheel moves it too
  (Shift+wheel: sideways). Zoom with the buttons, Ctrl+wheel or a pinch (5% to 200%); **Fit** zooms in or out until
  the whole diagram fits, and runs by itself when a new drawing appears. Click a table to put it in focus.
- **Shows as many columns as you need.** A box shows the first 14 columns. **COLUMNS** in the toolbar
  changes all boxes: **Titles** (only the table names), **First 14** or **All**. The tables are then placed
  again. To change one table, click **−** in its title to minimize it, or click "… 12 more columns" to show
  all its columns. The table menu has **Minimize** and **Show all columns** too, for all selected tables.
  The other tables stay where they are, and a larger box goes on top of the boxes below it.
- **Explains itself.** Each group in the diagram toolbar has a label (Layout, Show, Neighbour levels,
  Columns, Zoom), and **?** opens a card that says what each option and each mouse action does.
- **Untangles the diagram.** The default layout moves the tables until their lines cross as little as
  possible: it counts the crossings of the lines as drawn and lowers them with a local search, then
  orders the parallel lines in each gap. The toolbar shows the number of crossings. A schema whose
  relationships form a planar graph gets none; for the others no layout can reach zero, and the search
  finds a low count. It runs in Node.js or Bun when one is installed (fast, and the window stays free),
  else in the app, for at most 15 seconds. Finished drawings are kept per schema in
  `~/.config/herdr-app/data/db-explorer/layouts/`. **Layered** switches to the quick layered layout.
- **Clusters the diagram.** **Clustered** puts every table that has only one neighbour right next to
  that neighbour: lookups on its left, detail tables on its right, in the order of the rows their lines
  start from, so these lines cannot cross. Then it untangles the remaining tables as clusters. It suits
  whole schemas; for one table with its neighbours, **Untangled** is often more compact. By default
  the diagram picks Clustered for all tables and Untangled around one table.
- **Exports the diagram.** **Export** saves the whole diagram as SVG and as a PNG at up to twice its
  size in `~/Pictures/DB Explorer/`. The PNG needs `rsvg-convert`, ImageMagick, Inkscape, or Chrome
  or Chromium (run headless with its own profile).
- **Is read-only by default.** Statements that change data run only after you switch on
  **Allow changes**. The server enforces read-only mode too
  (`SET SESSION TRANSACTION READ ONLY` for MySQL and MariaDB,
  `default_transaction_read_only` for PostgreSQL; a SQLite file opens with `mode=ro` and
  `PRAGMA query_only`), so a write cannot slip through.
  The switch goes off again when you pick another container.
- **Signs in by hand when it has to.** When a container refuses the automatic sign-in, its line in the
  sidebar says so; click it to enter host, port, user, password and database, then **Test connection**
  (it shows the server version and the user, or the exact error) and **Use this sign-in**. Any container
  also offers **Sign in as another user…**. The host is seen from inside the container: empty means its
  own server, and another host works when the container's network reaches it. By default the password
  stays only in the tab's memory and is forgotten when the tab closes. **Remember in the system keyring**
  keeps it in GNOME Keyring or KWallet instead (it needs `secret-tool`; the form says how to install it
  when it is missing). The password is never stored in a plain file and never appears in a command line.
- **Starts stopped containers.** Expand a stopped container and click the line to start it.

The animation uses fictional data. [media/demo.mp4](media/demo.mp4) is the same animation in
1080p.

## Security

DB Explorer opens your databases without asking for a password. Before you use it at work, know what
that means.

**What it does not add.** It connects with `docker exec`. On Linux, anyone who can run `docker` already
has root-level control of the computer: `docker inspect` shows every container's passwords in plain
text, and `docker exec` opens a shell in any container. DB Explorer uses that access; it does not create
it. It stores no passwords (the command names only the variable that holds one), opens no network port
and sends no data off the computer. A SQLite file is read by `python3` on this computer, as you; the mod
reads the first 16 bytes of the files whose names look like SQLite files, to check them. Its only network request is the check for new versions (see
[Update](#update)): once a day, `git ls-remote` reads the list of release tags from GitHub. To stop it,
click **Stop checking**.

**What it protects against.**

- **Docker that talks to another machine.** When the Docker context or `DOCKER_HOST` points anywhere
  but a local socket (`ssh://`, `tcp://`, a tunnel included), a red banner says so, and no query runs
  until you click **Allow this connection**. The choice is kept per context and address in
  `~/.config/herdr-app/data/db-explorer/allowed-docker.json`; **Forget** takes it back.
- **Containers that look like production.** A name, project or label with `prod`, `production`, `prd` or
  `live`, or an environment such as `APP_ENV=production`, gives the container a red **prod** badge.
  It connects only after you click the line under it, once per session, and then read-only.
- **More rights than needed.** Reads use the application's own user when the container has one
  (`MYSQL_USER`, `MARIADB_USER`, DDEV's `db`), so browsing sees what the application sees. Root is used
  only after you switch on **Allow changes**. The container's tooltip says who reads and who writes.
  PostgreSQL images have no second user, so there it stays the image's user.
- **Typed passwords.** A password from the sign-in form lives only in the tab's memory. For each query
  it is written to a new file in a private folder (mode 700); the shell reads the file and deletes it at
  once, before docker starts, and `docker exec -e DBX_PW` passes the password into the container. So no
  password file stays on disk, and the password never appears in a command line or the process list.
  While the query runs, the password is in the environment of that process inside the container, where
  only the container's root can read it. Closing the tab forgets it, unless you chose **Remember in the
  system keyring**: then the password is in your keyring (libsecret, through `secret-tool`, which reads
  it from standard input), and `~/.config/herdr-app/data/db-explorer/signins.json` holds only host,
  port, user and database. There is no plain-text fallback: without a keyring, nothing is remembered.
  Remembering is not available on macOS yet.
- **Mistakes.** Every session is read-only unless **Allow changes** is on, and the database server
  enforces it.

**What stays your responsibility.**

- Local copies of production data are still easy to see: lock your screen, and mind screen sharing
  and screenshots.
- On a computer shared by several users, others can see the SQL text of a running query in the process
  list (never the passwords).
- The database sees the container's own users, so its logs cannot tell who used DB Explorer. If your
  company needs that, use its approved database tools instead.

## Install

You need the Herdr app, and Docker for databases in containers. These programs are optional:

- **Python 3** (`python3`) opens SQLite files. Most Linux and macOS computers have it.

- **Node.js or Bun** makes the diagram layouts faster and keeps the window free while they run. A
  diagram of more than about 50 tables needs one of them.
- **secret-tool** lets the sign-in form remember passwords in your system keyring
  (`sudo apt install libsecret-tools`; Fedora `sudo dnf install libsecret`; Arch `sudo pacman -S libsecret`).
  Without it, typed sign-ins work and are forgotten when the tab closes.

### With your agent (the Herdr way)

In a terminal inside Herdr, give your coding agent this prompt. Use the copy button at the right of the box:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/AlexJoom/herdr-db-explorer
```

The agent reads [RECIPE.md](RECIPE.md) and all the files, copies the mod into
`~/.config/herdr-app/mods/db-explorer`, checks it and opens it in a tab. The mod opens in a tab of its
own, so your layout does not change.

### By hand

1. Copy the mod into Herdr and check it:
   ```sh
   git clone https://github.com/AlexJoom/herdr-db-explorer.git
   cp -r herdr-db-explorer/mods/db-explorer ~/.config/herdr-app/mods/
   herdr-app check ~/.config/herdr-app/mods/db-explorer
   ```
2. Open it:
   ```sh
   herdr-app do tab.new --mod db-explorer --name "DB Explorer"
   ```
   Later, the command palette (Ctrl+Shift+P) has a **DB Explorer** entry. To open it with a key, merge
   `keys.json` into `~/.config/herdr-app/keys.json` (it binds Ctrl+Shift+D).

To work on the mod, link the folder instead of copying it
(`ln -s "$PWD/herdr-db-explorer/mods/db-explorer" ~/.config/herdr-app/mods/db-explorer`). Herdr does
not reload tabs that are already open from a linked folder: open a new tab after a change.

### Update

DB Explorer tells you when a new version is available. Once a day at most, it reads the release tags
of this repository from GitHub (`git ls-remote --tags`; nothing else is sent). When a release is newer
than the version in your `mod.json`, a box at the top of the sidebar shows:

- **Update** downloads that release (its tag only, with `git clone --depth 1`), checks that its
  `mod.json` has the expected version and that `herdr-app check` passes, and then puts it in place of
  the mod folder. If a step fails, the old folder stays. Then open a new DB Explorer tab.
- **What's new** opens the release notes. [CHANGELOG.md](CHANGELOG.md) has all versions.
- **Not now** says nothing more until a newer version.
- **Stop checking** turns the check off. To turn it on again, delete
  `~/.config/herdr-app/data/db-explorer/updates.json`.

When the mod folder is a link to a clone, there is no **Update** button: run `git pull` in the clone
and open a new tab.

To update by hand: run `git pull` in your clone, copy the folder again, and open a new tab.

### Remove it

Close its tabs and delete `~/.config/herdr-app/mods/db-explorer/`. Its data is in
`~/.config/herdr-app/data/db-explorer/` (saved diagram layouts, allowed Docker connections, remembered
sign-ins without passwords, dropped SQLite files, the last check for new versions); delete that folder too. Remembered passwords are in your keyring:
`secret-tool clear service herdr-db-explorer`. If you merged `keys.json`, remove its two keys.

### Open a table directly

Other tools and links can open a container, a database, a table, a view or a query:

```sh
herdr-app do tab.new --mod db-explorer --name "wp_posts" \
  --props '{"container":"ddev-mysite-db","database":"db","table":"wp_posts","tab":"structure"}'
```

For a SQLite file, `container` is `sqlite:` and the full path of the file, and the database is `main`.
`tab` is `data`, `structure`, `sql` or `diagram`. `"help": true` opens the diagram's help card. `sql` puts a query in the editor and runs it.
`diagram` is `all` or `around`, `depth` is the number of levels around a table (1 to 3), `layout` is `untangled`, `clustered` or `layered`, `columns` is `min` (titles only), `some` (the first
14) or `all`, and
`"export": true` saves the diagram once it is drawn.

### Results on real schemas

Crossings of the drawn lines, with the 15-second limit, in Node.js:

| Schema | Tables | Links | Layered | Untangled | Clustered |
|---|---|---|---|---|---|
| Case management app | 57 | 61 | 613 | 20 | **4** |
| Volunteer management app | 89 | 122 | 2,243 | 121 | **34** |
| Volunteer management app, around one table | 37 | 36 | 370 | **0** | 7 |
| Error tracker, partitions as one table | 72 | 102 | 1,788 | 55 | **39** |

In Clustered, a table with one link sits a median 43 px from its neighbour (Untangled: 165 to 542 px).
The first, second and last graph are not planar, so no layout can draw them without crossings. By
default the diagram uses Clustered for all tables and Untangled around one table.

## Limits

- Only Docker containers and SQLite files on this computer. Databases on other servers are not supported yet.
- SQLite tables show no row counts or sizes in the sidebar, and a SQLite foreign key has no name.
- A SQLite file in a folder that is not in a Herdr space, or deeper than 4 levels, shows only after you drop it on the sidebar.
- MySQL and MariaDB show no column names for a query with no rows.
- Values are cut at 500 characters in the table view.
- A diagram of more than 120 tables is drawn only after you confirm it.
- Each query starts a `docker exec`, so a query takes about half a second or more.

## Credits

The idea, the sidebar layout, the table grid and parts of the logic (the CSV parser, the PostgreSQL
catalog queries, the row query with search and the column widths) come from
[herdr-postgres](https://github.com/tedeling/herdr-postgres) by **Thies Edeling**, under the MIT
License. Thank you.

The diagram uses the method of the [DBeaver](https://github.com/dbeaver/dbeaver) diagram (Apache
License 2.0): a layered graph layout in the Sugiyama style, as in Eclipse Draw2D's
`DirectedGraphLayout`, with orthogonal connections. `diagram.js` is a new implementation of that
method in JavaScript; it contains no DBeaver code.

## Development

```sh
npm test        # node --test, no dependencies
```

[RECIPE.md](RECIPE.md) is the brief to build this mod from scratch.
[RELEASING.md](RELEASING.md) says how to release a new version.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Versions up to 1.9.1 were released
under the MIT License.
