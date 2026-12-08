import { accessSync, appendFileSync, constants, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const DEFAULT_DIR = "/var/log/redmine-mcp";
const FALLBACK_DIR = join(homedir(), ".redmine-mcp-logs");

/** Values whose contents must never reach the log. */
const SECRET_KEYS = /api[-_]?key|token|password|secret/i;

function tryDir(dir: string): string | null {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return dir;
  } catch {
    return null;
  }
}

const wantedDir = process.env.REDMINE_MCP_LOG_DIR ?? DEFAULT_DIR;

// Resolved once at startup. /var/log is root-owned, so if nobody created the
// directory for us, fall back to home rather than lose the logs.
export const logDir = tryDir(wantedDir) ?? tryDir(FALLBACK_DIR);
if (logDir && logDir !== wantedDir) {
  console.error(`redmine-mcp: ${wantedDir} is not writable, logging to ${logDir}`);
}

/** One file per local calendar day, e.g. redmine-mcp-2026-12-08.log. */
export function logFileFor(date = new Date()): string | null {
  if (!logDir) return null;
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  return join(logDir, `redmine-mcp-${d}.log`);
}

let warned = false;

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? "[redacted]" : redact(v)]),
    );
  }
  return value;
}

/**
 * Append one JSON line. Never writes to stdout — stdout is the MCP stdio
 * transport, and anything printed there corrupts the protocol stream.
 */
export function log(
  level: "info" | "warn" | "error",
  event: string,
  data: Record<string, unknown> = {},
): void {
  const logFile = logFileFor();
  if (!logFile) {
    if (!warned) {
      warned = true;
      console.error(`redmine-mcp: no writable log directory (${wantedDir}, ${FALLBACK_DIR})`);
    }
    return;
  }
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...(redact(data) as Record<string, unknown>),
  });
  try {
    appendFileSync(logFile, line + "\n");
  } catch (err) {
    if (!warned) {
      warned = true;
      console.error(`redmine-mcp: log write failed: ${err instanceof Error ? err.message : err}`);
    }
  }
}

export function errorInfo(err: unknown): Record<string, unknown> {
  return err instanceof Error
    ? { error: err.message, error_type: err.name, ...("status" in err ? { status: err.status } : {}) }
    : { error: String(err) };
}
