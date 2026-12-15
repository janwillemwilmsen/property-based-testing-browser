import assert from "node:assert/strict";
import test from "node:test";
import { chromeMajor, headlessChromeUserAgent, realChromeUserAgent, resolveUserAgent, userAgentMetadata } from "../lib/ua.ts";

test("a real Chrome user agent uses the reduced major version and not HeadlessChrome", () => {
  assert.equal(chromeMajor("Google Chrome 157.0.8103.50"), "157");
  const real = realChromeUserAgent("157", "linux", "x64");
  assert.equal(
    real,
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
  );
  assert.equal(
    headlessChromeUserAgent(real),
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/157.0.0.0 Safari/537.36",
  );
  assert.equal(realChromeUserAgent("157", "win32", "x64").includes("Windows NT 10.0"), true);
});

test("the chrome preset overrides, and the bombadil preset does not", () => {
  const version = "Google Chrome 157.0.8103.50";
  const chrome = resolveUserAgent({ mode: "chrome", custom: "", headless: true, versionText: version, platform: "linux", arch: "x64" });
  assert.equal(chrome.override.includes("Chrome/157.0.0.0"), true);
  assert.equal(chrome.override.includes("HeadlessChrome"), false);
  const native = resolveUserAgent({ mode: "bombadil", custom: "", headless: true, versionText: version, platform: "linux", arch: "x64" });
  assert.equal(native.override, "");
  assert.match(native.effective, /HeadlessChrome\/157\.0\.0\.0/);
  const custom = resolveUserAgent({ mode: "custom", custom: "BenchTest/1", headless: true, versionText: version });
  assert.equal(custom.override, "BenchTest/1");
  const meta = userAgentMetadata(chrome.override);
  assert.equal(meta?.brands.some((brand) => brand.brand === "Google Chrome" && brand.version === "157"), true);
  assert.equal(userAgentMetadata("BenchTest/1"), null);
});
