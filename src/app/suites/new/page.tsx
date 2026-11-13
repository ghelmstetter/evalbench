import { SUITE_TEMPLATES } from "@/lib/suite-templates";
import { DEMO_MODE } from "@/server/env";
import { listModels } from "@/server/models";
import { loadTellConfig } from "@/server/tells";
import { readSuiteSource } from "@/server/suite-editor";
import { SuiteEditor } from "../SuiteEditor";

export const dynamic = "force-dynamic";

/** A new suite from a template, or a copy of an existing file (?from=). */
export default async function NewSuitePage(props: PageProps<"/suites/new">) {
  const sp = await props.searchParams;
  let text = (SUITE_TEMPLATES.find((t) => t.id === sp.template) ?? SUITE_TEMPLATES[0]).yaml;
  if (typeof sp.from === "string") {
    try {
      // A copy needs its own ID and name.
      text = readSuiteSource(sp.from)
        .replace(/^id:\s*(\S+)/m, (_, id: string) => `id: ${id}-copy`)
        .replace(/^name:\s*(.+)$/m, (_, name: string) => `name: ${name.trim()} (copy)`);
    } catch {
      /* fall back to the template */
    }
  }
  return <SuiteEditor models={await pickableModels()} tellConfig={loadTellConfig().config} initialText={text} demo={DEMO_MODE} />;
}

async function pickableModels() {
  return (await listModels())
    .filter((m) => m.available && !m.hidden)
    .map((m) => ({ id: m.id, name: m.name, lab: m.lab, makesImages: m.outputModalities.includes("image"), makesText: m.outputModalities.includes("text"), seesImages: m.inputModalities.includes("image") }));
}
