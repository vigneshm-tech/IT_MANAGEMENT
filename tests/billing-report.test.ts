import test from "node:test";
import assert from "node:assert/strict";
import { formatIndianInt, formatMegabytes, formatReportDate } from "../lib/billing/format";
import {
  billingKey,
  billingTimestamp,
  databaseMatches,
  groupStores,
  parseBillingReport,
  reportTotals,
  sortStores,
  storeMatches,
  storeState,
  storeStateLabel,
} from "../lib/billing/report";
import type { BillingStore } from "../lib/billing/types";

/**
 * The billing snapshot, away from the browser.
 *
 * A parser that accepts a half-written report puts "no stores anywhere" on the
 * page for the whole estate, and a sort that drifts puts a stale store at the
 * top of a list support reads to find a live one. Neither is visible in a
 * screenshot, so both are pinned here.
 */

const SAMPLE = {
  meta: {
    reportDate: "2026-11-29",
    generated: "2026-11-29 09:12:41",
    servers: ["SQL-BLR-01", "SQL-BLR-02"],
    lookback: 7,
    errors: ["SQL-BLR-02: timeout", { name: "eShopaid_Palakkad", message: "in recovery" }],
  },
  summary: [
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      mdf: 529815.56,
      ldf: 14400.5,
      mdfPath: "H:\\Data",
      ldfPath: "H:\\Log",
      stores: 2,
      bills: 3,
      yesterday: 13,
      lastDate: "2026-11-29T00:06:44",
    },
  ],
  stores: [
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: 322,
      name: "Ajfan Mall Road",
      today: 3,
      yesterday: 410,
      last: "2026-11-29 00:06:44",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "12",
      name: "Ajfan Old Market",
      today: 0,
      yesterday: 140,
      last: "",
    },
    // Orphan: its database did not arrive with this report.
    { host: "SQL-BLR-09", db: "eShopaid_Ghost", code: "1", name: "Ghost", today: 1, last: "" },
  ],
};

test("a posted report is normalised into what the page draws", () => {
  const parsed = parseBillingReport(SAMPLE);
  assert.ok(parsed.ok);
  const report = parsed.report;

  assert.equal(report.reportDate, "2026-11-29");
  assert.equal(report.lookback, 7);
  assert.deepEqual(report.servers, ["SQL-BLR-01", "SQL-BLR-02"]);
  assert.equal(report.databases.length, 1);
  assert.equal(report.databases[0].mdf, 529815.56);
  // `T` is accepted and printed the way the table prints it.
  assert.equal(report.databases[0].lastDate, "2026-11-29 00:06:44");

  // The orphan store belongs to no database in this report.
  assert.equal(report.stores.length, 2);
  assert.equal(report.stores[0].code, "322");
  assert.equal(report.errors.length, 2);
  assert.equal(report.errors[1].name, "eShopaid_Palakkad");
});

test("a report that would erase the last good one is refused", () => {
  const empty = parseBillingReport({ meta: {}, summary: [], stores: [] });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /empty/i);

  const missing = parseBillingReport({ meta: {} });
  assert.equal(missing.ok, false);

  const noName = parseBillingReport({ summary: [{ host: "SQL-BLR-01" }] });
  assert.equal(noName.ok, false);

  const notAnObject = parseBillingReport("nope");
  assert.equal(notAnObject.ok, false);
});

test("stray fields and spellings do not sink a report", () => {
  const parsed = parseBillingReport({
    databases: [
      {
        serverName: "SQL-BLR-03",
        databaseName: "eShopaid_Calicut",
        mdfMb: "3,150.00",
        ldf_mb: 256,
        stores: "0",
        today_bills: 0,
        yesterdayBills: 0,
      },
    ],
    stores: [],
  });
  assert.ok(parsed.ok);
  const row = parsed.report.databases[0];
  assert.equal(row.host, "SQL-BLR-03");
  assert.equal(row.db, "eShopaid_Calicut");
  assert.equal(row.mdf, 3150);
  assert.equal(row.ldf, 256);
  assert.equal(row.lastDate, "");
});

