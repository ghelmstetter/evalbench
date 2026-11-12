import { getRun, isActive, runBus, type RunEvent } from "@/server/runs";

/**
 * Server-sent events for one run: a snapshot first, then every change.
 * Runs started from the command line live in another process, so for those
 * the stream polls the database instead.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };

      const snapshot = await getRun(id);
      if (!snapshot) {
        send("error", { error: "Run not found" });
        controller.close();
        return;
      }
      send("snapshot", snapshot);

      const onEvent = (ev: RunEvent) => send(ev.type, ev.type === "item" ? ev.item : ev.run);
      runBus.on(id, onEvent);

      // Poll for runs driven by another process, and keep the connection alive.
      let lastSig = "";
      const poll = setInterval(async () => {
        send("ping", Date.now());
        if (isActive(id)) return;
        const fresh = await getRun(id).catch(() => null);
        if (!fresh) return;
        const sig = `${fresh.run.status}|${fresh.run.charged}|${fresh.items.filter((i) => i.status !== "pending").length}|${fresh.items.filter((i) => i.status === "running").length}`;
        if (sig !== lastSig) {
          lastSig = sig;
          send("snapshot", fresh);
        }
      }, 2000);

      cleanup = () => {
        clearInterval(poll);
        runBus.off(id, onEvent);
      };
      request.signal.addEventListener("abort", () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
