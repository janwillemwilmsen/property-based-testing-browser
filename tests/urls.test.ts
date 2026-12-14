import assert from "node:assert/strict";
import test from "node:test";
import { normalizeTarget } from "../lib/urls.ts";

test("normalizeTarget keeps http(s) and builds an allow pattern", () => {
  const target = normalizeTarget("https://example.com/docs#top");
  assert.equal(target.originUrl, "https://example.com/docs");
  assert.equal(target.allowUrl, "*://example.com/*");
  assert.equal(target.name, "example.com");
});

test("normalizeTarget rejects non-http URLs and embedded credentials", () => {
  assert.throws(() => normalizeTarget("javascript:alert(1)"), /http/);
  assert.throws(() => normalizeTarget("https://user:pass@example.com"), /credential/i);
  assert.throws(() => normalizeTarget("not a url"), /full URL/);
});
