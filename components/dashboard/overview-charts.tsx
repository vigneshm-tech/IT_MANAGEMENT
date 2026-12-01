"use client";

import { BarChart } from "@mui/x-charts/BarChart";
import { LineChart } from "@mui/x-charts/LineChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import type { ChartCard, ChartSection, ChartSlice, ChartTrend } from "@/lib/dashboard/charts";

/**
 * The overview's charts, drawn with MUI X.
 *
 * The page above is a server component that reads records and counts them; it
 * hands over plain, serialisable descriptions — a line, a donut, some bars —
 * and this file only draws. Permission lives entirely on the other side: a card
 * exists only if the role could open the module it counts, so nothing has to be
 * hidden here.
 *
 * The theme is deliberately small: the workspace's navy, gold and hairline
 * rules, so a chart looks like it belongs on the page.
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

function Panel({
  title,
  subtitle,
  action,
  wide,
  children,
}: {
  title: string;
  subtitle: string;
  action?: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={`rounded-lg border border-line bg-surface p-4 ${wide ? "lg:col-span-2" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[13px] font-semibold text-navy">{title}</h3>
          <p className="mt-0.5 truncate text-[11.5px] text-muted">{subtitle}</p>
        </div>
        {action && (
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-navy-soft">
            {action}
          </span>
        )}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Donut({ slices }: { slices: ChartSlice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  return (
    <PieChart
      height={204}
      margin={{ top: 4, bottom: 4, left: 4, right: 4 }}
      slotProps={{
        legend: {
          direction: "vertical",
          position: { vertical: "middle", horizontal: "end" },
        },
      }}
      series={[
        {
          innerRadius: 42,
          outerRadius: 72,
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
  // One series per bar, stacked, with the other bars empty: that is the way to
  // keep a bucket's own colour (a red "overdue" next to a green "on time")
  // without MUI X spreading the bars side by side in the same band.
  const series = slices.map((slice, index) => ({
    id: `bar-${slice.id}`,
    data: slices.map((_, position) => (position === index ? slice.value : null)),
    color: slice.color,
    stack: "bars",
    valueFormatter: (value: number | null) => (value == null ? "" : String(value)),
  }));

  return (
    <BarChart
      height={204}
      margin={{ top: 8, right: 8, bottom: 36, left: 32 }}
      borderRadius={3}
      xAxis={[
        {
          scaleType: "band",
          data: slices.map((slice) => slice.label),
          tickLabelStyle: { fontSize: 10, angle: slices.length > 3 ? -20 : 0 },
        },
      ]}
      yAxis={[{ width: 26, tickLabelStyle: { fontSize: 10 }, disableLine: true }]}
      series={series}
      hideLegend
      grid={{ horizontal: true }}
    />
  );
}

function totalOf(slices: ChartSlice[]): number {
  return slices.reduce((sum, slice) => sum + slice.value, 0);
}

/**
 * The narrow card grid: every card the page asked for, in sections.
 *
 * A section with nothing in it is not rendered, so a role without Commercial
 * sees no empty "Commercial" heading.
 */
export function ChartSections({ sections }: { sections: ChartSection[] }) {
  const visible = sections.filter((section) => section.cards.length > 0);
  if (visible.length === 0) return null;

  return (
    <ThemeProvider theme={theme}>
      <div className="space-y-8">
        {visible.map((section) => (
          <section key={section.id} aria-labelledby={`charts-${section.id}`}>
            <h2
              id={`charts-${section.id}`}
              className="mb-3 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted"
            >
              {section.title}
            </h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {section.cards.map((card) => (
                <Panel
                  key={card.id}
                  title={card.title}
                  subtitle={card.subtitle}
                  action={card.action ?? String(totalOf(card.slices))}
                >
                  {card.kind === "donut" ? (
                    <Donut slices={card.slices} />
                  ) : (
                    <Bars slices={card.slices} />
                  )}
                </Panel>
              ))}
            </div>
          </section>
        ))}
      </div>
    </ThemeProvider>
  );
}

/** The hero line chart: work created per day across the modules in view. */
export function ActivityChart({ trend }: { trend: ChartTrend }) {
  const total = trend.series.reduce(
    (sum, series) => sum + series.values.reduce((inner, value) => inner + value, 0),
    0,
  );

  return (
    <ThemeProvider theme={theme}>
      <section className="rounded-lg border border-line bg-surface p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[13px] font-semibold text-navy">Activity</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              Created per day over the last 14 days
            </p>
          </div>
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-navy-soft">
            {total} total
          </span>
        </div>
        <div className="mt-2">
          <LineChart
            height={232}
            margin={{ top: 12, right: 14, bottom: 28, left: 32 }}
            xAxis={[
              {
                scaleType: "point",
                data: trend.labels,
                tickLabelStyle: { fontSize: 10 },
              },
            ]}
            yAxis={[{ width: 28, tickLabelStyle: { fontSize: 10 } }]}
            series={trend.series.map((series) => ({
              label: series.label,
              data: series.values,
              color: series.color,
              area: trend.series.length === 1,
              showMark: true,
              curve: "monotoneX",
            }))}
            grid={{ horizontal: true }}
            slotProps={{ legend: { position: { vertical: "top", horizontal: "start" } } }}
          />
        </div>
      </section>
    </ThemeProvider>
  );
}
