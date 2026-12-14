import { createTarget, getProject } from "@/lib/db";
import { normalizeTarget } from "@/lib/urls";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
    const body = (await request.json()) as { url?: string; name?: string };
    const normalized = normalizeTarget(body.url ?? "");
    const target = createTarget({
      projectId: id,
      name: (body.name ?? "").trim().slice(0, 80) || normalized.name,
      originUrl: normalized.originUrl,
      allowUrl: normalized.allowUrl,
    });
    return Response.json({ target }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add the URL";
    return Response.json({ error: message }, { status: 400 });
  }
}
