import manifest from "../../agent/packages.json";
import type { AgentArch, AgentPlatform } from "./targets";

/**
 * The native installers, when a release has published them.
 *
 * The agent has two ways onto a server. This deployment can serve the
 * PowerShell/shell installer itself, because a script is a few hundred lines in
 * the repository — that is `/api/agent/script`, and it always works. The MSI,
 * the portable exe, the .deb and the .rpm are 30–130 MB single executables:
 * too big to commit, and git ignores them, so the deployment has never had a
 * copy to serve.
 *
 * They are built by `.github/workflows/agent-packages.yml` on an `agent-v*` tag
 * and attached to the GitHub release. That job rewrites this manifest, so the
 * dialog starts offering the native installers the moment a release exists —
 * and until then it says plainly that there is no package, instead of leaving
 * somebody hunting for a download that was never built.
 */
export type AgentPackageKind = "msi" | "exe" | "deb" | "rpm";

export type AgentPackage = {
  os: AgentPlatform;
  arch: AgentArch;
  kind: AgentPackageKind;
  /** File name as the release attaches it. */
  file: string;
  /** One line under the link: what it installs. */
  note: string;
};

type Manifest = {
  version: string | null;
  release: string | null;
  base: string | null;
  files: AgentPackage[];
};

const RAW = manifest as unknown as Manifest;

/** The release the manifest describes, or null when nothing has been published. */
export const AGENT_RELEASE: { version: string; tag: string; base: string } | null = (() => {
  const { version, release, base } = RAW;
  if (!version || !release || !base || !Array.isArray(RAW.files) || RAW.files.length === 0) {
    return null;
  }
  return { version, tag: release, base };
})();

function packagesFor(os: AgentPlatform, arch: AgentArch): AgentPackage[] {
  if (!AGENT_RELEASE) return [];
  return (RAW.files ?? []).filter((file) => file.os === os && file.arch === arch);
}

/** The native installers for one server, newest release. Empty before the first release. */
export function nativePackages(os: AgentPlatform, arch: AgentArch): Array<AgentPackage & { url: string }> {
  const release = AGENT_RELEASE;
  if (!release) return [];
  return packagesFor(os, arch).map((file) => ({
    ...file,
    url: `${release.base}/${encodeURIComponent(file.file)}`,
  }));
}

/** Where the release page is, for "all versions and checksums". Null before the first release. */
export function agentReleasePage(): string | null {
  return AGENT_RELEASE ? `https://github.com/vigneshm-tech/IT_MANAGEMENT/releases/tag/${AGENT_RELEASE.tag}` : null;
}
