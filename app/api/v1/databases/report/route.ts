import { apiRoute, readJsonObject } from "@/lib/api/handler";
import { fail, ok } from "@/lib/api/http";
import { latestDatabaseReport, saveDatabaseReport } from "@/lib/databases/repository";
import { parseDatabaseReport, reportTotals } from "@/lib/databases/report";

export const dynamic = "force-dynamic";

/**
 * `POST /api/v1/databases/report` — the scheduled script replaces the snapshot.
 *
 * One request carries every database and every store, because the page is a
 * photograph of one moment: posting half an estate and then the other half
 * would show the first half as having stopped billing. The route therefore
 * accepts a whole report or nothing — an empty or unparseable body is refused
 * rather than stored, so a script that reads nothing cannot wipe the last good
 * answer off the page.
 *
 * The response repeats the numbers the script just sent, so the task can log
 * "posted 3 databases, 381 stores, 9 bills today" instead of "exit code 0".
 */
export async function POST(request: Request) {
  return apiRoute(request, "database:write", async (caller) => {
    const body = await readJsonObject(request);
    if (!body.ok) return body.response;

    const parsed = parseDatabaseReport(body.body);
    if (!parsed.ok) return fail(400, "invalid_payload", parsed.error);

    const saved = await saveDatabaseReport(parsed.report, caller.keyId);
    if (!saved.ok) return fail(503, "database_store_failed", saved.error);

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
      { replacedPrevious: true },
    );
  });
}

/**
 * `GET /api/v1/databases/report` — what the page is showing, for a person with
 * curl. Read, not write: the scope is the IIS one, so a key that may look at
 * the register may look at the snapshot, but only a `database:write` key may
 * replace it.
 */
export async function GET(request: Request) {
  return apiRoute(request, "iis:read", async () => {
    const report = await latestDatabaseReport();
    if (!report) {
      return fail(404, "no_report", "No database report has been posted yet.");
    }

    const totals = reportTotals(report);
    return ok(report, {
      databases: totals.databases,
      stores: totals.stores,
      today: totals.today,
      yesterday: totals.yesterday,
    });
  });
}
