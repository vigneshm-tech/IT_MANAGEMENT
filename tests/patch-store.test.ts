import assert from "node:assert/strict";
import test from "node:test";
import {
  newestCapture,
  readStoredPatchLists,
  storePatchLists,
  type PatchListWrite,
} from "../lib/servers/patch-store";
import type { Action1MissingUpdate } from "../lib/integrations/action1";

/**
 * The store the patching module prints from.
 *
 * The important promises are the two write modes: a complete sync replaces the
 * table (so a retired endpoint stops appearing) while a partial one only
 * upserts (so an endpoint nobody managed to read keeps yesterday's list).
 * Without a Supabase configuration the same logic runs in process memory, which
 * is what these exercise.
 */

function update(id: string): Action1MissingUpdate {
  return {
    id,
    name: `Update ${id}`,
    vendor: "Microsoft",
    kb: `KB${id}`,
    severity: "Critical",
    cve: "CVE-2026-70001",
    updateType: "Windows update",
    currentVersion: "",
    availableVersion: "",
    releaseDate: "",
    approval: "Approved",
    size: "",
    rebootRequired: "No",
    optional: null,
  };
}

function row(endpointId: string, total = 1): PatchListWrite {
  return {
    endpointId,
    endpointName: endpointId.toUpperCase(),
    total,
    updates: Array.from({ length: total }, (_, index) => update(`${endpointId}-${index}`)),
    error: null,
  };
}

test("a complete sync replaces the stored lists", async () => {
  await storePatchLists([row("srv-a"), row("srv-b")], true);

  const first = await readStoredPatchLists(["srv-a", "srv-b"]);
  assert.deepEqual(Object.keys(first.lists).sort(), ["srv-a", "srv-b"]);
  assert.equal(first.lists["srv-a"].endpointName, "SRV-A");
  assert.equal(first.lists["srv-a"].updates[0].name, "Update srv-a-0");

  // srv-b was retired: a replacing sync must drop it rather than leave it.
  await storePatchLists([row("srv-a", 2)], true);
  const second = await readStoredPatchLists(["srv-a", "srv-b"]);
  assert.deepEqual(Object.keys(second.lists), ["srv-a"]);
  assert.equal(second.lists["srv-a"].total, 2);
  assert.equal(second.lists["srv-a"].updates.length, 2);
});

test("a partial sync keeps the lists it did not read", async () => {
  await storePatchLists([row("srv-a"), row("srv-b")], true);

  // A sync that ran out of budget read only srv-c.
  await storePatchLists([row("srv-c")], false);

  const stored = await readStoredPatchLists(["srv-a", "srv-b", "srv-c"]);
  assert.deepEqual(Object.keys(stored.lists).sort(), ["srv-a", "srv-b", "srv-c"]);
});

test("a read returns only the endpoints it was asked for", async () => {
  await storePatchLists([row("srv-a"), row("srv-b")], true);

  const stored = await readStoredPatchLists(["srv-b"]);
  assert.deepEqual(Object.keys(stored.lists), ["srv-b"]);
  assert.deepEqual((await readStoredPatchLists([])).lists, {});
});

test("an unreadable endpoint is stored with its reason", async () => {
  await storePatchLists(
    [{ ...row("srv-a", 0), error: "Action1 said 502" }],
    true,
  );

  const stored = await readStoredPatchLists(["srv-a"]);
  assert.equal(stored.lists["srv-a"].error, "Action1 said 502");
  assert.equal(stored.lists["srv-a"].updates.length, 0);
});

test("the capture stamp is the newest one stored", async () => {
  await storePatchLists([row("srv-a")], true);
  const first = await readStoredPatchLists(["srv-a"]);
  const stamp = newestCapture(Object.values(first.lists));
  assert.ok(stamp, "a stored row carries a timestamp");
  assert.ok(!Number.isNaN(new Date(stamp).getTime()), "and it parses as a date");

  assert.equal(newestCapture([]), null);
});
