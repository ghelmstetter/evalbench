import { z } from "zod";
import { readJson } from "@/server/api";
import { validateSuiteText } from "@/server/suites";

const Body = z.object({ text: z.string().max(2_000_000) });

/** Check suite YAML without saving: every issue with its line, plus the rendered cases. */
export async function POST(request: Request) {
  const body = await readJson(request, Body);
  if ("error" in body) return body.error;
  const { suite, issues } = validateSuiteText(body.data.text);
  return Response.json({
    issues,
    suite: suite && {
      id: suite.id,
      name: suite.name,
      category: suite.category,
      warnings: suite.warnings,
      cases: suite.cases.map((c) => ({ id: c.id, title: c.title, output: c.output, prompt: c.messages.at(-1)?.content ?? "", system: c.system ?? null, graders: c.graders.map((g) => ({ id: g.id, type: g.type, weight: g.weight ?? 1 })), attachments: c.attachments.map((a) => a.path) })),
    },
  });
}
