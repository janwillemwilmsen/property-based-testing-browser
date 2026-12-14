import fs from "node:fs";
import path from "node:path";
import { shotsDir } from "@/lib/runner";
import { isId } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string; file: string }> },
): Promise<Response> {
  const { id, file } = await ctx.params;
  if (!isId(id) || !/^\d+\.(png|jpe?g|webp)$/.test(file)) {
    return new Response(null, { status: 404 });
  }
  const full = path.resolve(shotsDir(id), file);
  const root = path.resolve(shotsDir(id));
  if (full !== root && !full.startsWith(root + path.sep)) return new Response(null, { status: 404 });
  if (!fs.existsSync(full)) return new Response(null, { status: 404 });
  const ext = path.extname(full).slice(1).toLowerCase();
  const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return new Response(fs.readFileSync(full), {
    headers: { "content-type": type, "cache-control": "no-store" },
  });
}
