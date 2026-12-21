// Menu freshness and what option 1 ("select from menu") will do.
// Pure; see "Menu freshness" and route 1 in docs/specs/dish-import.md.

export type MenuState = "none" | "fresh" | "expired";
export type MenuSource = "saved" | "website" | "past_dishes" | "unavailable";

export const MENU_FRESH_MONTHS = 6;
export const RULED_OUT_RETRY_DAYS = 30;
export const IMPORT_LOCK_MINUTES = 3;

/** Adds calendar months; a day that doesn't exist clamps to the month's last day (Aug 31 + 6 → Feb 28/29). */
export function addCalendarMonths(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(date.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(y, m, day, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds())
  );
}

export function menuExpiresAt(importedAt: Date): Date {
  return addCalendarMonths(importedAt, MENU_FRESH_MONTHS);
}

export function menuState(importedAt: Date | null, now: Date): MenuState {
  if (!importedAt) return "none";
  return now < menuExpiresAt(importedAt) ? "fresh" : "expired";
}

export type ImportStatus = "ok" | "no_website" | "not_found" | "failed" | "in_progress";

export interface RestaurantMenuInfo {
  externalPlaceId: string | null;
  websiteUrl: string | null;
  menuImportedAt: Date | null;
  menuImportStatus: ImportStatus | null;
  menuImportStartedAt: Date | null;
}

/** The website was checked recently and has no menu (or no website at all). */
export function isWebsiteRuledOut(r: RestaurantMenuInfo, now: Date): boolean {
  if (r.menuImportStatus !== "no_website" && r.menuImportStatus !== "not_found") return false;
  if (!r.menuImportStartedAt) return true;
  const ageMs = now.getTime() - r.menuImportStartedAt.getTime();
  return ageMs < RULED_OUT_RETRY_DAYS * 24 * 60 * 60 * 1000;
}

export function menuSource(
  r: RestaurantMenuInfo,
  opts: { now: Date; hasPastDishes: boolean; importEnabled: boolean }
): MenuSource {
  if (menuState(r.menuImportedAt, opts.now) === "fresh") return "saved";
  const canTryWebsite = opts.importEnabled && !!r.externalPlaceId && !isWebsiteRuledOut(r, opts.now);
  if (canTryWebsite) return "website";
  return opts.hasPastDishes ? "past_dishes" : "unavailable";
}

/** True when an import is running and hasn't gone stale (rule 18). */
export function isImportRunning(r: Pick<RestaurantMenuInfo, "menuImportStatus" | "menuImportStartedAt">, now: Date): boolean {
  if (r.menuImportStatus !== "in_progress" || !r.menuImportStartedAt) return false;
  return now.getTime() - r.menuImportStartedAt.getTime() < IMPORT_LOCK_MINUTES * 60 * 1000;
}
