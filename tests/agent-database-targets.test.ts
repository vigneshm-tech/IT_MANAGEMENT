import assert from "node:assert/strict";
import test from "node:test";
import { openSecret, sealSecret } from "../lib/agents/secrets";
import {
  DATABASE_DEFAULT_INTERVAL,
  databaseSettingsForAgent,
  clampDatabaseInterval,
  parseDatabases,
  saveDatabaseTarget,
  setDatabaseTargetEnabled,
  targetError,
  type TargetInput,
} from "../lib/agents/database-targets";

/**
 * The two-way half, tested where it can be: sealing, validation, and what the
 * agent is actually told on check-in.
 */

const input: TargetInput = {
  name: "Ajfan POS — primary",
  engine: "sqlserver",
  host: "SQL-BLR-01",
  port: 1433,
  username: "billing_reader",
  password: "Sup3r-secret",
  databases: ["eShopaid_Ajfan"],
  lookbackDays: 7,
  saleTable: "",
  storeTable: "",
  storeCol: "",
  billDateCol: "",
  billTimeCol: "",
};

test("a sealed password opens again, and only with the same key", () => {
  process.env.AGENT_SECRET_KEY = "test-secret-key-long-enough-for-scrypt";
  const sealed = sealSecret("Sup3r-secret");
  assert.match(sealed, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(openSecret(sealed), "Sup3r-secret");

  process.env.AGENT_SECRET_KEY = "a-different-secret-key-of-length";
  assert.equal(openSecret(sealed), null, "a rotated key must not open old values");

  process.env.AGENT_SECRET_KEY = "test-secret-key-long-enough-for-scrypt";
  assert.equal(openSecret("v1.garbage"), null);
});

test("validation refuses what the form cannot mean", () => {
  assert.equal(targetError(input, true), null);
  assert.match(targetError({ ...input, name: "x" }, true) ?? "", /at least 2/);
  assert.match(targetError({ ...input, port: 0 }, true) ?? "", /port/);
  assert.match(targetError({ ...input, password: "" }, true) ?? "", /password/);
  assert.equal(targetError({ ...input, password: "" }, false), null, "blank keeps the stored password");
  assert.match(targetError({ ...input, lookbackDays: 0 }, true) ?? "", /lookback/);
  assert.match(
    targetError({ ...input, saleTable: "SaleInformation; DROP TABLE x" }, true) ?? "",
    /plain identifier/,
  );
});

test("databases are split, trimmed and de-duplicated", () => {
  assert.deepEqual(parseDatabases(" a, b ;; a\nc "), ["a", "b", "c"]);
  assert.deepEqual(parseDatabases(""), []);
});

test("the interval is clamped to something a POS can live with", () => {
  assert.equal(clampDatabaseInterval(1), 300);
  assert.equal(clampDatabaseInterval(999_999), 86_400);
  assert.equal(clampDatabaseInterval("nonsense"), DATABASE_DEFAULT_INTERVAL);
});

test("check-in settings carry the connection, and only when enabled", async () => {
  const saved = await saveDatabaseTarget("agent-1", input);
  assert.ok(saved.ok, saved.ok ? "" : saved.error);

  const settings = await databaseSettingsForAgent("agent-1", 1800);
  assert.equal(settings.enabled, true);
  assert.equal(settings.intervalSeconds, 1800);
  assert.equal(settings.targets.length, 1);
  const target = settings.targets[0];
  assert.equal(target.name, input.name);
  assert.equal(target.password, "Sup3r-secret");
  assert.equal(target.port, 1433);
  assert.deepEqual(target.databases, ["eShopaid_Ajfan"]);

  // Another agent is not told about this one's databases.
  const other = await databaseSettingsForAgent("agent-2", 1800);
  assert.equal(other.targets.length, 0);
  assert.equal(other.enabled, false);

  // Paused means absent from the answer, not present and ignored.
  await setDatabaseTargetEnabled(saved.ok ? saved.id : "", false);
  const paused = await databaseSettingsForAgent("agent-1", 1800);
  assert.equal(paused.targets.length, 0);
});
