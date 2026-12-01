import { ListChecks, Lock, Plus } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonClass } from "@/components/ui/button";
import { can } from "@/lib/access";
import { roleOf } from "@/lib/roles";
import type { TaskWindow } from "@/lib/task-window";
import type { SessionUser } from "@/lib/auth/token";
import type { TaskRecord } from "@/lib/tasks/repository";
import { TaskActions } from "@/components/modules/task-actions";
import { formatDayMonth } from "@/lib/format";

const COLUMNS: Column[] = [
  { key: "title", label: "Task" },
  { key: "id", label: "Ref", type: "mono", width: "96px" },
  { key: "clientName", label: "Client", type: "muted", width: "150px" },
  { key: "activityType", label: "Activity", type: "muted", width: "150px" },
  { key: "planStatus", label: "Planned", type: "muted", width: "105px" },
  { key: "priority", label: "Priority", type: "status", width: "110px" },
  { key: "assignee", label: "Assigned to", width: "190px" },
  { key: "due", label: "Due", type: "muted", width: "110px" },
  { key: "referenceTicketNo", label: "Ticket", type: "mono", width: "100px" },
  { key: "status", label: "Status", type: "status", align: "right", width: "120px" },
];

/** Off by default to keep the board readable; one click in Columns brings them back. */
const HIDDEN_BY_DEFAULT = ["activityType", "referenceTicketNo"];

type TaskViewId = "requested" | "mine" | "group";

const TASK_VIEWS: { id: TaskViewId; label: string }[] = [
  { id: "requested", label: "Requested Tasks" },
  { id: "mine", label: "Task Assigned To Me" },
  { id: "group", label: "Task Assigned To My Group" },
];

export function TasksView({
  user,
  tasks,
  view = "requested",
  taskWindow,
}: {
  user: SessionUser;
  tasks: TaskRecord[];
  /** Sub-module selected in the tab strip; unknown values fall back to the queue. */
  view?: string;
  /**
   * Resolved on the server, because it depends on the person's own enrolment
   * window as well as their role — the browser must never decide this.
   */
  taskWindow: TaskWindow;
}) {
  const window = taskWindow;
  const canEdit = can(user.role, "tasks", "edit");
  const canCreate = window.canCreate;

  const currentView: TaskViewId = TASK_VIEWS.some((tab) => tab.id === view)
    ? (view as TaskViewId)
    : "requested";

  // The window is the module's gate, not just the New-task button: outside it
  // the board is closed. The person can still be told exactly when it reopens,
  // so nobody is left guessing whether the portal is broken.
  if (!window.canCreate) {
    return (
      <div className="space-y-5">
        <PageHeader title="Task Management" />
        <div className="flex flex-col items-center gap-3 rounded-md border border-line bg-surface px-6 py-12 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-canvas text-muted">
            <Lock className="h-5 w-5" aria-hidden />
          </span>
          <h2 className="text-[15px] font-semibold text-navy">The task module is closed right now</h2>
          <p className="max-w-[46ch] text-[12.5px] leading-relaxed text-muted">{window.message}</p>
          <p className="text-[12px] text-navy-soft">
            Window {window.label} · reopens{" "}
            {new Intl.DateTimeFormat("en-GB", {
              timeZone: window.timeZone,
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }).format(new Date(window.opensAt))}{" "}
            ({window.timeZone === "Asia/Kolkata" ? "IST" : window.timeZone})
          </p>
        </div>
      </div>
    );
  }

  const roleGroup = roleOf(user.role).group;
  const mine = (task: TaskRecord) =>
    task.assigneeId ? task.assigneeId === user.id : task.assigneeRole === user.role;

  const visibleTasks =
    currentView === "mine"
      ? tasks.filter(mine)
      : currentView === "group"
        ? tasks.filter((task) => roleOf(task.assigneeRole).group === roleGroup)
        : tasks;

  const rows = visibleTasks.map((task) => ({
    id: task.id,
    cells: {
      title: task.title,
      id: task.id,
      clientName: task.clientName || "—",
      activityType: task.activityType || "—",
      planStatus: task.planStatus === "planned" ? "Planned" : "Unplanned",
      referenceTicketNo: task.referenceTicketNo || "—",
      priority: task.priority,
      assignee: task.assigneeName || roleOf(task.assigneeRole).label,
      due: task.dueDate ? formatDayMonth(task.dueDate) : "—",
      status: task.status,
    },
  }));

  // View · Change status · Edit · Update notes, per task.
  const rowExtras = Object.fromEntries(
    visibleTasks.map((task) => [
      task.id,
      <TaskActions
        key={task.id}
        taskId={task.id}
        canEdit={canEdit}
        canContribute={canEdit || task.assigneeRole === user.role || task.assigneeId === user.id}
      />,
    ]),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Task Management"
        actions={
          canCreate ? (
            <Link
              href="/modules/tasks/new"
              className={buttonClass({ variant: "primary", className: "gap-1.5" })}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              New task
            </Link>
          ) : (
            <button
              type="button"
              disabled
              title={window.message}
              className={buttonClass({ variant: "secondary", className: "opacity-55" })}
            >
              <Lock className="h-3.5 w-3.5" aria-hidden />
              New task
            </button>
          )
        }
      >
        <div
          role="group"
          aria-label="Task views"
          className="flex flex-wrap items-center gap-1"
        >
          {TASK_VIEWS.map((tab) => {
            const active = tab.id === currentView;
            const href =
              tab.id === "requested" ? "/modules/tasks" : `/modules/tasks?view=${tab.id}`;
            return (
              <Link
                key={tab.id}
                href={href}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={`-mb-px border-b-2 px-3 py-2.5 text-[12.5px] font-medium transition-colors ${
                  active
                    ? "border-gold text-navy"
                    : "border-transparent text-muted hover:text-navy"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      </PageHeader>

      <DataTable
        columns={COLUMNS}
        rows={rows}
        rowExtras={rowExtras}
        tableId={`tasks-${currentView}`}
        exportName={`tasktornado-tasks-${currentView}`}
        defaultHidden={HIDDEN_BY_DEFAULT}
        searchPlaceholder="Search tasks, people or references"
        emptyState={
          currentView === "mine" ? (
            <EmptyState icon={ListChecks} title="Nothing assigned to you" />
          ) : currentView === "group" ? (
            <EmptyState
              icon={ListChecks}
              title="Nothing assigned to your group"
            />
          ) : (
            <EmptyState
              icon={ListChecks}
              title="No tasks on the board"
              action={
                canCreate ? (
                  <Link
                    href="/modules/tasks/new"
                    className={buttonClass({ variant: "primary", size: "sm" })}
                  >
                    Create the first task
                  </Link>
                ) : undefined
              }
            />
          )
        }
      />
    </div>
  );
}
