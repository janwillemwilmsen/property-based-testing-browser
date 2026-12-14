import { chat } from "@/lib/agent";
import { getProject } from "@/lib/db";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
    const body = (await request.json()) as { message?: string };
    const result = await chat(id, body.message ?? "");
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Chat failed";
    return Response.json({ error: message }, { status: 400 });
  }
}
