import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { compareVersions, UpdateError, UpdateService } from "../src/lib/update-service.ts";

function b64(value: string | Buffer): string {
  return Buffer.isBuffer(value) ? value.toString("base64") : Buffer.from(value, "utf8").toString("base64");
}

function contentFetch(content: string | Buffer, status = 200): typeof fetch {
  return (async () => {
    return new Response(
      JSON.stringify({ content: b64(content), encoding: "base64" }),
      { status, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
}

test("compareVersions orders dotted versions numerically", () => {
  assert.equal(compareVersions("1.2.0.0", "1.1.9.9"), 1);
  assert.equal(compareVersions("1.1.0.0", "1.2.0.0"), -1);
  assert.equal(compareVersions("1.1.0.0", "1.1.0.0"), 0);
  assert.equal(compareVersions("1.2", "1.2.0.0"), 0);
  assert.equal(compareVersions("2.0.0.0", "1.9.9.9"), 1);
});

test("checkForUpdate decodes GitHub Contents responses and reports newer versions", async () => {
  const meta = { version: "1.3.0.0", notes: "新增功能", changelogUrl: "https://example.test/changelog" };
  const service = new UpdateService(contentFetch(JSON.stringify(meta)));

  const result = await service.checkForUpdate("1.2.0.0");
  assert.equal(result.currentVersion, "1.2.0.0");
  assert.equal(result.latestVersion, "1.3.0.0");
  assert.equal(result.updateAvailable, true);
  assert.equal(result.notes, "新增功能");
  assert.equal(result.changelogUrl, "https://example.test/changelog");

  const current = await service.checkForUpdate("1.4.0.0");
  assert.equal(current.updateAvailable, false);
});

test("checkForUpdate surfaces HTTP, JSON, and metadata errors", async () => {
  const httpError = (async () =>
    new Response(JSON.stringify({ message: "Not Found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  await assert.rejects(
    () => new UpdateService(httpError).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /HTTP 404/.test(error.message),
  );

  await assert.rejects(
    () => new UpdateService(contentFetch("not-json")).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /格式不正确/.test(error.message),
  );

  await assert.rejects(
    () => new UpdateService(contentFetch(JSON.stringify({ notes: "missing version" }))).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /缺少版本号/.test(error.message),
  );
});

test("downloadUpdate decodes and writes the installer", async () => {
  const bytes = Buffer.from("PK\u0003\u0004streamdeck-installer");
  const service = new UpdateService(contentFetch(bytes));
  const filePath = await service.downloadUpdate();
  assert.equal(service.downloadedPath, filePath);
  const written = await readFile(filePath);
  assert.deepEqual(written, bytes);
});
