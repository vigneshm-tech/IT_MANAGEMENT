import test from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_DEFAULT_INTERVAL,
  AGENT_MAX_INTERVAL,
  AGENT_MIN_INTERVAL,
  AGENT_PAYLOAD_MAX_BYTES,
  agentFreshness,
  agentKeyFor,
  agentWindow,
  clampInterval,
  nextCheckInSeconds,
  parseAgentReport,
  windowLabel,
} from "../lib/agents/core";

const IST = "Asia/Kolkata";
const at = (iso: string) => new Date(iso);

/* -------------------------------------------------------------------------- */
/*  Interval                                                                  */
/* -------------------------------------------------------------------------- */

test("an interval is clamped to something a box can actually honour", () => {
  assert.equal(clampInterval(900), 900);
  assert.equal(clampInterval("1800"), 1800);
  assert.equal(clampInterval(5), AGENT_MIN_INTERVAL);
  assert.equal(clampInterval(999_999), AGENT_MAX_INTERVAL);
  assert.equal(clampInterval("soon"), AGENT_DEFAULT_INTERVAL);
  assert.equal(clampInterval(null), AGENT_DEFAULT_INTERVAL);
  assert.equal(clampInterval(299.6), 300);
});

/* -------------------------------------------------------------------------- */
/*  Window                                                                    */
/* -------------------------------------------------------------------------- */

test("a collection window is a forwards-running pair or nothing", () => {
  assert.deepEqual(agentWindow("07:00", "13:00"), { startMinute: 420, endMinute: 780 });
  assert.deepEqual(agentWindow("07:00:00", "13:00:00"), { startMinute: 420, endMinute: 780 });
  assert.equal(agentWindow("13:00", "07:00"), null);
  assert.equal(agentWindow("07:00", "07:00"), null);
  assert.equal(agentWindow("07:00", ""), null);
  assert.equal(agentWindow(null, null), null);
  assert.equal(windowLabel(null), "24 hours");
  assert.equal(windowLabel({ startMinute: 420, endMinute: 780 }), "07:00–13:00");
});

/* -------------------------------------------------------------------------- */
/*  Scheduling                                                                */
/* -------------------------------------------------------------------------- */

const morning = { startMinute: 420, endMinute: 780 }; // 07:00–13:00 IST

test("without a window the agent simply sleeps its interval", () => {
  assert.equal(
    nextCheckInSeconds({ intervalSeconds: 900, window: null, now: at("2026-11-19T20:00:00Z"), timeZone: IST }),
    900,
  );
});

test("inside the window it sleeps its interval", () => {
  // 09:30 IST, fifteen minutes fits easily before 13:00.
  const seconds = nextCheckInSeconds({
    intervalSeconds: 900,
    window: morning,
    now: at("2026-11-19T04:00:00Z"),
    timeZone: IST,
  });
  assert.equal(seconds, 900);
});

test("a run that would land after closing waits for tomorrow", () => {
  // 12:55 IST: five minutes left, so a fifteen-minute sleep is too long.
  const seconds = nextCheckInSeconds({
    intervalSeconds: 900,
    window: morning,
    now: at("2026-11-19T07:25:00Z"),
    timeZone: IST,
  });
  assert.equal(seconds, (1440 - 775 + 420) * 60); // 18:05:00
});

test("before the window opens it waits for the open, not the interval", () => {
  // 06:30 IST.
  const seconds = nextCheckInSeconds({
    intervalSeconds: 900,
    window: morning,
    now: at("2026-11-19T01:00:00Z"),
    timeZone: IST,
  });
  assert.equal(seconds, 30 * 60);
});

test("after the window closes it waits for tomorrow morning", () => {
  // 14:00 IST.
  const seconds = nextCheckInSeconds({
    intervalSeconds: 900,
    window: morning,
    now: at("2026-11-19T08:30:00Z"),
    timeZone: IST,
  });
  assert.equal(seconds, (1440 - 840 + 420) * 60);
});

test("waiting is never shorter than a minute, whatever the clock says", () => {
  const seconds = nextCheckInSeconds({
    intervalSeconds: 1,
    window: null,
    now: at("2026-11-19T08:30:00Z"),
    timeZone: IST,
  });
  assert.equal(seconds, AGENT_MIN_INTERVAL);
});

/* -------------------------------------------------------------------------- */
/*  Identity                                                                  */
/* -------------------------------------------------------------------------- */

test("a reinstall re-attaches to the same agent", () => {
  assert.equal(agentKeyFor("SRV-SQL01", "corp.local"), "srv-sql01.corp.local");
  assert.equal(agentKeyFor("srv-sql01.corp.local", "corp.local"), "srv-sql01.corp.local");
  assert.equal(agentKeyFor("SRV01", null), "srv01");
  assert.equal(agentKeyFor("SRV01", "WORKGROUP"), "srv01.workgroup");
  assert.equal(agentKeyFor("SRV01", ".corp.local"), "srv01.corp.local");
});

/* -------------------------------------------------------------------------- */
/*  Reports                                                                   */
/* -------------------------------------------------------------------------- */

const baseReport = {
  hostname: "SRV-SQL01",
  domain: "corp.local",
  osName: "Windows Server 2022 Standard",
  osVersion: "10.0.20348",
  agentVersion: "1.0.0",
  reportId: "0f3a7f5f-7e1b-4a33-9a8e-2e1e0b7f43aa",
  collectedAt: "2026-11-19T04:00:00Z",
  schemaVersion: 1,
  status: "ok",
  intervalSeconds: 900,
  summary: { servicesRunning: 84 },
  payload: { inventory: { hostname: "SRV-SQL01" } },
};

