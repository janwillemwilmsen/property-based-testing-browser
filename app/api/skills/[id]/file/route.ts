import { readSkillFile } from "@/lib/skills";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    const relativePath = new URL(request.url).searchParams.get("path") || "SKILL.md";
    const text = readSkillFile(id, relativePath);
    return Response.json({ path: relativePath, text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read the skill";
    return Response.json({ error: message }, { status: 404 });
  }
}
