/**
 * Patching plans are endpoint-first: a server is scheduled for a date, an IT
 * member handles it, and a list of approvers each record a decision — with the
 * person who verified the patching collected at that moment.
 *
 * Everything here is pure so the page, the actions, the report and the tests
 * agree on the same rules.
 */

export type PatchHandlerKind = "user" | "group";

/** The picker's prefix for a group, so one hidden field carries both kinds. */
export const HANDLER_GROUP_PREFIX = "group:";

/** Reads what the picker posted: a person's id, or `group:<uuid>`. */
export function parseHandlerRef(value: string): { kind: PatchHandlerKind; id: string } {
  const trimmed = value.trim();
  if (trimmed.startsWith(HANDLER_GROUP_PREFIX)) {
    return { kind: "group", id: trimmed.slice(HANDLER_GROUP_PREFIX.length) };
  }
  return { kind: "user", id: trimmed };
}

/** How the plan names its handler: "L2 Support" or "Nagaraj G", never "L2 Support (group)". */
export function handlerLabel(plan: Pick<PatchScheduleRecord, "handlerName">): string {
  return plan.handlerName.trim();
}

export const PATCH_ENDPOINTS_MAX = 25;
export const PATCH_APPROVERS_MAX = 10;

export type PatchDecision = "pending" | "approved" | "rejected";
export type PatchPlanStatus = "pending" | "approved" | "rejected";

export const PATCH_STATUS_LABEL: Record<PatchPlanStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

/**
 * What the engineer records once the patching has run. It is independent of the
 * approval: a plan can be approved and still fail on the server.
 */
export type PatchOutcome = "pending" | "success" | "failed" | "partial";

export const PATCH_OUTCOMES: PatchOutcome[] = ["pending", "success", "failed", "partial"];

export const PATCH_OUTCOME_LABEL: Record<PatchOutcome, string> = {
  pending: "Not run",
  success: "Success",
  failed: "Failed",
  partial: "Partial update",
};

/** StatusPill tones, kept here so the table and the report colour it alike. */
export const PATCH_OUTCOME_TONE: Record<PatchOutcome, "positive" | "danger" | "pending" | "neutral"> =
  {
    pending: "neutral",
    success: "positive",
    failed: "danger",
    partial: "pending",
  };

export function isPatchOutcome(value: string): value is PatchOutcome {
  return (PATCH_OUTCOMES as string[]).includes(value);
}

/** Empty is allowed — it means "back to not run". */
export function outcomeError(value: string): string | null {
  if (value === "") return null;
  if (!isPatchOutcome(value)) return "Choose success, failed or partial update.";
  return null;
}

export type PatchApprover = {
  approverId: string;
  approverName: string;
  status: PatchDecision;
  /** Person who verified the patching — captured when the approval is made. */
  verificationName: string;
  note: string;
  decidedAt: string | null;
};

export type PatchScheduleRecord = {
  id: string;
  endpointId: string;
  endpointName: string;
  /** Counts as Action1 reported them when the plan was written. */
  missingCount: number;
  otherCount: number;
  /** `YYYY-MM-DD`, the day the patching is planned for. */
  plannedDate: string;
  /**
   * Who handles it: a person, or a group from Users & Groups. Naming an
   * individual means the plan is nobody's the moment they are on leave, so a
   * group is a first-class handler — and its membership is read when the
   * question is asked rather than copied onto the plan.
   */
  handlerKind: PatchHandlerKind;
  handlerId: string;
  handlerGroupId: string;
  handlerName: string;
  approvers: PatchApprover[];
  /** Result of the patching run, recorded from the register or the report. */
  outcome: PatchOutcome;
  /** Who recorded the result, and when — printed under the status. */
  outcomeByName: string;
  outcomeAt: string | null;
  note: string;
  createdByName: string;
  /** Who scheduled it — `null` on rows written before the id was mapped. */
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One line of the endpoint checkbox selection posted by the page. */
export type SelectedEndpoint = {
  id: string;
  name: string;
  missing: number;
  other: number;
};

/** The overall verdict: one rejection sinks it, approval needs every approver. */
export function planStatus(approvers: PatchApprover[]): PatchPlanStatus {
  if (approvers.some((approver) => approver.status === "rejected")) return "rejected";
  if (approvers.length > 0 && approvers.every((approver) => approver.status === "approved")) {
    return "approved";
  }
  return "pending";
}

function names(list: PatchApprover[]): string {
  return list.map((approver) => approver.approverName).filter(Boolean).join(", ");
}

/** Who signed off — the report's "Approved provided by". */
export function approvedByName(approvers: PatchApprover[]): string {
  return names(approvers.filter((approver) => approver.status === "approved")) || "—";
}

/** Who the plan is still waiting on. */
export function pendingApproverNames(approvers: PatchApprover[]): string {
  return names(approvers.filter((approver) => approver.status === "pending"));
}

/** Who rejected it, when someone did. */
export function rejectedByName(approvers: PatchApprover[]): string {
  return names(approvers.filter((approver) => approver.status === "rejected"));
}

/** The verification person(s) recorded at approval time. */
export function verificationNames(approvers: PatchApprover[]): string {
  const list = approvers
    .filter((approver) => approver.status === "approved")
    .map((approver) => approver.verificationName.trim())
    .filter(Boolean);
  // Two approvers often name the same verifier — print that person once.
  const unique = [...new Set(list)];
  return unique.length > 0 ? unique.join(", ") : "—";
}

/**
 * The patch inbox: plans that are still waiting for *this* person's decision.
 *
 * A plan someone else already rejected needs nothing from the remaining
 * approvers, so it drops out of the inbox even though their own decision is
 * still recorded as pending.
 */
export function pendingForApprover(
  schedules: PatchScheduleRecord[],
  userId: string,
): PatchScheduleRecord[] {
  if (!userId) return [];
  return schedules
    .filter(
      (plan) =>
        myDecision(plan.approvers, userId) === "pending" && planStatus(plan.approvers) !== "rejected",
    )
    .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate));
}

