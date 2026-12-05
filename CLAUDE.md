# DB Explorer: notes for agents

A database browser mod for the Herdr app. The mod is in `mods/db-explorer/`.

- What the mod does: `README.md`.
- How the mod is built, with each rule and pitfall: `RECIPE.md`. When you change behaviour, change
  `RECIPE.md` in the same commit. Another agent builds the mod from it.
- How to release a version: `RELEASING.md`. It is the only source for the release steps.
- `HANDOFF.md` is a local file, and git ignores it. It can be out of date, and it names local
  containers and client projects. Never commit it, and never copy its details into public files.
  This repository is public.

## How users get new versions

Herdr never updates a mod that was installed from GitHub. The mod is a plain copy in
`~/.config/herdr-app/mods/db-explorer`. So the mod updates itself:

- `update.js` reads the release tags with `git ls-remote` once a day. When a tag is newer than
  `"version"` in `mod.json`, the sidebar shows a notice (`updateBanner()` in `main.js`).
- **Update** installs the files of the tag `v<version>`. It refuses a download whose `mod.json`
  has a different version. Thus each release needs the same version in three places: `mod.json`,
  `package.json` and the tag. `CHANGELOG.md` gives the release notes.
- Users only see tags with the form `vX.Y.Z`. They never see a pre-release tag (`v1.5.0-beta.1`),
  so you can use one to test a release.
- The check is the mod's only network request. If you add a network request, or change this one,
  update the Security section of `README.md`.

## How people find the mod

- The [Herdr gallery](https://herdr.dev/gallery/?type=mods) lists the mod because the repository has
  the topic `herdr-mod`. It updates within one hour after a push.
- The gallery card shows the name (the `# DB Explorer` heading of `RECIPE.md`) and `preview.png`. Its
  blurb is the first paragraph of `RECIPE.md`, and the gallery cuts it at 500 characters.
- The search only filters: a mod shows when the query is in its name, blurb or owner. The order comes
  from the stars (Popular) or from the last push (New), not from the match.
- So keep the words that people search for in the first paragraph of `RECIPE.md`: database, SQL,
  MySQL, MariaDB, Postgres, SQLite, Docker, DDEV, query, schema and diagram. Do not put other text
  before the first heading.
- To see the live data, read `https://assets.herdr.dev/mods/index.json`.

## Before a commit

1. `npm test` and `herdr-app check mods/db-explorer` pass.
2. If you changed `update.js` or `version.js`, `scripts/test-update.sh` passes. It tests the check
   and the update in a temporary Herdr home, against a fake repository. After a release, also run
   `scripts/test-update.sh github`, which tests against the real releases.
3. Try UI changes in the real app:
   - Copy the folder into Herdr:
     `cp -R mods/db-explorer/. ~/.config/herdr-app/mods/db-explorer/`
   - Open a new tab: `herdr-app do tab.new --mod db-explorer --name "DB Explorer"`. Tabs that were
     open before the copy keep the old code.
   - Look at the window: `herdr-app shot <file.png>`.
   - To see the update notice, set an older version in the installed `mod.json`, and delete
     `~/.config/herdr-app/data/db-explorer/updates.json`. The check runs at most once a day, and this
     file records the last check. After the test, put the real version back.

## Commits

- Commit on `main`. The commit message has a type prefix (`feat:`, `fix:`, `docs:`) and a short
  sentence in lowercase, for example `feat: drag to move the diagram, and a way back from Around`.
  A release commit is `release: X.Y.Z`.
- Write the documents and the UI text in ASD-STE100 Simplified Technical English: short sentences,
  one instruction for each sentence, and the active voice.

## The same pattern in other Herdr mods

Each mod of this author gets versions, a changelog, releases, the check and the Update button. For a
new mod, follow "The same pattern for other mods" in `RELEASING.md`, and copy `update.js` and
`version.js`.
