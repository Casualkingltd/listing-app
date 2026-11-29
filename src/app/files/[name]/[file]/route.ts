import { channelImage } from "@/lib/imagePresets";

// /files/<channel>/<photo>: the channel-ready version of a photo, made on first use.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string; file: string }> }) {
  const { name: channel, file } = await params;
  try {
    const buf = await channelImage(channel, file);
    return new Response(new Uint8Array(buf), {
      headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=3600" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
