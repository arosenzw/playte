// Route 3 of docs/specs/dish-import.md: import a restaurant's menu from its website.
// The result is saved per restaurant, so later games there load it instantly.
import type { Restaurant } from "@prisma/client";
import { prisma } from "@/lib/prisma/client";
import { getWebsiteUri } from "@/lib/places";
import { extractFromWebsite } from "./extract";
import { IMPORT_LOCK_MINUTES, isImportRunning, isWebsiteRuledOut, menuState } from "./freshness";
import { runPipeline } from "./pipeline";
import { indexKnownItems, type ProcessedItem } from "./postprocess";
import { loadKnownItems, takeCall } from "./routeHelpers";
import type { Category, ImportEvent } from "./scanSchema";
import { createItemStreamer } from "./streamItems";

export interface WaitOptions {
  pollMs: number;
  maxWaitMs: number;
}
const DEFAULT_WAIT: WaitOptions = { pollMs: 2000, maxWaitMs: 120_000 };

type Emit = (e: ImportEvent) => void;

export async function runWebsiteImport(
  ctx: { sessionId: string; restaurant: Restaurant },
  emit: Emit,
  wait: WaitOptions = DEFAULT_WAIT
): Promise<void> {
  const r = ctx.restaurant;
  const now = new Date();

  // 1. A fresh saved menu: no Claude call.
  if (menuState(r.menuImportedAt, now) === "fresh") return sendSavedMenu(r.id, emit);
  if (isImportRunning(r, now)) return waitForOtherImport(r.id, emit, wait);
  // Checked recently and found nothing: don't pay to look again (the 30-day rule).
  if (isWebsiteRuledOut(r, now)) {
    emit({ type: "done", status: r.menuImportStatus as "no_website" | "not_found", kind: "none", cached: true });
    return;
  }

  // 2. Find the website (once per restaurant).
  let url = r.websiteUrl;
  if (url === null) {
    url = r.externalPlaceId ? ((await getWebsiteUri(r.externalPlaceId)) ?? "") : "";
    await prisma.restaurant.update({ where: { id: r.id }, data: { websiteUrl: url } });
  }
  if (!url) {
    await prisma.restaurant.update({
      where: { id: r.id },
      data: { menuImportStatus: "no_website", menuImportStartedAt: now },
    });
    emit({ type: "done", status: "no_website", kind: "none", cached: false });
    return;
  }

  if (!(await takeCall(ctx.sessionId, "website"))) {
    emit({ type: "error", code: "limit" });
    return;
  }

  // 3. One import per restaurant at a time (rule 18).
  const staleBefore = new Date(now.getTime() - IMPORT_LOCK_MINUTES * 60_000);
  const { count } = await prisma.restaurant.updateMany({
    where: {
      id: r.id,
      OR: [
        { menuImportStatus: null },
        { menuImportStatus: { not: "in_progress" } },
        { menuImportStartedAt: { lt: staleBefore } },
      ],
    },
    data: { menuImportStatus: "in_progress", menuImportStartedAt: now },
  });
  if (count === 0) return waitForOtherImport(r.id, emit, wait);

  emit({ type: "status", message: `opening ${hostOf(url)}…` });
  const known = await loadKnownItems(r.id);
  let result;
  try {
    result = await runPipeline({
      events: extractFromWebsite(url, r.name, known.map((k) => k.name)),
      streamer: createItemStreamer({ known: indexKnownItems(known), restaurantName: r.name }),
      emit,
      announceReading: true,
    });
  } catch (err) {
    await prisma.restaurant.update({ where: { id: r.id }, data: { menuImportStatus: "failed" } });
    throw err;
  }
  console.info(
    `menu website import: ${result.items.length} items, outcome ${result.outcome}, ` +
      `first item ${result.firstItemMs ?? "-"} ms, total ${result.totalMs} ms, tokens ${result.usage.input}/${result.usage.output}`
  );

  // 4. Save. A failed refresh keeps the old menu_imported_at, so the menu stays expired.
  if (result.outcome !== "ok") {
    await prisma.restaurant.update({ where: { id: r.id }, data: { menuImportStatus: "failed" } });
    emit({ type: "error", code: result.outcome });
    return;
  }
  if (result.items.length === 0) {
    await prisma.restaurant.update({ where: { id: r.id }, data: { menuImportStatus: "not_found" } });
    emit({ type: "done", status: "not_found", kind: "none", cached: false });
    return;
  }
  const savedAt = new Date();
  await saveMenu(r.id, result.items, savedAt);
  await prisma.restaurant.update({
    where: { id: r.id },
    data: { menuImportStatus: "ok", menuImportedAt: savedAt },
  });
  emit({ type: "done", status: "ok", kind: "menu", cached: false });
}

/** Saves every item; old items not on the new menu are kept (past games link to them). */
async function saveMenu(restaurantId: string, items: ProcessedItem[], seenAt: Date) {
  await prisma.$transaction(
    async (tx) => {
      for (const item of items) {
        await tx.menuItem.upsert({
          where: { uq_menu_items_restaurant_key: { restaurantId, normalizedKey: item.key } },
          create: {
            restaurantId,
            name: item.name,
            normalizedKey: item.key,
            category: item.category,
            source: "website",
            lastSeenOnMenuAt: seenAt,
          },
          update: { lastSeenOnMenuAt: seenAt },
        });
      }
    },
    { timeout: 30_000 }
  );
}

/** Sends the saved current menu as if it had just been read. */
async function sendSavedMenu(restaurantId: string, emit: Emit) {
  const r = await prisma.restaurant.findUnique({ where: { id: restaurantId } });
  const items = r?.menuImportedAt
    ? await prisma.menuItem.findMany({
        where: { restaurantId, lastSeenOnMenuAt: { gte: r.menuImportedAt } },
        orderBy: [{ timesUsed: "desc" }, { name: "asc" }],
        take: 500,
      })
    : [];
  emit({ type: "documents", kind: "menu", merchantName: null, merchantMismatch: false });
  for (const m of items) {
    emit({
      type: "item",
      item: { name: m.name, category: m.category as Category, menuItemId: m.id, preselected: false, sourceKind: "menu" },
    });
  }
  emit({ type: "done", status: "ok", kind: items.length ? "menu" : "none", cached: true });
}

/** Another game is importing this restaurant's menu: wait for it instead of paying twice. */
async function waitForOtherImport(restaurantId: string, emit: Emit, wait: WaitOptions) {
  emit({ type: "status", message: "reading the menu…" });
  const deadline = Date.now() + wait.maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, wait.pollMs));
    const r = await prisma.restaurant.findUnique({ where: { id: restaurantId } });
    if (!r) break;
    if (isImportRunning(r, new Date())) continue;
    if (menuState(r.menuImportedAt, new Date()) === "fresh") return sendSavedMenu(restaurantId, emit);
    if (r.menuImportStatus === "not_found" || r.menuImportStatus === "no_website") {
      emit({ type: "done", status: r.menuImportStatus, kind: "none", cached: false });
      return;
    }
    break;
  }
  emit({ type: "error", code: Date.now() >= deadline ? "timeout" : "failed" });
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "the website";
  }
}
