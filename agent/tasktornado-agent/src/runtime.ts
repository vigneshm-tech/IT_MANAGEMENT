import { cpus, freemem, hostname, totalmem } from "node:os";
import { AGENT_VERSION, Portal, PortalError, type AgentBilling, type CheckIn } from "./portal.js";
import { collectAll } from "./collect/index.js";
import type { SnapshotTotals, Snapshot } from "./collect/types.js";
import { saveConfig, type AgentConfig } from "./config.js";
import type { Logger } from "./log.js";

/**
 * The loop: check in, obey, collect, post, sleep.
 *
 * The portal is the source of truth for *when* and *what*; the box is the
 * source of truth for *how to reach it*. So the schedule lives here but its
 * length comes from the last answer, and every iteration re-reads the orders
 * rather than trusting what it was told an hour ago.
 *
 * Collection and check-in are independent timers: a two-minute collection must
 * not delay the heartbeat that shows the box is alive, and a portal outage must
 * not stop the collection that was already agreed.
 */

export type RunResult = {
  at: string;
  ok: boolean;
  message: string;
  totals?: SnapshotTotals;
  posted?: number | null;
};

export type RuntimeState = {
  hostname: string;
  version: string;
  config: AgentConfig;
  agentId: string | null;
  billing: AgentBilling | null;
  lastCheckIn: RunResult | null;
  lastRun: RunResult | null;
  nextCheckInAt: string | null;
  nextRunAt: string | null;
  running: boolean;
  portalError: string | null;
};

export class Runtime {
  private timer: NodeJS.Timeout | null = null;
  private checkInTimer: NodeJS.Timeout | null = null;
  private state: RuntimeState;
  private stopping = false;
  private collecting = false;
  private portal: Portal;

  constructor(
    private config: AgentConfig,
    private readonly log: Logger,
  ) {
    this.portal = new Portal(config, log);
    this.state = {
      hostname: hostname(),
      version: AGENT_VERSION,
      config,
      agentId: null,
      billing: null,
      lastCheckIn: null,
      lastRun: null,
      nextCheckInAt: null,
      nextRunAt: null,
      running: false,
      portalError: null,
    };
  }

  snapshot(): RuntimeState {
    return { ...this.state, config: { ...this.config } };
  }

  /** A new key or URL applies at once — no restart, which is the point of the UI. */
  applyConfig(config: AgentConfig): AgentConfig {
    this.config = saveConfig(config);
    this.portal = new Portal(this.config, this.log);
    this.state.config = this.config;
    this.state.portalError = null;
    this.log.info(`configuration saved (${this.config.apiUrl}, key ${this.config.apiKey.slice(0, 8)}…)`);
    return this.config;
  }

  start(): void {
    this.stopping = false;
    this.log.info(`agent starting — ${this.config.apiUrl}`);
    void this.checkIn();
    this.scheduleBilling(3_000);
  }

