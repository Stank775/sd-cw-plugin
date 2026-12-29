export const DEFAULT_HOST = "http://localhost:5201";

export class HostError extends Error {
  override readonly name = "HostError";

  constructor(message: string) {
    super(message);
  }
}

/**
 * Accepts the forms people commonly paste from the browser, for example
 * "controller.local:5201" or "http://controller.local:5201/grid.html", and
 * returns the HTTP origin used by the grid controller API.
 */
export function normalizeHost(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HostError("请输入 CharacterWorks 的网格控制器地址。");
  }

  let input = raw.trim();
  if (!input) {
    throw new HostError("请输入 CharacterWorks 的网格控制器地址。");
  }
  if (input.length > 2048) {
    throw new HostError("控制器地址过长，请检查后重试。");
  }

  // Be forgiving when someone omits the scheme, e.g. "controller.local:5201".
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    input = `http://${input}`;
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HostError("地址格式无效。示例：http://controller.local:5201");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HostError("仅支持 http:// 或 https:// 地址。");
  }
  if (!url.hostname) {
    throw new HostError("地址中缺少主机名或 IP。");
  }
  if (url.username || url.password) {
    throw new HostError("地址中不支持包含用户名或密码。");
  }

  // The controller always serves both grid.html and its JSON API from "/".
  return url.origin;
}

/** Reads a previously saved host, falling back to the localhost default. */
export function hostFromSettings(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    return DEFAULT_HOST;
  }
  try {
    return normalizeHost(raw);
  } catch {
    return DEFAULT_HOST;
  }
}
