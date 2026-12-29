export type RGB = [number, number, number];

export interface GridCell {
  position: [number, number];
  text: string;
  key: string;
  color: RGB;
}

export interface GridInfo {
  name: string;
  size: [number, number];
  cells: GridCell[];
}

export interface Catalog {
  host: string;
  fetchedAt: number;
  grids: GridInfo[];
}

export interface CharacterWorksWarning {
  code: string;
  description: string;
}

export type CharacterWorksErrorCode =
  | "timeout"
  | "network"
  | "http"
  | "invalid-response"
  | "invalid-data"
  | "remote";

export class CharacterWorksError extends Error {
  override readonly name = "CharacterWorksError";
  readonly code: CharacterWorksErrorCode;
  readonly remoteCode?: string;

  constructor(code: CharacterWorksErrorCode, message: string, cause?: unknown, remoteCode?: string) {
    super(message, cause === undefined ? undefined : { cause });
    this.code = code;
    this.remoteCode = remoteCode;
  }
}

export const DEFAULT_CELL_COLOR: RGB = [98, 108, 122];
export const DEFAULT_REQUEST_TIMEOUT_MS = 7_000;
export const MAX_GRID_COLUMNS = 64;
export const MAX_GRID_ROWS = 128;

const MAX_RESPONSE_CHARS = 8_000_000;
const RETRYABLE_HTTP_STATUS = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [600, 1200];

type FetchLike = typeof fetch;
type JsonRecord = Record<string, unknown>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseColor(value: unknown): RGB | null {
  if (!Array.isArray(value) || value.length < 3) {
    return null;
  }
  const channels = value.slice(0, 3);
  if (!channels.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
    return null;
  }
  return channels.map((channel) => clamp(Math.round(channel as number), 0, 255)) as RGB;
}

function describeErrorCause(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== undefined && current !== null; depth += 1) {
    if (isRecord(current)) {
      const code = current.code;
      if (typeof code === "string") {
        switch (code) {
          case "ECONNREFUSED":
            return "连接被拒绝";
          case "ENOTFOUND":
            return "找不到主机";
          case "EHOSTUNREACH":
          case "ENETUNREACH":
            return "网络不可达";
          case "ECONNRESET":
            return "连接被重置";
          case "ETIMEDOUT":
            return "连接超时";
        }
      }
      current = current.cause;
    } else {
      break;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message.slice(0, 140);
  }
  return "网络请求失败";
}

function readMessages(value: unknown): CharacterWorksWarning[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const messages: CharacterWorksWarning[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }
    const code = typeof item.code === "string" ? item.code : "unknown";
    const description =
      typeof item.description === "string"
        ? item.description
        : typeof item.message === "string"
          ? item.message
          : "";
    messages.push({ code, description });
  }
  return messages;
}

function summarizeMessages(messages: CharacterWorksWarning[]): string {
  return messages
    .map((message) => message.description || message.code)
    .filter(Boolean)
    .join("；");
}

function parseJson(text: string): unknown {
  if (text.length > MAX_RESPONSE_CHARS) {
    throw new CharacterWorksError("invalid-response", "CharacterWorks 返回的数据过大，已中止处理。");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CharacterWorksError("invalid-response", "CharacterWorks 返回了无法解析的数据，请确认控制器版本与地址。");
  }
}

export function parseGridNamesResponse(data: JsonRecord): string[] {
  if (!Array.isArray(data.grids)) {
    throw new CharacterWorksError("invalid-data", "CharacterWorks 的网格列表格式不正确。");
  }
  const seen = new Set<string>();
  const names: string[] = [];
  for (const value of data.grids) {
    if (typeof value === "string" && !seen.has(value)) {
      seen.add(value);
      names.push(value);
    }
  }
  return names;
}

/**
 * Normalizes a "list_grid_cells" response into a dense grid model.
 * The controller's own web page iterates every entry in `grids`, so we do too.
 */
