import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { saveSuite } from "@/server/suite-editor";

const Body = z.object({ text: z.string().max(2_000_000), file: z.string().optional() });

export async function POST(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  try {
    return Response.json(saveSuite(body.data.text, body.data.file));
  } catch (err) {
    return errorResponse(err);
  }
}
