import path from "node:path";
import { PageHeader } from "@/components/ui";
import { loadTellConfig, TELLS_FILE } from "@/server/tells";
import { TextCheck } from "./TextCheck";

export const dynamic = "force-dynamic";

export default function CheckPage() {
  const { config, compiled } = loadTellConfig();
  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Text check"
        description={
          <>
            Paste any text to see its AI tells: overused words, stock constructions, clichés and rhythm habits. The rules live in{" "}
            <code className="font-mono text-xs text-fg">{path.relative(process.cwd(), TELLS_FILE).replace(/\\/g, "/")}</code>, and you can edit them.
          </>
        }
      />
      <TextCheck config={config} ruleErrors={compiled.errors} />
    </div>
  );
}
