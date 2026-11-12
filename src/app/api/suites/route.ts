import { loadSuites } from "@/server/suites";

export async function GET() {
  const { suites, errors } = loadSuites();
  return Response.json({
    suites: suites.map((s) => ({ id: s.id, name: s.name, description: s.description, category: s.category, file: s.file, hash: s.hash, caseCount: s.cases.length, warnings: s.warnings })),
    errors,
  });
}
