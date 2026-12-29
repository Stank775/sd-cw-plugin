/**
 * Browser-driven smoke test for the property inspector.
 *
 * Stream Deck invokes connectElgatoStreamDeckSocket when it loads a property
 * inspector. This test reproduces that handshake with a local mock WebSocket
 * server (playing both Stream Deck and the plugin backend) so the real HTML,
 * CSS and JavaScript can be exercised and screenshotted without the desktop
 * app. It requires Microsoft Edge (or set PLAYWRIGHT_EDGE_PATH).
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";
import { WebSocketServer } from "ws";

import { buildOrigin, hostnameFromHost, normalizeHost, normalizePort, portFromHost } from "../src/lib/host.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_DIR = path.join(ROOT, "com.sdcwplugs.cwgrid.sdPlugin", "ui");
const SHOTS_DIR = path.join(ROOT, "docs", "screenshots");
const FIXTURE = JSON.parse(await readFile(path.join(ROOT, "tests", "fixtures", "catalog.json"), "utf8"));
const PLUGIN_UUID = "com.sdcwplugs.cwgrid";
const ACTION_UUID = `${PLUGIN_UUID}.trigger`;
const PI_UUID = "pi-smoke-1";
const ACTION_CONTEXT = "action-smoke-1";
const INITIAL_HOST = FIXTURE.host;
const INITIAL_HOSTNAME = hostnameFromHost(INITIAL_HOST);
const INITIAL_PORT = portFromHost(INITIAL_HOST);

const EDGE_CANDIDATES = [
  process.env.PLAYWRIGHT_EDGE_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/microsoft-edge",
  "/usr/bin/microsoft-edge-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

function waitUntil(predicate: () => boolean, message: string, timeoutMs = 5_000): Promise<void> {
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
      setTimeout(tick, 25);
    };
    tick();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startUiServer(): Promise<{ server: http.Server; port: number }> {
  const files = new Map<string, { file: string; type: string }>([
    ["/", { file: "trigger.html", type: "text/html; charset=utf-8" }],
    ["/trigger.html", { file: "trigger.html", type: "text/html; charset=utf-8" }],
    ["/pi.css", { file: "pi.css", type: "text/css; charset=utf-8" }],
    ["/pi.js", { file: "pi.js", type: "text/javascript; charset=utf-8" }],
  ]);
  const server = http.createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const entry = files.get(pathname);
      if (!entry) {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("not found");
        return;
      }
      const body = await readFile(path.join(UI_DIR, entry.file));
      response.writeHead(200, {
        "content-type": entry.type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      response.end(body);
    } catch (error) {
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { server, port: address.port };
}

class MockStreamDeckAndPlugin {
  readonly wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  port = 0;
  socket: import("ws").WebSocket | null = null;
  host = INITIAL_HOST;
  settings: Record<string, unknown> = {};
  readonly messages: Array<Record<string, any>> = [];
  readonly pluginRequests: Array<Record<string, any>> = [];
  forceFlags: boolean[] = [];

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.wss.once("listening", resolve));
    const address = this.wss.address();
    assert.ok(address && typeof address === "object");
    this.port = address.port;
    this.wss.on("connection", (socket) => {
      this.socket = socket;
      socket.on("message", (raw) => {
        let message: Record<string, any>;
        try {
          message = JSON.parse(String(raw));
        } catch {
          return;
        }
        this.messages.push(message);
        void this.handleMessage(socket, message);
      });
    });
  }

  sendToInspector(payload: Record<string, unknown>): void {
    if (!this.socket || this.socket.readyState !== this.socket.OPEN) {
      throw new Error("Property inspector socket is not open.");
    }
    this.socket.send(
      JSON.stringify({
        event: "sendToPropertyInspector",
        action: ACTION_UUID,
        context: ACTION_CONTEXT,
        payload,
      }),
    );
  }

  private sendSettingsToInspector(): void {
    if (!this.socket || this.socket.readyState !== this.socket.OPEN) {
      return;
    }
    this.socket.send(
      JSON.stringify({
        event: "didReceiveSettings",
        action: ACTION_UUID,
        context: PI_UUID,
        device: "device-smoke",
        payload: {
          controller: "Keypad",
          coordinates: { column: 0, row: 0 },
          isInMultiAction: false,
          settings: this.settings,
        },
      }),
    );
  }

  async handleMessage(socket: import("ws").WebSocket, message: Record<string, any>): Promise<void> {
    if (message.event === "registerPropertyInspector") {
      return;
    }
    if (message.event === "getSettings") {
      this.sendSettingsToInspector();
      return;
    }
    if (message.event === "setSettings") {
      this.settings = message.payload ?? {};
      this.sendSettingsToInspector();
      return;
    }
    if (message.event !== "sendToPlugin" || !message.payload || typeof message.payload !== "object") {
      return;
    }
    const payload = message.payload as Record<string, any>;
    this.pluginRequests.push(payload);
    const base = { reqId: payload.reqId, pi: payload.pi };
    await sleep(35);
    switch (payload.type) {
      case "hello":
        this.sendToInspector({
          ...base,
          type: "bootstrap",
          host: this.host,
          hostname: hostnameFromHost(this.host),
          port: portFromHost(this.host),
          settings: this.settings,
        });
        return;
      case "saveHost":
        try {
          const hostPart = normalizeHost(payload.host);
          const port = normalizePort(payload.port);
          this.host = buildOrigin(hostPart, port);
          this.sendToInspector({
            ...base,
            type: "hostResult",
            ok: true,
            host: this.host,
            hostname: hostnameFromHost(this.host),
            port,
          });
        } catch (error) {
          this.sendToInspector({
            ...base,
            type: "hostResult",
            ok: false,
            message: error instanceof Error ? error.message : "地址无效。",
          });
        }
        return;
      case "getCatalog":
        this.forceFlags.push(payload.force === true);
        this.sendToInspector({
          ...base,
          type: "catalog",
          ok: true,
          host: this.host,
          catalog: { ...FIXTURE, host: this.host, fetchedAt: Date.now() },
        });
        return;
      default:
        this.sendToInspector({ ...base, type: "error", message: `Unexpected request type: ${String(payload.type)}` });
    }
  }

  async stop(): Promise<void> {
    for (const client of this.wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}

async function main(): Promise<void> {
  const executablePath = EDGE_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!executablePath) {
    throw new Error("Microsoft Edge was not found. Set PLAYWRIGHT_EDGE_PATH to a Chromium-based browser.");
  }

  await mkdir(SHOTS_DIR, { recursive: true });
  const { server: uiServer, port: uiPort } = await startUiServer();
  const mock = new MockStreamDeckAndPlugin();
  await mock.start();
  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;

  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--force-color-profile=srgb"],
    });
    const context = await browser.newContext({
      viewport: { width: 380, height: 640 },
      deviceScaleFactor: 2,
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const browserErrors: string[] = [];
    page.on("pageerror", (error) => browserErrors.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push(`console: ${message.text()}`);
      }
    });

    await page.goto(`http://127.0.0.1:${uiPort}/trigger.html`, { waitUntil: "load" });
    assert.equal(await page.locator("#statusText").textContent(), "未连接");
    assert.equal(await page.locator("#chooseBtn").isDisabled(), true);
    assert.equal(await page.locator("#hostInput").isDisabled(), true);

    const info = {
      application: { font: "Segoe UI", language: "zh_CN", platform: "windows", platformVersion: "10", version: "7.6.0" },
      colors: {},
      devicePixelRatio: 2,
      devices: [],
      plugin: { uuid: PLUGIN_UUID, version: "1.0.0.0" },
    };
    const actionInfo = {
      action: ACTION_UUID,
      context: ACTION_CONTEXT,
      device: "device-smoke",
      payload: {
        settings: {},
        controller: "Keypad",
        coordinates: { column: 0, row: 0 },
        isInMultiAction: false,
      },
    };
    await page.evaluate(
      ({ port, uuid, infoJson, actionInfoJson }) => {
        window.connectElgatoStreamDeckSocket(port, uuid, "registerPropertyInspector", infoJson, actionInfoJson);
      },
      {
        port: mock.port,
        uuid: PI_UUID,
        infoJson: JSON.stringify(info),
        actionInfoJson: JSON.stringify(actionInfo),
      },
    );

    await page.waitForFunction(() => document.getElementById("statusText")?.textContent === "已连接");
    await page.waitForFunction(() => document.getElementById("catalogMeta")?.textContent?.includes("2 个网格"));
    assert.equal(await page.locator("#catalogMeta").textContent(), "2 个网格 · 106 个按钮");
    assert.equal(await page.locator("#chooseBtn").isEnabled(), true);
    assert.equal(await page.locator("#bindingEmpty").isVisible(), true);
    assert.equal(await page.locator("#hostInput").inputValue(), INITIAL_HOSTNAME);
    assert.equal(await page.locator("#portInput").inputValue(), String(INITIAL_PORT));

    await page.screenshot({ path: path.join(SHOTS_DIR, "property-inspector-empty.png"), fullPage: true });

    // Open the picker: grid buttons are shown as a list.
    await page.locator("#chooseBtn").click();
    await page.waitForSelector("#overlay:not([hidden])");
    await page.waitForSelector("#searchView:not([hidden])");
    assert.equal(await page.locator("#searchInput").evaluate((node) => node === document.activeElement), true);
    assert.deepEqual(await page.locator("#gridTabs button.grid-tab").allTextContents(), ["网格 1 · 79", "网格 2 · 27"]);
    assert.equal(await page.locator("#searchMeta").textContent(), "网格 1 · 79 个按钮");
    assert.equal(await page.locator("#searchResults button.search-result").count(), 79);
    assert.equal(await page.locator("#searchResults button.search-result").first().locator(".search-result-text").textContent(), "今日出战表: 播放");

    const overlayWidth = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      windowWidth: window.innerWidth,
    }));
    assert.equal(overlayWidth.documentWidth, overlayWidth.windowWidth);

    // Switch to grid view and verify the original grid layout renders.
    await page.locator("#viewGridBtn").click();
    await page.waitForSelector("#gridView:not([hidden])");
    assert.equal(await page.locator("#gridStage button.grid-cell").count(), 79);
    assert.equal(await page.locator("#gridStage .grid-cell.is-empty").count(), 77);

    // Switch back to list view.
    await page.locator("#viewListBtn").click();
    await page.waitForSelector("#searchView:not([hidden])");
    assert.equal(await page.locator("#searchResults button.search-result").count(), 79);

    // Escape closes the picker and restores focus to the trigger button.
    await page.keyboard.press("Escape");
    await page.waitForSelector("#overlay", { state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "chooseBtn");

    // Reopen and select the first cell.
    await page.locator("#chooseBtn").click();
    await page.waitForSelector("#overlay:not([hidden])");
    await page.locator("#searchResults button.search-result").first().click();
    await page.waitForSelector("#overlay", { state: "hidden" });
    await waitUntil(() => mock.settings.gridName === "网格 1", "binding to be sent to Stream Deck");
    assert.equal(mock.settings.gridName, "网格 1");
    assert.equal(mock.settings.column, 0);
    assert.equal(mock.settings.row, 0);
    assert.equal(mock.settings.cellText, "今日出战表: 播放");
    assert.deepEqual(mock.settings.cellColor, [255, 77, 255]);
    assert.equal(mock.settings.label, "");
    assert.equal(await page.locator("#bindingLocation").textContent(), "网格 1 · 第 1 行 · 第 1 列");
    assert.equal(await page.locator("#bindingActions .action-line").first().textContent(), "今日出战表: 播放");
    assert.equal(await page.locator("#bindingBadge").textContent(), "已绑定");
    assert.equal(await page.locator("#keyPreviewText").textContent(), "今日出战表: 播放");
    assert.equal(await page.locator("#clearBtn").isVisible(), true);

    // Custom key label: preview updates immediately and persistence is debounced.
    await page.locator("#labelInput").fill("今日出战");
    assert.equal(await page.locator("#keyPreviewText").textContent(), "今日出战");
    await waitUntil(() => mock.settings.label === "今日出战", "custom label to be persisted");
    assert.equal(mock.settings.cellText, "今日出战表: 播放");
    await sleep(80);
    await page.waitForSelector("#toast", { state: "hidden", timeout: 5_000 });
    await page.setViewportSize({ width: 380, height: 590 });
    await page.waitForFunction(() => window.innerWidth === 380 && window.innerHeight === 590);
    await page.screenshot({ path: path.join(SHOTS_DIR, "property-inspector.png"), fullPage: true });
    await page.setViewportSize({ width: 380, height: 640 });
    await page.waitForFunction(() => window.innerWidth === 380 && window.innerHeight === 640);

    // Wide viewport produces a readable overview of the complete first grid.
    await page.locator("#chooseBtn").click();
    await page.waitForSelector("#overlay:not([hidden])");
    await page.locator("#searchInput").evaluate((node) => (node as HTMLElement).blur());
    await page.setViewportSize({ width: 1240, height: 1340 });
    await page.waitForFunction(() => window.innerWidth === 1240);
    await page.screenshot({ path: path.join(SHOTS_DIR, "button-picker.png") });
    await page.setViewportSize({ width: 380, height: 640 });
    await page.waitForFunction(() => window.innerWidth === 380);

    // Grid tabs switch the list to the second CharacterWorks grid.
    await page.locator("#gridTabs button.grid-tab").filter({ hasText: "网格 2" }).click();
    assert.equal(await page.locator("#searchMeta").textContent(), "网格 2 · 27 个按钮");
    assert.equal(await page.locator("#searchResults button.search-result").count(), 27);
    assert.equal(await page.locator("#gridTabs button.grid-tab.is-active").textContent(), "网格 2 · 27");

    // Search across all grids, then bind a result from grid 2.
    await page.locator("#searchInput").fill("身份板");
    await page.waitForSelector("#searchView:not([hidden])");
    assert.equal(await page.locator("#searchResults button.search-result").count(), 3);
    assert.match(await page.locator("#searchMeta").textContent(), /找到 3 个匹配“身份板”的按钮/);
    assert.equal(await page.locator("#searchView").isVisible(), true);
    await page.screenshot({ path: path.join(SHOTS_DIR, "search.png") });

    await page.locator("#searchResults button.search-result").filter({ hasText: "身份板: 播放" }).click();
    await page.waitForSelector("#overlay", { state: "hidden" });
    await waitUntil(() => mock.settings.gridName === "网格 2", "grid 2 binding to be sent");
    assert.equal(mock.settings.column, 0);
    assert.equal(mock.settings.row, 2);
    assert.equal(mock.settings.cellText, "身份板: 播放");
    assert.equal(mock.settings.label, "");
    assert.equal(await page.locator("#labelInput").inputValue(), "");
    assert.equal(await page.locator("#bindingLocation").textContent(), "网格 2 · 第 3 行 · 第 1 列");
    assert.equal(await page.locator("#keyPreviewText").textContent(), "身份板: 播放");

    // Clearing removes the binding sent to the plugin.
    await page.locator("#clearBtn").click();
    await waitUntil(() => Object.keys(mock.settings).length === 0, "binding to be cleared");
    assert.equal(await page.locator("#bindingEmpty").isVisible(), true);
    assert.equal(await page.locator("#binding").isHidden(), true);
    assert.equal(await page.locator("#labelInput").isDisabled(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "chooseBtn");

    // A malformed address is rejected by the backend and leaves the catalog intact.
    const requestsBeforeBadHost = mock.pluginRequests.length;
    await page.locator("#hostInput").fill("ftp://bad.example");
    await page.locator("#hostSaveBtn").click();
    await page.waitForSelector("#hostError:not([hidden])");
    assert.match(await page.locator("#hostError").textContent(), /仅支持 http:\/\/ 或 https:\/\//);
    assert.equal(await page.locator("#hostInput").inputValue(), "ftp://bad.example");
    assert.equal(await page.locator("#catalogMeta").textContent(), "2 个网格 · 106 个按钮");
    const badHostCatalogRequests = mock.pluginRequests
      .slice(requestsBeforeBadHost)
      .filter((request) => request.type === "getCatalog");
    assert.equal(badHostCatalogRequests.length, 0);

    // Pasting the grid.html URL normalizes to the origin and forces a fresh catalog read.
    const requestsBeforeGoodHost = mock.pluginRequests.length;
    await page.locator("#hostInput").fill("controller.local:5201/grid.html");
    await page.locator("#hostSaveBtn").click();
    await page.waitForFunction(() => document.getElementById("hostInput")?.value === "controller.local");
    await page.waitForFunction(() => document.getElementById("refreshBtn")?.disabled === false);
    const hostRequests = mock.pluginRequests.slice(requestsBeforeGoodHost);
    const saveRequest = hostRequests.find((request) => request.type === "saveHost");
    assert.equal(saveRequest?.host, "controller.local:5201/grid.html");
    assert.equal(saveRequest?.port, 5201);
    assert.equal(await page.locator("#portInput").inputValue(), "5201");
    await waitUntil(
      () => mock.pluginRequests.slice(requestsBeforeGoodHost).some((request) => request.type === "getCatalog" && request.force === true),
      "forced catalog refresh after saving the host",
    );
    assert.equal(mock.host, INITIAL_HOST);
    assert.equal(await page.locator("#hostError").isHidden(), true);
    assert.equal(await page.locator("#catalogMeta").textContent(), "2 个网格 · 106 个按钮");

    // Unsaved address edits are caught before a refresh.
    await page.locator("#hostInput").fill("127.0.0.1:5201");
    const catalogRequestsBeforeBlockedRefresh = mock.pluginRequests.filter((request) => request.type === "getCatalog").length;
    await page.locator("#refreshBtn").click();
    assert.match(await page.locator("#hostError").textContent(), /已修改，请先点击“保存”/);
    assert.equal(
      mock.pluginRequests.filter((request) => request.type === "getCatalog").length,
      catalogRequestsBeforeBlockedRefresh,
    );
    await page.locator("#hostInput").fill(INITIAL_HOSTNAME);
    await page.locator("#hostInput").evaluate((node) => (node as HTMLElement).blur());

    // Trigger feedback from the plugin is action-scoped and surfaced as a toast.
    await page.waitForSelector("#toast", { state: "hidden", timeout: 5_000 });
    mock.sendToInspector({
      type: "triggerResult",
      actionId: "another-action",
      ok: false,
      message: "This toast must be ignored.",
    });
    await sleep(50);
    assert.equal(await page.locator("#toast").isHidden(), true);
    mock.sendToInspector({
      type: "triggerResult",
      actionId: ACTION_CONTEXT,
      ok: false,
      message: "该网格按钮当前不存在或为空，请刷新网格后重新选择。",
    });
    await page.waitForSelector("#toast:not([hidden])");
    assert.match(await page.locator("#toastText").textContent(), /不存在或为空/);
    assert.ok((await page.locator("#toast").getAttribute("class"))?.includes("is-error"));

    // Narrow inspector layouts must not introduce page-level horizontal scrolling.
    for (const width of [280, 300, 380]) {
      await page.setViewportSize({ width, height: 640 });
      await page.waitForFunction((target) => window.innerWidth === target, width);
      const widths = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        windowWidth: window.innerWidth,
      }));
      assert.ok(widths.documentWidth <= widths.windowWidth, `horizontal overflow at ${width}px: ${JSON.stringify(widths)}`);
    }
    await page.locator("#chooseBtn").click();
    await page.waitForSelector("#overlay:not([hidden])");
    const narrowOverlay = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      windowWidth: window.innerWidth,
    }));
    assert.ok(narrowOverlay.documentWidth <= narrowOverlay.windowWidth);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#overlay", { state: "hidden" });

    assert.deepEqual(browserErrors, [], `browser reported errors:\n${browserErrors.join("\n")}`);
    console.log("UI smoke test passed.");
    console.log(`  editor messages: ${mock.messages.length}`);
    console.log(`  plugin requests: ${mock.pluginRequests.length}`);
    console.log(`  host save requests: ${mock.pluginRequests.filter((request) => request.type === "saveHost").length}`);
    console.log(`  screenshots: ${SHOTS_DIR}`);
  } finally {
    if (browser) {
      await browser.close();
    }
    await mock.stop();
    await new Promise<void>((resolve) => uiServer.close(() => resolve()));
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
