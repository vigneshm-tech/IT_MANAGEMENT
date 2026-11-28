/**
 * The snapshot the portal shows when there is no database behind it.
 *
 * Demo mode has to demonstrate the page, not merely avoid crashing on it: a
 * database billing today, one that billed yesterday and stopped, one that has
 * not billed in the window at all, a database that cannot be read, and a
 * database with no stores. Every state the page can draw is in here once.
 *
 * A report posted while running in demo mode replaces this, held in memory for
 * the life of the process — enough to try the ingest endpoint with curl.
 */

import type { BillingReport } from "./types";

const SAMPLE: BillingReport = {
  reportDate: "2026-11-29",
  generated: "2026-11-29 09:12:41",
  servers: ["SQL-BLR-01", "SQL-BLR-02"],
  lookback: 7,
  errors: [
    {
      scope: "database",
      name: "SQL-BLR-02 · eShopaid_Thrissur",
      message: "could not be read (login timeout expired)",
    },
  ],
  databases: [
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      mdf: 529815.56,
      ldf: 14400.5,
      mdfPath: "H:\\Data",
      ldfPath: "H:\\Log",
      stores: 8,
      bills: 9,
      yesterday: 2249,
      lastDate: "2026-11-29 00:06:44",
    },
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Cochin",
      mdf: 84120.75,
      ldf: 2310.25,
      mdfPath: "G:\\MSSQL\\Data",
      ldfPath: "G:\\MSSQL\\Log",
      stores: 4,
      bills: 0,
      yesterday: 0,
      lastDate: "",
    },
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Kozhikode",
      mdf: 3150,
      ldf: 256,
      mdfPath: "G:\\MSSQL\\Data",
      ldfPath: "G:\\MSSQL\\Log",
      stores: 0,
      bills: 0,
      yesterday: 0,
      lastDate: "",
    },
  ],
  stores: [
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "322",
      name: "Ajfan Mall Road",
      today: 4,
      yesterday: 410,
      last: "2026-11-29 00:06:44",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "183",
      name: "Ajfan Station Road",
      today: 1,
      yesterday: 365,
      last: "2026-11-29 00:03:18",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "36",
      name: "Ajfan City Centre",
      today: 3,
      yesterday: 520,
      last: "2026-11-29 00:03:15",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "300",
      name: "Ajfan Bypass",
      today: 1,
      yesterday: 298,
      last: "2026-11-29 00:01:24",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "118",
      name: "Ajfan Metro Junction",
      today: 0,
      yesterday: 233,
      last: "2026-11-28 22:41:07",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "205",
      name: "Ajfan Ring Road",
      today: 0,
      yesterday: 196,
      last: "2026-11-28 21:15:52",
    },
    {
      host: "SQL-BLR-01",
      db: "eShopaid_Ajfan",
      code: "411",
      name: "Ajfan Airport Road",
      today: 0,
      yesterday: 87,
      last: "2026-11-28 19:02:31",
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
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Cochin",
      code: "501",
      name: "eShopaid Cochin Marine Drive",
      today: 0,
      yesterday: 0,
      last: "",
    },
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Cochin",
      code: "502",
      name: "eShopaid Cochin MG Road",
      today: 0,
      yesterday: 0,
      last: "",
    },
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Cochin",
      code: "503",
      name: "eShopaid Cochin Edappally",
      today: 0,
      yesterday: 0,
      last: "",
    },
    {
      host: "SQL-BLR-02",
      db: "eShopaid_Cochin",
      code: "504",
      name: "eShopaid Cochin Kakkanad",
      today: 0,
      yesterday: 0,
      last: "",
    },
  ],
};

let current: BillingReport | null = null;

export function demoBillingReport(): BillingReport {
  return current ?? SAMPLE;
}

export function setDemoBillingReport(report: BillingReport): void {
  current = report;
}
