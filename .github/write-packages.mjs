/**
 * Writes `agent/packages.json` after a release publishes the native installers.
 *
 * The portal reads that file at build time to decide whether the download
 * dialog offers an MSI / .exe / .deb / .rpm or only the installer script. It is
 * a committed file rather than a runtime lookup so a deployment never shows a
 * link to an asset that does not exist — the file is written by the job that
 * uploaded the assets, in the same run.
 *
 * Usage: node .github/write-packages.mjs 2.0.0
 */
import { writeFileSync } from "node:fs";

const version = process.argv[2]?.trim();
if (!version) {
  console.error("usage: write-packages.mjs <version>");
  process.exit(1);
}

const repo = process.env.GITHUB_REPOSITORY ?? "vigneshm-tech/IT_MANAGEMENT";
const tag = `agent-v${version}`;

// What `packaging/` builds on an x64 runner. Both Linux runners and the Windows
// runner are x64, so there is no arm64 package to advertise — an ARM server
// installs from the script, which is architecture-agnostic.
const files = [
  {
    os: "windows",
    arch: "amd64",
    kind: "msi",
    file: "TaskTornadoAgent.msi",
    note: "Windows service installer",
  },
  {
    os: "windows",
    arch: "amd64",
    kind: "exe",
    file: "tasktornado-agent.exe",
    note: "Portable, no install",
  },
  {
    os: "linux",
    arch: "amd64",
    kind: "deb",
    file: `tasktornado-agent_${version}_amd64.deb`,
    note: "Debian / Ubuntu · systemd",
  },
  {
    os: "linux",
    arch: "amd64",
    kind: "rpm",
    file: `tasktornado-agent-${version}-1.x86_64.rpm`,
    // nfpm appends its own release number: -2.0.0-1.x86_64.rpm,
    note: "RHEL / Rocky / Alma · systemd",
  },
];

const manifest = {
  _comment:
    "Written by .github/workflows/agent-packages.yml when an agent-v* tag publishes a release. Empty `base` means no native package exists and the portal offers the installer script.",
  version,
  release: tag,
  base: `https://github.com/${repo}/releases/download/${tag}`,
  files,
};

writeFileSync("agent/packages.json", `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`agent/packages.json → ${tag} (${files.length} files)`);
