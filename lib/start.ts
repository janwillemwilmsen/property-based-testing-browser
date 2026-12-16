import { createRun, getRun, updateRun, updateTarget } from "./db";
import { resolveFinalUrl } from "./inspect";
import { cancelRun, startRun } from "./runner";
import { composeSpec } from "./scope";
import type { Project, Run, Target } from "./types";

/** Starts a test run of a spec on a saved URL, with the settings of both. */
export async function startTest(input: {
  project: Project;
  target: Target;
  scriptId: string;
  code: string;
  timeLimit: string;
  headless?: boolean;
}): Promise<Run> {
  const { project } = input;
  let target = input.target;
  if (!target.finalUrl) {
    const finalUrl = await resolveFinalUrl(target.originUrl, project);
    if (finalUrl) target = updateTarget(project.id, target.id, { finalUrl }) ?? target;
  }
  const run = createRun({
    projectId: project.id,
    targetId: target.id,
    scriptId: input.scriptId,
    mode: "test",
    timeLimit: input.timeLimit,
    originUrl: target.originUrl,
    allowUrl: target.allowUrl,
    // The scope is applied here, so it holds for every script: drafted by a
    // model, written by hand, or saved before the scope existed.
    specSnapshot: composeSpec(input.code, target, target.allowUrl),
    parentRunId: null,
    headers: project.headers,
    cookies: project.cookies,
    headless: input.headless ?? project.headless !== false,
    userAgentMode: project.userAgentMode,
    userAgent: project.userAgent,
  });
  try {
    startRun(run, null);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start the run";
    updateRun(run.id, { status: "failed", summary: message, finished_at: new Date().toISOString() });
    throw error;
  }
  return run;
}

export async function waitForRun(id: string, signal: AbortSignal): Promise<Run> {
  for (;;) {
    const run = getRun(id);
    if (!run) throw new Error("The run was deleted");
    if (run.status !== "running" && run.status !== "queued") return run;
    if (signal.aborted) {
      cancelRun(id);
      throw new Error("Stopped");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
