import { bombadilVersion } from "@/lib/bombadil";
import { debugPort, debuggerUp } from "@/lib/cdp";
import { currentLlm } from "@/lib/agent";
import type { Health } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const llm = currentLlm();
  const health: Health = {
    ok: true,
    llm: llm.mode,
    llmLabel: llm.label,
    model: llm.model,
    bombadil: bombadilVersion(),
    chrome: (await debuggerUp()) ? "up" : "down",
    debugPort: debugPort(),
  };
  return Response.json(health);
}
