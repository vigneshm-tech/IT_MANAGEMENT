import type { AgentDatabase, AgentDatabaseTarget } from "../portal.js";
import type { Logger } from "../log.js";
import { collectMySql } from "./mysql.js";
import { collectSqlServer } from "./sqlserver.js";
import {
  localDate,
  startOfToday,
  type SnapshotReport,
  type DatabaseRow,
  type ReportError,
  type Snapshot,
  type StoreRow,
  type TargetRead,
} from "./types.js";

/**
 * One run over every connection the portal handed us.
 *
 * Databases are keyed by host+database, because two targets can point at the
 * same server (one per instance, say) and a duplicated row would double the
 * page's totals. A connection that fails becomes an error on the report and the
 * run carries on: three databases read is better than none, and the portal shows
 * exactly which one could not be read.
 */
export async function collectAll(
  database: AgentDatabase,
  logger: Logger,
): Promise<{ snapshot: Snapshot; read: boolean }> {
  const today = startOfToday();
  const errors: ReportError[] = [];
  const skipped: string[] = [];
  const databases = new Map<string, DatabaseRow>();
  const stores = new Map<string, StoreRow>();

  const targets = database.targets;

  for (const target of targets) {
    const clock = Date.now();
    try {
      const result: TargetRead =
        target.engine === "mysql"
          ? await collectMySql(target, { today, log: (message, extra) => logger.info(message, extra) })
          : await collectSqlServer(target, { today, log: (message, extra) => logger.info(message, extra) });

      for (const row of result.databases) {
        databases.set(`${row.host.toLowerCase()}\u0000${row.db.toLowerCase()}`, row);
      }
      for (const row of result.stores) {
        stores.set(
          `${row.host.toLowerCase()}\u0000${row.db.toLowerCase()}\u0000${row.code.toLowerCase()}`,
          row,
        );
      }
      errors.push(...result.errors);
      skipped.push(...result.skipped);
      logger.info(
        `${target.name}: ${result.databases.length} databases in ${Math.round((Date.now() - clock) / 1000)}s`,
        result.skipped.length ? { skipped: result.skipped } : undefined,
      );
    } catch (cause) {
      const message = (cause as Error)?.message ?? "could not be read";
      errors.push({ scope: "connection", name: target.name, message: message.slice(0, 400) });
      logger.error(`${target.name} failed`, cause);
    }
  }

  for (const note of skipped) {
    errors.push({ scope: "skipped", name: note.split(":")[0] ?? "", message: note });
  }

  const databaseRows = [...databases.values()].sort(
    (a, b) => a.host.localeCompare(b.host) || a.db.localeCompare(b.db),
  );

  const report: SnapshotReport = {
    meta: {
      reportDate: localDate(today),
      generated: new Date().toISOString(),
      servers: [...new Set(databaseRows.map((row) => row.host))],
      lookback: Math.max(1, ...targets.map((target: AgentDatabaseTarget) => target.lookbackDays || 7)),
      errors,
    },
    databases: databaseRows,
    stores: [...stores.values()],
  };

  const totals = {
    databases: databaseRows.length,
    stores: report.stores.length,
    today: databaseRows.reduce((sum, row) => sum + row.bills, 0),
    yesterday: databaseRows.reduce((sum, row) => sum + row.yesterday, 0),
    errors: errors.length,
    skipped,
  };

  return { snapshot: { report, totals }, read: databaseRows.length > 0 };
}
