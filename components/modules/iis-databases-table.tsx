import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  PencilLine,
  Power,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  ENGINE_LABELS,
  ENVIRONMENT_LABELS,
  type IisDatabase,
} from "@/lib/iis/constants";
import { backupOverdue, describeBackup } from "@/lib/iis/repository";

/**
 * The database register, as one table.
 *
 * The same table the applications page draws: server first, the name as the link
 * a person follows, then the facts they compare across rows. State is an icon
 * rather than a word, because "Online / Offline / Maintenance" as a text column
 * is a column of words that all look alike at a glance.
 */

const CELL = "px-3 py-2.5";
const MONO = "font-mono text-[11.5px] text-body";

const ICON_BUTTON =
  "inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-body transition-colors hover:border-navy hover:text-navy";
const ICON_BUTTON_DANGER =
  "inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#f0d5d5] text-danger transition-colors hover:border-danger hover:bg-danger-soft";

function StateIcon({ row }: { row: IisDatabase }) {
  if (row.status === "offline") {
    return (
      <span title="Offline" aria-label="Offline">
        <AlertTriangle className="h-4 w-4 text-danger" aria-hidden />
      </span>
    );
  }
  if (row.status === "maintenance") {
    return (
      <span title="Maintenance" aria-label="Maintenance">
        <RefreshCw className="h-4 w-4 text-[#8a5a1c]" aria-hidden />
      </span>
    );
  }
  return (
    <span title="Online" aria-label="Online">
      <CheckCircle2 className="h-4 w-4 text-navy" aria-hidden />
    </span>
  );
}

export function IisDatabasesTable({
  rows,
  canEdit,
  returnTo,
  onRowAction,
}: {
  rows: IisDatabase[];
  canEdit: boolean;
  /** `?engine=mysql…` — the view the button was pressed in, to come back to. */
  returnTo: string;
  onRowAction: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <div className="overflow-x-auto border border-line bg-surface">
      <table className="w-full min-w-[900px] text-left">
        <thead>
          <tr className="border-b border-line text-[10.5px] uppercase tracking-[0.09em] text-muted">
            <th className={`${CELL} font-medium`}>Server</th>
            <th className={`${CELL} font-medium`}>Database</th>
            <th className={`${CELL} font-medium`}>Engine</th>
            <th className={`${CELL} font-medium`}>Environment</th>
            <th className={`${CELL} text-right font-medium`}>Size</th>
            <th className={`${CELL} font-medium`}>Last backup</th>
            <th className={`${CELL} font-medium`}>Recovery</th>
            <th className={`${CELL} font-medium`}>Owner</th>
            <th className={`${CELL} text-center font-medium`}>State</th>
            <th className={`${CELL} text-right font-medium`}>Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => {
            const overdue = backupOverdue(row);
            return (
              <tr key={row.id} className={row.active ? "hover:bg-[#f9fbfe]" : "opacity-60"}>
                <td className={CELL}>
                  <span className="break-all text-[11.5px] text-body">{row.server || "—"}</span>
                </td>

                <td className={CELL}>
                  <Link
                    href={`/modules/iis/databases/${row.id}`}
                    className="break-all text-[12.5px] font-medium text-navy hover:underline"
                  >
                    {row.name}
                  </Link>
                  {!row.active && (
                    <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-[10.5px] text-muted">
                      <Ban className="h-3 w-3" aria-hidden />
                      retired
                    </span>
                  )}
                </td>

                <td className={`${CELL} text-[12px] text-body`}>{ENGINE_LABELS[row.engine]}</td>

                <td className={`${CELL} text-[12px] text-body`}>
                  {ENVIRONMENT_LABELS[row.environment]}
                </td>

                <td className={`${CELL} text-right tabular-nums text-[12px] text-body`}>
                  {row.sizeGb === null ? "—" : `${row.sizeGb} GB`}
                </td>

                <td className={CELL}>
                  <span
                    className={
                      overdue
                        ? "inline-flex items-center gap-1 text-[12px] text-warning"
                        : "text-[12px] text-body"
                    }
                    title={row.lastBackupAt ? `Last backup ${row.lastBackupAt}` : undefined}
                  >
                    {overdue && <AlertTriangle className="h-3 w-3" aria-hidden />}
                    {describeBackup(row)}
                  </span>
                </td>

                <td className={CELL}>
                  <span className={MONO}>{row.recoveryModel || "—"}</span>
                </td>

                <td className={`${CELL} text-[12px] text-body`}>{row.owner || "—"}</td>

                <td className={`${CELL} text-center`}>
                  <span className="inline-flex items-center justify-center">
                    <StateIcon row={row} />
                  </span>
                </td>

                <td className={`${CELL} text-right`}>
                  <div className="flex items-center justify-end gap-1">
                    <Link
                      href={`/modules/iis/databases/${row.id}`}
                      className={ICON_BUTTON}
                      title="Edit database"
                      aria-label={`Edit ${row.name}`}
                    >
                      <PencilLine className="h-3.5 w-3.5" aria-hidden />
                    </Link>

                    {canEdit && (
                      <>
                        <form action={onRowAction}>
                          <input type="hidden" name="id" value={row.id} />
                          <input type="hidden" name="returnTo" value={returnTo} />
                          <input
                            type="hidden"
                            name="intent"
                            value={row.active ? "deactivate" : "activate"}
                          />
                          <button
                            type="submit"
                            className={ICON_BUTTON}
                            title={row.active ? "Retire database" : "Bring back"}
                            aria-label={row.active ? `Retire ${row.name}` : `Bring back ${row.name}`}
                          >
                            <Power className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        </form>

                        <Link
                          href={`/modules/iis/databases${returnTo ? `${returnTo}&` : "?"}delete=${row.id}`}
                          className={ICON_BUTTON_DANGER}
                          title="Delete database"
                          aria-label={`Delete ${row.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
