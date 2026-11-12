import { z } from "zod";

const money = z.number().nonnegative().max(100_000);

export const Budgets = z.object({
  /** Cap pre-filled for each new run. */
  defaultRunCap: money,
  /** No run may start or continue past these, across all runs. null = no limit. */
  dailyCap: money.nullable(),
  monthlyCap: money.nullable(),
  /** Most any one model may spend within a run. null = no limit. */
  perModelCap: money.nullable(),
  /** Runs estimated above this need a second confirmation. */
  approvalThreshold: money,
});
export type Budgets = z.infer<typeof Budgets>;

export const DEFAULT_BUDGETS: Budgets = {
  defaultRunCap: 2,
  dailyCap: 10,
  monthlyCap: 50,
  perModelCap: null,
  approvalThreshold: 5,
};

export interface EstimateLine {
  key: string;
  label: string;
  items: number;
  cached: number;
  likely: number;
  worst: number;
}

export interface ModelEstimate extends EstimateLine {
  lab: string;
  unknownPrice: boolean;
  reasoning: boolean;
  /** Where the likely output length came from. */
  basis: "history" | "suite";
}

export interface RunEstimate {
  items: number;
  cached: number;
  likely: number;
  worst: number;
  byModel: ModelEstimate[];
  bySuite: EstimateLine[];
  /** Judge-grader calls, included in likely and worst above. */
  judging: { likely: number; worst: number; calls: number; judges: string[] };
  warnings: string[];
  budget: {
    runCap: number;
    spentToday: number;
    spentThisMonth: number;
    dailyRemaining: number | null;
    monthlyRemaining: number | null;
    needsApproval: boolean;
    /** Why the run can't start at all, if it can't. */
    blocked: string | null;
  };
}
