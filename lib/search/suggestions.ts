import { visibleModules, visiblePageIds } from "@/lib/access";
import { subPagesFor } from "@/lib/roles/pages";
import type { RoleId } from "@/lib/roles";
import { listApplications, listDatabases, listMysqlInstances } from "@/lib/iis/repository";
import {
  listClients,
  listKbArticles,
  listTickets,
} from "@/lib/records/repository";
import { listTasks } from "@/lib/tasks/repository";

/**
 * What the header search box suggests while a person types.
 *
 * Two kinds of answer, in the order people want them: the *places* the portal
 * itself holds (a module, a page inside one) and the *records* inside those
 * places — a site, a database, a ticket, a task, a client, an article. Typing
 * "billing" should reach the billing database without the person remembering
 * whether it lives under IIS → Databases or somewhere else.
 *
 * Everything is filtered by what this role may open before the query is even
 * looked at. A suggestion is a link, and a link to a page the role cannot open
 * is a wrong answer dressed as a helpful one — so searches never leak the
 * existence of a module, a page, or a record behind one.
 *
 * Ranking is deliberately simple and readable: a prefix beats a word start,
 * which beats a word inside, which beats a match only in the subtitle. No
 * fuzzy scoring — "did you mean" noise is worse than no suggestion at all.
 */

export type SearchKind =
  | "module"
  | "page"
  | "application"
  | "database"
  | "mysql"
  | "ticket"
  | "task"
  | "client"
  | "article";

export type SearchHit = {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  kind: SearchKind;
  /** lucide glyph name for module hits; records use a kind badge instead. */
  icon?: string;
};

export type SearchGroup = {
  id: string;
  label: string;
  hits: SearchHit[];
};

/** How many rows of each kind the dropdown will show. */
const PER_GROUP = 5;
/** Below this many characters, only pages are searched — records cost reads. */
const RECORD_MIN_LENGTH = 2;

/**
 * 0 when there is no match. Higher is a better match.
 *
 * `haystack` is expected to be lower-cased by the caller.
 */
export function matchScore(haystack: string, needle: string): number {
  if (!needle) return 0;
  const index = haystack.indexOf(needle);
  if (index < 0) return 0;
  if (index === 0) return haystack.length === needle.length ? 100 : 80;
  // A word start: "db" should find "billing-db" as readily as "db-billing".
  const before = haystack[index - 1];
  if (before === " " || before === "-" || before === "_" || before === "." || before === "/") {
    return 60;
  }
  return 30;
}

/** Best score across the fields a person might type. */
function score(title: string, extras: string[], needle: string): number {
  let best = matchScore(title.toLowerCase(), needle);
  // A title match is always preferred over the same text buried in a subtitle.
  for (const extra of extras) {
    if (!extra) continue;
    best = Math.max(best, matchScore(extra.toLowerCase(), needle) * 0.8);
  }
  return best;
}

