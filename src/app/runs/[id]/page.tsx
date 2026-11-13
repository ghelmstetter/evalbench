import { notFound } from "next/navigation";
import type { LoadedSuite } from "@/lib/suite-types";
import { DEMO_MODE } from "@/server/env";
import { listModels } from "@/server/models";
import { getRun } from "@/server/runs";
import { loadTellConfig } from "@/server/tells";
import { RunLive, type RunMeta } from "./RunLive";

export const dynamic = "force-dynamic";

export default async function RunPage(props: PageProps<"/runs/[id]">) {
  const { id } = await props.params;
  const detail = await getRun(id);
  if (!detail) notFound();

  const models = await listModels();
  const suites = detail.run.suites as LoadedSuite[];
  const meta: RunMeta = {
    models: detail.run.spec.modelIds.map((mid) => {
      const m = models.find((x) => x.id === mid);
      return { id: mid, name: m?.name ?? mid, lab: m?.lab ?? "other" };
    }),
    suites: suites.map((s) => ({ id: s.id, name: s.name, cases: s.cases.map((c) => ({
        id: c.id,
        title: c.title,
        prompt: c.messages.at(-1)?.content ?? "",
        expected: c.expected ?? null,
        output: c.output ?? "text",
        attachments: (c.attachments ?? []).map((a) => a.path),
      })),
    })),
  };

  return <RunLive initial={JSON.parse(JSON.stringify(detail))} meta={meta} demo={DEMO_MODE} tellConfig={loadTellConfig().config} />;
}
