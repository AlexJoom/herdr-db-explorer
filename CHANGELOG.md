# Changelog

All versions of DB Explorer. Each version has a tag `vX.Y.Z` and a GitHub release with the same notes.
The version in `mods/db-explorer/mod.json` is the version of the files.

## 1.9.1 (2026-12-05)

- **"This project" follows your terminal.** Before, the folder of the space came first. That folder is
  only where new terminals start, so it could name another project. Now the folders of the terminals
  come first: the focused one, then those of the open tab. The space's folder comes last.

## 1.9.0 (2026-12-05)

- **SQLite files.** DB Explorer finds the SQLite files in the folders of your Herdr spaces and
  terminals, and shows them under their projects, next to the containers. Browse their tables, look
  at the structure, run SQL and draw the diagram, as for MySQL and PostgreSQL.
- **Drop a file on the sidebar** to add a SQLite file from another folder. It stays in the list until
  you remove it.
- SQLite files open read-only. **Allow changes** lets statements change them.
- SQLite needs Python 3 (`python3`). Most Linux and macOS computers have it.

## 1.8.3 (2026-12-04)

- **The data grid scrolls sideways.** Before, you could not see the columns on the right. Now
  Shift+wheel or a sideways touchpad move scrolls the grid sideways. A scroll bar at the bottom and
  on the right shows when the data does not fit. The header and the row numbers stay in place. This
  also applies to the SQL results.
- **Structure shows whole comments.** A long column comment wraps onto more lines.

## 1.8.2 (2026-12-03)

- **Untangled diagrams of large databases finish again.** In 1.8.1, the search ran in the window and
  stopped at 100 %. Now it runs in Node.js or Bun again.
- The quick layout of a large database comes complete from Node.js or Bun. Before, its output was
  cut at 64 KiB.
- **Load again shows new tables.** Before, the diagram kept the old drawing until you opened the tab
  again. The sidebar's refresh button and a statement in the SQL tab that changes the database now
  also make the diagram read the tables again.
- **Full screen diagram.** **Full screen** in the diagram bar hides the sidebar and the tabs. Esc or
  **Exit full screen** goes back.

## 1.8.1 (2026-12-03)

- **Large diagrams no longer freeze.** A database with many links, such as 64 tables around one
  table, stopped with "This view could not be re-rendered". The quick layout of more than 20 tables
  now runs in Node.js or Bun, and the count of crossing lines is 8 times faster.

## 1.8.0 (2026-12-03)

- **Minimize a table, or show all its columns.** In the diagram, click **−** in a table's title to
  show only its name. Click "… 12 more columns" to show all its columns. The table menu has
  **Minimize** and **Show all columns** too, and they work on all selected tables.
- **COLUMNS in the diagram toolbar.** **Titles** shows only the table names, **First 14** the first 14
  columns, and **All** every column. The tables are then placed again to make room.

## 1.7.0 (2026-12-03)

- **Starts with your project.** DB Explorer looks at the folder of the Herdr space you are in and the
  folders of its terminals. If a database belongs to that project, the project comes first in the
  sidebar, marked **this project**, and its database container opens. All other databases follow
  under **Other databases**. If there is no match, a message says so.

## 1.6.0 (2026-11-28)

- **A menu for each table in the diagram.** Right-click a table, or click its **⋯**, to show its
  neighbours, open its data or structure, query it in SQL, copy its name, or put it back where the layout drew it.
- **A click on a table selects it** and lights up its lines. Before, a click showed its neighbours at
  once; now **Show neighbours** in the menu does that.
- Picking a table never switches the diagram to "Around" by itself.

## 1.5.1 (2026-11-28)

- **A diagram toolbar you can read.** Each group has a label: Layout, Show, Neighbour levels and Zoom.
  Each choice is one control with joined buttons. The tooltips say more.
- **Help.** **?** opens a card that says what each option and each mouse action does. Esc closes it.
- **Around "notifications"**: the table name is in quotes. The neighbour levels show only in Around.
- The ✕ after **Around** is gone: **All tables** and Esc go back to all tables.

## 1.5.0 (2026-11-28)

- **Hold Space and drag to move the diagram**, as in Figma. The pointer shows a hand while Space is
  held. (In 1.4.0, any drag moved the diagram.)
- **Drag a table to move it.** Its lines are drawn again, and the crossing count changes with it.
  The positions are kept per drawing. **Reset positions** puts the tables back.
- **Select several tables and move them together.** Drag on an empty part of the diagram to draw a
  selection box, or Shift+click tables. Esc clears the selection.
- **Find a table in the diagram.** In the Diagram tab, a click on a table in the sidebar keeps the
  diagram and moves that table to the middle. Before, it opened the Data tab.

## 1.4.0 (2026-11-28)

- **Drag to move the diagram.** Hold the left mouse button and drag. The wheel moves it too
  (Shift+wheel: sideways); Ctrl+wheel and pinch zoom around the pointer.
- **A way back from Around.** Click **✕** next to **Around \<table\>**, or press Esc, to see all tables again.
- **New versions.** Once a day, DB Explorer reads the release tags from GitHub. When a newer release is
  available, the sidebar says so, with **Update**, **What's new**, **Not now** and **Stop checking**.
  **Update** downloads the release, checks it, and installs it in place of the old version.
- `mod.json` has a version number, and this changelog lists all versions.

## 1.3.0 (2026-11-28)

- **Manual sign-in**, when a container refuses the automatic sign-in, with **Test connection**.
- **Typed passwords are not kept on disk** and never appear in a command line.
- **Remember in the system keyring** (optional, with `secret-tool`).
- **Install with your agent**: a prompt in the README.

## 1.2.0 (2026-11-28)

- **Safety for work computers**: a banner for Docker on another machine, a **prod** badge, reads with
  the application's own user, and a Security section in the README.

## 1.1.1 (2026-11-28)

- Long table names fit their box in the diagram and in the export; the export says the level.

## 1.1.0 (2026-11-28)

- **PostgreSQL partitions as one table**, and **neighbours by level** (1, 2 or 3) around a table.

## 1.0.0 (2026-11-28)

- **Untangled** and **Clustered** diagram layouts, a loading card, **Fit** and **Export**.

## 0.1.0-alpha.1 (2026-11-28)

- The first version: databases in Docker containers, tables, structure, SQL and the diagram.
