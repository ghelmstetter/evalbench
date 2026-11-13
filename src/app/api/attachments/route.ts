import fs from "node:fs";
import path from "node:path";
import { MEDIA_TYPE } from "@/server/images";
import { suiteFile } from "@/server/suites";

/** Images attached to suite cases, by path inside the suites folder. */
export async function GET(request: Request) {
  const rel = new URL(request.url).searchParams.get("path") ?? "";
  const type = MEDIA_TYPE[path.extname(rel).slice(1).toLowerCase()];
  if (!rel || !type) return new Response("Not found", { status: 404 });
  try {
    const data = await fs.promises.readFile(suiteFile(rel, "attachment"));
    return new Response(new Uint8Array(data), { headers: { "Content-Type": type, "Cache-Control": "no-cache" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
