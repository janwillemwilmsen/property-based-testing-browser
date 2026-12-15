import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

test("headed Chrome wrapper uses X11 and skips the first-run dialog", () => {
  const text = fs.readFileSync(new URL("../scripts/chrome-wrapper.sh", import.meta.url), "utf8");
  assert.match(text, /--ozone-platform=x11/);
  assert.match(text, /--no-first-run/);
  assert.match(text, /--disable-gpu/);
  assert.match(text, /BENCH_USER_AGENT/);
  assert.match(text, /--user-agent/);
  assert.match(text, /\bexec\b/);
});
