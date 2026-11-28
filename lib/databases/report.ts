/**
 * The database report: what arrives, what the page needs.
 *
 * A PowerShell script on a SQL Server posts JSON that nobody has looked at
 * before it lands: another machine's idea of a hostname, a store code, a bill
 * count. Everything is parsed here — one pure module, testable without a
 * database — and the route writes nothing until this says the payload is whole.
 *
 * The same file also holds the arithmetic the page does on that snapshot:
 * grouping stores under their database, the order they are shown in, and the
 * one-word answer each store gets. Keeping it here means the sort order is
 * covered by tests instead of by squinting at a table.
 */

import type {
  DatabaseSummary,
  DatabaseError,
  DatabaseReport,
  DatabaseStore,
  DatabaseTotals,
  StoreState,
} from "./types";

/** A database register is small; a runaway script is not. */
export const MAX_DATABASES = 500;
/** 4,000 stores is a large POS estate; four times that is a mistake. */
export const MAX_STORES = 20_000;
/** Enough to explain a bad run without filling the page with its reasons. */
export const MAX_ERRORS = 50;
export const DEFAULT_LOOKBACK = 7;

const MAX_HOST = 80;
const MAX_DB = 128;
const MAX_STORE_NAME = 160;
const MAX_CODE = 40;
const MAX_PATH = 260;
const MAX_GENERATED = 60;

type Raw = Record<string, unknown>;

export type ParseResult =
  | { ok: true; report: DatabaseReport }
  | { ok: false; error: string };

function field(source: Raw, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function text(value: unknown, max: number): string {
  if (typeof value === "string") return value.trim().slice(0, max);
  if (typeof value === "number" && Number.isFinite(value)) return String(value).slice(0, max);
  return "";
}

/** A count: whole, non-negative, never `NaN` and never `Infinity`. */
function count(value: unknown): number {
  const number = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Math.floor(number), 1_000_000_000);
}

/** A size in MB: `null` rather than `0` when it is missing — they mean different things. */
function megabytes(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const number = typeof value === "number" ? value : Number(String(value).trim().replace(/,/g, ""));
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100) / 100;
}

/**
 * A timestamp as the page shows it (`2026-11-29 00:06:44`), or `""`.
 *
 * The script may print `T` instead of a space, may send a date alone, or may
 * send the platform's own idea of a date. Only the two shapes its report uses
 * are kept; anything else is treated as "no bill", which is what the row says,
 * rather than rendered as a broken date. A fixed format also makes the sort
 * order correct without parsing — `2026-11-28` sorts before `2026-11-29`.
 */
export function billTimestamp(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const full = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(trimmed);
  if (full) return `${full[1]} ${full[2]}`;
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (dateOnly) return `${dateOnly[1]} 00:00:00`;
  return "";
}

function reportDate(value: unknown): string {
  if (typeof value !== "string") return "";
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : "";
}

function servers(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const name = text(item, MAX_HOST);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 40) break;
  }
  return out;
}

function errors(value: unknown): DatabaseError[] {
  if (!Array.isArray(value)) return [];
  const out: DatabaseError[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const message = item.trim().slice(0, 400);
      if (message) out.push({ scope: "", name: "", message });
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const raw = item as Raw;
      const name = text(field(raw, "name", "database", "server", "target"), 200);
      const message = text(field(raw, "message", "error", "reason"), 400);
      if (!name && !message) continue;
      out.push({
        scope: text(field(raw, "scope", "kind"), 20).toLowerCase(),
        name,
        message: message || "could not be read",
      });
    }
    if (out.length >= MAX_ERRORS) break;
  }
  return out;
}

function lookback(value: unknown): number {
  const number = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(number)) return DEFAULT_LOOKBACK;
  const days = Math.round(number);
  if (days < 1 || days > 90) return DEFAULT_LOOKBACK;
  return days;
}

function databaseRow(raw: Raw): DatabaseSummary | string {
  const host = text(field(raw, "host", "hostname", "server", "serverName"), MAX_HOST);
  const db = text(field(raw, "db", "database", "databaseName", "name"), MAX_DB);
  if (!host) return "A database row is missing `host`.";
  if (!db) return `The database row for ${host} is missing \`db\`.`;

  return {
    host,
    db,
    mdf: megabytes(field(raw, "mdf", "mdfMb", "mdf_mb", "mdfSizeMb")),
    ldf: megabytes(field(raw, "ldf", "ldfMb", "ldf_mb", "ldfSizeMb")),
    mdfPath: text(field(raw, "mdfPath", "mdf_path", "dataPath"), MAX_PATH),
    ldfPath: text(field(raw, "ldfPath", "ldf_path", "logPath"), MAX_PATH),
    stores: count(field(raw, "stores", "storeCount", "store_count")),
    bills: count(field(raw, "bills", "today", "todayBills", "today_bills")),
    yesterday: count(field(raw, "yesterday", "yesterdayBills", "yesterday_bills")),
    lastDate: billTimestamp(field(raw, "lastDate", "latestBill", "lastBill", "last")),
  };
}

function storeRow(raw: Raw): DatabaseStore | null {
  const host = text(field(raw, "host", "hostname", "server"), MAX_HOST);
  const db = text(field(raw, "db", "database", "databaseName"), MAX_DB);
  const name = text(field(raw, "name", "storeName", "store_name"), MAX_STORE_NAME);
  if (!host || !db || !name) return null;

  return {
    host,
    db,
    code: text(field(raw, "code", "storeCode", "store_code"), MAX_CODE),
    name,
    today: count(field(raw, "today", "todayBills", "today_bills", "bills")),
    yesterday: count(field(raw, "yesterday", "yesterdayBills", "yesterday_bills")),
    last: billTimestamp(field(raw, "last", "lastBill", "lastUpdated", "lastBillAt")),
  };
}

