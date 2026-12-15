import { redactStoredAccess } from "@/lib/access";
import { getRun, listViolations, updateRun } from "@/lib/db";
import { cancelRun, hasFrame, liveLog } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const run = getRun(id);
  if (!run) return Response.json({ error: "Unknown run" }, { status: 404 });
  const log = liveLog(id);
  return Response.json({
    run: redactStoredAccess({ ...run, log: log ?? run.log, hasFrame: hasFrame(id) }),
    violations: listViolations(id),
  });
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const run = getRun(id);
  if (!run) return Response.json({ error: "Unknown run" }, { status: 404 });
  if (!cancelRun(id)) {
    if (run.status === "running" || run.status === "queued") {
      updateRun(id, {
        status: "cancelled",
        summary: "Cancelled",
        finished_at: new Date().toISOString(),
      });
    }
  }
  return Response.json({ ok: true });
}
