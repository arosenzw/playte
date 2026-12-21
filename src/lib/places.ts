// Google Places API (New): the restaurant's website, for the menu import.
export async function getWebsiteUri(placeId: string): Promise<string | null> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_PLACES_API_KEY is not set");
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "websiteUri" },
  });
  if (!res.ok) throw new Error(`Places Details failed: ${res.status}`);
  const data = (await res.json()) as { websiteUri?: string };
  return data.websiteUri ?? null;
}
