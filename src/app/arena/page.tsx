import { arenaSuites } from "@/server/arena";
import { DEMO_MODE } from "@/server/env";
import { loadTellConfig } from "@/server/tells";
import { ArenaView } from "./ArenaView";

export const dynamic = "force-dynamic";

export default async function ArenaPage(props: PageProps<"/arena">) {
  const sp = await props.searchParams;
  const suites = await arenaSuites();
  return <ArenaView suites={suites} initialTab={sp.tab === "ratings" ? "ratings" : "vote"} tellConfig={loadTellConfig().config} demo={DEMO_MODE} />;
}