test("a well-formed report is normalised, not trusted verbatim", () => {
  const parsed = parseAgentReport(baseReport);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.report.agentKey, "srv-sql01.corp.local");
  assert.equal(parsed.report.collectedAt, "2026-11-19T04:00:00.000Z");
  assert.equal(parsed.report.intervalSeconds, 900);
  assert.equal(parsed.report.status, "ok");
});

test("a report without a hostname or an id is refused", () => {
  const noHost = parseAgentReport({ ...baseReport, hostname: "" });
  assert.equal(noHost.ok, false);
  const noId = parseAgentReport({ ...baseReport, reportId: undefined });
  assert.equal(noId.ok, false);
  const badDate = parseAgentReport({ ...baseReport, collectedAt: "yesterday" });
  assert.equal(badDate.ok, false);
});

test("an oversized payload is refused with a number a person can act on", () => {
  const big = "x".repeat(AGENT_PAYLOAD_MAX_BYTES + 1024);
  const parsed = parseAgentReport({ ...baseReport, payload: { events: big } });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.error, /limit is 512 KB/);
});

test("a failing collection is still a report", () => {
  const parsed = parseAgentReport({
    ...baseReport,
    status: "error",
    error: "Get-CimInstance timed out",
    payload: {},
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.report.status, "error");
  assert.equal(parsed.report.error, "Get-CimInstance timed out");
});

/* -------------------------------------------------------------------------- */
/*  Freshness                                                                 */
/* -------------------------------------------------------------------------- */

test("freshness is measured against the interval, not a fixed number", () => {
  const now = at("2026-11-19T12:00:00Z");
  const minutesAgo = (minutes: number) =>
    new Date(now.getTime() - minutes * 60_000).toISOString();

  assert.equal(agentFreshness(minutesAgo(10), 900, now), "live");
  assert.equal(agentFreshness(minutesAgo(30), 900, now), "late");
  assert.equal(agentFreshness(minutesAgo(60), 900, now), "stale");
  assert.equal(agentFreshness(null, 900, now), "never");

  // The same thirty minutes is on time for a box that checks in hourly.
  assert.equal(agentFreshness(minutesAgo(30), 3600, now), "live");
});

/* -------------------------------------------------------------------------- */
/*  The store the route and the page share (demo mode: process memory)        */
/* -------------------------------------------------------------------------- */

test("a check-in registers the agent once, keeps one copy of a report, and obeys the portal", async () => {
  const { listAgents, listLatestReports, saveReport, setAgentSettings, touchAgent } = await import(
    "../lib/agents/store"
  );

  const touch = {
    agentKey: "srv-test01.corp.local",
    hostname: "SRV-TEST01",
    domain: "corp.local",
    osName: "Windows Server 2022 Standard",
    osVersion: "10.0.20348",
    agentVersion: "1.0.0",
    apiKeyId: "key-1",
    reportedIntervalSeconds: 900,
    lastStatus: "ok" as const,
    lastError: null,
    withReport: true,
  };

  const first = await touchAgent(touch);
  assert.ok(!("error" in first));
  if ("error" in first) return;
  assert.equal(first.agent.intervalSeconds, AGENT_DEFAULT_INTERVAL);

  // A second check-in from the same machine is the same agent, not a new row.
  const second = await touchAgent(touch);
  if ("error" in second) return;
  assert.equal(second.agent.id, first.agent.id);

  const report: Parameters<typeof saveReport>[1] = {
    agentKey: touch.agentKey,
    hostname: touch.hostname,
    domain: touch.domain,
    osName: touch.osName,
    osVersion: touch.osVersion,
    agentVersion: touch.agentVersion,
    reportId: "report-abc",
    collectedAt: new Date().toISOString(),
    schemaVersion: 1,
    status: "ok",
    error: null,
    intervalSeconds: 900,
    summary: { servicesRunning: 84 },
    payload: { inventory: { hostname: touch.hostname } },
  };

  const stored = await saveReport(first.agent.id, report);
  assert.equal(stored.stored, true);
  // The agent retries after a timeout: the same reportId must not double-store.
  const repeated = await saveReport(first.agent.id, report);
  assert.equal(repeated.stored, false);
  assert.equal(repeated.error, null);

  const latest = await listLatestReports([first.agent.id]);
  assert.equal(latest[first.agent.id]?.reportId, "report-abc");
  assert.equal(latest[first.agent.id]?.summary.servicesRunning, 84);

  const saved = await setAgentSettings(first.agent.id, {
    intervalSeconds: 300,
    window: { start: "07:00", end: "13:00" },
    enabled: false,
  });
  assert.equal(saved.ok, true);

  const { agents } = await listAgents();
  const updated = agents.find((agent) => agent.id === first.agent.id);
  assert.equal(updated?.intervalSeconds, 300);
  assert.deepEqual(updated?.window, { startMinute: 420, endMinute: 780 });
  assert.equal(updated?.enabled, false);
});

test("a backwards window is refused by the store, not silently applied", async () => {
  const { setAgentSettings } = await import("../lib/agents/store");
  const result = await setAgentSettings("agent-1", {
    window: { start: "18:00", end: "09:00" },
  });
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /must end after it starts/);
});
