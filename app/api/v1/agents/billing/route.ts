import { apiRoute, readJsonObject } from "@/lib/api/handler";
import { fail, ok } from "@/lib/api/http";
import { saveBillingReport } from "@/lib/billing/repository";
import { parseBillingReport, reportTotals } from "@/lib/billing/report";

export const dynamic = "force-dynamic";

/**
 * `POST /api/v1/agents/billing` — the agent posts what it read.
 *
 * The same body the `POST /api/v1/billing/report` endpoint takes, under the
 * agent's own key instead of an `iis`-tier scope. A box that is trusted to
 * report inventory is trusted to report counts; what it must not need is a key
 * that can rewrite the IIS register.
 *
 * A post replaces the whole snapshot, so an agent that covers the estate posts
 * one report per run, not one per database.
 */
export async function POST(request: Request) {
  return apiRoute(request, "agents:write", async (caller) => {
    const body = await readJsonObject(request);
    if (!body.ok) return body.response;

    const parsed = parseBillingReport(body.body);
    if (!parsed.ok) return fail(400, "invalid_payload", parsed.error);

    const saved = await saveBillingReport(parsed.report, caller.keyId);
    if (!saved.ok) return fail(503, "billing_store_failed", saved.error);

    const totals = reportTotals(saved.report);
    return ok(
      {
        receivedAt: saved.receivedAt,
        reportDate: saved.report.reportDate || null,
        databases: totals.databases,
        stores: totals.stores,
        today: totals.today,
        yesterday: totals.yesterday,
        lookback: saved.report.lookback,
        errors: saved.report.errors.length,
      },
      { replacedPrevious: true, via: "agent" },
    );
  });
}
