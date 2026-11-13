import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/server/env";
import { listModels } from "@/server/models";
import { loadTellConfig } from "@/server/tells";
import { readSuiteSource } from "@/server/suite-editor";
import { SuiteEditor } from "../SuiteEditor";

export const dynamic = "force-dynamic";

export default async function EditSuitePage(props: PageProps<"/suites/edit">) {
  const sp = await props.searchParams;
  const file = typeof sp.file === "string" ? sp.file : "";
  let text: string;
  try {
    text = readSuiteSource(file);
  } catch {
    notFound();
  }
  return <SuiteEditor models={await pickableModels()} tellConfig={loadTellConfig().config} initialText={text} file={file} demo={DEMO_MODE} />;
}

async function pickableModels() {
  return (await listModels())
    .filter((m) => m.available && !m.hidden)
    .map((m) => ({ id: m.id, name: m.name, lab: m.lab, makesImages: m.outputModalities.includes("image"), makesText: m.outputModalities.includes("text"), seesImages: m.inputModalities.includes("image") }));
}
