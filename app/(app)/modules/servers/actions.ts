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
  DEFAULT_PORTS,
  deleteDatabaseTarget,
  parseDatabases,
  saveDatabaseTarget,
  setDatabaseTargetEnabled,
  type TargetEngine,
  type TargetInput,
} from "@/lib/agents/database-targets";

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
/*  Database connections for billing                                          */
/* -------------------------------------------------------------------------- */

export type TargetFormState = { ok?: boolean; error?: string };

/**
 * Add or edit one connection.
 *
 * Returns its own error instead of throwing so the dialog can show "that agent
 * already has a connection with this name" without losing what was typed.
 */
export async function saveDatabaseTargetAction(
  _previous: TargetFormState,
  formData: FormData,
): Promise<TargetFormState> {
  const user = await agentEditor();
  if (!user) return { error: "Only the IT manager and the super admin may change database credentials." };

  const agentId = agentIdFrom(formData);
  if (!agentId) return { error: "Choose the agent that will read this database." };

  const id = String(formData.get("targetId") ?? "").trim() || undefined;
  const engine: TargetEngine = String(formData.get("engine") ?? "") === "mysql" ? "mysql" : "sqlserver";
  const rawPort = Number(String(formData.get("port") ?? "").trim());
  const lookback = Number(String(formData.get("lookbackDays") ?? "").trim());

  const input: TargetInput = {
    name: String(formData.get("name") ?? ""),
    engine,
    host: String(formData.get("host") ?? ""),
    port: Number.isFinite(rawPort) && rawPort > 0 ? Math.round(rawPort) : DEFAULT_PORTS[engine],
    username: String(formData.get("username") ?? ""),
    password: String(formData.get("password") ?? "") || undefined,
    databases: parseDatabases(String(formData.get("databases") ?? "")),
    lookbackDays: Number.isFinite(lookback) && lookback > 0 ? Math.round(lookback) : 7,
    saleTable: String(formData.get("saleTable") ?? "").trim(),
    storeTable: String(formData.get("storeTable") ?? "").trim(),
    storeCol: String(formData.get("storeCol") ?? "").trim(),
    billDateCol: String(formData.get("billDateCol") ?? "").trim(),
    billTimeCol: String(formData.get("billTimeCol") ?? "").trim(),
  };

  const saved = await saveDatabaseTarget(agentId, input, id);
  if (!saved.ok) return { error: saved.error };

  revalidatePath("/modules/servers");
  return { ok: true };
}

export async function deleteDatabaseTargetAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = String(formData.get("targetId") ?? "").trim();
  if (!id) return;

  await deleteDatabaseTarget(id);
  revalidatePath("/modules/servers");
}

export async function toggleDatabaseTargetAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = String(formData.get("targetId") ?? "").trim();
  if (!id) return;

  await setDatabaseTargetEnabled(id, String(formData.get("enabled") ?? "") === "true");
  revalidatePath("/modules/servers");
}

/** How often the portal wants the snapshot posted — not the check-in cadence. */
export async function setBillingIntervalAction(formData: FormData): Promise<void> {
  const user = await agentEditor();
  if (!user) return;
  const id = agentIdFrom(formData);
  if (!id) return;

  await setAgentSettings(id, {
    billingIntervalSeconds: Number(formData.get("billingIntervalSeconds") ?? 0),
  });
  revalidatePath("/modules/servers");
}
