/**
 * The download menu: what Servers → Agents and the header button offer.
 *
 * Both platforms ship a script rather than a binary, so one file covers both
 * processor types — the architecture is reported by the agent at run time
 * (`PROCESSOR_ARCHITECTURE` on Windows, `uname -m` on Linux), not baked into an
 * artefact. The choice is still per-architecture because that is the question a
 * person installing on a box actually has to answer.
 */
export type AgentPlatform = "windows" | "linux";
export type AgentArch = "amd64" | "arm64";

export type AgentTarget = {
  os: AgentPlatform;
  arch: AgentArch;
  file: string;
  label: string;
  /** The sentence under the label in the dialog. */
  note: string;
};

export const AGENT_TARGETS: AgentTarget[] = [
  {
    os: "windows",
    arch: "amd64",
    file: "TaskTornadoAgent.ps1",
    label: "Windows · x64",
    note: "PowerShell service, Server 2016 and later",
  },
  {
    os: "windows",
    arch: "arm64",
    file: "TaskTornadoAgent.ps1",
    label: "Windows · ARM64",
    note: "Windows 11 / Server on ARM, PowerShell 7 recommended",
  },
  {
    os: "linux",
    arch: "amd64",
    file: "TaskTornadoAgent.sh",
    label: "Linux · x64 (amd64)",
    note: "systemd service, python3 only",
  },
  {
    os: "linux",
    arch: "arm64",
    file: "TaskTornadoAgent.sh",
    label: "Linux · ARM64 (aarch64)",
    note: "systemd service, python3 only",
  },
];

export function agentDownloadPath(os: AgentPlatform, arch: AgentArch): string {
  return `/api/agent/script?os=${os}&arch=${arch}`;
}

/** The install block shown in the dialog, for the target the person picked. */
export function agentInstallCommand(target: AgentTarget, origin: string): string {
  if (target.os === "windows") {
    return [
      `$dir = 'C:\\ProgramData\\TaskTornado'`,
      `New-Item -ItemType Directory -Force -Path $dir | Out-Null`,
      `Invoke-WebRequest '${origin}${agentDownloadPath("windows", target.arch)}' -OutFile "$dir\\${target.file}"`,
      `& "$dir\\${target.file}" -Install -Portal '${origin}' -Key '<your tt_ key>'`,
    ].join("\n");
  }

  return [
    `curl -fsSL '${origin}${agentDownloadPath("linux", target.arch)}' -o /tmp/${target.file}`,
    `sudo sh /tmp/${target.file} --install --portal '${origin}' --key '<your tt_ key>'`,
  ].join("\n");
}
