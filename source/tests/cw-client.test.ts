import assert from "node:assert/strict";
import test from "node:test";

import {
  CharacterWorksClient,
  CharacterWorksError,
  parseGridCellsResponse,
} from "../src/lib/cw-client.ts";

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function commandOf(call: FetchCall): Record<string, unknown> {
  return JSON.parse(String(call.init.body)) as Record<string, unknown>;
}

function fakeFetch(handler: (call: FetchCall) => Response | Promise<Response>): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const HOST = "http://10.0.0.10:5201";

test("list_grid_names is posted as JSON to the controller root", async () => {
  const { fetchImpl, calls } = fakeFetch(() => jsonResponse({ result: "success", grids: ["网格 1", "网格 1", "网格 2"] }));
  const client = new CharacterWorksClient({ fetchImpl });

  const names = await client.listGridNames(HOST);
  assert.deepEqual(names, ["网格 1", "网格 2"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${HOST}/`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal((calls[0].init.headers as Record<string, string>)["Content-Type"], "application/json; charset=utf-8");
  assert.deepEqual(commandOf(calls[0]), { action: "list_grid_names" });
});

test("parseGridCellsResponse flattens controller entries into a dense grid", () => {
  const grid = parseGridCellsResponse("网格 1", {
    result: "success",
    grids: [
      {
        size: [3, 2],
        cells: [
          { position: [2, 1], text: "四刀四神: 播放\n四刀四神: 播放", key: "", color: [77, 255, 255] },
          { position: [0, 0], text: "今日出战表: 播放", key: "1", color: [300, -5, 20.6] },
          { position: [-1, 0], text: "ignored", color: [0, 0, 0] },
          { position: [1, 0], text: "first", key: "", color: [1, 2, 3] },
          { position: [1, "0"], text: "ignored too", color: [0, 0, 0] },
        ],
      },
      { cells: [{ position: [1, 0], text: "second", key: "k", color: ["x", 2, 3] }] },
      { size: "invalid" },
      null,
    ],
  });

  assert.deepEqual(grid.size, [3, 2]);
  assert.deepEqual(grid.cells, [
    { position: [0, 0], text: "今日出战表: 播放", key: "1", color: [255, 0, 21] },
    { position: [1, 0], text: "second", key: "k", color: [98, 108, 122] },
    { position: [2, 1], text: "四刀四神: 播放\n四刀四神: 播放", key: "", color: [77, 255, 255] },
  ]);
});

test("parseGridCellsResponse grows a missing size, handles empty data, and clamps dimensions", () => {
  const sparse = parseGridCellsResponse("网格 2", {
    result: "success",
    grids: [{ cells: [{ position: [4, 6], text: "sparse", key: "", color: [1, 2, 3] }] }],
  });
  assert.deepEqual(sparse.size, [5, 7]);

  const huge = parseGridCellsResponse("big", {
    result: "success",
    grids: [{ size: [1000, 1000], cells: [] }],
  });
  assert.deepEqual(huge.size, [64, 128]);

  assert.deepEqual(parseGridCellsResponse("empty", { result: "success", grids: [] }), {
    name: "empty",
    size: [0, 0],
    cells: [],
  });
});

test("listCatalog chains names and cells and preserves Unicode", async () => {
  const { fetchImpl, calls } = fakeFetch(({ init }) => {
    const command = JSON.parse(String(init.body)) as { action: string; grid?: string };
    if (command.action === "list_grid_names") {
      return jsonResponse({ result: "success", grids: ["网格 1", "网格 2"] });
    }
    return jsonResponse({
      result: "success",
      grids: [
        {
          size: [1, 1],
          cells: [{ position: [0, 0], text: command.grid === "网格 1" ? "网格一的按钮" : "网格二的按钮", key: "", color: [1, 2, 3] }],
        },
      ],
    });
  });
  const client = new CharacterWorksClient({ fetchImpl });

  const catalog = await client.listCatalog(HOST);
  assert.equal(catalog.host, HOST);
  assert.equal(catalog.grids.length, 2);
  assert.equal(catalog.grids[0].cells[0].text, "网格一的按钮");
  assert.equal(catalog.grids[1].cells[0].text, "网格二的按钮");
  assert.deepEqual(calls.map(commandOf), [
    { action: "list_grid_names" },
    { action: "list_grid_cells", grid: "网格 1" },
    { action: "list_grid_cells", grid: "网格 2" },
  ]);
});

test("activateGridCell sends the controller's exact command and returns warnings", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    jsonResponse({
      result: "success",
      warnings: [{ code: "cell_empty", description: "Specified cell does not exist, or it is empty." }],
    }),
  );
  const client = new CharacterWorksClient({ fetchImpl });

  const warnings = await client.activateGridCell(HOST, "网格 1", 12, 11);
  assert.deepEqual(warnings, [{ code: "cell_empty", description: "Specified cell does not exist, or it is empty." }]);
  assert.deepEqual(commandOf(calls[0]), {
    action: "activate_grid_cell",
    grid: "网格 1",
    cell: [12, 11],
  });

  await assert.rejects(() => client.activateGridCell(HOST, "网格 1", -1, 0), (error: unknown) => {
    return error instanceof CharacterWorksError && error.code === "invalid-data";
  });
  assert.equal(calls.length, 1);
});

test("remote failures surface the controller's error code and description", async () => {
  const { fetchImpl, calls } = fakeFetch(() =>
    jsonResponse({
      result: "failure",
      errors: [{ code: "grid_not_found", description: "No grid found with given name." }],
    }),
  );
  const client = new CharacterWorksClient({ fetchImpl });

  await assert.rejects(
    () => client.activateGridCell(HOST, "does not exist", 0, 0),
    (error: unknown) => {
      assert.ok(error instanceof CharacterWorksError);
      assert.equal(error.code, "remote");
      assert.equal(error.remoteCode, "grid_not_found");
      assert.match(error.message, /No grid found with given name/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test("HTTP errors, malformed JSON, and unexpected payloads are reported clearly", async () => {
  const httpError = fakeFetch(() => jsonResponse({ result: "failure", errors: [{ code: "busy", description: "Try later" }] }, 503));
  await assert.rejects(() => new CharacterWorksClient({ fetchImpl: httpError.fetchImpl }).listGridNames(HOST), (error: unknown) => {
    assert.ok(error instanceof CharacterWorksError);
    assert.equal(error.code, "http");
    assert.match(error.message, /HTTP 503/);
    return true;
  });

  const badJson = fakeFetch(() => new Response("<html>not json</html>", { status: 200 }));
  await assert.rejects(() => new CharacterWorksClient({ fetchImpl: badJson.fetchImpl }).listGridNames(HOST), (error: unknown) => {
    return error instanceof CharacterWorksError && error.code === "invalid-response";
  });

  const badShape = fakeFetch(() => jsonResponse({ result: "success", grids: { "网格 1": [] } }));
  await assert.rejects(() => new CharacterWorksClient({ fetchImpl: badShape.fetchImpl }).listGridNames(HOST), (error: unknown) => {
    return error instanceof CharacterWorksError && error.code === "invalid-data";
  });
});

test("network failures and timeouts are translated into readable errors", async () => {
  const refused = fakeFetch(() => {
    const error = new TypeError("fetch failed") as TypeError & { cause?: unknown };
    error.cause = { code: "ECONNREFUSED" };
    throw error;
  });
  await assert.rejects(() => new CharacterWorksClient({ fetchImpl: refused.fetchImpl }).listGridNames(HOST), (error: unknown) => {
    assert.ok(error instanceof CharacterWorksError);
    assert.equal(error.code, "network");
    assert.match(error.message, /连接被拒绝/);
    return true;
  });

  const hangingFetch = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), {
        once: true,
      });
    });
  }) as typeof fetch;
  const client = new CharacterWorksClient({ fetchImpl: hangingFetch, timeoutMs: 25 });
  await assert.rejects(() => client.listGridNames(HOST), (error: unknown) => {
    assert.ok(error instanceof CharacterWorksError);
    assert.equal(error.code, "timeout");
    assert.match(error.message, /超时/);
    return true;
  });
});

test("transient 502/503/504 responses are retried before failing", async () => {
  let attempt = 0;
  const { fetchImpl, calls } = fakeFetch(() => {
    attempt += 1;
    if (attempt < 3) {
      return jsonResponse({ result: "failure", errors: [{ code: "busy", description: "Try later" }] }, 503);
    }
    return jsonResponse({ result: "success", grids: ["网格 1"] });
  });

  const client = new CharacterWorksClient({ fetchImpl, timeoutMs: 5_000 });
  const names = await client.listGridNames(HOST);
  assert.deepEqual(names, ["网格 1"]);
  assert.equal(calls.length, 3);
});
