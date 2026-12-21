// Minimal in-memory stand-in for the Prisma client, covering only the calls the
// join and players API routes make. Use with:
//   vi.mock("@/lib/prisma/client", () => ({ prisma: fake }))

type Row = Record<string, unknown>;

export type FakeSession = {
  id: string;
  joinCode: string;
  status: "lobby" | "ranking" | "results" | "archived";
  maxPlayers: number;
  hostPlayerId: string | null;
};

export type FakePlayer = {
  id: string;
  sessionId: string;
  displayName: string;
  isHost: boolean;
  guestToken: string | null;
  joinedAt: Date;
  submittedAt: Date | null;
  userId: string | null;
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date) && "not" in cond) {
      return row[key] !== (cond as { not: unknown }).not;
    }
    return row[key] === cond;
  });
}

let idCounter = 0;
export function fakeUuid(): string {
  idCounter += 1;
  return `00000000-0000-4000-8000-${idCounter.toString().padStart(12, "0")}`;
}

export function createFakePrisma() {
  const db = {
    sessions: [] as FakeSession[],
    players: [] as FakePlayer[],
    rankings: [] as Row[],
    userSessionLinks: [] as Row[],
  };

  const prisma = {
    session: {
      findFirst: async ({ where, include }: { where: Row; include?: Row }) => {
        const s = db.sessions.find((x) => matches(x, where));
        if (!s) return null;
        return include?._count
          ? { ...s, _count: { players: db.players.filter((p) => p.sessionId === s.id).length } }
          : { ...s };
      },
      findUnique: async ({ where }: { where: Row }) => {
        const s = db.sessions.find((x) => matches(x, where));
        return s ? { ...s } : null;
      },
    },
    sessionPlayer: {
      findFirst: async ({ where }: { where: Row }) => {
        const p = db.players.find((x) => matches(x, where));
        return p ? { ...p } : null;
      },
      findMany: async ({ where }: { where: Row }) =>
        db.players
          .filter((x) => matches(x, where))
          .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime())
          .map((p) => ({ ...p, user: null })),
      create: async ({ data }: { data: Partial<FakePlayer> }) => {
        const p: FakePlayer = {
          id: fakeUuid(),
          joinedAt: new Date(),
          submittedAt: null,
          userId: null,
          guestToken: null,
          displayName: "",
          isHost: false,
          sessionId: "",
          ...data,
        };
        db.players.push(p);
        return { ...p };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const i = db.players.findIndex((p) => p.id === where.id);
        if (i < 0) throw new Error("Record to delete does not exist");
        return db.players.splice(i, 1)[0];
      },
    },
    ranking: {
      deleteMany: async ({ where }: { where: Row }) => {
        const before = db.rankings.length;
        db.rankings = db.rankings.filter((r) => !matches(r, where));
        return { count: before - db.rankings.length };
      },
    },
    userSessionLink: {
      deleteMany: async ({ where }: { where: Row }) => {
        const before = db.userSessionLinks.length;
        db.userSessionLinks = db.userSessionLinks.filter((r) => !matches(r, where));
        return { count: before - db.userSessionLinks.length };
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };

  // Helpers for arranging test data
  function addSession(overrides: Partial<FakeSession> = {}): FakeSession {
    const s: FakeSession = {
      id: fakeUuid(),
      joinCode: "ABC123",
      status: "lobby",
      maxPlayers: 20,
      hostPlayerId: null,
      ...overrides,
    };
    db.sessions.push(s);
    return s;
  }

  function addPlayer(sessionId: string, overrides: Partial<FakePlayer> = {}): FakePlayer {
    const p: FakePlayer = {
      id: fakeUuid(),
      sessionId,
      displayName: "Player",
      isHost: false,
      guestToken: `token-${idCounter}`,
      joinedAt: new Date(Date.now() + idCounter),
      submittedAt: null,
      userId: null,
      ...overrides,
    };
    db.players.push(p);
    return p;
  }

  function reset() {
    db.sessions.length = 0;
    db.players.length = 0;
    db.rankings = [];
    db.userSessionLinks = [];
  }

  return { prisma, db, addSession, addPlayer, reset };
}

export function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
