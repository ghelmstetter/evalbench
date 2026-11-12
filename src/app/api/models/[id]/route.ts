import { z } from "zod";
import { DEMO_MODE } from "@/server/env";
import { updateModel } from "@/server/models";

const modality = z.enum(["text", "image", "audio", "video", "file"]);
const nullableNum = z.number().nonnegative().nullable();

const Patch = z.object({
  favorite: z.boolean().optional(),
  hidden: z.boolean().optional(),
  overrides: z
    .object({
      name: z.string().min(1).max(200),
      lab: z.string().min(1).max(60),
      family: z.enum(["frontier", "open-weight", "local", "fine-tuned"]),
      contextWindow: nullableNum,
      maxOutputTokens: nullableNum,
      inputPrice: nullableNum,
      outputPrice: nullableNum,
      imagePrice: nullableNum,
      inputModalities: z.array(modality).min(1),
      outputModalities: z.array(modality).min(1),
    })
    .partial()
    .optional(),
  clear: z
    .array(z.enum(["name", "lab", "family", "contextWindow", "maxOutputTokens", "inputPrice", "outputPrice", "imagePrice", "inputModalities", "outputModalities"]))
    .optional(),
});

export async function PATCH(request: Request, ctx: RouteContext<"/api/models/[id]">) {
  if (DEMO_MODE) return Response.json({ error: "Editing is off in the demo." }, { status: 403 });
  const { id } = await ctx.params;
  const parsed = Patch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });
  const model = await updateModel(decodeURIComponent(id), parsed.data);
  if (!model) return Response.json({ error: "Model not found" }, { status: 404 });
  return Response.json({ model });
}
