"use client";

import { Search, SlidersHorizontal, X } from "lucide-react";
import {
  DB_STATUSES,
  ENGINES,
  ENGINE_LABELS,
  ENVIRONMENTS,
  ENVIRONMENT_LABELS,
} from "@/lib/iis/constants";
import type { DatabaseFilters } from "@/lib/iis/database-filters";

const STATE_LABEL: Record<string, string> = {
  online: "Online",
  offline: "Offline",
  maintenance: "Maintenance",
};

/**
 * The filter bar, as a plain GET form — the same shape as the applications one.
 *
 * Choosing a dropdown submits immediately: somebody who picked "PostgreSQL"
 * expects the table to answer, not to press Go. The URL keeps the choice, so the
 * narrowed register can be bookmarked.
 */
export function IisDatabaseFilters({
  filters,
  shown,
  total,
}: {
  filters: DatabaseFilters;
  shown: number;
  total: number;
}) {
  const active =
    filters.q !== "" ||
    filters.engine !== "" ||
    filters.environment !== "" ||
    filters.state !== "" ||
    filters.active !== "";

  return (
    <form action="/modules/iis/databases" method="get" className="border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-2.5 sm:px-4">
        <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-navy">
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
          Filters
        </p>
        <p className="text-[11.5px] text-muted">
          {shown === total ? `${total} databases` : `${shown} of ${total} databases`}
        </p>
        {active && (
          <a
            href="/modules/iis/databases"
            className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-navy"
          >
            <X className="h-3 w-3" aria-hidden />
            Clear
          </a>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 px-3 py-3 sm:px-4">
        <label className="min-w-[220px] flex-1">
          <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
            Search
          </span>
          <span className="relative block">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <input
              name="q"
              defaultValue={filters.q}
              placeholder="Database, server, owner"
              className="h-8 w-full rounded-md border border-line-strong bg-surface pl-8 pr-2 text-[12.5px] text-navy outline-none focus-visible:border-navy"
            />
          </span>
        </label>

        <label>
          <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
            Engine
          </span>
          <select
            name="engine"
            defaultValue={filters.engine}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-navy outline-none focus-visible:border-navy"
          >
            <option value="">Any engine</option>
            {ENGINES.map((engine) => (
              <option key={engine} value={engine}>
                {ENGINE_LABELS[engine]}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
            Environment
          </span>
          <select
            name="environment"
            defaultValue={filters.environment}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-navy outline-none focus-visible:border-navy"
          >
            <option value="">Any environment</option>
            {ENVIRONMENTS.map((environment) => (
              <option key={environment} value={environment}>
                {ENVIRONMENT_LABELS[environment]}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
            State
          </span>
          <select
            name="state"
            defaultValue={filters.state}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-navy outline-none focus-visible:border-navy"
          >
            <option value="">Any state</option>
            {DB_STATUSES.map((state) => (
              <option key={state} value={state}>
                {STATE_LABEL[state] ?? state}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
            Register
          </span>
          <select
            name="active"
            defaultValue={filters.active}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-navy outline-none focus-visible:border-navy"
          >
            <option value="">Live and retired</option>
            <option value="live">Live only</option>
            <option value="retired">Retired only</option>
          </select>
        </label>

        <button
          type="submit"
          className="h-8 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-navy transition-colors hover:border-navy"
        >
          Apply
        </button>
      </div>
    </form>
  );
}
