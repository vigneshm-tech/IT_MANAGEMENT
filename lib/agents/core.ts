import { clockMinutes, formatClock } from "../task-window";

/**
 * The agent contract, in one place and free of I/O.
 *
 * The PowerShell service and the ingest route have to agree exactly on four
 * things: how long to sleep, whether now is inside the collection window, what
 * a report may contain, and how an agent is identified. Those live here so they
 * can be unit-tested without a database, and so the route never invents a rule
 * the tests do not know about.
 */

export const AGENT_SCHEMA_VERSION = 1;
export const AGENT_SCRIPT_VERSION = "1.0.0";

/** Fifteen minutes: enough for a warm picture, cheap enough for 500 boxes. */
export const AGENT_DEFAULT_INTERVAL = 900;
export const AGENT_MIN_INTERVAL = 60;
export const AGENT_MAX_INTERVAL = 86_400;

/** Reports kept per agent; older ones are pruned by the ingest route. */
export const AGENT_REPORT_LIMIT = 500;
export const AGENT_REPORT_MAX_AGE_DAYS = 30;

/** Half a megabyte: a full collection including event logs fits with room over. */
export const AGENT_PAYLOAD_MAX_BYTES = 512 * 1024;

export type CollectionWindow = { startMinute: number; endMinute: number } | null;

export function clampInterval(value: unknown): number {
  // `Number(null)` is 0, which would quietly mean "every minute"; an absent
  // value has to mean the default, not the floor.
  if (value === null || value === undefined || value === "") return AGENT_DEFAULT_INTERVAL;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return AGENT_DEFAULT_INTERVAL;
  if (parsed <= 0) return AGENT_DEFAULT_INTERVAL;
  return Math.max(AGENT_MIN_INTERVAL, Math.min(AGENT_MAX_INTERVAL, Math.round(parsed)));
}

/**
 * A window is either absent or a forwards-running pair. A backwards or halved
 * pair is dropped rather than corrected, so a typo collects around the clock
 * instead of silently collecting never.
 */
export function agentWindow(start: unknown, end: unknown): CollectionWindow {
  const from = clockMinutes(start);
  const to = clockMinutes(end);
  if (from === null || to === null || from >= to) return null;
  return { startMinute: from, endMinute: to };
}

export function windowLabel(window: CollectionWindow): string {
  return window ? `${formatClock(window.startMinute)}–${formatClock(window.endMinute)}` : "24 hours";
}

