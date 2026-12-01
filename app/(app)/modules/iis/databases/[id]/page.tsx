import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Database, HardDrive } from "lucide-react";
import { AccessDenied } from "@/components/modules/access-denied";
import { IisDatabaseForm } from "@/components/modules/iis-form";
import { IisTabs } from "@/components/modules/iis-tabs";
import { PageHeader } from "@/components/ui/page-header";
import { can, canAccessModule, visiblePageIds } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { ENGINE_LABELS, ENVIRONMENT_LABELS } from "@/lib/iis/constants";
import { backupOverdue, describeBackup, listDatabases } from "@/lib/iis/repository";
import { MODULE_BY_ID } from "@/lib/modules";
import { formatDateTime } from "@/lib/format";
import { saveDatabaseAction } from "../../actions";

export const metadata: Metadata = { title: "Edit database" };

/** One database, on its own page, with the facts the register is scanned for. */
export default async function EditIisDatabasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  if (!canAccessModule(user.role, "iis")) {
    return <AccessDenied moduleTitle={MODULE_BY_ID.iis.title} />;
  }

  const { id } = await params;
  const databases = await listDatabases(true);
  const record = databases.find((row) => row.id === id);
  if (!record) notFound();

  const canEdit = can(user.role, "iis", "edit");
  const overdue = backupOverdue(record);

  return (
    <div className="space-y-4">
      <PageHeader title={record.name}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-4">
          <IisTabs active="databases" visible={visiblePageIds(user.role, "iis")} />
          <Link
            href="/modules/iis/databases"
            className="inline-flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-navy"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden />
            Back to the register
          </Link>
        </div>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border border-line bg-surface px-4 py-2.5 text-[11.5px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Database className="h-3.5 w-3.5 text-navy" aria-hidden />
          <span className="text-body">{record.server || "No server"}</span>
        </span>
        <span>{ENGINE_LABELS[record.engine]}</span>
        <span>{ENVIRONMENT_LABELS[record.environment]}</span>
        <span className="inline-flex items-center gap-1.5">
          <HardDrive className="h-3.5 w-3.5" aria-hidden />
          {record.sizeGb === null ? "Size not reported" : `${record.sizeGb} GB`}
        </span>
        <span className={overdue ? "text-warning" : undefined}>{describeBackup(record)}</span>
        <span>Updated {formatDateTime(record.updatedAt)}</span>
        {!record.active && <span className="text-danger">Retired</span>}
      </div>

      <IisDatabaseForm
        action={saveDatabaseAction}
        record={record}
        canEdit={canEdit}
        cancelHref="/modules/iis/databases"
      />
    </div>
  );
}
