import { spawn, type ChildProcess } from "node:child_process";
import { bombadilBin } from "./bombadil";

type InspectProc = {
  runId: string;
  port: number;
  proc: ChildProcess;
};

const globalInspect = globalThis as typeof globalThis & { __benchInspect?: InspectProc | null };

function current(): InspectProc | null {
  return globalInspect.__benchInspect ?? null;
}

export function inspectPort(): number {
  const raw = process.env.BOMBADIL_INSPECT_PORT ?? "1073";
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("BOMBADIL_INSPECT_PORT must be an integer port");
  }
  return port;
}

export function inspectStatus(): { running: boolean; runId: string | null; port: number } {
  const active = current();
  const alive = Boolean(active && active.proc.exitCode === null && !active.proc.killed);
  if (active && !alive) globalInspect.__benchInspect = null;
  return {
    running: alive,
    runId: alive && active ? active.runId : null,
    port: active?.port ?? inspectPort(),
  };
}

function killProcess(proc: ChildProcess): void {
  if (!proc.pid || proc.exitCode !== null) return;
  try {
    process.kill(-proc.pid, "SIGTERM");
  } catch {
    proc.kill("SIGTERM");
  }
}

export function stopInspect(): void {
  const active = current();
  if (!active) return;
  killProcess(active.proc);
  globalInspect.__benchInspect = null;
}

async function waitUntilReady(port: number, proc: ChildProcess, log: { text: string }): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    if (proc.exitCode !== null) {
      throw new Error(log.text.trim() || `Bombadil Inspect exited (${proc.exitCode})`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(700) });
      if (response.ok) return;
    } catch {
      // The server is still binding.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  killProcess(proc);
  throw new Error(log.text.trim() || "Bombadil Inspect did not start");
}

export async function startInspect(runId: string, tracePath: string): Promise<{ running: true; runId: string; port: number }> {
  const port = inspectPort();
  const active = current();
  if (active && active.runId === runId && active.proc.exitCode === null && active.port === port) {
    return { running: true, runId, port };
  }
  stopInspect();
  const log = { text: "" };
  const proc = spawn(bombadilBin(), ["browser", "inspect", "--port", String(port), "--no-open", tracePath], {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const append = (chunk: Buffer) => {
    log.text = (log.text + chunk.toString()).slice(-4000);
  };
  proc.stdout?.on("data", append);
  proc.stderr?.on("data", append);
  globalInspect.__benchInspect = { runId, port, proc };
  try {
    await waitUntilReady(port, proc, log);
  } catch (error) {
    if (globalInspect.__benchInspect?.proc === proc) globalInspect.__benchInspect = null;
    throw error;
  }
  return { running: true, runId, port };
}
