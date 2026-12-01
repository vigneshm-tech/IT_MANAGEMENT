import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Database, Plus, X } from "lucide-react";
import { AccessDenied } from "@/components/modules/access-denied";
import { IisDatabaseFilters } from "@/components/modules/iis-database-filters";
import { IisDatabasesTable } from "@/components/modules/iis-databases-table";
import { IisTabs } from "@/components/modules/iis-tabs";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { buttonClass } from "@/components/ui/button";
import { can, canAccessModule, canAccessPage, visiblePageIds } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import {
  databaseFilterQuery,
  filterDatabases,
  hasDatabaseFilters,
  parseDatabaseFilters,
} from "@/lib/iis/database-filters";
import { backupOverdue, listDatabases } from "@/lib/iis/repository";
import { MODULE_BY_ID } from "@/lib/modules";
import { databaseRowAction } from "../actions";

export const metadata: Metadata = { title: "Database" };

/** A page of the register at a time; the filters are how you find the rest. */
const PAGE_SIZE = 150;

export default async function IisDatabasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  if (!canAccessPage(user.role, "iis", "databases")) {
    return <AccessDenied moduleTitle="Database" />;
  }

  if (!canAccessModule(user.role, "iis")) {
    return <AccessDenied moduleTitle={MODULE_BY_ID.iis.title} />;
  }

  const params = await searchParams;
  const filters = parseDatabaseFilters(params);
  const canEdit = can(user.role, "iis", "edit");

  const databases = await listDatabases(true);
  const filtered = filterDatabases(databases, filters);
  const shown = filtered.slice(0, PAGE_SIZE);
  const query = databaseFilterQuery(filters);

  const deleteId = typeof params.delete === "string" ? params.delete : "";
  const deleting = deleteId ? databases.find((row) => row.id === deleteId) : undefined;

  const overdue = databases.filter((row) => backupOverdue(row)).length;
  const filteredOut = hasDatabaseFilters(filters);

  return (
    <div className="space-y-4">
      <PageHeader title="Database">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-4">
          <IisTabs active="databases" visible={visiblePageIds(user.role, "iis")} />
          {canEdit && (
            <Link href="/modules/iis/databases/new" className={buttonClass({ size: "sm" })}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              New database
            </Link>
          )}
        </div>
      </PageHeader>

      {overdue > 0 && (
        <div className="flex items-center gap-2 border border-[#ecd9b6] bg-warning-soft px-4 py-2.5">
          <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-hidden />
          <p className="text-[12.5px] text-[#7b5c1d]">
            {overdue} database{overdue === 1 ? "" : "s"} past the backup window.
          </p>
        </div>
      )}

      {deleting && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#f0d5d5] bg-danger-soft px-4 py-3">
          <p className="text-[12.5px] text-danger">
            Remove <span className="font-medium">“{deleting.name}”</span>? Its history goes too —
            retire it instead to keep it.
          </p>
          <div className="flex items-center gap-2">
            <Link
              href={`/modules/iis/databases${query}`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[11.5px] text-body hover:border-navy hover:text-navy"
            >
              <X className="h-3 w-3" aria-hidden />
              Cancel
            </Link>
            <form action={databaseRowAction}>
              <input type="hidden" name="id" value={deleting.id} />
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="returnTo" value={query} />
              <button
                type="submit"
                className="inline-flex h-7 items-center rounded-md bg-danger px-2.5 text-[11.5px] font-medium text-white hover:bg-[#a83232]"
              >
                Delete database
              </button>
            </form>
          </div>
        </div>
      )}

      {databases.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No databases yet"
          description={
            canEdit
              ? "Add the instances behind your applications — engine, server, size and the last backup."
              : "IT maintains this register."
          }
        />
      ) : (
        <>
          <IisDatabaseFilters filters={filters} shown={filtered.length} total={databases.length} />

          {filtered.length === 0 ? (
            <div className="border border-line bg-surface px-4 py-8 text-center">
              <p className="text-[12.5px] font-medium text-navy">Nothing matches these filters</p>
              <p className="mt-1 text-[11.5px] text-muted">
                {databases.length} databases are in the register.
              </p>
              {filteredOut && (
                <Link
                  href="/modules/iis/databases"
                  className="mt-3 inline-flex items-center gap-1 text-[11.5px] text-navy underline underline-offset-2"
                >
                  <X className="h-3 w-3" aria-hidden />
                  Clear the filters
                </Link>
              )}
            </div>
          ) : (
            <>
              <IisDatabasesTable
                rows={shown}
                canEdit={canEdit}
                returnTo={query}
                onRowAction={databaseRowAction}
              />
              {filtered.length > shown.length && (
                <p className="text-[11.5px] text-muted">
                  Showing the first {shown.length} of {filtered.length} — narrow the filters to see
                  the rest.
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
