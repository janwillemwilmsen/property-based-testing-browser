import { redactStoredAccess } from "@/lib/access";
import { createProject, createTarget, listProjects } from "@/lib/db";
import { normalizeTarget } from "@/lib/urls";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ projects: listProjects().map(redactStoredAccess) });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { name?: string; description?: string; url?: string };
    const name = (body.name ?? "").trim();
    if (!name || name.length > 80) {
      return Response.json({ error: "Project name must be 1 to 80 characters" }, { status: 400 });
    }
    const description = (body.description ?? "").trim().slice(0, 400);
    const project = createProject({ name, description });
    let target = null;
    if (body.url?.trim()) {
      const normalized = normalizeTarget(body.url);
      target = createTarget({ projectId: project.id, ...normalized });
    }
    return Response.json({ project, target }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the project";
    return Response.json({ error: message }, { status: 400 });
  }
}
