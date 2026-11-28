"use client";

import { Fragment, useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronRight, Search } from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { formatIndianInt, formatMegabytes, formatReportDate } from "@/lib/billing/format";
import {
  billingKey,
  databaseMatches,
  groupStores,
  reportTotals,
  storeMatches,
  storeState,
  storeStateLabel,
} from "@/lib/billing/report";
import type { BillingReport, StoreState } from "@/lib/billing/types";

/**
 * The database billing monitor.
 *
 * One row per database, and the stores underneath it — because the question the
 * page exists to answer is "which stores have stopped billing?", and the answer
 * is never a single number. A caret opens one database; Expand all opens every
 * one of them for the mornings when half the estate looks wrong.
 *
 * The search box filters in one pass: if the text names a database, that row
 * stays and its stores are shown in full; if it only names a store or a store
 * code, the database opens by itself with the matching stores inside it. That
 * is why the box does not merely hide rows — a store hidden inside a closed
 * database would look like no result at all.
 */

const DOT: Record<StoreState, string> = {
  billing: "bg-[#0b6e8a]",
  stopped: "bg-[#b4570a]",
  idle: "bg-[#8a95a1]",
};

const TONE: Record<StoreState, string> = {
  billing: "text-[#0b6e8a]",
  stopped: "text-[#8c4408]",
  idle: "text-[#66717d]",
};

function Total({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="font-mono text-[26px] font-semibold leading-none tabular-nums text-navy">
        {value}
      </p>
      <p className="mt-1.5 text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted">
        {label}
      </p>
    </div>
  );
}

