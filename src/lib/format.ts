export function formatPrice(perMillion: number | null | undefined): string {
  if (perMillion == null) return "—";
  if (perMillion === 0) return "Free";
  if (perMillion < 0.1) return `$${perMillion.toFixed(3)}`;
  if (perMillion < 10) return `$${perMillion.toFixed(2)}`;
  return `$${perMillion.toFixed(perMillion % 1 === 0 ? 0 : 1)}`;
}

/** Dollar amounts, keeping two significant digits for tiny per-task costs. */
export function formatMoney(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "$0";
  const a = Math.abs(n);
  if (a < 0.01) return `$${n.toPrecision(2).replace(/0+$/, "")}`;
  if (a < 1) return `$${n.toFixed(3)}`;
  if (a < 1000) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

export function formatTokens(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

export function formatDate(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString("en-US", { year: "numeric", month: "short" });
}

export function timeAgo(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
