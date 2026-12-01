"use server";

import { revalidatePath } from "next/cache";
import { clearCache } from "@/lib/cache/ttl";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/access";
import type { FormState } from "@/lib/forms";
import {
  decidePatchSchedule,
  listAssignableUsers,
  listPatchSchedules,
  recordPatchScheduleFailure,
  savePatchSchedules,
  setPatchOutcome,
} from "@/lib/records/repository";
import {
  decisionError,
  decodeEndpoints,
  formatPlannedDate,
  isApprover,
  isPatchOutcome,
  outcomeError,
  parseHandlerRef,
  PATCH_OUTCOME_LABEL,
  schedulePlanError,
} from "@/lib/patching/plan";
import { listGroups } from "@/lib/users/repository";

export type ScheduleState = FormState & { scheduled?: number };

/**
 * What to tell the person when the save fails.
 *
 * A rule the database raises (42501, 22023) already reads as a sentence, so it is
 * shown as one. Anything else used to become "Please try again", which is advice
 * that cannot work and hides the reason: the first version of this shipped with a
 * duplicate-key error behind exactly that sentence, and it took a person saying
 * "still failing" twice to look. The database's own words are shown, trimmed,
 * with the code — an IT register is a diagnostic instrument, not a shop window.
 */
const RULE_CODES = new Set(["42501", "22023"]);

function saveFailure(error: unknown): string {
  const fallback = "The plan could not be saved. Please try again.";
  if (!error || typeof error !== "object") return fallback;

  const { code, message } = error as { code?: unknown; message?: unknown };
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return fallback;

  // PGRST202 is PostgREST saying the function it was asked for is not in its
  // schema cache: the portal is running code the database has not been told
  // about, or the other way round. Nobody at a desk can act on the full text, but
  // "try again" is wrong advice — trying again is exactly what will not help.
  if (code === "PGRST202") {
    return "The portal and the database are out of step — a deployment is probably in progress. Refresh in a minute; nothing was saved.";
  }

  if (typeof code === "string" && RULE_CODES.has(code)) return text;

  const trimmed = text.length > 240 ? `${text.slice(0, 237)}…` : text;
  return `The plan could not be saved. ${trimmed}${typeof code === "string" && code ? ` (${code})` : ""}`;
}

export async function schedulePatchPlansAction(
  _previous: ScheduleState,
  formData: FormData,
): Promise<ScheduleState> {
  const user = await requireUser();
  if (!can(user.role, "patching", "edit")) {
    return { error: "You don’t have permission to schedule patching." };
  }

  const endpoints = decodeEndpoints(String(formData.get("endpoints") ?? ""));
  const plannedDate = String(formData.get("plannedDate") ?? "").trim();
  // One field carries both kinds of handler: a person's id, or `group:<uuid>`.
  const handlerRef = parseHandlerRef(String(formData.get("handlerId") ?? ""));
  const approverIds = formData
    .getAll("approvers")
    .map((value) => String(value).trim())
    .filter(Boolean);
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);

  const error = schedulePlanError({
    endpoints,
    plannedDate,
    handlerId: handlerRef.id,
    approverIds,
  });
  if (error) return { error };

  const people = await listAssignableUsers();

  let handlerKind: "user" | "group" = handlerRef.kind;
  let handlerId = "";
  let handlerGroupId = "";
  let handlerName = "";

  if (handlerRef.kind === "group") {
    const { groups, error: groupError } = await listGroups();
    const group = groups.find((candidate) => candidate.id === handlerRef.id);
    if (!group) return { error: groupError ?? "Choose the group that handles the patching." };
    handlerGroupId = group.id;
    handlerName = group.name;
  } else {
    const handler = people.find((person) => person.id === handlerRef.id);
    if (!handler) return { error: "Select the IT member who handles the patching." };
    handlerKind = "user";
    handlerId = handler.id;
    handlerName = handler.name;
  }

  const approvers = [...new Set(approverIds)]
    .map((id) => people.find((person) => person.id === id))
    .filter((person): person is { id: string; name: string; role: string | null } => Boolean(person));
  if (approvers.length !== new Set(approverIds).size) {
    return { error: "Choose the approvers from the staff list." };
  }

  try {
    const saved = await savePatchSchedules(user, {
      endpoints,
      plannedDate,
      handlerKind,
      handlerId,
      handlerGroupId,
      handlerName,
      approvers: approvers.map((person) => ({ id: person.id, name: person.name })),
      note,
    });

    // The register, the Approvals inbox and the bell all read the cached list.
    clearCache("patch-schedules");
    revalidatePath("/modules/patching");
    revalidatePath("/modules/approvals");
    revalidatePath("/modules/dashboard");

    return {
      ok: true,
      scheduled: saved.length,
      message: `${saved.length} ${saved.length === 1 ? "endpoint" : "endpoints"} planned for ${formatPlannedDate(
        plannedDate,
      )}.`,
    };
  } catch (error) {
    console.error("[patching] schedule failed", error);
    await recordPatchScheduleFailure(user, error, {
      endpoints: endpoints.map((endpoint) => endpoint.id),
      plannedDate,
      handlerId,
      approverIds,
    });
    return { error: saveFailure(error) };
  }
}

