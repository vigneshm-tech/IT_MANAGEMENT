import type { AgentConfig } from "./config.js";
import type { Logger } from "./log.js";

/**
 * Everything this agent knows about the portal's HTTP surface.
 *
 * Two calls: check in (which answers with orders and, once configured, the
 * databases to read) and post the billing snapshot. Both are agent-initiated —
 * a hosted portal cannot reach into a POS network — so "two-way" means the
 * answer to check-in, not a socket.
 */

export type AgentBillingTarget = {
  id: string;
  name: string;
  engine: "sqlserver" | "mysql";
  host: string;
  port: number;
  username: string;
  password: string;
  databases: string[];
  lookbackDays: number;
  tables: {
    sale: string;
    store: string;
    storeCol: string;
    billDateCol: string;
    billTimeCol: string;
  };
};

export type AgentBilling = {
  enabled: boolean;
  intervalSeconds: number;
  lookbackDays: number;
  targets: AgentBillingTarget[];
};

export type CheckIn = {
  agent: {
    id: string;
    hostname: string;
    enabled: boolean;
    intervalSeconds: number;
    window: { start: string; end: string } | null;
  };
  nextInSeconds: number;
  collect: string[];
  runRequested: boolean;
  billing?: AgentBilling;
};

export class PortalError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const AGENT_VERSION = "2.0.0";

export class Portal {
  private readonly base: string;
  private readonly key: string;

  constructor(
    config: Pick<AgentConfig, "apiUrl" | "apiKey">,
    private readonly log: Logger,
  ) {
    this.base = config.apiUrl.replace(/\/+$/, "");
    this.key = config.apiKey;
  }

  async checkIn(body: Record<string, unknown>): Promise<CheckIn> {
    const response = await this.request("POST", "/api/v1/agents/checkin", body);
    return response as CheckIn;
  }

  /** Posts the whole snapshot. The portal replaces the previous one. */
  async postBilling(payload: unknown): Promise<Record<string, unknown>> {
    return (await this.request("POST", "/api/v1/agents/billing", payload)) as Record<string, unknown>;
  }

  private async request(method: string, path: string, body: unknown): Promise<unknown> {
    const url = `${this.base}${path}`;
    let lastError: unknown = null;

    // Two attempts: a POS uplink drops packets, and a retry that fails again is
    // still cheaper than a support ticket saying "it never posted".
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const response = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${this.key}`,
            "content-type": "application/json",
            "user-agent": `tasktornado-agent/${AGENT_VERSION} (${process.platform})`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45_000),
        });

        const text = await response.text();
        let parsed: unknown = null;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = null;
        }

        if (!response.ok) {
          const error = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
          const message = error?.message ?? `HTTP ${response.status}`;
          // 4xx will not change on a retry; a wrong key must be reported at once.
          if (response.status < 500 && response.status !== 429) {
            throw new PortalError(response.status, error?.code ?? "request_failed", message);
          }
          lastError = new PortalError(response.status, error?.code ?? "request_failed", message);
        } else {
          return (parsed as { data?: unknown } | null)?.data ?? parsed;
        }
      } catch (cause) {
        if (cause instanceof PortalError && cause.status < 500) throw cause;
        lastError = cause;
      }

      if (attempt === 1) {
        this.log.warn(`${method} ${path} failed, retrying once`, lastError);
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }

    if (lastError instanceof PortalError) throw lastError;
    throw new PortalError(0, "network", (lastError as Error)?.message ?? "The portal could not be reached.");
  }
}
