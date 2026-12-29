/**
 * End-to-end protocol test for the built plugin bundle.
 *
 * The real compiled plugin (bin/plugin.js) is launched as a child process and
 * connected to:
 *   - a mock Stream Deck WebSocket server (exercising the SDK protocol), and
 *   - a mock CharacterWorks HTTP server (exercising real fetch/POST calls).
 *
 * This verifies key visuals, activation commands, error feedback, the property
 * inspector request/response flow, host saving, and catalog reconciliation
 * without touching the live CharacterWorks machine.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WebSocketServer } from "ws";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = path.join(ROOT, "com.sdcwplugs.cwgrid.sdPlugin");
const PLUGIN_UUID = "com.sdcwplugs.cwgrid";
const ACTION_UUID = `${PLUGIN_UUID}.trigger`;
const KEY_CONTEXT = "key-e2e";
const DEVICE_ID = "device-e2e";
const PI_UUID = "pi-e2e";
const GRID_NAME = "测试网格";
const GRID_URL_ORIGIN = "http://127.0.0.1";

const BOUND_SETTINGS = {
  gridName: GRID_NAME,
  column: 0,
  row: 0,
  cellText: "今日出战: 播放",
  cellKey: "",
  cellColor: [255, 77, 255],
  label: "",
};

function waitUntil(predicate: () => boolean, message: string, timeoutMs = 6_000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = (): void => {
      let ready = false;
      try {
        ready = predicate();
      } catch {
        ready = false;
      }
      if (ready) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for: ${message}`));
        return;
      }
      setTimeout(tick, 20);
    };
    tick();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeSvgImage(image: string): string {
  const prefix = "data:image/svg+xml;base64,";
  assert.ok(image.startsWith(prefix));
  return Buffer.from(image.slice(prefix.length), "base64").toString("utf8");
}

function singleActionPayload(settings: Record<string, unknown>): Record<string, unknown> {
  return {
    settings,
    controller: "Keypad",
    coordinates: { column: 1, row: 2 },
    isInMultiAction: false,
    state: 0,
  };
}

async function startCharacterWorksMock(): Promise<{
  server: http.Server;
  port: number;
  commands: Array<{ body: Record<string, any>; contentType: string }>;
}> {
  const commands: Array<{ body: Record<string, any>; contentType: string }> = [];
  const server = http.createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    let body: Record<string, any>;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ result: "failure", errors: [{ code: "bad_json", description: "Invalid JSON" }] }));
      return;
    }
    commands.push({ body, contentType: String(request.headers["content-type"] ?? "") });
    let reply: Record<string, unknown>;
    if (body.action === "list_grid_names") {
      reply = { result: "success", grids: [GRID_NAME] };
    } else if (body.action === "list_grid_cells") {
      reply =
        body.grid === GRID_NAME
          ? {
              result: "success",
              grids: [
                {
                  size: [2, 2],
                  cells: [
                    { position: [0, 0], text: "今日出战: 播放", key: "", color: [255, 77, 255] },
                    { position: [1, 1], text: "停止全部\n停止全部", key: "", color: [255, 0, 0] },
                  ],
                },
              ],
            }
          : { result: "success", grids: [] };
    } else if (body.action === "activate_grid_cell") {
      if (body.grid !== GRID_NAME) {
        reply = {
          result: "failure",
          errors: [{ code: "grid_not_found", description: "No grid found with given name." }],
        };
      } else if (body.cell?.[0] === 1 && body.cell?.[1] === 0) {
        reply = {
          result: "success",
          warnings: [{ code: "cell_empty", description: "Specified cell does not exist, or it is empty." }],
        };
      } else {
        reply = { result: "success" };
      }
    } else {
      reply = {
        result: "failure",
        errors: [{ code: "action_invalid", description: "Specified action not recognized." }],
      };
    }
    const payload = Buffer.from(JSON.stringify(reply), "utf8");
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "content-length": payload.length });
    response.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { server, port: address.port, commands };
}

async function main(): Promise<void> {
  const cw = await startCharacterWorksMock();
  const cwHost = `${GRID_URL_ORIGIN}:${cw.port}`;

  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const wssAddress = wss.address();
  assert.ok(wssAddress && typeof wssAddress === "object");
  const sdPort = wssAddress.port;

  const commands: Array<Record<string, any>> = [];
  const pluginLogs: string[] = [];
  let pluginSocket: import("ws").WebSocket | null = null;
  let registered = false;
  let exitCode: number | null = null;
  let globalSettings: Record<string, unknown> = { host: cwHost };
  const actionSettings = new Map<string, Record<string, unknown>>();

  const sendToPlugin = (event: Record<string, unknown>): void => {
    assert.ok(pluginSocket, "plugin WebSocket is not connected");
    pluginSocket.send(JSON.stringify(event));
  };

  function waitForCommand(
    predicate: (command: Record<string, any>) => boolean,
    label: string,
    since = 0,
  ): Promise<Record<string, any>> {
    return waitUntil(() => commands.slice(since).some(predicate), label).then(() => {
      const found = commands.slice(since).find(predicate);
      assert.ok(found, `command not found after wait: ${label}`);
      return found;
    });
  }

  async function sendPiRequest(payload: Record<string, unknown>): Promise<Record<string, any>> {
    const since = commands.length;
    sendToPlugin({
      event: "sendToPlugin",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: { ...payload, pi: PI_UUID },
    });
    return await waitForCommand(
      (command) =>
        command.event === "sendToPropertyInspector" &&
        command.payload?.reqId === payload.reqId &&
        command.payload?.type !== "triggerResult",
      `property inspector response ${payload.reqId}`,
      since,
    );
  }

  function waitForTriggerResult(predicate: (payload: Record<string, any>) => boolean, label: string, since: number): Promise<Record<string, any>> {
    return waitForCommand(
      (command) =>
        command.event === "sendToPropertyInspector" &&
        command.payload?.type === "triggerResult" &&
        predicate(command.payload),
      label,
      since,
    ).then((command) => command.payload);
  }

  wss.on("connection", (socket) => {
    pluginSocket = socket;
    socket.on("message", (raw) => {
      let message: Record<string, any>;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.event === "registerPlugin") {
        registered = message.uuid === PLUGIN_UUID;
        return;
      }
      commands.push(message);
      if (message.event === "getGlobalSettings") {
        socket.send(
          JSON.stringify({
            event: "didReceiveGlobalSettings",
            payload: { settings: globalSettings },
          }),
        );
      } else if (message.event === "setGlobalSettings") {
        globalSettings = { ...globalSettings, ...(message.payload ?? {}) };
        socket.send(
          JSON.stringify({
            event: "didReceiveGlobalSettings",
            payload: { settings: globalSettings },
          }),
        );
      } else if (message.event === "getSettings") {
        socket.send(
          JSON.stringify({
            event: "didReceiveSettings",
            action: ACTION_UUID,
            context: message.context,
            device: DEVICE_ID,
            payload: singleActionPayload(actionSettings.get(message.context) ?? {}),
          }),
        );
      } else if (message.event === "setSettings") {
        actionSettings.set(message.context, message.payload ?? {});
      }
    });
  });

  const info = {
    application: {
      font: "Segoe UI",
      language: "zh_CN",
      platform: "windows",
      platformVersion: "10",
      version: "7.6.0",
    },
    colors: {},
    devicePixelRatio: 2,
    devices: [{ id: DEVICE_ID, name: "Stream Deck", size: { columns: 5, rows: 3 }, type: 0 }],
    plugin: { uuid: PLUGIN_UUID, version: "1.0.0.0" },
  };

  const child = spawn(
    process.execPath,
    [
      path.join(PLUGIN_DIR, "bin", "plugin.js"),
      "-port",
      String(sdPort),
      "-pluginUUID",
      PLUGIN_UUID,
      "-registerEvent",
      "registerPlugin",
      "-info",
      JSON.stringify(info),
    ],
    {
      cwd: PLUGIN_DIR,
      env: { ...process.env, CWGRID_LOG_LEVEL: "debug" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) => pluginLogs.push(String(chunk)));
  child.stderr.on("data", (chunk) => pluginLogs.push(String(chunk)));
  child.on("exit", (code) => {
    exitCode = code;
  });

  try {
    await waitUntil(() => registered || exitCode !== null, "plugin registration", 10_000);
    assert.equal(registered, true, `plugin exited before registering (code ${String(exitCode)}):\n${pluginLogs.join("")}`);
    assert.ok(pluginSocket, "plugin socket was not captured");

    // An unbound key resets to the manifest image by sending setImage without an image.
    let mark = commands.length;
    sendToPlugin({
      event: "willAppear",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload({}),
    });
    const unboundImage = await waitForCommand(
      (command) => command.event === "setImage" && command.context === KEY_CONTEXT,
      "unbound setImage",
      mark,
    );
    assert.equal(unboundImage.payload.image, undefined);

    // The property inspector's appearance lets the SDK route its messages.
    sendToPlugin({
      event: "propertyInspectorDidAppear",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
    });

    let response = await sendPiRequest({ type: "hello", reqId: "hello-1" });
    assert.equal(response.payload.type, "bootstrap");
    assert.equal(response.payload.pi, PI_UUID);
    assert.equal(response.payload.host, cwHost);
    assert.deepEqual(response.payload.settings, {});
    assert.equal(response.context, KEY_CONTEXT);

    response = await sendPiRequest({ type: "getCatalog", reqId: "catalog-1", force: false });
    assert.equal(response.payload.ok, true);
    assert.equal(response.payload.host, cwHost);
    assert.equal(response.payload.catalog.grids.length, 1);
    assert.deepEqual(response.payload.catalog.grids[0].size, [2, 2]);
    assert.equal(response.payload.catalog.grids[0].cells.length, 2);
    assert.equal(response.payload.catalog.grids[0].cells[0].text, "今日出战: 播放");
    const listCommands = cw.commands.map((entry) => entry.body);
    assert.deepEqual(listCommands.map((body) => body.action), ["list_grid_names", "list_grid_cells"]);
    assert.equal(listCommands[1].grid, GRID_NAME);
    assert.ok(cw.commands.every((entry) => entry.contentType.toLowerCase().includes("application/json")));

    response = await sendPiRequest({ type: "saveHost", reqId: "host-bad", host: "ftp://bad.example" });
    assert.equal(response.payload.ok, false);
    assert.match(response.payload.message, /仅支持 http:\/\/ 或 https:\/\//);
    assert.equal(globalSettings.host, cwHost);

    const hostWithGridPage = `${cwHost}/grid.html`;
    response = await sendPiRequest({ type: "saveHost", reqId: "host-good", host: hostWithGridPage, port: cw.port });
    assert.equal(response.payload.ok, true);
    assert.equal(response.payload.host, cwHost);
    assert.equal(response.payload.hostname, "127.0.0.1");
    assert.equal(response.payload.port, cw.port);
    assert.equal(globalSettings.host, "http://127.0.0.1");
    assert.equal(globalSettings.port, cw.port);
    const globalWrite = commands.find((command) => command.event === "setGlobalSettings");
    assert.deepEqual(globalWrite?.payload, { host: "http://127.0.0.1", port: cw.port });

    const cwCountBeforeForcedRefresh = cw.commands.length;
    response = await sendPiRequest({ type: "getCatalog", reqId: "catalog-2", force: true });
    assert.equal(response.payload.ok, true);
    assert.equal(response.payload.catalog.grids[0].cells[0].text, "今日出战: 播放");
    assert.equal(cw.commands.length, cwCountBeforeForcedRefresh + 2, "a forced refresh bypasses the catalog cache");

    // Binding from the inspector updates the key's SVG face.
    actionSettings.set(KEY_CONTEXT, BOUND_SETTINGS);
    mark = commands.length;
    sendToPlugin({
      event: "didReceiveSettings",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(BOUND_SETTINGS),
    });
    const boundImage = await waitForCommand(
      (command) => command.event === "setImage" && command.context === KEY_CONTEXT && typeof command.payload?.image === "string",
      "bound key image",
      mark,
    );
    const boundSvg = decodeSvgImage(boundImage.payload.image);
    assert.ok(boundSvg.includes(">今日出战: 播放</text>"));
    assert.ok(boundSvg.includes('fill="rgb(255,77,255)"'));

    // Pressing the key sends the controller's exact activation command.
    mark = commands.length;
    const cwMark = cw.commands.length;
    sendToPlugin({
      event: "keyDown",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(BOUND_SETTINGS),
    });
    await waitUntil(() => cw.commands.length > cwMark, "activation request to CharacterWorks");
    assert.deepEqual(cw.commands[cwMark].body, {
      action: "activate_grid_cell",
      grid: GRID_NAME,
      cell: [0, 0],
    });
    await waitForCommand(
      (command) => command.event === "showOk" && command.context === KEY_CONTEXT,
      "showOk after success",
      mark,
    );
    const successResult = await waitForTriggerResult((payload) => payload.ok === true, "success triggerResult", mark);
    assert.equal(successResult.actionId, KEY_CONTEXT);
    assert.equal(successResult.message, "已发送到 CharacterWorks。");
    assert.equal(commands.slice(mark).some((command) => command.event === "showAlert"), false);

    // The controller reports missing/empty cells as success + cell_empty; the plugin must not show OK.
    const emptyCellSettings = { ...BOUND_SETTINGS, column: 1, row: 0, cellText: "空位" };
    actionSettings.set(KEY_CONTEXT, emptyCellSettings);
    mark = commands.length;
    sendToPlugin({
      event: "didReceiveSettings",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(emptyCellSettings),
    });
    await waitForCommand(
      (command) => command.event === "setImage" && command.context === KEY_CONTEXT && typeof command.payload?.image === "string",
      "visual for empty-cell test",
      mark,
    );
    mark = commands.length;
    sendToPlugin({
      event: "keyDown",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(emptyCellSettings),
    });
    const missingSet = await waitForCommand(
      (command) => command.event === "setSettings" && command.context === KEY_CONTEXT && command.payload?.missing === true,
      "missing flag after cell_empty warning",
      mark,
    );
    assert.equal(missingSet.payload.gridName, GRID_NAME);
    assert.equal(missingSet.payload.column, 1);
    await waitForCommand(
      (command) =>
        command.event === "setImage" &&
        command.context === KEY_CONTEXT &&
        typeof command.payload?.image === "string" &&
        decodeSvgImage(command.payload.image).includes("按钮不存在"),
      "missing key image",
      mark,
    );
    await waitForCommand(
      (command) => command.event === "showAlert" && command.context === KEY_CONTEXT,
      "showAlert after cell_empty warning",
      mark,
    );
    const emptyResult = await waitForTriggerResult((payload) => payload.ok === false, "empty-cell triggerResult", mark);
    assert.match(emptyResult.message, /不存在或为空/);
    assert.equal(commands.slice(mark).some((command) => command.event === "showOk"), false);
    assert.equal(actionSettings.get(KEY_CONTEXT)?.missing, true);

    // A deleted grid produces result=failure/grid_not_found; it is also marked as missing.
    const deletedGridSettings = { ...BOUND_SETTINGS, gridName: "已删除网格", cellText: "旧按钮", missing: false };
    actionSettings.set(KEY_CONTEXT, deletedGridSettings);
    mark = commands.length;
    sendToPlugin({
      event: "didReceiveSettings",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(deletedGridSettings),
    });
    await waitForCommand(
      (command) => command.event === "setImage" && command.context === KEY_CONTEXT && typeof command.payload?.image === "string",
      "visual for deleted-grid test",
      mark,
    );
    mark = commands.length;
    sendToPlugin({
      event: "keyDown",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(deletedGridSettings),
    });
    await waitForCommand(
      (command) =>
        command.event === "setSettings" &&
        command.context === KEY_CONTEXT &&
        command.payload?.gridName === "已删除网格" &&
        command.payload?.missing === true,
      "missing flag after grid_not_found",
      mark,
    );
    await waitForCommand(
      (command) => command.event === "showAlert" && command.context === KEY_CONTEXT,
      "showAlert after grid_not_found",
      mark,
    );
    const deletedResult = await waitForTriggerResult((payload) => payload.ok === false, "deleted-grid triggerResult", mark);
    assert.match(deletedResult.message, /No grid found/);
    assert.equal(commands.slice(mark).some((command) => command.event === "showOk"), false);

    // Refreshing the catalog updates stale cell snapshots on visible keys while preserving labels.
    const staleSettings = {
      ...BOUND_SETTINGS,
      cellText: "旧文字",
      cellColor: [1, 1, 1],
      label: "保留标签",
    };
    actionSettings.set(KEY_CONTEXT, staleSettings);
    mark = commands.length;
    sendToPlugin({
      event: "didReceiveSettings",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      device: DEVICE_ID,
      payload: singleActionPayload(staleSettings),
    });
    await waitForCommand(
      (command) => command.event === "setImage" && command.context === KEY_CONTEXT && typeof command.payload?.image === "string",
      "visual for stale snapshot",
      mark,
    );
    mark = commands.length;
    response = await sendPiRequest({ type: "getCatalog", reqId: "catalog-3", force: true });
    assert.equal(response.payload.ok, true);
    const synced = await waitForCommand(
      (command) =>
        command.event === "setSettings" &&
        command.context === KEY_CONTEXT &&
        command.payload?.cellText === "今日出战: 播放" &&
        command.payload?.label === "保留标签" &&
        Array.isArray(command.payload?.cellColor) &&
        command.payload.cellColor.join(",") === "255,77,255",
      "catalog snapshot sync on a visible key",
      mark,
    );
    assert.equal(synced.payload.missing, undefined);
    await waitForCommand(
      (command) =>
        command.event === "setImage" &&
        command.context === KEY_CONTEXT &&
        typeof command.payload?.image === "string" &&
        decodeSvgImage(command.payload.image).includes(">保留标签</text>"),
      "synced key image preserving the custom label",
      mark,
    );

    // A property-inspector request can reach the plugin before Stream Deck has
    // reported that the inspector became visible. The response must still be
    // delivered once "propertyInspectorDidAppear" arrives.
    sendToPlugin({ event: "propertyInspectorDidDisappear", action: ACTION_UUID, context: KEY_CONTEXT, device: DEVICE_ID });
    await sleep(40);
    const raceSince = commands.length;
    sendToPlugin({
      event: "sendToPlugin",
      action: ACTION_UUID,
      context: KEY_CONTEXT,
      payload: { type: "hello", reqId: "race-1", pi: "pi-race" },
    });
    await sleep(200);
    sendToPlugin({ event: "propertyInspectorDidAppear", action: ACTION_UUID, context: KEY_CONTEXT, device: DEVICE_ID });
    const raceResponse = await waitForCommand(
      (command) =>
        command.event === "sendToPropertyInspector" &&
        command.payload?.reqId === "race-1" &&
        command.payload?.type === "bootstrap",
      "bootstrap response after late property-inspector appearance",
      raceSince,
    );
    assert.equal(raceResponse.payload.host, cwHost);

    // A malformed plugin request receives an error response for the inspector.
    const since = commands.length;
    sendToPlugin({ event: "sendToPlugin", action: ACTION_UUID, context: KEY_CONTEXT, payload: "not-an-object" });
    const malformed = await waitForCommand(
      (command) => command.event === "sendToPropertyInspector" && command.payload?.type === "error",
      "error response for malformed inspector payload",
      since,
    );
    assert.match(malformed.payload.message, /请求格式不正确/);

    assert.equal(exitCode, null, `plugin exited unexpectedly:\n${pluginLogs.join("")}`);
    console.log("Plugin integration test passed.");
    console.log(`  Stream Deck commands: ${commands.length}`);
    console.log(`  CharacterWorks commands: ${cw.commands.length}`);
    console.log(`  saved host: ${globalSettings.host}`);
  } finally {
    if (pluginSocket) {
      pluginSocket.terminate();
    }
    if (exitCode === null) {
      child.kill();
      await waitUntil(() => exitCode !== null, "plugin child process to exit", 3_000).catch(() => undefined);
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => cw.server.close(() => resolve()));
    await sleep(20);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
