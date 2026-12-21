"use client";

import { useState, useRef, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { loadStoredPlayer, saveStoredPlayer, clearStoredPlayer } from "@/lib/playerIdentity";

function JoinCodeForm() {
  const searchParams = useSearchParams();
  const prefill = searchParams.get("code") ?? "";
  const [code, setCode] = useState(prefill.toUpperCase());
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (prefill) {
      handleJoin();
    } else {
      inputRef.current?.focus();
    }
  }, []);

  function enterGame(joinCode: string, data: { sessionId: string; playerId: string; guestToken: string; next: string }) {
    sessionStorage.setItem("sessionId", data.sessionId);
    sessionStorage.setItem("joinCode", joinCode);
    sessionStorage.setItem("playerId", data.playerId);
    sessionStorage.setItem("guestToken", data.guestToken);
    sessionStorage.removeItem("pending_join_code");
    saveStoredPlayer(localStorage, joinCode, {
      sessionId: data.sessionId,
      playerId: data.playerId,
      guestToken: data.guestToken,
    });
    router.replace(data.next);
  }

  async function handleJoin() {
    // Ref guard: the auto-join effect and a button tap must never both create a player.
    if (!code.trim() || joiningRef.current) return;
    joiningRef.current = true;
    setError("");
    setJoining(true);

    const joinCode = code.trim().toUpperCase();

    try {
      // Already in this game from this browser (e.g. tapped the text link again)?
      // Rejoin as the same player instead of adding a new one.
      const stored = loadStoredPlayer(localStorage, joinCode);
      if (stored) {
        const res = await fetch("/api/session/join", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: joinCode, playerId: stored.playerId, guestToken: stored.guestToken }),
        });
        const data = await res.json();
        if (res.ok && data.rejoined) {
          enterGame(joinCode, data);
          return;
        }
        // Not recognised any more (e.g. removed by the host): forget it and join fresh.
        clearStoredPlayer(localStorage, joinCode);
        if (res.status === 404) {
          setError(data.error ?? "Something went wrong");
          joiningRef.current = false;
          setJoining(false);
          return;
        }
      }

      const playerName = sessionStorage.getItem("player_name");
      if (!playerName) {
        sessionStorage.setItem("pending_join_code", joinCode);
        router.push("/join/name");
        return;
      }

      const res = await fetch("/api/session/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: joinCode, playerName }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Something went wrong");
        joiningRef.current = false;
        setJoining(false);
        return;
      }

      enterGame(joinCode, data);
    } catch {
      setError("Something went wrong");
      joiningRef.current = false;
      setJoining(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") handleJoin();
  }

  const canJoin = code.trim().length > 0;

  return (
    <main className="min-h-dvh bg-[#FFF8E8] flex flex-col items-center px-6 pt-16 pb-10">
      <Image src="/logo.png" alt="playte" width={80} height={80} priority />

      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-sm gap-6">
        <h1 className="text-[#FE392D] text-3xl font-bold text-center">
          join a game
        </h1>

        <div className="w-full flex flex-col items-center gap-1">
          <input
            ref={inputRef}
            type="text"
            value={code}
            onChange={(e) => { setCode(e.target.value.toUpperCase()); setError(""); }}
            onKeyDown={handleKeyDown}
            placeholder="enter pin"
            maxLength={10}
            autoCapitalize="characters"
            className="w-full bg-[#FCCC75] text-[#6B7280] placeholder-[#C8A050] text-xl font-semibold text-center py-4 px-6 rounded-2xl outline-none tracking-widest uppercase"
          />
          {error && <p className="text-[#FE392D] text-sm">{error}</p>}
        </div>
      </div>

      <div className="w-full max-w-sm">
        <button
          onClick={handleJoin}
          disabled={!canJoin || joining}
          className={`w-full text-white text-2xl font-semibold py-5 rounded-full transition-colors ${
            canJoin ? "bg-[#FE392D]" : "bg-[#F88888]"
          }`}
        >
          {joining ? "joining..." : "join"}
        </button>
      </div>
    </main>
  );
}

export default function JoinCodePage() {
  return (
    <Suspense>
      <JoinCodeForm />
    </Suspense>
  );
}
