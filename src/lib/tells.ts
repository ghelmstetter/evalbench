/**
 * AI-tell detector. Pure functions, so the same code runs in the grader
 * (server) and on the Text check page (browser, as you type).
 */

export interface TellRule {
  id: string;
  kind: "words" | "pattern";
  label?: string;
  words?: string[];
  patterns?: string[];
  /** Free uses per 1,000 words before hits count. */
  allow?: number;
  weight?: number;
  category: string;
  why?: string;
}

export interface TellMetric {
  label: string;
  allow?: number;
  weight?: number;
  why?: string;
}

export interface TellConfig {
  categories: Record<string, string>;
  rules: TellRule[];
  metrics: { emDash?: TellMetric; shortParagraphs?: TellMetric; uniformSentences?: TellMetric };
}

export interface TellHit {
  start: number;
  end: number;
  text: string;
  ruleId: string;
  /** Hits within a rule's allowance are shown but don't count. */
  counted: boolean;
}

export interface TellRuleResult {
  id: string;
  label: string;
  category: string;
  why: string;
  count: number;
  allowed: number;
  counted: number;
  weight: number;
  points: number;
}

export interface TellReport {
  words: number;
  hits: TellHit[];
  rules: TellRuleResult[];
  metrics: {
    emDashPer1000: number;
    avgSentenceWords: number;
    sentenceLengthCV: number | null;
    shortParagraphs: number;
  };
  /** Weighted counted tells per 1,000 words. */
  per1000: number;
  totalPoints: number;
  rating: "clean" | "light" | "noticeable" | "heavy";
}

