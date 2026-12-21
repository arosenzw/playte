import { NextRequest, NextResponse } from "next/server";
import { extractFromImages, importEnabled, isAbortError, type ImageInput } from "@/lib/menu/extract";
import { runPipeline } from "@/lib/menu/pipeline";
import { indexKnownItems } from "@/lib/menu/postprocess";
import { loadKnownItems, ndjsonResponse, requireHostInLobby, takeCall } from "@/lib/menu/routeHelpers";
import { createItemStreamer } from "@/lib/menu/streamItems";
import { MAX_IMAGE_BYTES, MAX_IMAGES, MAX_TOTAL_BYTES } from "@/lib/menu/photoLimits";

export const maxDuration = 60;

const TIMEOUT_MS = 60_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

// POST (multipart): read every photo of a menu or receipt in one Claude call; streams NDJSON events.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!importEnabled()) return NextResponse.json({ error: "Import not enabled" }, { status: 503 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }

  const auth = await requireHostInLobby(id, form.get("playerId"), form.get("guestToken"));
  if ("error" in auth) return auth.error;
  const { session } = auth;

  const files = form.getAll("images").filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: "No photos" }, { status: 400 });
  if (files.length > MAX_IMAGES) return NextResponse.json({ error: "Too many photos" }, { status: 413 });
  if (files.some((f) => !IMAGE_TYPES.has(f.type))) {
    return NextResponse.json({ error: "Photos must be JPEG, PNG or WebP" }, { status: 400 });
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  if (files.some((f) => f.size > MAX_IMAGE_BYTES) || total > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: "Photos too large" }, { status: 413 });
  }

  if (!(await takeCall(id, "scan"))) return NextResponse.json({ error: "limit" }, { status: 429 });

  // Photos stay in memory for this request only: never stored or logged (rule 3).
  const images: ImageInput[] = await Promise.all(
    files.map(async (f) => ({
      data: Buffer.from(await f.arrayBuffer()).toString("base64"),
      mediaType: f.type as ImageInput["mediaType"],
    }))
  );
  const known = await loadKnownItems(session.restaurantId);

  // Cancel (the phone closes the request) or the timeout stops the Claude call.
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = AbortSignal.any([request.signal, timeout]);

  return ndjsonResponse(async (emit) => {
    try {
      const result = await runPipeline({
        events: extractFromImages(
          images,
          known.map((k) => k.name),
          signal
        ),
        streamer: createItemStreamer({ known: indexKnownItems(known), restaurantName: session.restaurant.name }),
        emit,
      });
      console.info(
        `menu scan: ${images.length} photos, ${result.items.length} items, outcome ${result.outcome}, ` +
          `first item ${result.firstItemMs ?? "-"} ms, total ${result.totalMs} ms, tokens ${result.usage.input}/${result.usage.output}`
      );
      if (result.outcome === "ok") emit({ type: "done", status: "ok", kind: result.kind, cached: false });
      else emit({ type: "error", code: result.outcome });
    } catch (err) {
      if (timeout.aborted) emit({ type: "error", code: "timeout" });
      else if (!isAbortError(err)) throw err;
    }
  });
}
