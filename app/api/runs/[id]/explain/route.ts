import { explainRun } from "@/lib/agent";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
    const result = await explainRun(id);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not explain the run";
    return Response.json({ error: message }, { status: 400 });
  }
}
