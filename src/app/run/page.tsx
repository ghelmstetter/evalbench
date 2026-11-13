import { PageHeader } from "@/components/ui";
import { getBudgets } from "@/server/budgets";
import { DEMO_MODE } from "@/server/env";
import { listModels } from "@/server/models";
import { loadSuites } from "@/server/suites";
import { NewRunForm } from "./NewRunForm";

export const dynamic = "force-dynamic";

export default async function NewRunPage(props: PageProps<"/run">) {
  const sp = await props.searchParams;
  const initialSuiteIds = typeof sp.suite === "string" ? sp.suite.split(",") : undefined;
  const [models, budgets] = await Promise.all([listModels(), getBudgets()]);
  const { suites, errors } = loadSuites();
  const runnable = models.filter((m) => m.available && !m.hidden);

  return (
    <div className="animate-fade-up">
      <PageHeader title="New run" description="Pick suites and models. The estimate updates as you go, and nothing is spent until you start." />
      <NewRunForm
        suites={suites.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          category: s.category,
          caseCount: s.cases.length,
          imageCases: s.cases.filter((c) => c.output === "image").length,
          visionCases: s.cases.filter((c) => c.output !== "image" && c.attachments.length > 0).length,
          warnings: s.warnings,
        }))}
        suiteErrors={errors}
        models={runnable}
        defaultCap={budgets.defaultRunCap}
        initialSuiteIds={initialSuiteIds}
        demo={DEMO_MODE}
      />
    </div>
  );
}
