import { refreshSkillsFromGitHub } from "@/lib/skills";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  try {
    const result = await refreshSkillsFromGitHub();
    const changed = result.changes.filter((item) => item.status !== "same");
    return Response.json({ ...result, changedCount: changed.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not refresh skills";
    return Response.json({ error: message }, { status: 502 });
  }
}
