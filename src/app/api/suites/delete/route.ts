import { z } from "zod";
import { demoBlocked, errorResponse, readJson } from "@/server/api";
import { trashSuite } from "@/server/suite-editor";

const Body = z.object({ file: z.string().min(1) });

/** Moves the suite to suites/.trash, not a permanent delete. */
export async function POST(request: Request) {
  const blocked = demoBlocked();
  if (blocked) return blocked;
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  try {
    return Response.json({ movedTo: trashSuite(body.data.file) });
  } catch (err) {
    return errorResponse(err);
  }
}
