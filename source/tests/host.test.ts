import assert from "node:assert/strict";
import test from "node:test";

import { HostError, hostFromSettings, normalizeHost } from "../src/lib/host.ts";

test("normalizeHost accepts the usual address forms", () => {
  assert.equal(normalizeHost("10.0.0.10:5201"), "http://10.0.0.10:5201");
  assert.equal(normalizeHost("  http://10.0.0.10:5201/grid.html  "), "http://10.0.0.10:5201");
  assert.equal(normalizeHost("https://example.test/base/grid.html?x=1#cell"), "https://example.test");
  assert.equal(normalizeHost("http://example.test:80/"), "http://example.test");
  assert.equal(normalizeHost("[fd00::1]:5201/grid.html"), "http://[fd00::1]:5201");
});

test("normalizeHost rejects unsupported or malformed values", () => {
  for (const value of [undefined, null, 42, "", "   ", "ftp://example.test", "http://", "http://user:pass@example.test"]) {
    assert.throws(() => normalizeHost(value), HostError, `expected ${String(value)} to be rejected`);
  }
});

test("hostFromSettings returns the saved host or undefined when none is configured", () => {
  assert.equal(hostFromSettings("10.0.0.10:5201"), "http://10.0.0.10:5201");
  assert.equal(hostFromSettings("http://controller.local:5201/grid.html"), "http://controller.local:5201");
  assert.equal(hostFromSettings("not a url with spaces"), undefined);
  assert.equal(hostFromSettings(undefined), undefined);
  assert.equal(hostFromSettings(""), undefined);
  assert.equal(hostFromSettings("   "), undefined);
});
