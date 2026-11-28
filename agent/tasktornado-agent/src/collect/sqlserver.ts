import sql from "mssql";
import type { AgentBillingTarget } from "../portal.js";
import {
  addDays,
  identifier,
  localStamp,
  pickColumn,
  type CollectorContext,
  type DatabaseRow,
  type ReportError,
  type StoreRow,
  type TargetRead,
} from "./types.js";

/**
 * SQL Server, read the way the PowerShell collector read it — and only read.
 *
 * Every connection sets `ApplicationIntent=ReadOnly` and every statement is a
 * `SELECT`; the login the portal stores should be a `db_datareader` anyway, but
 * the agent does not depend on that being true. `NOLOCK` is deliberate: the POS
 * is writing bills while we count them, and a shared lock on `SaleInformation`
 * during a busy evening is how a billing report becomes an outage.
 *
 * The query is the same shape for every database in the estate, because the
 * schema is the same shape: a `SaleInformation` table with `billdate`,
 * `billtime`, `TransID` and a store column, and a `store` table that names them.
 * Where a build differs, the portal's target row carries the names.
 */

const DEFAULTS = {
  sale: "SaleInformation",
  store: "store",
  storeCol: "storecode",
} as const;

const STORE_CODE_CANDIDATES = ["storecode", "store_code", "storeid", "store_id", "code", "store"];
const STORE_NAME_CANDIDATES = ["storename", "store_name", "name", "store", "description", "branchname"];
const BILL_DATE_CANDIDATES = ["billdate", "bill_date", "billdt", "date"];
const BILL_TIME_CANDIDATES = ["billtime", "bill_time", "time", "billtm"];

type StoreFact = { code: string; name: string; today: number; yesterday: number; last: string };

function quote(name: string): string {
  return `[${name.replace(/]/g, "]]")}]`;
}

function dirName(path: string): string {
  const trimmed = (path || "").replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut > 0 ? trimmed.slice(0, cut) : "";
}

function asStamp(value: unknown): string {
  if (value instanceof Date) return localStamp(value);
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 19).replace("T", " ");
  return "";
}

async function withPool<T>(
  target: AgentBillingTarget,
  database: string,
  run: (pool: sql.ConnectionPool) => Promise<T>,
): Promise<T> {
  const pool = new sql.ConnectionPool({
    server: target.host,
    port: target.port,
    user: target.username,
    password: target.password,
    database,
    connectionTimeout: 15_000,
    requestTimeout: 120_000,
    options: {
      encrypt: true,
      // POS servers still run whatever certificate the vendor left on them; the
      // network is a private LAN and a failed handshake costs the whole report.
      trustServerCertificate: true,
      enableArithAbort: true,
    },
    pool: { max: 2, min: 0, idleTimeoutMillis: 5_000 },
  });
  try {
    await pool.connect();
    return await run(pool);
  } finally {
    await pool.close().catch(() => undefined);
  }
}

/** Every user database this login can actually open. */
async function listDatabases(target: AgentBillingTarget, pool: sql.ConnectionPool): Promise<string[]> {
  const result = await pool.request().query<{ name: string }>(
    `SELECT name FROM sys.databases
      WHERE database_id > 4 AND state_desc = 'ONLINE' AND HAS_DBACCESS(name) = 1
      ORDER BY name`,
  );
  const wanted = target.databases.map((name) => name.toLowerCase()).filter(Boolean);
  const names = result.recordset.map((row) => row.name);
  return wanted.length === 0
    ? names
    : names.filter((name) => wanted.includes(name.toLowerCase()));
}

/** Data and log size, plus where the files live — one query on `master`. */
async function fileSizes(
  pool: sql.ConnectionPool,
): Promise<Map<string, { mdf: number | null; ldf: number | null; mdfPath: string; ldfPath: string }>> {
  const result = await pool.request().query<{
    db: string;
    type: number;
    pages: number;
    file: string;
  }>(
    `SELECT DB_NAME(database_id) AS db, type,
            SUM(CAST(size AS bigint)) AS pages,
            MAX(physical_name) AS [file]
       FROM sys.master_files
      GROUP BY DB_NAME(database_id), type`,
  );

  const out = new Map<string, { mdf: number | null; ldf: number | null; mdfPath: string; ldfPath: string }>();
  for (const row of result.recordset) {
    const entry = out.get(row.db) ?? { mdf: null, ldf: null, mdfPath: "", ldfPath: "" };
    // 8 KB pages → MB, to two decimals, the way the page prints it.
    const megabytes = Math.round(((Number(row.pages) * 8) / 1024) * 100) / 100;
    if (row.type === 0) {
      entry.mdf = megabytes;
      entry.mdfPath = dirName(row.file);
    } else if (row.type === 1) {
      entry.ldf = megabytes;
      entry.ldfPath = dirName(row.file);
    }
    out.set(row.db, entry);
  }
  return out;
}

