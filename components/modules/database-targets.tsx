"use client";

import { useActionState, useEffect, useState } from "react";
import {
  AlertTriangle,
  Database,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Power,
  PowerOff,
  Trash2,
} from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { IconActionButton } from "@/components/ui/icon-action";
import { buttonClass } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DEFAULT_PORTS,
  ENGINE_LABELS,
  type DatabaseTarget,
  type TargetEngine,
} from "@/lib/agents/database-target-types";
import {
  deleteDatabaseTargetAction,
  saveDatabaseTargetAction,
  setBillingIntervalAction,
  toggleDatabaseTargetAction,
  type TargetFormState,
} from "@/app/(app)/modules/servers/actions";

/**
 * Servers → Agents → Database billing.
 *
 * One card per agent, because a connection only means something in the context
 * of the box that will read it. The card owns the schedule (portal-decided, the
 * same as the check-in interval); each row is one database with its own login,
 * database filter and table names — a POS estate has several, and the names
 * differ per build.
 *
 * The password never comes back up: the form shows an empty field and says so.
 * Blank means keep what is stored.
 */

const FIELD =
  "h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-navy outline-none transition-colors placeholder:text-muted focus:border-navy focus:ring-2 focus:ring-navy/10";
const LABEL = "text-[11px] font-semibold uppercase tracking-[0.08em] text-muted";

const INTERVALS = [
  { seconds: 300, label: "every 5 minutes" },
  { seconds: 900, label: "every 15 minutes" },
  { seconds: 1800, label: "every 30 minutes" },
  { seconds: 3600, label: "every hour" },
  { seconds: 7200, label: "every 2 hours" },
  { seconds: 21600, label: "every 6 hours" },
  { seconds: 43200, label: "every 12 hours" },
  { seconds: 86400, label: "every day" },
];

const BLANK = {
  name: "",
  engine: "sqlserver" as TargetEngine,
  host: "",
  port: DEFAULT_PORTS.sqlserver,
  username: "",
  databases: "",
  lookbackDays: 7,
  saleTable: "",
  storeTable: "",
  storeCol: "",
  billDateCol: "",
  billTimeCol: "",
};

