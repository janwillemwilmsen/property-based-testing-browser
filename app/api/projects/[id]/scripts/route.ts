import { createScript, getProject } from "@/lib/db";
import { BLANK_SPEC } from "@/lib/specgen";
import { isId, validateSpec } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { title?: string; code?: string };
  const code = body.code?.trim() ? body.code : BLANK_SPEC;
  const problem = validateSpec(code);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const script = createScript({
    projectId: id,
    title: (body.title ?? "Untitled spec").trim().slice(0, 80) || "Untitled spec",
    intent: "",
    code,
    status: "proposed",
    source: "user",
  });
  return Response.json({ script }, { status: 201 });
}
