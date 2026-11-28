// Versions and tags, without input or output, so the tests can run them.

// "v1.4.0" or "1.4.0" → [1, 4, 0]; a pre-release ("1.4.0-beta.1") or other text → null.
export function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// Below zero when a is older than b, zero when they are the same, above zero when a is newer.
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// The newest release in the output of `git ls-remote --tags`: "<sha>\trefs/tags/v1.4.0" per line.
// Pre-releases are left out, so nobody is asked to install one.
export function newestTag(lsRemote) {
  let best = null;
  for (const line of String(lsRemote ?? "").split("\n")) {
    const tag = line.split("\t")[1]?.replace(/^refs\/tags\//, "").replace(/\^\{\}$/, "");
    if (!tag || !parseVersion(tag)) continue;
    if (!best || compareVersions(tag, best) > 0) best = tag;
  }
  return best ? best.replace(/^v/, "") : null;
}

// Should the sidebar say that a new version is available?
export function updateAvailable(current, latest, skipped) {
  if (!parseVersion(current) || !parseVersion(latest)) return false;
  if (skipped && compareVersions(latest, skipped) <= 0) return false;
  return compareVersions(latest, current) > 0;
}
