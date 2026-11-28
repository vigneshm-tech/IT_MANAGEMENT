/**
 * How the billing page writes numbers.
 *
 * Bill counts are read at a glance by people who think in lakhs, and a file size
 * is read in megabytes — so the grouping is Indian (`13,120` and `5,29,815.56`)
 * and the decimal places are fixed. Neither is a locale call: the page must
 * print the same thing on a server whose ICU data is missing, and a test can
 * then assert the exact string.
 */

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * Groups digits Indian-style: the last three, then pairs.
 * `1234` → `1,234`, `529815` → `5,29,815`, `13120` → `13,120`.
 */
export function formatIndianInt(value: number): string {
  const number = Math.round(Number(value) || 0);
  const sign = number < 0 ? "-" : "";
  const digits = Math.abs(number).toString();
  if (digits.length <= 3) return `${sign}${digits}`;

  const tail = digits.slice(-3);
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}${head},${tail}`;
}

/** A size in MB with two decimals, or an em dash when the script had none. */
export function formatMegabytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value).toFixed(2).split(".");
  const sign = value < 0 ? "-" : "";
  return `${sign}${formatIndianInt(Number(fixed[0]))}.${fixed[1]}`;
}

/** `2026-11-29` → `29 Nov 2026`; anything else is passed through. */
export function formatReportDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return value || "—";
  const month = MONTHS[Number(match[2]) - 1] ?? "";
  return `${Number(match[3])} ${month} ${match[1]}`;
}
