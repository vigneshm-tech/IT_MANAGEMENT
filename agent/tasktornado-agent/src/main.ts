#!/usr/bin/env node
import { DEFAULT_UI_PORT, configPath, loadConfig, logPath, saveConfig } from "./config.js";
import { createLogger } from "./log.js";
import { Runtime } from "./runtime.js";
import { startUi } from "./ui.js";
import { AGENT_VERSION } from "./portal.js";
import { installService, serviceBinary, serviceStatus, uninstallService } from "./service.js";

/**
 * One executable, five verbs.
 *
 * `run` is what the service executes; `ui` is what a person opens; `install`,
 * `uninstall` and `status` are the only commands an operator needs on the box.
 * `collect` exists for the first ten minutes after an install: it does the whole
 * round trip once and prints it, so the API URL, the key and one database can be
 * proved before the service is even registered.
 */

const USAGE = `TaskTornado Agent ${AGENT_VERSION}

  tasktornado-agent run                 run the collection loop (what the service starts)
  tasktornado-agent ui [--port 8791]    open the settings screen only
  tasktornado-agent configure --portal https://portal --key tt_...
                                        write agent.json without the browser (the MSI does this)
  tasktornado-agent collect             check in, collect and post once, then print the result
  tasktornado-agent install             install and start the service (Administrator / root)
  tasktornado-agent uninstall           stop and remove the service
  tasktornado-agent status              is the service installed and running?
  tasktornado-agent version             print the version

Config: ${configPath()}
Log:    ${logPath()}
`;

function flag(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? null) : null;
}

async function main(): Promise<number> {
  const [, , command = "run", ...args] = process.argv;
  const logger = createLogger(logPath());

  const port = Number(flag(args, "--port") ?? process.env.TT_AGENT_UI_PORT ?? DEFAULT_UI_PORT) || DEFAULT_UI_PORT;

  if (command === "version" || command === "--version" || command === "-v") {
    console.log(AGENT_VERSION);
    return 0;
  }
  if (command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command === "install") {
    const result = installService(serviceBinary(args[0]));
    console.log(result.message);
    return result.ok ? 0 : 1;
  }
  if (command === "uninstall") {
    const result = uninstallService();
    console.log(result.message);
    return result.ok ? 0 : 1;
  }
  if (command === "status") {
    const result = serviceStatus();
    console.log(result.message);
    return result.ok ? 0 : 1;
  }

  // `configure` is what the MSI runs after copying files: the installer asks a
  // person for the portal URL and API key, and this writes them where the
  // service reads them, with the ACL that keeps them off other accounts. It
  // never starts a listener, so it is safe to run while the service is stopped.
  if (command === "configure") {
    const portal = flag(args, "--portal") ?? process.env.TT_AGENT_PORTAL ?? "";
    const key = flag(args, "--key") ?? process.env.TT_AGENT_KEY ?? "";
    const existing = loadConfig();

    if (!portal.trim() || !key.trim()) {
      console.error("Both --portal and --key are required. Leave them out of the MSI to configure at http://127.0.0.1:8791 instead.");
      return 64;
    }
    if (!/^https?:\/\//i.test(portal.trim())) {
      console.error(`The portal URL must start with http:// or https:// — got ${portal}`);
      return 64;
    }
    if (!/^tt_/.test(key.trim())) {
      console.error("That is not a TaskTornado API key: keys start with tt_.");
      return 64;
    }

    const saved = saveConfig({
      apiUrl: portal,
      apiKey: key,
      uiPort: existing?.uiPort ?? port,
      intervalSeconds: existing?.intervalSeconds ?? 900,
    });
    console.log(`Wrote ${configPath()}`);
    console.log(`Portal: ${saved.apiUrl}`);
    return 0;
  }

  const config = loadConfig();

  // `ui` is the door for a fresh install: no key yet, so the loop cannot run,
  // but the page that asks for one can.
  if (command === "ui" || (command === "run" && !config)) {
    if (!config) {
      console.log(`No configuration at ${configPath()} yet.`);
      console.log(`Open http://127.0.0.1:${port} to enter the portal URL and API key.`);
    }
    const runtime = new Runtime(
      config ?? { apiUrl: "", apiKey: "", uiPort: port, intervalSeconds: 900 },
      logger,
    );
    if (config) runtime.start();
    const ui = await startUi(runtime, logger, port);
    console.log(`Settings screen: http://127.0.0.1:${ui.port}`);
    process.on("SIGINT", () => {
      runtime.stop();
      void ui.close().then(() => process.exit(0));
    });
    return new Promise<number>(() => {
      // Stays open: this is either the whole process (`ui`) or the settings
      // half of `run` on an unconfigured box.
    });
  }

  if (!config) {
    console.error(`No configuration at ${configPath()}. Run \`tasktornado-agent ui\` and enter the API URL and key.`);
    return 1;
  }

  const runtime = new Runtime(config, logger);

  if (command === "collect") {
    const checkIn = await runtime.checkIn();
    if (!checkIn) {
      console.error(`Check-in failed: ${runtime.snapshot().portalError ?? "unknown error"}`);
      return 1;
    }
    const result = await runtime.collectAndPost();
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  if (command !== "run") {
    console.error(`Unknown command: ${command}\n\n${USAGE}`);
    return 64;
  }

  runtime.start();

  /**
   * The settings page is a convenience; collecting is the job. A port already
   * taken (a second copy of the agent, an operator's `ui` session) must not
   * stop the service from reporting — it logs and the loop carries on.
   */
  let ui: { close: () => Promise<void> } | null = null;
  try {
    const started = await startUi(runtime, logger, port);
    ui = started;
    logger.info(`agent running (settings http://127.0.0.1:${started.port})`);
  } catch (error) {
    logger.error(`settings screen unavailable on port ${port}: ${(error as Error).message}`);
  }

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info(`${signal} received, stopping`);
    runtime.stop();
    if (!ui) process.exit(0);
    void ui.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  return new Promise<number>(() => {
    // The service loop owns the process from here.
  });
}

main()
  .then((code) => {
    if (typeof code === "number") process.exit(code);
  })
  .catch((cause) => {
    console.error(cause);
    process.exit(1);
  });
