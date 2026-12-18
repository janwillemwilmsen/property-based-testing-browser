import { getProject } from "@/lib/db";
import { makePlan } from "@/lib/intake-run";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

/** Looks at the page and returns what to ask before testing. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
    const body = (await request.json()) as { message?: unknown; targetId?: unknown; always?: unknown };
    return Response.json({ plan: await makePlan(id, String(body.message ?? ""), String(body.targetId ?? ""), body.always === true) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not read the page" }, { status: 400 });
  }
}
