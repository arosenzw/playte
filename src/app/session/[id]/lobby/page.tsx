"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { QRCodeSVG } from "qrcode.react";
import { createClient } from "@/lib/supabase/client";

type LobbyPlayer = {
  id: string;
  displayName: string;
  isHost: boolean;
};

export default function LobbyPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [joinCode, setJoinCode] = useState<string | null>(searchParams.get("code"));
  const [players, setPlayers] = useState<LobbyPlayer[]>([]);
  const [starting, setStarting] = useState(false);
  const [confirming, setConfirming] = useState<LobbyPlayer | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState("");

  // At least the host is always in the game, even before the first fetch lands.
  const playerCount = Math.max(players.length, 1);

  const fetchPlayers = useCallback(() => {
    fetch(`/api/session/${id}/players`)
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.players)) setPlayers(data.players);
      })
      .catch(() => {});
  }, [id]);

  // Fetch join code once if it wasn't in the URL
  useEffect(() => {
    if (joinCode) return;
    fetch(`/api/session/${id}`)
      .then((r) => r.json())
      .then((data) => setJoinCode(data.joinCode));
  }, [id]);

  // Fetch players, then poll every 3s
  useEffect(() => {
    fetchPlayers();
    const interval = setInterval(fetchPlayers, 3000);
    return () => clearInterval(interval);
  }, [fetchPlayers]);

  // Realtime: refresh the list when someone joins or is removed
  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`lobby:${id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "session_players",
          filter: `session_id=eq.${id}`,
        },
        () => fetchPlayers()
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [id, fetchPlayers]);

  async function handleRemove(player: LobbyPlayer) {
    if (removing) return;
    setRemoving(true);
    setRemoveError("");
    try {
      const res = await fetch(`/api/session/${id}/players/${player.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId: sessionStorage.getItem("playerId"),
          guestToken: sessionStorage.getItem("guestToken"),
        }),
      });
      if (res.ok) {
        setPlayers((prev) => prev.filter((p) => p.id !== player.id));
        setConfirming(null);
      } else {
        const data = await res.json().catch(() => ({}));
        setRemoveError(data.error ?? "Couldn't remove player");
      }
    } catch {
      setRemoveError("Couldn't remove player");
    } finally {
      setRemoving(false);
      fetchPlayers();
    }
  }

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);

  async function handleStart() {
    if (playerCount < 2 || starting) return;
    setStarting(true);

    const res = await fetch(`/api/session/${id}/start`, { method: "POST" });
    if (res.ok) {
      router.push(`/session/${id}/rank`);
    } else {
      setStarting(false);
    }
  }

  const canStart = playerCount >= 2;

  async function handleShare() {
    const url = `${window.location.origin}/join/code?code=${joinCode}`;
    const text = `join my playte game! use code ${joinCode} or tap the link: ${url}`;
    if (navigator.share) {
      await navigator.share({ text });
    } else {
      await navigator.clipboard.writeText(url);
      alert("link copied!");
    }
  }

  return (
    <main className="fixed inset-0 bg-[#FFF8E8] flex flex-col items-center px-6 pt-8 pb-6">
      {/* Logo */}
      <Image src="/logo.png" alt="playte" width={56} height={56} priority className="shrink-0" />

      {/* Centered content */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 [@media(max-height:640px)]:gap-2 text-center w-full max-w-sm py-2">
        <h1 className="text-[#FE392D] text-3xl [@media(max-height:640px)]:text-2xl font-bold shrink-0">waiting room</h1>
        <div className="flex flex-col items-center gap-1 [@media(max-height:640px)]:gap-0 shrink-0">
          <span className="text-[#FE392D] text-6xl [@media(max-height:640px)]:text-4xl font-bold">{playerCount}</span>
          <span className="text-[#6B7280] italic text-sm">
            {playerCount === 1 ? "playter joined" : "playters joined"}
          </span>
        </div>

        {players.length > 0 && (
          <ul className={`w-full ${players.length > 2 ? "min-h-[5.75rem]" : ""} max-h-[30dvh] overflow-y-auto overscroll-contain flex flex-col gap-2`}>
            {players.map((p) => (
              <li
                key={p.id}
                className="shrink-0 flex items-center justify-between bg-white/60 rounded-2xl px-4 py-2"
              >
                <span className="text-[#374151] text-base truncate">
                  {p.displayName}
                  {p.isHost && <span className="text-[#9CA3AF] italic text-sm"> (host)</span>}
                </span>
                {!p.isHost && (
                  <button
                    onClick={() => { setRemoveError(""); setConfirming(p); }}
                    aria-label={`remove ${p.displayName}`}
                    className="text-[#9CA3AF] text-xl leading-none px-2 py-1"
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {/* PIN + invite — smaller, secondary */}
        {joinCode && (
          <div className="shrink-0 flex items-center gap-3 bg-white/60 rounded-2xl px-4 py-3 mt-2 [@media(max-height:640px)]:mt-0 [@media(max-height:640px)]:py-2">
            <QRCodeSVG
              value={`${typeof window !== "undefined" ? window.location.origin : ""}/join/code?code=${joinCode}`}
              size={56}
              fgColor="#FE392D"
              bgColor="transparent"
            />
            <div className="text-left">
              <p className="text-[#9CA3AF] text-xs italic">pin</p>
              <p className="text-[#FE392D] text-2xl font-bold tracking-wider">{joinCode}</p>
              <button
                onClick={handleShare}
                className="text-[#9CA3AF] text-xs underline mt-0.5"
              >
                invite via text
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Button pinned at bottom */}
      <div className="w-full max-w-sm flex flex-col items-center gap-2 shrink-0">
        <p className="text-[#6B7280] text-sm">
          {canStart ? "everyone in? let's go!" : "need at least 2 playters to start"}
        </p>
        <button
          onClick={handleStart}
          disabled={!canStart || starting}
          className={`w-full text-white text-xl font-semibold py-4 rounded-full transition-colors ${
            canStart ? "bg-[#FE392D]" : "bg-[#F88888]"
          }`}
        >
          {starting ? "starting..." : "let's playte"}
        </button>
      </div>

      {confirming && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center px-6 z-50"
          onClick={() => !removing && setConfirming(null)}
        >
          <div
            className="bg-[#FFF8E8] rounded-3xl p-6 w-full max-w-sm flex flex-col items-center gap-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[#374151] text-lg">
              remove <span className="font-semibold">{confirming.displayName}</span> from the game?
            </p>
            {removeError && <p className="text-[#FE392D] text-sm">{removeError}</p>}
            <div className="flex gap-3 w-full">
              <button
                onClick={() => setConfirming(null)}
                disabled={removing}
                className="flex-1 bg-white text-[#6B7280] font-semibold py-3 rounded-full"
              >
                cancel
              </button>
              <button
                onClick={() => handleRemove(confirming)}
                disabled={removing}
                className="flex-1 bg-[#FE392D] text-white font-semibold py-3 rounded-full"
              >
                {removing ? "removing..." : "remove"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