/**
 * An approver's decision. The verification name is captured here — the report
 * prints it as "Verified by".
 */
export async function decidePatchPlanAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  const scheduleId = String(formData.get("scheduleId") ?? "").trim();
  const decision = String(formData.get("decision") ?? "").trim();
  const verificationId = String(formData.get("verificationPersonId") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);

  const error = decisionError({ decision, verificationName: verificationId });
  if (error) return { error };

  const plans = await listPatchSchedules();
  const plan = plans.find((item) => item.id === scheduleId);
  if (!plan) return { error: "That plan no longer exists." };
  if (!isApprover(plan.approvers, user.id)) {
    return { error: "Only the people named as approvers can decide this plan." };
  }

  let verificationName = "";
  if (decision === "approve") {
    const people = await listAssignableUsers();
    const verifier = people.find((person) => person.id === verificationId);
    if (!verifier) return { error: "Name the person who verified the patching." };
    verificationName = verifier.name;
  }

  const saved = await decidePatchSchedule({
    scheduleId,
    approverId: user.id,
    decision: decision === "approve" ? "approved" : "rejected",
    verificationName,
    note,
  });
  if (!saved) return { error: "The decision could not be saved. Please try again." };

  clearCache("patch-schedules");
  revalidatePath("/modules/patching");
  revalidatePath("/modules/approvals");
  revalidatePath("/modules/dashboard");
  return {
    ok: true,
    message:
      decision === "approve"
        ? `${plan.endpointName} approved.`
        : `${plan.endpointName} rejected.`,
  };
}

/**
 * Records what happened when the patching ran. Kept separate from the approval
 * decision: any IT role that can edit patching plans can record the result, and
 * the person's name is stored with it.
 */
export async function updatePatchOutcomeAction(
  scheduleId: string,
  outcome: string,
): Promise<FormState> {
  const user = await requireUser();
  if (!can(user.role, "patching", "edit")) {
    return { error: "You don’t have permission to record patching results." };
  }

  const value = outcome.trim();
  const error = outcomeError(value);
  if (error) return { error };
  if (value && !isPatchOutcome(value)) return { error: "Choose a patching result." };

  const id = scheduleId.trim();
  if (!id) return { error: "That plan no longer exists." };

  const plans = await listPatchSchedules();
  const plan = plans.find((item) => item.id === id);
  if (!plan) return { error: "That plan no longer exists." };

  const saved = await setPatchOutcome({
    scheduleId: id,
    outcome: isPatchOutcome(value) ? value : "pending",
    byName: user.name,
  });
  if (!saved) return { error: "The update status could not be saved. Please try again." };

  clearCache("patch-schedules");
  revalidatePath("/modules/patching");
  revalidatePath("/modules/approvals");
  revalidatePath("/modules/dashboard");

  const label = isPatchOutcome(value) ? PATCH_OUTCOME_LABEL[value] : "Not run";
  return { ok: true, message: `${plan.endpointName}: ${label.toLowerCase()}.` };
}
