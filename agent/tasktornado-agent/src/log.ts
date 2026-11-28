import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

/**
 * One log, two destinations: the console (which the service manager captures)
 * and a file an operator can open without a terminal.
 *
 * It rotates itself at 5 MB, keeping one previous file. A billing agent that
 * fails every hour writes a line per run; unbounded growth on a POS server's
 * system drive is a support call nobody wants.
 */

const LIMIT_BYTES = 5 * 1024 * 1024;

export type Logger = {
  info: (message: string, extra?: unknown) => void;
  warn: (message: string, extra?: unknown) => void;
  error: (message: string, extra?: unknown) => void;
  recent: (lines?: number) => string[];
};

function stamp(): string {
  return new Date().toISOString();
}

function describe(extra: unknown): string {
  if (extra === undefined) return "";
  if (extra instanceof Error) return ` ${extra.message}`;
  try {
    const text = typeof extra === "string" ? extra : JSON.stringify(extra);
    return text ? ` ${text.slice(0, 600)}` : "";
  } catch {
    return "";
  }
}

export function createLogger(file: string | null, sink: (line: string) => void = console.log): Logger {
  const buffer: string[] = [];

  function write(level: string, message: string, extra?: unknown): void {
    const line = `${stamp()} ${level.toUpperCase()} ${message}${describe(extra)}`;
    buffer.push(line);
    if (buffer.length > 400) buffer.shift();
    sink(line);

    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      if (existsSync(file) && statSync(file).size > LIMIT_BYTES) {
        renameSync(file, `${file}.1`);
      }
      appendFileSync(file, `${line}\n`, "utf8");
    } catch {
      // A log that throws would take the run with it.
    }
  }

  return {
    info: (message, extra) => write("info", message, extra),
    warn: (message, extra) => write("warn", message, extra),
    error: (message, extra) => write("error", message, extra),
    recent: (lines = 60) => buffer.slice(-lines),
  };
}
