import Link from "next/link";
import { Building2, Plus, Upload } from "lucide-react";
import { ClientTabs } from "@/components/modules/client-tabs";
import { RedmineClientSync } from "@/components/modules/redmine-client-sync";
import { RedmineClientsPanel } from "@/components/modules/redmine-clients-view";
import { PageHeader } from "@/components/ui/page-header";
import { buttonClass } from "@/components/ui/button";
import { DataTable, type Column, type TableRow } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { can } from "@/lib/access";
import { VISIBLE_ROLES, isLeadership } from "@/lib/roles";
import type { SessionUser } from "@/lib/auth/token";
import { updateClientStatusAction } from "@/app/(app)/modules/clients/actions";
import { clientTimestamps, type ClientTab } from "@/lib/clients";
import { formatPhone } from "@/lib/countries";
import type { ClientRecord } from "@/lib/records/repository";
import type { ClientCatalogue } from "@/lib/tickets/redmine-clients";

const COLUMNS: Column[] = [
  { key: "name", label: "Client" },
  { key: "code", label: "Short / license code", type: "mono", width: "150px" },
  { key: "industry", label: "Industry", type: "muted", width: "140px" },
  { key: "primaryName", label: "Primary contact", width: "160px" },
  { key: "primaryEmail", label: "Primary email", type: "muted", width: "200px" },
  { key: "primaryMobile", label: "Primary mobile", type: "muted", width: "160px" },
  { key: "secondaryName", label: "Secondary contact", width: "160px" },
  { key: "secondaryEmail", label: "Secondary email", type: "muted", width: "200px" },
  { key: "secondaryMobile", label: "Secondary mobile", type: "muted", width: "160px" },
  { key: "owner", label: "Account owner", width: "180px" },
  { key: "assigned", label: "Assigned user", width: "170px" },
  { key: "created", label: "Created", type: "muted", width: "150px" },
  { key: "updated", label: "Last update", type: "muted", width: "150px" },
  { key: "status", label: "Status", type: "status", align: "right", width: "110px" },
];

/**
 * The Clients module: two lists, one page.
 *
 * *Client register* — the accounts we manage, with contacts, industry and owner.
 * The create form lives on its own page (`/modules/clients/new`), full page, no
 * popup, and every field the register captures is a column here.
 *
 * *From Redmine* — every client the ticket system has on a ticket, captured by
 * the scan. A workspace that raises tickets before it fills a register would
 * otherwise be shown an empty module while the client list sits one tab away.
 */
