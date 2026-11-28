import test from "node:test";
import assert from "node:assert/strict";
import {
  axisLabel,
  countSlices,
  dailyCounts,
  dayKey,
  lastDays,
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
