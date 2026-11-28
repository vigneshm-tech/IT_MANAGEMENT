import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * `GET /api/agent/script` — the installer a server downloads.
 *
 * Served from the deployment itself, so a fleet is never running a script from
 * somebody's Downloads folder: the address in the install command is the
 * address of the portal, and the file it returns is the one this release was
 * built and reviewed with.
 *
 * No secret is in the file — the key is passed to `-Install` and encrypted on
 * the box with DPAPI — so this route is deliberately public. That also lets a
 * fresh server fetch it before it holds a credential.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const file = path.join(process.cwd(), "agent", "TaskTornadoAgent.ps1");
    const script = await readFile(file, "utf8");

    return new Response(script, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": 'attachment; filename="TaskTornadoAgent.ps1"',
        "cache-control": "no-store",
      },
    });
  } catch (cause) {
    console.error("[agent] script missing from the deployment", cause);
    return new Response("# The agent script is missing from this deployment.\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}
