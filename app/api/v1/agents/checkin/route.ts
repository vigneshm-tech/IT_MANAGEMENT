import { apiRoute, readJsonObject } from "@/lib/api/handler";
import { fail, ok } from "@/lib/api/http";
import {
  AGENT_SCHEMA_VERSION,
  AGENT_SCRIPT_VERSION,
  agentKeyFor,
  nextCheckInSeconds,
  parseAgentReport,
} from "@/lib/agents/core";
import { saveReport, touchAgent } from "@/lib/agents/store";
import { billingSettingsForAgent } from "@/lib/agents/database-targets";
import { formatClock } from "@/lib/task-window";

/**
 * `POST /api/v1/agents/checkin` — one call per cycle, from the service on a box.
 *
 * The agent says who it is. If it also brings a collection, that is stored and
 * the row is marked as having reported; if it brings nothing, this is a
 * heartbeat (a first install, or a box that only wants its orders).
 *
 * The response is the whole point of the endpoint: `nextInSeconds` is computed
 * from the interval the *portal* holds and the collection window, so a change
 * an administrator makes is obeyed on the very next run with nothing to
 * reinstall. `runRequested` is the only "push" a serverless portal can offer —
 * the agent acts on it at its next poll.
 *
 * Idempotency is the script's `reportId`: a retry after a timeout stores the
 * collection once and answers 200 both times.
 */
export const dynamic = "force-dynamic";

/** How often a switched-off agent looks in, so re-enabling is not an hour away. */
const DISABLED_POLL_SECONDS = 900;

export async function POST(request: Request) {
  return apiRoute(request, "agents:write", async (caller) => {
    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;

    const hostname = typeof body.hostname === "string" ? body.hostname.trim() : "";
    if (!hostname) {
      return fail(400, "invalid_body", "hostname is required.");
    }

    const heartbeat =
      body.reportId === undefined || body.reportId === null || body.reportId === "";

    const report = heartbeat ? null : parseAgentReport(body);
    if (report && !report.ok) return fail(400, "invalid_body", report.error);

    const collected = report && report.ok ? report.report : null;

    const touched = await touchAgent({
      agentKey: collected
        ? collected.agentKey
        : agentKeyFor(
            hostname,
            typeof body.domain === "string" ? body.domain : null,
          ),
      hostname: collected?.hostname ?? hostname.slice(0, 200),
      domain: collected?.domain ?? (typeof body.domain === "string" ? body.domain : null),
      osName: collected?.osName ?? null,
      osVersion: collected?.osVersion ?? null,
      agentVersion: collected?.agentVersion ?? null,
      apiKeyId: caller.keyId,
      reportedIntervalSeconds: collected?.intervalSeconds ?? null,
      lastStatus: collected?.status ?? "ok",
      lastError: collected?.status === "error" ? collected.error : null,
      withReport: collected !== null,
    });

    if ("error" in touched) {
      return fail(503, "agent_store_failed", touched.error);
    }

    const agent = touched.agent;

    let stored = false;
    if (collected) {
      const saved = await saveReport(agent.id, collected);
      if (saved.error) return fail(503, "report_store_failed", saved.error);
      stored = saved.stored;
    }

    // A switched-off agent still gets an answer, so it can be switched back on
    // without anybody touching the box — it just collects nothing meanwhile.
    const nextInSeconds = agent.enabled
      ? nextCheckInSeconds({
          intervalSeconds: agent.intervalSeconds,
          window: agent.window,
        })
      : DISABLED_POLL_SECONDS;

    /**
     * What to read for billing, and how often. The credentials are opened for
     * this reply only: the portal is where they are edited, and the box is the
     * only place that needs the clear text.
     */
    const billing = await billingSettingsForAgent(agent.id, agent.billingIntervalSeconds);

    return ok({
      agent: {
        id: agent.id,
        hostname: agent.hostname,
        enabled: agent.enabled,
        intervalSeconds: agent.intervalSeconds,
        window: agent.window
          ? {
              start: formatClock(agent.window.startMinute),
              end: formatClock(agent.window.endMinute),
            }
          : null,
      },
      nextInSeconds,
      /** What to collect; empty means "sleep, do not collect". */
      collect: agent.enabled ? ["inventory", "services", "patches", "iis", "events"] : [],
      /** The first contact of an install always collects straight away. */
      runRequested: agent.enabled && (Boolean(agent.runRequestedAt) || collected === null),
      /** Database connections to read, and the schedule the portal decided. */
      billing,
      scriptVersion: AGENT_SCRIPT_VERSION,
      schemaVersion: AGENT_SCHEMA_VERSION,
      received: { reportId: collected?.reportId ?? null, stored },
      serverTime: new Date().toISOString(),
    });
  });
}
