import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma/client";
import { importEnabled } from "@/lib/menu/extract";

// GET: is dish import set up on this deployment? Open it in a browser to check without reading logs.
// Says only yes/no: never the keys themselves.
export async function GET() {
  const database = await Promise.all([
    prisma.menuItem.findFirst({ select: { id: true } }).then(() => true, () => false),
    prisma.session.findFirst({ select: { menuScanCount: true } }).then(() => true, () => false),
    prisma.restaurant.findFirst({ select: { menuImportedAt: true } }).then(() => true, () => false),
  ]).then((checks) => checks.every(Boolean));

  const checks = {
    claudeKey: importEnabled(),
    googlePlacesKey: !!process.env.GOOGLE_PLACES_API_KEY,
    databaseUpdated: database,
  };
  const problems = [
    !checks.claudeKey && "ANTHROPIC_API_KEY isn't set on this deployment (add it in Vercel, then redeploy)",
    !checks.googlePlacesKey && "GOOGLE_PLACES_API_KEY isn't set on this deployment",
    !checks.databaseUpdated && "the database doesn't have the dish import tables yet (run the migration SQL)",
  ].filter(Boolean);

  return NextResponse.json({ ready: problems.length === 0, ...checks, problems }, { headers: { "Cache-Control": "no-store" } });
}