test("timestamps are kept only in the shape the table prints", () => {
  assert.equal(billingTimestamp("2026-11-29 00:06:44"), "2026-11-29 00:06:44");
  assert.equal(billingTimestamp("2026-11-29T00:06:44.123Z"), "2026-11-29 00:06:44");
  assert.equal(billingTimestamp("2026-11-29"), "2026-11-29 00:00:00");
  assert.equal(billingTimestamp("29/11/2026 00:06:44"), "");
  assert.equal(billingTimestamp(null), "");
  assert.equal(billingTimestamp(20261129), "");
});

test("bill counts and file sizes read the Indian way", () => {
  assert.equal(formatIndianInt(9), "9");
  assert.equal(formatIndianInt(13120), "13,120");
  assert.equal(formatIndianInt(1000000), "10,00,000");
  assert.equal(formatIndianInt(529815), "5,29,815");
  assert.equal(formatMegabytes(529815.56), "5,29,815.56");
  assert.equal(formatMegabytes(14400.5), "14,400.50");
  assert.equal(formatMegabytes(null), "—");
  assert.equal(formatReportDate("2026-11-29"), "29 Nov 2026");
  assert.equal(formatReportDate(""), "—");
});

function store(overrides: Partial<BillingStore>): BillingStore {
  return {
    host: "SQL-BLR-01",
    db: "eShopaid_Ajfan",
    code: "1",
    name: "Store",
    today: 0,
    yesterday: 0,
    last: "",
    ...overrides,
  };
}

test("the newest bill is first and the silent stores sink to the bottom", () => {
  const stores = [
    store({ name: "Old Market", last: "", yesterday: 140 }),
    store({ name: "Mall Road", last: "2026-11-29 00:06:44", yesterday: 410 }),
    store({ name: "Station Road", last: "2026-11-28 22:41:07", yesterday: 365 }),
    store({ name: "Never Billed", last: "", yesterday: 0 }),
    store({ name: "Also Silent", last: "", yesterday: 233 }),
  ];

  assert.deepEqual(
    sortStores(stores).map((row) => row.name),
    ["Mall Road", "Station Road", "Also Silent", "Old Market", "Never Billed"],
  );
});

test("stores group under their database and the total matches the rows", () => {
  const groups = groupStores([
    store({ db: "eShopaid_Ajfan", host: "sql-blr-01", name: "A" }),
    store({ db: "eShopaid_Ajfan", host: "SQL-BLR-01", name: "B" }),
    store({ db: "eShopaid_Cochin", host: "SQL-BLR-02", name: "C" }),
  ]);

  assert.equal(groups.get(billingKey("SQL-BLR-01", "eShopaid_Ajfan"))?.length, 2);
  assert.equal(groups.get(billingKey("sql-blr-02", "eshopaid_cochin"))?.length, 1);

  const totals = reportTotals({
    ...parseOk(),
  });
  assert.deepEqual(totals, { databases: 1, stores: 2, today: 3, yesterday: 13 });
});

function parseOk() {
  const parsed = parseBillingReport(SAMPLE);
  if (!parsed.ok) throw new Error("the sample should parse");
  return parsed.report;
}

test("a store is described with a word, not only a colour", () => {
  assert.equal(storeState(store({ today: 4, last: "2026-11-29 00:06:44" })), "billing");
  assert.equal(storeState(store({ today: 0, last: "2026-11-29 00:06:44" })), "stopped");
  assert.equal(storeState(store({ today: 0, last: "" })), "idle");

  assert.equal(storeStateLabel("billing", 7), "Billing today");
  assert.equal(storeStateLabel("stopped", 7), "No bill today");
  assert.equal(storeStateLabel("idle", 7), "Idle 7 days");
});

test("the search box finds a store by name or code, and a database by either field", () => {
  const row = store({ name: "Ajfan Mall Road", code: "322" });
  assert.equal(storeMatches(row, "mall"), true);
  assert.equal(storeMatches(row, "32"), true);
  assert.equal(storeMatches(row, "  "), true);
  assert.equal(storeMatches(row, "chennai"), false);

  const database = parseOk().databases[0];
  assert.equal(databaseMatches(database, "blr"), true);
  assert.equal(databaseMatches(database, "ajfan"), true);
  assert.equal(databaseMatches(database, "cochin"), false);
});
