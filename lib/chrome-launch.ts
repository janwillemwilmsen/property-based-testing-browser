import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LOCK_FILES = ["SingletonLock", "SingletonCookie", "SingletonSocket"] as const;

const ownedPids = new Set<number>();
let current: ChildProcess | null = null;

export function inspectionProfileDir(): string {
  if (process.env.BENCH_CHROME_PROFILE) return process.env.BENCH_CHROME_PROFILE;
  return path.join(os.tmpdir(), "bench-chrome-profile");
}

export function chromePath(): string {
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

export function parseChromeLock(target: string): { host: string; pid: number } | null {
  const match = /^(.*)-(\d+)$/.exec(target.trim());
  if (!match || !match[1]) return null;
  const pid = Number(match[2]);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  return { host: match[1], pid };
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function chromeLockIsStale(
  target: string,
  hostname = os.hostname(),
  owned: ReadonlySet<number> = ownedPids,
): boolean {
  const parsed = parseChromeLock(target);
  if (!parsed) return true;
  if (parsed.host !== hostname) return true;
  if (!pidAlive(parsed.pid)) return true;
  if (!owned.has(parsed.pid)) return true;
  return false;
}

function removeProfileFile(file: string): boolean {
  try {
    if (!fs.existsSync(file) && !fs.lstatSync(file, { throwIfNoEntry: false })) return false;
  } catch {
    return false;
  }
  try {
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    try {
      fs.unlinkSync(file);
      return true;
    } catch {
      return false;
    }
  }
}

export function clearStaleChromeLocks(profile: string, options?: { force?: boolean }): string[] {
  const removed: string[] = [];
  const lockPath = path.join(profile, "SingletonLock");
  let stale = options?.force === true;
  if (!stale) {
    let target = "";
    try {
      target = fs.readlinkSync(lockPath);
    } catch {
      target = "";
    }
    if (target) stale = chromeLockIsStale(target);
    else if (fs.existsSync(lockPath) || LOCK_FILES.some((name) => name !== "SingletonLock" && fs.existsSync(path.join(profile, name)))) {
      stale = true;
    }
  }
  if (!stale) return removed;
  for (const name of LOCK_FILES) {
    const file = path.join(profile, name);
    if (removeProfileFile(file)) removed.push(name);
  }
  return removed;
}

export function releaseStaleInspectionProfile(): string[] {
  const profile = inspectionProfileDir();
  if (!fs.existsSync(profile)) return [];
  return clearStaleChromeLocks(profile);
}

function debugPort(): number {
  const raw = process.env.CHROME_DEBUG_PORT ?? "9333";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("CHROME_DEBUG_PORT must be an integer port");
  }
  return port;
}

async function debuggerUp(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(700),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function lockFailure(code: number | null, stderr: string): boolean {
  if (code === 21) return true;
  return /profile appears to be in use|SingletonLock|on another computer/i.test(stderr);
}

function exitError(code: number | null, stderr: string, logPath: string, tried: boolean): Error {
  const triedText = tried
    ? "The app tried to clear SingletonLock, SingletonCookie, and SingletonSocket and retried."
    : "The app tried to clear a stale profile lock before launch.";
  const detail = stderr.trim() || `See ${logPath}`;
  return new Error(`Chrome exited immediately (${code ?? "unknown"}). ${triedText} ${detail}`);
}

async function spawnOnce(profile: string, logPath: string): Promise<void> {
  const port = debugPort();
  const binary = chromePath();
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
  current = proc;
  if (proc.pid) ownedPids.add(proc.pid);
  proc.once("exit", () => {
    if (proc.pid) ownedPids.delete(proc.pid);
    if (current === proc) current = null;
  });
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
    try {
      fs.appendFileSync(logPath, chunk);
    } catch {
      // The log is diagnostic only.
    }
  });
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    if (proc.exitCode !== null) {
      const error = exitError(proc.exitCode, stderr, logPath, false);
      (error as Error & { lockFailure?: boolean }).lockFailure = lockFailure(proc.exitCode, stderr);
      throw error;
    }
    if (await debuggerUp(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  proc.kill("SIGTERM");
  throw new Error(
    `Chrome did not open a DevTools port on 127.0.0.1:${port}. The app tried to clear a stale profile lock before launch. ${stderr.trim() || `See ${logPath}`}`,
  );
}

export async function launchInspectionChrome(): Promise<void> {
  const profile = inspectionProfileDir();
  fs.mkdirSync(profile, { recursive: true });
  const logPath = path.join(os.tmpdir(), "bench-chrome.log");
  clearStaleChromeLocks(profile);
  try {
    await spawnOnce(profile, logPath);
  } catch (error) {
    const lock = Boolean((error as { lockFailure?: boolean }).lockFailure);
    if (!lock) throw error;
    clearStaleChromeLocks(profile, { force: true });
    try {
      await spawnOnce(profile, logPath);
    } catch (retryError) {
      const retryLock = Boolean((retryError as { lockFailure?: boolean }).lockFailure);
      if (retryLock || retryError instanceof Error) {
        throw new Error(
          `Chrome exited immediately. The app tried to clear SingletonLock, SingletonCookie, and SingletonSocket and retried. ${retryError instanceof Error ? retryError.message : ""}`,
        );
      }
      throw retryError;
    }
  }
}

export function stopInspectionChrome(): void {
  if (current && current.exitCode === null) current.kill("SIGKILL");
}
