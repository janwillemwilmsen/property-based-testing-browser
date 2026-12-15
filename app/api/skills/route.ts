import { listSkillToggles, setSkillEnabled } from "@/lib/db";
import { knownSkill, skillCatalog } from "@/lib/skills";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json(skillCatalog(listSkillToggles()));
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { id?: string; enabled?: boolean };
    if (!body.id || typeof body.enabled !== "boolean") {
      return Response.json({ error: "Choose a skill" }, { status: 400 });
    }
    if (!knownSkill(body.id)) return Response.json({ error: "Unknown skill" }, { status: 404 });
    setSkillEnabled(body.id, body.enabled);
    return Response.json(skillCatalog(listSkillToggles()));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update the skill";
    return Response.json({ error: message }, { status: 400 });
  }
}
