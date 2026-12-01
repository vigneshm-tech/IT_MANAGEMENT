import { readFile } from "node:fs/promises";
import path from "node:path";
import { AGENT_TARGETS, type AgentTarget } from "@/lib/agents/targets";

/**
 * `GET /api/agent/script?os=windows|linux&arch=amd64|arm64` — the installer.
 *
 * Served from the deployment itself, so a fleet is never running a script from
 * somebody's Downloads folder: the address in the install command is the
 * address of the portal, and the file is the one this release was built and
 * reviewed with.
 *
 * Both platforms are plain scripts — PowerShell and POSIX shell — so one file
 * covers both processor types. The `arch` parameter still matters: it names the
 * file the person asked for, and the agent reports the architecture it actually
 * runs on (`PROCESSOR_ARCHITECTURE` on Windows, `uname -m` on Linux), which is
 * what the Agents table shows. There are no native binaries to get wrong.
 *
 * No secret is in either file — the key is passed to `-Install` / `--install`
 * and then kept root-only on the box — so this route is deliberately public.
 * A fresh server has to be able to fetch it before it holds a credential.
 */
export const dynamic = "force-dynamic";

function resolveTarget(url: URL): AgentTarget {
  const os = url.searchParams.get("os") === "linux" ? "linux" : "windows";
  const raw = (url.searchParams.get("arch") ?? "").toLowerCase();
  const arch =
    raw === "arm64" || raw === "aarch64" ? "arm64" : raw === "x64" || raw === "amd64" ? "amd64" : "amd64";

  return (
    AGENT_TARGETS.find((target) => target.os === os && target.arch === arch) ??
    AGENT_TARGETS[0]
  );
}

export async function GET(request: Request) {
  const target = resolveTarget(new URL(request.url));

  try {
    const file = path.join(process.cwd(), "agent", target.file);
    const script = await readFile(file, "utf8");

    return new Response(script, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename="${target.file}"`,
        "cache-control": "no-store",
        "x-agent-os": target.os,
        "x-agent-arch": target.arch,
      },
    });
  } catch (cause) {
    console.error(`[agent] ${target.file} missing from the deployment`, cause);
    return new Response("# The agent script is missing from this deployment.\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}
