/**
 * Reading and writing the one billing snapshot the portal keeps.
 *
 * The script posts, the portal replaces. There is no merge and no partial
 * update: a snapshot is a photograph of every database at one moment, and half
 * of a new photograph mixed with half of an old one would be a lie about which
 * stores stopped billing.
 *
 * Rows are read back through the same parser the endpoint uses. It costs
 * nothing on a snapshot this size and means a row edited by hand in the SQL
 * editor — or written by a future version — still cannot put a broken shape in
 * front of the page.
 */

import { isSupabaseConfigured } from "../config";
import { createSupabaseServerClient } from "../supabase/server";
import { demoBillingReport, setDemoBillingReport } from "./demo";
import { parseBillingReport, reportTotals } from "./report";
import type { BillingReport } from "./types";

type BillingRow = {
  report_date: string | null;
  generated_at: string | null;
  servers: unknown;
  lookback: number | null;
  errors: unknown;
  databases: unknown;
  stores: unknown;
};

const COLUMNS = "report_date, generated_at, servers, lookback, errors, databases, stores";

function reportFromRow(row: BillingRow): BillingReport | null {
  const parsed = parseBillingReport({
    meta: {
      reportDate: row.report_date ?? "",
      generated: row.generated_at ?? "",
      servers: row.servers,
      lookback: row.lookback,
      errors: row.errors,
    },
    databases: row.databases,
    stores: row.stores,
  });
  return parsed.ok ? parsed.report : null;
}

/** The newest snapshot, or `null` when nothing has ever been posted. */
export async function latestBillingReport(): Promise<BillingReport | null> {
  if (!isSupabaseConfigured) return demoBillingReport();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("billing_reports")
    .select(COLUMNS)
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return reportFromRow(data as BillingRow);
}

export type SaveResult =
  | { ok: true; report: BillingReport; receivedAt: string }
  | { ok: false; error: string };

/**
 * Stores a report as the current snapshot and drops the one it replaces.
 *
 * The new row is written first and the old rows are deleted only after it
 * lands: if the insert fails the previous snapshot is still there, which is
 * exactly what support needs when a scheduled run breaks.
 */
export async function saveBillingReport(
  report: BillingReport,
  apiKeyId: string | null,
): Promise<SaveResult> {
  const receivedAt = new Date().toISOString();
  const totals = reportTotals(report);

  if (!isSupabaseConfigured) {
    setDemoBillingReport(report);
    return { ok: true, report, receivedAt };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("billing_reports")
    .insert({
      report_date: report.reportDate || null,
      generated_at: report.generated || null,
      servers: report.servers,
      lookback: report.lookback,
      errors: report.errors,
      databases: report.databases,
      stores: report.stores,
      database_count: totals.databases,
      store_count: totals.stores,
      today_total: totals.today,
      yesterday_total: totals.yesterday,
      api_key_id: apiKeyId,
    })
    .select("id")
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? "The report could not be stored." };
  }

  const { error: pruneError } = await supabase
    .from("billing_reports")
    .delete()
    .neq("id", (data as { id: string }).id);

  // A snapshot that landed but did not prune is still the newest one, so the
  // page is right either way — say nothing and let the next post tidy up.
  if (pruneError) console.error("[billing] old snapshots not pruned", pruneError.message);

  return { ok: true, report, receivedAt };
}
