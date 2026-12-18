import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { browserTestArgs, detectWaf, type AccessSettings } from "./access";
import { bombadilBin } from "./bombadil";
import { chromePath } from "./chrome";
import { ensureDisplay } from "./display";
import { readChromeVersion, resolveUserAgent } from "./ua";
import { CdpPage, listTargets, pickPage } from "./cdp";
import { getRun, updateRun, replaceViolations } from "./db";
import { companionLogFilter, isCompanion, summarizeChecks, summaryText } from "./results";
import type { RunStep } from "./steps";
import { readTrace } from "./trace";
import { hostOf } from "./urls";
import { timeLimitMs } from "./validate";
import type { Run, RunResults } from "./types";

type Active = {
  proc: ChildProcess | null;
  cancelled: boolean;
  log: string;
  lastFlush: number;
};

const globalRuns = globalThis as typeof globalThis & {
  __benchRuns?: Map<string, Active>;
};

function actives(): Map<string, Active> {
  if (!globalRuns.__benchRuns) globalRuns.__benchRuns = new Map();
  return globalRuns.__benchRuns;
}

export function hasActiveRun(): boolean {
  return actives().size > 0;
}

export function liveLog(runId: string): string | null {
  return actives().get(runId)?.log ?? null;
}

function runDir(runId: string): string {
  return path.join(process.cwd(), "data", "traces", runId);
}

export function framePath(runId: string): string {
  return path.join(runDir(runId), "live.jpg");
}

export function shotsDir(runId: string): string {
  return path.join(runDir(runId), "shots");
}

function stepsPath(runId: string): string {
  return path.join(runDir(runId), "steps.json");
}

/** Every step of a finished run, or [] for a run from before this existed. */
export function readSteps(runId: string): RunStep[] {
  try {
    return JSON.parse(fs.readFileSync(stepsPath(runId), "utf8")) as RunStep[];
  } catch {
    return [];
  }
}

/** The name of the screenshot of a state, or "". */
export function shotFile(runId: string, state: number): string {
  for (const type of ["png", "jpeg", "jpg", "webp"]) {
    if (fs.existsSync(path.join(shotsDir(runId), `${state}.${type}`))) return `${state}.${type}`;
  }
  return "";
}

function specPath(runId: string): string {
  return path.join(process.cwd(), "data", "specs", `${runId}.ts`);
}

function tracePath(runId: string): string {
  return path.join(runDir(runId), "trace.bin");
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function appendLog(runId: string, active: Active, chunk: string): void {
  active.log = (active.log + stripAnsi(chunk)).slice(-160_000);
  const now = Date.now();
  if (now - active.lastFlush > 800) {
    active.lastFlush = now;
    updateRun(runId, { log: active.log });
  }
}

function childPids(pid: number): number[] {
  const kids: number[] = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const status = fs.readFileSync(`/proc/${name}/status`, "utf8");
      const ppid = /^PPid:\s+(\d+)/m.exec(status);
      if (ppid && Number(ppid[1]) === pid) kids.push(Number(name));
    } catch {
      // The process can exit between readdir and read.
    }
  }
  return kids;
}

function descendantPids(pid: number): number[] {
  return childPids(pid).flatMap((kid) => [kid, ...descendantPids(kid)]);
}

