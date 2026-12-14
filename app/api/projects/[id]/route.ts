import { deleteProject, getProject, listMessages, listRuns, listScripts, listTargets } from "@/lib/db";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  const project = getProject(id);
  if (!project) return Response.json({ error: "Unknown project" }, { status: 404 });
  return Response.json({
    project,
    targets: listTargets(id),
    scripts: listScripts(id),
    messages: listMessages(id),
    runs: listRuns(id).slice(0, 20),
  });
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  deleteProject(id);
  return new Response(null, { status: 204 });
}
