import { describe, discard } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) => claudeRoute(req, async () => describe(Number((await params).id)));
export const DELETE = (req: Request, { params }: Ctx) => claudeRoute(req, async (who) => discard(Number((await params).id), who));
