import assert from "node:assert/strict";
import { test } from "node:test";

import { AGENT_RELEASE, agentReleasePage, nativePackages } from "../lib/agents/packages";

/**
 * The download dialog asks this module one question: is there a native package
 * to offer? Until a release publishes one, the answer has to be no — a link to
 * an asset that was never uploaded is worse than a script that works.
 */
test("no release yet means no native package", () => {
  if (AGENT_RELEASE) return; // a release has been cut; the other test covers it

  assert.deepEqual(nativePackages("windows", "amd64"), []);
  assert.deepEqual(nativePackages("windows", "arm64"), []);
  assert.deepEqual(nativePackages("linux", "amd64"), []);
  assert.deepEqual(nativePackages("linux", "arm64"), []);
  assert.equal(agentReleasePage(), null);
});

test("a published release resolves to real asset URLs", () => {
  if (!AGENT_RELEASE) return;

  const packages = nativePackages("windows", "amd64");
  assert.ok(packages.length > 0, "windows x64 has at least one installer");
  for (const pkg of packages) {
    assert.equal(pkg.os, "windows");
    assert.equal(pkg.arch, "amd64");
    assert.ok(pkg.url.startsWith(AGENT_RELEASE.base + "/"), pkg.url);
    assert.ok(pkg.url.endsWith(encodeURIComponent(pkg.file)), pkg.url);
  }

  // Nothing is invented for an architecture no runner builds for.
  assert.deepEqual(nativePackages("linux", "arm64"), []);
  assert.match(agentReleasePage() ?? "", /\/releases\/tag\/agent-v/);
});
