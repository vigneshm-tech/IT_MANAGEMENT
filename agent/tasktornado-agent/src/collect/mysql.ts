import mysql, { type RowDataPacket } from "mysql2/promise";
import type { AgentDatabaseTarget } from "../portal.js";
import {
  addDays,
  identifier,
  localDate,
  localStamp,
  pickColumn,
  type CollectorContext,
  type ReportError,
  type StoreRow,
  type TargetRead,
} from "./types.js";

/**
 * MySQL / MariaDB, for the estate that keeps its bills on a Linux POS server.
 *
 * The shape is the same as SQL Server's — `SaleInformation`, `store`, a bill
 * date and a `TransID` — so the same discovery runs with backticks and
 * `INFORMATION_SCHEMA`. Sizes come from `DATA_LENGTH` and `INDEX_LENGTH`
 * because that is what MySQL has: "data" is the row store, "index" its keys,
 * and the page labels them MDF/LDF so a mixed estate reads the same way.
 *
 * `sql_mode` on a POS install can be `STRICT` or old and permissive; the read
 * only ever counts rows, so it does not depend on either.
 */

const DEFAULTS = { sale: "SaleInformation", store: "store", storeCol: "storecode" } as const;

const STORE_CODE_CANDIDATES = ["storecode", "store_code", "storeid", "store_id", "code", "store"];
const STORE_NAME_CANDIDATES = ["storename", "store_name", "name", "store", "description", "branchname"];
const BILL_DATE_CANDIDATES = ["billdate", "bill_date", "billdt", "date"];
const BILL_TIME_CANDIDATES = ["billtime", "bill_time", "time", "billtm"];

