import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { dirname, join } from "node:path";
import { configDir, stateDir } from "./config.js";

/**
 * Installing the agent as a service — the part that makes it an agent rather
 * than a thing somebody leaves in a console window.
 *
 * Linux: a systemd unit, running as root because the config file is 600 root
 * and the databases are reached over the network, not through the socket.
 *
 * Windows: a Node process cannot talk to the Service Control Manager, so the
 * MSI ships **WinSW** beside the agent and the service is the WinSW wrapper.
 * Registering the exe directly would install cleanly and then fail to start
 * with error 1053 — the classic "the service did not respond in a timely
 * fashion" — which is exactly the support call this file exists to avoid.
 */

const UNIT_PATH = "/etc/systemd/system/tasktornado-agent.service";

function unitFile(binaryPath: string): string {
  return `[Unit]
Description=TaskTornado Server Agent
Documentation=https://tasktornado.vercel.app
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${binaryPath} run
Environment=TT_AGENT_DIR=${configDir()}
Environment=TT_AGENT_STATE=${stateDir()}
WorkingDirectory=${stateDir()}
Restart=always
RestartSec=15
# The agent reads a 600 file and writes one log; nothing else on the box.
NoNewPrivileges=true
PrivateTmp=true
StandardOutput=journal
StandardError=journal
SyslogIdentifier=tasktornado-agent

[Install]
WantedBy=multi-user.target
`;
}

function winswXml(binaryPath: string): string {
  return `<service>
  <id>TaskTornadoAgent</id>
  <name>TaskTornado Server Agent</name>
  <description>Collects the POS database snapshot and reports it to the TaskTornado portal.</description>
  <executable>${binaryPath}</executable>
  <arguments>run</arguments>
  <workingdirectory>${stateDir()}</workingdirectory>
  <env name="TT_AGENT_DIR" value="${configDir()}"/>
  <env name="TT_AGENT_STATE" value="${stateDir()}"/>
  <logpath>${stateDir()}</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5242880</sizeThreshold>
    <keepFiles>2</keepFiles>
  </log>
  <onfailure action="restart" delay="15 sec"/>
  <stoptimeout>20 sec</stoptimeout>
</service>
`;
}

export type ServiceResult = { ok: boolean; message: string };

/** Where the executable that the service should run lives. */
export function serviceBinary(candidate?: string): string {
  if (candidate) return candidate;
  if (platform() === "win32") {
    const beside = join(dirname(process.execPath), "TaskTornadoAgent.exe");
    return existsSync(beside) ? beside : process.execPath;
  }
  for (const path of ["/usr/local/bin/tasktornado-agent", "/usr/bin/tasktornado-agent"]) {
    if (existsSync(path)) return path;
  }
  return process.execPath;
}

export function installService(binaryPath = serviceBinary()): ServiceResult {
  if (platform() === "win32") {
    const wrapper = join(dirname(process.execPath), "TaskTornadoAgentSvc.exe");
    if (!existsSync(wrapper)) {
      return {
        ok: false,
        message:
          "Install the MSI, or place TaskTornadoAgentSvc.exe (WinSW) next to the agent, then run `install` as Administrator.",
      };
    }
    const xml = join(dirname(wrapper), "TaskTornadoAgentSvc.xml");
    writeFileSync(xml, winswXml(binaryPath), "utf8");
    try {
      execFileSync(wrapper, ["install"], { stdio: "ignore" });
      execFileSync(wrapper, ["start"], { stdio: "ignore" });
      return { ok: true, message: "Service installed and started (TaskTornadoAgent)." };
    } catch (cause) {
      return { ok: false, message: `The service could not be installed: ${(cause as Error).message}` };
    }
  }

  try {
    mkdirSync(dirname(UNIT_PATH), { recursive: true });
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(UNIT_PATH, unitFile(binaryPath), { encoding: "utf8", mode: 0o644 });
    execFileSync("systemctl", ["daemon-reload"], { stdio: "ignore" });
    execFileSync("systemctl", ["enable", "--now", "tasktornado-agent"], { stdio: "ignore" });
    return { ok: true, message: "Service installed and started (tasktornado-agent)." };
  } catch (cause) {
    return { ok: false, message: `The service could not be installed: ${(cause as Error).message}` };
  }
}

export function uninstallService(): ServiceResult {
  if (platform() === "win32") {
    const wrapper = join(dirname(process.execPath), "TaskTornadoAgentSvc.exe");
    if (!existsSync(wrapper)) return { ok: false, message: "TaskTornadoAgentSvc.exe was not found." };
    try {
      execFileSync(wrapper, ["stop"], { stdio: "ignore" });
    } catch {
      // Already stopped.
    }
    try {
      execFileSync(wrapper, ["uninstall"], { stdio: "ignore" });
      return { ok: true, message: "Service removed." };
    } catch (cause) {
      return { ok: false, message: `The service could not be removed: ${(cause as Error).message}` };
    }
  }

  try {
    execFileSync("systemctl", ["disable", "--now", "tasktornado-agent"], { stdio: "ignore" });
  } catch {
    // Already stopped.
  }
  try {
    execFileSync("rm", ["-f", UNIT_PATH], { stdio: "ignore" });
    execFileSync("systemctl", ["daemon-reload"], { stdio: "ignore" });
    return { ok: true, message: "Service removed; /etc/tasktornado and /var/lib/tasktornado were kept." };
  } catch (cause) {
    return { ok: false, message: `The service could not be removed: ${(cause as Error).message}` };
  }
}

export function serviceStatus(): ServiceResult {
  if (platform() === "win32") {
    try {
      const output = execFileSync("sc.exe", ["query", "TaskTornadoAgent"], { encoding: "utf8" });
      return { ok: true, message: output.trim() };
    } catch {
      return { ok: false, message: "TaskTornadoAgent is not installed." };
    }
  }
  try {
    const output = execFileSync("systemctl", ["is-active", "tasktornado-agent"], { encoding: "utf8" });
    return { ok: true, message: `tasktornado-agent: ${output.trim()}` };
  } catch {
    return { ok: false, message: "tasktornado-agent is not installed or not running." };
  }
}
