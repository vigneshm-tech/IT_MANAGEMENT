"use server";

import { revalidatePath } from "next/cache";
import { can } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { clearCache } from "@/lib/cache/ttl";
import { runSync } from "@/lib/servers/inventory";
import {
  removeAgent,
  requestAgentRun,
  setAgentSettings,
} from "@/lib/agents/store";
import {
  deleteDatabaseTarget,
  parseDatabases,
  saveDatabaseTarget,
  setDatabaseTargetEnabled,
  type TargetEngine,
  type TargetInput,
} from "@/lib/agents/database-targets";
import { DEFAULT_PORTS } from "@/lib/agents/database-target-types";

/**
 * Sync now.
 *
 * The Servers page reads a stored snapshot, so this is the only path that talks
 * to Action1 while somebody is watching. It writes the snapshot, drops the
 * per-instance copies of everything derived from it, and revalidates the pages
 * that show endpoints — so the next render everywhere is the new list.
 *
 * Failures are not thrown: the snapshot keeps its last good contents and records
 * why the attempt failed, which the page then shows. Losing a page because
 * Action1 had a bad minute would be a worse answer than a one-day-old list.
 */
export async function syncServersAction(): Promise<void> {
  const user = await requireUser();
  if (!can(user.role, "servers", "edit")) return;

  try {
    await runSync(user.id, "manual");
  } catch (cause) {
    console.error("[servers] manual sync failed", cause);
  }

  clearCache("action1-inventory");
  revalidatePath("/modules/servers");
  revalidatePath("/modules/servers/[id]", "page");
  revalidatePath("/modules/patching");
  revalidatePath("/modules/dashboard");
  revalidatePath("/modules/tasks");
  revalidatePath("/modules/iis");
}

/** Kept for callers that only need to drop the cached copies. */
export async function refreshServersAction(): Promise<void> {
  await requireUser();
  clearCache("action1-");
  revalidatePath("/modules/servers");
}

/* -------------------------------------------------------------------------- */
/*  Server agents                                                             */
/* -------------------------------------------------------------------------- */

/**
 * What an agent is told to do is decided here, not in a file on the box.
 *
 * Everything below is guarded by `admin` on Servers — the same pair of people
 * whose keys may carry `agents:write`, so no key can widen its own schedule and
 * no engineer can silently stop a collection.
 */
async function agentEditor() {
  const user = await requireUser();
  return can(user.role, "servers", "admin") ? user : null;
}

function agentIdFrom(formData: FormData): string {
  return String(formData.get("agentId") ?? "").trim();
}

export async function setAgentIntervalAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  const result = await setAgentSettings(id, {
    intervalSeconds: Number(formData.get("intervalSeconds") ?? 0),
  });
  if (!result.ok && result.error) console.error("[agents] interval", result.error);

  revalidatePath("/modules/servers");
}

export async function setAgentWindowAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  const start = String(formData.get("windowStart") ?? "").trim();
  const end = String(formData.get("windowEnd") ?? "").trim();
  const result = await setAgentSettings(id, {
    window: { start: start || null, end: end || null },
  });
  if (!result.ok && result.error) console.error("[agents] window", result.error);

  revalidatePath("/modules/servers");
}

export async function setAgentEnabledAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  await setAgentSettings(id, { enabled: String(formData.get("enabled") ?? "") === "true" });
  revalidatePath("/modules/servers");
}

/** The next poll collects; the agent clears the request itself. */
export async function runAgentNowAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  await requestAgentRun(id);
  revalidatePath("/modules/servers");
}

export async function removeAgentAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  await removeAgent(id);
  revalidatePath("/modules/servers");
}

/* -------------------------------------------------------------------------- */
/*  Database connections                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The connections an agent collects from, edited here and nowhere else.
 *
 * They live in the portal on purpose: the passwords are sealed with
 * `AGENT_SECRET_KEY` and handed to the box on check-in, so a box that is
 * reimaged comes back with its connections already in place, and a password
 * rotation is one edit rather than a visit to every server.
 */

function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function targetInput(formData: FormData): TargetInput {
  const engine: TargetEngine = text(formData, "engine") === "mysql" ? "mysql" : "sqlserver";
  const port = Number.parseInt(text(formData, "port"), 10);

  return {
    name: text(formData, "name"),
    engine,
    host: text(formData, "host"),
    port: Number.isFinite(port) && port > 0 ? port : DEFAULT_PORTS[engine],
    username: text(formData, "username"),
    password: String(formData.get("password") ?? ""),
    databases: parseDatabases(text(formData, "databases")),
    lookbackDays: Number.parseInt(text(formData, "lookbackDays"), 10) || 7,
    saleTable: text(formData, "saleTable"),
    storeTable: text(formData, "storeTable"),
    storeCol: text(formData, "storeCol"),
    billDateCol: text(formData, "billDateCol"),
    billTimeCol: text(formData, "billTimeCol"),
  };
}

export async function saveDatabaseTargetAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const agentId = agentIdFrom(formData);
  if (!agentId) return;

  const id = text(formData, "targetId") || undefined;
  const result = await saveDatabaseTarget(agentId, targetInput(formData), id);
  if (!result.ok) {
    // The dialog shows the last error the agent row carries; a rejected secret
    // (missing AGENT_SECRET_KEY) is the one an operator can act on.
    console.error("[agents] database connection", result.error);
  }

  revalidatePath("/modules/servers");
}

export async function setDatabaseTargetEnabledAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const targetId = text(formData, "targetId");
  if (!targetId) return;

  await setDatabaseTargetEnabled(targetId, text(formData, "enabled") === "true");
  revalidatePath("/modules/servers");
}

export async function deleteDatabaseTargetAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const targetId = text(formData, "targetId");
  if (!targetId) return;

  await deleteDatabaseTarget(targetId);
  revalidatePath("/modules/servers");
}
