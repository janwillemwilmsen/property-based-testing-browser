import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  chromeLockIsStale,
  clearStaleChromeLocks,
  launchInspectionChrome,
  stopInspectionChrome,
} from "../lib/chrome-launch.ts";
import { clearStaleXvfbLock } from "../lib/display.ts";

// Linux-only: needs Chrome, POSIX symlink locks and pkill, as in the Docker image.
test("a SingletonLock for another-host-123 is stale and Chrome still launches", { skip: process.platform !== "linux" && "runs in the Linux container" }, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bench-lock-"));
  const previousProfile = process.env.BENCH_CHROME_PROFILE;
  const previousPort = process.env.CHROME_DEBUG_PORT;
  process.env.BENCH_CHROME_PROFILE = profile;
  process.env.CHROME_DEBUG_PORT = "9471";
  try {
    fs.symlinkSync("another-host-123", path.join(profile, "SingletonLock"));
    assert.equal(chromeLockIsStale("another-host-123"), true);
    assert.equal(fs.readlinkSync(path.join(profile, "SingletonLock")), "another-host-123");
    await launchInspectionChrome();
    const response = await fetch("http://127.0.0.1:9471/json/version", { signal: AbortSignal.timeout(2000) });
    assert.equal(response.ok, true);
    const target = fs.readlinkSync(path.join(profile, "SingletonLock"));
    assert.equal(target.startsWith("another-host"), false);
    assert.equal(target.startsWith(`${os.hostname()}-`), true);
  } finally {
    stopInspectionChrome();
    spawnSync("pkill", ["-f", profile]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (previousProfile === undefined) delete process.env.BENCH_CHROME_PROFILE;
    else process.env.BENCH_CHROME_PROFILE = previousProfile;
    if (previousPort === undefined) delete process.env.CHROME_DEBUG_PORT;
    else process.env.CHROME_DEBUG_PORT = previousPort;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("clearing a stale lock removes SingletonLock, SingletonCookie, and SingletonSocket", () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "bench-lock-files-"));
  try {
    fs.symlinkSync("another-host-123", path.join(profile, "SingletonLock"));
    fs.symlinkSync("another-host-123", path.join(profile, "SingletonCookie"));
    fs.writeFileSync(path.join(profile, "SingletonSocket"), "");
    const removed = clearStaleChromeLocks(profile);
    assert.deepEqual(removed.sort(), ["SingletonCookie", "SingletonLock", "SingletonSocket"]);
    assert.equal(fs.existsSync(path.join(profile, "SingletonLock")), false);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test("a live Xvfb lock is kept and a dead one is removed", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bench-xvfb-"));
  try {
    fs.mkdirSync(path.join(root, ".X11-unix"));
    fs.writeFileSync(path.join(root, ".X99-lock"), "99999999\n");
    fs.writeFileSync(path.join(root, ".X11-unix", "X99"), "");
    assert.equal(clearStaleXvfbLock(":99", root), true);
    assert.equal(fs.existsSync(path.join(root, ".X99-lock")), false);
    assert.equal(fs.existsSync(path.join(root, ".X11-unix", "X99")), false);

    fs.writeFileSync(path.join(root, ".X98-lock"), `${process.pid}\n`);
    fs.writeFileSync(path.join(root, ".X11-unix", "X98"), "");
    assert.equal(clearStaleXvfbLock(":98", root), false);
    assert.equal(fs.existsSync(path.join(root, ".X98-lock")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
