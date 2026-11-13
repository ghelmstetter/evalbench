import { notFound } from "next/navigation";
import { suiteResults } from "@/server/results";
import { loadTellConfig } from "@/server/tells";
import { SuiteResultsView } from "./SuiteResultsView";

export const dynamic = "force-dynamic";

export default async function SuiteResultsPage(props: PageProps<"/results/suite/[id]">) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const data = await suiteResults(id);
  if (!data) notFound();
  const focus = typeof sp.model === "string" ? sp.model : null;
  const openCase = typeof sp.case === "string" ? sp.case : null;
  return <SuiteResultsView data={JSON.parse(JSON.stringify(data))} focusModel={focus} initialCase={openCase} tellConfig={loadTellConfig().config} />;
}
