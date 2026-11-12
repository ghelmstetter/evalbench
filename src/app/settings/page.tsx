import { PageHeader } from "@/components/ui";
import { PROVIDERS } from "@/lib/providers";
import { spendSummary } from "@/server/budgets";
import { DEMO_MODE, providerSetups } from "@/server/env";
import { listProviderStatus } from "@/server/models";
import { BudgetForm } from "./BudgetForm";
import { ProviderList } from "./ProviderList";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const [statuses, spend] = await Promise.all([listProviderStatus(), spendSummary()]);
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
        <ProviderList rows={rows} demo={DEMO_MODE} />
      </div>
    </div>
  );
}
