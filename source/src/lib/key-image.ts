import { DEFAULT_CELL_COLOR, type RGB } from "./cw-client.ts";

export const KEY_SIZE = 144;
export const KEY_TOP_BAR_HEIGHT = 14;

const KEY_PADDING_X = 10;
const KEY_TEXT_WIDTH = KEY_SIZE - KEY_PADDING_X * 2;
const KEY_TEXT_TOP = KEY_TOP_BAR_HEIGHT + 10;
const KEY_MIN_FONT_SIZE = 12;
const KEY_FONT_SIZE_MIN = 10;
const KEY_FONT_SIZE_MAX = 30;
const FONT_SIZES = [21, 20, 19, 18, 17, 16, 15, 14, 13, 12];
const LINE_HEIGHT_FACTOR = 1.28;
const FONT_FAMILY = "Microsoft YaHei, PingFang SC, Noto Sans SC, Segoe UI, sans-serif";

export interface KeyLabelModel {
  lines: string[];
  badge: string | null;
  actionCount: number;
  custom: boolean;
}

export interface KeyImageInput {
  text?: string;
  color?: readonly number[] | null;
  label?: string;
  fontSize?: number;
}

interface TextLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  top: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Collapses repeated copies of an action and discards blank lines. */
export function dedupeTextLines(text: string | undefined): string[] {
  if (typeof text !== "string") {
    return [];
  }
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/[ \t\u3000]+/g, " ").trim();
    if (!line || seen.has(line)) {
      continue;
    }
    seen.add(line);
    lines.push(line);
  }
  return lines;
}

export function normalizeKeyColor(color: readonly number[] | null | undefined): RGB {
  if (!Array.isArray(color) || color.length < 3) {
    return [...DEFAULT_CELL_COLOR];
  }
  const channels = color.slice(0, 3);
  if (!channels.every((channel) => typeof channel === "number" && Number.isFinite(channel))) {
    return [...DEFAULT_CELL_COLOR];
  }
  return channels.map((channel) => clamp(Math.round(channel as number), 0, 255)) as RGB;
}

/**
 * Decides what a key shows. A user label always wins. Otherwise up to three
 * distinct actions are shown in full; larger groups show their first two
 * actions plus a "共 N 项" badge. This keeps an 18-action cell readable.
 */
export function describeKeyLabel(text: string | undefined, label: string | undefined): KeyLabelModel {
  const customLines = dedupeTextLines(label);
  const actionLines = dedupeTextLines(text);
  if (customLines.length > 0) {
    return { lines: customLines, badge: null, actionCount: actionLines.length, custom: true };
  }
  if (actionLines.length === 0) {
    return { lines: ["未命名按钮"], badge: null, actionCount: 0, custom: false };
  }
  if (actionLines.length <= 3) {
    return { lines: actionLines, badge: null, actionCount: actionLines.length, custom: false };
  }
  return {
    lines: actionLines.slice(0, 2),
    badge: `共${actionLines.length}项`,
    actionCount: actionLines.length,
    custom: false,
  };
}

