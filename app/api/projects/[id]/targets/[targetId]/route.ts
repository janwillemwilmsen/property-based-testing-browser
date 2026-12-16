import { deleteTarget, getProject, updateTarget } from "@/lib/db";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; targetId: string }> };

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { id, targetId } = await ctx.params;
  if (!isId(id) || !isId(targetId) || !getProject(id)) {
    return Response.json({ error: "Unknown target" }, { status: 404 });
  }
  const body = (await request.json().catch(() => ({}))) as { pageOnly?: unknown; allowSubmit?: unknown };
  for (const value of [body.pageOnly, body.allowSubmit]) {
    if (value !== undefined && typeof value !== "boolean") {
      return Response.json({ error: "pageOnly and allowSubmit must be true or false" }, { status: 400 });
    }
  }
  const target = updateTarget(id, targetId, {
    pageOnly: body.pageOnly as boolean | undefined,
    allowSubmit: body.allowSubmit as boolean | undefined,
  });
  if (!target) return Response.json({ error: "Unknown target" }, { status: 404 });
  return Response.json({ target });
}

export async function DELETE(
  _request: Request,
  ctx: Ctx,
): Promise<Response> {
  const { id, targetId } = await ctx.params;
  if (!isId(id) || !isId(targetId) || !getProject(id)) {
    return Response.json({ error: "Unknown target" }, { status: 404 });
  }
  deleteTarget(id, targetId);
  return new Response(null, { status: 204 });
}
