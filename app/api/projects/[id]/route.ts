import { publicAccess, normalizeAccess, redactStoredAccess } from "@/lib/access";
import { deleteProject, getProject, listMessages, listRuns, listScripts, listTargets, openPlan, updateProjectAccess } from "@/lib/db";
import { chromePath } from "@/lib/chrome";
import { readChromeVersion, resolveUserAgent } from "@/lib/ua";
import { isId } from "@/lib/validate";
import type { Project } from "@/lib/types";

function withUserAgentPreview(project: Project): Project {
  let versionText = "";
  try {
    versionText = readChromeVersion(chromePath());
  } catch {
    versionText = "";
  }
  const chrome = resolveUserAgent({ mode: "chrome", custom: "", headless: false, versionText });
  const headless = resolveUserAgent({ mode: "bombadil", custom: "", headless: true, versionText });
  return { ...project, userAgentChrome: chrome.effective, userAgentHeadless: headless.effective };
}

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  const project = getProject(id);
  if (!project) return Response.json({ error: "Unknown project" }, { status: 404 });
  const access = publicAccess(project);
  return Response.json({
    project: withUserAgentPreview({
      ...project,
      headers: access.headers,
      cookies: access.cookies.map((cookie) => cookie.hint),
      headless: access.headless,
      userAgentMode: access.userAgentMode,
      userAgent: access.userAgent,
    }),
    targets: listTargets(id),
    scripts: listScripts(id),
    messages: listMessages(id),
    runs: listRuns(id).slice(0, 20).map(redactStoredAccess),
    plan: openPlan(id),
  });
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { id } = await ctx.params;
    const project = isId(id) ? getProject(id) : null;
    if (!project) return Response.json({ error: "Unknown project" }, { status: 404 });
    const body = (await request.json()) as {
      headers?: { name?: string; value?: string; keep?: boolean }[];
      cookies?: { value?: string; keep?: boolean; index?: number }[];
      headless?: boolean;
      userAgentMode?: "chrome" | "bombadil" | "custom";
      userAgent?: string;
    };
    const access = normalizeAccess(body, project);
    updateProjectAccess(id, access);
    const saved = getProject(id);
    if (!saved) return Response.json({ project: null });
    const pub = publicAccess(saved);
    return Response.json({
      project: withUserAgentPreview({
        ...saved,
        headers: pub.headers,
        cookies: pub.cookies.map((cookie) => cookie.hint),
        headless: pub.headless,
        userAgentMode: pub.userAgentMode,
        userAgent: pub.userAgent,
      }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save access settings";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getProject(id)) return Response.json({ error: "Unknown project" }, { status: 404 });
  deleteProject(id);
  return new Response(null, { status: 204 });
}
