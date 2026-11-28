import assert from "node:assert/strict";
import { test } from "node:test";

import type { AgentArch, AgentPlatform } from "../lib/agents/targets";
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

  const expected: Array<[AgentPlatform, AgentArch]> = [
    ["windows", "amd64"],
    ["windows", "arm64"],
    ["linux", "amd64"],
    ["linux", "arm64"],
  ];

  for (const [os, arch] of expected) {
    const packages = nativePackages(os, arch);
    assert.ok(packages.length > 0, `${os} ${arch} has at least one installer`);
    for (const pkg of packages) {
      assert.equal(pkg.os, os);
      assert.equal(pkg.arch, arch);
      assert.ok(pkg.url.startsWith(AGENT_RELEASE.base + "/"), pkg.url);
      assert.ok(pkg.url.endsWith(encodeURIComponent(pkg.file)), pkg.url);
    }
  }

  assert.match(agentReleasePage() ?? "", /\/releases\/tag\/agent-v/);
});