function quote(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

function asStamp(value: unknown): string {
  if (value instanceof Date) return localStamp(value);
  if (typeof value === "string" && value.trim()) {
    return value.trim().slice(0, 19).replace("T", " ");
  }
  return "";
}

function money(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0;
}

type Shape = {
  sale: string;
  store: string | null;
  storeCol: string;
  storeCode: string | null;
  storeName: string | null;
  billDate: string;
  billTime: string | null;
};

async function tablesIn(connection: mysql.Connection, database: string): Promise<Map<string, Set<string>>> {
  const [rows] = await connection.query<(RowDataPacket & { TABLE_NAME: string; COLUMN_NAME: string })[]>(
    `SELECT TABLE_NAME, COLUMN_NAME
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = ?`,
    [database],
  );
  const tables = new Map<string, Set<string>>();
  for (const row of rows) {
    const columns = tables.get(row.TABLE_NAME) ?? new Set<string>();
    columns.add(String(row.COLUMN_NAME).toLowerCase());
    tables.set(row.TABLE_NAME, columns);
  }
  return tables;
}

async function discover(connection: mysql.Connection, target: AgentDatabaseTarget, database: string): Promise<Shape | string> {
  const tables = await tablesIn(connection, database);
  const byName = (name: string): string | null =>
    [...tables.keys()].find((table) => table.toLowerCase() === name.toLowerCase()) ?? null;

  const configuredSale = identifier(target.tables.sale, DEFAULTS.sale);
  let sale = byName(configuredSale);
  if (!sale) {
    sale = [...tables.entries()].find(([, columns]) => {
      const hasDate = BILL_DATE_CANDIDATES.some((candidate) => columns.has(candidate));
      return hasDate && columns.has("transid");
    })?.[0] ?? null;
  }
  if (!sale) return `no ${configuredSale} table (and no table with billdate/transid)`;

  const saleColumns = tables.get(sale)!;
  const billDate = pickColumn(saleColumns, target.tables.billDateCol, BILL_DATE_CANDIDATES);
  if (!billDate) return `${sale} has no bill date column`;
  const storeCol = pickColumn(saleColumns, target.tables.storeCol, STORE_CODE_CANDIDATES);
  if (!storeCol) return `${sale} has no store column`;

  let store = byName(identifier(target.tables.store, DEFAULTS.store));
  if (!store) {
    store = [...tables.entries()].find(
      ([name, columns]) =>
        name.toLowerCase() !== sale!.toLowerCase() &&
        STORE_NAME_CANDIDATES.some((candidate) => columns.has(candidate)) &&
        STORE_CODE_CANDIDATES.some((candidate) => columns.has(candidate)),
    )?.[0] ?? null;
  }

  const storeColumns = store ? tables.get(store)! : null;
  return {
    sale,
    store,
    storeCol,
    storeCode: storeColumns ? pickColumn(storeColumns, target.tables.storeCol, [...STORE_CODE_CANDIDATES, storeCol]) : null,
    storeName: storeColumns ? pickColumn(storeColumns, "", STORE_NAME_CANDIDATES) : null,
    billDate,
    billTime: pickColumn(saleColumns, target.tables.billTimeCol, BILL_TIME_CANDIDATES),
  };
}

async function readStores(
  connection: mysql.Connection,
  database: string,
  shape: Shape,
  lookbackDays: number,
  today: Date,
): Promise<Omit<StoreRow, "host" | "db">[]> {
  const from = localDate(addDays(today, -lookbackDays));
  const tomorrow = localDate(addDays(today, 1));
  const todayKey = localDate(today);
  const yesterdayKey = localDate(addDays(today, -1));

  const at = shape.billTime
    ? `CAST(CONCAT(DATE(${quote(shape.billDate)}), ' ', COALESCE(${quote(shape.billTime)}, '00:00:00')) AS DATETIME)`
    : `CAST(${quote(shape.billDate)} AS DATETIME)`;

  const sales = `
    SELECT CAST(${quote(shape.storeCol)} AS CHAR) AS code, ${at} AS at
      FROM ${quote(database)}.${quote(shape.sale)}
     WHERE TransID = 1
       AND ${quote(shape.billDate)} >= ?
       AND ${quote(shape.billDate)} < ?`;

  const nameColumn = shape.storeName ? `CAST(s.${quote(shape.storeName)} AS CHAR)` : `CAST('' AS CHAR)`;
  const sql = shape.store && shape.storeCode
    ? `SELECT CAST(s.${quote(shape.storeCode)} AS CHAR) AS code,
              ${nameColumn} AS name,
              SUM(CASE WHEN b.at >= ? THEN 1 ELSE 0 END) AS today,
              SUM(CASE WHEN b.at >= ? AND b.at < ? THEN 1 ELSE 0 END) AS yesterday,
              MAX(b.at) AS last
         FROM ${quote(database)}.${quote(shape.store)} AS s
         LEFT JOIN (${sales}) AS b
                ON b.code = CAST(s.${quote(shape.storeCode)} AS CHAR)
        GROUP BY CAST(s.${quote(shape.storeCode)} AS CHAR), ${nameColumn}`
    : `SELECT b.code AS code, b.code AS name,
              SUM(CASE WHEN b.at >= ? THEN 1 ELSE 0 END) AS today,
              SUM(CASE WHEN b.at >= ? AND b.at < ? THEN 1 ELSE 0 END) AS yesterday,
              MAX(b.at) AS last
         FROM (${sales}) AS b
        GROUP BY b.code`;

  // The placeholders appear in the same order for both branches: the outer
  // conditional sums come first, the derived table's window second.
  const [rows] = await connection.query<(RowDataPacket & Record<string, unknown>)[]>(sql, [
    todayKey,
    yesterdayKey,
    todayKey,
    from,
    tomorrow,
  ]);

  return rows
    .map((row) => ({
      code: String(row.code ?? "").trim(),
      name: String(row.name ?? "").trim() || String(row.code ?? "").trim(),
      today: Number(row.today ?? 0),
      yesterday: Number(row.yesterday ?? 0),
      last: asStamp(row.last),
    }))
    .filter((row) => row.code);
}

export async function collectMySql(target: AgentDatabaseTarget, context: CollectorContext): Promise<TargetRead> {
  const read: TargetRead = { databases: [], stores: [], errors: [], skipped: [] };
  const lookback = Math.max(1, Math.min(90, target.lookbackDays || 7));

  const connection = await mysql.createConnection({
    host: target.host,
    port: target.port,
    user: target.username,
    password: target.password,
    connectTimeout: 15_000,
    // Counts are integers; keeping them as numbers avoids string arithmetic.
    supportBigNumbers: true,
    dateStrings: false,
  });

  try {
    const [dataDirRow] = await connection.query<(RowDataPacket & { dir: string })[]>(
      `SELECT @@datadir AS dir`,
    );
    const dataDir = String(dataDirRow[0]?.dir ?? "").replace(/[\\/]+$/, "");

    const [databaseRows] = await connection.query<(RowDataPacket & { db: string })[]>(
      `SELECT SCHEMA_NAME AS db FROM INFORMATION_SCHEMA.SCHEMATA
        WHERE SCHEMA_NAME NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
        ORDER BY SCHEMA_NAME`,
    );

    const wanted = target.databases.map((name) => name.toLowerCase()).filter(Boolean);
    const databases = databaseRows
      .map((row) => String(row.db))
      .filter((name) => wanted.length === 0 || wanted.includes(name.toLowerCase()));

    for (const database of databases) {
      try {
        const sizeRow = await connection
          .query<(RowDataPacket & { dataMb: number; indexMb: number })[]>(
            `SELECT ROUND(SUM(DATA_LENGTH) / 1048576, 2) AS dataMb,
                    ROUND(SUM(INDEX_LENGTH) / 1048576, 2) AS indexMb
               FROM INFORMATION_SCHEMA.TABLES
              WHERE TABLE_SCHEMA = ?`,
            [database],
          )
          .then(([rows]) => rows[0]);

        const shape = await discover(connection, target, database);
        if (typeof shape === "string") {
          read.skipped.push(`${database}: ${shape}`);
          continue;
        }

        const facts = await readStores(connection, database, shape, lookback, context.today);
        const today = facts.reduce((sum, fact) => sum + fact.today, 0);
        const yesterday = facts.reduce((sum, fact) => sum + fact.yesterday, 0);
        const latest = facts.reduce<string>((best, fact) => (fact.last > best ? fact.last : best), "");

        read.databases.push({
          host: target.host,
          db: database,
          mdf: money(sizeRow?.dataMb ?? 0),
          ldf: money(sizeRow?.indexMb ?? 0),
          mdfPath: dataDir,
          ldfPath: dataDir,
          stores: facts.length,
          bills: today,
          yesterday,
          lastDate: latest,
        });

        for (const fact of facts) {
          read.stores.push({ host: target.host, db: database, ...fact });
        }

        context.log(`${database}: ${facts.length} stores, ${today} bills today, ${yesterday} yesterday`);
      } catch (cause) {
        read.errors.push({
          scope: "database",
          name: `${target.host}/${database}`,
          message: (cause as Error).message.slice(0, 400),
        });
        context.log(`MySQL ${target.host}/${database} failed`, cause);
      }
    }
  } finally {
    await connection.end().catch(() => undefined);
  }

  return read;
}

export type { ReportError };
