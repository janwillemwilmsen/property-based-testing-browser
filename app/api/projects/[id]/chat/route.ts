import { chat, revise } from "@/lib/agent";
import { getProject } from "@/lib/db";
import { jobStatus, stopJob } from "@/lib/progress";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** What the agent is doing now. */
export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  return Response.json(jobStatus((await ctx.params).id));
}

/** Stops the agent. */
export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  return Response.json({ stopped: stopJob((await ctx.params).id) });
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
    const body = (await request.json()) as { message?: string; targetId?: string; thorough?: boolean; reviseRunId?: string };
    if (body.reviseRunId) {
      if (!isId(body.reviseRunId)) return Response.json({ error: "Unknown run" }, { status: 404 });
      return Response.json(await revise(id, body.reviseRunId, body.message ?? ""));
    }
    const result = await chat(id, body.message ?? "", body.targetId, body.thorough === true);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Chat failed";
    return Response.json({ error: message }, { status: 400 });
  }
}
