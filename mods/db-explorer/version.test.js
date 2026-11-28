import { test } from "node:test";
import assert from "node:assert/strict";
import { compareVersions, newestTag, parseVersion, updateAvailable } from "./version.js";

test("parseVersion reads plain versions and refuses pre-releases", () => {
  assert.deepEqual(parseVersion("v1.4.0"), [1, 4, 0]);
  assert.deepEqual(parseVersion("1.10.2"), [1, 10, 2]);
  assert.equal(parseVersion("0.1.0-alpha.1"), null);
  assert.equal(parseVersion(undefined), null);
});

test("compareVersions compares numbers, not text", () => {
  assert.ok(compareVersions("1.10.0", "1.9.0") > 0);
  assert.ok(compareVersions("1.3.0", "v1.4.0") < 0);
  assert.equal(compareVersions("1.4.0", "v1.4.0"), 0);
});

test("newestTag finds the newest release tag", () => {
  const out = [
    "89339f\trefs/tags/v0.1.0-alpha.1",
    "229559\trefs/tags/v1.0.0",
    "c12429\trefs/tags/v1.10.0",
    "835592\trefs/tags/v1.9.0",
    "835593\trefs/tags/v1.9.0^{}",
    "aaaaaa\trefs/tags/v2.0.0-beta.1",
  ].join("\n");
  assert.equal(newestTag(out), "1.10.0");
  assert.equal(newestTag(""), null);
});

test("updateAvailable respects a skipped version", () => {
  assert.equal(updateAvailable("1.3.0", "1.4.0", null), true);
  assert.equal(updateAvailable("1.4.0", "1.4.0", null), false);
  assert.equal(updateAvailable("1.3.0", "1.4.0", "1.4.0"), false);
  assert.equal(updateAvailable("1.3.0", "1.5.0", "1.4.0"), true);
  assert.equal(updateAvailable(null, "1.4.0", null), false);
});
