import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hostname, platform, release } from "node:os";
import { dirname, join } from "node:path";

/**
 * The agent's own settings — the only ones that live on the box.
 *
 * Everything else (how often to collect, which databases, which password) is
 * decided in the portal and arrives on check-in. What has to be here is the
 * minimum needed to reach the portal at all: the URL and the key. That split is
 * deliberate — a credential you must edit in two places is a credential that
 * will disagree with itself.
 *
 * The file is `agent.json`, mode 600 on Linux and ACL-restricted on Windows,
 * under `C:\ProgramData\TaskTornado` or `/etc/tasktornado`. Integrity matters
 * more than novelty: it is read on every start, never cached.
 */

export type AgentConfig = {
  /** Base URL of the portal, no trailing slash, e.g. https://tasktornado.vercel.app */
  apiUrl: string;
  /** `tt_…` key with the `agents:write` scope. */
  apiKey: string;
  /** Where the local settings screen listens. Loopback only, whatever this says. */
  uiPort: number;
  /** How often to ask the portal for orders when it has not said otherwise. */
  intervalSeconds: number;
};

export const DEFAULT_INTERVAL_SECONDS = 900;
export const DEFAULT_UI_PORT = 8791;

export function configDir(): string {
  if (process.env.TT_AGENT_DIR) return process.env.TT_AGENT_DIR;
  if (platform() === "win32") {
    return join(process.env.ProgramData ?? "C:\\ProgramData", "TaskTornado");
  }
  return "/etc/tasktornado";
}

export function stateDir(): string {
  if (process.env.TT_AGENT_STATE) return process.env.TT_AGENT_STATE;
  if (platform() === "win32") return join(configDir(), "state");
  return "/var/lib/tasktornado";
}

export function configPath(): string {
  return process.env.TT_AGENT_CONFIG ?? join(configDir(), "agent.json");
}

export function logPath(): string {
  return join(stateDir(), "agent.log");
}

export function machineName(): string {
  return hostname().trim() || "unknown";
}

function normaliseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

/** Reads and validates. A missing file is a normal first-run state. */
export function loadConfig(): AgentConfig | null {
  const path = configPath();
  if (!existsSync(path)) return null;
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  let parsed: Partial<AgentConfig>;
  try {
    parsed = JSON.parse(raw) as Partial<AgentConfig>;
  } catch {
    return null;
  }
  const apiUrl = normaliseUrl(String(parsed.apiUrl ?? ""));
  const apiKey = String(parsed.apiKey ?? "").trim();
  if (!apiUrl || !apiKey) return null;
  return {
    apiUrl,
    apiKey,
    uiPort: Number.isFinite(Number(parsed.uiPort)) ? Number(parsed.uiPort) : DEFAULT_UI_PORT,
    intervalSeconds: Number.isFinite(Number(parsed.intervalSeconds))
      ? Math.max(60, Math.round(Number(parsed.intervalSeconds)))
      : DEFAULT_INTERVAL_SECONDS,
  };
}

/**
 * Writes the file atomically and keeps it private.
 *
 * `chmod 600` after the rename, not before: the temporary file must not be
 * readable while it holds the key either. On Windows, `icacls` strips inherited
 * access so only SYSTEM, Administrators and the installing user can read it —
 * a file readable by every local user may as well hold the password in clear.
 */
export function saveConfig(config: AgentConfig): AgentConfig {
  const path = configPath();
  const next: AgentConfig = {
    apiUrl: normaliseUrl(config.apiUrl),
    apiKey: config.apiKey.trim(),
    uiPort: Number.isFinite(Number(config.uiPort)) ? Number(config.uiPort) : DEFAULT_UI_PORT,
    intervalSeconds: Math.max(60, Math.round(config.intervalSeconds || DEFAULT_INTERVAL_SECONDS)),
  };

  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);

  if (platform() === "win32") {
    try {
      execFileSync("icacls", [path, "/inheritance:r", "/grant:r", `${process.env.USERNAME ?? "SYSTEM"}:F`, "SYSTEM:F", "Administrators:F"], { stdio: "ignore" });
    } catch {
      // A domain policy may refuse the edit; the file is still written.
    }
  } else {
    try {
      chmodSync(path, 0o600);
    } catch {
      // Running as a different user than the one that installed it.
    }
  }

  return next;
}

/** `tt_live_abcd…wxyz` — enough to recognise a key, not enough to use one. */
export function maskKey(key: string): string {
  if (key.length <= 12) return `${key.slice(0, 4)}…`;
  return `${key.slice(0, 8)}…${key.slice(-4)}`;
}

export function osLabel(): string {
  return `${platform()} ${release()}`;
}
