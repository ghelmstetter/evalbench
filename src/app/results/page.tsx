import { PageHeader } from "@/components/ui";
import { leaderboard } from "@/server/results";
import { LeaderboardView } from "./LeaderboardView";

export const dynamic = "force-dynamic";

export default async function ResultsPage() {
  const data = await leaderboard();
  return (
    <div className="animate-fade-up">
      <PageHeader title="Results" description="Every model you've tested, on every suite. Each cell uses the model's most recent run of that suite; open a suite to read the answers side by side." />
      <LeaderboardView data={data} />
    </div>
  );
}