function debugPortFromPid(pid: number): number | null {
  try {
    const command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    const match = command.match(/--remote-debugging-port=(\d+)/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function findDebugPort(rootPid: number | undefined): number | null {
  if (!rootPid) return null;
  for (const pid of [rootPid, ...descendantPids(rootPid)]) {
    const port = debugPortFromPid(pid);
    if (port) return port;
  }
  return null;
}

async function captureLoop(
  runId: string,
  host: string,
  proc: ChildProcess,
  signal: AbortSignal,
): Promise<void> {
  const page = new CdpPage();
  let currentId = "";
  let port: number | null = null;
  const dir = runDir(runId);
  fs.mkdirSync(dir, { recursive: true });
  while (!signal.aborted) {
    try {
      port = findDebugPort(proc.pid) ?? port;
      if (!port) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      const targets = await listTargets(`http://127.0.0.1:${port}`);
      const target = pickPage(targets, host);
      if (target?.url) updateRun(runId, { live_url: target.url });
      if (target?.webSocketDebuggerUrl && target.id !== currentId) {
        await page.connect(target.webSocketDebuggerUrl);
        currentId = target.id;
        await page.send("Page.enable").catch(() => undefined);
      }
      if (currentId) {
        const shot = (await page.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 55,
        })) as { data?: string };
        if (shot.data) {
          const buffer = Buffer.from(shot.data, "base64");
          const tmp = path.join(dir, "live.jpg.tmp");
          fs.writeFileSync(tmp, buffer);
          fs.renameSync(tmp, framePath(runId));
        }
      }
    } catch {
      currentId = "";
      page.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  page.close();
}

function summaryFor(exitCode: number, results: RunResults | null): string {
  if (results && (exitCode === 0 || exitCode === 2)) return summaryText(results);
  if (exitCode === 2) return "Bombadil reported violations (exit 2), but the trace could not be read. See the log.";
  if (exitCode === 0) return "Finished";
  return `Bombadil exited with code ${exitCode}`;
}

async function execute(runId: string, reproduceFrom: string | null): Promise<void> {
  const active = actives().get(runId);
  if (!active) return;
  const abort = new AbortController();
  const run = getRun(runId);
  if (!run) return;
  const dir = runDir(runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.dirname(specPath(runId)), { recursive: true });
  fs.writeFileSync(specPath(runId), run.specSnapshot);
  const output = tracePath(runId);
  if (process.platform === "win32") {
    const message = "Bombadil 0.8.1 has no Windows binary (linux-x64, linux-arm64, and darwin-arm64 only). Use the Docker image. Headed mode inside Docker runs on Xvfb, so no Chrome window opens on the Windows desktop. Watch the live view.";
    appendLog(runId, active, `${message}\n`);
    updateRun(runId, {
      status: "failed",
      summary: message,
      log: active.log,
      finished_at: new Date().toISOString(),
    });
    actives().delete(runId);
    return;
  }
  let chrome = "";
  try {
    chrome = chromePath();
  } catch (error) {
    appendLog(runId, active, `${error instanceof Error ? error.message : "Chrome was not found"}\n`);
    updateRun(runId, {
      status: "failed",
      summary: "Chrome was not found",
      log: active.log,
      finished_at: new Date().toISOString(),
    });
    actives().delete(runId);
    return;
  }
  const access: AccessSettings = {
    headers: run.headers,
    cookies: run.cookies,
    headless: run.headless,
    userAgentMode: run.userAgentMode,
    userAgent: run.userAgent,
  };
  const built = browserTestArgs({
    originUrl: run.originUrl,
    allowUrl: run.allowUrl,
    specPath: specPath(runId),
    outputPath: output,
    timeLimit: run.timeLimit,
    reproduceFrom,
    access,
  });
  const args = built.args;
  const ua = resolveUserAgent({
    mode: access.userAgentMode,
    custom: access.userAgent,
    headless: access.headless,
    versionText: readChromeVersion(chrome),
  });
  appendLog(runId, active, `${built.logLine}\nUser-Agent: ${ua.effective || "(unset)"}${ua.override ? "" : " (no override)"}\n${ua.note}\n`);
  let display = process.env.DISPLAY;
  if (!access.headless) {
    try {
      display = await ensureDisplay();
      appendLog(
        runId,
        active,
        display
          ? `Headed Chrome on DISPLAY=${display}. In Docker this is a virtual display inside the container. No window opens on the host. Watch the live view.\n`
          : "Headed Chrome on this machine's display.\n",
      );
    } catch (error) {
      appendLog(runId, active, `${error instanceof Error ? error.message : "No display"}\n`);
      updateRun(runId, {
        status: "failed",
        summary: "Headed mode needs a display. Xvfb did not start.",
        log: active.log,
        finished_at: new Date().toISOString(),
      });
      actives().delete(runId);
      return;
    }
  }
  if (active.cancelled) {
    updateRun(runId, {
      status: "cancelled",
      summary: "Cancelled",
      log: active.log,
      finished_at: new Date().toISOString(),
    });
    actives().delete(runId);
    return;
  }

  const proc = spawn(bombadilBin(), args, {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      NO_COLOR: "1",
      CHROME: path.join(process.cwd(), "scripts", "chrome-wrapper.sh"),
      BENCH_CHROME_BIN: chrome,
      BENCH_USER_AGENT: ua.override,
      ...(display ? { DISPLAY: display } : {}),
    },
  });
  active.proc = proc;
  const capture = captureLoop(runId, hostOf(run.originUrl), proc, abort.signal);
  const filter = companionLogFilter();
  proc.stdout?.setEncoding("utf8");
  proc.stdout?.on("data", (chunk: string) => appendLog(runId, active, filter.push(stripAnsi(chunk))));
  proc.stderr?.on("data", (chunk: Buffer) => appendLog(runId, active, chunk.toString()));

  const grace = reproduceFrom ? 180_000 : timeLimitMs(run.timeLimit) + 45_000;
  const killer = setTimeout(() => {
    appendLog(runId, active, "\nStopped: the run exceeded its time limit plus a grace period.\n");
    killProcessGroup(proc);
  }, grace);

  let exitCode = 1;
  try {
    exitCode = await new Promise<number>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("close", (code) => resolve(code ?? 1));
    });
  } catch (error) {
    appendLog(runId, active, `${error instanceof Error ? error.message : "Failed to start Bombadil"}\n`);
    exitCode = 1;
  } finally {
    clearTimeout(killer);
    appendLog(runId, active, filter.end());
    abort.abort();
    await Promise.race([
      capture,
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  }

  let results: RunResults | null = null;
  if (fs.existsSync(output)) {
    const parsed = readTrace(output, shotsDir(runId));
    if (parsed.error) appendLog(runId, active, `\nTrace readout: ${parsed.error}\n`);
    if (parsed.states.length) results = { checks: summarizeChecks(run.specSnapshot, parsed.states), skipped: parsed.skipped };
    if (parsed.steps.length) fs.writeFileSync(stepsPath(runId), JSON.stringify(parsed.steps));
    const said = new Map(parsed.steps.map((step) => [step.index, step.action]));
    for (const state of parsed.states) state.action = said.get(state.index) ?? state.action;
    for (const state of parsed.states) state.violations = state.violations.filter((item) => !isCompanion(item.property));
    // Companions make Bombadil exit with 2 even when every check passed.
    if (exitCode === 2 && results && !results.checks.some((check) => check.status === "failed")) exitCode = 0;
    updateRun(runId, {
      trace_path: output,
      state_count: parsed.states.length,
      states_json: JSON.stringify(parsed.states.slice(0, 300)),
      results_json: results ? JSON.stringify(results) : "",
    });
    const seenProperties = new Set<string>();
    const violationRows = [];
    for (const state of parsed.states) {
      for (const violation of state.violations) {
        if (seenProperties.has(violation.property)) continue;
        seenProperties.add(violation.property);
        violationRows.push({
          propertySlug: violation.property,
          stateIndex: state.index,
          message: violation.message,
          url: state.url,
          screenshot: state.screenshot,
        });
        if (violationRows.length >= 40) break;
      }
      if (violationRows.length >= 40) break;
    }
    replaceViolations(runId, violationRows);
  } else {
    appendLog(runId, active, "\nBombadil did not write a trace file.\n");
  }

  const blocked = detectWaf({
    body: active.log,
    status: /403/.test(active.log) ? 403 : undefined,
    sent: { userAgent: ua.effective, headers: access.headers, cookies: access.cookies },
  });
  const status = active.cancelled ? "cancelled" : exitCode === 1 ? "failed" : "done";
  const summary = active.cancelled ? "Cancelled" : blocked ? blocked : summaryFor(exitCode, results);
  updateRun(runId, {
    status,
    exit_code: exitCode,
    summary,
    log: active.log,
    finished_at: new Date().toISOString(),
  });
  actives().delete(runId);
}

export function startRun(run: Run, reproduceFrom: string | null): void {
  if (hasActiveRun()) {
    throw new Error("A run is already using Chrome. Wait for it to finish, or cancel it.");
  }
  actives().set(run.id, { proc: null, cancelled: false, log: "", lastFlush: 0 });
  void execute(run.id, reproduceFrom).catch((error) => {
    const active = actives().get(run.id);
    const message = error instanceof Error ? error.message : "Run failed";
    updateRun(run.id, {
      status: "failed",
      summary: message,
      log: active ? `${active.log}\n${message}\n` : message,
      finished_at: new Date().toISOString(),
    });
    actives().delete(run.id);
  });
}

function killProcessGroup(proc: ChildProcess): void {
  if (!proc.pid) return;
  try {
    process.kill(-proc.pid, "SIGTERM");
  } catch {
    proc.kill("SIGTERM");
  }
}

export function cancelRun(runId: string): boolean {
  const active = actives().get(runId);
  if (!active) return false;
  active.cancelled = true;
  if (active.proc) killProcessGroup(active.proc);
  return true;
}

export function hasFrame(runId: string): boolean {
  return fs.existsSync(framePath(runId));
}

export function safeTraceFile(runId: string, trace: string | null): string | null {
  if (!trace) return null;
  const root = path.resolve(process.cwd(), "data", "traces");
  const resolved = path.resolve(trace);
  if (!resolved.startsWith(root + path.sep)) return null;
  if (!resolved.includes(`${path.sep}${runId}${path.sep}`)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}
