"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Eye,
  Play,
  Power,
  Server,
  Terminal,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import {
  AGENT_TARGETS,
  agentInstallCommand,
  type AgentPlatform,
} from "@/lib/agents/targets";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog } from "@/components/ui/dialog";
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
import { agentFreshness, type AgentFreshness, windowLabel } from "@/lib/agents/core";
import type { AgentRecord, AgentReportRow } from "@/lib/agents/store";
import {
  deleteDatabaseTargetAction,
  removeAgentAction,
  runAgentNowAction,
  saveDatabaseTargetAction,
  setAgentEnabledAction,
  setAgentIntervalAction,
  setAgentWindowAction,
  setDatabaseTargetEnabledAction,
} from "@/app/(app)/modules/servers/actions";
import {
  DEFAULT_PORTS,
  ENGINE_LABELS,
  type DatabaseTarget,
  type TargetEngine,
} from "@/lib/agents/database-target-types";

const INTERVALS: { seconds: number; label: string }[] = [
  { seconds: 60, label: "1 minute" },
  { seconds: 300, label: "5 minutes" },
  { seconds: 900, label: "15 minutes" },
  { seconds: 1800, label: "30 minutes" },
  { seconds: 3600, label: "1 hour" },
  { seconds: 10800, label: "3 hours" },
  { seconds: 21600, label: "6 hours" },
  { seconds: 43200, label: "12 hours" },
  { seconds: 86400, label: "24 hours" },
];

