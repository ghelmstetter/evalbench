import { PageHeader } from "@/components/ui";
import { DEMO_MODE } from "@/server/env";
import { listModels } from "@/server/models";
import { ModelBrowser } from "./ModelBrowser";

export const dynamic = "force-dynamic";

export default async function ModelsPage() {
  const models = await listModels();
  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Models"
        description="Every model your providers offer, found automatically. Prices come from the provider or from OpenRouter's catalog, and you can correct anything by hand."
      />
      <ModelBrowser initial={models} demo={DEMO_MODE} />
    </div>
  );
}
