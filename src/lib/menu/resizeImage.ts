// §5: shrink a photo on the phone before upload (browser only).
import { JPEG_QUALITY, MAX_IMAGE_BYTES, MAX_IMAGE_EDGE } from "./photoLimits";

/** The size to draw at: long edge at most maxEdge, never scaled up. */
export function fitWithin(width: number, height: number, maxEdge = MAX_IMAGE_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // Fall through: Safari can't always make a bitmap from HEIC, but an <img> can decode it.
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
}

/** Returns a JPEG no larger than MAX_IMAGE_EDGE on its long edge. Throws if it can't be read or is still too big. */
export async function resizeImage(file: File): Promise<Blob> {
  const img = await decode(file);
  try {
    const { width, height } = fitWithin(img.width, img.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(img.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", JPEG_QUALITY));
    canvas.width = canvas.height = 0; // free the memory before the next photo
    if (!blob) throw new Error("could not encode");
    if (blob.size > MAX_IMAGE_BYTES) throw new Error("too large");
    return blob;
  } finally {
    img.close();
  }
}

/** Resizes photos one after another, so ten big photos don't run the phone out of memory. */
export async function resizeAll(files: File[]): Promise<Blob[]> {
  const out: Blob[] = [];
  for (const f of files) out.push(await resizeImage(f));
  return out;
}
