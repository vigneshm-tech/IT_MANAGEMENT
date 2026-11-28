"use client";

import { BarChart } from "@mui/x-charts/BarChart";
import { LineChart } from "@mui/x-charts/LineChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import type { ChartSlice, ChartTrend } from "@/lib/dashboard/charts";

/**
 * The overview's charts, drawn with MUI X.
 *
 * One client component holds every chart so the page above stays a server
 * component that only reads records and counts them. The page decides *what*
 * this person may see — a chart is only ever asked for when their role can open
 * the module it describes — and this file has no notion of permission at all.
 *
 * The theme is minimal on purpose: same navy, gold and hairline rules as the
 * rest of the workspace, so a chart looks like it belongs on the page rather
 * than on a dashboard product.
 */

const theme = createTheme({
  typography: { fontFamily: "inherit", fontSize: 12 },
  palette: {
    primary: { main: "#172c52" },
    secondary: { main: "#c8a04a" },
    text: { primary: "#172c52", secondary: "#6b7789" },
    background: { paper: "#ffffff" },
    divider: "#e3e8f0",
  },
});

export type OverviewChartsProps = {
  /** Tasks and tickets created per day, one series each. */
  activity?: ChartTrend;
  taskStatuses?: ChartSlice[];
  ticketStates?: ChartSlice[];
  ticketQueues?: ChartSlice[];
  agents?: ChartSlice[];
  environments?: ChartSlice[];
  clients?: ChartSlice[];
  renewals?: ChartSlice[];
};

function Card({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle: string;
  action?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-semibold text-navy">{title}</h3>
          <p className="mt-0.5 text-[11.5px] text-muted">{subtitle}</p>
        </div>
        {action && (
          <span className="shrink-0 text-[11px] font-medium text-navy-soft tabular-nums">
            {action}
          </span>
        )}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Empty({ message }: { message: string }) {
  return (
    <p className="flex h-[200px] items-center justify-center text-center text-[12px] text-muted">
      {message}
    </p>
  );
}

function Donut({ slices }: { slices: ChartSlice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  return (
    <PieChart
      height={210}
      margin={{ top: 4, bottom: 4, left: 4, right: 4 }}
      slotProps={{ legend: { direction: "vertical", position: { vertical: "middle", horizontal: "end" } } }}
      series={[
        {
          innerRadius: 44,
          outerRadius: 76,
          paddingAngle: 2,
          cornerRadius: 2,
          valueFormatter: (item) =>
            `${item.value} · ${Math.round((item.value / Math.max(total, 1)) * 100)}%`,
          data: slices.map((slice) => ({
            id: slice.id,
            label: slice.label,
            value: slice.value,
            color: slice.color,
          })),
        },
      ]}
    />
  );
}

function Bars({ slices }: { slices: ChartSlice[] }) {
  return (
    <BarChart
      height={210}
      margin={{ top: 8, right: 8, bottom: 34, left: 30 }}
      borderRadius={3}
      xAxis={[
        {
          scaleType: "band",
          data: slices.map((slice) => slice.label),
          tickLabelStyle: { fontSize: 10.5, angle: slices.length > 4 ? -18 : 0 },
        },
      ]}
      series={[{ data: slices.map((slice) => slice.value), color: slices[0]?.color ?? "#172c52" }]}
      hideLegend
      grid={{ horizontal: true }}
    />
  );
}

export function OverviewCharts({
  activity,
  taskStatuses,
  ticketStates,
  ticketQueues,
  agents,
  environments,
  clients,
  renewals,
}: OverviewChartsProps) {
  const cards: React.ReactNode[] = [];

  if (activity && activity.series.some((series) => series.values.some((value) => value > 0))) {
    const total = activity.series.reduce(
      (sum, series) => sum + series.values.reduce((inner, value) => inner + value, 0),
      0,
    );
    cards.push(
      <Card
        key="activity"
        title="Activity"
        subtitle="Created per day, last 14 days"
        action={`${total} total`}
      >
        <LineChart
          height={210}
          margin={{ top: 10, right: 12, bottom: 28, left: 30 }}
          xAxis={[{ scaleType: "point", data: activity.labels, tickLabelStyle: { fontSize: 10 } }]}
          yAxis={[{ tickLabelStyle: { fontSize: 10 }, width: 28 }]}
          series={activity.series.map((series) => ({
            label: series.label,
            data: series.values,
            color: series.color,
            area: activity.series.length === 1,
            showMark: activity.labels.length <= 14,
            curve: "monotoneX",
          }))}
          grid={{ horizontal: true }}
          slotProps={{ legend: { position: { vertical: "top", horizontal: "start" } } }}
        />
      </Card>,
    );
  }

  if (ticketStates && ticketStates.length > 0) {
    cards.push(
      <Card
        key="ticket-states"
        title="Tickets by state"
        subtitle="Every ticket on the board"
        action={`${ticketStates.reduce((sum, slice) => sum + slice.value, 0)} tickets`}
      >
        <Donut slices={ticketStates} />
      </Card>,
    );
  }

  if (taskStatuses && taskStatuses.length > 0) {
    cards.push(
      <Card
        key="task-status"
        title="Tasks by status"
        subtitle="Where the work is sitting"
        action={`${taskStatuses.reduce((sum, slice) => sum + slice.value, 0)} tasks`}
      >
        <Donut slices={taskStatuses} />
      </Card>,
    );
  }

  if (agents && agents.length > 0) {
    cards.push(
      <Card
        key="agents"
        title="Server agents"
        subtitle="Live · late · silent · never seen"
        action={`${agents.reduce((sum, slice) => sum + slice.value, 0)} servers`}
      >
        <Donut slices={agents} />
      </Card>,
    );
  }

  if (ticketQueues && ticketQueues.length > 0) {
    cards.push(
      <Card key="queues" title="Busiest queues" subtitle="Open tickets per queue">
        <Bars slices={ticketQueues} />
      </Card>,
    );
  }

  if (environments && environments.length > 0) {
    cards.push(
      <Card key="environments" title="Sites by environment" subtitle="IIS applications">
        <Bars slices={environments} />
      </Card>,
    );
  }

  if (clients && clients.length > 0) {
    cards.push(
      <Card key="clients" title="Clients by industry" subtitle="Largest first">
        <Bars slices={clients} />
      </Card>,
    );
  }

  if (renewals && renewals.length > 0) {
    cards.push(
      <Card key="renewals" title="Renewals ahead" subtitle="Days until the renewal date">
        <Bars slices={renewals} />
      </Card>,
    );
  }

  if (cards.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface">
        <Empty message="No charts yet — they appear as the modules you can open collect data." />
      </div>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">{cards}</div>
    </ThemeProvider>
  );
}