export function parseGridCellsResponse(gridName: string, data: JsonRecord): GridInfo {
  if (!Array.isArray(data.grids)) {
    throw new CharacterWorksError("invalid-data", `CharacterWorks 返回的“${gridName}”网格格式不正确。`);
  }

  const rawGrids = data.grids.filter(isRecord);
  let columns = 0;
  let rows = 0;
  const firstSize = rawGrids[0]?.size;
  if (Array.isArray(firstSize) && isNonNegativeInteger(firstSize[0]) && isNonNegativeInteger(firstSize[1])) {
    columns = firstSize[0];
    rows = firstSize[1];
  }

  const cellsByPosition = new Map<string, GridCell>();
  for (const rawGrid of rawGrids) {
    if (!Array.isArray(rawGrid.cells)) {
      continue;
    }
    for (const rawCell of rawGrid.cells) {
      if (!isRecord(rawCell) || !Array.isArray(rawCell.position)) {
        continue;
      }
      const [x, y] = rawCell.position;
      if (!isNonNegativeInteger(x) || !isNonNegativeInteger(y)) {
        continue;
      }
      const text = typeof rawCell.text === "string" ? rawCell.text : "";
      const key = typeof rawCell.key === "string" ? rawCell.key : "";
      const color = parseColor(rawCell.color) ?? [...DEFAULT_CELL_COLOR];
      cellsByPosition.set(`${x},${y}`, { position: [x, y], text, key, color });
      columns = Math.max(columns, x + 1);
      rows = Math.max(rows, y + 1);
    }
  }

  const cells = [...cellsByPosition.values()].sort(
    (left, right) => left.position[1] - right.position[1] || left.position[0] - right.position[0],
  );

  return {
    name: gridName,
    size: [Math.min(columns, MAX_GRID_COLUMNS), Math.min(rows, MAX_GRID_ROWS)],
    cells,
  };
}

export class CharacterWorksClient {
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;

  constructor(options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}) {
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  async listGridNames(host: string): Promise<string[]> {
    const data = await this.#post(host, { action: "list_grid_names" });
    return parseGridNamesResponse(data);
  }

  async listGridCells(host: string, gridName: string): Promise<GridInfo> {
    const data = await this.#post(host, { action: "list_grid_cells", grid: gridName });
    return parseGridCellsResponse(gridName, data);
  }

  async listCatalog(host: string): Promise<Catalog> {
    const names = await this.listGridNames(host);
    const grids = await Promise.all(names.map((name) => this.listGridCells(host, name)));
    return { host, fetchedAt: Date.now(), grids };
  }

  async activateGridCell(
    host: string,
    gridName: string,
    column: number,
    row: number,
  ): Promise<CharacterWorksWarning[]> {
    if (!isNonNegativeInteger(column) || !isNonNegativeInteger(row)) {
      throw new CharacterWorksError("invalid-data", "网格按钮坐标无效。");
    }
    const data = await this.#post(host, {
      action: "activate_grid_cell",
      grid: gridName,
      cell: [column, row],
    });
    return readMessages(data.warnings);
  }

  async #post(host: string, command: Record<string, unknown>): Promise<JsonRecord> {
    const endpoint = `${host.replace(/\/+$/, "")}/`;
    const maxAttempts = RETRY_DELAYS_MS.length + 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.#timeoutMs);

      let response: Response;
      let text: string;
      try {
        response = await this.#fetch(endpoint, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json; charset=utf-8",
          },
          body: JSON.stringify(command),
          signal: controller.signal,
        });
        text = await response.text();
      } catch (error) {
        clearTimeout(timer);
        if (error instanceof CharacterWorksError) {
          throw error;
        }
        if (timedOut) {
          throw new CharacterWorksError(
            "timeout",
            `连接 ${host} 超时（${Math.round(this.#timeoutMs / 1000)} 秒），请检查网络或控制器地址。`,
            error,
          );
        }
        throw new CharacterWorksError("network", `无法连接 CharacterWorks（${host}）：${describeErrorCause(error)}。`, error);
      }
      clearTimeout(timer);

      let data: unknown;
      try {
        data = parseJson(text);
      } catch (error) {
        if (!response.ok) {
          throw new CharacterWorksError("http", `CharacterWorks 返回 HTTP ${response.status}。`, error);
        }
        throw error;
      }

      if (!isRecord(data)) {
        throw new CharacterWorksError("invalid-response", "CharacterWorks 返回的数据格式不正确。");
      }

      if (!response.ok) {
        const status = response.status;
        const detail = summarizeMessages(readMessages(data.errors));
        const message = detail
          ? `CharacterWorks 返回 HTTP ${status}：${detail}`
          : `CharacterWorks 返回 HTTP ${status}。`;
        if (RETRYABLE_HTTP_STATUS.has(status) && attempt < RETRY_DELAYS_MS.length) {
          await sleep(RETRY_DELAYS_MS[attempt]);
          continue;
        }
        throw new CharacterWorksError("http", message);
      }

      if (data.result !== "success") {
        const messages = readMessages(data.errors);
        const detail = summarizeMessages(messages);
        throw new CharacterWorksError(
          "remote",
          detail ? `CharacterWorks 拒绝了请求：${detail}` : "CharacterWorks 拒绝了请求（未提供错误详情）。",
          undefined,
          messages[0]?.code,
        );
      }

      return data;
    }

    throw new CharacterWorksError("http", "CharacterWorks 暂时不可用，请稍后重试。");
  }
}
