// Minimal in-memory stand-in for the Prisma client, covering only the calls the
// join, players, dishes and menu API routes make. Use with:
//   vi.mock("@/lib/prisma/client", () => ({ prisma: fake }))

type Row = Record<string, unknown>;

export type FakeSession = {
  id: string;
  joinCode: string;
  status: "lobby" | "ranking" | "results" | "archived";
  maxPlayers: number;
  hostPlayerId: string | null;
  restaurantId: string;
  menuScanCount: number;
  menuWebsiteCount: number;
};

export type FakeRestaurant = {
  id: string;
  name: string;
  externalPlaceId: string | null;
  websiteUrl: string | null;
  menuImportedAt: Date | null;
  menuImportStatus: "ok" | "no_website" | "not_found" | "failed" | "in_progress" | null;
  menuImportStartedAt: Date | null;
};

export type FakeMenuItem = {
  id: string;
  restaurantId: string;
  name: string;
  normalizedKey: string;
  category: string;
  source: string;
  timesUsed: number;
  lastSeenOnMenuAt: Date | null;
  createdAt: Date;
};

export type FakeDish = {
  id: string;
  sessionId: string;
  restaurantId: string;
  name: string;
  sortOrder: number;
  menuItemId: string | null;
  deletedAt: Date | null;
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

function matchValue(value: unknown, cond: unknown): boolean {
  if (cond !== null && typeof cond === "object" && !(cond instanceof Date)) {
    const c = cond as Row;
    if ("not" in c && value === c.not) return false;
    if ("in" in c && !(c.in as unknown[]).includes(value)) return false;
    if ("lt" in c && !(value != null && (value as number) < (c.lt as number))) return false;
    if ("gt" in c && !(value != null && (value as number) > (c.gt as number))) return false;
    if ("gte" in c && !(value != null && (value as number) >= (c.gte as number))) return false;
    if ("lte" in c && !(value != null && (value as number) <= (c.lte as number))) return false;
    return true;
  }
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  return value === cond;
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === "OR") return (cond as Row[]).some((w) => matches(row, w));
    if (key === "AND") return (cond as Row[]).every((w) => matches(row, w));
    return matchValue(row[key], cond);
  });
}

function applyData<T extends Row>(row: T, data: Row): T {
  for (const [k, v] of Object.entries(data)) {
    if (v !== null && typeof v === "object" && !(v instanceof Date) && "increment" in (v as Row)) {
      (row as Row)[k] = ((row[k] as number) ?? 0) + ((v as Row).increment as number);
    } else {
      (row as Row)[k] = v;
    }
  }
  return row;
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
    restaurants: [] as FakeRestaurant[],
    menuItems: [] as FakeMenuItem[],
    dishes: [] as FakeDish[],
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
      findUnique: async ({ where, include }: { where: Row; include?: Row }) => {
        const s = db.sessions.find((x) => matches(x, where));
        if (!s) return null;
        return include?.restaurant
          ? { ...s, restaurant: { ...db.restaurants.find((r) => r.id === s.restaurantId)! } }
          : { ...s };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = db.sessions.filter((x) => matches(x, where));
        rows.forEach((r) => applyData(r as unknown as Row, data));
        return { count: rows.length };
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
    restaurant: {
      findUnique: async ({ where }: { where: Row }) => {
        const r = db.restaurants.find((x) => matches(x, where));
        return r ? { ...r } : null;
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const r = db.restaurants.find((x) => matches(x, where));
        if (!r) throw new Error("Record to update not found");
        return { ...applyData(r, data) };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = db.restaurants.filter((x) => matches(x, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
    },
    menuItem: {
      findMany: async ({ where, take }: { where: Row; take?: number }) =>
        db.menuItems
          .filter((x) => matches(x, where))
          .sort((a, b) => b.timesUsed - a.timesUsed || a.name.localeCompare(b.name))
          .slice(0, take ?? Infinity)
          .map((m) => ({ ...m })),
      findFirst: async ({ where }: { where: Row }) => {
        const m = db.menuItems.find((x) => matches(x, where));
        return m ? { ...m } : null;
      },
      count: async ({ where }: { where: Row }) => db.menuItems.filter((x) => matches(x, where)).length,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { uq_menu_items_restaurant_key: { restaurantId: string; normalizedKey: string } };
        create: Partial<FakeMenuItem>;
        update: Row;
      }) => {
        const k = where.uq_menu_items_restaurant_key;
        const existing = db.menuItems.find(
          (m) => m.restaurantId === k.restaurantId && m.normalizedKey === k.normalizedKey
        );
        if (existing) return { ...applyData(existing, update) };
        const m: FakeMenuItem = {
          id: fakeUuid(),
          category: "other",
          timesUsed: 0,
          lastSeenOnMenuAt: null,
          createdAt: new Date(),
          name: "",
          normalizedKey: "",
          source: "manual",
          restaurantId: "",
          ...create,
        };
        applyData(m, {});
        db.menuItems.push(m);
        return { ...m };
      },
      update: async ({ where, data }: { where: Row; data: Row }) => {
        const m = db.menuItems.find((x) => matches(x, where));
        if (!m) throw new Error("Record to update not found");
        return { ...applyData(m, data) };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = db.menuItems.filter((x) => matches(x, where));
        rows.forEach((r) => applyData(r, data));
        return { count: rows.length };
      },
    },
    dish: {
      create: async ({ data }: { data: Partial<FakeDish> }) => {
        const d: FakeDish = {
          id: fakeUuid(),
          sortOrder: 0,
          menuItemId: null,
          deletedAt: null,
          sessionId: "",
          restaurantId: "",
          name: "",
          ...data,
        };
        db.dishes.push(d);
        return { ...d };
      },
      count: async ({ where }: { where: Row }) => db.dishes.filter((x) => matches(x, where)).length,
    },
    $transaction: async (arg: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) =>
      typeof arg === "function" ? arg(prisma) : Promise.all(arg),
  };

  // Helpers for arranging test data
  function addSession(overrides: Partial<FakeSession> = {}): FakeSession {
    const s: FakeSession = {
      id: fakeUuid(),
      joinCode: "ABC123",
      status: "lobby",
      maxPlayers: 20,
      hostPlayerId: null,
      menuScanCount: 0,
      menuWebsiteCount: 0,
      restaurantId: overrides.restaurantId ?? addRestaurant().id,
      ...overrides,
    };
    db.sessions.push(s);
    return s;
  }

  function addRestaurant(overrides: Partial<FakeRestaurant> = {}): FakeRestaurant {
    const r: FakeRestaurant = {
      id: fakeUuid(),
      name: "Thai Basil",
      externalPlaceId: "place_123",
      websiteUrl: null,
      menuImportedAt: null,
      menuImportStatus: null,
      menuImportStartedAt: null,
      ...overrides,
    };
    db.restaurants.push(r);
    return r;
  }

  function addMenuItem(restaurantId: string, overrides: Partial<FakeMenuItem> = {}): FakeMenuItem {
    const m: FakeMenuItem = {
      id: fakeUuid(),
      restaurantId,
      name: "Pad Thai",
      normalizedKey: "pad thai",
      category: "main",
      source: "website",
      timesUsed: 0,
      lastSeenOnMenuAt: null,
      createdAt: new Date(),
      ...overrides,
    };
    db.menuItems.push(m);
    return m;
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
    db.restaurants.length = 0;
    db.menuItems.length = 0;
    db.dishes.length = 0;
  }

  return { prisma, db, addSession, addPlayer, addRestaurant, addMenuItem, reset };
}

export function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
