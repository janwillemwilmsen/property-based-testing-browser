import { reportFor } from "@/lib/report-run";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
    const body = (await request.json().catch(() => ({}))) as { again?: boolean };
    return Response.json({ report: await reportFor(id, body.again === true) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not write the report" }, { status: 400 });
  }
}
