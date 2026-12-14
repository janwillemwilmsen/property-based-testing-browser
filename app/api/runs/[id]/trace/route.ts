import fs from "node:fs";
import { getRun } from "@/lib/db";
import { safeTraceFile } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return Response.json({ error: "Unknown run" }, { status: 404 });
  const run = getRun(id);
  const file = safeTraceFile(id, run?.tracePath ?? null);
  if (!file) return Response.json({ error: "No trace for this run" }, { status: 404 });
  const bytes = fs.readFileSync(file);
  return new Response(bytes, {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="run-${id}.bin"`,
      "cache-control": "no-store",
    },
  });
}
