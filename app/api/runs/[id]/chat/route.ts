import { getRun, listRunMessages } from "@/lib/db";
import { askAboutRun, runChatBusy } from "@/lib/run-chat";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id) || !getRun(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  return Response.json({ messages: listRunMessages(id), busy: runChatBusy(id) });
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const { id } = await ctx.params;
    if (!isId(id) || !getRun(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
    const body = (await request.json()) as { question?: unknown };
    return Response.json({ messages: await askAboutRun(id, String(body.question ?? "")) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not answer" }, { status: 400 });
  }
}