/** Approximate rendered width; CJK characters occupy one em. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (/\s/u.test(character)) {
      em += 0.3;
    } else if (codePoint >= 0x2e80) {
      // CJK ideographs, full-width punctuation, kana, hangul, emoji.
      em += 1;
    } else if (character === "i" || character === "l" || character === "I") {
      em += 0.27;
    } else if (character === "m" || character === "w" || character === "M" || character === "W") {
      em += 0.86;
    } else if (/[A-Z]/.test(character)) {
      em += 0.66;
    } else if (/[a-z0-9]/.test(character)) {
      em += 0.56;
    } else if (/[.,:;'!|]/.test(character)) {
      em += 0.3;
    } else {
      em += 0.55;
    }
  }
  return em * fontSize;
}

function splitAtoms(line: string): string[] {
  const atoms: string[] = [];
  let asciiRun = "";
  const flush = (): void => {
    if (asciiRun) {
      atoms.push(asciiRun);
      asciiRun = "";
    }
  };
  for (const character of line) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (/\s/u.test(character)) {
      flush();
      if (atoms.length > 0 && atoms[atoms.length - 1] !== " ") {
        atoms.push(" ");
      }
    } else if (codePoint < 128) {
      asciiRun += character;
    } else {
      flush();
      atoms.push(character);
    }
  }
  flush();
  return atoms;
}

function truncateLine(line: string, maxWidth: number, fontSize: number): string {
  const characters = [...line];
  while (characters.length > 0 && estimateTextWidth(`${characters.join("")}…`, fontSize) > maxWidth) {
    characters.pop();
  }
  return `${characters.join("").trimEnd()}…`;
}

export function wrapTextLine(line: string, maxWidth: number, fontSize: number): string[] {
  const normalized = line.replace(/[ \t\u3000]+/g, " ").trim();
  if (!normalized) {
    return [];
  }

  const lines: string[] = [];
  let current = "";
  const pushCurrent = (): void => {
    const finished = current.trimEnd();
    if (finished) {
      lines.push(finished);
    }
    current = "";
  };

  for (const atom of splitAtoms(normalized)) {
    if (atom === " ") {
      if (current) {
        current += " ";
      }
      continue;
    }
    if (estimateTextWidth(current + atom, fontSize) <= maxWidth) {
      current += atom;
      continue;
    }
    if (current) {
      pushCurrent();
    }
    if (estimateTextWidth(atom, fontSize) <= maxWidth) {
      current = atom;
      continue;
    }
    // A single long Latin word: break it at character boundaries.
    for (const character of atom) {
      if (current && estimateTextWidth(current + character, fontSize) > maxWidth) {
        pushCurrent();
      }
      current += character;
    }
  }
  pushCurrent();
  return lines;
}

function wrapsLine(lines: string[], fontSize: number): string[] {
  return lines.flatMap((line) => wrapTextLine(line, KEY_TEXT_WIDTH, fontSize));
}

function availableTextHeight(hasBadge: boolean): number {
  const bottomPadding = hasBadge ? 30 : 12;
  return KEY_SIZE - KEY_TEXT_TOP - bottomPadding;
}

function fitAtFontSize(sourceLines: string[], fontSize: number, hasBadge: boolean): TextLayout {
  const availableHeight = availableTextHeight(hasBadge);
  const lineHeight = Math.ceil(fontSize * LINE_HEIGHT_FACTOR);
  const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));
  let wrapped = wrapsLine(sourceLines, fontSize);
  if (wrapped.length > maxLines) {
    wrapped = wrapped.slice(0, maxLines);
    wrapped[wrapped.length - 1] = truncateLine(wrapped[wrapped.length - 1], KEY_TEXT_WIDTH, fontSize);
  }
  const top = KEY_TEXT_TOP + (availableHeight - wrapped.length * lineHeight) / 2;
  return { lines: wrapped, fontSize, lineHeight, top };
}

/** Clamps a user-provided key font size, returning undefined when invalid. */
export function normalizeKeyFontSize(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return clamp(Math.round(value), KEY_FONT_SIZE_MIN, KEY_FONT_SIZE_MAX);
}

function layoutKeyText(sourceLines: string[], hasBadge: boolean, fixedFontSize?: number): TextLayout {
  const availableHeight = availableTextHeight(hasBadge);

  if (fixedFontSize !== undefined) {
    return fitAtFontSize(
      sourceLines,
      clamp(Math.round(fixedFontSize), KEY_FONT_SIZE_MIN, KEY_FONT_SIZE_MAX),
      hasBadge,
    );
  }

  // Prefer a larger font that keeps each logical line intact.
  for (const fontSize of FONT_SIZES) {
    const wrapped = wrapsLine(sourceLines, fontSize);
    const lineHeight = Math.ceil(fontSize * LINE_HEIGHT_FACTOR);
    if (wrapped.length === sourceLines.length && wrapped.length * lineHeight <= availableHeight) {
      const top = KEY_TEXT_TOP + (availableHeight - wrapped.length * lineHeight) / 2;
      return { lines: wrapped, fontSize, lineHeight, top };
    }
  }

  // Long lines are wrapped, shrinking the font until everything fits.
  for (const fontSize of FONT_SIZES) {
    const wrapped = wrapsLine(sourceLines, fontSize);
    const lineHeight = Math.ceil(fontSize * LINE_HEIGHT_FACTOR);
    if (wrapped.length * lineHeight <= availableHeight) {
      const top = KEY_TEXT_TOP + (availableHeight - wrapped.length * lineHeight) / 2;
      return { lines: wrapped, fontSize, lineHeight, top };
    }
  }

  // Last resort: clamp to as many lines as fit and add an ellipsis.
  return fitAtFontSize(sourceLines, KEY_MIN_FONT_SIZE, hasBadge);
}

