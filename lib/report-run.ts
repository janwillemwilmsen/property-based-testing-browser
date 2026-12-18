import fs from "node:fs";
import path from "node:path";
import { currentLlm } from "./agent";
import { getRun, listViolations, recentMessages, updateRun } from "./db";
import { callModel, type ModelImage } from "./llm-call";
import { parseReport, plainReport, REPORT_SYSTEM, reportPrompt } from "./report";
import { readSteps, shotsDir } from "./runner";
import type { Report } from "./types";

const store = globalThis as typeof globalThis & { __benchReports?: Map<string, Promise<Report>> };
const pending = () => (store.__benchReports ??= new Map());

/** Screenshots of states, for models that can look at them. */
export function screenshots(runId: string, files: string[], max = 2): ModelImage[] {
  const images: ModelImage[] = [];
  for (const file of [...new Set(files)]) {
    if (images.length >= max || !/^\d+\.(png|jpe?g|webp)$/.test(file)) continue;
    const full = path.join(shotsDir(runId), file);
    if (!fs.existsSync(full) || fs.statSync(full).size > 3_500_000) continue;
    const type = path.extname(full).slice(1).toLowerCase();
    images.push({ type: `image/${type === "jpg" ? "jpeg" : type}`, base64: fs.readFileSync(full).toString("base64") });
  }
  return images;
}

/** What the person last asked for, also for the language to answer in. */
export function lastRequest(projectId: string): string {
  return recentMessages(projectId, 12).filter((item) => item.role === "user").at(-1)?.content.slice(0, 2000) ?? "";
}

/**
 * The report of a finished run. It is written once and kept. Several pages may
 * ask for it at the same time, and then share one request to the model.
 */
export function reportFor(runId: string, again = false): Promise<Report> {
  const running = pending().get(runId);
  if (running) return running;
  const work = write(runId, again).finally(() => pending().delete(runId));
  pending().set(runId, work);
  return work;
}

async function write(runId: string, again: boolean): Promise<Report> {
  const run = getRun(runId);
  if (!run) throw new Error("Unknown run");
  if (run.status === "running" || run.status === "queued") throw new Error("The run is not finished yet");
  if (run.report && !again) return run.report;
  const input = { run, violations: listViolations(runId), steps: readSteps(runId) };
  const plain = plainReport(input);
  const llm = currentLlm();
  if (!plain.findings.length) return plain;
  if (llm.mode === "stub") return { ...plain, note: "No model is configured, so this was put together from the data alone. Add a provider under Settings for an explanation in plain words." };
  let reason: string;
  try {
    const images = screenshots(runId, input.violations.map((item) => item.screenshot));
    const report = parseReport(await callModel(llm, REPORT_SYSTEM, { text: reportPrompt(input, lastRequest(run.projectId)), images }), input);
    if (report) {
      updateRun(runId, { report_json: JSON.stringify(report) });
      return report;
    }
    reason = "the model's answer could not be read";
  } catch (error) {
    reason = error instanceof Error ? error.message : "the model request failed";
  }
  return { ...plain, note: `This was put together from the data alone, because ${reason}.` };
}
