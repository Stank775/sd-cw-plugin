import { spawn } from "node:child_process";
import { get as httpsGet } from "node:https";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import streamDeck from "@elgato/streamdeck";

/**
 * Update sources are hosted in the plugin's own GitHub repository. We use the
 * GitHub Contents API (`api.github.com`) instead of `raw.githubusercontent.com`,
 * because the raw CDN host is frequently blocked even when github.com works.
 */
const REPO = "Stank775/sd-cw-plugin";
export const UPDATE_METADATA_URL = `https://api.github.com/repos/${REPO}/contents/updates.json`;
export const UPDATE_INSTALLER_URL =
  `https://api.github.com/repos/${REPO}/contents/plugin/com.sdcwplugs.cwgrid.streamDeckPlugin`;

const GITHUB_HEADERS: Record<string, string> = {
  "User-Agent": "sd-cw-plugs",
  Accept: "application/vnd.github+json",
};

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

const CAUSE_HINTS: Record<string, string> = {
  UND_ERR_CONNECT_TIMEOUT: "连接超时",
  ECONNRESET: "连接被重置",
  ECONNREFUSED: "连接被拒绝",
  ENOTFOUND: "找不到主机",
  EHOSTUNREACH: "主机不可达",
  ENETUNREACH: "网络不可达",
  ETIMEDOUT: "连接超时",
  CERT_NOT_YET_VALID: "系统时间不正确（早于证书生效时间）",
  CERT_HAS_EXPIRED: "系统时间不正确或证书已过期",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "证书校验失败",
};

function describeErrorCause(error: unknown): string {
  const cause = (error as { cause?: unknown } | undefined)?.cause;
  if (cause && typeof cause === "object") {
    const code = (cause as { code?: string }).code;
    if (code) {
      return CAUSE_HINTS[code] ?? code;
    }
    const name = (cause as { name?: string }).name;
    if (name) {
      return CAUSE_HINTS[name] ?? name;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return "未知网络错误";
}

interface GitHubContent {
  content?: string;
  encoding?: string;
  message?: string;
}

function decodeBase64(content: string): Buffer {
  // GitHub may wrap base64 content with line breaks.
  return Buffer.from(content.replace(/\s+/g, ""), "base64");
}

async function fetchGitHubContentSecure(
  url: string,
  fetchImpl: typeof fetch,
): Promise<GitHubContent> {
  const response = await fetchImpl(url, { headers: GITHUB_HEADERS });
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { message?: string };
      detail = body?.message ? `：${body.message}` : "";
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw new UpdateError(`更新服务器返回 HTTP ${response.status}${detail}`);
  }
  return (await response.json()) as GitHubContent;
}

function fetchGitHubContentInsecure(url: string): Promise<GitHubContent> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const request = httpsGet(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        headers: GITHUB_HEADERS,
        // Opt-in only: skips TLS certificate verification. Required for hosts
        // whose system clock is wrong (e.g. CERT_NOT_YET_VALID). Not default.
        rejectUnauthorized: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            reject(new UpdateError(`更新服务器返回 HTTP ${status}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as GitHubContent);
          } catch {
            reject(new UpdateError("更新信息格式不正确"));
          }
        });
      },
    );
    request.on("error", (error) => reject(new UpdateError(describeErrorCause(error))));
    request.setTimeout(30_000, () => request.destroy(new Error("请求超时")));
  });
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

  async checkForUpdate(
    currentVersionOverride?: string,
    verifyTls = true,
  ): Promise<UpdateCheckResult> {
    let content: string | undefined;
    try {
      const payload = verifyTls
        ? await fetchGitHubContentSecure(UPDATE_METADATA_URL, this.#fetchImpl)
        : await fetchGitHubContentInsecure(UPDATE_METADATA_URL);
      content = payload.content;
    } catch (error) {
      if (error instanceof UpdateError) {
        throw error;
      }
      throw new UpdateError(`无法访问更新服务器：${describeErrorCause(error)}`);
    }

    if (typeof content !== "string") {
      throw new UpdateError("更新信息内容为空");
    }

    let metadata: { version?: string; notes?: string; changelogUrl?: string; url?: string };
    try {
      metadata = JSON.parse(decodeBase64(content).toString("utf8")) as {
        version?: string;
        notes?: string;
        changelogUrl?: string;
        url?: string;
      };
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

  async downloadUpdate(verifyTls = true): Promise<string> {
    let content: string | undefined;
    try {
      const payload = verifyTls
        ? await fetchGitHubContentSecure(UPDATE_INSTALLER_URL, this.#fetchImpl)
        : await fetchGitHubContentInsecure(UPDATE_INSTALLER_URL);
      content = payload.content;
    } catch (error) {
      if (error instanceof UpdateError) {
        throw error;
      }
      throw new UpdateError(`下载更新包失败：${describeErrorCause(error)}`);
    }

    if (typeof content !== "string") {
      throw new UpdateError("下载更新包失败：文件内容缺失");
    }

    const buffer = decodeBase64(content);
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
