import fs from "node:fs";
import path from "node:path";

const REDACTION_RULES: [RegExp, string][] = [
  [/nvapi-[A-Za-z0-9_-]{8,}/g, "nvapi-***REDACTED***"],
  [/xkeysib-[A-Za-z0-9_-]{12,}/g, "xkeysib-***REDACTED***"],
  [/AIza[0-9A-Za-z-_]{30,}/g, "AIza***REDACTED***"],
  [/AKIA[0-9A-Z]{16}/g, "AKIA***REDACTED***"],
  [/("?(?:password|new_password|api_key|api_secret|delta_api_secret|nvidia_api_key|operator_token|access_token)"?\s*:\s*")[^"]+(")/gi, "$1***REDACTED***$2"],
  [/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, "$1***REDACTED***"],
  [/(https?:\/\/)([^:@\s]+):([^@\s]+)@/gi, "$1***:***@"],
];

export function sanitizeText(input: string): string {
  let out = input;
  for (const [pattern, replacement] of REDACTION_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function safeCsvCell(value: unknown): string {
  const str = sanitizeText(String(value ?? ""));
  const trimmed = str.trimStart();
  const neutral = /^[=+\-@\t\r]/.test(trimmed) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutral)) {
    return `"${neutral.replace(/"/g, '""')}"`;
  }
  return neutral;
}

export function escapeHtml(input: string): string {
  return sanitizeText(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function assertAttachmentsSafe(filePaths: string[], maxAttachmentBytes = 15 * 1024 * 1024): void {
  const blockedExt = new Set([".db", ".sqlite", ".sqlite3", ".duckdb", ".pem", ".key", ".env"]);
  for (const fp of filePaths) {
    const ext = path.extname(fp).toLowerCase();
    if (blockedExt.has(ext)) {
      throw new Error(`Blocked sensitive file type in QA attachments: ${fp}`);
    }
    if (!fs.existsSync(fp)) continue;
    const stat = fs.lstatSync(fp);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink attachment: ${fp}`);
    }
    if (stat.size > maxAttachmentBytes) {
      throw new Error(`Attachment exceeds wire budget (${stat.size} bytes): ${fp}`);
    }
  }
}

export function trustedHttpsUrl(raw: string, allowPages = false): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const hostOk =
      parsed.hostname === "github.com" ||
      (allowPages && (parsed.hostname === "github.com" || parsed.hostname.endsWith(".github.io")));
    if (parsed.protocol !== "https:" || !hostOk || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return "";
    }
    return trimmed;
  } catch {
    return "";
  }
}