export const RATING_LABEL: Record<TellReport["rating"], string> = {
  clean: "Reads human",
  light: "A few tells",
  noticeable: "Noticeable tells",
  heavy: "Heavy AI style",
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Compile once per config. Bad patterns are reported rather than thrown. */
export function compileRules(config: TellConfig): { compiled: { rule: TellRule; res: RegExp[] }[]; errors: string[] } {
  const errors: string[] = [];
  const compiled = config.rules.map((rule) => {
    const sources = rule.kind === "words" ? [`(?<![\\p{L}\\p{N}'-])(?:${(rule.words ?? []).map(escape).join("|")})(?![\\p{L}\\p{N}-]|'\\p{L})`] : (rule.patterns ?? []);
    const res: RegExp[] = [];
    for (const src of sources) {
      try {
        res.push(new RegExp(src, "gimu"));
      } catch (err) {
        errors.push(`${rule.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { rule, res };
  });
  return { compiled, errors };
}

function countWords(text: string): number {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
}

function sentences(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z"“'‘(])|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => countWords(s) >= 2);
}

export function detectTells(text: string, config: TellConfig, compiledRules = compileRules(config).compiled): TellReport {
  const words = countWords(text);
  const per = Math.max(words, 1) / 1000;
  const hits: TellHit[] = [];
  const rules: TellRuleResult[] = [];

  for (const { rule, res } of compiledRules) {
    const found: { start: number; end: number; text: string }[] = [];
    for (const re of res) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) {
        if (!m[0]) continue;
        const start = m.index ?? 0;
        // One construction can match several of a rule's patterns; keep the first.
        if (found.some((f) => start < f.end && start + m[0].length > f.start)) continue;
        found.push({ start, end: start + m[0].length, text: m[0] });
      }
    }
    if (!found.length) continue;
    found.sort((a, b) => a.start - b.start);
    // A word allowed in moderation always gets at least one free use, however short the text.
    const allowed = rule.allow ? Math.max(1, Math.round(rule.allow * per)) : 0;
    const weight = rule.weight ?? 1;
    found.forEach((f, i) => hits.push({ ...f, ruleId: rule.id, counted: i >= allowed }));
    const counted = Math.max(0, found.length - allowed);
    rules.push({
      id: rule.id,
      label: rule.label ?? (rule.words ? `"${rule.words.slice(0, 3).join('", "')}"` : rule.id),
      category: rule.category,
      why: rule.why ?? "",
      count: found.length,
      allowed,
      counted,
      weight,
      points: counted * weight,
    });
  }

  // Em dashes (and the " -- " stand-in).
  const dashRe = /—| -- /g;
  const dashes = [...text.matchAll(dashRe)];
  const emDashPer1000 = dashes.length / per;
  const m = config.metrics;
  if (m.emDash && dashes.length) {
    const allowed = Math.max(1, Math.round((m.emDash.allow ?? 0) * per));
    const counted = Math.max(0, dashes.length - allowed);
    dashes.forEach((d, i) => hits.push({ start: d.index!, end: d.index! + d[0].length, text: d[0], ruleId: "em-dash", counted: i >= allowed }));
    if (dashes.length)
      rules.push({ id: "em-dash", label: m.emDash.label, category: "rhythm", why: m.emDash.why ?? "", count: dashes.length, allowed, counted, weight: m.emDash.weight ?? 0.5, points: counted * (m.emDash.weight ?? 0.5) });
  }

  // Short standalone paragraphs, outside lists and headings.
  const paras: { start: number; end: number; text: string }[] = [];
  const paraRe = /(?:^|\n\n)([^\n]+)(?=\n\n|$)/g;
  for (const p of text.matchAll(paraRe)) {
    const body = p[1];
    const offset = (p.index ?? 0) + p[0].length - body.length;
    if (/^\s*(?:[-*•#>]|\d+[.)])/.test(body)) continue;
    const w = countWords(body);
    if (w > 0 && w <= 7 && /[.!?]$/.test(body.trim())) paras.push({ start: offset, end: offset + body.length, text: body });
  }
  const totalParas = text.split(/\n{2,}/).filter((p) => p.trim()).length;
  if (m.shortParagraphs && paras.length && totalParas >= 4) {
    const allowed = Math.max(1, Math.round((m.shortParagraphs.allow ?? 0) * per));
    const counted = Math.max(0, paras.length - allowed);
    paras.forEach((p, i) => hits.push({ ...p, ruleId: "short-paragraphs", counted: i >= allowed }));
    rules.push({ id: "short-paragraphs", label: m.shortParagraphs.label, category: "rhythm", why: m.shortParagraphs.why ?? "", count: paras.length, allowed, counted, weight: m.shortParagraphs.weight ?? 1, points: counted * (m.shortParagraphs.weight ?? 1) });
  }

  // Sentence-length variation (coefficient of variation).
  const lens = sentences(text).map(countWords);
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const sd = lens.length ? Math.sqrt(lens.reduce((s, l) => s + (l - avg) ** 2, 0) / lens.length) : 0;
  const cv = lens.length >= 2 && avg > 0 ? sd / avg : null;
  if (m.uniformSentences && cv != null && lens.length >= 8 && cv < 0.3) {
    const weight = m.uniformSentences.weight ?? 3;
    rules.push({ id: "uniform-sentences", label: m.uniformSentences.label, category: "rhythm", why: m.uniformSentences.why ?? "", count: 1, allowed: 0, counted: 1, weight, points: weight });
  }

  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  rules.sort((a, b) => b.points - a.points || b.count - a.count);
  const totalPoints = rules.reduce((s, r) => s + r.points, 0);
  // Short texts are scored as if at least 300 words long, so one tell in a short answer doesn't read as 20 per 1,000.
  const per1000 = totalPoints / (Math.max(words, 300) / 1000);
  const rating = per1000 < 2 ? "clean" : per1000 < 6 ? "light" : per1000 < 14 ? "noticeable" : "heavy";

  return {
    words,
    hits,
    rules,
    metrics: { emDashPer1000: +emDashPer1000.toFixed(1), avgSentenceWords: +avg.toFixed(1), sentenceLengthCV: cv == null ? null : +cv.toFixed(2), shortParagraphs: paras.length },
    per1000: +per1000.toFixed(1),
    totalPoints: +totalPoints.toFixed(1),
    rating,
  };
}
