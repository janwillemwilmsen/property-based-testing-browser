import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";

const globalDisplay = globalThis as typeof globalThis & {
  __benchXvfb?: ChildProcess | null;
  __benchDisplay?: string;
};

function displayReady(display: string): boolean {
  const number = display.replace(":", "");
  return fs.existsSync(`/tmp/.X11-unix/X${number}`);
}

export async function ensureDisplay(): Promise<string | undefined> {
  if (process.platform !== "linux") return process.env.DISPLAY;
  if (process.env.BENCH_TRUST_DISPLAY === "1" && process.env.DISPLAY) return process.env.DISPLAY;
  if (globalDisplay.__benchDisplay && displayReady(globalDisplay.__benchDisplay)) {
    return globalDisplay.__benchDisplay;
  }
  const display = process.env.BENCH_XVFB_DISPLAY || ":99";
  const proc = spawn("Xvfb", [display, "-screen", "0", "1280x1024x24", "-nolisten", "tcp", "-ac"], {
    stdio: "ignore",
    detached: true,
  });
  globalDisplay.__benchXvfb = proc;
  const started = Date.now();
  while (Date.now() - started < 4000) {
    if (displayReady(display)) {
      globalDisplay.__benchDisplay = display;
      return display;
    }
    if (proc.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Xvfb did not start. Install xvfb, or set DISPLAY to an existing X server, or leave Headless on.");
}
