import { PageHeader } from "@/components/ui";
import { listDatasets } from "@/server/datasets";
import { DEMO_MODE } from "@/server/env";
import { listJobs } from "@/server/training";
import { TrainHome } from "./TrainHome";

export const dynamic = "force-dynamic";

export default async function TrainPage() {
  const [datasets, jobs] = await Promise.all([listDatasets(), listJobs()]);
  return (
    <div className="animate-fade-up">
      <PageHeader title="Fine-tune & distill" description="Collect examples of what good looks like, then see whether a fine-tuned model beats a well-prompted one on examples it hasn't seen." />
      <TrainHome datasets={JSON.parse(JSON.stringify(datasets))} jobs={JSON.parse(JSON.stringify(jobs))} demo={DEMO_MODE} />
    </div>
  );
}
