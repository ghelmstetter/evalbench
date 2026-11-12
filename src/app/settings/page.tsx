import { PageHeader } from "@/components/ui";
import { PROVIDERS } from "@/lib/providers";
import { spendSummary } from "@/server/budgets";
import { DEMO_MODE, providerSetups } from "@/server/env";
import { listModels, listProviderStatus } from "@/server/models";
import { getJudgeIds } from "@/server/judge-settings";
import { dockerStatus } from "@/server/code-runner";
import { Card } from "@/components/ui";
import { Box } from "lucide-react";
import { BudgetForm } from "./BudgetForm";
import { JudgePanel } from "./JudgePanel";
import { ProviderList } from "./ProviderList";

export const dynamic = "force-dynamic";

async function SandboxStatus() {
  const s = await dockerStatus(true);
  const ok = !s.error;
  return (
    <Card className="flex flex-wrap items-start gap-3 p-5">
      <Box className={ok ? "mt-0.5 size-4 text-good" : "mt-0.5 size-4 text-warn"} />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">Code sandbox</h2>
        <p className="mt-1 text-xs text-muted">
          {ok
            ? "Docker is running. Code-test graders run each answer in a locked-down container: no network, read-only files, capped memory and time."
            : s.error}
        </p>
        {s.bin && <p className="mt-1 truncate font-mono text-[11px] text-faint">{s.bin}</p>}
      </div>
      <span className={ok ? "rounded-md bg-good-soft px-2 py-0.5 text-xs text-good" : "rounded-md bg-warn-soft px-2 py-0.5 text-xs text-warn"}>{ok ? "Ready" : "Not available"}</span>
    </Card>
  );
}

export default async function SettingsPage() {
  const [statuses, spend, judges, models] = await Promise.all([listProviderStatus(), spendSummary(), getJudgeIds(), listModels()]);
  const judgeChoices = models.filter((m) => m.available && !m.hidden && m.outputModalities.includes("text"));
  const setups = providerSetups();
  const rows = PROVIDERS.map((p) => {
    const st = statuses.find((s) => s.providerId === p.id);
    return {
      provider: p,
      setup: setups.find((s) => s.id === p.id)!,
      status: st ? { ok: st.ok, error: st.error, modelCount: st.modelCount, lastRefreshAt: st.lastRefreshAt.getTime() } : null,
    };
  });

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Settings"
        description={
          <>
            Spending limits and providers. Keys are read from <code className="font-mono text-xs text-fg">.env.local</code> on the server and never reach the browser. To add or
            change one, edit that file and restart the dev server.
          </>
        }
      />
      <div className="space-y-8 p-4 md:p-8">
        <BudgetForm initial={spend.budgets} spent={{ today: spend.today, month: spend.month }} demo={DEMO_MODE} />
        <JudgePanel initial={judges} models={judgeChoices} demo={DEMO_MODE} />
        <SandboxStatus />
        <ProviderList rows={rows} demo={DEMO_MODE} />
      </div>
    </div>
  );
}
