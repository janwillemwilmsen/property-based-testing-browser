import fs from "node:fs";
import { framePath } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  if (!isId(id)) return new Response(null, { status: 404 });
  const file = framePath(id);
  if (!fs.existsSync(file)) return new Response(null, { status: 404 });
  const bytes = fs.readFileSync(file);
  return new Response(bytes, {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "no-store",
    },
  });
}
