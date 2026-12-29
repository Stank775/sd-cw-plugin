import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import streamDeck from "@elgato/streamdeck";

/**
 * Update endpoint metadata is hosted in the plugin's own GitHub repository.
 * Keep `updates.json` at the repository root and the installer under
 * `plugin/com.sdcwplugs.cwgrid.streamDeckPlugin`.
 */
export const UPDATE_METADATA_URL =
  "https://raw.githubusercontent.com/Stank775/sd-cw-plugin/main/updates.json";
export const UPDATE_INSTALLER_URL =
  "https://raw.githubusercontent.com/Stank775/sd-cw-plugin/main/plugin/com.sdcwplugs.cwgrid.streamDeckPlugin";

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  notes?: string;
  changelogUrl?: string;
}

export class UpdateError extends Error {
  override readonly name = "UpdateError";

  constructor(message: string) {
    super(message);
  }
}

/** Compares two dotted numeric versions, e.g. "1.2.0.0" > "1.1.9.0". */
export function compareVersions(left: string, right: string): number {
  const a = left.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = right.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

function openPath(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const command =
      process.platform === "win32"
        ? { file: "cmd", args: ["/c", "start", "", filePath] }
        : process.platform === "darwin"
          ? { file: "open", args: [filePath] }
          : { file: "xdg-open", args: [filePath] };
    const child = spawn(command.file, command.args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export class UpdateService {
  readonly #fetchImpl: typeof fetch;
  #downloadedPath: string | undefined;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.#fetchImpl = fetchImpl;
  }

  async checkForUpdate(currentVersionOverride?: string): Promise<UpdateCheckResult> {
    let text: string;
    try {
      const response = await this.#fetchImpl(UPDATE_METADATA_URL);
      if (!response.ok) {
        throw new UpdateError(`更新服务器返回 HTTP ${response.status}`);
      }
      text = await response.text();
    } catch (error) {
      throw new UpdateError(
        error instanceof Error ? `无法访问更新服务器：${error.message}` : "无法访问更新服务器",
      );
    }

    let metadata: { version?: string; notes?: string; changelogUrl?: string; url?: string };
    try {
      metadata = JSON.parse(text) as { version?: string; notes?: string; changelogUrl?: string; url?: string };
    } catch {
      throw new UpdateError("更新信息格式不正确");
    }

    if (!metadata?.version) {
      throw new UpdateError("更新信息缺少版本号");
    }

    const currentVersion = currentVersionOverride ?? streamDeck.info.plugin.version;
    const updateAvailable = compareVersions(metadata.version, currentVersion) > 0;
    return {
      currentVersion,
      latestVersion: metadata.version,
      updateAvailable,
      notes: metadata.notes,
      changelogUrl: metadata.changelogUrl,
    };
  }

  get downloadedPath(): string | undefined {
    return this.#downloadedPath;
  }

  async downloadUpdate(): Promise<string> {
    let response: Response;
    try {
      response = await this.#fetchImpl(UPDATE_INSTALLER_URL);
    } catch (error) {
      throw new UpdateError(
        error instanceof Error ? `下载更新包失败：${error.message}` : "下载更新包失败",
      );
    }
    if (!response.ok) {
      throw new UpdateError(`下载更新包失败：HTTP ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const directory = await mkdtemp(path.join(os.tmpdir(), "sd-cw-plugs-update-"));
    const filePath = path.join(directory, "com.sdcwplugs.cwgrid.streamDeckPlugin");
    await writeFile(filePath, buffer);
    this.#downloadedPath = filePath;
    return filePath;
  }

  async openInstaller(): Promise<void> {
    if (!this.#downloadedPath) {
      throw new UpdateError("尚未下载更新包");
    }
    await openPath(this.#downloadedPath);
  }
}
