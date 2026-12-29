import streamDeck, {
  action,
  SingletonAction,
  type DidReceiveSettingsEvent,
  type KeyAction,
  type KeyDownEvent,
  type SendToPluginEvent,
  type WillAppearEvent,
} from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";

import {
  hasBinding,
  reconcileWithCatalog,
  sanitizeActionSettings,
  sanitizeGlobalSettings,
  type GridActionSettings,
} from "../lib/action-settings.ts";
import { CharacterWorksError, type Catalog, type CharacterWorksWarning } from "../lib/cw-client.ts";
import { GridService } from "../lib/grid-service.ts";
import {
  buildOrigin,
  hostnameFromHost,
  HostError,
  normalizeHost,
  normalizePort,
  originFromSettings,
  portFromHost,
} from "../lib/host.ts";
import { renderKeyDataUrl } from "../lib/key-image.ts";
import { UpdateService } from "../lib/update-service.ts";

export const ACTION_UUID = "com.sdcwplugs.cwgrid.trigger";

const MISSING_LABEL = "按钮不存在\n请重新选择";
const MISSING_COLOR = [229, 72, 77];
const EMPTY_CELL_WARNING = "cell_empty";
const GRID_NOT_FOUND = "grid_not_found";

type PiPayload = Parameters<typeof streamDeck.ui.sendToPropertyInspector>[0];

