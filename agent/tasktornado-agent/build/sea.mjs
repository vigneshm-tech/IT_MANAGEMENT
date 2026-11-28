#!/usr/bin/env node
/**
 * The single executable.
 *
 * `node --experimental-sea-config` writes a blob; `postject` injects it into a
 * copy of the very `node` binary that produced it (the version must match, or
 * the blob is rejected). The result is one file with no runtime to install,
 * which is what makes an MSI or a .deb a copy-and-register job.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Where the blob is injected.
 *
 * `SEA_NODE` lets the build point at another architecture's `node` binary, so
 * an x64 runner can produce the arm64 artifact: the blob carries no snapshot
 * (`useSnapshot: false` in sea-config.json), which is what makes it portable
 * between processor types of the same Node version. `SEA_OUT` names the result.
 */
const nodeBinary = process.env.SEA_NODE ?? process.execPath;
const target =
  process.env.SEA_OUT ??
  join(root, "dist", process.platform === "win32" ? "tasktornado-agent.exe" : "tasktornado-agent");

execFileSync(process.execPath, ["--experimental-sea-config", join(root, "build", "sea-config.json")], {
  cwd: root,
  stdio: "inherit",
});

copyFileSync(nodeBinary, target);

/**
 * postject is run through `node` rather than its `.bin` shim: on Windows that
 * shim is a `.cmd`, and Node 20 refuses to spawn a `.cmd` without a shell —
 * `spawn EINVAL`, which is what the first Windows build failed with.
 */
execFileSync(
  process.execPath,
  [
    join(root, "node_modules", "postject", "dist", "cli.js"),
    target,
    "NODE_SEA_BLOB",
    join(root, "dist", "sea-prep.blob"),
    "--sentinel-fuse",
    "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
  ],
  { stdio: "inherit" },
);

if (process.platform !== "win32") chmodSync(target, 0o755);
console.log(`built ${target}`);
