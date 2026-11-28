# Releasing a new version

A Herdr mod from GitHub is a copy in `~/.config/herdr-app/mods/<name>/`. Herdr does not update it.
So each mod tells its users about new versions itself. Do these steps for every release.

## 1. Choose the number

Use `MAJOR.MINOR.PATCH`:

- PATCH (1.4.0 → 1.4.1): only fixes.
- MINOR (1.4.0 → 1.5.0): new features; old data and settings still work.
- MAJOR (1.4.0 → 2.0.0): a change that needs work from the user.

## 2. Change the files

1. Set `"version"` in `mods/db-explorer/mod.json` and in `package.json`.
2. Add the version at the top of `CHANGELOG.md`, with the date and what is new for the user.
3. Run `npm test` and `herdr-app check mods/db-explorer`. If `update.js` or `version.js` changed, also
   run `scripts/test-update.sh`.
4. Commit: `release: 1.5.0`.

## 3. Tag and release

```sh
git tag -a v1.5.0 -m "DB Explorer 1.5.0"
git push origin main v1.5.0
gh release create v1.5.0 --title "DB Explorer 1.5.0" --notes "<the CHANGELOG entry>"
```

The tag must be `v` + the version in `mod.json`. **Update** refuses a download whose `mod.json` says
another version. Tags with a pre-release part (`v1.5.0-beta.1`) are not offered to users.

## 4. Check

- `git ls-remote --tags --refs https://github.com/AlexJoom/herdr-db-explorer.git` shows the new tag.
- `scripts/test-update.sh github` passes: a copy at 0.0.1 updates to the new release.
- In an installed copy with an older version, the sidebar shows the new version, and **Update**
  installs it. To test again, delete `~/.config/herdr-app/data/db-explorer/updates.json` (the check
  runs at most once a day).

## The same pattern for other mods

1. `"version"` in `mod.json`, a `CHANGELOG.md`, and a tag `vX.Y.Z` with a GitHub release for each version.
2. A check in the mod: at most once a day, `git ls-remote --tags --refs <repo>.git`; keep the time and
   the result in `data/<mod>/updates.json`; skip it while `checking()` is true. When a newer release is
   available, show it with **Update**, **What's new**, **Not now** and **Stop checking**. Say in the
   README that this is the mod's only network request, and how to turn it off.
3. **Update**: clone only that tag (`git clone --depth 1 --branch vX.Y.Z`), check that its `mod.json`
   has that version, run `herdr-app check` on it, move the old folder aside, copy the new one, and put
   the old one back if the copy fails. A mod folder that is a link gets no Update button: say
   "run `git pull` in <target>". After the update, ask the user to open a new tab.

`mods/db-explorer/update.js` and `version.js` implement this; copy them and change `REPO` and `NAME`.
