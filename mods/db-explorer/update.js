// New versions: a check against the GitHub tags once a day, and an update that installs a release.
// The check is the mod's only network request. It sends nothing but the request itself.
import { appHome, checking, exec, readTextFile, writeTextFile } from "herdr";
import { newestTag, parseVersion, updateAvailable } from "./version.js";

export const REPO = "https://github.com/AlexJoom/herdr-db-explorer";
const NAME = "db-explorer";
const DAY = 24 * 60 * 60 * 1000;

const modDir = () => `${appHome()}/mods/${NAME}`;
const dataDir = () => `${appHome()}/data/${NAME}`;
const stateFile = () => `${dataDir()}/updates.json`;

async function readJson(path) {
  try { const text = await readTextFile(path); return text ? JSON.parse(text) : null; } catch { return null; }
}

export async function readState() {
  return (await readJson(stateFile())) ?? {};
}

async function writeState(state) {
  try {
    await exec("mkdir", ["-p", dataDir()]);
    await writeTextFile(stateFile(), JSON.stringify(state, null, 2), await readTextFile(stateFile()).catch(() => null));
  } catch { /* a missed save only means another check tomorrow */ }
}

// The installed version, from this mod's own mod.json.
export async function installedVersion() {
  const v = (await readJson(`${modDir()}/mod.json`))?.version;
  return parseVersion(v) ? v : null;
}

// "copy" (the mod can replace itself) or "link" (a folder linked to a clone: `git pull` there).
async function installKind() {
  const r = await exec("sh", ["-c", 'if [ -L "$1" ]; then readlink -f "$1"; fi', "sh", modDir()]).catch(() => null);
  const target = r?.stdout.trim();
  return target ? { kind: "link", target } : { kind: "copy" };
}

// What the sidebar shows. Null: nothing to say.
// { current, latest, kind, target, notes } when a newer release exists.
export async function checkForUpdate({ force = false } = {}) {
  if (checking()) return null;
  const state = await readState();
  if (state.off) return null;
  const current = await installedVersion();
  if (!current) return null;
  let latest = state.latest ?? null;
  if (force || !state.checked || Date.now() - state.checked > DAY) {
    const r = await exec("git", ["ls-remote", "--tags", "--refs", `${REPO}.git`], { timeout: 15000 }).catch(() => null);
    if (r?.code === 0) {
      latest = newestTag(r.stdout) ?? latest;
      await writeState({ ...state, checked: Date.now(), latest });
    }
  }
  if (!updateAvailable(current, latest, state.skipped)) return null;
  return { current, latest, notes: `${REPO}/releases/tag/v${latest}`, ...(await installKind()) };
}

// "Not now": stay quiet until a version newer than this one.
export async function skipVersion(version) {
  await writeState({ ...(await readState()), skipped: version });
}

// "Stop checking": no more network requests. Delete updates.json to start again.
export async function stopChecking() {
  await writeState({ ...(await readState()), off: true });
}

// Download release `version` (its tag, nothing else), check it, and put it in place of this folder.
// The old folder stays until the new one is complete, and comes back if anything fails.
export async function installVersion(version) {
  if (checking()) throw new Error("The app is checking this mod. It runs no command.");
  if (!parseVersion(version)) throw new Error(`"${version}" is not a release version.`);
  const where = await installKind();
  if (where.kind === "link") throw new Error(`This mod is a link to ${where.target}. Run "git pull" there.`);
  const work = `${dataDir()}/update`;
  const src = `${work}/repo/mods/${NAME}`;
  const run = async (cmd, args, timeout = 120000) => {
    const r = await exec(cmd, args, { timeout });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `${cmd} stopped with code ${r.code}.`);
    return r;
  };
  try {
    await run("rm", ["-rf", work]);
    await run("mkdir", ["-p", work]);
    await run("git", ["-c", "advice.detachedHead=false", "clone", "--quiet", "--depth", "1", "--branch", `v${version}`, `${REPO}.git`, `${work}/repo`]);
    const got = (await readJson(`${src}/mod.json`))?.version;
    if (got !== version) throw new Error(`The download says version ${got ?? "unknown"}, not ${version}.`);
    // herdr-app check reads the new files the way Herdr will; when it is not on the PATH, Herdr checks on load.
    const check = await exec("herdr-app", ["check", src], { timeout: 60000 }).catch(() => null);
    if (check && check.code !== 0) throw new Error(`The new version did not pass "herdr-app check": ${(check.stderr || check.stdout).trim()}`);
    await run("sh", ["-c", [
      'set -e; new="$1"; dir="$2"; old="$2.old"',
      'rm -rf "$old"',
      'mv "$dir" "$old"',
      'if cp -R "$new" "$dir"; then rm -rf "$old"; else rm -rf "$dir"; mv "$old" "$dir"; exit 1; fi',
    ].join("\n"), "sh", src, modDir()]);
    await writeState({ ...(await readState()), latest: version, skipped: null });
  } finally {
    await exec("rm", ["-rf", work]).catch(() => {});
  }
}

// Open a link in the browser.
export async function openLink(url) {
  for (const cmd of ["xdg-open", "open"]) {
    const r = await exec(cmd, [url]).catch(() => null);
    if (r && r.code === 0) return true;
  }
  return false;
}