interface PiRequest {
  type: string;
  reqId?: string;
  pi?: string;
  host?: string;
  port?: unknown;
  force: boolean;
  insecure: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePiRequest(value: unknown): PiRequest | null {
  if (!isRecord(value) || typeof value.type !== "string") {
    return null;
  }
  return {
    type: value.type,
    reqId: typeof value.reqId === "string" ? value.reqId : undefined,
    pi: typeof value.pi === "string" ? value.pi : undefined,
    host: typeof value.host === "string" ? value.host : undefined,
    port: value.port,
    force: value.force === true,
    insecure: value.insecure === true,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return "发生未知错误。";
}

@action({ UUID: ACTION_UUID })
export class GridTriggerAction extends SingletonAction<GridActionSettings> {
  readonly #service: GridService;
  readonly #updates: UpdateService;

  constructor(service: GridService = new GridService(), updates: UpdateService = new UpdateService()) {
    super();
    this.#service = service;
    this.#updates = updates;
  }

  override async onWillAppear(ev: WillAppearEvent<GridActionSettings>): Promise<void> {
    if (!ev.action.isKey()) {
      return;
    }
    const settings = sanitizeActionSettings(ev.payload.settings);
    await this.#applyVisual(ev.action, settings);

    // If the grid was fetched recently, bring this newly visible key in sync
    // without making the key wait on a network request.
    try {
      const host = await this.#readHost();
      const catalog = host ? this.#service.peek(host) : undefined;
      if (catalog) {
        await this.#syncVisibleActions(catalog);
      }
    } catch (error) {
      streamDeck.logger.debug(`Grid sync on appear skipped: ${errorMessage(error)}`);
    }
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<GridActionSettings>): Promise<void> {
    if (!ev.action.isKey()) {
      return;
    }
    await this.#applyVisual(ev.action, sanitizeActionSettings(ev.payload.settings));
  }

  override async onKeyDown(ev: KeyDownEvent<GridActionSettings>): Promise<void> {
    const settings = sanitizeActionSettings(ev.payload.settings);
    if (!hasBinding(settings)) {
      await ev.action.showAlert();
      return;
    }
    if (settings.missing) {
      await ev.action.showAlert();
      await this.#send({
        type: "triggerResult",
        actionId: ev.action.id,
        ok: false,
        message: "这个按钮已不在网格中，请在属性面板中重新选择。",
      }, { waitForInspector: false });
      return;
    }

    try {
      const host = await this.#readHost();
      if (!host) {
        await ev.action.showAlert();
        await this.#send({
          type: "triggerResult",
          actionId: ev.action.id,
          ok: false,
          message: "尚未配置 CharacterWorks 控制器地址，请在属性面板中设置后重试。",
        }, { waitForInspector: false });
        return;
      }
      const warnings = await this.#service.activate(
        host,
        settings.gridName as string,
        settings.column as number,
        settings.row as number,
      );
      const emptyCell = warnings.find((warning) => warning.code === EMPTY_CELL_WARNING);
      if (emptyCell) {
        await this.#markMissing(ev.action, settings, "按钮当前不存在或为空。");
        await ev.action.showAlert();
        await this.#send({
          type: "triggerResult",
          actionId: ev.action.id,
          ok: false,
          message: "该网格按钮当前不存在或为空，请刷新网格后重新选择。",
        }, { waitForInspector: false });
        return;
      }

      const extraWarnings = warnings.filter((warning) => warning.code !== EMPTY_CELL_WARNING);
      if (extraWarnings.length > 0) {
        streamDeck.logger.warn(`CharacterWorks warnings: ${describeWarnings(extraWarnings)}`);
      }
      await ev.action.showOk();
      await this.#send({
        type: "triggerResult",
        actionId: ev.action.id,
        ok: true,
        message: "已发送到 CharacterWorks。",
      }, { waitForInspector: false });
      streamDeck.logger.info(`Activated "${settings.gridName}" cell [${settings.column}, ${settings.row}].`);
    } catch (error) {
      let nextSettings: GridActionSettings | undefined;
      if (error instanceof CharacterWorksError && error.remoteCode === GRID_NOT_FOUND) {
        nextSettings = { ...settings, missing: true };
        await ev.action.setSettings(nextSettings);
        await this.#applyVisual(ev.action, nextSettings);
      }
      await ev.action.showAlert();
      const message = errorMessage(error);
      streamDeck.logger.error(`Failed to activate "${settings.gridName}" cell [${settings.column}, ${settings.row}]: ${message}`);
      await this.#send({
        type: "triggerResult",
        actionId: ev.action.id,
        ok: false,
        message,
      }, { waitForInspector: false });
    }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, GridActionSettings>): Promise<void> {
    const request = parsePiRequest(ev.payload);
    if (!request) {
      await this.#send({ type: "error", message: "属性面板请求格式不正确。" });
      return;
    }
    streamDeck.logger.info(`Property inspector request received: ${request.type}`);
    const base = { reqId: request.reqId, pi: request.pi };

    switch (request.type) {
      case "hello": {
        try {
          const globalSettings = await this.#readGlobal();
          const host = originFromSettings(globalSettings.host, globalSettings.port);
          const settings = sanitizeActionSettings(await ev.action.getSettings());
          await this.#send({
            ...base,
            type: "bootstrap",
            host,
            hostname: hostnameFromHost(host),
            port: portFromHost(host),
            settings,
            insecureUpdate: globalSettings.insecureUpdate === true,
          });
        } catch (error) {
          const message = errorMessage(error);
          streamDeck.logger.error(`Failed to initialize the property inspector: ${message}`);
          await this.#send({
            ...base,
            type: "bootstrap",
            ok: false,
            host: "",
            message,
          });
        }
        return;
      }
      case "saveHost": {
        try {
          const hostPart = normalizeHost(request.host);
          const port = normalizePort(request.port);
          const host = buildOrigin(hostPart, port);
          const current = sanitizeGlobalSettings(await streamDeck.settings.getGlobalSettings());
          await streamDeck.settings.setGlobalSettings({ ...current, host: hostPart, port });
          await this.#send({
            ...base,
            type: "hostResult",
            ok: true,
            host,
            hostname: hostnameFromHost(host),
            port,
          });
          streamDeck.logger.info(`CharacterWorks host saved: ${host}`);
        } catch (error) {
          const message = error instanceof HostError ? error.message : errorMessage(error);
          await this.#send({ ...base, type: "hostResult", ok: false, message });
        }
        return;
      }
      case "getCatalog": {
        let host = "";
        try {
          host = (await this.#readHost()) ?? "";
          if (!host) {
            await this.#send({
              ...base,
              type: "catalog",
              ok: false,
              host: "",
              code: "not_configured",
              message: "尚未配置 CharacterWorks 控制器地址，请先在上方输入地址并保存。",
            });
            return;
          }
          const catalog = await this.#service.getCatalog(host, { force: request.force });
          // A single key that fails to sync must not hide an otherwise valid
          // catalog from the property inspector.
          try {
            await this.#syncVisibleActions(catalog);
          } catch (error) {
            streamDeck.logger.warn(`Failed to sync visible actions after catalog load: ${errorMessage(error)}`);
          }
          await this.#send({ ...base, type: "catalog", ok: true, host, catalog });
          streamDeck.logger.info(
            `Loaded ${catalog.grids.length} grid(s), ${catalog.grids.reduce((sum, grid) => sum + grid.cells.length, 0)} cell(s) from ${host}.`,
          );
        } catch (error) {
          const message = errorMessage(error);
          streamDeck.logger.error(`Failed to load grids: ${message}`);
          await this.#send({
            ...base,
            type: "catalog",
            ok: false,
            host,
            code: error instanceof CharacterWorksError ? error.code : "unknown",
            message,
          });
        }
        return;
      }
      case "checkUpdate": {
        try {
          const verifyTls = !(await this.#insecureUpdate());
          const result = await this.#updates.checkForUpdate(undefined, verifyTls);
          await this.#send({ ...base, type: "updateCheck", ok: true, ...result });
        } catch (error) {
          await this.#send({ ...base, type: "updateCheck", ok: false, message: errorMessage(error) });
        }
        return;
      }
      case "downloadUpdate": {
        try {
          const verifyTls = !(await this.#insecureUpdate());
          const filePath = await this.#updates.downloadUpdate(verifyTls);
          await this.#send({ ...base, type: "updateDownload", ok: true, path: filePath });
        } catch (error) {
          await this.#send({ ...base, type: "updateDownload", ok: false, message: errorMessage(error) });
        }
        return;
      }
      case "setInsecureUpdate": {
        try {
          const insecure = request.insecure === true;
          const current = sanitizeGlobalSettings(await streamDeck.settings.getGlobalSettings());
          await streamDeck.settings.setGlobalSettings({ ...current, insecureUpdate: insecure });
          await this.#send({ ...base, type: "insecureUpdateResult", ok: true, insecure });
        } catch (error) {
          await this.#send({ ...base, type: "insecureUpdateResult", ok: false, message: errorMessage(error) });
        }
        return;
      }
      case "openUpdate": {
        try {
          await this.#updates.openInstaller();
          await this.#send({
            ...base,
            type: "updateOpen",
            ok: true,
            message: "已打开安装包，请按 Stream Deck 提示完成更新。",
          });
        } catch (error) {
          await this.#send({ ...base, type: "updateOpen", ok: false, message: errorMessage(error) });
        }
        return;
      }
      default:
        await this.#send({ ...base, type: "error", message: `不支持的请求类型：${request.type}` });
    }
  }

  async #readHost(): Promise<string> {
    const global = await this.#readGlobal();
    return originFromSettings(global.host, global.port);
  }

  async #readGlobal(): Promise<ReturnType<typeof sanitizeGlobalSettings>> {
    return sanitizeGlobalSettings(await streamDeck.settings.getGlobalSettings());
  }

  async #insecureUpdate(): Promise<boolean> {
    const global = await this.#readGlobal();
    return global.insecureUpdate === true;
  }

  async #markMissing(actionInstance: KeyAction<GridActionSettings>, settings: GridActionSettings, reason: string): Promise<void> {
    const next: GridActionSettings = { ...settings, missing: true };
    await actionInstance.setSettings(next);
    await this.#applyVisual(actionInstance, next);
    streamDeck.logger.warn(`Marked "${settings.gridName}" cell [${settings.column}, ${settings.row}] as missing: ${reason}`);
  }

  async #applyVisual(actionInstance: KeyAction<GridActionSettings>, settings: GridActionSettings): Promise<void> {
    if (!hasBinding(settings)) {
      await actionInstance.setImage();
      return;
    }
    if (settings.missing) {
      await actionInstance.setImage(renderKeyDataUrl({ color: MISSING_COLOR, label: MISSING_LABEL }));
      return;
    }
    await actionInstance.setImage(
      renderKeyDataUrl({
        text: settings.cellText,
        color: settings.cellColor,
        label: settings.label,
        fontSize: settings.fontSize,
      }),
    );
  }

  async #syncVisibleActions(catalog: Catalog): Promise<void> {
    for (const actionInstance of this.actions) {
      if (!actionInstance.isKey()) {
        continue;
      }
      try {
        const settings = sanitizeActionSettings(await actionInstance.getSettings());
        if (!hasBinding(settings)) {
          continue;
        }
        const result = reconcileWithCatalog(settings, catalog.grids);
        if (result.changed) {
          await actionInstance.setSettings(result.settings);
          await this.#applyVisual(actionInstance, result.settings);
        } else if (result.missing) {
          await this.#applyVisual(actionInstance, result.settings);
        }
      } catch (error) {
        streamDeck.logger.debug(`Could not sync one visible action: ${errorMessage(error)}`);
      }
    }
  }

  async #send(
    payload: Record<string, unknown>,
    options: { waitForInspector?: boolean } = {},
  ): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const deliver = (): void => {
        void streamDeck.ui
          .sendToPropertyInspector(payload as PiPayload)
          .catch(() => undefined)
          .finally(finish);
      };

      if (streamDeck.ui.action || options.waitForInspector === false) {
        deliver();
        return;
      }

      // The first property-inspector request can arrive before Stream Deck has
      // notified the plugin that the inspector became visible. Wait briefly for
      // that notification instead of silently dropping the response.
      let disposable: { dispose(): void } | undefined;
      disposable = streamDeck.ui.onDidAppear(() => {
        disposable?.dispose();
        if (!settled) {
          deliver();
        }
      });
      setTimeout(() => {
        disposable?.dispose();
        if (!settled) {
          streamDeck.logger.warn(`Property inspector was not active; discarded "${String(payload.type)}" response.`);
          finish();
        }
      }, 1500);
    });
  }
}

function describeWarnings(warnings: CharacterWorksWarning[]): string {
  return warnings.map((warning) => `${warning.code}${warning.description ? ` (${warning.description})` : ""}`).join(", ");
}
