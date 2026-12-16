import { redactStoredAccess } from "@/lib/access";
import { createRun, getProject, getRun, getScript, getTarget } from "@/lib/db";
import { startRun } from "@/lib/runner";
import { startTest } from "@/lib/start";
import { isId, parseTimeLimit } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  try {
    const body = (await request.json()) as {
      mode?: "test" | "reproduce";
      targetId?: string;
      scriptId?: string;
      timeLimit?: string;
      parentRunId?: string;
      headless?: boolean;
    };
    if (body.mode === "reproduce") {
      if (!body.parentRunId || !isId(body.parentRunId)) {
        return Response.json({ error: "Choose a run to reproduce" }, { status: 400 });
      }
      const parent = getRun(body.parentRunId);
      if (!parent || parent.projectId !== id) {
        return Response.json({ error: "That run is not in this project" }, { status: 404 });
      }
      if (!parent.tracePath) {
        return Response.json({ error: "That run has no trace to reproduce" }, { status: 400 });
      }
      const run = createRun({
        projectId: id,
        targetId: parent.targetId,
        scriptId: parent.scriptId,
        mode: "reproduce",
        timeLimit: parent.timeLimit,
        originUrl: parent.originUrl,
        allowUrl: parent.allowUrl,
        specSnapshot: parent.specSnapshot,
        parentRunId: parent.id,
        headers: parent.headers,
        cookies: parent.cookies,
        headless: parent.headless,
        userAgentMode: parent.userAgentMode,
        userAgent: parent.userAgent,
      });
      startRun(run, parent.tracePath);
      return Response.json({ run: redactStoredAccess(run) }, { status: 201 });
    }

    if (!body.targetId || !isId(body.targetId)) {
      return Response.json({ error: "Choose a URL to test" }, { status: 400 });
    }
    if (!body.scriptId || !isId(body.scriptId)) {
      return Response.json({ error: "Choose a script to run" }, { status: 400 });
    }
    const project = getProject(id);
    const target = getTarget(body.targetId);
    const script = getScript(body.scriptId);
    if (!project || !target || target.projectId !== id || !script || script.projectId !== id) {
      return Response.json({ error: "The URL or script is not in this project" }, { status: 400 });
    }
    const timeLimit = parseTimeLimit(body.timeLimit ?? "20s");
    let run;
    try {
      run = await startTest({ project, target, scriptId: script.id, code: script.code, timeLimit, headless: body.headless });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Could not start the run" }, { status: 409 });
    }
    return Response.json({ run: redactStoredAccess(run) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start the run";
    return Response.json({ error: message }, { status: 400 });
  }
}
