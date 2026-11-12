import { z } from "zod";

/**
 * Suite file format. Suites live as YAML in /suites; see suites/README.md.
 * Grader options beyond `type`, `id` and `weight` depend on the grader.
 */
export const GraderSpec = z
  .object({
    type: z.string().min(1),
    id: z.string().optional(),
    weight: z.number().positive().default(1),
  })
  .loose();

const Message = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

export const CaseSpec = z
  .object({
    id: z.string().regex(/^[\w.-]+$/, "Case IDs may use letters, digits, dot, dash and underscore"),
    title: z.string().optional(),
    prompt: z.string().optional(),
    /** For multi-turn cases. The last message should be from the user. */
    messages: z.array(Message).optional(),
    system: z.string().optional(),
    vars: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
    expected: z.string().optional(),
    tags: z.array(z.string()).default([]),
    graders: z.array(GraderSpec).default([]),
    maxOutputTokens: z.number().int().positive().optional(),
  })
  .refine((c) => !!c.prompt !== !!c.messages, { message: "Each case needs either `prompt` or `messages`, not both" });

export const SuiteSpec = z.object({
  id: z.string().regex(/^[\w-]+$/, "Suite IDs may use letters, digits, dash and underscore"),
  name: z.string().min(1),
  description: z.string().default(""),
  category: z.enum(["coding", "writing", "creative", "image", "general"]).default("general"),
  version: z.number().int().default(1),
  defaults: z
    .object({
      system: z.string().optional(),
      temperature: z.number().min(0).max(2).optional(),
      maxOutputTokens: z.number().int().positive().default(2048),
      /** Typical answer length, used for cost estimates before a model has history. */
      expectedOutputTokens: z.number().int().positive().default(500),
    })
    .prefault({}),
  vars: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  /** name → file path relative to the suites folder. Each becomes a template variable. */
  fixtures: z.record(z.string(), z.string()).default({}),
  graders: z.array(GraderSpec).default([]),
  cases: z.array(CaseSpec).min(1),
});

export type GraderSpec = z.infer<typeof GraderSpec>;
export type CaseSpec = z.infer<typeof CaseSpec>;
export type SuiteSpec = z.infer<typeof SuiteSpec>;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** A case with templates filled in, ready to send. */
export interface RenderedCase {
  id: string;
  title: string;
  system?: string;
  messages: ChatMessage[];
  expected?: string;
  tags: string[];
  graders: GraderSpec[];
  maxOutputTokens: number;
  temperature?: number;
  vars: Record<string, string>;
}

export interface LoadedSuite {
  id: string;
  name: string;
  description: string;
  category: SuiteSpec["category"];
  version: number;
  file: string;
  /** Hash of the rendered content, so results can tell when a suite changed. */
  hash: string;
  expectedOutputTokens: number;
  cases: RenderedCase[];
  warnings: string[];
}

export interface SuiteLoadError {
  file: string;
  error: string;
}
