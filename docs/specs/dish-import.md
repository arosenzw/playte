# Spec: Dish Import (photo or website) with standardized dish names

Status: **planned, not built**.

## Overview

Today the host types every dish on **"what did you order?"** (`/create/dishes`). This feature adds two automated ways to fill that list. Typing stays as the backup.

1. **📷 snap the menu or receipt.** The host takes or picks 1–5 photos. Claude reads them and works out whether each is a **menu** or a **receipt**.
   - **Receipt:** the items the table ordered come back **already checked**.
   - **Menu:** every dish on the menu comes back **unchecked** with a search box, and the host checks what the table had.
2. **🌐 import menu from website.** Playte finds the restaurant's website through Google Places and has Claude find and read its menu page, PDF menus included. The host checks what the table had. The menu is saved for that restaurant, so every later game there loads it instantly and for free.
3. **⌨️ type it.** Same as today, but suggestions from the restaurant's known dishes appear as the host types.

After any import, the host can rename, remove, or add dishes before tapping **next**.

**Typical timing:** groups play after the savory courses, before dessert, and the receipt only comes after dessert. So the **menu photo or website** is the usual path. The receipt is for groups that play after the meal.

### Keeping it fast

Three things keep the wait short (details in "Speed" under Data Flow):
1. **The website menu starts loading early,** in the background, as soon as the host picks the restaurant. By the dishes step it's often ready.
2. **Dishes appear as they're read.** The review list fills in item by item instead of after one long spinner.
3. **Claude writes only what's needed:** name, category and a match. No original receipt text, descriptions or prices. Most of the wait is Claude writing, so less output means less waiting.

### Standardization (the goal)

Every dish is linked to a **menu item**: one canonical record per dish per restaurant, such as "Chicken Pad Thai" at Thai Basil. The same dish ordered in different games at the same restaurant points to the same menu item. That's what makes the PRD's future questions answerable ("average ranking for Dish Y across all sessions at Restaurant X", PRD §6.2). Names are kept consistent three ways:
- Claude is given the restaurant's existing menu items and told to reuse those names exactly.
- A deterministic normalization key catches leftover differences in case, accents, punctuation and quantity prefixes.
- Autocomplete steers typed dishes toward existing names.

---

## Research: why this approach

| Need | Options considered | Decision |
|---|---|---|
| Menu data | **Google Places API (New)** has no menu-items field, only dining flags (`servesDinner`, `menuForChildren`) and `websiteUri`. **Google Business Profile Food Menus** is for the restaurant owner only. **Uber Eats / DoorDash / Grubhub / Toast** are partner-gated. **Spoonacular / Nutritionix** cover mainly chains, and Spoonacular's terms restrict caching. **Yelp menus** have no official endpoint; only scrapers like SerpApi or Apify, which Yelp's terms don't allow. | No public menu API covers independent restaurants. Use the **restaurant's own website** (Places `websiteUri`, then Claude web fetch, which reads HTML and PDF) and **photos**, and build Playte's **own per-restaurant menu table** over time. |
| Receipt reading | **Textract AnalyzeExpense / Azure receipt model** (~1¢/page), **Veryfi** ($0.08/receipt, $500/mo minimum), **Mindee**, **Taggun**. All return raw line text like `CHKN PAD THAI`, so a second step is still needed to expand abbreviations, merge duplicates and match to known dishes. Known weakness: modifier lines attached to the wrong item. | **Claude vision with structured output** does reading, expanding abbreviations, sorting into categories, matching to known names and telling menus from receipts **in one call**. It also handles menus, which receipt OCR doesn't. One vendor, one prompt. |

**Model:** `claude-opus-5-5` (the current default). For cost control, run it at `output_config.effort: "low"`, since extraction is a simple task, and downscale images on the device. **Rough cost per call**, at $4 / $20 per million input / output tokens; check with `count_tokens` on real photos before launch:
- **Photo:** up to ~4,800 image tokens per photo. One receipt ≈ **2–4¢**. A 3-page menu ≈ **6–10¢**.
- **Website import:** roughly 10–40k tokens of fetched pages ≈ **5–20¢, once per restaurant**, then saved.

`claude-haiku-5-5` is ~40× cheaper. Switching to it is a product decision to make after measuring accuracy on real receipts and menus. It isn't the default.