function localMinuteOfDay(now: Date, timeZone: string): { minute: number; second: number } {
  const parts: Record<string, string> = {};
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  for (const part of formatter.formatToParts(now)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return {
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    second: Number(parts.second),
  };
}

/**
 * How long the agent should sleep before its next check-in.
 *
 * Inside the window it sleeps its interval, unless that would land after the
 * window closes — then it waits for tomorrow's open. Outside the window it
 * waits for the next open. Waiting is never negative and never shorter than a
 * minute, so a mis-set clock cannot turn the estate into a hot loop.
 */
export function nextCheckInSeconds(input: {
  intervalSeconds: number;
  window: CollectionWindow;
  now?: Date;
  timeZone?: string;
}): number {
  const interval = clampInterval(input.intervalSeconds);
  const { window } = input;
  if (!window) return interval;

  const now = input.now ?? new Date();
  const timeZone = input.timeZone ?? "Asia/Kolkata";
  const { minute, second } = localMinuteOfDay(now, timeZone);
  const atSecond = second;
  const inside = minute >= window.startMinute && minute < window.endMinute;

  if (inside) {
    const secondsLeftInWindow = (window.endMinute - minute) * 60 - atSecond;
    if (interval <= secondsLeftInWindow) return interval;
    const untilTomorrowOpen = (24 * 60 - minute + window.startMinute) * 60 - atSecond;
    return Math.max(60, untilTomorrowOpen);
  }

  const untilOpen =
    minute < window.startMinute
      ? (window.startMinute - minute) * 60 - atSecond
      : (24 * 60 - minute + window.startMinute) * 60 - atSecond;
  return Math.max(60, untilOpen);
}

/* -------------------------------------------------------------------------- */
/*  Reports                                                                   */
/* -------------------------------------------------------------------------- */

export type AgentReport = {
  /** Stable identity: hostname, or hostname.domain when the box is joined. */
  agentKey: string;
  hostname: string;
  domain: string | null;
  osName: string | null;
  osVersion: string | null;
  agentVersion: string | null;
  /** The script's id for this collection — the idempotency key. */
  reportId: string;
  collectedAt: string;
  schemaVersion: number;
  status: "ok" | "error";
  error: string | null;
  intervalSeconds: number | null;
  summary: Record<string, unknown>;
  payload: Record<string, unknown>;
};

export type ReportParse = { ok: true; report: AgentReport } | { ok: false; error: string };

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `HOST` or `host.domain`, lowercased: a reinstall re-attaches, never doubles. */
export function agentKeyFor(hostname: string, domain?: string | null): string {
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  const suffix = (domain ?? "").trim().toLowerCase().replace(/^\./, "").replace(/\.$/, "");
  if (!suffix || host.endsWith(`.${suffix}`)) return host.slice(0, 200);
  return `${host}.${suffix}`.slice(0, 200);
}

export function parseAgentReport(body: Record<string, unknown>): ReportParse {
  const hostname = text(body.hostname, 200);
  if (!hostname) return { ok: false, error: "hostname is required." };

  const domain = text(body.domain, 200);
  const reportId = text(body.reportId, 120);
  if (!reportId) return { ok: false, error: "reportId is required." };

  const collectedRaw = text(body.collectedAt, 40);
  const collected = collectedRaw ? new Date(collectedRaw) : new Date();
  if (Number.isNaN(collected.getTime())) {
    return { ok: false, error: "collectedAt must be an ISO-8601 timestamp." };
  }

  const status = body.status === "error" ? "error" : "ok";
  const summary = objectOf(body.summary);
  const payload = objectOf(body.payload);

  const size = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (size > AGENT_PAYLOAD_MAX_BYTES) {
    return {
      ok: false,
      error: `payload is ${Math.round(size / 1024)} KB; the limit is ${
        AGENT_PAYLOAD_MAX_BYTES / 1024
      } KB.`,
    };
  }

  const schemaVersion = Number(body.schemaVersion);
  const intervalSeconds =
    body.intervalSeconds === undefined || body.intervalSeconds === null
      ? null
      : clampInterval(body.intervalSeconds);

  return {
    ok: true,
    report: {
      agentKey: agentKeyFor(hostname, domain),
      hostname: hostname.slice(0, 200),
      domain,
      osName: text(body.osName, 120),
      osVersion: text(body.osVersion, 120),
      agentVersion: text(body.agentVersion, 40),
      reportId,
      collectedAt: collected.toISOString(),
      schemaVersion: Number.isFinite(schemaVersion) ? Math.round(schemaVersion) : AGENT_SCHEMA_VERSION,
      status,
      error: text(body.error, 1000),
      intervalSeconds,
      summary,
      payload,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Freshness                                                                 */
/* -------------------------------------------------------------------------- */

export type AgentFreshness = "live" | "late" | "stale" | "never";

/**
 * Three states, in the same language the rest of the app uses: on time, a
 * little late, or effectively silent. A box that missed two intervals is worth
 * a look; one that missed one is usually a busy machine.
 */
export function agentFreshness(
  lastSeenAt: string | null,
  intervalSeconds: number,
  now: Date = new Date(),
): AgentFreshness {
  if (!lastSeenAt) return "never";
  const seen = new Date(lastSeenAt);
  if (Number.isNaN(seen.getTime())) return "never";
  const age = now.getTime() - seen.getTime();
  const interval = clampInterval(intervalSeconds) * 1000;
  if (age <= interval * 1.5) return "live";
  if (age <= interval * 3) return "late";
  return "stale";
}
