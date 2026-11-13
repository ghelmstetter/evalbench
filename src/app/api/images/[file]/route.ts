import fs from "node:fs";
import { IMAGE_NAME, imagePath, MEDIA_TYPE } from "@/server/images";

/** Generated images. Names are content hashes, so they never change and cache forever. */
export async function GET(_request: Request, ctx: RouteContext<"/api/images/[file]">) {
  const { file } = await ctx.params;
  if (!IMAGE_NAME.test(file)) return new Response("Not found", { status: 404 });
  try {
    const data = await fs.promises.readFile(imagePath(file));
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": MEDIA_TYPE[file.split(".").pop()!] ?? "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
