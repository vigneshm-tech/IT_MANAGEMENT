import type { AgentBillingTarget } from "../portal.js";

/**
 * The snapshot the portal draws, in the portal's own words.
 *
 * The collector produces `databases` (one row per database) and `stores` (one
 * row per store), because that is what the page shows: a database row that can
 * be opened, and the stores beneath it. Counts are summed from the store rows at
 * database level so the two can never disagree.
 */
export type DatabaseRow = {
  host: string;
  db: string;
  mdf: number | null;
  ldf: number | null;
  mdfPath: string;
  ldfPath: string;
  stores: number;
  bills: number;
  yesterday: number;
  /** `YYYY-MM-DD HH:mm:ss`, or empty when the store has never billed. */
  lastDate: string;
};

export type StoreRow = {
  host: string;
  db: string;
  code: string;
  name: string;
  today: number;
  yesterday: number;
  last: string;
};

export type ReportError = { scope: string; name: string; message: string };

export type TargetRead = {
  databases: DatabaseRow[];
  stores: StoreRow[];
  errors: ReportError[];
  /** Databases deliberately skipped, with the reason — shown as a note, not an error. */
  skipped: string[];
};

export type BillingSnapshot = {
  meta: {
    reportDate: string;
    generated: string;
    servers: string[];
    lookback: number;
    errors: ReportError[];
  };
  databases: DatabaseRow[];
  stores: StoreRow[];
};

export type SnapshotTotals = {
  databases: number;
  stores: number;
  today: number;
  yesterday: number;
  errors: number;
  skipped: string[];
};

export type Snapshot = { report: BillingSnapshot; totals: SnapshotTotals };

export type CollectorContext = {
  /** Local midnight of the report day. */
  today: Date;
  log: (message: string, extra?: unknown) => void;
};

export type Collector = (target: AgentBillingTarget, context: CollectorContext) => Promise<TargetRead>;

/** `YYYY-MM-DD` in the box's own timezone — the report is about *its* day. */
export function localDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function localStamp(date: Date): string {
  return `${localDate(date)} ${[
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
  ].join(":")}`;
}

/** Midnight today in local time, however the run was started. */
export function startOfToday(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Identifiers come from a form; nothing but a plain name is ever interpolated. */
export function identifier(value: string, fallback: string): string {
  const candidate = (value || "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(candidate)) return fallback;
  return candidate;
}

export function pickColumn(
  available: Set<string>,
  configured: string,
  candidates: string[],
): string | null {
  if (configured && available.has(configured.toLowerCase())) {
    const match = [...available].find((name) => name.toLowerCase() === configured.toLowerCase());
    return match ?? null;
  }
  for (const candidate of candidates) {
    const match = [...available].find((name) => name.toLowerCase() === candidate);
    if (match) return match;
  }
  return null;
}
