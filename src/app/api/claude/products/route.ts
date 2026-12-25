import { addProduct, ImportError, listImports } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";

export const GET = (req: Request) => claudeRoute(req, () => ({ products: listImports() }));

/** Adds one folder as a draft. It is written in the background: ask for the product until its state is "ready". */
export const POST = (req: Request) =>
  claudeRoute(req, async (who) => {
    const f = await req.formData().catch(() => {
      throw new ImportError("Send the product as a form (multipart/form-data).");
    });
    return addProduct(f, who);
  }, 202);