export function ClientsView({
  user,
  clients,
  createdId,
  updatedId,
  tab = "register",
  catalogue = { clients: [], sync: null },
  redmineConnected = false,
  canSync = false,
}: {
  user: SessionUser;
  clients: ClientRecord[];
  /** Set after a client was created in this session. */
  createdId?: string;
  /** Set after a client was edited in this session. */
  updatedId?: string;
  tab?: ClientTab;
  /** The captured Redmine list; empty until a sync has run. */
  catalogue?: ClientCatalogue;
  redmineConnected?: boolean;
  /** Whether this person may run the scan (their own Redmine key). */
  canSync?: boolean;
}) {
  const canEdit = can(user.role, "clients", "edit");
  // RLS removes client rows for leadership only (clients_delete -> is_leadership()).
  const canDelete = canEdit && isLeadership(user.role);
  const created = createdId ? clients.find((client) => client.id === createdId) : undefined;
  const updated = updatedId ? clients.find((client) => client.id === updatedId) : undefined;

  const rows: TableRow[] = clients.map((client) => {
    const stamps = clientTimestamps(client.createdAt, client.updatedAt);
    return {
      id: client.id,
      cells: {
        name: client.name,
        code: client.code || "—",
        industry: client.industry || "—",
        primaryName: client.primary.name || "—",
        primaryEmail: client.primary.email || "—",
        primaryMobile: formatPhone(client.primary.mobileCountry, client.primary.mobile) || "—",
        secondaryName: client.secondary.name || "—",
        secondaryEmail: client.secondary.email || "—",
        secondaryMobile:
          formatPhone(client.secondary.mobileCountry, client.secondary.mobile) || "—",
        owner: VISIBLE_ROLES.find((role) => role.id === client.ownerRole)?.label ?? "—",
        assigned: client.assignedUserName || "Unassigned",
        created: stamps.created,
        updated: stamps.touched ? stamps.updated : "—",
        status: client.status,
      },
      actions: canEdit
        ? [
            {
              label: `Edit ${client.name}`,
              href: `/modules/clients/${client.id}/edit`,
              tone: "primary" as const,
              icon: "edit" as const,
            },
            client.status === "active"
              ? {
                  label: `Deactivate ${client.name}`,
                  value: "deactivate",
                  tone: "default" as const,
                  icon: "pause" as const,
                }
              : {
                  label: `Activate ${client.name}`,
                  value: "activate",
                  tone: "default" as const,
                  icon: "resume" as const,
                },
            ...(canDelete
              ? [
                  {
                    label: `Delete ${client.name}`,
                    value: "delete",
                    tone: "danger" as const,
                    icon: "delete" as const,
                    confirm: `Delete ${client.name}? The account and its custom field answers are removed permanently.`,
                  },
                ]
              : []),
          ]
        : [],
    };
  });

  const registerActions =
    canEdit && tab === "register" ? (
      <>
        <Link
          href="/modules/clients/import"
          className={buttonClass({ variant: "secondary", size: "sm" })}
        >
          <Upload className="h-3.5 w-3.5" aria-hidden />
          Import
        </Link>
        <Link href="/modules/clients/new" className={buttonClass({ size: "sm" })}>
          <Plus className="h-3.5 w-3.5" aria-hidden />
          Add client
        </Link>
      </>
    ) : undefined;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Clients"
        actions={
          tab === "redmine" ? (
            redmineConnected && canSync && catalogue.clients.length > 0 ? (
              <RedmineClientSync />
            ) : undefined
          ) : (
            registerActions
          )
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-4">
          <ClientTabs active={tab} />
        </div>
      </PageHeader>

      {tab === "redmine" && (
        <RedmineClientsPanel
          catalogue={catalogue}
          connected={redmineConnected}
          canSync={canSync}
          register={clients.map((client) => ({
            id: client.id,
            name: client.name,
            code: client.code,
          }))}
        />
      )}

      {tab === "register" && (
        <>
          {created && (
            <p className="border border-[#cfe4d4] bg-success-soft px-4 py-2.5 text-[12.5px] text-success">
              {created.name} was added to the register.
            </p>
          )}

          {updated && (
            <p className="border border-[#cfe4d4] bg-success-soft px-4 py-2.5 text-[12.5px] text-success">
              {updated.name} was updated.
            </p>
          )}

          <DataTable
            columns={COLUMNS}
            rows={rows}
            tableId="clients"
            exportName="tasktornado-clients"
            rowAction={canEdit ? updateClientStatusAction : undefined}
            rowActions={[]}
            searchPlaceholder="Search clients, codes, industries, contacts or owners"
            emptyState={
              <EmptyState
                icon={Building2}
                title="No clients yet"
                description={
                  catalogue.clients.length > 0
                    ? "Add the accounts you support — or start from the list Redmine already has."
                    : "Add the accounts you support."
                }
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {canEdit && (
                      <Link href="/modules/clients/new" className={buttonClass({ size: "sm" })}>
                        Add the first client
                      </Link>
                    )}
                    {catalogue.clients.length > 0 && (
                      <Link
                        href="/modules/clients?view=redmine"
                        className={buttonClass({ variant: "secondary", size: "sm" })}
                      >
                        See the Redmine list
                      </Link>
                    )}
                  </div>
                }
              />
            }
          />
        </>
      )}
    </div>
  );
}