function top(hits: SearchHit[], needle: string, titleOf: (hit: SearchHit) => string, extrasOf: (hit: SearchHit) => string[]) {
  return hits
    .map((hit) => ({ hit, score: score(titleOf(hit), extrasOf(hit), needle) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || titleOf(a.hit).localeCompare(titleOf(b.hit)))
    .slice(0, PER_GROUP)
    .map((entry) => entry.hit);
}

/**
 * The answer for one keystroke.
 *
 * Never throws: a repository that is down gives a smaller answer, not a broken
 * header. The box is a convenience; the pages themselves are still reachable.
 */
export async function suggest(role: RoleId, rawQuery: string): Promise<SearchGroup[]> {
  const query = rawQuery.trim();
  if (!query) return [];
  const needle = query.toLowerCase();

  const modules = visibleModules(role);

  // ── Places ───────────────────────────────────────────────────────────────
  const moduleHits: SearchHit[] = modules.map((module) => ({
    id: `module-${module.id}`,
    title: module.title,
    subtitle: module.summary,
    href: module.href,
    kind: "module",
    icon: module.icon,
  }));

  const pageHits: SearchHit[] = modules.flatMap((module) => {
    const open = new Set(visiblePageIds(role, module.id));
    return subPagesFor(module.id)
      .filter((page) => open.has(page.id))
      .map((page) => ({
        id: `page-${module.id}-${page.id}`,
        title: page.label,
        subtitle: module.title,
        href: page.href,
        kind: "page" as const,
        icon: module.icon,
      }));
  });

  const groups: SearchGroup[] = [];
  const pages = top(
    [...moduleHits, ...pageHits],
    needle,
    (hit) => hit.title,
    (hit) => [hit.subtitle],
  );
  if (pages.length) groups.push({ id: "pages", label: "Pages", hits: pages });

  if (needle.length < RECORD_MIN_LENGTH) return groups;

  // ── Records, but only inside modules this role can open ──────────────────
  const canSee = (id: string) => modules.some((module) => module.id === id);
  const recordGroups: SearchGroup[] = [];

  if (canSee("iis")) {
    const [applications, databases, mysql] = await Promise.all([
      listApplications().catch(() => []),
      listDatabases().catch(() => []),
      listMysqlInstances().catch(() => []),
    ]);

    recordGroups.push({
      id: "applications",
      label: "IIS applications",
      hits: top(
        applications.map((app) => ({
          id: `app-${app.id}`,
          title: app.name,
          subtitle: `${app.server}${app.bindingHost ? ` · ${app.bindingHost}` : ""}`,
          href: `/modules/iis/applications/${app.id}`,
          kind: "application" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
    recordGroups.push({
      id: "databases",
      label: "Databases",
      hits: top(
        databases.map((db) => ({
          id: `db-${db.id}`,
          title: db.name,
          subtitle: `${db.server} · ${db.engine}`,
          href: "/modules/iis/databases",
          kind: "database" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
    recordGroups.push({
      id: "mysql",
      label: "MySQL",
      hits: top(
        mysql.map((instance) => ({
          id: `mysql-${instance.id}`,
          title: instance.name,
          subtitle: `${instance.host}:${instance.port}`,
          href: "/modules/iis/mysql",
          kind: "mysql" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
  }

  if (canSee("tickets")) {
    const tickets = await listTickets().catch(() => []);
    recordGroups.push({
      id: "tickets",
      label: "Tickets",
      hits: top(
        tickets.map((ticket) => ({
          id: `ticket-${ticket.id}`,
          title: ticket.subject,
          subtitle: [ticket.clientName || ticket.requesterName, ticket.queueName, ticket.state]
            .filter(Boolean)
            .join(" · "),
          href: `/modules/tickets/${ticket.id}`,
          kind: "ticket" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
  }

  if (canSee("tasks")) {
    const tasks = await listTasks().catch(() => []);
    recordGroups.push({
      id: "tasks",
      label: "Tasks",
      hits: top(
        tasks.map((task) => ({
          id: `task-${task.id}`,
          title: task.title,
          subtitle: [task.assigneeName, task.status].filter(Boolean).join(" · "),
          href: `/modules/tasks/${task.id}`,
          kind: "task" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
  }

  if (canSee("clients")) {
    const clients = await listClients().catch(() => []);
    recordGroups.push({
      id: "clients",
      label: "Clients",
      hits: top(
        clients.map((client) => ({
          id: `client-${client.id}`,
          title: client.name,
          subtitle: [client.code, client.industry].filter(Boolean).join(" · "),
          href: "/modules/clients",
          kind: "client" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
  }

  const kbVisible = canSee("kb") || canSee("tickets");
  if (kbVisible) {
    const kbBase = canSee("kb") ? "/modules/kb" : "/modules/tickets/kb";
    const articles = await listKbArticles().catch(() => []);
    recordGroups.push({
      id: "articles",
      label: "Knowledge base",
      hits: top(
        articles.map((article) => ({
          id: `article-${article.id}`,
          title: article.title,
          subtitle: [article.categoryName, article.summary].filter(Boolean).join(" · "),
          href: `${kbBase}/${article.id}`,
          kind: "article" as const,
        })),
        needle,
        (hit) => hit.title,
        (hit) => [hit.subtitle],
      ),
    });
  }

  for (const group of recordGroups) {
    if (group.hits.length) groups.push(group);
  }

  return groups;
}
