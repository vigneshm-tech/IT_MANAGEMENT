/**
 * The numbers behind the overview charts.
 *
 * Pure functions, no React and no database: the page reads its records, hands
 * the rows over, and gets back exactly what a chart needs. That keeps the
 * counting testable — a bucket that is off by one day is impossible to notice
 * on a chart and easy to notice in a test — and keeps the client component
 * free of anything but drawing.
 */

export type ChartSlice = {
  id: string;
  label: string;
  value: number;
  color: string;
};

export type ChartSeries = {
  label: string;
  values: number[];
  color: string;
};

export type ChartTrend = {
  labels: string[];
  series: ChartSeries[];
};

/**
 * One card on the overview.
 *
 * The page builds a list of these and the client draws them, which keeps the
 * permission logic where the data is read: a card only exists if the role could
 * open the module it counts.
 */
export type ChartCard = {
  id: string;
  kind: "donut" | "bars";
  title: string;
  subtitle: string;
  /** The number in the corner — a total, a sum, anything worth stating once. */
  action?: string;
  slices: ChartSlice[];
};

export type ChartSection = {
  id: string;
  title: string;
  cards: ChartCard[];
};

/** Navy, gold and the slate in between — the same palette the rest of the app uses. */
export const CHART_COLORS = {
  navy: "#172c52",
  gold: "#c8a04a",
  slate: "#7c8aa5",
  teal: "#2f7d6b",
  clay: "#b3423a",
  amber: "#b8862f",
  sky: "#4a7fb5",
  plum: "#6b5a8e",
} as const;

const DAY = 86_400_000;

/** `2026-11-19` in the portal's timezone. */
export function dayKey(date: Date, timeZone = "Asia/Kolkata"): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone,
  }).format(date);
}

/** The last `days` day keys, oldest first, ending today. */
export function lastDays(days: number, now: Date = new Date(), timeZone = "Asia/Kolkata"): string[] {
  const keys: string[] = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    keys.push(dayKey(new Date(now.getTime() - index * DAY), timeZone));
  }
  return keys;
}

/** Short axis label for a day key: `19 Nov`. */
export function axisLabel(key: string): string {
  const date = new Date(`${key}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })
    .format(date)
    .replace(/^0/, "");
}

/** One row per day key, counting the rows that fall on it. */
export function dailyCounts<T>(
  rows: T[],
  keys: string[],
  dateOf: (row: T) => string | null | undefined,
  timeZone = "Asia/Kolkata",
): number[] {
  const index = new Map(keys.map((key, position) => [key, position]));
  const counts = new Array(keys.length).fill(0) as number[];
  for (const row of rows) {
    const raw = dateOf(row);
    if (!raw) continue;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) continue;
    const position = index.get(dayKey(date, timeZone));
    if (position !== undefined) counts[position] += 1;
  }
  return counts;
}

/**
 * Count rows into labelled slices, in the order the caller asked for.
 *
 * Anything the caller did not name is dropped rather than shown as "other":
 * these charts answer "how does the work divide", and a long tail of odd states
 * makes them less readable, not more.
 */
export function countSlices<T>(
  rows: T[],
  keyOf: (row: T) => string,
  order: { id: string; label: string; color: string }[],
): ChartSlice[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return order
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      value: counts.get(entry.id) ?? 0,
      color: entry.color,
    }))
    .filter((slice) => slice.value > 0);
}

/**
 * Count values into fixed buckets — ages, days-until, expiry windows.
 *
 * A value the buckets do not claim falls into `fallback` when one is given,
 * because "no due date" and "certificate not mapped" are answers too, not noise
 * to be dropped.
 */
export function bucketSlices(
  values: (number | null | undefined)[],
  buckets: { id: string; label: string; color: string; test: (value: number) => boolean }[],
  fallback?: { id: string; label: string; color: string },
): ChartSlice[] {
  const counts = new Map<string, number>(buckets.map((bucket) => [bucket.id, 0]));
  let leftovers = 0;

  for (const value of values) {
    if (value === null || value === undefined || Number.isNaN(value)) {
      leftovers += 1;
      continue;
    }
    const bucket = buckets.find((entry) => entry.test(value));
    if (bucket) {
      counts.set(bucket.id, (counts.get(bucket.id) ?? 0) + 1);
    } else {
      leftovers += 1;
    }
  }

  const slices: ChartSlice[] = buckets
    .map((bucket) => ({
      id: bucket.id,
      label: bucket.label,
      value: counts.get(bucket.id) ?? 0,
      color: bucket.color,
    }))
    .filter((slice) => slice.value > 0);

  if (fallback && leftovers > 0) {
    slices.push({ id: fallback.id, label: fallback.label, value: leftovers, color: fallback.color });
  }

  return slices;
}

/** Sum amounts per currency, largest first — "what is at stake", not a count. */
export function sumByCurrency(
  rows: { amount: number; currency: string }[],
  colors: string[] = [CHART_COLORS.navy, CHART_COLORS.gold, CHART_COLORS.teal, CHART_COLORS.slate],
): ChartSlice[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount)) continue;
    const currency = (row.currency || "INR").toUpperCase();
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([currency, total], index) => ({
      id: currency,
      label: currency,
      value: Math.round(total),
      color: colors[index % colors.length],
    }));
}

/** Top `limit` groups by size, largest first, for a category bar chart. */
export function topSlices<T>(
  rows: T[],
  keyOf: (row: T) => string,
  limit = 6,
  color: string = CHART_COLORS.navy,
): ChartSlice[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row).trim() || "Unassigned";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, value]) => ({
      id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      label,
      value,
      color,
    }));
}
