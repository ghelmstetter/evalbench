import { PageHeader } from "@/components/ui";
import { listDatasets } from "@/server/datasets";
import { DEMO_MODE } from "@/server/env";
import { listJobs, listTargets } from "@/server/training";
import { ComputeView } from "./ComputeView";

export const dynamic = "force-dynamic";

export default async function ComputePage() {
  const [targets, jobs, datasets] = await Promise.all([listTargets(), listJobs(), listDatasets()]);
  return (
    <div className="animate-fade-up">
      <PageHeader title="Compute" description="Where training runs: managed fine-tuning APIs, your eluk2 GPU, or a rented cloud GPU. Anything that bills by the hour shows here while it runs." />
      <ComputeView targets={targets} jobs={JSON.parse(JSON.stringify(jobs))} datasetNames={Object.fromEntries(datasets.map((d) => [d.id, d.name]))} demo={DEMO_MODE} />
    </div>
  );
}
