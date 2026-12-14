import { bombadilVersion } from "@/lib/bombadil";
import { debugPort, debuggerUp } from "@/lib/cdp";
import { llmMode } from "@/lib/agent";
import type { Health } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const health: Health = {
    ok: true,
    llm: llmMode(),
    bombadil: bombadilVersion(),
    chrome: (await debuggerUp()) ? "up" : "down",
    debugPort: debugPort(),
  };
  return Response.json(health);
}
