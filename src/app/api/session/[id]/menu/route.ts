import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";
import { importEnabled } from "@/lib/menu/extract";
import { menuSource } from "@/lib/menu/freshness";

const MAX_ITEMS = 500;

// GET: the restaurant's known menu items (picker + autocomplete) and what option 1 will do.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const session = await prisma.session.findUnique({ where: { id }, include: { restaurant: true } });
  if (!session) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const r = session.restaurant;

  const [items, pastCount] = await Promise.all([
    prisma.menuItem.findMany({
      where: { restaurantId: r.id },
      orderBy: [{ timesUsed: "desc" }, { name: "asc" }],
      take: MAX_ITEMS,
    }),
    prisma.menuItem.count({ where: { restaurantId: r.id, timesUsed: { gt: 0 } } }),
  ]);

  const enabled = importEnabled();
  return NextResponse.json({
    restaurantName: r.name,
    items: items.map((m) => ({
      id: m.id,
      name: m.name,
      category: m.category,
      timesUsed: m.timesUsed,
      onCurrentMenu: !!(r.menuImportedAt && m.lastSeenOnMenuAt && m.lastSeenOnMenuAt >= r.menuImportedAt),
    })),
    menuSource: menuSource(r, { now: new Date(), hasPastDishes: pastCount > 0, importEnabled: enabled }),
    importEnabled: enabled,
  });
}