  stop(): void {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.checkInTimer) clearTimeout(this.checkInTimer);
    this.timer = null;
    this.checkInTimer = null;
  }

  private scheduleCheckIn(seconds: number): void {
    if (this.stopping) return;
    if (this.checkInTimer) clearTimeout(this.checkInTimer);
    const delay = Math.max(60, seconds) * 1000;
    this.state.nextCheckInAt = new Date(Date.now() + delay).toISOString();
    this.checkInTimer = setTimeout(() => void this.checkIn(), delay);
  }

  private scheduleBilling(seconds: number): void {
    if (this.stopping) return;
    if (this.timer) clearTimeout(this.timer);
    const delay = Math.max(60, seconds) * 1000;
    this.state.nextRunAt = new Date(Date.now() + delay).toISOString();
    this.timer = setTimeout(() => {
      void this.collectAndPost().finally(() => {
        const next = this.state.billing?.intervalSeconds ?? 900;
        this.scheduleBilling(next);
      });
    }, delay);
  }

  /** The heartbeat, and the only way the portal gets to change anything. */
  async checkIn(): Promise<CheckIn | null> {
    try {
      const answer = await this.portal.checkIn(this.heartbeatBody());
      this.state.agentId = answer.agent.id;
      this.state.portalError = null;
      this.state.lastCheckIn = {
        at: new Date().toISOString(),
        ok: true,
        message: answer.agent.enabled
          ? `${answer.collect.length} collectors enabled`
          : "switched off in the portal",
      };

      const before = this.state.billing?.targets.length ?? 0;
      const billing = answer.billing ?? null;
      this.state.billing = billing;
      if (billing && billing.targets.length !== before) {
        this.log.info(`portal sent ${billing.targets.length} database connection(s)`);
      }

      // A portal that asks for a run gets one promptly; otherwise keep the
      // cadence it set. Billing has its own interval, so the two never fight.
      if (answer.runRequested && billing?.enabled) {
        this.log.info("portal asked for a collection now");
        void this.collectAndPost();
      }

      this.scheduleCheckIn(answer.nextInSeconds);
      return answer;
    } catch (cause) {
      const error = cause as PortalError;
      this.state.portalError = error.message;
      this.state.lastCheckIn = {
        at: new Date().toISOString(),
        ok: false,
        message: error.message,
      };
      this.log.error("check-in failed", error);
      // Back off, but keep asking: the box may be offline for an hour and the
      // portal cannot tell the difference between silence and a bad key.
      this.scheduleCheckIn(Math.min(Math.max(this.config.intervalSeconds, 120), 1_800));
      return null;
    }
  }

  async collectAndPost(): Promise<RunResult> {
    if (this.collecting) {
      return { at: new Date().toISOString(), ok: false, message: "a collection is already running" };
    }
    const billing = this.state.billing;
    if (!billing || !billing.enabled || billing.targets.length === 0) {
      const result: RunResult = {
        at: new Date().toISOString(),
        ok: false,
        message: "no database connection configured yet — add one in the portal under Servers → Agents",
      };
      this.state.lastRun = result;
      return result;
    }

    this.collecting = true;
    this.state.running = true;
    const started = Date.now();
    try {
      const { snapshot, read } = await collectAll(billing, this.log);
      if (!read) {
        const result: RunResult = {
          at: new Date().toISOString(),
          ok: false,
          message: `nothing could be read; ${snapshot.totals.errors} error(s) — the previous snapshot was kept`,
          totals: snapshot.totals,
        };
        this.state.lastRun = result;
        return result;
      }

      const posted = await this.post(snapshot);
      const result: RunResult = {
        at: new Date().toISOString(),
        ok: true,
        message: `${snapshot.totals.databases} databases, ${snapshot.totals.stores} stores, ${snapshot.totals.today} bills today (${Math.round((Date.now() - started) / 1000)}s)`,
        totals: snapshot.totals,
        posted,
      };
      this.state.lastRun = result;
      return result;
    } catch (cause) {
      const result: RunResult = {
        at: new Date().toISOString(),
        ok: false,
        message: (cause as Error)?.message ?? "collection failed",
      };
      this.state.lastRun = result;
      this.log.error("collection failed", cause);
      return result;
    } finally {
      this.collecting = false;
      this.state.running = false;
    }
  }

  private async post(snapshot: Snapshot): Promise<number | null> {
    try {
      const answer = (await this.portal.postBilling(snapshot.report)) as {
        databases?: number;
      };
      this.log.info("billing snapshot posted", { databases: answer?.databases ?? null });
      return typeof answer?.databases === "number" ? answer.databases : null;
    } catch (cause) {
      // The collection took minutes; losing it because the uplink blipped would
      // mean waiting a whole interval for numbers we already have.
      this.log.warn("post failed, retrying once in 30s", cause);
      await new Promise((resolve) => setTimeout(resolve, 30_000));
      const answer = (await this.portal.postBilling(snapshot.report)) as { databases?: number };
      this.log.info("billing snapshot posted on retry", { databases: answer?.databases ?? null });
      return typeof answer?.databases === "number" ? answer.databases : null;
    }
  }

  private heartbeatBody(): Record<string, unknown> {
    const total = totalmem();
    return {
      hostname: hostname(),
      osName: process.platform === "win32" ? "Windows" : "Linux",
      osVersion: process.version,
      agentVersion: AGENT_VERSION,
      reportId: `agent-${Date.now()}-${process.pid}`,
      collectedAt: new Date().toISOString(),
      schemaVersion: 1,
      status: "ok",
      intervalSeconds: this.config.intervalSeconds,
      summary: {
        cpuCores: cpus().length,
        memoryGb: Math.round((total / 1024 ** 3) * 10) / 10,
        freeMemoryGb: Math.round((freemem() / 1024 ** 3) * 10) / 10,
        collector: "tasktornado-agent",
        billingTargets: this.state.billing?.targets.length ?? 0,
      },
      payload: {},
    };
  }
}
