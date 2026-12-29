import assert from "node:assert/strict";
import test from "node:test";

import {
  dedupeTextLines,
  describeKeyLabel,
  estimateTextWidth,
  normalizeKeyColor,
  normalizeKeyFontSize,
  renderKeyDataUrl,
  renderKeySvg,
  svgToDataUrl,
  wrapTextLine,
} from "../src/lib/key-image.ts";

test("dedupeTextLines trims blank lines, collapses whitespace, and removes exact duplicates", () => {
  assert.deepEqual(
    dedupeTextLines("  今日出战表: 播放 \n今日出战表: 播放\n\n  狼美人时间:  播放\n\t"),
    ["今日出战表: 播放", "狼美人时间: 播放"],
  );
  assert.deepEqual(dedupeTextLines(undefined), []);
});

test("describeKeyLabel summarizes multi-action cells and honors custom labels", () => {
  const longCell = Array.from({ length: 18 }, (_, index) => `动作${index + 1}: 停止`).join("\n");
  const summary = describeKeyLabel(longCell, "");
  assert.equal(summary.lines.length, 2);
  assert.equal(summary.badge, "共18项");
  assert.equal(summary.actionCount, 18);
  assert.equal(summary.custom, false);

  const duplicated = describeKeyLabel("四刀四神: 播放\n四刀四神: 播放", "");
  assert.deepEqual(duplicated.lines, ["四刀四神: 播放"]);
  assert.equal(duplicated.badge, null);
  assert.equal(duplicated.actionCount, 1);

  const custom = describeKeyLabel(longCell, "全员停止");
  assert.deepEqual(custom.lines, ["全员停止"]);
  assert.equal(custom.badge, null);
  assert.equal(custom.custom, true);

  const empty = describeKeyLabel(" \n ", " ");
  assert.deepEqual(empty.lines, ["未命名按钮"]);
});

test("normalizeKeyColor clamps values and falls back for invalid colors", () => {
  assert.deepEqual(normalizeKeyColor([300, -4, 12.6]), [255, 0, 13]);
  assert.deepEqual(normalizeKeyColor([1, "x", 3]), [98, 108, 122]);
  assert.deepEqual(normalizeKeyColor(undefined), [98, 108, 122]);
  assert.deepEqual(normalizeKeyColor([1, 2]), [98, 108, 122]);
});

test("wrapping preserves all text and avoids starting lines with spaces", () => {
  const text = "门派积分板 常规赛3: 播放 CharacterWorks Grid";
  const lines = wrapTextLine(text, 80, 16);
  assert.ok(lines.length > 1);
  assert.equal(lines.join("").replace(/\s+/g, ""), text.replace(/\s+/g, ""));
  assert.ok(lines.every((line) => line === line.trim() && line.length > 0));
  assert.ok(estimateTextWidth("中文", 20) > estimateTextWidth("abc", 20));
});

test("rendered SVG contains escaped text, the source color, and a 144 px canvas", () => {
  const svg = renderKeySvg({
    text: '<bad> & "quoted"',
    color: [255, 77, 255],
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="144" height="144"/);
  assert.ok(svg.includes("&lt;bad&gt; &amp; &quot;quoted&quot;"));
  assert.ok(!svg.includes("<bad>"));
  assert.ok(svg.includes('fill="rgb(255,77,255)"'));
  assert.ok(svg.endsWith("</svg>"));
  assert.ok(!svg.includes("undefined") && !svg.includes("NaN"));
});

test("large action groups render a badge and custom labels render without one", () => {
  const text = Array.from({ length: 18 }, (_, index) => `动作${index + 1}: 停止`).join("\n");
  const svg = renderKeySvg({ text, color: [77, 255, 77] });
  assert.ok(svg.includes(">共18项</text>"));
  assert.ok(svg.includes("动作1: 停止"));
  assert.ok(svg.includes("动作2: 停止"));
  assert.ok(!svg.includes("动作3: 停止"));

  const customSvg = renderKeySvg({ text, color: [77, 255, 77], label: "全员停止" });
  assert.ok(customSvg.includes(">全员停止</text>"));
  assert.ok(!customSvg.includes("共18项"));
});

test("very long labels still produce a bounded SVG", () => {
  const svg = renderKeySvg({ text: "", color: [1, 2, 3], label: "很长".repeat(40) });
  assert.ok(svg.includes("…"));
  assert.ok(svg.endsWith("</svg>"));
  assert.ok(!svg.includes("undefined") && !svg.includes("NaN"));
  const textNodes = svg.match(/<text /g) ?? [];
  assert.ok(textNodes.length <= 8);
});

test("renderKeyDataUrl produces a self-contained SVG data URL", () => {
  const dataUrl = renderKeyDataUrl({ text: "今日出战表: 播放", color: [255, 77, 255] });
  assert.ok(dataUrl.startsWith("data:image/svg+xml;base64,"));
  const decoded = Buffer.from(dataUrl.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8");
  assert.equal(decoded, renderKeySvg({ text: "今日出战表: 播放", color: [255, 77, 255] }));
  assert.equal(svgToDataUrl("<svg/>"), `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`);
});

test("fixed fontSize renders at the requested size and out-of-range values are clamped", () => {
  const svg = renderKeySvg({ text: "今日出战表: 播放", color: [1, 2, 3], label: "今日出战", fontSize: 24 });
  assert.ok(svg.includes('font-size="24"'));

  const clamped = renderKeySvg({ text: "x", label: "x", fontSize: 99 });
  assert.ok(clamped.includes('font-size="30"'));
  assert.ok(!clamped.includes('font-size="99"'));

  assert.equal(normalizeKeyFontSize(undefined), undefined);
  assert.equal(normalizeKeyFontSize("12"), undefined);
  assert.equal(normalizeKeyFontSize(14.6), 15);
});