export function BillingMonitor({ report }: { report: BillingReport }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const groups = useMemo(() => groupStores(report.stores), [report.stores]);
  const totals = useMemo(() => reportTotals(report), [report]);
  const term = query.trim();

  const rows = useMemo(
    () =>
      report.databases.map((database) => {
        const key = billingKey(database.host, database.db);
        const stores = groups.get(key) ?? [];
        const dbMatch = databaseMatches(database, term);
        const matched = term ? stores.filter((store) => storeMatches(store, term)) : stores;
        return {
          key,
          database,
          stores: dbMatch ? stores : matched,
          visible: dbMatch || matched.length > 0,
          forced: !dbMatch && matched.length > 0,
        };
      }),
    [report.databases, groups, term],
  );

  const visible = rows.filter((row) => row.visible);

  function isOpen(key: string, forced: boolean): boolean {
    if (open[key] === true) return true;
    if (open[key] === false) return false;
    return forced;
  }

  function toggle(key: string, currentlyOpen: boolean) {
    setOpen((previous) => ({ ...previous, [key]: !currentlyOpen }));
  }

  function setAll(value: boolean) {
    const next: Record<string, boolean> = {};
    for (const row of rows) next[row.key] = value;
    setOpen(next);
  }

  return (
    <section className="space-y-4" aria-label="Database and store billing">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div>
          <h2 className="text-[13px] font-semibold text-navy">Database and store billing</h2>
          <p className="mt-0.5 text-[12px] text-body">
            Report {formatReportDate(report.reportDate)}
            <span className="px-1.5 text-muted">·</span>
            {report.servers.length > 0 ? report.servers.join(", ") : "No servers named"}
            <span className="px-1.5 text-muted">·</span>
            <span className="text-muted">Click a database to see its stores</span>
          </p>
        </div>
        {report.generated && (
          <p className="text-[11.5px] text-muted">Generated {report.generated}</p>
        )}
      </div>

      {report.errors.length > 0 && (
        <div className="border border-[#ecd9b6] bg-warning-soft px-3.5 py-2.5">
          <p className="text-[12px] font-medium text-[#7b5c1d]">
            {report.errors.length === 1
              ? "1 database could not be read"
              : `${report.errors.length} databases could not be read`}
          </p>
          <ul className="mt-1 space-y-0.5">
            {report.errors.map((error, index) => (
              <li key={`${error.name}-${index}`} className="text-[12px] text-[#7b5c1d]">
                {error.name ? <span className="font-medium">{error.name}</span> : null}
                {error.name ? " — " : ""}
                {error.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-x-8 gap-y-3 border-y border-line py-3">
        <Total value={formatIndianInt(totals.databases)} label="Databases" />
        <Total value={formatIndianInt(totals.stores)} label="Total stores" />
        <Total value={formatIndianInt(totals.today)} label="Today bill count" />
        <Total value={formatIndianInt(totals.yesterday)} label="Yesterday bill count" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search database, store name or code"
            aria-label="Search database, store name or store code"
            className="h-8 w-[290px] max-w-full rounded-md border border-line-strong bg-surface pl-8 pr-2.5 text-[12.5px] text-ink outline-none transition-colors focus:border-navy"
          />
        </div>
        <button
          type="button"
          onClick={() => setAll(true)}
          className={buttonClass({ variant: "secondary", size: "sm" })}
        >
          Expand all
        </button>
        <button
          type="button"
          onClick={() => setAll(false)}
          className={buttonClass({ variant: "secondary", size: "sm" })}
        >
          Collapse all
        </button>
        {term && (
          <span className="text-[11.5px] text-muted">
            {visible.length} of {rows.length} database{rows.length === 1 ? "" : "s"} match
          </span>
        )}
      </div>

      <div className="overflow-x-auto border border-line bg-surface">
        <table className="w-full min-w-[1180px] text-left">
          <thead>
            <tr className="border-b border-line text-[10.5px] uppercase tracking-[0.09em] text-muted">
              <th scope="col" className="px-3 py-2.5 font-medium">
                Database hostname
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Database name
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                MDF size (MB)
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                LDF size (MB)
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Root path of MDF
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Root path of LDF
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                Total stores
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                Today bill count
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                Yesterday bill count
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Latest bill date
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const openNow = isOpen(row.key, row.forced);
              const database = row.database;
              return (
                <Fragment key={row.key}>
                  <tr
                    tabIndex={0}
                    aria-expanded={openNow}
                    onClick={() => toggle(row.key, openNow)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      toggle(row.key, openNow);
                    }}
                    className={clsx(
                      "cursor-pointer border-b border-[#eef1f4] align-top transition-colors focus:outline-2 focus:-outline-offset-2 focus:outline-navy",
                      openNow ? "bg-[#e8f2f6]" : "hover:bg-[#fafbfc]",
                    )}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-body">
                      {database.host}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-navy">
                        <ChevronRight
                          className={clsx(
                            "h-3.5 w-3.5 shrink-0 text-body transition-transform duration-150 motion-reduce:transition-none",
                            openNow && "rotate-90",
                          )}
                          aria-hidden
                        />
                        {database.db}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-body">
                      {formatMegabytes(database.mdf)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-body">
                      {formatMegabytes(database.ldf)}
                    </td>
                    <td className="max-w-[220px] break-all px-3 py-2.5 font-mono text-[11px] text-body">
                      {database.mdfPath || "—"}
                    </td>
                    <td className="max-w-[220px] break-all px-3 py-2.5 font-mono text-[11px] text-body">
                      {database.ldfPath || "—"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-body">
                      {formatIndianInt(database.stores)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-navy">
                      {formatIndianInt(database.bills)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11.5px] tabular-nums text-body">
                      {formatIndianInt(database.yesterday)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {database.lastDate ? (
                        <span className="font-mono text-[11.5px] text-body">{database.lastDate}</span>
                      ) : (
                        <span className="text-[11.5px] text-muted">No bills</span>
                      )}
                    </td>
                  </tr>

                  {openNow && (
                    <tr className="border-b border-line bg-[#f7fafb]">
                      <td colSpan={10} className="p-0">
                        <div className="py-3 pl-10 pr-3">
                          {row.stores.length === 0 ? (
                            <p className="px-1 py-1 text-[12.5px] text-muted">No stores.</p>
                          ) : (
                            <div className="overflow-x-auto border border-line bg-surface">
                              <table className="w-full min-w-[720px] text-left">
                                <thead>
                                  <tr className="border-b border-[#e8ecf0] text-[10px] uppercase tracking-[0.08em] text-muted">
                                    <th scope="col" className="w-12 px-3 py-1.5 font-medium">
                                      S.No
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 font-medium">
                                      Store name
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 font-medium">
                                      Store code
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 text-right font-medium">
                                      Today bill count
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 text-right font-medium">
                                      Yesterday bill count
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 font-medium">
                                      Last bill updated
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 font-medium">
                                      Status
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {row.stores.map((store, index) => {
                                    const state = storeState(store);
                                    return (
                                      <tr
                                        key={`${store.code}-${store.name}`}
                                        className={clsx(
                                          "border-b border-[#f0f3f6] last:border-0",
                                          index === 0 &&
                                            store.last &&
                                            "font-semibold text-navy",
                                        )}
                                      >
                                        <td className="px-3 py-1.5 text-[11.5px] tabular-nums text-muted">
                                          {index + 1}
                                        </td>
                                        <td className="px-3 py-1.5 text-[12px]">
                                          {store.name}
                                          {index === 0 && store.last ? (
                                            <span className="ml-2 rounded-full bg-[#e4f2f6] px-1.5 py-0.5 text-[10px] font-semibold text-[#0b6e8a]">
                                              latest bill
                                            </span>
                                          ) : null}
                                        </td>
                                        <td className="px-3 py-1.5 font-mono text-[11.5px] text-body">
                                          {store.code || "—"}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono text-[11.5px] tabular-nums text-navy">
                                          {formatIndianInt(store.today)}
                                        </td>
                                        <td className="px-3 py-1.5 text-right font-mono text-[11.5px] tabular-nums text-body">
                                          {formatIndianInt(store.yesterday)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-1.5">
                                          {store.last ? (
                                            <span className="font-mono text-[11.5px] text-body">
                                              {store.last}
                                            </span>
                                          ) : (
                                            <span className="text-[11.5px] text-muted">
                                              No bill in last {report.lookback} days
                                            </span>
                                          )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-1.5">
                                          <span
                                            className={clsx(
                                              "mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle",
                                              DOT[state],
                                            )}
                                            aria-hidden
                                          />
                                          <span className={clsx("text-[11.5px]", TONE[state])}>
                                            {storeStateLabel(state, report.lookback)}
                                          </span>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {visible.length === 0 && (
        <p className="text-[12.5px] text-muted">
          No database, store or code matches “{term}”.
        </p>
      )}
    </section>
  );
}
