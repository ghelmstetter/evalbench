import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { ModelView } from "@/lib/model-types";
import type { LoadedSuite } from "@/lib/suite-types";
import { judgesFor, JUDGE_GRADER, needsVision } from "./graders";
import { judgeLikelyCost, judgeWorstCost, readTextWorstCost } from "./judge";
import { IMAGE_INPUT_TOKENS } from "./pricing";

/** The default judge panel: model IDs, ideally from different labs. */
export async function getJudgeIds(): Promise<string[]> {
  const db = await getDb();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, "judges"));
  return Array.isArray(row?.value) ? (row.value as unknown[]).map(String) : [];
}

export async function saveJudgeIds(ids: string[]): Promise<string[]> {
  const db = await getDb();
  const value = [...new Set(ids)].slice(0, 5);
  await db.insert(schema.settings).values({ key: "judges", value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
  return value;
}

/** The panel as runnable models, skipping any that can't run right now. */
export function resolveJudges(ids: string[], models: Map<string, ModelView>): ModelView[] {
  return ids.map((id) => models.get(id)).filter((m): m is ModelView => !!m && m.available);
}

/** Rough tokens a judge reads: the task, the answer and the rubric. */
function judgePromptTokens(inputTokens: number, answerTokens: number, criteria: number) {
  return inputTokens + answerTokens + 60 * criteria;
}

/** Judge cost for one answer: likely (typical answer) and worst (full-length answer, full verdict). */
export function judgeCostFor(
  testCase: LoadedSuite["cases"][number],
  inputTokens: number,
  likelyAnswerTokens: number,
  maxAnswerTokens: number,
  ctx: { judges: ModelView[]; models: Map<string, ModelView> },
): { likely: number; worst: number; calls: number; judgesMissing: boolean } {
  let likely = 0;
  let worst = 0;
  let calls = 0;
  let judgesMissing = false;
  const vision = needsVision(testCase);
  // An image answer costs a judge about one image's worth of tokens to look at.
  if (testCase.output === "image") likelyAnswerTokens = maxAnswerTokens = IMAGE_INPUT_TOKENS;
  for (const g of testCase.graders) {
    if (g.type === "image-text") {
      const reader = judgesFor(g, ctx, true)[0];
      if (!reader) judgesMissing = true;
      else {
        calls++;
        likely += readTextWorstCost(reader) * 0.5;
        worst += readTextWorstCost(reader);
      }
      continue;
    }
    if (g.type !== JUDGE_GRADER) continue;
    const judges = judgesFor(g, ctx, vision);
    if (!judges.length) judgesMissing = true;
    const criteria = Array.isArray(g.rubric) ? g.rubric.length : 1;
    for (const j of judges) {
      calls++;
      likely += judgeLikelyCost(j, judgePromptTokens(inputTokens, likelyAnswerTokens, criteria));
      worst += judgeWorstCost(j, judgePromptTokens(inputTokens, maxAnswerTokens, criteria));
    }
  }
  return { likely, worst, calls, judgesMissing };
}
