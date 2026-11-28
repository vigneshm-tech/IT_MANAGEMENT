#!/usr/bin/env node
/**
 * One JavaScript file, so the next step can be one executable.
 *
 * Node's single-executable support (`--experimental-sea-config`) injects a blob
 * into a copy of the `node` binary, and that blob holds exactly one script with
 * no module resolution of its own. So everything — `mssql`, `mysql2` and their
 * dependencies — is bundled here first.
 *
 * Both database drivers are pure JavaScript: `tedious` speaks TDS and `mysql2`
 * speaks the MySQL protocol, so the same bundle runs on Windows and on Linux
 * unchanged. That is what makes one build pipeline able to produce an MSI and a
 * .deb from the same source.
 */
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
mkdirSync(join(root, "dist"), { recursive: true });

await build({
  entryPoints: [join(root, "src", "main.ts")],
  outfile: join(root, "dist", "agent.cjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  sourcemap: false,
  minify: false,
  legalComments: "none",
  // Both drivers load optional native or peer modules by name at run time;
  // leaving them external would put them back in `node_modules`, which is the
  // thing a single-file binary exists to avoid.
  external: [],
  banner: {
    js: "/* TaskTornado Agent — bundled; see agent/tasktornado-agent. */",
  },
  logLevel: "info",
});

console.log("bundled dist/agent.cjs");
