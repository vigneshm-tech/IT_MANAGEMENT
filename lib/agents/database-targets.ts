import { isSupabaseConfigured } from "../config";
import { createSupabaseServerClient } from "../supabase/server";
import { openSecret, sealSecret } from "./secrets";
import {
  parseDatabases,
  type DatabaseTarget,
  type TargetEngine,
  type TargetInput,
} from "./database-target-types";

/**
 * The database connections an agent collects its snapshot from.
 *
 * A POS estate is not one database: one server holds `eShopaid_Ajfan`, another
 * holds `eShopaid_Cochin`, and a MySQL box sits beside them. Each is a named
 * row here — several per agent — with its own credentials, database filter and
 * table names, because the POS build differs from site to site.
 *
 * The portal edits them; the agent reads them on check-in and gets the password
 * only in that reply. Nothing about a credential is echoed back to the browser.
 */

export type {
  DatabaseTarget,
  TargetEngine,
  TargetInput,
} from "./database-target-types";
export {
  DEFAULT_PORTS,
  ENGINE_LABELS,
  parseDatabases,
} from "./database-target-types";

type TargetRow = {
  id: string;
  agent_id: string;
  name: string;
  engine: string;
  host: string;
  port: number;
  username: string;
  password_enc: string;
  databases: string[] | null;
  lookback_days: number;
  sale_table: string | null;
  store_table: string | null;
  store_col: string | null;
  bill_date_col: string | null;
  bill_time_col: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

const COLUMNS =
  "id, agent_id, name, engine, host, port, username, password_enc, databases, lookback_days, sale_table, store_table, store_col, bill_date_col, bill_time_col, enabled, created_at, updated_at";

const NAME_RULE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const globalForTargets = globalThis as unknown as {
  __taskTornadoTargets?: DatabaseTarget[];
  __taskTornadoTargetPasswords?: Map<string, string>;
};

function demo(): DatabaseTarget[] {
  if (!globalForTargets.__taskTornadoTargets) globalForTargets.__taskTornadoTargets = [];
  return globalForTargets.__taskTornadoTargets;
}

/** Demo mode keeps passwords in memory; only the sealed form is stored here. */
function demoPasswords(): Map<string, string> {
  if (!globalForTargets.__taskTornadoTargetPasswords) {
    globalForTargets.__taskTornadoTargetPasswords = new Map();
  }
  return globalForTargets.__taskTornadoTargetPasswords;
}

function newId(): string {
  return `tgt_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

function mapRow(row: TargetRow): DatabaseTarget {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    engine: row.engine === "mysql" ? "mysql" : "sqlserver",
    host: row.host,
    port: row.port,
    username: row.username,
    hasPassword: Boolean(row.password_enc),
    databases: row.databases ?? [],
    lookbackDays: row.lookback_days,
    saleTable: row.sale_table ?? "",
    storeTable: row.store_table ?? "",
    storeCol: row.store_col ?? "",
    billDateCol: row.bill_date_col ?? "",
    billTimeCol: row.bill_time_col ?? "",
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function targetError(input: TargetInput, isNew: boolean): string | null {
  const name = input.name.trim();
  if (name.length < 2) return "Give the connection a name of at least 2 characters.";
  if (name.length > 60) return "Keep the name under 60 characters.";
  if (!input.host.trim()) return "The host or IP is required.";
  if (input.host.trim().length > 200) return "Keep the host under 200 characters.";
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    return "The port must be a whole number between 1 and 65535.";
  }
  if (!input.username.trim()) return "The database login is required.";
  if (isNew && !(input.password ?? "").trim()) return "The password is required the first time.";
  if (input.lookbackDays < 1 || input.lookbackDays > 90) {
    return "The lookback must be between 1 and 90 days.";
  }
  for (const [label, value] of [
    ["Sale table", input.saleTable],
    ["Store table", input.storeTable],
    ["Store column", input.storeCol],
    ["Bill date column", input.billDateCol],
    ["Bill time column", input.billTimeCol],
  ] as const) {
    if (value && !NAME_RULE.test(value)) {
      return `${label} must be a plain identifier — letters, digits and underscores.`;
    }
  }
  return null;
}

export async function listDatabaseTargets(agentId?: string): Promise<DatabaseTarget[]> {
  if (!isSupabaseConfigured) {
    const rows = demo().filter((row) => !agentId || row.agentId === agentId);
    return rows.slice().sort((a, b) => a.name.localeCompare(b.name));
  }

  const supabase = await createSupabaseServerClient();
  let query = supabase.from("agent_database_targets").select(COLUMNS).order("name");
  if (agentId) query = query.eq("agent_id", agentId);
  const { data, error } = await query;
  if (error || !data) return [];
  return (data as TargetRow[]).map(mapRow);
}

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };

export async function saveDatabaseTarget(
  agentId: string,
  input: TargetInput,
  id?: string,
): Promise<SaveResult> {
  const problem = targetError(input, !id);
  if (problem) return { ok: false, error: problem };

  const base = {
    name: input.name.trim(),
    engine: input.engine,
    host: input.host.trim(),
    port: input.port,
    username: input.username.trim(),
    databases: input.databases,
    lookback_days: input.lookbackDays,
    sale_table: input.saleTable || null,
    store_table: input.storeTable || null,
    store_col: input.storeCol || null,
    bill_date_col: input.billDateCol || null,
    bill_time_col: input.billTimeCol || null,
    updated_at: new Date().toISOString(),
  };

  let sealed: string | null = null;
  if ((input.password ?? "").trim()) {
    try {
      sealed = sealSecret(input.password!.trim());
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  if (!isSupabaseConfigured) {
    const rows = demo();
    const existing = id ? rows.find((row) => row.id === id) : undefined;
    if (id && !existing) return { ok: false, error: "That connection no longer exists." };
    if (!id && !sealed) return { ok: false, error: "The password is required the first time." };
    const now = new Date().toISOString();
    if (existing) {
      Object.assign(existing, {
        ...input,
        name: base.name,
        hasPassword: sealed ? true : existing.hasPassword,
        updatedAt: now,
      });
      if (input.password?.trim()) demoPasswords().set(existing.id, input.password.trim());
      return { ok: true, id: existing.id };
    }
    const row: DatabaseTarget = {
      id: newId(),
      agentId,
      name: base.name,
      engine: input.engine,
      host: base.host,
      port: base.port,
      username: base.username,
      hasPassword: true,
      databases: input.databases,
      lookbackDays: input.lookbackDays,
      saleTable: input.saleTable,
      storeTable: input.storeTable,
      storeCol: input.storeCol,
      billDateCol: input.billDateCol,
      billTimeCol: input.billTimeCol,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    rows.push(row);
    demoPasswords().set(row.id, (input.password ?? "").trim());
    return { ok: true, id: row.id };
  }

  const supabase = await createSupabaseServerClient();

  if (id) {
    const { data, error } = await supabase
      .from("agent_database_targets")
      .update({ ...base, ...(sealed ? { password_enc: sealed } : {}) })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error || !data) return { ok: false, error: error?.message ?? "The connection could not be saved." };
    return { ok: true, id: (data as { id: string }).id };
  }

  const { data, error } = await supabase
    .from("agent_database_targets")
    .insert({ ...base, agent_id: agentId, password_enc: sealed })
    .select("id")
    .single();
  if (error || !data) {
    const message = error?.code === "23505"
      ? "That agent already has a connection with this name."
      : error?.message ?? "The connection could not be saved.";
    return { ok: false, error: message };
  }
  return { ok: true, id: (data as { id: string }).id };
}

export async function deleteDatabaseTarget(id: string): Promise<boolean> {
  if (!isSupabaseConfigured) {
    const rows = demo();
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return false;
    rows.splice(index, 1);
    demoPasswords().delete(id);
    return true;
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("agent_database_targets").delete().eq("id", id);
  return !error;
}

export async function setDatabaseTargetEnabled(id: string, enabled: boolean): Promise<boolean> {
  if (!isSupabaseConfigured) {
    const row = demo().find((item) => item.id === id);
    if (!row) return false;
    row.enabled = enabled;
    return true;
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("agent_database_targets")
    .update({ enabled, updated_at: new Date().toISOString() })
    .eq("id", id);
  return !error;
}

/* -------------------------------------------------------------------------- */
/*  What the agent is told on check-in                                        */
/* -------------------------------------------------------------------------- */

export type AgentDatabaseTarget = {
  id: string;
  name: string;
  engine: TargetEngine;
  host: string;
  port: number;
  username: string;
  password: string;
  databases: string[];
  lookbackDays: number;
  tables: {
    sale: string;
    store: string;
    storeCol: string;
    billDateCol: string;
    billTimeCol: string;
  };
};

export type AgentDatabaseSettings = {
  enabled: boolean;
  intervalSeconds: number;
  lookbackDays: number;
  targets: AgentDatabaseTarget[];
};

export const DATABASE_MIN_INTERVAL = 300;
export const DATABASE_MAX_INTERVAL = 86_400;
export const DATABASE_DEFAULT_INTERVAL = 3600;

export function clampDatabaseInterval(value: unknown): number {
  const number = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(number)) return DATABASE_DEFAULT_INTERVAL;
  return Math.max(DATABASE_MIN_INTERVAL, Math.min(DATABASE_MAX_INTERVAL, Math.round(number)));
}

/**
 * The settings block in the check-in reply: the interval the portal decided, and
 * every enabled connection with its password opened for this request only.
 *
 * A target whose password cannot be opened (the environment key was rotated) is
 * left out rather than sent with an empty password — the agent would spend its
 * run failing to log in and the portal would have nothing to show for it.
 */
export async function databaseSettingsForAgent(
  agentId: string,
  intervalSeconds: number,
): Promise<AgentDatabaseSettings> {
  const targets = await listDatabaseTargets(agentId);
  const enabled = targets.filter((target) => target.enabled);
  const secrets = await passwordsFor(agentId);

  const rows: AgentDatabaseTarget[] = [];
  for (const target of enabled) {
    const password = secrets.get(target.id);
    if (password === undefined) continue;
    rows.push({
      id: target.id,
      name: target.name,
      engine: target.engine,
      host: target.host,
      port: target.port,
      username: target.username,
      password,
      databases: target.databases,
      lookbackDays: target.lookbackDays,
      tables: {
        sale: target.saleTable,
        store: target.storeTable,
        storeCol: target.storeCol,
        billDateCol: target.billDateCol,
        billTimeCol: target.billTimeCol,
      },
    });
  }

  return {
    enabled: rows.length > 0,
    intervalSeconds: clampDatabaseInterval(intervalSeconds),
    lookbackDays: rows[0]?.lookbackDays ?? 7,
    targets: rows,
  };
}

/** Decrypted passwords, keyed by target id. Never leaves the server otherwise. */
async function passwordsFor(agentId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!isSupabaseConfigured) {
    for (const target of demo().filter((row) => row.agentId === agentId && row.enabled)) {
      const stored = demoPasswords().get(target.id);
      if (stored !== undefined) out.set(target.id, stored);
    }
    return out;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("agent_database_targets")
    .select("id, password_enc")
    .eq("agent_id", agentId)
    .eq("enabled", true);
  if (error || !data) return out;

  for (const row of data as { id: string; password_enc: string }[]) {
    const password = openSecret(row.password_enc);
    if (password !== null) out.set(row.id, password);
  }
  return out;
}
