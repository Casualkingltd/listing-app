import { describe, discard } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** ?ask=1 also asks eBay and Amazon again whether they take its sizes and details. */
export const GET = (req: Request, { params }: Ctx) => claudeRoute(req, async () => describe(Number((await params).id), new URL(req.url).searchParams.get("ask") === "1"));
export const DELETE = (req: Request, { params }: Ctx) => claudeRoute(req, async (who) => discard(Number((await params).id), who));