function minutesLabel(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function ago(value: string | null): string {
  if (!value) return "Never";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "Never";
  const seconds = Math.max(0, Math.round((Date.now() - at.getTime()) / 1000));
  if (seconds < 90) return "Just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 129600) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

const FRESHNESS: Record<AgentFreshness, { label: string; className: string }> = {
  live: { label: "Reporting", className: "border-[#c9e5d4] bg-[#eef8f1] text-[#1d6b3f]" },
  late: { label: "Late", className: "border-[#ecd9b6] bg-warning-soft text-[#7b5c1d]" },
  stale: { label: "Silent", className: "border-[#f2cfcf] bg-[#fdf1f1] text-[#8c2f2f]" },
  never: { label: "Never seen", className: "border-line bg-canvas text-muted" },
};

function Pill({ tone, children }: { tone: AgentFreshness; children: React.ReactNode }) {
  const style = FRESHNESS[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${style.className}`}
    >
      {children}
    </span>
  );
}

function InstallCard({ portalUrl }: { portalUrl: string }) {
  const [copied, setCopied] = useState(false);
  // Windows stays the default because most fleets are Windows; the Linux agent
  // is the same protocol and the same one-command install.
  const [platform, setPlatform] = useState<AgentPlatform>("windows");
  const command = useMemo(() => {
    const target =
      AGENT_TARGETS.find((item) => item.os === platform && item.arch === "amd64") ?? AGENT_TARGETS[0];
    return agentInstallCommand(target, portalUrl);
  }, [platform, portalUrl]);

  return (
    <div className="border border-line bg-surface">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <Terminal className="h-3.5 w-3.5 text-muted" aria-hidden />
        <span className="text-[11px] font-medium uppercase tracking-[0.09em] text-muted">
          Install on a server
        </span>
      </div>
      <div className="space-y-3 px-4 py-3">
        <ol className="list-inside list-decimal space-y-1 text-[12.5px] leading-relaxed text-body">
          <li>
            Settings → Security → API keys: create a key with{" "}
            <span className="font-medium text-navy">Report as a server agent</span> and copy it
            once.
          </li>
          <li>
            Run the block below on the server —{" "}
            {platform === "windows" ? "an elevated PowerShell window" : "any shell, with sudo"}.
          </li>
          <li>
            The box appears here within a minute; every later interval change is made on this
            page, never on the server.
          </li>
        </ol>
        <div className="flex items-center gap-1.5">
          {(["windows", "linux"] as AgentPlatform[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setPlatform(value)}
              aria-pressed={platform === value}
              className={buttonClass({
                variant: platform === value ? "primary" : "secondary",
                size: "sm",
              })}
            >
              {value === "windows" ? "Windows (x64 / ARM64)" : "Linux (amd64 / arm64)"}
            </button>
          ))}
        </div>
        <pre className="overflow-x-auto rounded bg-canvas p-3 text-[11.5px] leading-relaxed text-navy">
          {command}
        </pre>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(command);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
            {copied ? "Copied" : "Copy command"}
          </button>
          <Link href="/modules/settings/security" className={buttonClass({ variant: "ghost", size: "sm" })}>
            Open API keys
          </Link>
        </div>
      </div>
    </div>
  );
}

export function AgentsView({
  agents,
  latest,
  targets,
  canManage,
  portalUrl,
  error,
}: {
  agents: AgentRecord[];
  /** The newest report per agent, keyed by agent id. */
  latest: Record<string, AgentReportRow>;
  /** The database connections each agent was given, keyed by agent id. */
  targets: Record<string, DatabaseTarget[]>;
  canManage: boolean;
  portalUrl: string;
  error: string | null;
}) {
  const [viewing, setViewing] = useState<AgentRecord | null>(null);

  const summary = useMemo(() => {
    const now = new Date();
    const counts = { live: 0, late: 0, stale: 0, never: 0 };
    for (const agent of agents) {
      counts[agentFreshness(agent.lastSeenAt, agent.intervalSeconds, now)] += 1;
    }
    return counts;
  }, [agents]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Server agents"
        actions={
          <Link href="/modules/servers" className={buttonClass({ variant: "secondary", size: "sm" })}>
            <Server className="h-3.5 w-3.5" aria-hidden />
            Endpoints
          </Link>
        }
      >
        <p className="pb-3 text-[12px] text-body">
          One PowerShell service per server reports in at the interval set here. The interval,
          the collection window and “Run now” all reach the box on its next check-in — nothing
          is edited on the server itself.
        </p>
        {agents.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-3 text-[11.5px]">
            <span className="inline-flex items-center gap-1.5 text-muted">
              <Activity className="h-3.5 w-3.5" aria-hidden />
              {agents.length} agent{agents.length === 1 ? "" : "s"}
            </span>
            <span className="text-success">{summary.live} reporting</span>
            {summary.late > 0 && <span className="text-warning">{summary.late} late</span>}
            {summary.stale > 0 && <span className="text-danger">{summary.stale} silent</span>}
            {summary.never > 0 && <span className="text-muted">{summary.never} never seen</span>}
          </div>
        )}
      </PageHeader>

      {error && (
        <div className="flex items-start gap-2 border border-[#f0dfb4] bg-warning-soft px-4 py-3 text-[12.5px] text-[#7b5c1d]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </div>
      )}

      {agents.length === 0 ? (
        <div className="space-y-4">
          <EmptyState
            icon={Server}
            title="No agents have reported yet"
            description="Install the agent on a server and it will appear here on its first check-in."
          />
          <InstallCard portalUrl={portalUrl} />
        </div>
      ) : (
        <>
          <div className="overflow-hidden border border-line bg-surface">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Server</TableHead>
                  <TableHead>System</TableHead>
                  <TableHead>Last seen</TableHead>
                  <TableHead>Collected</TableHead>
                  <TableHead className="w-[210px]">Interval</TableHead>
                  <TableHead>Window</TableHead>
                  <TableHead className="text-right">Controls</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agents.map((agent) => {
                  const report = latest[agent.id];
                  const tone = agentFreshness(agent.lastSeenAt, agent.intervalSeconds);
                  return (
                    <TableRow key={agent.id}>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => setViewing(agent)}
                          className="text-left font-medium text-navy hover:underline"
                        >
                          {agent.hostname}
                        </button>
                        <span className="mt-0.5 block text-[11px] text-muted">
                          {agent.domain && agent.domain !== "WORKGROUP" ? agent.domain : "—"}
                          {agent.agentVersion ? ` · agent ${agent.agentVersion}` : ""}
                        </span>
                      </TableCell>
                      <TableCell className="text-[12px] text-body">
                        {agent.osName ?? "—"}
                        {agent.osVersion ? (
                          <span className="mt-0.5 block text-[11px] text-muted">{agent.osVersion}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Pill tone={tone}>{FRESHNESS[tone].label}</Pill>
                        <span className="mt-1 block text-[11px] text-muted">
                          {ago(agent.lastSeenAt)}
                        </span>
                      </TableCell>
                      <TableCell className="text-[11.5px] text-body">
                        {report ? (
                          <span className="tabular-nums">
                            {String(report.summary.servicesRunning ?? "—")} services ·{" "}
                            {String(report.summary.errorsLast24h ?? "—")} errors
                            <span className="mt-0.5 block text-[11px] text-muted">
                              {ago(report.receivedAt)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted">No report yet</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {canManage ? (
                          <form action={setAgentIntervalAction} className="flex items-center gap-1.5">
                            <input type="hidden" name="agentId" value={agent.id} />
                            <select
                              name="intervalSeconds"
                              defaultValue={String(agent.intervalSeconds)}
                              aria-label={`Interval for ${agent.hostname}`}
                              className="h-8 rounded-md border border-line-strong bg-surface px-1.5 text-[12px] text-navy outline-none focus:border-navy"
                            >
                              {INTERVALS.map((option) => (
                                <option key={option.seconds} value={option.seconds}>
                                  {option.label}
                                </option>
                              ))}
                              {!INTERVALS.some((option) => option.seconds === agent.intervalSeconds) && (
                                <option value={agent.intervalSeconds}>
                                  {minutesLabel(agent.intervalSeconds)}
                                </option>
                              )}
                            </select>
                            <button
                              type="submit"
                              title={`Save the interval for ${agent.hostname}`}
                              aria-label={`Save the interval for ${agent.hostname}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line-strong text-navy hover:bg-[#f2f5fa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy/25"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </form>
                        ) : (
                          <span className="text-[12px] text-body">
                            {minutesLabel(agent.intervalSeconds)}
                          </span>
                        )}
                        {agent.reportedIntervalSeconds &&
                          agent.reportedIntervalSeconds !== agent.intervalSeconds && (
                            <span className="mt-1 block text-[10.5px] text-warning">
                              Box still asks for {minutesLabel(agent.reportedIntervalSeconds)}
                            </span>
                          )}
                      </TableCell>
                      <TableCell className="text-[12px] text-body">
                        {windowLabel(agent.window)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {canManage && (
                            <>
                              <form action={runAgentNowAction}>
                                <input type="hidden" name="agentId" value={agent.id} />
                                <IconActionButton
                                  label="Run now — collect on the next check-in"
                                  tone="primary"
                                  title="Run now"
                                  className="border border-line-strong"
                                >
                                  <Play className="h-3.5 w-3.5" aria-hidden />
                                </IconActionButton>
                              </form>
                              <form action={setAgentEnabledAction}>
                                <input type="hidden" name="agentId" value={agent.id} />
                                <input type="hidden" name="enabled" value={agent.enabled ? "false" : "true"} />
                                <IconActionButton
                                  label={agent.enabled ? "Stop collecting" : "Resume collecting"}
                                  tone="primary"
                                  className="border border-line-strong"
                                >
                                  <Power className="h-3.5 w-3.5" aria-hidden />
                                </IconActionButton>
                              </form>
                            </>
                          )}
                          <IconActionButton
                            label={`Details for ${agent.hostname}`}
                            tone="primary"
                            className="border border-line-strong"
                            onClick={() => setViewing(agent)}
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden />
                          </IconActionButton>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {canManage && <InstallCard portalUrl={portalUrl} />}
        </>
      )}

      <Dialog
        open={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing ? viewing.hostname : "Agent"}
        size="lg"
        footer={
          <div className="flex items-center justify-between gap-2">
            {canManage && viewing ? (
              <form
                action={removeAgentAction}
                onSubmit={(event) => {
                  if (!window.confirm(`Remove ${viewing.hostname}? Its history is deleted; the service keeps reporting and will reappear.`)) {
                    event.preventDefault();
                  }
                }}
              >
                <input type="hidden" name="agentId" value={viewing.id} />
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#f2cfcf] px-3 text-[12px] font-medium text-danger hover:bg-[#fdf1f1]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Remove
                </button>
              </form>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => setViewing(null)}
              className="inline-flex h-8 items-center rounded-md border border-line-strong bg-surface px-3 text-[12px] font-medium text-navy hover:bg-[#f2f5fa]"
            >
              Close
            </button>
          </div>
        }
      >
        {viewing && (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px]">
              <Detail label="Machine key" value={viewing.agentKey} mono />
              <Detail label="Status" value={viewing.enabled ? "Collecting" : "Paused"} />
              <Detail label="Interval" value={minutesLabel(viewing.intervalSeconds)} />
              <Detail label="Window" value={windowLabel(viewing.window)} />
              <Detail label="Last seen" value={ago(viewing.lastSeenAt)} />
              <Detail label="Last report" value={ago(viewing.lastReportAt)} />
              {viewing.lastError && <Detail label="Last error" value={viewing.lastError} />}
            </dl>

            {canManage && (
              <form action={setAgentWindowAction} className="border border-line bg-canvas px-3 py-2.5">
                <input type="hidden" name="agentId" value={viewing.id} />
                <span className="block text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">
                  Collection window
                </span>
                <div className="mt-1.5 flex flex-wrap items-end gap-2">
                  <label className="block w-[124px]">
                    <span className="mb-1 block text-[11px] text-muted">From</span>
                    <input
                      type="time"
                      name="windowStart"
                      step={60}
                      className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-[13px] text-navy"
                    />
                  </label>
                  <span className="pb-2 text-[12px] text-muted">to</span>
                  <label className="block w-[124px]">
                    <span className="mb-1 block text-[11px] text-muted">To</span>
                    <input
                      type="time"
                      name="windowEnd"
                      step={60}
                      className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-[13px] text-navy"
                    />
                  </label>
                  <button type="submit" className={buttonClass({ variant: "secondary", size: "sm" })}>
                    Save window
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  Leave both blank to collect around the clock. Outside the window the agent
                  sleeps until it opens again.
                </p>
              </form>
            )}

            {canManage && (
              <ConnectionsPanel
                agentId={viewing.id}
                hostname={viewing.hostname}
                connections={targets[viewing.id] ?? []}
              />
            )}

            {latest[viewing.id] ? (
              <div>
                <span className="block text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">
                  Latest collection
                </span>
                <pre className="mt-1.5 max-h-72 overflow-auto rounded bg-canvas p-3 text-[11px] leading-relaxed text-navy">
                  {JSON.stringify(latest[viewing.id].summary, null, 2)}
                </pre>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-[12.5px] text-muted">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                Nothing collected yet — press “Run now” and it will arrive on the next check-in.
              </p>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">{label}</dt>
      <dd className={`mt-1 break-words text-navy ${mono ? "font-mono text-[12px]" : ""}`}>{value}</dd>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Database connections                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The databases an agent collects from.
 *
 * They are configured here and not on the server: the password is sealed with
 * the portal's key and handed to the agent on check-in, so a rebuild comes back
 * with its connections already in place, and a rotated password is one edit
 * rather than a visit to every box. Both engines take the same fields — what
 * differs is the default port and the driver the agent picks.
 */
function ConnectionsPanel({
  agentId,
  hostname,
  connections,
}: {
  agentId: string;
  hostname: string;
  connections: DatabaseTarget[];
}) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="border border-line bg-canvas px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">
          Database connections · {connections.length}
        </span>
        <button
          type="button"
          onClick={() => setAdding((value) => !value)}
          className="text-[11.5px] font-medium text-navy-soft transition hover:text-navy"
        >
          {adding ? "Cancel" : "Add a connection"}
        </button>
      </div>

      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        SQL Server and MySQL. Passwords are sealed in the portal and reach {hostname} on its
        next check-in; nothing is edited on the server.
      </p>

      {connections.length > 0 && (
        <div className="mt-2 divide-y divide-line border border-line bg-surface">
          {connections.map((connection) => (
            <div key={connection.id} className="px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[12.5px] font-medium text-navy">{connection.name}</span>
                <span className="text-[11px] text-muted">
                  {ENGINE_LABELS[connection.engine]} · {connection.host}:{connection.port}
                </span>
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${
                    connection.enabled
                      ? "border-[#cfe6d8] bg-success-soft text-success"
                      : "border-line bg-canvas text-muted"
                  }`}
                >
                  {connection.enabled ? "Collecting" : "Paused"}
                </span>
                <div className="ml-auto flex items-center gap-1.5">
                  <form action={setDatabaseTargetEnabledAction}>
                    <input type="hidden" name="targetId" value={connection.id} />
                    <input type="hidden" name="enabled" value={connection.enabled ? "false" : "true"} />
                    <button
                      type="submit"
                      className="text-[11px] font-medium text-navy-soft transition hover:text-navy"
                    >
                      {connection.enabled ? "Pause" : "Resume"}
                    </button>
                  </form>
                  <form action={deleteDatabaseTargetAction}>
                    <input type="hidden" name="targetId" value={connection.id} />
                    <button
                      type="submit"
                      className="text-[11px] font-medium text-danger transition hover:underline"
                    >
                      Remove
                    </button>
                  </form>
                </div>
              </div>
              <p className="mt-0.5 text-[11px] text-muted">
                {connection.databases.length > 0
                  ? connection.databases.join(", ")
                  : "every user database"}{" "}
                · {connection.lookbackDays}-day lookback
                {connection.hasPassword ? "" : " · no password stored"}
              </p>
              <details className="mt-1">
                <summary className="cursor-pointer text-[11px] text-navy-soft hover:text-navy">
                  Edit
                </summary>
                <ConnectionForm agentId={agentId} connection={connection} />
              </details>
            </div>
          ))}
        </div>
      )}

      {connections.length === 0 && !adding && (
        <p className="mt-2 text-[11.5px] text-muted">
          No connections yet. The agent collects the server&rsquo;s own inventory until one is added.
        </p>
      )}

      {adding && (
        <div className="mt-2 border border-line bg-surface px-2.5 py-2">
          <ConnectionForm agentId={agentId} onDone={() => setAdding(false)} />
        </div>
      )}
    </div>
  );
}

function ConnectionForm({
  agentId,
  connection,
  onDone,
}: {
  agentId: string;
  connection?: DatabaseTarget;
  onDone?: () => void;
}) {
  const [engine, setEngine] = useState<TargetEngine>(connection?.engine ?? "sqlserver");

  return (
    <form
      action={async (formData: FormData) => {
        await saveDatabaseTargetAction(formData);
        onDone?.();
      }}
      className="mt-2 grid grid-cols-2 gap-2"
    >
      <input type="hidden" name="agentId" value={agentId} />
      {connection && <input type="hidden" name="targetId" value={connection.id} />}

      <label className="col-span-2 block">
        <span className="mb-1 block text-[11px] text-muted">Name</span>
        <input
          name="name"
          required
          defaultValue={connection?.name ?? ""}
          placeholder="Thrissur shop SQL"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Engine</span>
        <select
          name="engine"
          value={engine}
          onChange={(event) => setEngine(event.target.value as TargetEngine)}
          className={INPUT}
        >
          {(Object.keys(ENGINE_LABELS) as TargetEngine[]).map((value) => (
            <option key={value} value={value}>
              {ENGINE_LABELS[value]}
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Port</span>
        <input
          name="port"
          type="number"
          min={1}
          max={65535}
          key={engine}
          defaultValue={String(connection?.port ?? DEFAULT_PORTS[engine])}
          className={INPUT}
        />
      </label>

      <label className="col-span-2 block">
        <span className="mb-1 block text-[11px] text-muted">Host or IP</span>
        <input
          name="host"
          required
          defaultValue={connection?.host ?? ""}
          placeholder="10.20.0.15 or SQL-BLR-01"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Login</span>
        <input name="username" required defaultValue={connection?.username ?? ""} className={INPUT} />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required={!connection}
          placeholder={connection?.hasPassword ? "unchanged" : ""}
          className={INPUT}
        />
      </label>

      <label className="col-span-2 block">
        <span className="mb-1 block text-[11px] text-muted">
          Databases — comma separated, blank for every user database
        </span>
        <input
          name="databases"
          defaultValue={connection?.databases.join(", ") ?? ""}
          placeholder="eShopaid_Thrissur, eShopaid_Cochin"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Lookback (days)</span>
        <input
          name="lookbackDays"
          type="number"
          min={1}
          max={90}
          defaultValue={String(connection?.lookbackDays ?? 7)}
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Store column</span>
        <input name="storeCol" defaultValue={connection?.storeCol ?? ""} placeholder="store" className={INPUT} />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Sale table</span>
        <input
          name="saleTable"
          defaultValue={connection?.saleTable ?? ""}
          placeholder="auto-detected"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Store table</span>
        <input
          name="storeTable"
          defaultValue={connection?.storeTable ?? ""}
          placeholder="auto-detected"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Bill date column</span>
        <input
          name="billDateCol"
          defaultValue={connection?.billDateCol ?? ""}
          placeholder="billdate"
          className={INPUT}
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Bill time column</span>
        <input
          name="billTimeCol"
          defaultValue={connection?.billTimeCol ?? ""}
          placeholder="billtime"
          className={INPUT}
        />
      </label>

      <div className="col-span-2 flex items-center justify-end gap-2">
        <button type="submit" className={buttonClass({ variant: "secondary", size: "sm" })}>
          {connection ? "Save connection" : "Add connection"}
        </button>
      </div>
    </form>
  );
}

const INPUT =
  "h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-[12.5px] text-navy outline-none focus:border-navy";
