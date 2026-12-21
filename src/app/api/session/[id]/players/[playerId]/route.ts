import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Host removes a player from the game. Lobby only: once ranking starts the
// player list is fixed. Permanently deletes the player and anything tied to them.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; playerId: string }> }
) {
  const { id, playerId: targetId } = await params;

  try {
    const { playerId, guestToken } = await request.json().catch(() => ({}));

    if (
      typeof playerId !== "string" || typeof guestToken !== "string" ||
      !UUID_RE.test(playerId) || !UUID_RE.test(id)
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }
    if (!UUID_RE.test(targetId)) {
      return NextResponse.json({ error: "Player not found" }, { status: 404 });
    }

    const host = await prisma.sessionPlayer.findFirst({
      where: { id: playerId, sessionId: id, guestToken, isHost: true },
    });
    if (!host) return NextResponse.json({ error: "Unauthorized" }, { status: 403 });

    if (targetId === host.id) {
      return NextResponse.json({ error: "The host can't be removed" }, { status: 400 });
    }

    const session = await prisma.session.findUnique({ where: { id }, select: { status: true } });
    if (!session || session.status !== "lobby") {
      return NextResponse.json({ error: "Players can only be removed before the game starts" }, { status: 400 });
    }

    const target = await prisma.sessionPlayer.findFirst({
      where: { id: targetId, sessionId: id },
    });
    if (!target) return NextResponse.json({ error: "Player not found" }, { status: 404 });

    await prisma.$transaction([
      prisma.ranking.deleteMany({ where: { sessionPlayerId: targetId } }),
      prisma.userSessionLink.deleteMany({ where: { sessionPlayerId: targetId } }),
      prisma.sessionPlayer.delete({ where: { id: targetId } }),
    ]);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Remove player error:", error);
    return NextResponse.json({ error: "Failed to remove player" }, { status: 500 });
  }
}
