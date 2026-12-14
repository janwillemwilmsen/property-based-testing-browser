import { readLlmSettings, writeLlmSettings } from "@/lib/db";
import { applySettingsUpdate, toPublicSettings, type SettingsUpdate } from "@/lib/llm";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ settings: toPublicSettings(readLlmSettings(), process.env) });
}

export async function PUT(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as SettingsUpdate;
    const next = applySettingsUpdate(readLlmSettings(), body);
    writeLlmSettings(next);
    return Response.json({ settings: toPublicSettings(next, process.env) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save settings";
    return Response.json({ error: message }, { status: 400 });
  }
}
