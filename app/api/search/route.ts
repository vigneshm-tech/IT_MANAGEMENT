import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { suggest } from "@/lib/search/suggestions";

/**
 * Typeahead for the header search box.
 *
 * `GET /api/search?q=bil` answers with the pages and records this signed-in
 * role is allowed to open. It is read-only, per-user and filtered server-side,
 * so the browser never receives a name it should not be shown.
 *
 * Empty `q` is not an error — it is the state before anybody typed, and the
 * header renders its own "jump to" list for that.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q") ?? "";

  try {
    const user = await requireUser();
    const groups = await suggest(user.role, query);
    return NextResponse.json(
      { data: { query, groups } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    // Signed out, or a read failed: no suggestions rather than a broken header.
    return NextResponse.json(
      { data: { query, groups: [] } },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
