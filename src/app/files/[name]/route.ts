import fs from "node:fs/promises";
import sharp from "sharp";
import { imagePath } from "@/lib/images";

export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  try {
    let buf: Buffer = await fs.readFile(imagePath(name));
    // Printed lists with many pictures use small copies, so they print fast and make a small PDF.
    if (new URL(req.url).searchParams.has("small")) buf = await sharp(buf).resize(360, 360, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    return new Response(new Uint8Array(buf), {
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=31536000, immutable" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
