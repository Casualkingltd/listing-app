import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { UPLOAD_DIR } from "./db";

/** Saves an image as a JPEG (max 2000px), returns its file name. */
export async function saveImage(input: Buffer): Promise<string | null> {
  try {
    const out = await sharp(input)
      .rotate()
      .resize(2000, 2000, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 88 })
      .toBuffer();
    const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
    await fs.mkdir(UPLOAD_DIR, { recursive: true });
    await fs.writeFile(path.join(UPLOAD_DIR, name), out);
    return name;
  } catch {
    return null; // not an image sharp can read
  }
}

export function imagePath(name: string) {
  const safe = path.basename(name);
  return path.join(UPLOAD_DIR, safe);
}

/** Smaller copy for sending to Claude. */
export async function imageForAi(name: string): Promise<string> {
  const buf = await sharp(imagePath(name))
    .resize(1568, 1568, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return buf.toString("base64");
}
