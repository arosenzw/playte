import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";

// List the players in a session (no tokens). Used by the host's lobby list and
// by waiting players to check they're still in the game.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const players = await prisma.sessionPlayer.findMany({
      where: { sessionId: id },
      orderBy: { joinedAt: "asc" },
      select: {
        id: true,
        displayName: true,
        isHost: true,
        joinedAt: true,
        submittedAt: true,
        user: { select: { displayName: true } },
      },
    });

    return NextResponse.json({
      players: players.map((p) => ({
        id: p.id,
        displayName: p.user?.displayName ?? p.displayName,
        isHost: p.isHost,
        joinedAt: p.joinedAt,
        submitted: p.submittedAt !== null,
      })),
    });
  } catch (error) {
    console.error("List players error:", error);
    return NextResponse.json({ error: "Failed to list players" }, { status: 500 });
  }
}
