"use client";

import Link from "next/link";
import clsx from "clsx";
import { Check, ChevronDown } from "lucide-react";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import type { RoleOption } from "@/lib/roles/types";
import type { UserGroup } from "@/lib/users/groups";
import type { DirectoryUser } from "@/lib/users/repository";
import { formatClock, isAllDayWindow } from "@/lib/task-window";
import {
  createUserAction,
  saveUserAction,
} from "@/app/(app)/modules/users/actions";

const inputClass =
  "h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-[13px] text-navy outline-none transition-colors placeholder:text-muted focus:border-navy focus:ring-2 focus:ring-navy/10";

/**
 * `plain` keeps the caption outside a `<label>` — used for the group picker,
 * whose trigger is a button with its own accessible name.
 */
function Field({
  label,
  required,
  hint,
  plain,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  plain?: boolean;
  children: React.ReactNode;
}) {
  const Wrapper = plain ? "div" : "label";

  return (
    <Wrapper className="block">
      <span className="mb-1 block text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-muted">{hint}</span>}
    </Wrapper>
  );
}

/**
 * Searchable group picker. The chosen id is submitted through a hidden input,
 * so the form stays a plain server action.
 */
function GroupPicker({
  groups,
  defaultValue = "",
}: {
  groups: Pick<UserGroup, "id" | "name">[];
  /** The group the account is in today, for an edit. */
  defaultValue?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [value, setValue] = useState(defaultValue);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return groups;
    return groups.filter((group) => group.name.toLowerCase().includes(needle));
  }, [groups, query]);

  const selected = groups.find((group) => group.id === value) ?? null;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  function choose(id: string) {
    setValue(id);
    setOpen(false);
    setQuery("");
    setActive(0);
  }

  return (
    <div className="relative" ref={wrapRef}>
      <input type="hidden" name="groupId" value={value} />

      <button
        type="button"
        aria-label="Access group"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-line-strong bg-surface px-2.5 text-left text-[13px] text-navy outline-none transition-colors hover:bg-[#f7f9fc] focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-navy/10"
      >
        <span className={selected ? "truncate" : "truncate text-muted"}>
          {selected ? selected.name : groups.length === 0 ? "No groups available" : "Select a group"}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
      </button>

      {open && groups.length > 0 && (
        <div className="absolute z-30 mt-1 w-full rounded-md border border-line-strong bg-surface shadow-[0_10px_26px_rgba(23,44,82,0.12)]">
          <div className="border-b border-line p-1.5">
            <input
              autoFocus
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpen(false);
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActive((current) => Math.min(current + 1, matches.length - 1));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((current) => Math.max(current - 1, 0));
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const pick = matches[active];
                  if (pick) choose(pick.id);
                }
              }}
              placeholder="Search groups"
              aria-label="Search groups"
              className="h-8 w-full rounded border border-transparent bg-canvas px-2 text-[12.5px] text-navy outline-none placeholder:text-muted focus:border-line-strong"
            />
          </div>

          <ul role="listbox" aria-label="Groups" className="max-h-56 overflow-y-auto py-1">
            {matches.length === 0 && (
              <li className="px-3 py-2 text-[12px] text-muted">No group matches “{query}”.</li>
            )}
            {matches.map((group, index) => (
              <li key={group.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={group.id === value}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(group.id)}
                  className={
                    index === active
                      ? "flex w-full items-center justify-between gap-2 bg-[#eef2f8] px-3 py-2 text-left text-[12.5px] text-navy"
                      : "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] text-body hover:bg-[#f4f7fc]"
                  }
                >
                  <span className="truncate">{group.name}</span>
                  {group.id === value && <Check className="h-3.5 w-3.5 text-navy" aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The add / edit panel.
 *
 * One form for both because they are the same questions about the same person;
 * only the email is fixed once the account exists, since that is the identity
 * the session is issued against. Editing exists so a typo never forces anybody
 * to delete an account and re-create it — every task, ticket and audit row
 * points at the id that would be lost.
 *
 * The task module window is always asked for, in the two answers people give:
 * a from/to pair, or the 24-hours box that disables the pair.
 */
export function UserForm({
  groups,
  roles,
  taskRoles,
  user,
  defaultGroupId = "",
  onClose,
}: {
  groups: Pick<UserGroup, "id" | "name">[];
  /** Every role a person may be given, including ones this workspace defined. */
  roles: RoleOption[];
  /** The access levels whose role can open Tasks. */
  taskRoles: string[];
  /** Present when editing an existing account. */
  user?: DirectoryUser;
  defaultGroupId?: string;
  onClose: () => void;
}) {
  const editing = Boolean(user);
  const [state, formAction, pending] = useActionState(
    editing ? saveUserAction : createUserAction,
    {},
  );
  const [role, setRole] = useState(user?.role ?? "");
  const tasksAllowed = taskRoles.includes(role);
  // 24 hours is a checkbox, not two magic times: ticking it disables the pair
  // and the action stores the all-day window the guard understands.
  const [allDay, setAllDay] = useState(isAllDayWindow(user?.taskWindow ?? null));
  const [from, setFrom] = useState(
    user?.taskWindow && !isAllDayWindow(user.taskWindow)
      ? formatClock(user.taskWindow.startMinute)
      : "",
  );
  const [to, setTo] = useState(
    user?.taskWindow && !isAllDayWindow(user.taskWindow)
      ? formatClock(user.taskWindow.endMinute)
      : "",
  );

  useEffect(() => {
    if (state.ok) onClose();
  }, [state.ok, onClose]);

  return (
    <form action={formAction} className="border border-line bg-surface">
      {user && <input type="hidden" name="id" value={user.id} />}

      <div className="grid grid-cols-1 gap-x-4 gap-y-3 px-4 py-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Employee name" required>
          <input
            name="fullName"
            required
            autoComplete="name"
            defaultValue={user?.name ?? ""}
            placeholder="Priya Raman"
            className={inputClass}
          />
        </Field>

        <Field label="Employee ID" required>
          <input
            name="employeeId"
            required
            defaultValue={user?.employeeId ?? ""}
            placeholder="EMP-1042"
            className={inputClass}
          />
        </Field>

        <Field label="Employee designation" required>
          <input
            name="designation"
            required
            defaultValue={user?.title ?? ""}
            placeholder="IT Support Engineer"
            className={inputClass}
          />
        </Field>

        {editing ? (
          <Field label="Work email" hint="Fixed — it is the sign-in identity." plain>
            <p className="flex h-9 items-center rounded-md border border-line bg-canvas px-2.5 text-[13px] text-muted">
              {user?.email}
            </p>
          </Field>
        ) : (
          <Field label="Work email" required>
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="priya.raman@company.com"
              className={inputClass}
            />
          </Field>
        )}

        <Field label="Access level" required>
          <select
            name="role"
            required
            value={role}
            onChange={(event) => setRole(event.target.value)}
            className={inputClass}
          >
            <option value="" disabled>
              Select an access level
            </option>
            {roles.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Access group" required plain>
          <GroupPicker groups={groups} defaultValue={defaultGroupId} />
          {groups.length === 0 && (
            <span className="mt-1 block text-[11px] text-muted">
              No groups yet — create one in{" "}
              <Link href="/modules/users/groups" className="font-medium text-navy hover:underline">
                Manage Groups
              </Link>
              .
            </span>
          )}
        </Field>

        <div className="rounded-md border border-line bg-canvas px-3 py-2.5 sm:col-span-2 lg:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <span className="block text-[10.5px] font-medium uppercase tracking-[0.09em] text-muted">
              Task module window
            </span>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-navy-soft">
              <input
                type="checkbox"
                name="taskWindowAllDay"
                checked={allDay}
                onChange={(event) => setAllDay(event.target.checked)}
                className="h-3.5 w-3.5 accent-[#172c52]"
              />
              24 hours — never closes
            </label>
          </div>

          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="w-[124px]">
              <Field label="From" plain>
                <input
                  name="taskWindowStart"
                  type="time"
                  step={60}
                  disabled={allDay}
                  value={from}
                  onChange={(event) => setFrom(event.target.value)}
                  aria-label="Task window from"
                  className={clsx(inputClass, allDay && "opacity-55")}
                />
              </Field>
            </div>
            <span className="pb-2 text-[12px] text-muted">to</span>
            <div className="w-[124px]">
              <Field label="To" plain>
                <input
                  name="taskWindowEnd"
                  type="time"
                  step={60}
                  disabled={allDay}
                  value={to}
                  onChange={(event) => setTo(event.target.value)}
                  aria-label="Task window to"
                  className={clsx(inputClass, allDay && "opacity-55")}
                />
              </Field>
            </div>
          </div>

          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            {allDay
              ? "The Tasks module stays open for this person all day."
              : "The Tasks module is open for this person only between these times — outside them it is closed."}
            {!tasksAllowed &&
              " This access level cannot open Tasks today; the window is kept and applies if it is given Tasks later."}
          </p>
        </div>

        {editing ? (
          <Field label="Status" required>
            <select name="status" defaultValue={user?.status === "suspended" ? "suspended" : "active"} className={inputClass}>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </Field>
        ) : (
          <Field label="Temporary password" required hint="At least 8 characters.">
            <input
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="••••••••"
              className={inputClass}
            />
          </Field>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <button type="submit" disabled={pending} className={buttonClass({ size: "sm" })}>
          {pending ? (editing ? "Saving…" : "Adding…") : editing ? "Save changes" : "Add user"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className={buttonClass({ variant: "ghost", size: "sm" })}
        >
          Cancel
        </button>
        {state.error && <span className="text-[12px] text-danger">{state.error}</span>}
        {state.ok && state.message && (
          <span className="text-[12px] text-success">{state.message}</span>
        )}
      </div>
    </form>
  );
}
