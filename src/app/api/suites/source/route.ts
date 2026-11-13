import { errorResponse } from "@/server/api";
import { readSuiteSource } from "@/server/suite-editor";

export async function GET(request: Request) {
  const file = new URL(request.url).searchParams.get("file") ?? "";
  try {
    return Response.json({ file, text: readSuiteSource(file) });
  } catch (err) {
    return errorResponse(err);
  }
}
