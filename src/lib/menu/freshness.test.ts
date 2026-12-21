import { describe, expect, it } from "vitest";
import { addCalendarMonths, isImportRunning, menuSource, menuState, type RestaurantMenuInfo } from "./freshness";

const d = (s: string) => new Date(s);
const DAY = 24 * 60 * 60 * 1000;

describe("addCalendarMonths", () => {
  it("adds months, not days", () => {
    expect(addCalendarMonths(d("2026-01-15T12:00:00Z"), 6).toISOString()).toBe("2026-07-15T12:00:00.000Z");
  });
  it("clamps to the end of a shorter month", () => {
    expect(addCalendarMonths(d("2026-08-31T00:00:00Z"), 6).toISOString()).toBe("2027-02-28T00:00:00.000Z");
  });
  it("uses Feb 29 in a leap year", () => {
    expect(addCalendarMonths(d("2027-08-31T00:00:00Z"), 6).toISOString()).toBe("2028-02-29T00:00:00.000Z");
  });
});

describe("menuState", () => {
  const imported = d("2026-01-15T12:00:00Z");
  it("is none with no import", () => expect(menuState(null, d("2026-02-01Z"))).toBe("none"));
  it("is fresh the day before expiry", () =>
    expect(menuState(imported, d("2026-07-14T12:00:00Z"))).toBe("fresh"));
  it("is expired at expiry", () => expect(menuState(imported, d("2026-07-15T12:00:00Z"))).toBe("expired"));
  it("is expired after expiry", () => expect(menuState(imported, d("2026-07-16T12:00:00Z"))).toBe("expired"));
});

describe("menuSource", () => {
  const now = d("2026-06-01T00:00:00Z");
  const base: RestaurantMenuInfo = {
    externalPlaceId: "place_1",
    websiteUrl: null,
    menuImportedAt: null,
    menuImportStatus: null,
    menuImportStartedAt: null,
  };
  const opts = { now, hasPastDishes: false, importEnabled: true };

  it("saved menu under 6 months → saved", () => {
    expect(menuSource({ ...base, menuImportedAt: d("2026-03-01Z"), menuImportStatus: "ok" }, opts)).toBe("saved");
  });
  it("saved menu over 6 months → website", () => {
    expect(menuSource({ ...base, menuImportedAt: d("2025-11-01Z"), menuImportStatus: "ok" }, opts)).toBe("website");
  });
  it("never imported → website", () => expect(menuSource(base, opts)).toBe("website"));
  it("last attempt failed → website (try again)", () => {
    expect(menuSource({ ...base, menuImportStatus: "failed", menuImportStartedAt: now }, opts)).toBe("website");
  });
  it("not_found 29 days ago, past dishes → past_dishes", () => {
    const r = { ...base, menuImportStatus: "not_found" as const, menuImportStartedAt: new Date(now.getTime() - 29 * DAY) };
    expect(menuSource(r, { ...opts, hasPastDishes: true })).toBe("past_dishes");
  });
  it("not_found 29 days ago, no past dishes → unavailable", () => {
    const r = { ...base, menuImportStatus: "not_found" as const, menuImportStartedAt: new Date(now.getTime() - 29 * DAY) };
    expect(menuSource(r, opts)).toBe("unavailable");
  });
  it("not_found 31 days ago → website again", () => {
    const r = { ...base, menuImportStatus: "not_found" as const, menuImportStartedAt: new Date(now.getTime() - 31 * DAY) };
    expect(menuSource(r, opts)).toBe("website");
  });
  it("no_website recently → past dishes or unavailable", () => {
    const r = { ...base, websiteUrl: "", menuImportStatus: "no_website" as const, menuImportStartedAt: now };
    expect(menuSource(r, { ...opts, hasPastDishes: true })).toBe("past_dishes");
    expect(menuSource(r, opts)).toBe("unavailable");
  });
  it("restaurant entered by hand (no place id)", () => {
    expect(menuSource({ ...base, externalPlaceId: null }, opts)).toBe("unavailable");
    expect(menuSource({ ...base, externalPlaceId: null }, { ...opts, hasPastDishes: true })).toBe("past_dishes");
  });
  it("import disabled (no API key) and no saved menu", () => {
    expect(menuSource(base, { ...opts, importEnabled: false })).toBe("unavailable");
  });
});

describe("isImportRunning", () => {
  const now = d("2026-06-01T00:10:00Z");
  it("true when in progress under 3 minutes", () => {
    expect(isImportRunning({ menuImportStatus: "in_progress", menuImportStartedAt: d("2026-06-01T00:08:00Z") }, now)).toBe(true);
  });
  it("false when stale", () => {
    expect(isImportRunning({ menuImportStatus: "in_progress", menuImportStartedAt: d("2026-06-01T00:06:00Z") }, now)).toBe(false);
  });
  it("false when not in progress", () => {
    expect(isImportRunning({ menuImportStatus: "ok", menuImportStartedAt: now }, now)).toBe(false);
  });
});
