import { PageHeader } from "@/components/ui";
import { DEMO_MODE } from "@/server/env";
import { listSuiteFiles } from "@/server/suite-editor";
import { SuiteList } from "./SuiteList";

export const dynamic = "force-dynamic";

export default function SuitesPage() {
  return (
    <div className="animate-fade-up">
      <PageHeader title="Suites" description="The test sets you run models on. Each is a YAML file in the suites folder; edit them here or in any text editor." />
      <SuiteList files={listSuiteFiles()} demo={DEMO_MODE} />
    </div>
  );
}