function iso(value: string): string {
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? "—" : at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function DatabaseTargets({
  agents,
  targets,
  canManage,
  sealed,
}: {
  agents: { id: string; hostname: string; billingIntervalSeconds: number }[];
  targets: DatabaseTarget[];
  canManage: boolean;
  /** Whether this deployment can encrypt a password at all. */
  sealed: boolean;
}) {
  const [editing, setEditing] = useState<{ agentId: string; target?: DatabaseTarget } | null>(null);
  const [state, formAction, pending] = useActionState<TargetFormState, FormData>(
    saveDatabaseTargetAction,
    {},
  );

  useEffect(() => {
    if (state.ok) setEditing(null);
  }, [state]);

  const byAgent = new Map<string, DatabaseTarget[]>();
  for (const target of targets) {
    const list = byAgent.get(target.agentId) ?? [];
    list.push(target);
    byAgent.set(target.agentId, list);
  }

  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-navy">Database billing</h2>
          <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-body">
            The connections each agent reads to count today&apos;s bills. Credentials are stored
            encrypted in the portal and handed to the agent on its next check-in — edit them here
            and the next run uses them, without touching the server.
          </p>
        </div>
        <span className="rounded-full border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-body">
          {targets.length} {targets.length === 1 ? "connection" : "connections"}
        </span>
      </div>

      {!sealed && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-[#f0d9b5] bg-[#fdf6ea] px-3 py-2.5 text-[12.5px] text-[#8a5a12]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            This deployment has no <code className="font-mono text-[11.5px]">AGENT_SECRET_KEY</code>,
            so a password cannot be sealed and no connection can be saved. Set it in the portal&apos;s
            environment first.
          </span>
        </div>
      )}

      {agents.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No agents yet"
          description="Install the agent on the server that can reach the POS databases; its connections are configured here."
        />
      ) : (
        <div className="space-y-4">
          {agents.map((agent) => {
            const rows = byAgent.get(agent.id) ?? [];
            return (
              <div key={agent.id} className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas/60 px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-tt-teal" aria-hidden />
                    <span className="text-[13px] font-semibold text-navy">{agent.hostname}</span>
                    <span className="text-[11.5px] text-muted">
                      {rows.length === 0
                        ? "no connection"
                        : `${rows.length} ${rows.length === 1 ? "connection" : "connections"}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {canManage ? (
                      <form action={setBillingIntervalAction} className="flex items-center gap-1.5">
                        <input type="hidden" name="agentId" value={agent.id} />
                        <label className="text-[11.5px] text-muted" htmlFor={`interval-${agent.id}`}>
                          Posts
                        </label>
                        <select
                          id={`interval-${agent.id}`}
                          name="billingIntervalSeconds"
                          defaultValue={agent.billingIntervalSeconds}
                          onChange={(event) => event.currentTarget.form?.requestSubmit()}
                          className="h-7 rounded border border-line-strong bg-surface px-1.5 text-[12px] text-navy outline-none focus-visible:border-navy"
                        >
                          {INTERVALS.map((option) => (
                            <option key={option.seconds} value={option.seconds}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </form>
                    ) : (
                      <span className="text-[11.5px] text-muted">
                        Posts every {INTERVALS.find((i) => i.seconds === agent.billingIntervalSeconds)?.label.replace("every ", "") ?? "hour"}
                      </span>
                    )}

                    {canManage && (
                      <button
                        type="button"
                        className={buttonClass({ variant: "secondary", size: "sm" })}
                        onClick={() => setEditing({ agentId: agent.id })}
                        disabled={!sealed}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden />
                        Add connection
                      </button>
                    )}
                  </div>
                </div>

                {rows.length === 0 ? (
                  <p className="px-3.5 py-4 text-[12.5px] text-muted">
                    Nothing to read yet. Add the database this agent can see and its next run will
                    post the billing snapshot.
                  </p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Connection</TableHead>
                        <TableHead>Engine</TableHead>
                        <TableHead>Server</TableHead>
                        <TableHead>Login</TableHead>
                        <TableHead>Databases</TableHead>
                        <TableHead>Lookback</TableHead>
                        <TableHead>Updated</TableHead>
                        <TableHead className="w-[92px] text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row) => (
                        <TableRow key={row.id} className={row.enabled ? undefined : "opacity-60"}>
                          <TableCell>
                            <div className="font-medium text-navy">{row.name}</div>
                            <div className="text-[11px] text-muted">
                              {row.enabled ? "Collecting" : "Paused"}
                            </div>
                          </TableCell>
                          <TableCell>{ENGINE_LABELS[row.engine]}</TableCell>
                          <TableCell className="font-mono text-[12px]">
                            {row.host}:{row.port}
                          </TableCell>
                          <TableCell className="font-mono text-[12px]">{row.username}</TableCell>
                          <TableCell>
                            {row.databases.length === 0
                              ? "All visible"
                              : row.databases.join(", ")}
                          </TableCell>
                          <TableCell>{row.lookbackDays} d</TableCell>
                          <TableCell className="whitespace-nowrap">{iso(row.updatedAt)}</TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-1">
                              <IconActionButton
                                label="Edit connection"
                                disabled={!canManage}
                                onClick={() => setEditing({ agentId: agent.id, target: row })}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                              </IconActionButton>
                              <form action={toggleDatabaseTargetAction}>
                                <input type="hidden" name="targetId" value={row.id} />
                                <input type="hidden" name="enabled" value={row.enabled ? "false" : "true"} />
                                <IconActionButton
                                  label={row.enabled ? "Pause collection" : "Resume collection"}
                                  type="submit"
                                  disabled={!canManage}
                                >
                                  {row.enabled ? (
                                    <PowerOff className="h-3.5 w-3.5" aria-hidden />
                                  ) : (
                                    <Power className="h-3.5 w-3.5" aria-hidden />
                                  )}
                                </IconActionButton>
                              </form>
                              <form
                                action={deleteDatabaseTargetAction}
                                onSubmit={(event) => {
                                  if (!window.confirm(`Remove "${row.name}" from ${agent.hostname}?`)) {
                                    event.preventDefault();
                                  }
                                }}
                              >
                                <input type="hidden" name="targetId" value={row.id} />
                                <IconActionButton
                                  label="Remove connection"
                                  tone="danger"
                                  type="submit"
                                  disabled={!canManage}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                </IconActionButton>
                              </form>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            );
          })}
        </div>
      )}

      <TargetDialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        agent={agents.find((agent) => agent.id === editing?.agentId)}
        target={editing?.target}
        state={state}
        pending={pending}
        formAction={formAction}
      />
    </section>
  );
}

function TargetDialog({
  open,
  onClose,
  agent,
  target,
  state,
  pending,
  formAction,
}: {
  open: boolean;
  onClose: () => void;
  agent?: { id: string; hostname: string };
  target?: DatabaseTarget;
  state: TargetFormState;
  pending: boolean;
  formAction: (formData: FormData) => void;
}) {
  const [engine, setEngine] = useState<TargetEngine>(target?.engine ?? "sqlserver");
  const [showPassword, setShowPassword] = useState(false);
  const [advanced, setAdvanced] = useState(
    Boolean(target?.saleTable || target?.storeTable || target?.storeCol || target?.billDateCol || target?.billTimeCol),
  );

  useEffect(() => {
    if (open) {
      setEngine(target?.engine ?? "sqlserver");
      setShowPassword(false);
      setAdvanced(
        Boolean(target?.saleTable || target?.storeTable || target?.storeCol || target?.billDateCol || target?.billTimeCol),
      );
    }
  }, [open, target]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={target ? `Edit ${target.name}` : "Add a database connection"}
      description={
        agent
          ? `${agent.hostname} reads these on its next check-in. The password is sealed in the portal and only that agent receives it.`
          : undefined
      }
      size="lg"
    >
      <form action={formAction} className="space-y-4">
        {agent && <input type="hidden" name="agentId" value={agent.id} />}
        {target && <input type="hidden" name="targetId" value={target.id} />}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className={LABEL}>Name</span>
            <input
              name="name"
              required
              minLength={2}
              maxLength={60}
              defaultValue={target?.name ?? ""}
              placeholder="Ajfan POS — primary"
              className={FIELD}
            />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Engine</span>
            <select
              name="engine"
              value={engine}
              onChange={(event) => setEngine(event.currentTarget.value as TargetEngine)}
              className={FIELD}
            >
              <option value="sqlserver">SQL Server</option>
              <option value="mysql">MySQL / MariaDB</option>
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <label className="space-y-1">
            <span className={LABEL}>Host or IP</span>
            <input
              name="host"
              required
              defaultValue={target?.host ?? ""}
              placeholder="SQL-BLR-01 or 10.20.0.14"
              className={FIELD}
            />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Port</span>
            <input
              name="port"
              type="number"
              min={1}
              max={65535}
              key={engine}
              defaultValue={target?.port ?? DEFAULT_PORTS[engine]}
              className={FIELD}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className={LABEL}>Login</span>
            <input
              name="username"
              required
              autoComplete="off"
              defaultValue={target?.username ?? ""}
              placeholder="billing_reader"
              className={FIELD}
            />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Password</span>
            <span className="relative block">
              <input
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required={!target}
                placeholder={
                  target?.hasPassword ? "Stored — leave blank to keep it" : "Required"
                }
                className={`${FIELD} pr-9`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-1.5 top-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-[#eef2f8] hover:text-navy"
              >
                {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </span>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <label className="space-y-1">
            <span className={LABEL}>Databases</span>
            <input
              name="databases"
              defaultValue={target?.databases.join(", ") ?? ""}
              placeholder="eShopaid_Ajfan, eShopaid_Cochin — blank reads every visible database"
              className={FIELD}
            />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Lookback (days)</span>
            <input
              name="lookbackDays"
              type="number"
              min={1}
              max={90}
              defaultValue={target?.lookbackDays ?? 7}
              className={FIELD}
            />
          </label>
        </div>

        <div className="rounded-lg border border-line bg-canvas/50 px-3 py-2">
          <button
            type="button"
            onClick={() => setAdvanced((value) => !value)}
            className="text-[12px] font-semibold text-navy hover:underline"
          >
            {advanced ? "Hide" : "Show"} table and column names
          </button>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
            Leave blank for the default POS names. Set them when a build stores bills elsewhere.
          </p>
          {advanced && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {[
                ["saleTable", "Sale table", target?.saleTable, "SaleInformation"],
                ["storeTable", "Store table", target?.storeTable, "store"],
                ["storeCol", "Store code column", target?.storeCol, "storecode"],
                ["billDateCol", "Bill date column", target?.billDateCol, "billdate"],
                ["billTimeCol", "Bill time column", target?.billTimeCol, "billtime"],
              ].map(([name, label, value, placeholder]) => (
                <label key={name} className="space-y-1">
                  <span className={LABEL}>{label}</span>
                  <input
                    name={name}
                    defaultValue={value ?? ""}
                    placeholder={placeholder}
                    className="h-8 w-full rounded border border-line-strong bg-surface px-2 font-mono text-[12px] text-navy outline-none placeholder:font-sans placeholder:text-muted focus:border-navy"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        {state.error && (
          <p className="rounded-md border border-danger/30 bg-danger-soft px-2.5 py-2 text-[12.5px] text-danger">
            {state.error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className={buttonClass({ variant: "secondary", size: "md" })} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={buttonClass({ variant: "primary", size: "md" })} disabled={pending}>
            {pending ? "Saving…" : target ? "Save changes" : "Add connection"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
