#!/bin/sh
# Tests update.js outside Herdr: the check for new versions and the Update steps.
#   scripts/test-update.sh          against a fake local repository with release v9.9.9
#   scripts/test-update.sh github   against the real GitHub releases (the newest tag must have "version" in mod.json)
# It uses a temporary Herdr home; the real ~/.config/herdr-app is never touched.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/home/mods" "$T/harness"
cp -R "$ROOT/mods/db-explorer" "$T/home/mods/"
sed -i.bak 's/"version": "[^"]*"/"version": "0.0.1"/' "$T/home/mods/db-explorer/mod.json"
cp "$ROOT/mods/db-explorer/update.js" "$ROOT/mods/db-explorer/version.js" "$T/harness/"
sed -i.bak 's|from "herdr"|from "./herdr-shim.js"|' "$T/harness/update.js"

if [ "${1:-}" != "github" ]; then
  # A fake "GitHub": the current files tagged v9.9.9, plus a pre-release tag that must be ignored.
  mkdir "$T/src" && cp -R "$ROOT/mods" "$T/src/"
  sed -i.bak 's/"version": "[^"]*"/"version": "9.9.9"/' "$T/src/mods/db-explorer/mod.json"
  (cd "$T/src" && git init -q && git add . && git -c user.email=t@t -c user.name=t commit -qm test \
    && git tag v9.9.9 && git tag v10.0.0-beta.1 && git clone -q --bare . "$T/fake.git")
  sed -i.bak "s|^export const REPO = .*|export const REPO = \"$T/fake\";|" "$T/harness/update.js"
fi

cat > "$T/harness/herdr-shim.js" <<SHIM
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
export const appHome = () => "$T/home";
export const checking = () => false;
export const exec = (cmd, args = [], o = {}) => new Promise((res) => execFile(cmd, args, { timeout: o.timeout },
  (e, stdout, stderr) => res({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout, stderr })));
export const readTextFile = (p) => readFile(p, "utf8");
export const writeTextFile = (p, t) => writeFile(p, t);
SHIM

cat > "$T/harness/run.mjs" <<'JS'
import { checkForUpdate, installVersion } from "./update.js";
const fail = (m) => { console.error(`FAIL: ${m}`); process.exit(1); };
const u = await checkForUpdate();
if (!u || u.kind !== "copy") fail(`no update offered: ${JSON.stringify(u)}`);
console.log(`offered ${u.current} -> ${u.latest}`);
await installVersion(u.latest);
if (await checkForUpdate({ force: true })) fail("still offered after the update");
console.log(`installed ${u.latest}`);
JS
node "$T/harness/run.mjs"
test ! -e "$T/home/mods/db-explorer.old" || { echo "FAIL: the .old folder stayed"; exit 1; }
test ! -e "$T/home/data/db-explorer/update" || { echo "FAIL: the download folder stayed"; exit 1; }

# A mod folder that is a link gets no update.
rm -f "$T/home/data/db-explorer/updates.json"
mv "$T/home/mods/db-explorer" "$T/linked"
sed -i.bak 's/"version": "[^"]*"/"version": "0.0.1"/' "$T/linked/mod.json"
ln -s "$T/linked" "$T/home/mods/db-explorer"
cat > "$T/harness/link.mjs" <<'JS'
import { checkForUpdate, installVersion } from "./update.js";
const u = await checkForUpdate();
if (u?.kind !== "link") { console.error("FAIL: the link was not seen"); process.exit(1); }
try { await installVersion(u.latest); console.error("FAIL: a link was updated"); process.exit(1); } catch { console.log("link refused"); }
JS
node "$T/harness/link.mjs"
test -L "$T/home/mods/db-explorer" || { echo "FAIL: the link was replaced"; exit 1; }
echo "PASS"
