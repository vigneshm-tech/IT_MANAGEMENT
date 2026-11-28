/**
 * The shapes shared by the portal screen and the server-side repository.
 *
 * Nothing in here touches Supabase, `node:crypto` or cookies, because the
 * client component that draws the form imports it too. The password itself is
 * never part of these types — only `hasPassword`.
 */

export type TargetEngine = "sqlserver" | "mysql";

export const ENGINE_LABELS: Record<TargetEngine, string> = {
  sqlserver: "SQL Server",
  mysql: "MySQL",
};

export const DEFAULT_PORTS: Record<TargetEngine, number> = {
  sqlserver: 1433,
  mysql: 3306,
};

export type DatabaseTarget = {
  id: string;
  agentId: string;
  name: string;
  engine: TargetEngine;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  databases: string[];
  lookbackDays: number;
  saleTable: string;
  storeTable: string;
  storeCol: string;
  billDateCol: string;
  billTimeCol: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TargetInput = {
  name: string;
  engine: TargetEngine;
  host: string;
  port: number;
  username: string;
  /** Blank on an edit keeps the stored password. */
  password?: string;
  databases: string[];
  lookbackDays: number;
  saleTable: string;
  storeTable: string;
  storeCol: string;
  billDateCol: string;
  billTimeCol: string;
};

/** Splits "a, b ,c" into a clean list, capped — the way the form types them. */
export function parseDatabases(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, 50);
}
