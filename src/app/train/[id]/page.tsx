import { notFound } from "next/navigation";
import { getDataset } from "@/server/datasets";
import { DEMO_MODE } from "@/server/env";
import { experimentExists, experimentResults, experimentSuiteId } from "@/server/experiments";
import { listModels } from "@/server/models";
import { loadSuites } from "@/server/suites";
import { listJobs, listTargets } from "@/server/training";
import { DatasetView } from "./DatasetView";

export const dynamic = "force-dynamic";

export default async function DatasetPage(props: PageProps<"/train/[id]">) {
  const { id } = await props.params;
  const ds = await getDataset(id);
  if (!ds) notFound();
  const [jobs, targets, models, results] = await Promise.all([listJobs(id), listTargets(), listModels(), experimentResults(id)]);
  const suites = loadSuites()
    .suites.filter((s) => !s.id.startsWith("exp-"))
    .map((s) => ({ id: s.id, name: s.name, textCases: s.cases.filter((c) => c.output === "text").length, withReference: s.cases.filter((c) => c.output === "text" && c.reference).length }));
  const textModels = models.filter((m) => m.available && !m.hidden && m.outputModalities.includes("text")).map((m) => ({ id: m.id, name: m.name, lab: m.lab, inputPrice: m.inputPrice, outputPrice: m.outputPrice }));
  return (
    <DatasetView
      dataset={JSON.parse(JSON.stringify(ds))}
      jobs={JSON.parse(JSON.stringify(jobs))}
      targets={targets}
      suites={suites}
      models={textModels}
      experiment={{ suiteId: experimentSuiteId(id), exists: experimentExists(id), rows: results }}
      demo={DEMO_MODE}
    />
  );
}
