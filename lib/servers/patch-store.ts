import type { Action1MissingUpdate } from "../integrations/action1";
import { isSupabaseConfigured } from "../config";
import { createSupabaseServerClient, runWithServiceRole } from "../supabase/server";

/**
 * The patch lists the patching module prints, kept in our database.
 *
 * Why: the report asks for one endpoint's missing updates per endpoint it
 * prints — and the PDF route asks again a moment later. Every one of those was
 * an Action1 call made while somebody waited, so a thirty-endpoint report paid
 * thirty round trips (and failed somewhere in the middle if the connection had
 * a bad minute). The inventory sync already stores the endpoints; it now stores
 * their patch lists in the same pass, and the patching module reads only what
 * was stored.
 *
 * One row per endpoint, replaced wholesale by each complete sync. The reader
 * says how old the data is rather than refreshing it — the same bargain the
 * server inventory makes.
 */

export type StoredPatchList = {
  endpointId: string;
  endpointName: string | null;
  total: number;
  updates: Action1MissingUpdate[];
  /** Why this endpoint's list could not be read during the sync, if it could not. */
  error: string | null;
  capturedAt: string;
};

export type PatchListWrite = {
  endpointId: string;
  endpointName: string | null;
  total: number;
  updates: Action1MissingUpdate[];
  error: string | null;
};

const SCOPE = "default";
const COLUMNS = "endpoint_id, endpoint_name, total, updates, error, captured_at";

type PatchListRow = {
  endpoint_id: string;
  endpoint_name: string | null;
  total: number | null;
  updates: Action1MissingUpdate[] | null;
  error: string | null;
  captured_at: string;
};

function mapRow(row: PatchListRow): StoredPatchList {
  return {
    endpointId: row.endpoint_id,
    endpointName: row.endpoint_name,
    total: row.total ?? 0,
    updates: row.updates ?? [],
    error: row.error,
    capturedAt: row.captured_at,
  };
}

/* Demo mode keeps the same shape in process memory, like the snapshot. */
const globalForPatchStore = globalThis as unknown as {
  __taskTornadoPatchLists?: StoredPatchList[];
};

export type PatchStoreRead = {
  lists: Record<string, StoredPatchList>;
  /** Set when the table could not be read at all (not when it is simply empty). */
  error: string | null;
};

/** The stored lists for these endpoints. Never calls Action1. */
export async function readStoredPatchLists(
  endpointIds: string[],
): Promise<PatchStoreRead> {
  const wanted = new Set(endpointIds.filter(Boolean));
  if (wanted.size === 0) return { lists: {}, error: null };

  if (!isSupabaseConfigured) {
    const stored = (globalForPatchStore.__taskTornadoPatchLists ?? []).filter((row) =>
      wanted.has(row.endpointId),
    );
    return {
      lists: Object.fromEntries(stored.map((row) => [row.endpointId, row])),
      error: null,
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("server_patch_lists")
      .select(COLUMNS)
      .eq("scope", SCOPE)
      .in("endpoint_id", [...wanted]);

    if (error) {
      console.error("[servers] patch list read failed", error.message);
      return { lists: {}, error: error.message };
    }

    const rows = (data ?? []) as PatchListRow[];
    return {
      lists: Object.fromEntries(rows.map((row) => [row.endpoint_id, mapRow(row)])),
      error: null,
    };
  } catch (cause) {
    console.error("[servers] patch list read failed", cause);
    return {
      lists: {},
      error: cause instanceof Error ? cause.message : "The stored patch lists could not be read.",
    };
  }
}

export type PatchStoreWrite = {
  written: number;
  /** True when every endpoint was stored and the table was replaced. */
  replaced: boolean;
  error: string | null;
};

/**
 * Stores one sync's patch lists.
 *
 * `replace` is true when the sync read every endpoint: the table is cleared
 * first so a retired endpoint stops appearing. A partial sync only upserts, so
 * an endpoint nobody managed to read keeps yesterday's list instead of losing it.
 */
export async function storePatchLists(
  rows: PatchListWrite[],
  replace: boolean,
): Promise<PatchStoreWrite> {
  if (!isSupabaseConfigured) {
    const kept = replace ? [] : (globalForPatchStore.__taskTornadoPatchLists ?? []);
    const merged = new Map(kept.map((row) => [row.endpointId, row]));
    const capturedAt = new Date().toISOString();
    for (const row of rows) {
      merged.set(row.endpointId, {
        endpointId: row.endpointId,
        endpointName: row.endpointName,
        total: row.total,
        updates: row.updates,
        error: row.error,
        capturedAt,
      });
    }
    globalForPatchStore.__taskTornadoPatchLists = [...merged.values()];
    return { written: rows.length, replaced: replace, error: null };
  }

  try {
    return await runWithServiceRole(async () => {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.rpc("store_server_patch_lists", {
        p_rows: rows,
        p_replace: replace,
        p_scope: SCOPE,
      });

      if (error) {
        console.error("[servers] patch list write failed", error.message);
        return { written: 0, replaced: false, error: error.message };
      }

      return {
        written: typeof data === "number" ? data : rows.length,
        replaced: replace,
        error: null,
      };
    });
  } catch (cause) {
    console.error("[servers] patch list write failed", cause);
    return {
      written: 0,
      replaced: false,
      error: cause instanceof Error ? cause.message : "The patch lists could not be stored.",
    };
  }
}

/** The newest capture time in a set of lists, for "data as at …". */
export function newestCapture(lists: StoredPatchList[]): string | null {
  let newest: string | null = null;
  for (const row of lists) {
    if (!newest || row.capturedAt > newest) newest = row.capturedAt;
  }
  return newest;
}
