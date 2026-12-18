import { getRun } from "@/lib/db";
import { readSteps, shotFile } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

/** Steps `from` to `to` of a run, at most 400, with their screenshots. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getRun(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const query = new URL(request.url).searchParams;
  const from = Number(query.get("from") ?? 0) || 0;
  const to = Math.min(Number(query.get("to") ?? from + 399) || 0, from + 399);
  const all = readSteps(id);
  return Response.json({
    total: all.length,
    steps: all.filter((step) => step.index >= from && step.index <= to).map((step) => ({ ...step, screenshot: shotFile(id, step.index) })),
  });
}
