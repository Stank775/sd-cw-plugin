import assert from "node:assert/strict";
import test from "node:test";

import {
  findCell,
  findGrid,
  hasBinding,
  reconcileWithCatalog,
  sameBinding,
  sanitizeActionSettings,
  sanitizeGlobalSettings,
} from "../src/lib/action-settings.ts";
import type { GridInfo } from "../src/lib/cw-client.ts";

const grids: GridInfo[] = [
  {
    name: "网格 1",
    size: [2, 1],
    cells: [
      { position: [0, 0], text: "今日出战表: 播放", key: "", color: [255, 77, 255] },
      { position: [1, 0], text: "倒计时: 播放", key: "k", color: [255, 0, 0] },
    ],
  },
];

test("sanitizeActionSettings keeps only well-typed fields", () => {
  assert.deepEqual(
    sanitizeActionSettings({
      gridName: "网格 1",
      column: 1,
      row: 0,
      cellText: "倒计时: 播放",
      cellKey: "",
      cellColor: [300, -1, 12.6],
      label: "倒计时",
      missing: true,
      extra: "ignored",
    }),
    {
      gridName: "网格 1",
      column: 1,
      row: 0,
      cellText: "倒计时: 播放",
      cellKey: "",
      cellColor: [255, 0, 13],
      label: "倒计时",
      missing: true,
    },
  );
  assert.deepEqual(sanitizeActionSettings("broken"), {});
  assert.deepEqual(sanitizeActionSettings({ column: -1, row: 1.5, gridName: "", cellColor: ["x", 1, 2] }), {});
  assert.deepEqual(sanitizeGlobalSettings({ host: "http://10.0.0.10:5201", other: 1 }), { host: "http://10.0.0.10:5201" });
  assert.deepEqual(sanitizeGlobalSettings({ host: "localhost", port: 8080 }), { host: "localhost", port: 8080 });
  assert.deepEqual(sanitizeGlobalSettings({ port: 0 }), {});
  assert.deepEqual(sanitizeGlobalSettings({ port: 65536 }), {});
  assert.deepEqual(sanitizeGlobalSettings(null), {});
});

test("binding helpers identify complete and equal bindings", () => {
  const bound = { gridName: "网格 1", column: 0, row: 0 };
  assert.equal(hasBinding({ gridName: "网格 1", column: 0 }), false);
  assert.equal(hasBinding(bound), true);
  assert.equal(sameBinding(bound, { ...bound, label: "label does not matter" }), true);
  assert.equal(sameBinding(bound, { ...bound, column: 1 }), false);
  assert.equal(sameBinding({}, {}), false);
  assert.equal(findGrid(grids, "网格 1")?.cells.length, 2);
  assert.equal(findCell(grids[0], 1, 0)?.text, "倒计时: 播放");
  assert.equal(findCell(grids[0], 2, 0), undefined);
});

test("reconcileWithCatalog refreshes snapshots, marks missing cells, and recovers", () => {
  const bound = { gridName: "网格 1", column: 1, row: 0, cellText: "旧文字", cellColor: [1, 1, 1] };
  const refreshed = reconcileWithCatalog(bound, grids);
  assert.equal(refreshed.changed, true);
  assert.equal(refreshed.missing, false);
  assert.deepEqual(refreshed.settings, {
    gridName: "网格 1",
    column: 1,
    row: 0,
    cellText: "倒计时: 播放",
    cellKey: "k",
    cellColor: [255, 0, 0],
  });

  const unchanged = reconcileWithCatalog(refreshed.settings, grids);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.missing, false);

  const missing = reconcileWithCatalog({ ...refreshed.settings, column: 5 }, grids);
  assert.equal(missing.changed, true);
  assert.equal(missing.missing, true);
  assert.equal(missing.settings.missing, true);

  const stillMissing = reconcileWithCatalog(missing.settings, grids);
  assert.equal(stillMissing.changed, false);
  assert.equal(stillMissing.missing, true);

  const recoveredReal = reconcileWithCatalog({ ...missing.settings, column: 0 }, grids);
  assert.equal(recoveredReal.missing, false);
  assert.equal("missing" in recoveredReal.settings, false);
  assert.equal(recoveredReal.changed, true);
});
