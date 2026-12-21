import { NextRequest, NextResponse } from "next/server";
import { importEnabled } from "@/lib/menu/extract";
import { menuState } from "@/lib/menu/freshness";
import { ndjsonResponse, requireHostInLobby } from "@/lib/menu/routeHelpers";
import { runWebsiteImport } from "@/lib/menu/websiteImport";

export const maxDuration = 120;

// POST: the restaurant's menu, from the saved copy or its website; streams NDJSON events.
// The import keeps running if the phone disconnects: once paid for, it's saved for next time.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const auth = await requireHostInLobby(id, body.playerId, body.guestToken);
  if ("error" in auth) return auth.error;
  const { session } = auth;

  const fresh = menuState(session.restaurant.menuImportedAt, new Date()) === "fresh";
  if (!fresh && !importEnabled()) return NextResponse.json({ error: "Import not enabled" }, { status: 503 });

  return ndjsonResponse((emit) => runWebsiteImport({ sessionId: id, restaurant: session.restaurant }, emit), {
    keepAlive: true,
  });
}
