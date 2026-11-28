import test from "node:test";
import assert from "node:assert/strict";
import {
  axisLabel,
  bucketSlices,
  CHART_COLORS,
  countSlices,
  dailyCounts,
  dayKey,
  lastDays,
  sumByCurrency,
  topSlices,
} from "../lib/dashboard/charts";

/**
 * The overview counts. A chart is forgiving — a bucket one day off looks like a
 * quiet day — so the arithmetic is tested away from the drawing.
 */

const now = new Date("2026-11-19T06:00:00Z");

test("the last fourteen days end today, in portal time", () => {
  const keys = lastDays(14, now);
  assert.equal(keys.length, 14);
  assert.equal(keys.at(-1), "2026-11-19");
  assert.equal(keys[0], "2026-11-06");
  // 18:30 UTC is already the next day in IST — the bucket must follow the portal.
  assert.equal(dayKey(new Date("2026-11-18T18:30:00Z")), "2026-11-19");
});

test("a record is counted on the day it was created, IST", () => {
  const keys = lastDays(3, now);
  const rows = [
    { createdAt: "2026-11-17T04:00:00Z" }, // 17 Nov IST
    { createdAt: "2026-11-17T20:00:00Z" }, // 18 Nov IST
    { createdAt: "2026-11-18T18:45:00Z" }, // 19 Nov IST
    { createdAt: null },
    { createdAt: "not a date" },
    { createdAt: "2026-11-01T04:00:00Z" }, // older than the window
  ];
  assert.deepEqual(dailyCounts(rows, keys, (row) => row.createdAt), [1, 1, 1]);
});

test("slices follow the order asked for and drop empty ones", () => {
  const rows = ["open", "open", "pending", "closed", "weird"];
  const slices = countSlices(rows, (state) => state, [
    { id: "open", label: "Open", color: "#1" },
    { id: "pending", label: "Pending", color: "#2" },
    { id: "closed", label: "Closed", color: "#3" },
    { id: "new", label: "New", color: "#4" },
  ]);
  assert.deepEqual(
    slices.map((slice) => [slice.id, slice.value]),
    [
      ["open", 2],
      ["pending", 1],
      ["closed", 1],
    ],
  );
});

test("the busiest categories win, ties broken by name", () => {
  const rows = [
    { queue: "Service desk" },
    { queue: "Service desk" },
    { queue: "Network" },
    { queue: "Billing" },
    { queue: "" },
  ];
  const slices = topSlices(rows, (row) => row.queue, 3);
  assert.deepEqual(
    slices.map((slice) => slice.label),
    ["Service desk", "Billing", "Network"],
  );
  assert.equal(topSlices(rows, (row) => row.queue, 10).at(-1)?.label, "Unassigned");
});

test("axis labels are short and readable", () => {
  assert.equal(axisLabel("2026-11-09"), "9 Nov");
  assert.equal(axisLabel("2026-11-19"), "19 Nov");
});

test("buckets claim the values they name and collect the rest", () => {
  const buckets = [
    { id: "fresh", label: "0–7 days", color: "#1", test: (value: number) => value <= 7 },
    { id: "soon", label: "8–30 days", color: "#2", test: (value: number) => value <= 30 },
  ];
  const slices = bucketSlices([0, 3, 7, 8, 30, 31, null, undefined, Number.NaN], buckets, {
    id: "unmapped",
    label: "Not mapped",
    color: "#3",
  });
  assert.deepEqual(
    slices.map((slice) => [slice.id, slice.value]),
    [
      ["fresh", 3],
      ["soon", 2],
      ["unmapped", 4],
    ],
  );
});

test("empty buckets are dropped and the fallback only appears when needed", () => {
  const buckets = [
    { id: "old", label: "Overdue", color: "#1", test: (value: number) => value < 0 },
    { id: "today", label: "Due today", color: "#2", test: (value: number) => value === 0 },
  ];
  assert.deepEqual(
    bucketSlices([0, 0], buckets, { id: "none", label: "No due date", color: "#3" }).map(
      (slice) => slice.id,
    ),
    ["today"],
  );
  assert.deepEqual(bucketSlices([], buckets), []);
});

test("money is summed per currency with the largest first", () => {
  const slices = sumByCurrency([
    { amount: 1_200, currency: "INR" },
    { amount: 900, currency: "usd" },
    { amount: 800, currency: "INR" },
    { amount: 100, currency: "" },
    { amount: Number.NaN, currency: "INR" },
  ]);
  assert.deepEqual(
    slices.map((slice) => [slice.id, slice.value]),
    [
      ["INR", 2_100],
      ["USD", 900],
    ],
  );
  assert.equal(slices[0].color, CHART_COLORS.navy);
  assert.equal(slices[1].color, CHART_COLORS.gold);
  assert.deepEqual(sumByCurrency([]), []);
});
