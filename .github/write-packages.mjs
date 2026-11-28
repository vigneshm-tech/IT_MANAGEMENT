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

// What `packaging/` builds. Linux arm64 comes off a native arm64 runner; the
// Windows arm64 executable is the same blob injected into Node's win-arm64
// binary, which is why the two Windows packages differ only by name.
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
    os: "windows",
    arch: "arm64",
    kind: "msi",
    file: "TaskTornadoAgent-arm64.msi",
    note: "Windows 11 on ARM, service installer",
  },
  {
    os: "windows",
    arch: "arm64",
    kind: "exe",
    file: "tasktornado-agent-arm64.exe",
    note: "Windows on ARM, portable",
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
    // nfpm appends its own release number: -2.0.0-1.x86_64.rpm
    file: `tasktornado-agent-${version}-1.x86_64.rpm`,
    note: "RHEL / Rocky / Alma · systemd",
  },
  {
    os: "linux",
    arch: "arm64",
    kind: "deb",
    file: `tasktornado-agent_${version}_arm64.deb`,
    note: "Debian / Ubuntu on ARM · systemd",
  },
  {
    os: "linux",
    arch: "arm64",
    kind: "rpm",
    file: `tasktornado-agent-${version}-1.aarch64.rpm`,
    note: "RHEL / Rocky on ARM · systemd",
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