export function isApprover(approvers: PatchApprover[], userId: string): boolean {
  return approvers.some((approver) => approver.approverId === userId);
}

export function myDecision(approvers: PatchApprover[], userId: string): PatchDecision | null {
  return approvers.find((approver) => approver.approverId === userId)?.status ?? null;
}

/* -------------------------------------------------------------------------- */
/*  Dates                                                                     */
/* -------------------------------------------------------------------------- */

/** Today in the operator's timezone (IST), as `YYYY-MM-DD`. */
export function todayInIndia(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * The register's date range filter: both ends are optional, so an empty "to"
 * means "everything from this date on". Rows without a planned date never
 * match a range — they have not been scheduled yet.
 */
export function withinPlannedRange(plannedDate: string, from: string, to: string): boolean {
  if (!from && !to) return true;
  const date = plannedDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}

export function plannedRangeError(from: string, to: string): string | null {
  if (from && to && from > to) return "The “from” date is after the “to” date.";
  return null;
}

export function plannedRangeLabel(from: string, to: string): string {
  if (!from && !to) return "All dates";
  if (from && to) return `${formatPlannedDate(from)} – ${formatPlannedDate(to)}`;
  if (from) return `From ${formatPlannedDate(from)}`;
  return `Until ${formatPlannedDate(to)}`;
}

/**
 * The planned date may be in the past on purpose: patching that was carried out
 * before the register existed still has to be recorded, and a plan written up
 * the morning after the window is a normal week, not an error. What is not
 * allowed is a date that does not exist — "2026-02-30" reaches PostgreSQL as a
 * cast failure with no useful wording, so it is caught here instead.
 */
export function plannedDateError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Choose the date the patching is planned for.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return "Use a calendar date (YYYY-MM-DD).";

  const [year, month, day] = trimmed.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return `${trimmed} is not a date that exists.`;
  }

  return null;
}

/** "19 Nov 2026" — the register and the report speak the same wording. */
export function formatPlannedDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/* -------------------------------------------------------------------------- */
/*  Selection posted by the page                                              */
/* -------------------------------------------------------------------------- */

export function encodeEndpoints(list: SelectedEndpoint[]): string {
  return JSON.stringify(list);
}

/** Reads the hidden field back; anything malformed simply selects nothing. */
export function decodeEndpoints(raw: string): SelectedEndpoint[] {
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        const row = (item ?? {}) as Record<string, unknown>;
        const number = (value: unknown) => (typeof value === "number" && value >= 0 ? Math.floor(value) : 0);
        return {
          id: String(row.id ?? "").trim(),
          name: String(row.name ?? "").trim(),
          missing: number(row.missing),
          other: number(row.other),
        };
      })
      .filter((row) => row.id !== "" && row.name !== "")
      .slice(0, PATCH_ENDPOINTS_MAX);
  } catch {
    return [];
  }
}

export function schedulePlanError(input: {
  endpoints: SelectedEndpoint[];
  plannedDate: string;
  handlerId: string;
  approverIds: string[];
}): string | null {
  if (input.endpoints.length === 0) return "Select at least one endpoint.";
  if (input.endpoints.length > PATCH_ENDPOINTS_MAX) {
    return `Schedule at most ${PATCH_ENDPOINTS_MAX} endpoints at a time.`;
  }
  const dateError = plannedDateError(input.plannedDate);
  if (dateError) return dateError;
  if (!input.handlerId) return "Select the IT member or group who handles the patching.";
  const unique = new Set(input.approverIds.filter(Boolean));
  if (unique.size === 0) return "Select at least one approver.";
  if (unique.size > PATCH_APPROVERS_MAX) {
    return `Choose at most ${PATCH_APPROVERS_MAX} approvers.`;
  }
  return null;
}

export function decisionError(input: {
  decision: string;
  verificationName: string;
}): string | null {
  if (input.decision !== "approve" && input.decision !== "reject") {
    return "Choose approve or reject.";
  }
  if (input.decision === "approve" && !input.verificationName.trim()) {
    return "Name the person who verified the patching.";
  }
  return null;
}
