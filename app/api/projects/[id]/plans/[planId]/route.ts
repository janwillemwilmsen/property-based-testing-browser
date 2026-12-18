import { startPlan } from "@/lib/agent";
import { getPlan, updatePlan } from "@/lib/db";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; planId: string }> };

/** Starts the work with the answers. */
export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { id, planId } = await ctx.params;
    if (!isId(id) || !isId(planId)) return Response.json({ error: "Unknown plan" }, { status: 404 });
    const body = (await request.json()) as { answers?: unknown; thorough?: unknown };
    return Response.json(await startPlan(id, planId, body.answers, body.thorough === true));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not start" }, { status: 400 });
  }
}

/** Drops the questions. */
export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id, planId } = await ctx.params;
  const found = isId(planId) ? getPlan(planId) : null;
  if (!found || found.plan.projectId !== id) return Response.json({ error: "Unknown plan" }, { status: 404 });
  if (found.plan.status === "open") updatePlan(planId, { status: "discarded" });
  return Response.json({ ok: true });
}
