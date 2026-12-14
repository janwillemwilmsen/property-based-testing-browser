import { deleteScript, getProject, updateScript } from "@/lib/db";
import type { Script } from "@/lib/types";
import { isId, validateSpec } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; scriptId: string }> };

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { id, scriptId } = await ctx.params;
  if (!isId(id) || !isId(scriptId) || !getProject(id)) {
    return Response.json({ error: "Unknown script" }, { status: 404 });
  }
  const body = (await request.json()) as Partial<Pick<Script, "title" | "intent" | "code" | "status">>;
  if (body.code !== undefined) {
    const problem = validateSpec(body.code);
    if (problem) return Response.json({ error: problem }, { status: 400 });
  }
  if (body.status && !["proposed", "accepted", "rejected"].includes(body.status)) {
    return Response.json({ error: "Unknown status" }, { status: 400 });
  }
  const script = updateScript(id, scriptId, {
    title: body.title?.trim().slice(0, 80),
    intent: body.intent?.trim().slice(0, 500),
    code: body.code,
    status: body.status,
  });
  if (!script) return Response.json({ error: "Unknown script" }, { status: 404 });
  return Response.json({ script });
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id, scriptId } = await ctx.params;
  if (!isId(id) || !isId(scriptId) || !getProject(id)) {
    return Response.json({ error: "Unknown script" }, { status: 404 });
  }
  deleteScript(id, scriptId);
  return new Response(null, { status: 204 });
}
