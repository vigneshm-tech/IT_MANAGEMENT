/**
 * What a database report is.
 *
 * The shapes here are the contract with the PowerShell script that posts it and
 * with the page that draws it. Both sides import these types, so a field cannot
 * be renamed on one side and discovered on the other in production.
 */

/** One database on one host, as the script measured it. */
export type DatabaseSummary = {
  /** SQL Server (or instance) the database lives on, e.g. `SQL-BLR-01`. */
  host: string;
  /** Database name, e.g. `eShopaid_Ajfan`. */
  db: string;
  /** Data file size in MB; `null` when the script could not read it. */
  mdf: number | null;
  /** Log file size in MB; `null` when the script could not read it. */
  ldf: number | null;
  mdfPath: string;
  ldfPath: string;
  /** Stores the script found in this database. */
  stores: number;
  /** Bills written today. */
  bills: number;
  /** Bills written yesterday. */
  yesterday: number;
  /** Latest bill anywhere in the database, `YYYY-MM-DD HH:mm:ss`, or `""`. */
  lastDate: string;
};

/** One store inside a database. */
export type DatabaseStore = {
  host: string;
  db: string;
  /** The store code the POS uses, e.g. `322`. */
  code: string;
  name: string;
  today: number;
  yesterday: number;
  /** Last bill for this store, `YYYY-MM-DD HH:mm:ss`, or `""` for none. */
  last: string;
};

/** Something the script could not read. */
export type DatabaseError = {
  /** `server` or `database` — how the name should be read. */
  scope: string;
  name: string;
  message: string;
};

export type DatabaseReport = {
  /** The day the counts belong to, `YYYY-MM-DD`, or `""` if the script omitted it. */
  reportDate: string;
  /** When the script finished, exactly as it printed it. */
  generated: string;
  servers: string[];
  /** Days a store may go without a bill before it reads as idle. */
  lookback: number;
  errors: DatabaseError[];
  databases: DatabaseSummary[];
  stores: DatabaseStore[];
};

/** The four numbers in the strip under the title. */
export type DatabaseTotals = {
  databases: number;
  stores: number;
  today: number;
  yesterday: number;
};

/** A store's bill health, as the row shows it. */
export type StoreState = "billing" | "stopped" | "idle";
