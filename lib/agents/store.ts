import { isSupabaseConfigured } from "../config";
import { formatClock } from "../task-window";
import { createSupabaseServerClient } from "../supabase/server";
import {
  AGENT_DEFAULT_INTERVAL,
  AGENT_REPORT_LIMIT,
  AGENT_REPORT_MAX_AGE_DAYS,
  agentWindow,
  clampInterval,
  type AgentReport,
  type CollectionWindow,
} from "./core";

/**
 * Agents as the portal sees them.
 *
 * Two callers with different rights share this module: the ingest route runs
 * with the service role (no session, key already checked) and writes what a
 * machine reported; the Agents page and its actions run as the signed-in IT
 * manager and change what a machine is told to do. Row-level security decides
 * the second case, so nothing here re-implements the permission.
 */

export type AgentRecord = {
  id: string;
  agentKey: string;
  hostname: string;
  domain: string | null;
  osName: string | null;
  osVersion: string | null;
  agentVersion: string | null;
  apiKeyId: string | null;
  intervalSeconds: number;
  /** How often the portal wants the database snapshot posted, separate from check-in. */
  databaseIntervalSeconds: number;
  reportedIntervalSeconds: number | null;
  window: CollectionWindow;
  enabled: boolean;
  runRequestedAt: string | null;
  lastSeenAt: string | null;
  lastReportAt: string | null;
  lastStatus: "ok" | "error" | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentReportRow = {
  id: string;
  agentId: string;
  reportId: string;
  schemaVersion: number;
  collectedAt: string;
  receivedAt: string;
  summary: Record<string, unknown>;
  payload: Record<string, unknown>;
};

const COLUMNS =
  "id, agent_key, hostname, domain, os_name, os_version, agent_version, api_key_id, interval_seconds, database_interval_seconds, reported_interval_seconds, window_start, window_end, enabled, run_requested_at, last_seen_at, last_report_at, last_status, last_error, created_at, updated_at";

type AgentRow = {
  id: string;
  agent_key: string;
  hostname: string;
  domain: string | null;
  os_name: string | null;
  os_version: string | null;
  agent_version: string | null;
  api_key_id: string | null;
  interval_seconds: number;
  database_interval_seconds: number | null;
  reported_interval_seconds: number | null;
  window_start: string | null;
  window_end: string | null;
  enabled: boolean;
  run_requested_at: string | null;
  last_seen_at: string | null;
  last_report_at: string | null;
  last_status: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

function mapAgent(row: AgentRow): AgentRecord {
  return {
    id: row.id,
    agentKey: row.agent_key,
    hostname: row.hostname,
    domain: row.domain,
    osName: row.os_name,
    osVersion: row.os_version,
    agentVersion: row.agent_version,
    apiKeyId: row.api_key_id,
    intervalSeconds: clampInterval(row.interval_seconds),
    databaseIntervalSeconds: row.database_interval_seconds ?? 3600,
    reportedIntervalSeconds: row.reported_interval_seconds,
    window: agentWindow(row.window_start, row.window_end),
    enabled: row.enabled !== false,
    runRequestedAt: row.run_requested_at,
    lastSeenAt: row.last_seen_at,
    lastReportAt: row.last_report_at,
    lastStatus:
      row.last_status === "ok" || row.last_status === "error" ? row.last_status : null,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* -------------------------------------------------------------------------- */
/*  Demo mode: the same shapes in process memory                              */
/* -------------------------------------------------------------------------- */

const globalForAgents = globalThis as unknown as {
  __taskTornadoAgents?: { agents: AgentRecord[]; reports: AgentReportRow[] };
};

function memory() {
  if (!globalForAgents.__taskTornadoAgents) {
    globalForAgents.__taskTornadoAgents = { agents: [], reports: [] };
  }
  return globalForAgents.__taskTornadoAgents;
}

/* -------------------------------------------------------------------------- */
/*  Reads (portal)                                                            */
/* -------------------------------------------------------------------------- */

export async function listAgents(): Promise<{ agents: AgentRecord[]; error: string | null }> {
  if (!isSupabaseConfigured) {
    return {
      agents: [...memory().agents].sort((a, b) => a.hostname.localeCompare(b.hostname)),
      error: null,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("server_agents")
      .select(COLUMNS)
      .order("hostname", { ascending: true });

    if (error) {
      console.error("[agents] list failed", error);
      return { agents: [], error: "The agent list could not be loaded." };
    }

    return { agents: (data ?? []).map((row) => mapAgent(row as AgentRow)), error: null };
  } catch (cause) {
    console.error("[agents] list threw", cause);
    return { agents: [], error: "The agent list could not be loaded." };
  }
}

export async function listReports(agentId: string, limit = 10): Promise<AgentReportRow[]> {
  if (!isSupabaseConfigured) {
    return memory()
      .reports.filter((report) => report.agentId === agentId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .slice(0, limit);
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("server_agent_reports")
      .select("id, agent_id, report_id, schema_version, collected_at, received_at, summary, payload")
      .eq("agent_id", agentId)
      .order("received_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[agents] reports failed", error);
      return [];
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      agentId: row.agent_id,
      reportId: row.report_id,
      schemaVersion: row.schema_version,
      collectedAt: row.collected_at,
      receivedAt: row.received_at,
      summary: (row.summary ?? {}) as Record<string, unknown>,
      payload: (row.payload ?? {}) as Record<string, unknown>,
    }));
  } catch (cause) {
    console.error("[agents] reports threw", cause);
    return [];
  }
}

/**
 * The newest report for each agent, in one query.
 *
 * The rows are pulled newest-first and reduced here rather than with
 * `distinct on`, which PostgREST does not expose — the ceiling keeps the query
 * bounded even with a large estate.
 */
export async function listLatestReports(
  agentIds: string[],
): Promise<Record<string, AgentReportRow>> {
  if (agentIds.length === 0) return {};

  if (!isSupabaseConfigured) {
    const latest: Record<string, AgentReportRow> = {};
    for (const agentId of agentIds) {
      const [newest] = await listReports(agentId, 1);
      if (newest) latest[agentId] = newest;
    }
    return latest;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("server_agent_reports")
      .select("id, agent_id, report_id, schema_version, collected_at, received_at, summary, payload")
      .in("agent_id", agentIds)
      .order("received_at", { ascending: false })
      .limit(Math.min(1000, agentIds.length * 5));

    if (error) {
      console.error("[agents] latest reports failed", error);
      return {};
    }

    const latest: Record<string, AgentReportRow> = {};
    for (const row of data ?? []) {
      if (latest[row.agent_id]) continue;
      latest[row.agent_id] = {
        id: row.id,
        agentId: row.agent_id,
        reportId: row.report_id,
        schemaVersion: row.schema_version,
        collectedAt: row.collected_at,
        receivedAt: row.received_at,
        summary: (row.summary ?? {}) as Record<string, unknown>,
        payload: (row.payload ?? {}) as Record<string, unknown>,
      };
    }
    return latest;
  } catch (cause) {
    console.error("[agents] latest reports threw", cause);
    return {};
  }
}

/* -------------------------------------------------------------------------- */
/*  Ingest (service role)                                                     */
/* -------------------------------------------------------------------------- */

export type AgentTouch = {
  agentKey: string;
  hostname: string;
  domain: string | null;
  osName: string | null;
  osVersion: string | null;
  agentVersion: string | null;
  apiKeyId: string | null;
  reportedIntervalSeconds: number | null;
  lastStatus: "ok" | "error";
  lastError: string | null;
  withReport: boolean;
};

/**
 * Creates the agent on its first call and keeps the row current afterwards.
 *
 * The portal owns `interval_seconds` and `enabled`; the agent's own wish is
 * stored beside them so a drift (an old script with a hard-coded 30 minutes)
 * is visible rather than silently obeyed.
 */
export async function touchAgent(
  input: AgentTouch,
): Promise<{ agent: AgentRecord } | { error: string }> {
  const now = new Date().toISOString();
  const reportPatch = input.withReport
    ? { last_report_at: now, run_requested_at: null }
    : {};

  if (!isSupabaseConfigured) {
    const store = memory();
    let agent = store.agents.find((entry) => entry.agentKey === input.agentKey);
    if (!agent) {
      agent = {
        id: `agent-${store.agents.length + 1}`,
        agentKey: input.agentKey,
        hostname: input.hostname,
        domain: input.domain,
        osName: input.osName,
        osVersion: input.osVersion,
        agentVersion: input.agentVersion,
        apiKeyId: input.apiKeyId,
        intervalSeconds: AGENT_DEFAULT_INTERVAL,
        databaseIntervalSeconds: 3600,
        reportedIntervalSeconds: input.reportedIntervalSeconds,
        window: null,
        enabled: true,
        runRequestedAt: null,
        lastSeenAt: now,
        lastReportAt: input.withReport ? now : null,
        lastStatus: input.lastStatus,
        lastError: input.lastError,
        createdAt: now,
        updatedAt: now,
      };
      store.agents.push(agent);
    } else {
      Object.assign(agent, {
        hostname: input.hostname,
        domain: input.domain,
        osName: input.osName ?? agent.osName,
        osVersion: input.osVersion ?? agent.osVersion,
        agentVersion: input.agentVersion ?? agent.agentVersion,
        apiKeyId: input.apiKeyId ?? agent.apiKeyId,
        reportedIntervalSeconds:
          input.reportedIntervalSeconds ?? agent.reportedIntervalSeconds,
        lastSeenAt: now,
        lastReportAt: input.withReport ? now : agent.lastReportAt,
        lastStatus: input.lastStatus,
        lastError: input.lastError,
        runRequestedAt: input.withReport ? null : agent.runRequestedAt,
        updatedAt: now,
      });
    }
    return { agent: { ...agent } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("server_agents")
      .upsert(
        {
          agent_key: input.agentKey,
          hostname: input.hostname,
          domain: input.domain,
          os_name: input.osName,
          os_version: input.osVersion,
          agent_version: input.agentVersion,
          api_key_id: input.apiKeyId,
          reported_interval_seconds: input.reportedIntervalSeconds,
          last_seen_at: now,
          last_status: input.lastStatus,
          last_error: input.lastError,
          updated_at: now,
          ...reportPatch,
        },
        { onConflict: "agent_key" },
      )
      .select(COLUMNS)
      .single();

    if (error) {
      console.error("[agents] touch failed", error);
      return { error: "The agent could not be registered." };
    }

    return { agent: mapAgent(data as AgentRow) };
  } catch (cause) {
    console.error("[agents] touch threw", cause);
    return { error: "The agent could not be registered." };
  }
}

export async function saveReport(
  agentId: string,
  report: AgentReport,
): Promise<{ stored: boolean; error: string | null }> {
  if (!isSupabaseConfigured) {
    const store = memory();
    const duplicate = store.reports.some(
      (entry) => entry.agentId === agentId && entry.reportId === report.reportId,
    );
    if (duplicate) return { stored: false, error: null };
    store.reports.push({
      id: `report-${store.reports.length + 1}`,
      agentId,
      reportId: report.reportId,
      schemaVersion: report.schemaVersion,
      collectedAt: report.collectedAt,
      receivedAt: new Date().toISOString(),
      summary: report.summary,
      payload: report.payload,
    });
    return { stored: true, error: null };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("server_agent_reports").insert({
      agent_id: agentId,
      report_id: report.reportId,
      schema_version: report.schemaVersion,
      collected_at: report.collectedAt,
      summary: report.summary,
      payload: report.payload,
    });

    // A retry after a timeout must not look like a failure: the row is there.
    if (error && error.code !== "23505") {
      console.error("[agents] report insert failed", error);
      return { stored: false, error: "The report could not be stored." };
    }

    await pruneReports(supabase, agentId);
    return { stored: true, error: null };
  } catch (cause) {
    console.error("[agents] report insert threw", cause);
    return { stored: false, error: "The report could not be stored." };
  }
}

type SupabaseClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Keeps the newest `AGENT_REPORT_LIMIT` reports and a month of history. */
async function pruneReports(supabase: SupabaseClient, agentId: string): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - AGENT_REPORT_MAX_AGE_DAYS * 86_400_000).toISOString();
    await supabase
      .from("server_agent_reports")
      .delete()
      .eq("agent_id", agentId)
      .lt("received_at", cutoff);

    const { data } = await supabase
      .from("server_agent_reports")
      .select("id")
      .eq("agent_id", agentId)
      .order("received_at", { ascending: false })
      .range(AGENT_REPORT_LIMIT, AGENT_REPORT_LIMIT + 200);

    const stale = (data ?? []).map((row) => row.id as string);
    if (stale.length > 0) {
      await supabase.from("server_agent_reports").delete().in("id", stale);
    }
  } catch (cause) {
    // Housekeeping never fails a check-in.
    console.error("[agents] prune failed", cause);
  }
}

/* -------------------------------------------------------------------------- */
/*  Portal actions                                                            */
/* -------------------------------------------------------------------------- */

export async function setAgentSettings(
  id: string,
  patch: {
    intervalSeconds?: number;
    databaseIntervalSeconds?: number;
    window?: { start: string | null; end: string | null };
    enabled?: boolean;
  },
): Promise<{ ok: boolean; error: string | null }> {
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (patch.intervalSeconds !== undefined) {
    update.interval_seconds = clampInterval(patch.intervalSeconds);
  }
  if (patch.databaseIntervalSeconds !== undefined) {
    update.database_interval_seconds = Math.max(
      300,
      Math.min(86_400, Math.round(patch.databaseIntervalSeconds)),
    );
  }
  if (patch.window) {
    const window = agentWindow(patch.window.start ?? "", patch.window.end ?? "");
    if ((patch.window.start || patch.window.end) && !window) {
      return { ok: false, error: "The window needs both times, and it must end after it starts." };
    }
    update.window_start = window ? `${formatClock(window.startMinute)}:00` : null;
    update.window_end = window ? `${formatClock(window.endMinute)}:00` : null;
  }
  if (patch.enabled !== undefined) update.enabled = patch.enabled;

  if (!isSupabaseConfigured) {
    const agent = memory().agents.find((entry) => entry.id === id);
    if (!agent) return { ok: false, error: "That agent no longer exists." };
    if (patch.intervalSeconds !== undefined) agent.intervalSeconds = clampInterval(patch.intervalSeconds);
    if (patch.databaseIntervalSeconds !== undefined) {
      agent.databaseIntervalSeconds = Math.max(
        300,
        Math.min(86_400, Math.round(patch.databaseIntervalSeconds)),
      );
    }
    if (patch.enabled !== undefined) agent.enabled = patch.enabled;
    if (patch.window) {
      agent.window = agentWindow(patch.window.start ?? "", patch.window.end ?? "");
    }
    agent.updatedAt = new Date().toISOString();
    return { ok: true, error: null };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("server_agents").update(update).eq("id", id);
    if (error) {
      console.error("[agents] settings failed", error);
      return { ok: false, error: "The agent could not be updated." };
    }
    return { ok: true, error: null };
  } catch (cause) {
    console.error("[agents] settings threw", cause);
    return { ok: false, error: "The agent could not be updated." };
  }
}

/** "Run now": the agent collects on its next poll and clears the flag. */
export async function requestAgentRun(id: string): Promise<void> {
  if (!isSupabaseConfigured) {
    const agent = memory().agents.find((entry) => entry.id === id);
    if (agent) agent.runRequestedAt = new Date().toISOString();
    return;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase
      .from("server_agents")
      .update({ run_requested_at: new Date().toISOString() })
      .eq("id", id);
    if (error) console.error("[agents] run request failed", error);
  } catch (cause) {
    console.error("[agents] run request threw", cause);
  }
}

export async function removeAgent(id: string): Promise<void> {
  if (!isSupabaseConfigured) {
    const store = memory();
    store.agents = store.agents.filter((entry) => entry.id !== id);
    store.reports = store.reports.filter((entry) => entry.agentId !== id);
    return;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("server_agents").delete().eq("id", id);
    if (error) console.error("[agents] delete failed", error);
  } catch (cause) {
    console.error("[agents] delete threw", cause);
  }
}
