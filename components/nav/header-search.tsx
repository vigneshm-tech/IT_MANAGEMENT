"use client";

import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ModuleGlyph } from "@/components/module-glyph";
import type { NavGroup } from "@/components/nav/top-nav";

/**
 * The header search box.
 *
 * Sits in the middle of the header and answers as you type: first the places
 * the portal holds — a module, a page inside one — then the records inside
 * those places. Typing "billing" reaches the billing database without the
 * person having to remember that it lives under IIS → Databases.
 *
 * Suggestions come from `/api/search`, which filters by the signed-in role;
 * nothing the person cannot open is ever sent to the browser. When the query is
 * empty the box offers a short "jump to" list built from the same nav the
 * header was given, so ⌘K still works as a plain page switcher.
 *
 * On a narrow screen there is no room for a field in the header, so a button
 * opens the same search as a panel over the page — one list, two presentations.
 */

type Hit = {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  kind: string;
  icon?: string;
};

type Group = { id: string; label: string; hits: Hit[] };

const KIND_BADGE: Record<string, string> = {
  module: "Module",
  page: "Page",
  application: "Site",
  database: "DB",
  mysql: "MySQL",
  ticket: "Ticket",
  task: "Task",
  client: "Client",
  article: "KB",
};

export function HeaderSearch({ groups }: { groups: NavGroup[] }) {
  const router = useRouter();
  const desktopRef = useRef<HTMLDivElement>(null);
  const desktopInput = useRef<HTMLInputElement>(null);
  const mobileRef = useRef<HTMLDivElement>(null);
  const mobileInput = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [remote, setRemote] = useState<Group[]>([]);
  const [loading, setLoading] = useState(false);

  /** The list for an empty query: where people usually want to go. */
  const jumpTo = useMemo<Group[]>(() => {
    const pages: Hit[] = [
      {
        id: "all-modules",
        title: "All modules",
        subtitle: "Every workspace on one grid",
        href: "/modules",
        kind: "page",
        icon: "LayoutDashboard",
      },
      ...groups.flatMap((group) =>
        group.modules.map((module) => ({
          id: `module-${module.id}`,
          title: module.title,
          subtitle: group.label,
          href: module.href,
          kind: "module",
          icon: module.icon,
        })),
      ),
    ].slice(0, 8);

    return pages.length ? [{ id: "pages", label: "Jump to", hits: pages }] : [];
  }, [groups]);

  const shown = query.trim() ? remote : jumpTo;
  const flat = useMemo(() => shown.flatMap((group) => group.hits), [shown]);

  // Typeahead. A small debounce keeps one request per burst of typing, and the
  // abort keeps a slow answer for "bil" from overwriting the answer for "billing".
  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setRemote([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`, {
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as { data?: { groups?: Group[] } };
        setRemote(body.data?.groups ?? []);
      } catch (error) {
        if ((error as Error).name !== "AbortError") setRemote([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 160);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const closeAll = useCallback(() => {
    setOpen(false);
    setMobileOpen(false);
  }, []);

  const go = useCallback(
    (href: string) => {
      closeAll();
      setQuery("");
      router.push(href);
    },
    [closeAll, router],
  );

  // ⌘K / Ctrl-K opens the box from anywhere — the field on a wide screen, the
  // panel on a narrow one. One shortcut, whichever presentation is on show.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (window.matchMedia("(min-width: 768px)").matches) {
          setOpen(true);
          desktopInput.current?.focus();
          desktopInput.current?.select();
        } else {
          setMobileOpen(true);
          window.setTimeout(() => mobileInput.current?.focus(), 30);
        }
      } else if (event.key === "Escape") {
        closeAll();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeAll]);

  // Clicking away closes whichever list is open.
  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      const insideDesktop = desktopRef.current?.contains(target);
      const insideMobile = mobileRef.current?.contains(target);
      if (!insideDesktop && !insideMobile) {
        setOpen(false);
        setMobileOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  function onKeyDownInField(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setCursor((value) => Math.min(Math.max(flat.length - 1, 0), value + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor((value) => Math.max(0, value - 1));
    } else if (event.key === "Enter") {
      const hit = flat[cursor];
      if (hit) {
        event.preventDefault();
        go(hit.href);
      }
    }
  }

  const list = (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_24px_60px_-24px_rgba(23,44,82,0.4)]">
      <div className="max-h-[60vh] overflow-y-auto py-1">
        {flat.length === 0 && (
          <p className="px-4 py-6 text-center text-[12.5px] text-muted">
            {loading
              ? "Searching…"
              : query.trim()
                ? `Nothing matches “${query.trim()}”.`
                : "Type to search."}
          </p>
        )}

        {shown.map((group) => (
          <div key={group.id} className="py-1">
            <p className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
              {group.label}
            </p>
            <ul>
              {group.hits.map((hit) => {
                const index = flat.findIndex((item) => item.id === hit.id);
                return (
                  <li key={hit.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setCursor(index)}
                      onClick={() => go(hit.href)}
                      className={clsx(
                        "flex w-full items-center gap-3 px-3 py-2 text-left transition",
                        index === cursor ? "bg-[#f7f4ec]" : "hover:bg-[#f5f7fb]",
                      )}
                    >
                      {hit.kind === "module" || hit.kind === "page" ? (
                        <ModuleGlyph
                          name={hit.icon ?? "LayoutDashboard"}
                          className="h-4 w-4 shrink-0 text-navy-soft"
                        />
                      ) : (
                        <span className="flex h-6 w-10 shrink-0 items-center justify-center rounded border border-line bg-[#f5f7fb] text-[9.5px] font-semibold uppercase tracking-wide text-navy-soft">
                          {KIND_BADGE[hit.kind] ?? hit.kind}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-navy">
                          {hit.title}
                        </span>
                        {hit.subtitle && (
                          <span className="block truncate text-[11.5px] text-muted">
                            {hit.subtitle}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between border-t border-line px-3 py-1.5 text-[10px] text-muted">
        <span>↑ ↓ to move · Enter to open</span>
        <span>Esc to close</span>
      </div>
    </div>
  );

  return (
    <div className="flex w-full items-center justify-end md:justify-center">
      {/* Narrow screens: an icon, and the same search as a panel. */}
      <button
        type="button"
        onClick={() => {
          setMobileOpen(true);
          window.setTimeout(() => mobileInput.current?.focus(), 30);
        }}
        aria-label="Search"
        className="flex h-9 w-9 items-center justify-center rounded-md text-muted transition hover:bg-[#f5f7fb] hover:text-navy md:hidden"
      >
        <Search className="h-4 w-4" aria-hidden />
      </button>

      {/* Wide screens: the field itself, centred by its parent. */}
      <div ref={desktopRef} className="relative hidden w-full max-w-[520px] md:block">
        <div
          className={clsx(
            "flex h-10 items-center gap-2 rounded-md border bg-surface px-3 transition",
            open ? "border-gold/70 ring-2 ring-gold/20" : "border-line hover:border-[#c9d3e4]",
          )}
        >
          <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            ref={desktopInput}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDownInField}
            placeholder="Search pages, sites, tickets, tasks…"
            aria-label="Search pages, sites, tickets and tasks"
            role="combobox"
            aria-expanded={open}
            aria-controls="header-search-results"
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-navy outline-none placeholder:text-[#9aa5b8]"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                desktopInput.current?.focus();
              }}
              aria-label="Clear search"
              className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-[#f5f7fb] hover:text-navy"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : (
            <kbd className="hidden shrink-0 rounded border border-line bg-[#f5f7fb] px-1.5 py-0.5 font-sans text-[10px] text-muted lg:inline">
              ⌘K
            </kbd>
          )}
        </div>

        {open && (
          <div id="header-search-results" className="absolute left-0 right-0 top-full z-50 mt-2">
            {list}
          </div>
        )}
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-[95] flex items-start justify-center p-4 pt-[10vh]">
          <div
            className="fixed inset-0 bg-[#0f2142]/35 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
          <div
            ref={mobileRef}
            role="dialog"
            aria-modal="true"
            aria-label="Search"
            className="relative w-full max-w-[560px]"
          >
            <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-[0_24px_60px_-24px_rgba(23,44,82,0.4)]">
              <div className="flex items-center gap-2.5 border-b border-line px-4">
                <Search className="h-4 w-4 text-muted" aria-hidden />
                <input
                  ref={mobileInput}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setOpen(true);
                  }}
                  onKeyDown={onKeyDownInField}
                  placeholder="Search pages, sites, tickets, tasks…"
                  aria-label="Search"
                  autoComplete="off"
                  className="h-12 flex-1 bg-transparent text-[14px] text-navy outline-none placeholder:text-[#9aa5b8]"
                />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close search"
                  className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-[#f5f7fb] hover:text-navy"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
              {list}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
