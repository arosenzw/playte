// Shared pieces of the /menu routes: host check, known items, cost guard, NDJSON responses.
import { after, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";
import type { KnownItem } from "./postprocess";
import { ndjson } from "./pipeline";
import type { ImportEvent } from "./scanSchema";

export const SCAN_CALLS_PER_SESSION = 3;
export const WEBSITE_CALLS_PER_SESSION = 2;
export const KNOWN_NAMES_FOR_PROMPT = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The host of a session still in the lobby, with its restaurant; otherwise an error response. */
export async function requireHostInLobby(sessionId: string, playerId: unknown, guestToken: unknown) {
  if (typeof playerId !== "string" || typeof guestToken !== "string" || !UUID.test(playerId) || !UUID.test(sessionId)) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 403 }) } as const;
  }
  const host = await prisma.sessionPlayer.findFirst({
    where: { id: playerId, sessionId, guestToken, isHost: true },
  });
  if (!host) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 403 }) } as const;
  const session = await prisma.session.findUnique({ where: { id: sessionId }, include: { restaurant: true } });
  if (!session) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  if (session.status !== "lobby") {
    return { error: NextResponse.json({ error: "Session not in lobby" }, { status: 400 }) } as const;
  }
  return { session } as const;
}

/** Counts one Claude call against the game's limit. False when the limit is reached (rule 9). */
export async function takeCall(sessionId: string, kind: "scan" | "website"): Promise<boolean> {
  const field = kind === "scan" ? "menuScanCount" : "menuWebsiteCount";
  const limit = kind === "scan" ? SCAN_CALLS_PER_SESSION : WEBSITE_CALLS_PER_SESSION;
  const { count } = await prisma.session.updateMany({
    where: { id: sessionId, [field]: { lt: limit } },
    data: { [field]: { increment: 1 } },
  });
  return count > 0;
}

export async function loadKnownItems(restaurantId: string, take = KNOWN_NAMES_FOR_PROMPT): Promise<KnownItem[]> {
  return prisma.menuItem.findMany({
    where: { restaurantId },
    orderBy: [{ timesUsed: "desc" }, { name: "asc" }],
    take,
    select: { id: true, name: true, normalizedKey: true },
  });
}

/**
 * An NDJSON response fed by `run`. Writes after the phone has gone away are dropped,
 * so a job that must finish (the website import) keeps running.
 */
export function ndjsonResponse(run: (emit: (e: ImportEvent) => void) => Promise<void>, opts: { keepAlive?: boolean } = {}) {
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let open = true;
  const emit = (e: ImportEvent) => {
    if (!open || !controller) return;
    try {
      controller.enqueue(ndjson(e));
    } catch {
      open = false;
    }
  };
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      const job = run(emit)
        .catch((err) => {
          console.error("menu import failed:", err);
          emit({ type: "error", code: "failed" });
        })
        .finally(() => {
          if (open) {
            open = false;
            try {
              c.close();
            } catch {}
          }
        });
      if (opts.keepAlive) keepServerAlive(job);
    },
    cancel() {
      open = false;
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** Keeps the server running until `job` settles, even if the response is gone (Next.js after()). */
function keepServerAlive(job: Promise<unknown>) {
  try {
    after(job);
  } catch {
    // Outside a request (tests): nothing to extend.
  }
}
