import { deleteTarget, getProject } from "@/lib/db";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string; targetId: string }> },
): Promise<Response> {
  const { id, targetId } = await ctx.params;
  if (!isId(id) || !isId(targetId) || !getProject(id)) {
    return Response.json({ error: "Unknown target" }, { status: 404 });
  }
  deleteTarget(id, targetId);
  return new Response(null, { status: 204 });
}
