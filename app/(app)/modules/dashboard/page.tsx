import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  ListChecks,
  Plus,
  Server,
  Ticket,
} from "lucide-react";
import clsx from "clsx";
import { PageHeader } from "@/components/ui/page-header";
import { StatusPill } from "@/components/ui/status-pill";
import { buttonClass } from "@/components/ui/button";
import { OverviewCharts } from "@/components/dashboard/overview-charts";
import { requireUser } from "@/lib/auth";
import { can, visibleModules } from "@/lib/access";
import { TICKET_STATES } from "@/lib/tickets/core";
import { isOpenStatus, TASK_STATUS_OPTIONS } from "@/lib/tasks/options";
import { integrationStatus } from "@/lib/integrations/store";
import { roleOf } from "@/lib/roles";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  daysUntil,
  listApprovals,
  listClients,
  listPatchInbox,
  listRenewals,
  listTickets,
} from "@/lib/records/repository";
import { listApplications } from "@/lib/iis/repository";
import { listAgents } from "@/lib/agents/store";
import { agentFreshness, type AgentFreshness } from "@/lib/agents/core";
import { listTasks } from "@/lib/tasks/repository";
import {
  axisLabel,
  CHART_COLORS,
  countSlices,
  dailyCounts,
  lastDays,
  topSlices,
  type ChartSlice,
} from "@/lib/dashboard/charts";
import { formatDayMonth } from "@/lib/format";

export const metadata: Metadata = { title: "Overview" };

/**
 * The overview is assembled from what this person may open.
 *
 * It used to be the same page for everybody: a task chart for a receptionist
 * who has no tasks, an approvals list for someone who cannot approve. Every
 * block below is behind its module — the chart, the metric, the list and the
 * read that feeds them — so a role sees a dashboard for the workspace it
 * actually has, not a tour of the one it does not.
 */

const TICKET_COLORS: Record<string, string> = {
  new: CHART_COLORS.sky,
  open: CHART_COLORS.navy,
  pending: CHART_COLORS.amber,
  closed: CHART_COLORS.teal,
  merged: CHART_COLORS.slate,
};

const TASK_COLORS: Record<string, string> = {
  todo: CHART_COLORS.sky,
  in_progress: CHART_COLORS.gold,
  feedback: CHART_COLORS.amber,
  completed: CHART_COLORS.teal,
  failed: CHART_COLORS.clay,
  reopen: CHART_COLORS.plum,
};

const FRESHNESS_ORDER: { id: AgentFreshness; label: string; color: string }[] = [
  { id: "live", label: "Reporting", color: CHART_COLORS.teal },
  { id: "late", label: "Late", color: CHART_COLORS.amber },
  { id: "stale", label: "Silent", color: CHART_COLORS.clay },
  { id: "never", label: "Never seen", color: CHART_COLORS.slate },
];

