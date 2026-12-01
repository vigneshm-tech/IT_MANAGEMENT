/**
 * How the database register is narrowed.
 *
 * The same idea as the application filters: the list is scanned, not read, so
 * the questions are "which of these is on SQL-BLR-01", "which are PostgreSQL",
 * "which are retired". Filtering is a pure function over the rows so it can be
 * tested without a browser, and the page keeps the filters in the URL so a
 * narrowed view can be bookmarked or pasted into a ticket.
 */

import {
  DB_STATUSES,
  ENGINES,
  ENVIRONMENTS,
  type DbStatus,
  type Engine,
  type Environment,
  type IisDatabase,
} from "./constants";

export type DatabaseFilters = {
  /** Free text: name, server, owner, recovery model or notes. */
  q: string;
  engine: Engine | "";
  environment: Environment | "";
  state: DbStatus | "";
  active: "" | "live" | "retired";
};

export const EMPTY_DATABASE_FILTERS: DatabaseFilters = {
  q: "",
  engine: "",
  environment: "",
  state: "",
  active: "",
};

type RawParams = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return (value[0] ?? "").trim();
  return (value ?? "").trim();
}

export function parseDatabaseFilters(params: RawParams): DatabaseFilters {
  const engine = one(params.engine);
  const environment = one(params.environment);
  const state = one(params.state);
  const active = one(params.active);

  // Junk in the URL reads as "no filter", not as "filtered to nothing".
  return {
    q: one(params.q).slice(0, 120),
    engine: (ENGINES as readonly string[]).includes(engine) ? (engine as Engine) : "",
    environment: (ENVIRONMENTS as readonly string[]).includes(environment)
      ? (environment as Environment)
      : "",
    state: (DB_STATUSES as readonly string[]).includes(state) ? (state as DbStatus) : "",
    active: active === "live" || active === "retired" ? active : "",
  };
}

export function hasDatabaseFilters(filters: DatabaseFilters): boolean {
  return (
    filters.q !== "" ||
    filters.engine !== "" ||
    filters.environment !== "" ||
    filters.state !== "" ||
    filters.active !== ""
  );
}

export function filterDatabases(
  rows: IisDatabase[],
  filters: DatabaseFilters,
): IisDatabase[] {
  const query = filters.q.toLowerCase();

  return rows.filter((row) => {
    if (filters.engine && row.engine !== filters.engine) return false;
    if (filters.environment && row.environment !== filters.environment) return false;
    if (filters.state && row.status !== filters.state) return false;
    if (filters.active === "live" && !row.active) return false;
    if (filters.active === "retired" && row.active) return false;
    if (!query) return true;

    return [
      row.name,
      row.server,
      row.owner,
      row.recoveryModel,
      row.notes,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });
}

/** The filters as a query string, so a row action can come back to the same view. */
export function databaseFilterQuery(filters: DatabaseFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.engine) params.set("engine", filters.engine);
  if (filters.environment) params.set("environment", filters.environment);
  if (filters.state) params.set("state", filters.state);
  if (filters.active) params.set("active", filters.active);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** The instances the register mentions, for the server dropdown. */
export function databaseServerOptions(rows: IisDatabase[]): string[] {
  return Array.from(
    new Set(rows.map((row) => row.server.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
}
