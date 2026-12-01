import assert from "node:assert/strict";
import { test } from "node:test";
import { matchScore } from "../lib/search/suggestions";
import {
  AGENT_TARGETS,
  agentDownloadPath,
  agentInstallCommand,
} from "../lib/agents/targets";

/**
 * The header search box and the agent download menu.
 *
 * Both are small, and both are places where a wrong answer is expensive: a
 * suggestion that outranks the obvious match sends someone to the wrong page,
 * and a download that hands a person the wrong file wastes a server install.
 */

test("an exact title beats a prefix, and a prefix beats a word start", () => {
  const exact = matchScore("databases", "databases");
  const prefix = matchScore("databases board", "databases");
  const wordStart = matchScore("iis databases", "databases");
  const inside = matchScore("mysqldatabases", "databases");

  assert.ok(exact > prefix, `${exact} should beat ${prefix}`);
  assert.ok(prefix > wordStart, `${prefix} should beat ${wordStart}`);
  assert.ok(wordStart > inside, `${wordStart} should beat ${inside}`);
});

test("a query that is not there scores nothing", () => {
  assert.equal(matchScore("tickets", "billing"), 0);
  assert.equal(matchScore("anything", ""), 0);
});

test("hyphenated and dotted names match at the word start", () => {
  // "billing-db" and "billing.api" are the shapes real records have.
  assert.ok(matchScore("billing-db", "db") >= 60);
  assert.ok(matchScore("billing.api", "api") >= 60);
});

test("every operating system offers both processor types", () => {
  for (const os of ["windows", "linux"] as const) {
    const arches = AGENT_TARGETS.filter((target) => target.os === os).map((target) => target.arch);
    assert.deepEqual(arches.sort(), ["amd64", "arm64"]);
  }
});

test("the download path carries the choice the person made", () => {
  assert.equal(agentDownloadPath("linux", "arm64"), "/api/agent/script?os=linux&arch=arm64");
  assert.equal(agentDownloadPath("windows", "amd64"), "/api/agent/script?os=windows&arch=amd64");
});

test("the install command matches the platform it is for", () => {
  const windows = AGENT_TARGETS.find((target) => target.os === "windows" && target.arch === "amd64")!;
  const linux = AGENT_TARGETS.find((target) => target.os === "linux" && target.arch === "arm64")!;

  const windowsCommand = agentInstallCommand(windows, "https://portal.example.com");
  assert.match(windowsCommand, /TaskTornadoAgent\.ps1/);
  assert.match(windowsCommand, /-Install -Portal 'https:\/\/portal\.example\.com'/);
  assert.doesNotMatch(windowsCommand, /--install/);

  const linuxCommand = agentInstallCommand(linux, "https://portal.example.com");
  assert.match(linuxCommand, /TaskTornadoAgent\.sh/);
  assert.match(linuxCommand, /--install --portal 'https:\/\/portal\.example\.com'/);
  assert.match(linuxCommand, /arch=arm64/);
  assert.doesNotMatch(linuxCommand, /-Install/);
});
