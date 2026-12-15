import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const globalDisplay = globalThis as typeof globalThis & {
  __benchXvfb?: ChildProcess | null;
  __benchDisplay?: string;
};

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function xvfbLockPaths(display: string, root = "/tmp"): { lock: string; socket: string } {
  const number = display.startsWith(":") ? display.slice(1) : display;
  return {
    lock: path.join(root, `.X${number}-lock`),
    socket: path.join(root, ".X11-unix", `X${number}`),
  };
}

export function clearStaleXvfbLock(display: string, root = "/tmp"): boolean {
  const { lock, socket } = xvfbLockPaths(display, root);
  let pid: number | null = null;
  if (fs.existsSync(lock)) {
    const parsed = Number(fs.readFileSync(lock, "utf8").trim());
    pid = Number.isInteger(parsed) ? parsed : null;
  }
  if (pid !== null && pidAlive(pid)) return false;
  let removed = false;
  for (const file of [lock, socket]) {
    if (!fs.existsSync(file)) continue;
    fs.rmSync(file, { force: true });
    removed = true;
  }
  return removed;
}

function displayLive(display: string): boolean {
  const { lock, socket } = xvfbLockPaths(display);
  if (!fs.existsSync(socket) || !fs.existsSync(lock)) return false;
  const pid = Number(fs.readFileSync(lock, "utf8").trim());
  return pidAlive(pid);
}

export async function ensureDisplay(): Promise<string | undefined> {
  if (process.platform !== "linux") return process.env.DISPLAY;
  if (process.env.BENCH_TRUST_DISPLAY === "1" && process.env.DISPLAY) return process.env.DISPLAY;
  const display = process.env.BENCH_XVFB_DISPLAY || ":99";
  if (globalDisplay.__benchXvfb && globalDisplay.__benchXvfb.exitCode === null && displayLive(display)) {
    globalDisplay.__benchDisplay = display;
    return display;
  }
  clearStaleXvfbLock(display);
  if (displayLive(display)) {
    globalDisplay.__benchDisplay = display;
    return display;
  }
  const proc = spawn("Xvfb", [display, "-screen", "0", "1280x1024x24", "-nolisten", "tcp", "-ac"], {
    stdio: "ignore",
    detached: true,
  });
  globalDisplay.__benchXvfb = proc;
  const started = Date.now();
  while (Date.now() - started < 4000) {
    if (displayLive(display)) {
      globalDisplay.__benchDisplay = display;
      return display;
    }
    if (proc.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Xvfb did not start. Install xvfb, or set DISPLAY to an existing X server, or leave Headless on.");
}
