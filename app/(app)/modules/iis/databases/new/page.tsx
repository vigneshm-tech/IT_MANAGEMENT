import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Database } from "lucide-react";
import { AccessDenied } from "@/components/modules/access-denied";
import { IisDatabaseForm } from "@/components/modules/iis-form";
import { IisTabs } from "@/components/modules/iis-tabs";
import { PageHeader } from "@/components/ui/page-header";
import { can, canAccessModule, visiblePageIds } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { MODULE_BY_ID } from "@/lib/modules";
import { saveDatabaseAction } from "../../actions";

export const metadata: Metadata = { title: "New database" };

/**
 * Adding is its own page, as it is for applications.
 *
 * Nine fields deserve the whole width, and a person halfway through typing a
 * server name should not lose it because they scrolled past a different row.
 */
export default async function NewIisDatabasePage() {
  const user = await requireUser();
  if (!canAccessModule(user.role, "iis")) {
    return <AccessDenied moduleTitle={MODULE_BY_ID.iis.title} />;
  }

  const canEdit = can(user.role, "iis", "edit");

  return (
    <div className="space-y-4">
      <PageHeader title="New database">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-4">
          <IisTabs active="databases" visible={visiblePageIds(user.role, "iis")} />
          <Link
            href="/modules/iis/databases"
            className="inline-flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-navy"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden />
            Back to databases
          </Link>
        </div>
      </PageHeader>

      {canEdit ? (
        <>
          <p className="flex items-center gap-2 border border-line bg-surface px-4 py-2.5 text-[12px] text-muted">
            <Database className="h-3.5 w-3.5 shrink-0 text-navy" aria-hidden />
            One row is one database.{" "}
            <span className="text-body">Required: the database name and its server.</span>
          </p>
          <IisDatabaseForm
            action={saveDatabaseAction}
            canEdit={canEdit}
            cancelHref="/modules/iis/databases"
          />
        </>
      ) : (
        <p className="border border-line bg-surface px-4 py-3 text-[12.5px] text-muted">
          Read only — you cannot add databases.
        </p>
      )}
    </div>
  );
}
