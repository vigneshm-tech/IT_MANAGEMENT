"use server";

import { revalidatePath } from "next/cache";
import { clearCache } from "@/lib/cache/ttl";
import { isSupabaseConfigured } from "@/lib/config";
import { EMAIL_PATTERN, type FormState } from "@/lib/forms";
import { requireUser } from "@/lib/auth";
import { isAssignableRole, roleOf } from "@/lib/roles";
import {
  formatClock,
  isAllDayWindow,
  taskWindowSettings,
  type TaskWindowSettings,
} from "@/lib/task-window";
import { canManageDirectory } from "@/lib/roles/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createDemoUser,
  demoEmailTaken,
  demoEmployeeIdTaken,
  findDemoDirectoryUser,
  removeDemoUser,
  setDemoUserStatus,
  updateDemoUser,
} from "@/lib/users/store";
import {
  addDemoGroupMember,
  listDemoGroups,
  setDemoGroupMembership,
} from "@/lib/users/groups-store";

const USERS_PATH = "/modules/users";

function failure(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const message = raw
    .replace(/^.*?ERROR:\s*/i, "")
    .replace(/\s+DETAIL:.*$/is, "")
    .trim();
  return message || fallback;
}

/**
 * Add an employee: Supabase auth user + identity + profile, then the access
 * group membership. The group is required, so every new account lands in one.
 */
export async function createUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  if (!canManageDirectory(user.role)) {
    return { error: "You cannot add accounts." };
  }

  const fullName = String(formData.get("fullName") ?? "").trim();
  const employeeId = String(formData.get("employeeId") ?? "").trim();
  const designation = String(formData.get("designation") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = String(formData.get("role") ?? "");
  const groupId = String(formData.get("groupId") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const taskWindowStart = String(formData.get("taskWindowStart") ?? "").trim();
  const taskWindowEnd = String(formData.get("taskWindowEnd") ?? "").trim();
  const taskWindowAllDay = formData.get("taskWindowAllDay") === "on";

  if (fullName.length < 2) {
    return { error: "Enter the employee name." };
  }
  if (employeeId.length < 2) {
    return { error: "Enter the employee ID." };
  }
  if (designation.length < 2) {
    return { error: "Enter the employee designation." };
  }
  if (!EMAIL_PATTERN.test(email)) {
    return { error: "Enter a valid work email address." };
  }
  if (!isAssignableRole(role)) {
    return { error: "Choose an access level for this account." };
  }
  if (!groupId) {
    return { error: "Choose an access group." };
  }
  if (password.length < 8) {
    return { error: "The temporary password needs at least 8 characters." };
  }

  // The window decides when the Tasks module is open for this person, so it is
  // stored whatever their access level can see today — a role that gains Tasks
  // later inherits the window that was already agreed. "24 hours" is the
  // all-day window (00:00 → 23:59), not "no window", which would mean office
  // hours instead.
  let window: TaskWindowSettings | null = null;
  if (taskWindowAllDay) {
    window = { startMinute: 0, endMinute: 23 * 60 + 59 };
  } else if (taskWindowStart || taskWindowEnd) {
    window = taskWindowSettings(taskWindowStart, taskWindowEnd);
    if (!window) {
      return {
        error:
          "The task module window needs both times, and it must end after it starts — for example 09:00 to 18:00. Or tick 24 hours.",
      };
    }
  }

  const windowNote = window
    ? isAllDayWindow(window)
      ? " Task module open 24 hours."
      : ` Task module open ${formatClock(window.startMinute)}–${formatClock(window.endMinute)} IST.`
    : "";

  if (!isSupabaseConfigured) {
    if (demoEmailTaken(email)) {
      return { error: "An account already uses this email address." };
    }
    if (demoEmployeeIdTaken(employeeId)) {
      return { error: "An account already uses this employee ID." };
    }
    if (!listDemoGroups().some((group) => group.id === groupId)) {
      return { error: "That access group no longer exists." };
    }

    const created = createDemoUser({
      name: fullName,
      employeeId,
      email,
      title: designation,
      role,
      taskWindow: window,
    });
    addDemoGroupMember(groupId, created.id);
    clearCache("assignable-users");
    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
    revalidatePath("/modules/users/groups");
    return {
      ok: true,
      message: `${fullName} was added as ${roleOf(role).label}.${windowNote}`,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_create_user", {
      p_email: email,
      p_password: password,
      p_full_name: fullName,
      p_title: designation,
      p_role: role,
      p_employee_id: employeeId,
      p_task_window_start: window ? `${formatClock(window.startMinute)}:00` : null,
      p_task_window_end: window ? `${formatClock(window.endMinute)}:00` : null,
    });

    if (error) {
      console.error("[users] create failed", error);
      return { error: failure(error, "The account could not be created.") };
    }

    // The account exists from here on; a failed membership must not report the
    // whole add as lost, so it is logged and the account is reported as added.
    const createdId = typeof data === "string" ? data : "";
    if (createdId) {
      const membership = await supabase
        .from("user_group_members")
        .insert({ group_id: groupId, user_id: createdId });
      if (membership.error) {
        console.error("[users] group membership failed", membership.error);
      }
    }

    clearCache("assignable-users");
    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
    revalidatePath("/modules/users/groups");
    return {
      ok: true,
      message: `${fullName} was added as ${roleOf(role).label}.${windowNote}`,
    };
  } catch (error) {
    console.error("[users] create threw", error);
    return { error: failure(error, "The account could not be created.") };
  }
}

/**
 * Suspend, reactivate or delete an account. Wired to the row buttons, so the
 * failure message goes to the server log rather than the page.
 */
