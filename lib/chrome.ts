import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { debugPort, debuggerUp } from "./cdp";

const globalChrome = globalThis as typeof globalThis & {
  __benchChrome?: ChildProcess;
  __benchChromeStart?: Promise<void> | null;
};

function chromeBinary(): string {
  const fromEnv = process.env.CHROME;
  if (fromEnv) {
    if (fromEnv.includes("/") && !fs.existsSync(fromEnv)) {
      throw new Error(`CHROME is set to ${fromEnv}, but that file does not exist`);
    }
    return fromEnv;
  }
  const candidates = [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/local/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Chrome was not found. Install Google Chrome or set CHROME to the browser binary.");
}

export function chromePath(): string {
  return chromeBinary();
}

async function launch(): Promise<void> {
  const port = debugPort();
  const binary = chromeBinary();
  const profile = path.join(process.cwd(), "data", "chrome-profile");
  fs.mkdirSync(profile, { recursive: true });
  const logPath = path.join(process.cwd(), "data", "chrome.log");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  let stderr = "";
  const proc = spawn(
    binary,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      `--remote-debugging-port=${port}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-allow-origins=*",
      `--user-data-dir=${profile}`,
      "--window-size=1280,800",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  globalChrome.__benchChrome = proc;
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
    fs.appendFileSync(logPath, chunk);
  });
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    if (proc.exitCode !== null) {
      throw new Error(
        `Chrome exited immediately (${proc.exitCode}). ${stderr || `See ${logPath}`}. If the profile is locked, stop the old Chrome and delete data/chrome-profile.`,
      );
    }
    if (await debuggerUp()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  proc.kill("SIGTERM");
  throw new Error(
    `Chrome did not open a DevTools port on 127.0.0.1:${port}. ${stderr || `See ${logPath}`}`,
  );
}

export function ensureChrome(): Promise<void> {
  if (!globalChrome.__benchChromeStart) {
    globalChrome.__benchChromeStart = (async () => {
      if (await debuggerUp()) return;
      await launch();
      if (!(await debuggerUp())) {
        throw new Error("Chrome launched but the DevTools port is not answering");
      }
    })().finally(() => {
      globalChrome.__benchChromeStart = null;
    });
  }
  return globalChrome.__benchChromeStart;
}
