import assert from "node:assert/strict";
import test from "node:test";

import { compareVersions, UpdateError, UpdateService } from "../src/lib/update-service.ts";

function jsonFetch(body: unknown, status = 200): typeof fetch {
  return (async () => {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

test("compareVersions orders dotted versions numerically", () => {
  assert.equal(compareVersions("1.2.0.0", "1.1.9.9"), 1);
  assert.equal(compareVersions("1.1.0.0", "1.2.0.0"), -1);
  assert.equal(compareVersions("1.1.0.0", "1.1.0.0"), 0);
  assert.equal(compareVersions("1.2", "1.2.0.0"), 0);
  assert.equal(compareVersions("2.0.0.0", "1.9.9.9"), 1);
});

test("checkForUpdate reports newer versions and their notes", async () => {
  const service = new UpdateService(
    jsonFetch({ version: "1.3.0.0", notes: "新增功能", changelogUrl: "https://example.test/changelog" }),
  );
  const result = await service.checkForUpdate("1.2.0.0");
  assert.equal(result.currentVersion, "1.2.0.0");
  assert.equal(result.latestVersion, "1.3.0.0");
  assert.equal(result.updateAvailable, true);
  assert.equal(result.notes, "新增功能");
  assert.equal(result.changelogUrl, "https://example.test/changelog");

  const current = await service.checkForUpdate("1.4.0.0");
  assert.equal(current.updateAvailable, false);
});

test("checkForUpdate surfaces server, JSON, and metadata errors", async () => {
  await assert.rejects(
    () => new UpdateService(jsonFetch({ version: "1.3.0.0" }, 500)).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /HTTP 500/.test(error.message),
  );

  await assert.rejects(
    () =>
      new UpdateService(
        (async () => new Response("not-json", { status: 200 })) as typeof fetch,
      ).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /格式不正确/.test(error.message),
  );

  await assert.rejects(
    () => new UpdateService(jsonFetch({ notes: "missing version" })).checkForUpdate("1.0.0.0"),
    (error: unknown) => error instanceof UpdateError && /缺少版本号/.test(error.message),
  );
});