function textElements(layout: TextLayout): string {
  return layout.lines
    .map((line, index) => {
      const baseline =
        layout.top + index * layout.lineHeight + (layout.lineHeight - layout.fontSize) / 2 + layout.fontSize * 0.8;
      // One <text> per line instead of <tspan>: Stream Deck's native SVG
      // renderer is more reliable with explicit per-line x/y positioning.
      return `<text x="72" y="${baseline.toFixed(1)}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${layout.fontSize}" font-weight="600" fill="#F5F7FA">${escapeXml(line)}</text>`;
    })
    .join("");
}

/**
 * Produces a 144x144 SVG key face. Stream Deck's setImage accepts SVG data
 * URLs, so no native image library or font rasterizer is required at runtime.
 */
export function renderKeySvg(input: KeyImageInput): string {
  const model = describeKeyLabel(input.text, input.label);
  const color = normalizeKeyColor(input.color);
  const layout = layoutKeyText(model.lines, model.badge !== null, normalizeKeyFontSize(input.fontSize));
  const [red, green, blue] = color;

  let badge = "";
  if (model.badge) {
    const badgeWidth = clamp(Math.round(estimateTextWidth(model.badge, 11) + 18), 44, 120);
    const badgeX = (KEY_SIZE - badgeWidth) / 2;
    badge =
      `<rect x="${badgeX.toFixed(1)}" y="116" width="${badgeWidth}" height="19" rx="9.5" fill="#000000" fill-opacity="0.36"/>` +
      `<text x="72" y="129.4" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="600" fill="#FFFFFF" fill-opacity="0.86">${escapeXml(model.badge)}</text>`;
  }

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">',
    "<defs>",
    '<linearGradient id="cw-bg" x1="0" y1="0" x2="0" y2="1">',
    '<stop offset="0" stop-color="#33363F"/>',
    '<stop offset="1" stop-color="#1B1D23"/>',
    "</linearGradient>",
    '<linearGradient id="cw-gloss" x1="0" y1="0" x2="0" y2="1">',
    '<stop offset="0" stop-color="#FFFFFF" stop-opacity="0.10"/>',
    '<stop offset="0.42" stop-color="#FFFFFF" stop-opacity="0"/>',
    "</linearGradient>",
    '<linearGradient id="cw-accent" x1="0" y1="0" x2="1" y2="0">',
    '<stop offset="0" stop-color="#FFFFFF" stop-opacity="0.28"/>',
    '<stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>',
    "</linearGradient>",
    "</defs>",
    '<rect width="144" height="144" fill="url(#cw-bg)"/>',
    `<rect x="0" y="0" width="144" height="${KEY_TOP_BAR_HEIGHT}" fill="rgb(${red},${green},${blue})"/>`,
    `<rect x="0" y="0" width="144" height="${KEY_TOP_BAR_HEIGHT}" fill="url(#cw-accent)"/>`,
    '<rect width="144" height="144" fill="url(#cw-gloss)"/>',
    '<rect x="1" y="1" width="142" height="142" fill="none" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="2"/>',
    textElements(layout),
    badge,
    "</svg>",
  ].join("");
}

export function svgToDataUrl(svg: string): string {
  // Stream Deck accepts base64 SVG data URIs with an intrinsic width/height,
  // which is more robust across versions than a URI-encoded SVG string.
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export function renderKeyDataUrl(input: KeyImageInput): string {
  return svgToDataUrl(renderKeySvg(input));
}
