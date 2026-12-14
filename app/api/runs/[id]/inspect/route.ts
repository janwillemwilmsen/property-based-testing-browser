import { getRun } from "@/lib/db";
import { inspectStatus, startInspect, stopInspect } from "@/lib/replay";
import { safeTraceFile } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const status = inspectStatus();
  return Response.json({ ...status, forThisRun: status.running && status.runId === id });
}

export async function POST(_request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
    const run = getRun(id);
    if (!run) return Response.json({ error: "Unknown run" }, { status: 404 });
    const trace = safeTraceFile(id, run.tracePath);
    if (!trace) return Response.json({ error: "This run has no trace to inspect" }, { status: 400 });
    const status = await startInspect(id, trace);
    return Response.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not start Bombadil Inspect";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const status = inspectStatus();
  if (status.running && status.runId === id) stopInspect();
  return Response.json({ running: false, runId: null, port: status.port });
}