export async function updateUserAction(formData: FormData): Promise<void> {
  const user = await requireUser();

  if (!canManageDirectory(user.role)) {
    return;
  }

  const id = String(formData.get("id") ?? "");
  const value = String(formData.get("value") ?? "");
  if (!id || id === user.id) return;

  if (!isSupabaseConfigured) {
    if (value === "suspend" || value === "activate") {
      setDemoUserStatus(id, value === "suspend" ? "suspended" : "active");
    } else if (value === "delete") {
      removeDemoUser(id);
    } else {
      return;
    }
    clearCache("assignable-users");
    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
    return;
  }

  try {
    const supabase = await createSupabaseServerClient();

    if (value === "suspend" || value === "activate") {
      const { error } = await supabase.rpc("admin_set_user_status", {
        p_user: id,
        p_status: value === "suspend" ? "suspended" : "active",
      });
      if (error) console.error("[users] status change failed", error);
    } else if (value === "delete") {
      const { error } = await supabase.rpc("admin_delete_user", { p_user: id });
      if (error) console.error("[users] delete failed", error);
    } else {
      return;
    }

    clearCache("assignable-users");
    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
  } catch (error) {
    console.error("[users] update threw", error);
  }
}

/**
 * Edit an existing account.
 *
 * Every field the add form asks for can be corrected here except the email —
 * that is the identity the session is issued against, and changing it is a
 * re-invite, not an edit. The employee id, role, group and task window are
 * exactly what the add form writes, so a mis-typed account never has to be
 * deleted and recreated (which would strand every task pointing at its id).
 */
export async function saveUserAction(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();

  if (!canManageDirectory(user.role)) {
    return { error: "You cannot edit accounts." };
  }

  const id = String(formData.get("id") ?? "").trim();
  const fullName = String(formData.get("fullName") ?? "").trim();
  const employeeId = String(formData.get("employeeId") ?? "").trim();
  const designation = String(formData.get("designation") ?? "").trim();
  const role = String(formData.get("role") ?? "");
  const groupId = String(formData.get("groupId") ?? "").trim();
  const status = String(formData.get("status") ?? "active");
  const taskWindowStart = String(formData.get("taskWindowStart") ?? "").trim();
  const taskWindowEnd = String(formData.get("taskWindowEnd") ?? "").trim();
  const taskWindowAllDay = formData.get("taskWindowAllDay") === "on";

  if (!id) return { error: "That account no longer exists." };
  if (fullName.length < 2) return { error: "Enter the employee name." };
  if (employeeId.length < 2) return { error: "Enter the employee ID." };
  if (!isAssignableRole(role)) return { error: "Choose an access level for this account." };
  if (!groupId) return { error: "Choose an access group." };
  if (status !== "active" && status !== "suspended") {
    return { error: "Choose a status for this account." };
  }

  let window: TaskWindowSettings | null = null;
  if (taskWindowAllDay) {
    window = { startMinute: 0, endMinute: 23 * 60 + 59 };
  } else if (taskWindowStart || taskWindowEnd) {
    window = taskWindowSettings(taskWindowStart, taskWindowEnd);
    if (!window) {
      return {
        error:
          "The task module window needs both times, and it must end after it starts — for example 09:00 to 18:00. Or tick 24 hours.",
      };
    }
  }

  const windowNote = window
    ? isAllDayWindow(window)
      ? " Task module open 24 hours."
      : ` Task module open ${formatClock(window.startMinute)}–${formatClock(window.endMinute)} IST.`
    : "";

  if (!isSupabaseConfigured) {
    const existing = findDemoDirectoryUser(id);
    if (!existing) return { error: "That account no longer exists." };
    if (!listDemoGroups().some((group) => group.id === groupId)) {
      return { error: "That access group no longer exists." };
    }
    const clash = demoEmployeeIdTaken(employeeId);
    // The person's own row is not a clash with themselves.
    if (clash && existing.employeeId.trim().toUpperCase() !== employeeId.trim().toUpperCase()) {
      return { error: "An account already uses this employee ID." };
    }

    updateDemoUser(id, {
      name: fullName,
      employeeId,
      title: designation,
      role,
      taskWindow: window,
    });
    setDemoUserStatus(id, status === "suspended" ? "suspended" : "active");
    setDemoGroupMembership(id, groupId);
    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
    revalidatePath("/modules/users/groups");
    return {
      ok: true,
      message: `${fullName} was updated as ${roleOf(role).label}.${windowNote}`,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("admin_update_user", {
      p_user: id,
      p_full_name: fullName,
      p_title: designation,
      p_role: role,
      p_employee_id: employeeId,
      p_task_window_start: window ? `${formatClock(window.startMinute)}:00` : null,
      p_task_window_end: window ? `${formatClock(window.endMinute)}:00` : null,
      p_group_id: groupId,
    });

    if (error) {
      console.error("[users] edit failed", error);
      return { error: failure(error, "The account could not be updated.") };
    }

    // Status is its own guarded function; calling it after the edit keeps the
    // account consistent with the picker even when only the name changed.
    const statusResult = await supabase.rpc("admin_set_user_status", {
      p_user: id,
      p_status: status === "suspended" ? "suspended" : "active",
    });
    if (statusResult.error) {
      console.error("[users] status change failed", statusResult.error);
    }

    clearCache("assignable-users");
    revalidatePath(USERS_PATH);
    revalidatePath("/modules/users/groups");
    return {
      ok: true,
      message: `${fullName} was updated as ${roleOf(role).label}.${windowNote}`,
    };
  } catch (error) {
    console.error("[users] edit threw", error);
    return { error: failure(error, "The account could not be updated.") };
  }
}