function keyOf(host: string, db: string): string {
  return `${host.toLowerCase()}\u0000${db.toLowerCase()}`;
}

/**
 * Turns a posted body into a report, or says why it cannot.
 *
 * Both the shape this portal documents (`meta`, `summary`, `stores`) and the
 * older spelling (`databases` instead of `summary`, camelCase field names) are
 * accepted: refusing a payload over a synonym teaches the person on the server
 * nothing and costs them an afternoon.
 *
 * A report with no databases is refused rather than stored, because storing it
 * would erase the last good snapshot and leave the page claiming there are no
 * databases anywhere.
 */
export function parseDatabaseReport(body: unknown): ParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Send a JSON object." };
  }

  const root = body as Raw;
  const meta = (root.meta && typeof root.meta === "object" && !Array.isArray(root.meta)
    ? root.meta
    : {}) as Raw;

  const rawDatabases = Array.isArray(root.databases)
    ? root.databases
    : Array.isArray(root.summary)
      ? root.summary
      : null;
  if (!rawDatabases) {
    return {
      ok: false,
      error: "Send `databases` (also accepted as `summary`) as an array of database rows.",
    };
  }
  if (rawDatabases.length === 0) {
    return {
      ok: false,
      error: "`databases` is empty — a report with no databases would erase the last good one.",
    };
  }
  if (rawDatabases.length > MAX_DATABASES) {
    return {
      ok: false,
      error: `Send at most ${MAX_DATABASES} databases in one report.`,
    };
  }

  const databases: DatabaseSummary[] = [];
  for (let index = 0; index < rawDatabases.length; index += 1) {
    const raw = rawDatabases[index];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: `\`databases[${index}]\` is not an object.` };
    }
    const parsed = databaseRow(raw as Raw);
    if (typeof parsed === "string") return { ok: false, error: parsed };
    databases.push(parsed);
  }

  const rawStores = Array.isArray(root.stores) ? root.stores : [];
  if (rawStores.length > MAX_STORES) {
    return { ok: false, error: `Send at most ${MAX_STORES} stores in one report.` };
  }

  // A store belongs to a database in this same report. One whose database did
  // not arrive would be a row nobody could open, so it is left out.
  const known = new Set(databases.map((row) => keyOf(row.host, row.db)));
  const stores: DatabaseStore[] = [];
  for (const raw of rawStores) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const parsed = storeRow(raw as Raw);
    if (!parsed) continue;
    if (!known.has(keyOf(parsed.host, parsed.db))) continue;
    stores.push(parsed);
  }

  return {
    ok: true,
    report: {
      reportDate: reportDate(field(meta, "reportDate", "report_date", "date")),
      generated: text(
        field(meta, "generated", "generatedAt", "generated_at", "collectedAt"),
        MAX_GENERATED,
      ),
      servers: servers(field(meta, "servers", "server", "hosts")),
      lookback: lookback(field(meta, "lookback", "lookbackDays", "days")),
      errors: errors(field(meta, "errors", "failures", "warnings")),
      databases,
      stores,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  The arithmetic the page does on the snapshot                              */
/* -------------------------------------------------------------------------- */

/** The four numbers under the title. Counts come from the database rows — the
    same rows the table draws — so the strip cannot disagree with the table. */
export function reportTotals(report: DatabaseReport): DatabaseTotals {
  return report.databases.reduce<DatabaseTotals>(
    (totals, row) => ({
      databases: totals.databases + 1,
      stores: totals.stores + row.stores,
      today: totals.today + row.bills,
      yesterday: totals.yesterday + row.yesterday,
    }),
    { databases: 0, stores: 0, today: 0, yesterday: 0 },
  );
}

/** The key a store and its database share, case-insensitively. */
export function databaseKey(host: string, db: string): string {
  return keyOf(host, db);
}

/**
 * Stores in the order the panel shows them: the most recent bill first, and
 * everything without a bill at the bottom (newest yesterday count first, then
 * by name so the order never wobbles between two snapshots).
 */
export function sortStores(stores: DatabaseStore[]): DatabaseStore[] {
  return stores.slice().sort((a, b) => {
    if (a.last !== b.last) {
      if (!a.last) return 1;
      if (!b.last) return -1;
      return a.last < b.last ? 1 : -1;
    }
    if (a.yesterday !== b.yesterday) return b.yesterday - a.yesterday;
    return a.name.localeCompare(b.name);
  });
}

/** Stores grouped under their database, each group already sorted. */
export function groupStores(stores: DatabaseStore[]): Map<string, DatabaseStore[]> {
  const groups = new Map<string, DatabaseStore[]>();
  for (const store of stores) {
    const key = keyOf(store.host, store.db);
    const group = groups.get(key);
    if (group) group.push(store);
    else groups.set(key, [store]);
  }
  for (const [key, group] of groups) groups.set(key, sortStores(group));
  return groups;
}

/**
 * One word per store — and a tone, never a tone alone: a dot without its label
 * is a colour-blind reader's blank.
 */
export function storeState(store: DatabaseStore): StoreState {
  if (store.today > 0) return "billing";
  if (store.last) return "stopped";
  return "idle";
}

export function storeStateLabel(state: StoreState, lookback: number): string {
  if (state === "billing") return "Billing today";
  if (state === "stopped") return "No bill today";
  return `Idle ${lookback} days`;
}

/** Whether a store answers the search box (its name or its code). */
export function storeMatches(store: DatabaseStore, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  return (
    store.name.toLowerCase().includes(needle) || store.code.toLowerCase().includes(needle)
  );
}

/** Whether a database row itself answers the search box (host or name). */
export function databaseMatches(database: DatabaseSummary, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  return `${database.host} ${database.db}`.toLowerCase().includes(needle);
}