type TableShape = {
  sale: string;
  store: string | null;
  storeCol: string;
  storeCode: string | null;
  storeName: string | null;
  billDate: string;
  billTime: string | null;
};

/**
 * Which tables and columns this database actually has.
 *
 * A build that renamed `SaleInformation` is not unusual; what is unusual is a
 * build without a `billdate` column. So the sale table is found by its columns,
 * not its name, and a database with neither the sale table nor the store table
 * is skipped with a reason the portal shows — rather than failing the run.
 */
async function discover(pool: sql.ConnectionPool, target: AgentBillingTarget): Promise<TableShape | string> {
  const result = await pool.request().query<{ TABLE_NAME: string; COLUMN_NAME: string }>(
    `SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS`,
  );

  const tables = new Map<string, Set<string>>();
  for (const row of result.recordset) {
    const key = row.TABLE_NAME;
    const columns = tables.get(key) ?? new Set<string>();
    columns.add(row.COLUMN_NAME.toLowerCase());
    tables.set(key, columns);
  }

  const byName = (name: string): string | null => {
    const match = [...tables.keys()].find((table) => table.toLowerCase() === name.toLowerCase());
    return match ?? null;
  };

  const configuredSale = identifier(target.tables.sale, DEFAULTS.sale);
  let saleTable = byName(configuredSale);
  if (!saleTable) {
    // The table that has both a bill date and a transaction id: that is a bill table.
    saleTable =
      [...tables.entries()].find(([, columns]) => {
        const hasDate = BILL_DATE_CANDIDATES.some((candidate) => columns.has(candidate));
        return hasDate && columns.has("transid");
      })?.[0] ?? null;
  }
  if (!saleTable) {
    return `no ${configuredSale} table (and no table with billdate/transid)`;
  }

  const saleColumns = tables.get(saleTable)!;
  const billDate = pickColumn(saleColumns, target.tables.billDateCol, BILL_DATE_CANDIDATES);
  if (!billDate) return `${saleTable} has no bill date column`;

  const storeCol = pickColumn(saleColumns, target.tables.storeCol, STORE_CODE_CANDIDATES);
  if (!storeCol) return `${saleTable} has no store column`;

  let storeTable = byName(identifier(target.tables.store, DEFAULTS.store));
  if (!storeTable) {
    storeTable =
      [...tables.entries()].find(
        ([name, columns]) =>
          name.toLowerCase() !== saleTable!.toLowerCase() &&
          STORE_NAME_CANDIDATES.some((candidate) => columns.has(candidate)) &&
          STORE_CODE_CANDIDATES.some((candidate) => columns.has(candidate)),
      )?.[0] ?? null;
  }

  const storeColumns = storeTable ? tables.get(storeTable)! : null;

  return {
    sale: saleTable,
    store: storeTable,
    storeCol,
    storeCode: storeColumns
      ? pickColumn(storeColumns, target.tables.storeCol, [...STORE_CODE_CANDIDATES, storeCol])
      : null,
    storeName: storeColumns ? pickColumn(storeColumns, "", STORE_NAME_CANDIDATES) : null,
    billDate,
    billTime: pickColumn(saleColumns, target.tables.billTimeCol, BILL_TIME_CANDIDATES),
  };
}

/**
 * One round trip per database for the whole picture: today, yesterday, the last
 * bill, and the store list.
 *
 * The store table drives the join, so a store that billed nothing still appears
 * — that is the row an operator needs, and an inner join would hide it. The
 * window starts at the lookback boundary because `last` is used to say "idle
 * for N days"; counting bills outside today/yesterday is done in the same pass
 * with conditional sums rather than separate queries.
 */
