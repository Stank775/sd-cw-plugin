export const DEFAULT_HOST = "localhost";
export const DEFAULT_PORT = 5201;

export class HostError extends Error {
  override readonly name = "HostError";

  constructor(message: string) {
    super(message);
  }
}

interface ParsedHost {
  protocol: "http" | "https";
  hostname: string;
  port?: number;
}

/** Parses a port from a numeric string, falling back to the default port. */
function parsePortText(text: string): number {
  if (!/^\d+$/.test(text)) {
    return DEFAULT_PORT;
  }
  const value = Number.parseInt(text, 10);
  return value >= 1 && value <= 65535 ? value : DEFAULT_PORT;
}

/**
 * Accepts the forms people commonly type or paste, for example "localhost",
 * "http://controller.local:5201/grid.html", or "[fd00::1]:5201", and returns
 * the protocol, hostname and (optionally) the port. The port is only read from
 * the address as a fallback; the UI keeps the port in its own field.
 */
function parseHostInput(raw: string): ParsedHost {
  let input = raw.trim();
  if (input.length > 2048) {
    throw new HostError("控制器地址过长，请检查后重试。");
  }

  let protocol: "http" | "https" = "http";
  const schemeMatch = input.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== "http" && scheme !== "https") {
      throw new HostError("仅支持 http:// 或 https:// 地址。");
    }
    protocol = scheme;
    input = input.slice(schemeMatch[0].length);
  }

  const authorityEnd = input.search(/[/?#]/);
  const authority = authorityEnd >= 0 ? input.slice(0, authorityEnd) : input;

  if (authority.includes("@")) {
    throw new HostError("地址中不支持包含用户名或密码。");
  }

  let hostname = authority;
  let port: number | undefined;
  let ipv6 = false;
  if (hostname.startsWith("[")) {
    const close = hostname.indexOf("]");
    if (close < 0) {
      throw new HostError("地址格式无效。");
    }
    hostname = hostname.slice(1, close);
    ipv6 = true;
    const rest = authority.slice(close + 1);
    if (rest.startsWith(":")) {
      port = parsePortText(rest.slice(1));
    }
  } else {
    const colon = hostname.lastIndexOf(":");
    if (colon >= 0) {
      const maybePort = hostname.slice(colon + 1);
      if (/^\d+$/.test(maybePort)) {
        port = parsePortText(maybePort);
        hostname = hostname.slice(0, colon);
      }
    }
  }

  hostname = hostname.trim();
  if (!hostname) {
    throw new HostError("请输入 CharacterWorks 的网格控制器地址。");
  }
  if (/\s/.test(hostname)) {
    throw new HostError("地址格式无效，请勿包含空格。");
  }
  if (!ipv6 && hostname.includes(":")) {
    throw new HostError("地址格式无效。IPv6 地址请使用方括号，如 [fd00::1]。");
  }
  if (hostname.includes("/") || hostname.includes("\\")) {
    throw new HostError("地址格式无效。");
  }

  return { protocol, hostname, port };
}

/** Formats a hostname for use in a URL, wrapping IPv6 addresses in brackets. */
function formatHostname(hostname: string): string {
  return hostname.includes(":") ? `[${hostname}]` : hostname;
}

/** Normalizes the address part (without port) into "protocol://hostname". */
export function normalizeHost(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new HostError("请输入 CharacterWorks 的网格控制器地址。");
  }
  const parsed = parseHostInput(raw);
  return `${parsed.protocol}://${formatHostname(parsed.hostname)}`;
}

/** Normalizes a port, falling back to the default when missing or invalid. */
export function normalizePort(raw: unknown): number {
  let value: number | undefined;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    value = Number.parseInt(raw.trim(), 10);
  }
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : DEFAULT_PORT;
}

/** Combines a normalized address with a port into the HTTP origin used by the API. */
export function buildOrigin(host: string, port: number): string {
  const parsed = parseHostInput(host);
  return `${parsed.protocol}://${formatHostname(parsed.hostname)}:${normalizePort(port)}`;
}

/** Reads the hostname shown in the property inspector for a full origin. */
export function hostnameFromHost(host: string): string {
  try {
    return parseHostInput(host).hostname;
  } catch {
    return DEFAULT_HOST;
  }
}

/** Reads the port shown in the property inspector for a full origin. */
export function portFromHost(host: string): number {
  try {
    return parseHostInput(host).port ?? DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

/**
 * Builds the API origin from saved settings, falling back to the localhost
 * default and preferring an explicitly saved port over one embedded in a
 * legacy full address.
 */
export function originFromSettings(hostRaw: unknown, portRaw: unknown): string {
  let parsed: ParsedHost;
  if (typeof hostRaw === "string" && hostRaw.trim() !== "") {
    try {
      parsed = parseHostInput(hostRaw);
    } catch {
      parsed = { protocol: "http", hostname: DEFAULT_HOST };
    }
  } else {
    parsed = { protocol: "http", hostname: DEFAULT_HOST };
  }
  const port = normalizePort(portRaw ?? parsed.port);
  return buildOrigin(`${parsed.protocol}://${formatHostname(parsed.hostname)}`, port);
}