Sources: [Google Place Data Fields (New)](https://developers.google.com/maps/documentation/places/web-service/data-fields), [Google Business Profile food menus](https://developers.google.com/my-business/content/update-food-menus), [Uber Eats menu API](https://developer.uber.com/docs/eats/references/api/v2/get-eats-stores-storeid-menu), [Tastewise menu API roundup](https://tastewise.io/blog/recipe-data-apis-menu), [Receipt OCR APIs compared (Eden AI)](https://www.edenai.co/post/top-10-ocr-receipt-parser-api), [Textract vs Azure receipts](https://receiptocr.ai/blog/azure-document-intelligence-vs-aws-textract), [AIMultiple receipt OCR benchmark](https://research.aimultiple.com/receipt-ocr), [Vision vs text parsing for invoices (arXiv 2509.04469)](https://arxiv.org/html/2509.04469v1), [SerpApi Yelp full menu](https://serpapi.com/yelp-place-full-menu).

---

## Data Flow

### Data model changes (one Prisma migration)

**New table `menu_items`:** the canonical dishes for each restaurant.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `restaurant_id` | uuid FK → restaurants | |
| `name` | varchar(150) | Canonical display name, Title Case: "Chicken Pad Thai" |
| `normalized_key` | varchar(150) | See Algorithm §1. **Unique with `restaurant_id`**. |
| `category` | enum `appetizer \| main \| side \| dessert \| drink \| other` | From Claude; `other` for typed dishes |
| `source` | enum `website \| photo_menu \| photo_receipt \| manual` | Where it was first seen |
| `times_used` | int, default 0 | Incremented each time a session dish links to it. Used for sorting. |
| `last_seen_on_menu_at` | timestamptz? | Set when a website or menu-photo import includes it |
| `created_at` | timestamptz | |

Index: `(restaurant_id, normalized_key)` unique; `(restaurant_id, times_used desc)`.

**`dishes`:** add `menu_item_id uuid? FK → menu_items`. It's nullable so existing rows keep working. Every new dish gets one.

**`restaurants`:** add
- `website_url varchar(500)?`: from Places `websiteUri`. `null` means not checked yet; `""` means checked and there's no website.
- `menu_imported_at timestamptz?`: the last successful website import. The saved menu is **fresh** for **6 calendar months** after this (`menu_imported_at + 6 months > now`). After that it's **expired** and must be refreshed from the website before the host can pick from it again (see "Menu freshness" below).
- `menu_import_status enum ok | no_website | not_found | failed | in_progress`, nullable.
- `menu_import_started_at timestamptz?`: when the current or last website import started. Used to stop two imports for the same restaurant running at once (rule 18).

Images are **never stored**. Receipts can show card digits, server names and totals.

### API routes

All write routes require the **host's** `playerId` and `guestToken`, and the session must be in `lobby` status. That's the same check as `POST /api/session/[id]/dishes` uses today.

**1. `GET /api/session/[id]/menu`.** Returns the restaurant's known menu items for the picker and for autocomplete.
```
→ { items: [{ id, name, category, timesUsed, onCurrentMenu: boolean }], hasWebsite: boolean | null,
    menuImportedAt: string | null, menuState: "none" | "fresh" | "expired",
    importInProgress: boolean, importEnabled: boolean }
```
Sorted by `times_used desc, name asc`. Capped at 500 items.

**2. `POST /api/session/[id]/menu/scan`.** Reads photos. The body is `multipart/form-data`: `playerId`, `guestToken`, and `images[]` (1–5 JPEG/PNG/WebP files, each ≤ 5 MB after resizing on the device).
1. Load the restaurant's existing `menu_items` names, up to 300 sorted by `times_used`.
2. Make **one streaming** Claude call (`client.messages.stream`) with all images plus the known names. Use `output_config.format` with the `ScanResult` JSON schema (below), `effort: "low"`, and server-side refusal `fallbacks` (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`). Pass the request's abort signal, so that if the host cancels, the Claude call stops and isn't billed further.
3. **Send items as they arrive** (Algorithm §6). As the JSON streams in, each finished element of `items` is checked against the item schema, run through post-processing §3 steps 1–4, and sent straight to the phone.
4. **Don't write anything to the DB yet.** Menu items are only saved when the host confirms the dishes (route 4). That way, junk from a bad photo never pollutes the restaurant's menu.
5. The response is **streamed** (`Content-Type: application/x-ndjson`), one JSON event per line. See "Streamed events" below.

**3. `POST /api/session/[id]/menu/website`.** Imports the menu from the website. Body: `{ playerId, guestToken, background?: boolean }`. It's called two ways:
- by the **background start** right after the restaurant is picked (`background: true`, "Speed" below), which ignores the response;
- by the **🌐 / 🔄 button**, which streams the response into the review sheet.

The response is **streamed** NDJSON, like the scan route.

1. If the saved menu is **fresh** (under 6 months old), send its current-menu items and `done` straight away (`cached: true`). **Claude isn't called.** If it's **expired**, or there is none, go on to step 2 and fetch the website again.
   - **An import already running** for this restaurant (rule 18): don't start a second one. If `background`, just reply `{ type: "done", status: "in_progress" }`. Otherwise wait for it, checking the restaurant row every 2 s for up to 120 s, then send its items as if cached.
   - With `background: true`, also skip restaurants marked `no_website` (ever) or `not_found` in the last 30 days, so a restaurant with no readable menu isn't retried every game. The button still lets the host retry `not_found`.
2. If `website_url` is `null`, call Places Details (New) `GET places/{externalPlaceId}` with field mask `websiteUri` and save the result. A restaurant entered by hand (no `externalPlaceId`) returns `{ status: "no_website" }`.
3. Mark the import as running (rule 18), then make a **streaming** Claude call with the `web_fetch_20260318` server tool (`max_uses: 6`). The website URL goes in the user message. The prompt says: find the food/drink menu (follow links on the site, including PDF menus) and extract every dish. Same `ScanResult` schema; `kind` will be `"menu"`.
   - While Claude is fetching pages, send `status` events from each `web_fetch` tool call: "opening thaibasil.com…", then "found the menu…" when a page or PDF has been read, then "reading dishes…" when the first item starts.
   - Send `item` events as items finish (Algorithm §6), as the scan route does.
   - **The import doesn't stop if the phone disconnects.** The Claude call isn't tied to the request's abort signal, and the route registers the import with Next.js `after()` so the server keeps running until the menu is saved. That's what lets the background start work while the host moves through the next screens.
4. Apply Algorithm §1–§3, then **save** every item to `menu_items` (`source: "website"`, `times_used` unchanged) and set `last_seen_on_menu_at = now` on each. Set `menu_imported_at = now` and `menu_import_status`. Unlike photos, this is saved straight away: it's the restaurant's own published menu, and saving it is the whole point of caching per restaurant.
   - On a **refresh**, items from the old menu that aren't on the new one are **not deleted**: past games' dishes link to them. They simply drop off the current menu (their `last_seen_on_menu_at` is now older than `menu_imported_at`).
   - If a refresh fails (`not_found` or `failed`), keep the old `menu_imported_at`, so the menu stays expired and the host can try again in a later game.
5. End the stream with `done` (`status: "ok"`, `cached: false`).
- If no menu was found: `menu_import_status = "not_found"`, and the stream ends with `{ type: "done", status: "not_found" }` and no items.

**Streamed events** (both routes; one JSON object per line):

| Event | When | Fields |
|---|---|---|
| `status` | Website route, while fetching | `message` |
| `documents` | Once the `documents` part of the output is complete, before any items | `kind` (`receipt`/`menu`/`mixed`), `merchantName`, `merchantMismatch` |
| `item` | Each time an item finishes | `item: { name, category, menuItemId, preselected, sourceKind }` |
| `reset` | If a fallback model takes over and starts its output again (rule 11) | none; the phone clears the items it received |
| `done` | At the end | `status` (`ok`/`not_found`/`no_website`/`in_progress`), `kind` (`none` if no items), `cached` |
| `error` | On failure | `code` (`failed`/`refusal`/`timeout`/`limit`). Items already sent stay on screen. |

**4. `POST /api/session/[id]/dishes`** (existing route, extended). The bulk body becomes:
```
{ playerId, guestToken, dishes: Array<string | { name: string, menuItemId?: string, category?: string, source?: "photo_menu" | "photo_receipt" | "website" | "manual" }> }
```
A plain string is still accepted, treated as `{ name, source: "manual" }`.

For each dish, in one transaction, link it to a menu item using Algorithm §4. Then:
- create the `dishes` row with that `menu_item_id`;
- `times_used += 1` on that menu item.

The single-dish add during ranking (the same route, non-array body) also links using Algorithm §4.

### Claude output schema (`ScanResult`, zod)

```ts
z.object({
  documents: z.array(z.object({
    kind: z.enum(["receipt", "menu", "other"]),
    merchantName: z.string().nullable(),   // as printed, if visible
  })),
  items: z.array(z.object({
    name: z.string(),                      // canonical: "Chicken Pad Thai"
    category: z.enum(["appetizer","main","side","dessert","drink","other"]),
    sourceKind: z.enum(["receipt", "menu"]),
    matchedKnownName: z.string().nullable() // exact string from the provided known list, or null
  })),
})
```

`documents` comes before `items` on purpose: the phone learns whether it's a receipt (so items arrive checked) before the first item. The schema has no field for the original printed text, descriptions or prices. Keeping the output short is the biggest single way to cut the wait (Speed, point 3).

### UI flow

`/create/dishes` (`src/app/create/dishes/page.tsx`):
1. When the page loads, call `GET /menu` to get the restaurant's known items for autocomplete, the website flag, and whether a background import is running. If one is (`importInProgress`), check `GET /menu` again every 3 s, for up to 2 minutes, until it finishes.
2. Tap **📷 snap menu or receipt** → native picker (`<input type="file" accept="image/*" multiple capture="environment">`) → resize on the device (Algorithm §5) → `POST /menu/scan` → the **review sheet** opens at the first event and fills in as items stream.
3. Tap **🌐 import menu from website** (or **🔄 refresh**) → `POST /menu/website` → a loading overlay shows the `status` messages → the **review sheet** opens at the first item and fills in as items stream.
4. In the review sheet, the host checks or unchecks items and can rename them. Tap **add N dishes** → the selected items are added to the page's dish list, without duplicates.
5. Dish chips are now editable: tap a chip to rename it inline. Renaming a chip clears its `menuItemId`, so it gets matched again when saved.
6. Tap **next** → `POST /dishes` with objects → lobby (unchanged).

### Speed

**Expected waits.** These are estimates for Opus 5.5 at `effort: "low"`, not measurements. Time them on real photos before launch.

| What | Until the first dish shows | Until finished |
|---|---|---|
| Receipt photo (5–15 items) | ~3–6 s | ~5–15 s |
| Menu photos (40–100 dishes) | ~3–8 s | ~15–40 s |
| Website, first import for a restaurant | ~15–40 s (opening pages) | ~30–90 s |
| Website, started in the background earlier | usually **already done** | instant |
| Saved menu (fresh) | instant | instant |

Most of the wait is Claude writing the list of dishes, so it grows with the number of dishes. Uploading adds 1–3 s on a weak signal, which is kept low by resizing photos on the phone first (§5).

**1. Background website import.** In `src/app/create/restaurant/page.tsx`, right after `POST /api/session` succeeds (so the host's `playerId` and `guestToken` are stored), if the restaurant has a Place ID, fire `POST /api/session/{id}/menu/website` with `background: true`. Don't wait for it or show anything. The host then goes through the pin step and reaches the dishes page, usually 10–30 s later.
- The server skips it straight away if the saved menu is fresh, or the restaurant is marked `no_website` (or `not_found` in the last 30 days).
- An expired menu is refreshed this way automatically, so the 6-month refresh usually happens without the host doing anything.
- The dishes page shows **⏳ getting {restaurant}'s menu…** (a disabled pill, in place of the 📋 button) while `importInProgress`. When it finishes, the pill becomes **📋 pick from {restaurant} menu ({N})**. If it fails, it becomes the 🌐 button so the host can retry. Meanwhile the host can type dishes or scan a photo.
- **Cost:** a new restaurant's menu is imported even if the host never uses it, about 5–20¢ once per restaurant. It's then reused by every game there for 6 months. It counts toward the 2 website calls per game (rule 9).

**2. Streaming.** See Algorithm §6 and the "Streamed events" table.

**3. Short output.** See the `ScanResult` notes. On top of that, the prompt tells Claude not to explain or comment, only to return the JSON.

### Menu freshness

`menuState` is worked out in `src/lib/menu/freshness.ts` (pure, tested):

| `menu_imported_at` | `menuState` |
|---|---|
| `null` | `none` |
| ≤ 6 calendar months ago | `fresh` |
| > 6 calendar months ago | `expired` |

"6 calendar months" means adding 6 to the month, not 180 days. If the target day doesn't exist, the menu expires at the end of that month. So an import on Jan 15 expires on Jul 15, and an import on Aug 31 expires on Feb 28 (Feb 29 in a leap year). `onCurrentMenu` is true when `last_seen_on_menu_at >= menu_imported_at`.

**What expiry affects:** only the **pick from menu** list. Autocomplete and name matching (Algorithm §2 and §4) still use **all** of the restaurant's menu items, old ones included. A dish that's been dropped from the menu still matches the same name in later games, which keeps names consistent.

---

## Algorithm

### §1 Normalization key (`normalizeDishKey(name)`, pure, `src/lib/menu/normalize.ts`)

Applied to every name before matching:
1. Unicode NFKD, then strip combining marks (accents).
2. Lowercase.
3. Replace `&` and `+` with ` and `.
4. Remove a leading quantity: `^\s*\d+\s*(x|×)?\s+`.
5. Replace every character that isn't a letter, number or space with a space.
6. Collapse whitespace and trim.

| Input | Key |
|---|---|
| `Crème Brûlée` | `creme brulee` |
| `2x Pad Thai` | `pad thai` |
| `2 × Pad Thai` | `pad thai` |
| `Mac & Cheese` | `mac and cheese` |
| `General Tso's Chicken` | `general tso s chicken` |
| `  PAD   THAI ` | `pad thai` |
| `7 Layer Dip` (typed or menu) | `7 layer dip`: no `x`, so the number is part of the name |
| `2 PAD THAI` (receipt line) | `pad thai`: on a receipt, a bare leading number is a quantity |

> Rule 4 needs care: "7 Layer Dip" and "3 Cheese Pizza" are dish names, not quantities. Strip the leading number only if it's followed by `x` or `×` ("2x", "2 x", "2×"), **or** if the item came from a **receipt** (`sourceKind === "receipt"`, where a leading number is almost always a quantity). Typed and menu names keep a bare leading number. `normalizeDishKey(name, { isReceiptLine })` takes that flag.

The key is **not** fuzzy beyond these rules. Meaning-level matching ("Chkn Pad Thai" → "Chicken Pad Thai") is Claude's job (§2).

### §2 Claude extraction rules (written into the prompt)

**For each image:**
- Decide whether it's a `receipt` (an itemized bill or ticket), a `menu`, or `other`.

**Receipt lines:**
- **Include** every food or drink item, bread service included. Drinks and desserts are kept (the current page tells hosts to include them).
- **Exclude** tax, tip, gratuity, service charge, fees, corkage, discounts or comps, voided lines ("VOID"), subtotals and totals, and payment lines.
- **Drop modifier lines** (indented or prefixed lines like "- no onion", "add egg", "extra spicy"). They don't become items and don't change the parent's name.
- **Quantities:** "2x Pad Thai" gives **one** item.
- **Expand abbreviations** into a natural dish name: `CHKN PD THAI` → "Chicken Pad Thai".

**Menu pages:**
- Extract every orderable dish and drink.
- Leave out section headers, descriptions, prices, add-on lists ("add chicken +$4"), and "market price" notes.
- If a dish has sizes or variants ("Wings 6pc / 12pc"), return one item ("Wings").

**Names:**
- Title Case. Keep the restaurant's proper names ("The Godfather Burger").
- At most 150 characters, with no price.
- **Known names:** if an item is the same dish as one of the provided known names, set `matchedKnownName` to that exact string and set `name` to it too. Otherwise leave it `null`.
- Never invent items that aren't visible.

### §3 Post-processing (server, pure, `src/lib/menu/postprocess.ts`)

Given `ScanResult` and the restaurant's known items:
1. Drop items whose `name` is empty after trimming, or is longer than 150 characters (truncate to 150 at a word boundary).
2. **Link to known items.** Find a known item that matches `matchedKnownName` exactly, or whose `normalizeDishKey(name)` equals the item's key. If found, set `menuItemId` and use the known item's `name`.
3. **Merge duplicates within one response.** Items with the same key become one; the first one wins. Receipt beats menu when both have it, so it stays preselected.
4. `preselected = sourceKind === "receipt"`.
5. Set the overall `kind` from the documents: all receipt → `receipt`, all menu → `menu`, both → `mixed`, no items → `none`.
6. `merchantMismatch`: true when any document's `merchantName` is non-null and **none** of the significant words (≥ 3 letters, not "the", "restaurant", "cafe", "grill", "kitchen", "bar") in `normalizeDishKey(merchantName)` appear in `normalizeDishKey(restaurant.name)`, and the reverse is also true. Example: "THAI BASIL LLC" vs "Thai Basil" → shared word "basil" (and "thai") → no mismatch. "JOE'S PIZZA" vs "Thai Basil" → mismatch.
7. Order: grouped by category in a fixed order (appetizer, main, side, dessert, drink, other). Within a group, items stay in the order they arrived. Nothing is re-sorted when the stream ends, so rows never jump while the host is checking them.

**Worked example.** Receipt lines `2x CHKN PD THAI`, `  - no onion`, `THAI ICED TEA`, `SPRING RL`, `TAX 3.20`, `TIP 12.00`. The restaurant already knows "Chicken Pad Thai" and "Spring Rolls".

→ Claude returns 3 items:

| Receipt line (not part of the output) | `name` | `matchedKnownName` |
|---|---|---|
| `2x CHKN PD THAI` | Chicken Pad Thai | "Chicken Pad Thai" |
| `THAI ICED TEA` | Thai Iced Tea | null |
| `SPRING RL` | Spring Rolls | "Spring Rolls" |

→ After post-processing: 3 items, all preselected. Two are linked to existing menu items. "Thai Iced Tea" has `menuItemId: null` and becomes a new menu item when the host saves.

### §4 Linking a confirmed dish to a menu item (on save)

For each dish:
1. If `menuItemId` is given and belongs to this restaurant → use it.
2. Otherwise, `key = normalizeDishKey(name, { isReceiptLine: source === "photo_receipt" })`. If a menu item for this restaurant has that key → use it, keeping that item's canonical `name` on the dish.
3. Otherwise → create a menu item (`name` as entered, `category` given or `other`, `source` given or `manual`).
4. The dish row's `name` = the menu item's canonical `name`, so the group always sees the standardized name.

Concurrency: two games at the same restaurant can save the same new dish at the same moment. Use `upsert` on `(restaurant_id, normalized_key)`.

### §5 Resizing on the device (`src/lib/menu/resizeImage.ts`)

- Decode the file onto a `<canvas>`. iOS Safari decodes HEIC, so drawing to canvas also converts it.
- Scale so the long edge is **≤ 2576 px** (Claude's high-res limit); never scale up.
- Export JPEG at quality 0.85.
- Reject a file that's still over 5 MB.

This cuts upload size on restaurant cellular (the PRD targets 3G) and caps image tokens at about 4,800 per photo.

### §6 Sending items as they stream (`src/lib/menu/streamItems.ts`, pure)

`createItemStreamer()` takes text chunks from the Claude stream and returns the newly **finished** items each time.

1. Add the chunk to a buffer, then parse the buffer with a tolerant partial-JSON parser (for example the `partial-json` npm package; check it before adopting).
2. `documents` counts as finished once `items` has begun. Return it once.
3. The element at `items[i]` counts as finished once `items[i+1]` exists, or the stream has ended. A half-written element is never sent: it could hold a cut-off name such as "Chicken Pad Th".
4. Check each finished element against the item zod schema. Skip one that fails rather than stopping the stream.
5. Keep a set of the keys already sent. An item whose key was already sent is skipped (duplicate merging, §3 step 3, done incrementally). The one exception: a receipt item that arrives after the same dish from a menu is sent again with `preselected: true`, and the phone updates that row.
6. When the stream ends, check the **whole** final output against `ScanResult`. If it fails, send `error: failed`. Items already sent stay.

Example. The chunks `{"documents":[{"kind":"receipt","merchantName":"THAI BASIL"}],"items":[{"name":"Chicken Pad Th` → `ai","category":"main",…},{"na` → `me":"Thai Iced Tea",…}]}` give:
- chunk 1: `documents` only;
- chunk 2: Chicken Pad Thai (because `items[1]` has begun);
- end of stream: Thai Iced Tea.

---

## UI Requirements

### Dish page (`/create/dishes`), top to bottom

1. Logo, then the title **"what did you order?"** (unchanged). The subtitle "don't forget to include bread, beverages, and desserts" is unchanged.
2. **Import row:** two equal-width pill buttons side by side, styled `bg-white/60 rounded-2xl`:
   - **📷 snap menu or receipt**: always shown.
   - **🌐 import menu from website**: shown when `hasWebsite !== false`. Hidden for restaurants entered by hand and for restaurants already known to have no website.
   - A third, full-width button above the row, depending on `menuState`:
     - `fresh`: **📋 pick from {restaurant} menu ({N})**. It opens the review sheet with the current-menu items straight away, with no Claude call. The 🌐 button is hidden, since the saved menu is up to date.
     - `expired`: **🔄 refresh {restaurant} menu**, with the small note "last updated {Month YYYY}". It calls `POST /menu/website`, which fetches the site again. The expired menu can't be picked from until it's refreshed.
     - `none`, with ≥ 5 dishes from past games: **📋 pick from dishes ordered here before ({N})**. These come from games, not a published menu, so they don't expire.
3. A small divider: **"or type it"**.
4. Text input (unchanged style) with an **autocomplete dropdown**:
   - Up to 5 known items whose key contains the typed key. Items whose key *starts with* the typed key come first, then by `times_used`.
   - Tapping a suggestion adds the dish with its `menuItemId`.
   - Pressing enter or "+" adds the typed text as is.
5. Dish chips (unchanged look). **New:** tap a chip's text to edit it inline; × still removes it.
6. **next** button (unchanged; minimum 3 dishes, maximum 20).

### Loading states

- **Photo scan:** a full-screen overlay with the photo thumbnails and the text "reading your photo…" plus animated dots, **only until the first event** (about 3–8 s). Then the review sheet opens and fills in as dishes arrive. Time out at 60 s.
- **Website import (button):** the same overlay, showing the latest `status` message ("opening thaibasil.com…", "found the menu…", "reading dishes…"). After 15 s, add the line "menus can take up to a minute". The sheet opens at the first item. Time out at 120 s.
- **Website import (background):** no overlay. The ⏳ pill on the dishes page (Speed, point 1).
- **While a list is still streaming,** the sheet shows a last row "still reading…" with animated dots. The host can already check, uncheck and rename rows. The **add** button reads "reading…" and is disabled until `done`, so receipt items still on their way aren't missed.
- Both overlays, and the sheet while streaming, have a **cancel** button. For a photo it stops the Claude call. For the website it only closes the sheet: the import carries on in the background and is saved for next time.

### Review sheet (bottom sheet, up to 85% of screen height, scrolls inside)

- **Header** depends on `kind`:
  - `receipt`: "we found {N} dishes on your receipt".
  - `menu` or `website`: "check what your table ordered".
  - `mixed`: "we found {N} dishes".
- **Search box:** shown when there are more than 12 items. It filters by key, matching anywhere in the name.
- Items are **grouped by category** with small headers ("appetizers", "mains", …). Each row has a checkbox, the name, and a ✎ edit button that edits the name inline. New rows slide in at the end of their category group (§3 step 7). A group header appears when its first item arrives.
- `preselected` items start checked.
- Items already in the page's dish list (same key) are shown checked, greyed out and locked, labeled "added".
- **Warning banner** when `merchantMismatch`: "this receipt looks like it's from {merchantName}, not {restaurant}". The items still show.
- **Footer** button: **add {N} dishes**.
  - Disabled at N = 0.
  - If N would push the total over 20, the button reads "max 20 dishes — uncheck {k}" and is disabled.
- **Secondary footer link:** "add another photo" (scan only). It appends the new results to the sheet, de-duplicated by key.
- **Closing** (✕, or tapping the backdrop) adds nothing.

### Empty and error states, shown in the review sheet or as a toast on the page

| Case | Message | Next step offered |
|---|---|---|
| `kind: "none"` (no food found, e.g. a blurry or unrelated photo) | "we couldn't read any dishes from that photo" | **try another photo** / **type them instead** |
| Website: `no_website` | "{restaurant} doesn't list a website" | Hide the 🌐 button from then on and show the photo option |
| Website: `not_found` | "we couldn't find a menu on {restaurant}'s website" | **snap the menu instead** |
| Website or scan: `failed` (timeout, refusal, 5xx) | "something went wrong reading the menu" | **try again** / **type them instead** |
| Usage limit hit (rule 9) | "that's a lot of scans! type the rest in" | Hide both import buttons for this game |

---

## Edge Cases & Rules

1. Typing always works. No import failure blocks the host from typing dishes and tapping **next**.
2. Only the host can import, and only while the session is in `lobby`. Guests and the ranking phase are out of scope.
3. Photos are never saved: not to the DB, the disk or the logs. Only the extracted names are kept. Log the item count, token usage and timings (time to first item, total time), never the image.
4. Photo results are **not** saved to `menu_items` until the host taps **next** (§4). Website imports are saved straight away (route 3, step 4).
5. A website import is reused for **6 calendar months** per restaurant. During that time, later games show **📋 pick from menu** and don't call Claude. After 6 months the menu is expired: it must be refreshed from the website before it can be picked from (see "Menu freshness").
6. Quantities collapse to one dish, modifiers are dropped, and tax, tip, fees, discounts, voids and totals are excluded (§2).
7. Duplicates are removed by normalization key: within one import, across several photos, and against dishes already in the list.
8. The 20-dish maximum and 3-dish minimum are unchanged. The review sheet won't let the total exceed 20.
9. **Cost guard:** at most **6 scan calls** and **2 website calls** per session. When over the limit, return `429` with `{ error: "limit" }`. Also cap at 5 images per scan call and 5 MB per image after resizing (`413` if exceeded).
10. **Prompt injection:** text on a website or in a photo is data. The prompt says so, and the output can only be the `ScanResult` schema. Names over 150 characters or containing URLs are dropped. The host reviews everything before it's saved.
11. **Refusals:** check `stop_reason`. If it's `refusal` even after the fallback, send `error: refusal`. Before building, check in the Claude API docs on refusals and fallbacks how a fallback that takes over mid-stream shows up in the stream. If the fallback model starts its output again from the beginning, send `reset` and parse the new output from scratch.
12. A restaurant entered by hand (no Place ID) still has a `restaurants` row, so photos and standardization work for it. Only the website import is unavailable.
13. Renaming a chip after import clears its `menuItemId`; it's matched again on save (§4 step 2).
14. Existing dishes (before this feature) keep `menu_item_id = NULL`. An optional backfill script, `scripts/backfill-menu-items.ts`, links them by key. It's useful for analytics but not required for launch.
15. `ANTHROPIC_API_KEY` must be set. If it's missing, `GET /menu` returns `importEnabled: false`, and both import buttons are hidden. The page then works exactly as it does today.
16. The receipt's restaurant doesn't match (rule `merchantMismatch`): warn but don't block. People sometimes mistype the restaurant name.
17. Menu items carry no prices. Prices and descriptions are dropped.
18. **One website import per restaurant at a time.** Start an import by setting `menu_import_status = in_progress` and `menu_import_started_at = now` with a conditional update: `updateMany` where the status isn't `in_progress`, or it started more than 3 minutes ago. If no row is updated, another import is already running (route 3, step 1). An import stuck in `in_progress` for more than 3 minutes is treated as failed.
19. Timings are logged per call (time to first item, total), so the estimates in "Speed" can be replaced with real numbers after launch.

---

## Files to Create or Modify

| File | New/Modified | Role |
|---|---|---|
| `prisma/schema.prisma` | Modified | `MenuItem` model, the `MenuItemCategory`, `MenuItemSource` and `MenuImportStatus` enums, `Dish.menuItemId`, and the `Restaurant` website and import fields |
| `prisma/migrations/<ts>_dish_import/migration.sql` | New | The migration for the changes above |
| `src/lib/menu/normalize.ts` | New | `normalizeDishKey()` (§1) |
| `src/lib/menu/normalize.test.ts` | New | Every example in §1, including the "7 Layer Dip" case and the receipt-quantity case |
| `src/lib/menu/freshness.ts` | New | `menuState()` and the expiry date: 6 calendar months, with end-of-month handling |
| `src/lib/menu/freshness.test.ts` | New | `null` → none; 1 day before / on / after expiry; Aug 31 → Feb 28 and leap-year Feb 29 |
| `src/lib/menu/postprocess.ts` | New | §3: link, merge duplicates, preselect, merchant mismatch, sort (pure) |
| `src/lib/menu/postprocess.test.ts` | New | The worked example, mixed menu+receipt, merging across photos, merchant mismatch true/false, the 150-character cap |
| `src/lib/menu/extract.ts` | New | The Claude calls: `extractFromImages(images, knownNames)` and `extractFromWebsite(url, knownNames)`. Holds the `ScanResult` zod schema, the prompt, `fallbacks` and refusal handling. |
| `src/lib/menu/linkMenuItems.ts` | New | §4: upsert and link inside a Prisma transaction |
| `src/lib/menu/streamItems.ts` | New | §6: turn streamed chunks into finished items (pure) |
| `src/lib/menu/streamItems.test.ts` | New | Chunks split mid-name, items sent once and in order, a bad item skipped, a duplicate key skipped, a receipt item upgrading an earlier menu row, final validation failing |
| `src/lib/menu/websiteImport.ts` | New | Website import job: the in-progress lock, Places lookup, the streaming Claude call, saving, `after()` |
| `src/lib/menu/resizeImage.ts` | New | §5: resizing on the device (browser only) |
| `src/lib/places.ts` | New | `getWebsiteUri(placeId)`: Places Details (New) with field mask `websiteUri` |
| `src/app/api/session/[id]/menu/route.ts` | New | `GET` known items and flags |
| `src/app/api/session/[id]/menu/scan/route.ts` | New | `POST` photos → streamed items (`maxDuration = 60`) |
| `src/app/api/session/[id]/menu/website/route.ts` | New | `POST` website import, streamed, saved per restaurant (`maxDuration = 120`) |
| `src/app/create/restaurant/page.tsx` | Modified | Fire the background website import after the session is created |
| `src/app/api/session/[id]/menu/*.test.ts` | New | Route tests using `src/test/fakePrisma.ts` with `extract.ts` mocked: host-only, lobby-only, limits, fresh menu served from the DB without calling Claude, expired menu fetched again, failed refresh keeps the menu expired, no-website path, background start skipped when fresh or `no_website`, a second start while one is running doesn't call Claude again |
| `src/app/api/session/[id]/dishes/route.ts` | Modified | Accept dish objects and link each one with `linkMenuItems` (bulk and ranking-phase single add) |
| `src/test/fakePrisma.ts` | Modified | Add `menuItem` and `restaurant` methods the new routes use |
| `src/app/create/dishes/page.tsx` | Modified | Import buttons, overlays, autocomplete, editable chips, sending objects |
| `src/components/ui/DishReviewSheet.tsx` | New | Review sheet (checklist, search, categories, inline rename, limits) |
| `src/components/ui/ImportOverlay.tsx` | New | Loading overlay with cancel and status messages |
| `src/lib/menu/readItemStream.ts` | New | Phone side: read the NDJSON events from `fetch` and pass them to the sheet |
| `package.json` | Modified | Add `@anthropic-ai/sdk`, `zod`, and a partial-JSON parser (§6) |
| `.env.example` | Modified | `ANTHROPIC_API_KEY`, `GOOGLE_PLACES_API_KEY` (already used, never listed) |
| `CLAUDE.md` | Modified | New routes, `menu_items` table, the env var, standardization notes |
| `scripts/backfill-menu-items.ts` | New (optional) | Link existing dishes to menu items by key |

---

## Out of Scope

- Guests adding dishes by import; any import during the ranking phase. Typing a dish during ranking does get standardized (§4).
- Prices, item descriptions, nutrition, and splitting the bill.
- Scraped third-party menus (Yelp via SerpApi or Apify) and partner menu APIs (Uber Eats, DoorDash, Toast, Google Business Profile).
- Restaurants correcting or claiming their menu; admin tools to merge duplicate menu items.
- Cross-restaurant dish matching (e.g. "Pad Thai" at two different restaurants as one dish). Menu items are per restaurant.
- Showing analytics built on `menu_items` (dish leaderboards, taste profiles). This spec only makes them possible.
- Switching to a cheaper model (Haiku 5.5). That needs an accuracy eval on real menu and receipt photos first.
