import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakePrisma } from "@/test/fakePrisma";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));
let enabled = true;
vi.mock("@/lib/menu/extract", () => ({ importEnabled: () => enabled }));
const { GET } = await import("./route");

const ok = { findFirst: async () => null };

afterEach(() => {
  enabled = true;
  vi.unstubAllEnvs();
});

describe("GET /api/menu/health", () => {
  it("is ready when both keys are set and the tables exist", async () => {
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "x");
    Object.assign(fake.prisma.menuItem, ok);
    Object.assign(fake.prisma.session, ok);
    Object.assign(fake.prisma.restaurant, ok);
    const body = await (await GET()).json();
    expect(body).toEqual({ ready: true, claudeKey: true, googlePlacesKey: true, databaseUpdated: true, problems: [] });
  });

  it("names what's missing, without revealing any key", async () => {
    enabled = false;
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "");
    Object.assign(fake.prisma.menuItem, { findFirst: async () => Promise.reject(new Error("relation does not exist")) });
    const body = await (await GET()).json();
    expect(body.ready).toBe(false);
    expect(body.problems).toHaveLength(3);
    expect(JSON.stringify(body)).not.toContain("sk-");
  });
});