const ENVIRONMENT_ORDER = ["production", "staging", "development", "dr"] as const;

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export default async function OverviewPage() {
  const user = await requireUser();

  const canTasks = can(user.role, "tasks", "view");
  const canTickets = can(user.role, "tickets", "view");
  const canServers = can(user.role, "servers", "view");
  const canIis = can(user.role, "iis", "view");
  const canClients = can(user.role, "clients", "view");
  const canRenewals = can(user.role, "renewals", "view");
  const canApprovals = can(user.role, "approvals", "view");
  const canApprove = can(user.role, "approvals", "approve");

  // One batch: the overview is the landing page, so nothing waits twice. A read
  // whose module this role cannot open is not merely hidden — it is not made.
  const [tasks, tickets, agentList, applications, clients, renewals, approvals, patchInbox] =
    await Promise.all([
      canTasks ? listTasks() : Promise.resolve([]),
      canTickets ? listTickets() : Promise.resolve([]),
      canServers ? listAgents().then((result) => result.agents) : Promise.resolve([]),
      canIis ? listApplications() : Promise.resolve([]),
      canClients ? listClients() : Promise.resolve([]),
      canRenewals ? listRenewals() : Promise.resolve([]),
      canApprovals ? listApprovals() : Promise.resolve([]),
      canApprovals ? listPatchInbox(user.id) : Promise.resolve([]),
    ]);

  const [redmine, action1] = await Promise.all([
    canTickets ? integrationStatus(user.id, "redmine") : Promise.resolve({ connected: true }),
    canServers ? integrationStatus(user.id, "action1") : Promise.resolve({ connected: true }),
  ]);

  const now = new Date();
  const dayKeys = lastDays(14, now);

  const openTasks = tasks.filter((task) => isOpenStatus(task.status));
  const inProgress = tasks.filter((task) => task.status === "in_progress");
  const overdueTasks = openTasks.filter((task) => task.dueDate && new Date(task.dueDate) < now);
  const openTickets = tickets.filter(
    (ticket) => TICKET_STATES.find((state) => state.id === ticket.state)?.countsAsOpen,
  );
  const pendingApprovals = approvals.filter((approval) => approval.status === "pending");
  const awaitingDecision = pendingApprovals.length + patchInbox.length;
  const liveAgents = agentList.filter(
    (agent) => agentFreshness(agent.lastSeenAt, agent.intervalSeconds, now) === "live",
  );
  const renewalsDue = renewals.filter(
    (renewal) =>
      renewal.status !== "renewed" &&
      renewal.status !== "expired" &&
      daysUntil(renewal.renewalDate, now) <= 30,
  );

  /* ── Chart data, built only for modules this role can open ─────────────── */
  const activitySeries = [
    ...(canTasks
      ? [
          {
            label: "Tasks",
            values: dailyCounts(tasks, dayKeys, (task) => task.createdAt),
            color: CHART_COLORS.navy,
          },
        ]
      : []),
    ...(canTickets
      ? [
          {
            label: "Tickets",
            values: dailyCounts(tickets, dayKeys, (ticket) => ticket.createdAt),
            color: CHART_COLORS.gold,
          },
        ]
      : []),
  ];

  const ticketStates = countSlices(
    tickets,
    (ticket) => ticket.state,
    TICKET_STATES.map((state) => ({
      id: state.id,
      label: state.label,
      color: TICKET_COLORS[state.id] ?? CHART_COLORS.slate,
    })),
  );

  const taskStatuses = countSlices(
    tasks,
    (task) => task.status,
    TASK_STATUS_OPTIONS.map((option) => ({
      id: option.value,
      label: option.label,
      color: TASK_COLORS[option.value] ?? CHART_COLORS.slate,
    })),
  );

  const ticketQueues = topSlices(
    openTickets,
    (ticket) => ticket.queueName || "Unqueued",
    6,
    CHART_COLORS.navy,
  );

  const agents = countSlices(
    agentList,
    (agent) => agentFreshness(agent.lastSeenAt, agent.intervalSeconds, now),
    FRESHNESS_ORDER,
  );

  const environments = countSlices(
    applications,
    (application) => application.environment,
    ENVIRONMENT_ORDER.map((environment, index) => ({
      id: environment,
      label: capitalise(environment === "dr" ? "DR" : environment),
      color: [CHART_COLORS.navy, CHART_COLORS.gold, CHART_COLORS.sky, CHART_COLORS.slate][index],
    })),
  );

  const clientIndustries = topSlices(
    clients,
    (client) => client.industry || "Unspecified",
    6,
    CHART_COLORS.teal,
  );

  const renewalBuckets: ChartSlice[] = (() => {
    const buckets = [
      { id: "week", label: "0–7 d", test: (days: number) => days <= 7, color: CHART_COLORS.clay },
      { id: "month", label: "8–30 d", test: (days: number) => days > 7 && days <= 30, color: CHART_COLORS.amber },
      { id: "quarter", label: "31–90 d", test: (days: number) => days > 30 && days <= 90, color: CHART_COLORS.gold },
      { id: "later", label: "90+ d", test: (days: number) => days > 90, color: CHART_COLORS.slate },
    ];
    const live = renewals.filter(
      (renewal) => renewal.status !== "renewed" && renewal.status !== "expired",
    );
    return buckets
      .map((bucket) => ({
        id: bucket.id,
        label: bucket.label,
        color: bucket.color,
        value: live.filter((renewal) => bucket.test(daysUntil(renewal.renewalDate, now))).length,
      }))
      .filter((slice) => slice.value > 0);
  })();

  /* ── Needs attention, same rule: only what this role can act on ────────── */
  const attention = [
    ...(canApprovals
      ? patchInbox.slice(0, 2).map((plan) => ({
          id: plan.id,
          title: plan.endpointName,
          meta: `Patching sign-off · ${formatDayMonth(`${plan.plannedDate}T12:00:00`, now)}`,
          href: "/modules/approvals#patching-signoffs",
          status: "pending",
        }))
      : []),
    ...(canApprovals
      ? pendingApprovals.slice(0, 2).map((approval) => ({
          id: approval.id,
          title: approval.title,
          meta: `Approval · ${approval.requesterName}`,
          href: "/modules/approvals",
          status: "pending",
        }))
      : []),
    ...(canRenewals
      ? [...renewalsDue]
          .sort((a, b) => daysUntil(a.renewalDate, now) - daysUntil(b.renewalDate, now))
          .slice(0, 2)
          .map((renewal) => ({
            id: renewal.id,
            title: renewal.item,
            meta: `Renewal · ${formatDayMonth(renewal.renewalDate, now)}`,
            href: "/modules/renewals",
            status: renewal.status,
          }))
      : []),
    ...(canTasks
      ? overdueTasks.slice(0, 2).map((task) => ({
          id: task.id,
          title: task.title,
          meta: `Task · due ${formatDayMonth(task.dueDate!, now)}`,
          href: "/modules/tasks",
          status: "overdue",
        }))
      : []),
    ...(canServers
      ? agentList
          .filter((agent) => agentFreshness(agent.lastSeenAt, agent.intervalSeconds, now) === "stale")
          .slice(0, 2)
          .map((agent) => ({
            id: agent.id,
            title: agent.hostname,
            meta: "Server agent silent",
            href: "/modules/servers?view=agents",
            status: "overdue",
          }))
      : []),
  ].slice(0, 5);

  const modules = visibleModules(user.role);
  const showSetup =
    (canTickets && !redmine.connected) ||
    (canServers && !action1.connected && can(user.role, "servers", "view"));

  const metrics = [
    ...(canTasks
      ? [
          {
            label: "Open tasks",
            value: openTasks.length,
            foot: `${tasks.filter((task) => task.status === "completed").length} completed`,
            icon: ListChecks,
            alert: false,
          },
          {
            label: "In progress",
            value: inProgress.length,
            foot: overdueTasks.length > 0 ? `${overdueTasks.length} overdue` : "On schedule",
            icon: CircleDot,
            alert: overdueTasks.length > 0,
          },
        ]
      : []),
    ...(canTickets
      ? [
          {
            label: "Open tickets",
            value: openTickets.length,
            foot: `${tickets.length} in total`,
            icon: Ticket,
            alert: false,
          },
        ]
      : []),
    ...(canApprovals
      ? [
          {
            label: "Pending approvals",
            value: awaitingDecision,
            foot:
              patchInbox.length > 0
                ? `${patchInbox.length} patch ${patchInbox.length === 1 ? "sign-off" : "sign-offs"}`
                : canApprove
                  ? "Awaiting your decision"
                  : "Awaiting leadership",
            icon: BadgeCheck,
            alert: false,
          },
        ]
      : []),
    ...(canServers
      ? [
          {
            label: "Servers reporting",
            value: liveAgents.length,
            foot: `${agentList.length} agents installed`,
            icon: Server,
            alert: agentList.length > 0 && liveAgents.length < agentList.length,
          },
        ]
      : []),
    ...(canRenewals
      ? [
          {
            label: "Renewals within 30 days",
            value: renewalsDue.length,
            foot: "Across all owners",
            icon: CalendarClock,
            alert: false,
          },
        ]
      : []),
  ].slice(0, 4);

  return (
    <div className="space-y-9">
      <PageHeader
        title="Overview"
        actions={
          <>
            {canApprovals && (
              <Link href="/modules/approvals" className={buttonClass({ variant: "secondary" })}>
                Approvals
              </Link>
            )}
            {canTasks && (
              <Link href="/modules/tasks/new" className={buttonClass()}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                New task
              </Link>
            )}
          </>
        }
      />

      {/* KPI strip — one metric per module this role can open. */}
      {metrics.length > 0 && (
        <section aria-label="Key metrics">
          <dl className="grid grid-cols-2 gap-y-6 border-y border-line py-5 lg:grid-cols-4">
            {metrics.map((metric, index) => (
              <div
                key={metric.label}
                className={clsx(
                  "px-4 first:pl-0 lg:px-7",
                  index > 0 && "border-l border-line",
                  index === 2 && "max-lg:border-l-0 max-lg:pl-0",
                )}
              >
                <dt className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
                  <metric.icon className="h-3.5 w-3.5 text-navy-soft/60" aria-hidden />
                  {metric.label}
                </dt>
                <dd className="mt-2 text-[30px] font-semibold leading-none tracking-[-0.02em] text-navy tabular-nums">
                  {metric.value}
                </dd>
                <p
                  className={clsx(
                    "mt-1.5 text-[11.5px]",
                    metric.alert ? "text-danger" : "text-muted",
                  )}
                >
                  {metric.foot}
                </p>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Charts — MUI X, one card per module in view. */}
      <section aria-labelledby="charts-heading" className="space-y-3">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="charts-heading" className="text-[14px] font-semibold text-navy">
              Across your workspace
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              Only the modules your access level can open
            </p>
          </div>
        </div>

        <OverviewCharts
          activity={
            activitySeries.length > 0
              ? { labels: dayKeys.map(axisLabel), series: activitySeries }
              : undefined
          }
          ticketStates={canTickets ? ticketStates : undefined}
          taskStatuses={canTasks ? taskStatuses : undefined}
          ticketQueues={canTickets ? ticketQueues : undefined}
          agents={canServers ? agents : undefined}
          environments={canIis ? environments : undefined}
          clients={canClients ? clientIndustries : undefined}
          renewals={canRenewals ? renewalBuckets : undefined}
        />
      </section>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">
        {/* Recent tasks */}
        <section className="lg:col-span-2" aria-labelledby="recent-heading">
          {canTasks ? (
            <>
              <div className="flex items-end justify-between gap-4">
                <div>
                  <h2 id="recent-heading" className="text-[14px] font-semibold text-navy">
                    Recent tasks
                  </h2>
                  <p className="mt-0.5 text-[12px] text-muted">Across every team</p>
                </div>
                <Link
                  href="/modules/tasks"
                  className="text-[12.5px] font-medium text-navy transition hover:text-gold"
                >
                  View all
                </Link>
              </div>

              {tasks.length === 0 ? (
                <p className="mt-4 border-t border-line pt-5 text-[12.5px] text-muted">
                  No tasks yet.{" "}
                  <Link href="/modules/tasks/new" className="font-medium text-navy hover:text-gold">
                    Create the first one
                  </Link>
                  .
                </p>
              ) : (
                <Table className="mt-3 min-w-[640px] border-collapse">
                  <TableHeader>
                    <TableRow className="border-y border-line hover:bg-transparent">
                      <TableHead className="py-2.5 pl-0 pr-4">Task</TableHead>
                      <TableHead className="py-2.5 pl-0 pr-4">Team</TableHead>
                      <TableHead className="py-2.5 pl-0 pr-4">Due</TableHead>
                      <TableHead className="py-2.5 pl-0 text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tasks.slice(0, 6).map((task) => (
                      <TableRow key={task.id}>
                        <TableCell className="py-3 pl-0 pr-4">
                          <span className="block text-[12.5px] font-medium text-navy">
                            {task.title}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10.5px] text-muted">
                            {task.id}
                          </span>
                        </TableCell>
                        <TableCell className="py-3 pl-0 pr-4 text-[12px] text-body">
                          {roleOf(task.assigneeRole).label}
                        </TableCell>
                        <TableCell className="py-3 pl-0 pr-4 text-[12px] text-body">
                          {task.dueDate ? formatDayMonth(task.dueDate, now) : "—"}
                        </TableCell>
                        <TableCell className="py-3 pl-0 text-right">
                          <StatusPill status={task.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </>
          ) : (
            <>
              <h2 className="text-[14px] font-semibold text-navy">Your workspace</h2>
              <p className="mt-0.5 text-[12px] text-muted">
                Modules you can open are listed below.
              </p>
            </>
          )}
        </section>

        {/* Attention */}
        <section aria-labelledby="attention-heading">
          <div className="flex items-end justify-between gap-3">
            <h2 id="attention-heading" className="text-[14px] font-semibold text-navy">
              Needs attention
            </h2>
            {attention.length > 0 && (
              <span className="rounded bg-[#eef2f8] px-1.5 py-0.5 text-[10.5px] font-medium text-body">
                {attention.length}
              </span>
            )}
          </div>

          {attention.length === 0 ? (
            <p className="mt-5 flex items-center gap-2 border-t border-line pt-5 text-[12.5px] text-muted">
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden />
              Nothing needs your attention right now.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {attention.map((item) => (
                <li key={`${item.href}-${item.id}`}>
                  <Link
                    href={item.href}
                    className="group flex items-start justify-between gap-3 py-3 transition"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] font-medium text-navy group-hover:text-gold">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-[11.5px] text-muted">{item.meta}</span>
                    </span>
                    <StatusPill status={item.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Modules in this workspace, plus any connection this role can make. */}
      <section aria-labelledby="workspace-heading" className="grid grid-cols-1 gap-10 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <h2 id="workspace-heading" className="text-[14px] font-semibold text-navy">
            Workspace
          </h2>

          <ul className="mt-4 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            {modules
              .filter((module) => module.id !== "dashboard")
              .map((module) => (
                <li key={module.id}>
                  <Link
                    href={module.href}
                    className="group flex items-center justify-between gap-3 border-b border-line py-2.5"
                  >
                    <span className="text-[12.5px] text-body transition group-hover:text-navy">
                      {module.title}
                    </span>
                    <ArrowRight
                      className="h-3.5 w-3.5 text-muted transition group-hover:translate-x-0.5 group-hover:text-gold"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
          </ul>
        </div>

        {showSetup && (
          <div>
            <h2 className="text-[14px] font-semibold text-navy">Connections</h2>
            <p className="mt-0.5 text-[12px] text-muted">Not connected yet</p>

            <ul className="mt-3 divide-y divide-line border-t border-line">
              {canTickets && !redmine.connected && (
                <li className="flex items-start gap-3 py-3">
                  <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded bg-[#eef2f8] text-navy-soft">
                    <Ticket className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-medium text-navy">Redmine</p>
                    <p className="mt-0.5 text-[11.5px] text-muted">No API key yet</p>
                  </div>
                  <Link
                    href="/modules/settings/integrations"
                    className="text-[11.5px] font-medium text-navy hover:text-gold"
                  >
                    Connect
                  </Link>
                </li>
              )}
              {canServers && !action1.connected && (
                <li className="flex items-start gap-3 py-3">
                  <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded bg-[#eef2f8] text-navy-soft">
                    <Server className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-medium text-navy">Action1</p>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {user.role === "it_manager" || user.role === "it_engineer"
                        ? "No API key yet"
                        : "Managed by IT"}
                    </p>
                  </div>
                  {(user.role === "it_manager" || user.role === "it_engineer") && (
                    <Link
                      href="/modules/settings/integrations"
                      className="text-[11.5px] font-medium text-navy hover:text-gold"
                    >
                      Configure
                    </Link>
                  )}
                </li>
              )}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
