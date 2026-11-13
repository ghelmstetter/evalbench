import { headToHead, modelsWithResults } from "@/server/results";
import { CompareView } from "./CompareView";

export const dynamic = "force-dynamic";

export default async function ComparePage(props: PageProps<"/results/compare">) {
  const sp = await props.searchParams;
  const a = typeof sp.a === "string" ? sp.a : null;
  const b = typeof sp.b === "string" ? sp.b : null;
  const [models, result] = await Promise.all([modelsWithResults(), a && b && a !== b ? headToHead(a, b) : Promise.resolve(null)]);
  return <CompareView models={models} a={a} b={b} result={result ? JSON.parse(JSON.stringify(result)) : null} />;
}
