# DB Explorer for Herdr

> Tested with MySQL 8.0 and 8.4, MariaDB 11 and PostgreSQL 17, in Docker and DDEV, on Linux.
> Please report problems in the issues.

![DB Explorer: browse a table, run SQL, a refused DELETE, the database diagram](media/demo.gif)

A database browser for the [Herdr](https://herdr.dev) app. It finds the MySQL, MariaDB and
PostgreSQL databases in your Docker containers, and shows their tables, columns and rows next to
your terminals and agents. You can also run SQL.

## What it does

- **Finds your databases.** It lists every MySQL, MariaDB and PostgreSQL container, also stopped
  ones, grouped by project. The project comes from the DDEV and Docker Compose labels. For a
  container without labels, it comes from the folder that a container on the same network mounts.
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
  there. Zoom with the buttons, Ctrl+wheel or a pinch (5% to 200%); **Fit** zooms in or out until
  the whole diagram fits, and runs by itself when a new drawing appears. Click a table to put it in focus.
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
  `default_transaction_read_only` for PostgreSQL), so a write cannot slip through.
  The switch goes off again when you pick another container.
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
and sends nothing off the computer.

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

You need Docker and the Herdr app.

```sh
git clone https://github.com/AlexJoom/herdr-db-explorer.git
ln -s "$PWD/herdr-db-explorer/mods/db-explorer" ~/.config/herdr-app/mods/db-explorer
herdr-app check ~/.config/herdr-app/mods/db-explorer
herdr-app do tab.new --mod db-explorer --name "DB Explorer"
```

You can also copy the folder instead of linking it. The command palette (Ctrl+Shift+P) has a
**DB Explorer** entry. To open it with a key, merge `keys.json` into
`~/.config/herdr-app/keys.json`.

### Open a table directly

Other tools and links can open a container, a database, a table, a view or a query:

```sh
herdr-app do tab.new --mod db-explorer --name "wp_posts" \
  --props '{"container":"ddev-mysite-db","database":"db","table":"wp_posts","tab":"structure"}'
```

`tab` is `data`, `structure`, `sql` or `diagram`. `sql` puts a query in the editor and runs it.
`diagram` is `all` or `around`, `depth` is the number of levels around a table (1 to 3), `layout` is `untangled`, `clustered` or `layered`, and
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

- Only Docker containers on this computer. Databases on other servers are not supported yet.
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

## License

MIT. See [LICENSE](LICENSE).
