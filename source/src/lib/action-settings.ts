import type { GridCell, GridInfo } from "./cw-client.ts";

export type GridActionSettings = {
  gridName?: string;
  column?: number;
  row?: number;
  cellText?: string;
  cellKey?: string;
  cellColor?: number[];
  label?: string;
  fontSize?: number;
  missing?: boolean;
};

export type GlobalSettings = {
  host?: string;
  port?: number;
  insecureUpdate?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Keeps only known, well-typed fields from settings persisted by Stream Deck. */
export function sanitizeActionSettings(raw: unknown): GridActionSettings {
  if (!isRecord(raw)) {
    return {};
  }
  const settings: GridActionSettings = {};
  if (typeof raw.gridName === "string" && raw.gridName.length > 0) {
    settings.gridName = raw.gridName;
  }
  if (isNonNegativeInteger(raw.column)) {
    settings.column = raw.column;
  }
  if (isNonNegativeInteger(raw.row)) {
    settings.row = raw.row;
  }
  if (typeof raw.cellText === "string") {
    settings.cellText = raw.cellText;
  }
  if (typeof raw.cellKey === "string") {
    settings.cellKey = raw.cellKey;
  }
  if (Array.isArray(raw.cellColor) && raw.cellColor.length >= 3) {
    const color = raw.cellColor.slice(0, 3);
    if (color.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
      settings.cellColor = color.map((channel) => Math.min(255, Math.max(0, Math.round(channel as number))));
    }
  }
  if (typeof raw.label === "string") {
    settings.label = raw.label;
  }
  if (typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)) {
    settings.fontSize = Math.round(raw.fontSize);
  }
  if (raw.missing === true) {
    settings.missing = true;
  }
  return settings;
}

export function sanitizeGlobalSettings(raw: unknown): GlobalSettings {
  if (!isRecord(raw)) {
    return {};
  }
  const settings: GlobalSettings = {};
  if (typeof raw.host === "string") {
    settings.host = raw.host;
  }
  if (isNonNegativeInteger(raw.port) && (raw.port as number) >= 1 && (raw.port as number) <= 65535) {
    settings.port = raw.port as number;
  }
  if (raw.insecureUpdate === true) {
    settings.insecureUpdate = true;
  }
  return settings;
}

export function hasBinding(settings: GridActionSettings): boolean {
  return (
    typeof settings.gridName === "string" &&
    settings.gridName.length > 0 &&
    isNonNegativeInteger(settings.column) &&
    isNonNegativeInteger(settings.row)
  );
}

export function sameBinding(left: GridActionSettings, right: GridActionSettings): boolean {
  return (
    hasBinding(left) &&
    left.gridName === right.gridName &&
    left.column === right.column &&
    left.row === right.row
  );
}

export function findGrid(catalogGrids: GridInfo[], name: string | undefined): GridInfo | undefined {
  return name === undefined ? undefined : catalogGrids.find((grid) => grid.name === name);
}

export function findCell(grid: GridInfo | undefined, column: number | undefined, row: number | undefined): GridCell | undefined {
  if (!grid || column === undefined || row === undefined) {
    return undefined;
  }
  return grid.cells.find((cell) => cell.position[0] === column && cell.position[1] === row);
}

/**
 * Returns settings with the latest text/color snapshot from the catalog, or
 * marks the binding as missing when the cell no longer exists.
 */
export function reconcileWithCatalog(
  settings: GridActionSettings,
  grids: GridInfo[],
): { settings: GridActionSettings; changed: boolean; missing: boolean } {
  if (!hasBinding(settings)) {
    return { settings, changed: false, missing: false };
  }
  const grid = findGrid(grids, settings.gridName);
  const cell = findCell(grid, settings.column, settings.row);
  if (!cell) {
    const missing = settings.missing === true;
    return { settings: missing ? settings : { ...settings, missing: true }, changed: !missing, missing: true };
  }
  const next: GridActionSettings = {
    ...settings,
    cellText: cell.text,
    cellKey: cell.key,
    cellColor: [...cell.color],
  };
  delete next.missing;
  const changed =
    settings.missing === true ||
    settings.cellText !== next.cellText ||
    settings.cellKey !== next.cellKey ||
    settings.cellColor?.join(",") !== next.cellColor?.join(",");
  return { settings: next, changed, missing: false };
}
