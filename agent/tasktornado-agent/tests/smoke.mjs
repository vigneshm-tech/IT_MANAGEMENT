#!/usr/bin/env node
/**
 * A round trip without a database, twice.
 *
 * First scenario: the portal sends no connections. The agent must check in,
 * understand the empty database block, and say plainly that there is nothing to
 * read rather than posting an empty snapshot over the last good one.
 *
 * Second: the portal sends two connections that cannot be reached. The drivers
 * must load from the bundle, the failure must arrive as a report error, and the
 * run must still exit non-zero without posting.
 *
 * Usage: node tests/smoke.mjs [main.js|agent.cjs]
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const entry = process.argv[2] ?? "main.js";
const dir = mkdtempSync(join(tmpdir(), "tt-agent-"));
mkdirSync(join(dir, "state"), { recursive: true });

let databaseTargets = [];
const seen = { checkin: 0, database: null };

const unreachable = (engine, host, port) => ({
  id: `t-${engine}`,
  name: `${engine} box`,
  engine,
  host,
  port,
  username: "billing_reader",
  password: "secret",
  databases: [],
  lookbackDays: 7,
  tables: { sale: "", store: "", storeCol: "", billDateCol: "", billTimeCol: "" },
});

const portal = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

  if (request.headers.authorization !== "Bearer tt_test_key") {
    response.writeHead(401, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code: "unauthorized", message: "bad key" } }));
    return;
  }

  if (request.url === "/api/v1/agents/checkin") {
    seen.checkin += 1;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        data: {
          agent: { id: "agent-1", hostname: body.hostname, enabled: true, intervalSeconds: 900, window: null },
          nextInSeconds: 900,
          collect: ["inventory"],
          runRequested: false,
          database: {
            enabled: databaseTargets.length > 0,
            intervalSeconds: 3600,
            lookbackDays: 7,
            targets: databaseTargets,
          },
        },
      }),
    );
    return;
  }

  if (request.url === "/api/v1/agents/database") {
    seen.database = body;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data: { databases: body.databases?.length ?? 0 } }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end("{}");
});

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, "dist", entry), ...args], {
      env: {
        ...process.env,
        TT_AGENT_DIR: dir,
        TT_AGENT_STATE: join(dir, "state"),
        TT_AGENT_UI_PORT: "8799",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.stderr.on("data", (data) => (out += data));
    child.on("close", (code) => resolve({ code, out }));
  });
}

const port = await new Promise((resolve) => {
  portal.listen(0, "127.0.0.1", () => resolve(portal.address().port));
});

writeFileSync(
  join(dir, "agent.json"),
  JSON.stringify({ apiUrl: `http://127.0.0.1:${port}`, apiKey: "tt_test_key", uiPort: 8799, intervalSeconds: 900 }),
);

const version = await run(["--version"]);
const empty = await run(["collect"]);

databaseTargets = [unreachable("sqlserver", "127.0.0.1", 1), unreachable("mysql", "127.0.0.1", 2)];
const refused = await run(["collect"]);
portal.close();

const checks = [
  ["version prints", version.code === 0 && version.out.includes("2.0.0")],
  ["checked in twice", seen.checkin === 2],
  ["no connections is a failure, not a silent success", empty.code === 1],
  ["explains why", empty.out.includes("no database connection")],
  ["drivers load and the failure is reported", refused.code === 1 && /ECONNREFUSED|connect|could not be read/i.test(refused.out)],
  ["nothing was posted over the last good snapshot", seen.database === null],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok" : "FAIL"}  ${label}`);
}
if (failed) {
  console.log("\n--- empty ---\n" + empty.out + "\n--- refused ---\n" + refused.out);
  process.exit(1);
}
console.log("\nall checks passed");
