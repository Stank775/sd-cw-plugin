import assert from "node:assert/strict";
import test from "node:test";

import {
  buildOrigin,
  DEFAULT_HOST,
  DEFAULT_PORT,
  hostnameFromHost,
  HostError,
  normalizeHost,
  normalizePort,
  originFromSettings,
  portFromHost,
} from "../src/lib/host.ts";

test("normalizeHost accepts the usual address forms and strips the port/path", () => {
  assert.equal(normalizeHost("localhost"), "http://localhost");
  assert.equal(normalizeHost("http://localhost"), "http://localhost");
  assert.equal(normalizeHost("https://example.test"), "https://example.test");
  assert.equal(normalizeHost("10.0.0.10"), "http://10.0.0.10");
  assert.equal(normalizeHost("10.0.0.10:5201"), "http://10.0.0.10");
  assert.equal(normalizeHost("  http://10.0.0.10:5201/grid.html  "), "http://10.0.0.10");
  assert.equal(normalizeHost("controller.local:5201"), "http://controller.local");
  assert.equal(normalizeHost("[fd00::1]:5201/grid.html"), "http://[fd00::1]");
});

test("normalizeHost rejects unsupported or malformed values", () => {
  for (const value of [undefined, null, 42, "", "   ", "ftp://example.test", "http://", "http://user:pass@example.test"]) {
    assert.throws(() => normalizeHost(value), HostError, `expected ${String(value)} to be rejected`);
  }
});

test("normalizePort falls back to the default for missing or invalid values", () => {
  assert.equal(normalizePort(5201), 5201);
  assert.equal(normalizePort("5201"), 5201);
  assert.equal(normalizePort(80), 80);
  assert.equal(normalizePort("80"), 80);
  assert.equal(normalizePort(1), 1);
  assert.equal(normalizePort(65535), 65535);
  assert.equal(normalizePort(undefined), DEFAULT_PORT);
  assert.equal(normalizePort(null), DEFAULT_PORT);
  assert.equal(normalizePort(0), DEFAULT_PORT);
  assert.equal(normalizePort(65536), DEFAULT_PORT);
  assert.equal(normalizePort("abc"), DEFAULT_PORT);
  assert.equal(normalizePort(""), DEFAULT_PORT);
  assert.equal(normalizePort(-1), DEFAULT_PORT);
});

test("buildOrigin combines an address with a port", () => {
  assert.equal(buildOrigin("http://localhost", 5201), "http://localhost:5201");
  assert.equal(buildOrigin("localhost", 8080), "http://localhost:8080");
  assert.equal(buildOrigin("https://controller.local", 5201), "https://controller.local:5201");
});

test("hostnameFromHost and portFromHost split a full origin for display", () => {
  assert.equal(hostnameFromHost("http://localhost:5201"), "localhost");
  assert.equal(portFromHost("http://localhost:5201"), 5201);
  assert.equal(hostnameFromHost("http://192.168.1.4:8080"), "192.168.1.4");
  assert.equal(portFromHost("http://192.168.1.4:8080"), 8080);
  assert.equal(hostnameFromHost("http://localhost"), "localhost");
  assert.equal(portFromHost("http://localhost"), DEFAULT_PORT);
});

test("originFromSettings falls back to localhost and prefers a saved port", () => {
  assert.equal(originFromSettings(undefined, undefined), "http://localhost:5201");
  assert.equal(originFromSettings("", undefined), "http://localhost:5201");
  assert.equal(originFromSettings("http://192.168.1.4:8080", undefined), "http://192.168.1.4:8080");
  assert.equal(originFromSettings("http://localhost", 5201), "http://localhost:5201");
  assert.equal(originFromSettings("localhost:8080", undefined), "http://localhost:8080");
  assert.equal(originFromSettings("http://localhost", undefined), "http://localhost:5201");
  assert.equal(originFromSettings("http://localhost", 8080), "http://localhost:8080");
  assert.equal(originFromSettings("not a url with spaces", undefined), "http://localhost:5201");
});

test("defaults are the documented localhost:5201", () => {
  assert.equal(DEFAULT_HOST, "localhost");
  assert.equal(DEFAULT_PORT, 5201);
});
