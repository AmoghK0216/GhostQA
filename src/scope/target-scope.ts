import { isIP } from "node:net";

export interface TargetScopeInput {
  readonly profile: "public" | "localhost";
  readonly targetUrl: string;
  readonly authorized: boolean;
  readonly pathPrefix?: string;
  readonly assetOrigins?: readonly string[];
  readonly excludedPaths?: readonly string[];
  /** Known GhostQA service and runtime ports, supplied by the caller. */
  readonly reservedPorts?: readonly number[];
}
export interface TargetScope {
  readonly profile: "public" | "localhost";
  readonly targetUrl: string;
  readonly origin: string;
  readonly pathPrefix: string;
  readonly assetOrigins: readonly string[];
  readonly excludedPaths: readonly string[];
  readonly authorized: true;
}
export type TargetScopeResult = { readonly ok: true; readonly scope: TargetScope } |
  { readonly ok: false; readonly reason: "authorization-required" | "invalid-profile" | "invalid-target" | "invalid-origin" | "invalid-path" | "invalid-exclusion" | "invalid-assets" | "reserved-port" };

function canonicalPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 1 || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") ||
      /[\\?#\u0000-\u0020\u007f]/.test(value) || /%(?:2f|5c|2e|25)/i.test(value) || /%(?![a-f0-9]{2})/i.test(value)) return null;
  const normalized = value.replace(/%([a-f0-9]{2})/gi, (_match, hex: string) => {
    const character = String.fromCharCode(parseInt(hex, 16));
    return /^[a-z0-9\-_~]$/i.test(character) ? character : `%${hex.toUpperCase()}`;
  });
  try { return new URL(normalized, "http://scope.invalid").pathname === normalized && !normalized.split("/").some((part) => part === "." || part === "..") ? normalized : null; } catch { return null; }
}
function contains(prefix: string, path: string): boolean {
  return prefix === "/" || path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}
function publicHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host.endsWith(".") || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) return false;
  // Public IPv6 literal admission is deferred until its address policy is implemented by the isolated runner.
  if (host.startsWith("[")) return false;
  if (isIP(host) === 4) {
    const [a, b, c] = host.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) ||
      (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  return host.length <= 253 && host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}
function parseUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048 || value.trim() !== value || /[\\?#\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const raw = value.match(/^https?:\/\/([^/?#]+)(\/[^?#]*)?$/i);
    if (!raw || raw[1].includes("@")) return null;
    const path = canonicalPath(raw[2] || "/");
    if (path === null) return null;
    const url = new URL(value);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return null;
    url.pathname = path;
    return url;
  } catch { return null; }
}
function explicitPort(value: string): number | null {
  const authority = value.match(/^https?:\/\/([^/]+)/i)?.[1];
  const match = authority?.match(/:(\d+)$/);
  if (!match) return null;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** Validate and canonicalize a proposed scope without resolving DNS or dispatching traffic. */
export function validateTargetScope(input: TargetScopeInput): TargetScopeResult {
  if (!input || input.authorized !== true) return { ok: false, reason: "authorization-required" };
  if (input.profile !== "public" && input.profile !== "localhost") return { ok: false, reason: "invalid-profile" };
  const target = parseUrl(input.targetUrl);
  if (!target) return { ok: false, reason: "invalid-target" };
  let localPort: number | null = null;
  if (input.profile === "localhost") {
    const port = explicitPort(input.targetUrl);
    if (!/^https?:\/\/(?:127\.0\.0\.1|\[::1\]):\d+(?:\/|$)/i.test(input.targetUrl) || (target.hostname !== "127.0.0.1" && target.hostname !== "[::1]") || port === null) return { ok: false, reason: "invalid-origin" };
    if (!Array.isArray(input.reservedPorts) || input.reservedPorts.some((item) => !Number.isInteger(item) || item < 1 || item > 65535)) return { ok: false, reason: "reserved-port" };
    if (input.reservedPorts.includes(port)) return { ok: false, reason: "reserved-port" };
    localPort = port;
  } else if (!publicHost(target.hostname)) return { ok: false, reason: "invalid-origin" };
  const prefix = canonicalPath(input.pathPrefix ?? "/");
  if (prefix === null || !contains(prefix, target.pathname)) return { ok: false, reason: "invalid-path" };
  const rawExclusions = input.excludedPaths ?? [];
  if (!Array.isArray(rawExclusions) || rawExclusions.length > 100) return { ok: false, reason: "invalid-exclusion" };
  const exclusions = rawExclusions.map(canonicalPath);
  if (exclusions.some((path) => path === null || !contains(prefix, path) || contains(path, target.pathname)) || new Set(exclusions).size !== exclusions.length) return { ok: false, reason: "invalid-exclusion" };
  const assets = input.assetOrigins ?? [];
  if (!Array.isArray(assets) || assets.length > 20 || (input.profile === "localhost" && assets.length > 0)) return { ok: false, reason: "invalid-assets" };
  const origins: string[] = [];
  for (const value of assets) {
    const asset = parseUrl(value);
    if (!asset || asset.pathname !== "/" || !publicHost(asset.hostname) || asset.origin === target.origin || origins.includes(asset.origin)) return { ok: false, reason: "invalid-assets" };
    origins.push(asset.origin);
  }
  const origin = localPort === null ? target.origin : `${target.protocol}//${target.hostname}:${localPort}`;
  return { ok: true, scope: { profile: input.profile, targetUrl: `${origin}${target.pathname}`, origin, pathPrefix: prefix, assetOrigins: origins, excludedPaths: exclusions as string[], authorized: true } };
}
