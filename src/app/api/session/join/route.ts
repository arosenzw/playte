import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";
import { nextRouteForPlayer } from "@/lib/playerIdentity";
import crypto from "crypto";

export async function POST(request: NextRequest) {
  try {
    const { code, playerName, playerId, guestToken: existingToken } = await request.json();

    if (!code) {
      return NextResponse.json({ error: "Missing code" }, { status: 400 });
    }

    const session = await prisma.session.findFirst({
      where: { joinCode: code.toUpperCase(), status: { not: "archived" } },
      include: { _count: { select: { players: true } } },
    });

    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Returning player (e.g. tapped the invite link again): hand back the same
    // player instead of creating a duplicate.
    if (playerId && existingToken) {
      const existing = await prisma.sessionPlayer.findFirst({
        where: { id: playerId, sessionId: session.id, guestToken: existingToken },
      });
      if (existing) {
        return NextResponse.json({
          sessionId: session.id,
          playerId: existing.id,
          guestToken: existingToken,
          status: session.status,
          rejoined: true,
          next: nextRouteForPlayer({
            sessionId: session.id,
            status: session.status,
            isHost: existing.isHost,
            submitted: existing.submittedAt !== null,
            joinCode: session.joinCode,
          }),
        });
      }
      // Stale identity (e.g. removed by host): fall through to a normal join.
    }

    if (!playerName) {
      return NextResponse.json({ error: "Missing name" }, { status: 400 });
    }
    if (session.status !== "lobby" && session.status !== "ranking") {
      return NextResponse.json({ error: "Game has already started" }, { status: 400 });
    }
    if (session._count.players >= session.maxPlayers) {
      return NextResponse.json({ error: "Session is full" }, { status: 400 });
    }

    const guestToken = crypto.randomBytes(32).toString("hex");

    const player = await prisma.sessionPlayer.create({
      data: {
        sessionId: session.id,
        displayName: playerName,
        isHost: false,
        guestToken,
      },
    });

    return NextResponse.json({
      sessionId: session.id,
      playerId: player.id,
      guestToken,
      status: session.status,
      rejoined: false,
      next: nextRouteForPlayer({
        sessionId: session.id,
        status: session.status,
        isHost: false,
        submitted: false,
        joinCode: session.joinCode,
      }),
    });
  } catch (error) {
    console.error("Join session error:", error);
    return NextResponse.json({ error: "Failed to join session" }, { status: 500 });
  }
}
