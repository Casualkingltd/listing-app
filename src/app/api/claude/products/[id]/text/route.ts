import { change, parts } from "@/lib/claudeChange";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The product's texts and picture names, to change and send back. */
export const GET = (req: Request, { params }: Ctx) => claudeRoute(req, async () => parts(Number((await params).id)));
/** Saves changed texts and pictures, and sends them to the live shops named in update_live. */
export const POST = (req: Request, { params }: Ctx) => claudeRoute(req, async (who) => change(Number((await params).id), await req.formData(), who), 202);
