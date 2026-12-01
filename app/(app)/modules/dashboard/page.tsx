import type { Metadata } from "next";
import Link from "next/link";
import {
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
import { ActivityChart, ChartSections } from "@/components/dashboard/overview-charts";
import { requireUser } from "@/lib/auth";
import { can, visibleModules } from "@/lib/access";
import { TICKET_CHANNELS, TICKET_PRIORITIES, TICKET_STATES } from "@/lib/tickets/core";
import { isOpenStatus, TASK_STATUS_OPTIONS } from "@/lib/tasks/options";
import { roleOf } from "@/lib/roles";
import {
  daysUntil,
  listApprovals,
  listClients,
  listKbArticles,
  listPatchInbox,
  listPatchSchedules,
  listRenewals,
  listRequestTypes,
  listTickets,
} from "@/lib/records/repository";
import {
  listApplications,
  listDatabases,
  listMysqlInstances,
} from "@/lib/iis/repository";
import { listAgents } from "@/lib/agents/store";
import { agentFreshness, type AgentFreshness } from "@/lib/agents/core";
import { listTasks } from "@/lib/tasks/repository";
import {
  axisLabel,
  bucketSlices,
  CHART_COLORS,
  countSlices,
  dailyCounts,
  lastDays,
  sumByCurrency,
  topSlices,
  type ChartCard,
  type ChartSection,
} from "@/lib/dashboard/charts";
import { formatDayMonth, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Overview" };

/**
 * The overview, assembled from what this person may open.
 *
 * Every card, metric and list is behind its own module — including the read
 * that feeds it. A role without IIS has no sites chart and never queries sites,
 * so the dashboard is a picture of the workspace somebody actually has.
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

const TASK_PRIORITIES = [
  { id: "critical", label: "Critical", color: CHART_COLORS.clay },
  { id: "high", label: "High", color: CHART_COLORS.amber },
  { id: "medium", label: "Medium", color: CHART_COLORS.gold },
  { id: "low", label: "Low", color: CHART_COLORS.slate },
];

const PRIORITY_COLORS: Record<string, string> = {
  urgent: CHART_COLORS.clay,
  high: CHART_COLORS.amber,
  normal: CHART_COLORS.navy,
  low: CHART_COLORS.slate,
};

const FRESHNESS: { id: AgentFreshness; label: string; color: string }[] = [
  { id: "live", label: "Reporting", color: CHART_COLORS.teal },
  { id: "late", label: "Late", color: CHART_COLORS.amber },
  { id: "stale", label: "Silent", color: CHART_COLORS.clay },
  { id: "never", label: "Never seen", color: CHART_COLORS.slate },
];

const ENVIRONMENTS = ["production", "staging", "development", "dr"] as const;
const ENV_COLORS: Record<string, string> = {
  production: CHART_COLORS.navy,
  staging: CHART_COLORS.gold,
  development: CHART_COLORS.sky,
  dr: CHART_COLORS.slate,
};

const APP_STATUS_COLORS: Record<string, string> = {
  running: CHART_COLORS.teal,
  stopped: CHART_COLORS.clay,
  degraded: CHART_COLORS.amber,
  maintenance: CHART_COLORS.slate,
};

const PATCH_OUTCOME_COLORS: Record<string, string> = {
  pending: CHART_COLORS.slate,
  completed: CHART_COLORS.teal,
  failed: CHART_COLORS.clay,
  rolled_back: CHART_COLORS.amber,
};

const DAY = 86_400_000;

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** "Ubuntu 22.04.3 LTS" → "Ubuntu"; "Microsoft Windows Server 2022" → "Windows". */
function osFamily(osName: string | null): string {
  if (!osName) return "Unknown";
  if (/windows/i.test(osName)) return "Windows";
  const first = osName.trim().split(/\s+/)[0];
  return first ? capitalise(first) : "Unknown";
}

function daysBetween(from: string, now: Date): number | null {
  const date = new Date(from);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor((now.getTime() - date.getTime()) / DAY);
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
  const canPatching = can(user.role, "patching", "view");
  const canKb = can(user.role, "kb", "view") || canTickets;

  // One batch: the overview is the landing page, so nothing waits twice. A read
  // whose module this role cannot open is not merely hidden — it is not made.
  const [
    tasks,
    tickets,
    agentList,
    applications,
    databases,
    mysql,
    clients,
    renewals,
    approvals,
    patchInbox,
    patchSchedules,
    requestTypes,
    articles,
  ] = await Promise.all([
    canTasks ? listTasks() : Promise.resolve([]),
    canTickets ? listTickets() : Promise.resolve([]),
    canServers ? listAgents().then((result) => result.agents) : Promise.resolve([]),
    canIis ? listApplications() : Promise.resolve([]),
    canIis ? listDatabases() : Promise.resolve([]),
    canIis ? listMysqlInstances() : Promise.resolve([]),
    canClients ? listClients() : Promise.resolve([]),
    canRenewals ? listRenewals() : Promise.resolve([]),
    canApprovals ? listApprovals() : Promise.resolve([]),
    canApprovals ? listPatchInbox(user.id) : Promise.resolve([]),
    canPatching ? listPatchSchedules() : Promise.resolve([]),
    canApprovals ? listRequestTypes() : Promise.resolve([]),
    canKb ? listKbArticles() : Promise.resolve([]),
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

  /* ── Service desk ─────────────────────────────────────────────────────── */
  const service: ChartCard[] = [];

  if (canTickets) {
    const states = countSlices(
      tickets,
      (ticket) => ticket.state,
      TICKET_STATES.map((state) => ({
        id: state.id,
        label: state.label,
        color: TICKET_COLORS[state.id] ?? CHART_COLORS.slate,
      })),
    );
    if (states.length) {
      service.push({
        id: "ticket-states",
        kind: "donut",
        title: "Tickets by state",
        subtitle: "Where every ticket sits today",
        slices: states,
      });
    }

    const priorities = countSlices(
      tickets,
      (ticket) => ticket.priority,
      TICKET_PRIORITIES.map((priority) => ({
        id: priority.id,
        label: priority.label,
        color: PRIORITY_COLORS[priority.id] ?? CHART_COLORS.slate,
      })),
    );
    if (priorities.length) {
      service.push({
        id: "ticket-priority",
        kind: "donut",
        title: "Tickets by priority",
        subtitle: "Urgency across the desk",
        slices: priorities,
      });
    }

    const queues = topSlices(openTickets, (ticket) => ticket.queueName || "Unqueued", 6);
    if (queues.length) {
      service.push({
        id: "ticket-queues",
        kind: "bars",
        title: "Open tickets by queue",
        subtitle: "The busiest queues right now",
        slices: queues,
      });
    }

    const ages = bucketSlices(
      openTickets.map((ticket) => daysBetween(ticket.createdAt, now)),
      [
        { id: "d1", label: "≤ 1 day", color: CHART_COLORS.teal, test: (days) => days <= 1 },
        { id: "d3", label: "2–3 days", color: CHART_COLORS.sky, test: (days) => days <= 3 },
        { id: "d7", label: "4–7 days", color: CHART_COLORS.gold, test: (days) => days <= 7 },
        { id: "d14", label: "8–14 days", color: CHART_COLORS.amber, test: (days) => days <= 14 },
        { id: "d30", label: "15+ days", color: CHART_COLORS.clay, test: () => true },
      ],
    );
    if (ages.length) {
      service.push({
        id: "ticket-age",
        kind: "bars",
        title: "How old the open tickets are",
        subtitle: "Age since the ticket was raised",
        slices: ages,
      });
    }

    const channels = countSlices(
      tickets,
      (ticket) => ticket.channel,
      TICKET_CHANNELS.map((channel, index) => ({
        id: channel.id,
        label: channel.label,
        color: [CHART_COLORS.navy, CHART_COLORS.gold, CHART_COLORS.teal, CHART_COLORS.slate][index],
      })),
    );
    if (channels.length) {
      service.push({
        id: "ticket-channel",
        kind: "donut",
        title: "How tickets arrive",
        subtitle: "Web, email, phone, chat",
        slices: channels,
      });
    }

    const owners = topSlices(openTickets, (ticket) => ticket.ownerName || "Unassigned", 6);
    if (owners.length) {
      service.push({
        id: "ticket-owners",
        kind: "bars",
        title: "Open tickets per owner",
        subtitle: "Who is carrying the desk",
        slices: owners,
      });
    }
  }

  /* ── Delivery (tasks) ─────────────────────────────────────────────────── */
  const delivery: ChartCard[] = [];

  if (canTasks) {
    const statuses = countSlices(
      tasks,
      (task) => task.status,
      TASK_STATUS_OPTIONS.map((option) => ({
        id: option.value,
        label: option.label,
        color: TASK_COLORS[option.value] ?? CHART_COLORS.slate,
      })),
    );
    if (statuses.length) {
      delivery.push({
        id: "task-status",
        kind: "donut",
        title: "Tasks by status",
        subtitle: "Where the work is sitting",
        slices: statuses,
      });
    }

    const priorities = countSlices(
      tasks,
      (task) => task.priority,
      TASK_PRIORITIES,
    );
    if (priorities.length) {
      delivery.push({
        id: "task-priority",
        kind: "bars",
        title: "Tasks by priority",
        subtitle: "Critical work first",
        slices: priorities,
      });
    }

    const teams = topSlices(tasks, (task) => roleOf(task.assigneeRole).label || "Unassigned", 6);
    if (teams.length) {
      delivery.push({
        id: "task-teams",
        kind: "bars",
        title: "Workload by team",
        subtitle: "Tasks held by each access level",
        slices: teams,
      });
    }

    const due = bucketSlices(
      tasks.map((task) => (task.dueDate ? daysUntil(task.dueDate, now) : null)),
      [
        { id: "overdue", label: "Overdue", color: CHART_COLORS.clay, test: (days) => days < 0 },
        { id: "week", label: "This week", color: CHART_COLORS.amber, test: (days) => days <= 7 },
        { id: "month", label: "8–30 days", color: CHART_COLORS.gold, test: (days) => days <= 30 },
        { id: "later", label: "Later", color: CHART_COLORS.slate, test: () => true },
      ],
      { id: "none", label: "No due date", color: "#c9d3e4" },
    );
    if (due.length) {
      delivery.push({
        id: "task-due",
        kind: "bars",
        title: "When tasks are due",
        subtitle: "Against today, across the board",
        slices: due,
      });
    }

    const activityTypes = topSlices(tasks, (task) => task.activityType || "Unspecified", 6);
    if (activityTypes.length) {
      delivery.push({
        id: "task-activity",
        kind: "bars",
        title: "Tasks by activity type",
        subtitle: "What kind of work is being raised",
        slices: activityTypes,
      });
    }
  }

  /* ── Infrastructure ───────────────────────────────────────────────────── */
  const infrastructure: ChartCard[] = [];

  if (canServers && agentList.length) {
    const freshness = countSlices(
      agentList,
      (agent) => agentFreshness(agent.lastSeenAt, agent.intervalSeconds, now),
      FRESHNESS,
    );
    if (freshness.length) {
      infrastructure.push({
        id: "agent-freshness",
        kind: "donut",
        title: "Server agents",
        subtitle: "Reporting · late · silent · never seen",
        slices: freshness,
      });
    }

    const os = topSlices(agentList, (agent) => osFamily(agent.osName), 6);
    if (os.length) {
      infrastructure.push({
        id: "agent-os",
        kind: "bars",
        title: "Agent operating systems",
        subtitle: "What the fleet runs",
        slices: os,
      });
    }
  }

  if (canIis && applications.length) {
    const environments = countSlices(
      applications,
      (application) => application.environment,
      ENVIRONMENTS.map((environment) => ({
        id: environment,
        label: environment === "dr" ? "DR" : capitalise(environment),
        color: ENV_COLORS[environment] ?? CHART_COLORS.slate,
      })),
    );
    if (environments.length) {
      infrastructure.push({
        id: "site-environments",
        kind: "bars",
        title: "Sites by environment",
        subtitle: "Production, staging, development, DR",
        slices: environments,
      });
    }

    const status = countSlices(
      applications,
      (application) => application.status,
      ["running", "stopped", "degraded", "maintenance"].map((value) => ({
        id: value,
        label: capitalise(value),
        color: APP_STATUS_COLORS[value] ?? CHART_COLORS.slate,
      })),
    );
    if (status.length) {
      infrastructure.push({
        id: "site-status",
        kind: "donut",
        title: "Site state",
        subtitle: "IIS applications right now",
        slices: status,
      });
    }

    const ssl = bucketSlices(
      applications
        .filter((application) => application.sslMapped)
        .map((application) => (application.sslExpiresAt ? daysUntil(application.sslExpiresAt, now) : null)),
      [
        { id: "expired", label: "Expired", color: CHART_COLORS.clay, test: (days) => days < 0 },
        { id: "d30", label: "≤ 30 days", color: CHART_COLORS.amber, test: (days) => days <= 30 },
        { id: "d90", label: "31–90 days", color: CHART_COLORS.gold, test: (days) => days <= 90 },
        { id: "later", label: "Later", color: CHART_COLORS.teal, test: () => true },
      ],
      { id: "unknown", label: "No expiry recorded", color: CHART_COLORS.slate },
    );
    if (ssl.length) {
      infrastructure.push({
        id: "site-ssl",
        kind: "bars",
        title: "TLS certificates",
        subtitle: "Days until the mapped certificate expires",
        slices: ssl,
      });
    }
  }

  if (canIis && databases.length) {
    const engines = topSlices(databases, (database) => database.engine, 6);
    if (engines.length) {
      infrastructure.push({
        id: "db-engines",
        kind: "bars",
        title: "Databases by engine",
        subtitle: "SQL Server, PostgreSQL, Oracle…",
        slices: engines,
      });
    }
  }

  if (canIis && mysql.length) {
    const versions = topSlices(mysql, (instance) => instance.version || "Unknown", 6);
    if (versions.length) {
      infrastructure.push({
        id: "mysql-versions",
        kind: "bars",
        title: "MySQL by version",
        subtitle: "Instances per server version",
        slices: versions,
      });
    }
  }

  /* ── Commercial ───────────────────────────────────────────────────────── */
  const commercial: ChartCard[] = [];

  if (canClients && clients.length) {
    const industries = topSlices(clients, (client) => client.industry || "Unspecified", 6);
    if (industries.length) {
      commercial.push({
        id: "client-industry",
        kind: "bars",
        title: "Clients by industry",
        subtitle: "Largest first",
        slices: industries,
      });
    }

    const status = countSlices(clients, (client) => client.status, [
      { id: "active", label: "Active", color: CHART_COLORS.teal },
      { id: "inactive", label: "Inactive", color: CHART_COLORS.slate },
      { id: "prospect", label: "Prospect", color: CHART_COLORS.gold },
    ]);
    if (status.length) {
      commercial.push({
        id: "client-status",
        kind: "donut",
        title: "Client state",
        subtitle: "Active, inactive, prospect",
        slices: status,
      });
    }
  }

  if (canRenewals && renewals.length) {
    const live = renewals.filter(
      (renewal) => renewal.status !== "renewed" && renewal.status !== "expired",
    );

    const ahead = bucketSlices(
      live.map((renewal) => daysUntil(renewal.renewalDate, now)),
      [
        { id: "week", label: "0–7 d", color: CHART_COLORS.clay, test: (days) => days <= 7 },
        { id: "month", label: "8–30 d", color: CHART_COLORS.amber, test: (days) => days <= 30 },
        { id: "quarter", label: "31–90 d", color: CHART_COLORS.gold, test: (days) => days <= 90 },
        { id: "later", label: "90+ d", color: CHART_COLORS.slate, test: () => true },
      ],
    );
    if (ahead.length) {
      commercial.push({
        id: "renewals-ahead",
        kind: "bars",
        title: "Renewals ahead",
        subtitle: "Days until the renewal date",
        slices: ahead,
      });
    }

    const vendors = topSlices(live, (renewal) => renewal.vendor || "Unspecified", 5);
    if (vendors.length) {
      commercial.push({
        id: "renewal-vendors",
        kind: "bars",
        title: "Renewals by vendor",
        subtitle: "Where the money is committed",
        slices: vendors,
      });
    }

    const money = sumByCurrency(live);
    if (money.length) {
      commercial.push({
        id: "renewal-value",
        kind: "bars",
        title: "Renewal value by currency",
        subtitle: "What is still to be renewed",
        action: money
          .slice(0, 2)
          .map((slice) => formatMoney(slice.value, slice.label))
          .join(" · "),
        slices: money,
      });
    }
  }

  /* ── Governance & knowledge ───────────────────────────────────────────── */
  const governance: ChartCard[] = [];

  if (canApprovals && approvals.length) {
    const states = countSlices(approvals, (approval) => approval.status, [
      { id: "pending", label: "Pending", color: CHART_COLORS.amber },
      { id: "approved", label: "Approved", color: CHART_COLORS.teal },
      { id: "rejected", label: "Rejected", color: CHART_COLORS.clay },
    ]);
    if (states.length) {
      governance.push({
        id: "request-states",
        kind: "donut",
        title: "Requests by decision",
        subtitle: "Every request raised",
        slices: states,
      });
    }

    const typeNames = new Map(requestTypes.map((type) => [type.id, type.name]));
    const types = topSlices(approvals, (approval) => typeNames.get(approval.category) ?? "Other", 5);
    if (types.length) {
      governance.push({
        id: "request-types",
        kind: "bars",
        title: "Requests by type",
        subtitle: "What people ask for",
        slices: types,
      });
    }
  }

  if (canPatching && patchSchedules.length) {
    const outcomes = countSlices(
      patchSchedules,
      (plan) => plan.outcome,
      [
        { id: "pending", label: "Pending", color: PATCH_OUTCOME_COLORS.pending },
        { id: "completed", label: "Completed", color: PATCH_OUTCOME_COLORS.completed },
        { id: "failed", label: "Failed", color: PATCH_OUTCOME_COLORS.failed },
        { id: "rolled_back", label: "Rolled back", color: PATCH_OUTCOME_COLORS.rolled_back },
      ],
    );
    if (outcomes.length) {
      governance.push({
        id: "patch-outcomes",
        kind: "donut",
        title: "Patching outcomes",
        subtitle: "Plans that ran, and how they ended",
        slices: outcomes,
      });
    }
  }

  if (canKb && articles.length) {
    const categories = topSlices(articles, (article) => article.categoryName || "Uncategorised", 6);
    if (categories.length) {
      governance.push({
        id: "kb-categories",
        kind: "bars",
        title: "Knowledge base by category",
        subtitle: "Where the answers live",
        slices: categories,
      });
    }
  }

  const sections: ChartSection[] = [
    { id: "service", title: "Service desk", cards: service },
    { id: "delivery", title: "Delivery", cards: delivery },
    { id: "infrastructure", title: "Infrastructure", cards: infrastructure },
    { id: "commercial", title: "Commercial", cards: commercial },
    { id: "governance", title: "Governance & knowledge", cards: governance },
  ];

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
  const hasActivity = activitySeries.some((series) => series.values.some((value) => value > 0));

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

  const canTicketsForAttention = canTickets;
  void canTicketsForAttention;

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

  const hasCharts = sections.some((section) => section.cards.length > 0);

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

      {/* Hero: the fortnight at a glance, and what needs a decision. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {hasActivity ? (
            <ActivityChart trend={{ labels: dayKeys.map(axisLabel), series: activitySeries }} />
          ) : (
            <section className="flex h-full min-h-[240px] items-center justify-center rounded-lg border border-line bg-surface px-6 text-center">
              <p className="max-w-[42ch] text-[12.5px] leading-relaxed text-muted">
                Nothing has been raised in the last two weeks. The charts below fill as the modules
                you can open collect data.
              </p>
            </section>
          )}
        </div>

        <section aria-labelledby="attention-heading" className="rounded-lg border border-line bg-surface p-4">
          <div className="flex items-end justify-between gap-3">
            <h2 id="attention-heading" className="text-[13px] font-semibold text-navy">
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
            <ul className="mt-2 divide-y divide-line border-t border-line">
              {attention.map((item) => (
                <li key={`${item.href}-${item.id}`}>
                  <Link
                    href={item.href}
                    className="group flex items-start justify-between gap-3 py-2.5 transition"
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

      {hasCharts ? (
        <ChartSections sections={sections} />
      ) : (
        <p className="rounded-lg border border-line bg-surface px-4 py-8 text-center text-[12.5px] text-muted">
          No charts yet — they appear as the modules you can open collect data.
        </p>
      )}

      {visibleModules(user.role).length === 0 && (
        <p className="text-[12.5px] text-muted">
          Your access level does not include any module yet. Ask an administrator for one.
        </p>
      )}
    </div>
  );
}