async function readStores(
  pool: sql.ConnectionPool,
  shape: TableShape,
  lookbackDays: number,
  today: Date,
  host: string,
  database: string,
): Promise<StoreFact[]> {
  const from = addDays(today, -lookbackDays);
  const tomorrow = addDays(today, 1);

  const billStamp = shape.billTime
    ? `DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00:00' AS time), CAST(${quote(shape.billTime)} AS time)),
         CAST(CAST(${quote(shape.billDate)} AS date) AS datetime))`
    : `CAST(CAST(${quote(shape.billDate)} AS date) AS datetime)`;

  const sales = `
    SELECT CAST(${quote(shape.storeCol)} AS varchar(40)) AS code,
           ${billStamp} AS at
      FROM ${quote(shape.sale)} WITH (NOLOCK)
     WHERE TransID = 1
       AND ${quote(shape.billDate)} >= @from
       AND ${quote(shape.billDate)} < @tomorrow`;

  const body = shape.store && shape.storeCode
    ? `SELECT CAST(${quote(shape.storeCode)} AS varchar(40)) AS code,
              ${shape.storeName ? `CAST(${quote(shape.storeName)} AS nvarchar(160))` : "CAST('' AS nvarchar(160))"} AS name,
              SUM(CASE WHEN b.at >= @today THEN 1 ELSE 0 END) AS today,
              SUM(CASE WHEN b.at >= @yesterday AND b.at < @today THEN 1 ELSE 0 END) AS yesterday,
              MAX(b.at) AS last
         FROM ${quote(shape.store)} WITH (NOLOCK) AS s
         LEFT JOIN (${sales}) AS b
                ON b.code = CAST(${quote(shape.storeCode)} AS varchar(40))
        GROUP BY CAST(${quote(shape.storeCode)} AS varchar(40)),
                 ${shape.storeName ? `CAST(${quote(shape.storeName)} AS nvarchar(160))` : "CAST('' AS nvarchar(160))"}`
    : `SELECT code,
              code AS name,
              SUM(CASE WHEN at >= @today THEN 1 ELSE 0 END) AS today,
              SUM(CASE WHEN at >= @yesterday AND at < @today THEN 1 ELSE 0 END) AS yesterday,
              MAX(at) AS last
         FROM (${sales}) AS b
        GROUP BY code`;

  const request = pool.request();
  request.input("from", sql.DateTime, from);
  request.input("tomorrow", sql.DateTime, tomorrow);
  request.input("today", sql.DateTime, today);
  request.input("yesterday", sql.DateTime, addDays(today, -1));

  const result = await request.query<{ code: string; name: string; today: number; yesterday: number; last: Date | null }>(body);

  return result.recordset.map((row) => ({
    code: String(row.code ?? "").trim(),
    name: String(row.name ?? "").trim() || String(row.code ?? "").trim(),
    today: Number(row.today ?? 0),
    yesterday: Number(row.yesterday ?? 0),
    last: asStamp(row.last),
  })).filter((row) => row.code);
}

export async function collectSqlServer(
  target: AgentBillingTarget,
  context: CollectorContext,
): Promise<TargetRead> {
  const read: TargetRead = { databases: [], stores: [], errors: [], skipped: [] };
  const host = target.host;
  const lookback = Math.max(1, Math.min(90, target.lookbackDays || 7));

  context.log(`SQL Server ${host}:${target.port} — listing databases`);
  const databases = await withPool(target, "master", async (pool) => {
    const sizes = await fileSizes(pool);
    const names = await listDatabases(target, pool);
    return names.map((name) => ({ name, size: sizes.get(name) }));
  });

  for (const entry of databases) {
    try {
      const result = await withPool(target, entry.name, async (pool) => {
        const shape = await discover(pool, target);
        return shape;
      });

      if (typeof result === "string") {
        read.skipped.push(`${entry.name}: ${result}`);
        continue;
      }

      const facts = await withPool(target, entry.name, (pool) =>
        readStores(pool, result, lookback, context.today, host, entry.name),
      );

      const yesterday = facts.reduce((sum, fact) => sum + fact.yesterday, 0);
      const today = facts.reduce((sum, fact) => sum + fact.today, 0);
      const latest = facts.reduce<string>((best, fact) => (fact.last > best ? fact.last : best), "");

      read.databases.push({
        host,
        db: entry.name,
        mdf: entry.size?.mdf ?? null,
        ldf: entry.size?.ldf ?? null,
        mdfPath: entry.size?.mdfPath ?? "",
        ldfPath: entry.size?.ldfPath ?? "",
        stores: facts.length,
        bills: today,
        yesterday,
        lastDate: latest,
      } satisfies DatabaseRow);

      for (const fact of facts) {
        read.stores.push({
          host,
          db: entry.name,
          code: fact.code,
          name: fact.name,
          today: fact.today,
          yesterday: fact.yesterday,
          last: fact.last,
        } satisfies StoreRow);
      }

      context.log(`${entry.name}: ${facts.length} stores, ${today} bills today, ${yesterday} yesterday`);
    } catch (cause) {
      read.errors.push({
        scope: "database",
        name: `${host}/${entry.name}`,
        message: (cause as Error).message.slice(0, 400),
      });
      context.log(`SQL Server ${host}/${entry.name} failed`, cause);
    }
  }

  return read;
}

export type { ReportError };
