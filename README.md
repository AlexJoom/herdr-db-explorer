# DB Explorer for Herdr

> **Alpha.** It works on the databases it was tested with (MySQL 8.0 and 8.4, MariaDB 11,
> PostgreSQL 17, in Docker and DDEV). Expect rough edges, and please report them.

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
- **Browses.** Databases, tables and views with their estimated row counts. The first 200 rows of
  a table, with a search in all columns. Click a row to see all its values; click a value to copy it.
- **Shows the structure.** Columns with types, keys, defaults and comments. Indexes. Foreign keys,
  with a link to the table they point to.
- **Runs SQL.** An editor with syntax highlighting. Ctrl+Enter (or **Run**) runs the selection, or
  the statement under the cursor. Each database keeps its own SQL text. Results show up to 1,000 rows.
- **Draws the database diagram.** Tables as boxes with their columns, keys and types; foreign keys as
  lines with only horizontal and vertical segments. A referenced table sits left of the tables that
  point to it. Draw all tables, or one table with its neighbours ("Around"). Zoom with the buttons,
  Ctrl+wheel or a pinch; **Fit** shows the whole diagram. Click a table to put it in focus.
- **Is read-only by default.** Statements that change data run only after you switch on
  **Allow changes**. The server enforces read-only mode too
  (`SET SESSION TRANSACTION READ ONLY` for MySQL and MariaDB,
  `default_transaction_read_only` for PostgreSQL), so a write cannot slip through.
  The switch goes off again when you pick another container.
- **Starts stopped containers.** Expand a stopped container and click the line to start it.

The animation uses fictional data. [media/demo.mp4](media/demo.mp4) is the same animation in
1080p.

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

## Limits

- Only Docker containers on this computer. Databases on other servers are not supported yet.
- MySQL and MariaDB show no column names for a query with no rows.
- Values are cut at 500 characters in the table view.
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
