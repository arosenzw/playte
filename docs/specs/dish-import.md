# Spec: Dish Import (photo or website) with standardized dish names

Status: **built** (needs `ANTHROPIC_API_KEY` in production; the time estimates in "Speed" haven't been measured yet). Not built: the optional backfill script (rule 14).

## Overview

Today the host types every dish on **"what did you order?"** (`/create/dishes`). With this feature the host sees **exactly three options**:

1. **📋 select from {restaurant} menu.** A list of the restaurant's dishes opens, and the host checks what the table had. Behind the scenes:
   - If Playte already has an up-to-date saved menu for this restaurant, the list opens instantly and nothing is paid for.
   - If not, Playte finds the restaurant's website through Google Places and has Claude read its menu, PDF menus included. The result is saved, so later games there load it instantly.

   The host never sees where the list came from or how old it is.
2. **📷 upload photos of menu or receipt.** The host adds **all the pages at once**, up to 10 photos, picked together from the photo library or taken one after another with the camera. Nothing is read until they tap **read menu**. Then Claude reads every photo in **one go** and works out whether each is a **menu** or a **receipt**.
   - **Receipt:** the items the table ordered come back **already checked**.
   - **Menu:** every dish on the menu comes back **unchecked** with a search box, and the host checks what the table had.
3. **⌨️ enter manually.** Opens its own page with the text input, suggestions from the restaurant's known dishes as the host types, and a roomy list of the dishes added so far.

Whichever option the host uses, they land on **"review your dishes"**: the same page, now showing the dish list. There they can rename or remove dishes, or type more, before tapping **next**. Menu and photos are **not offered again** once dishes have been added; more dishes can only be typed.

**Typical timing:** groups play after the savory courses, before dessert, and the receipt only comes after dessert. So the **menu photo or website** is the usual path. The receipt is for groups that play after the meal.

### Keeping it fast

Two things keep the wait short, at no extra cost (details in "Speed" under Data Flow):
1. **Dishes appear as they're read.** The review list fills in item by item instead of after one long spinner.
2. **Claude writes only what's needed:** name, category and a match. No original receipt text, descriptions or prices. Most of the wait is Claude writing, so less output means less waiting.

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
- **Photos:** up to ~4,800 image tokens per photo. One receipt ≈ **2–4¢**. A 3-page menu ≈ **6–10¢**. A full 10-photo upload ≈ **20–30¢**. Sending all the pages in one call costs the same as sending them one by one, but the instructions and known-dish list are sent once instead of per photo, and dishes repeated on several pages are merged in one pass.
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
→ { items: [{ id, name, category, timesUsed, onCurrentMenu: boolean }],
    menuSource: "saved" | "website" | "past_dishes" | "unavailable",
    importEnabled: boolean }
```
Sorted by `times_used desc, name asc`. Capped at 500 items.

`menuSource` tells the page what option 1 will do. The page never shows it; it's worked out on the server (`src/lib/menu/freshness.ts`):

| Restaurant state | `menuSource` | What tapping option 1 does |
|---|---|---|
| Saved website menu, under 6 months old | `saved` | Opens the saved menu instantly (no Claude call) |
| No saved menu, or it's over 6 months old, and the website hasn't been ruled out | `website` | Calls route 3, which reads the website and streams the menu |
| Website ruled out (none, or no menu found) in the last 30 days, but there are dishes from past games here | `past_dishes` | Opens those dishes instantly |
| Website ruled out, no past dishes; or a restaurant entered by hand with no past dishes; or `ANTHROPIC_API_KEY` unset with no saved menu | `unavailable` | The option is shown greyed out with "no online menu for this restaurant" (see UI) |

"Ruled out" means `menu_import_status` is `no_website` or `not_found` and the last attempt was under 30 days ago. After 30 days the website is tried again, in case the restaurant has since added one.

**2. `POST /api/session/[id]/menu/scan`.** Reads photos. The body is `multipart/form-data`: `playerId`, `guestToken`, and `images[]` (1–10 JPEG files, resized on the device, each ≤ 5 MB, ≤ 25 MB in total). **All of the host's photos arrive in this one request**, so they're read together in one Claude call.
1. Load the restaurant's existing `menu_items` names, up to 300 sorted by `times_used`.
2. Make **one streaming** Claude call (`client.messages.stream`) with all images plus the known names. Use `output_config.format` with the `ScanResult` JSON schema (below), `effort: "low"`, and server-side refusal `fallbacks` (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`). Pass the request's abort signal, so that if the host cancels, the Claude call stops and isn't billed further.
3. **Send items as they arrive** (Algorithm §6). As the JSON streams in, each finished element of `items` is checked against the item schema, run through post-processing §3 steps 1–4, and sent straight to the phone.
4. **Don't write anything to the DB yet.** Menu items are only saved when the host confirms the dishes (route 4). That way, junk from a bad photo never pollutes the restaurant's menu.
5. The response is **streamed** (`Content-Type: application/x-ndjson`), one JSON event per line. See "Streamed events" below.

**3. `POST /api/session/[id]/menu/website`.** Imports the menu from the website. It only runs when the host taps **option 1** and `menuSource` is `website`; nothing starts it automatically. Body: `{ playerId, guestToken }`. The response is **streamed** NDJSON, like the scan route.

1. If the saved menu is **fresh** (under 6 months old), send its current-menu items and `done` straight away (`cached: true`). **Claude isn't called.** If it's **expired**, or there is none, go on to step 2 and fetch the website again.
   - **An import already running** for this restaurant, for example started from another game at the same restaurant (rule 18): don't start a second one. Wait for it, checking the restaurant row every 2 s for up to 120 s, then send its items as if cached.
2. If `website_url` is `null`, call Places Details (New) `GET places/{externalPlaceId}` with field mask `websiteUri` and save the result. A restaurant entered by hand (no `externalPlaceId`) returns `{ status: "no_website" }`.
3. Mark the import as running (rule 18), then make a **streaming** Claude call with the `web_fetch_20260318` server tool (`max_uses: 6`). The website URL goes in the user message. The prompt says: find the food/drink menu (follow links on the site, including PDF menus) and extract every dish. Same `ScanResult` schema; `kind` will be `"menu"`.
   - While Claude is fetching pages, send `status` events from each `web_fetch` tool call: "opening thaibasil.com…", then "found the menu…" when a page or PDF has been read, then "reading dishes…" when the first item starts.
   - Send `item` events as items finish (Algorithm §6), as the scan route does.
   - **The import doesn't stop if the phone disconnects** or the host cancels. The Claude call isn't tied to the request's abort signal, and the route registers the import with Next.js `after()` so the server keeps running until the menu is saved. Once the import is paid for, it's kept for the next game rather than thrown away.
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
| `done` | At the end | `status` (`ok`/`not_found`/`no_website`), `kind` (`none` if no items), `cached` |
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
1. When the page loads, call `GET /menu` to get the restaurant's known items for autocomplete, and `menuSource` for option 1.
2. Tap **📋 select from {restaurant} menu** →
   - `saved` or `past_dishes`: the **review sheet** opens straight away with the list.
   - `website`: `POST /menu/website` → a loading overlay ("getting {restaurant}'s menu…") → the **review sheet** opens at the first item and fills in as items stream.
3. Tap **📷 upload photos of menu or receipt** → the **photo tray** opens (UI Requirements) → the host adds all their photos → taps **read menu** → each photo is resized on the device (Algorithm §5) → **one** `POST /menu/scan` with every photo → the **review sheet** opens at the first event and fills in as items stream.
   - The file input is `<input type="file" accept="image/*" multiple>` **without** a `capture` attribute. With `capture`, iPhones open the camera directly and allow only one photo per tap. Without it, iOS and Android offer the photo library (where several photos can be selected at once) as well as the camera.
4. Tap **⌨️ enter manually** → the **manual entry page** opens with the text input focused (UI Requirements). **done** (or back) returns to the dish page.
   - Once any dish exists, the dish page switches to its **review** state (UI Requirements): the three options are gone, replaced by one **+ type another dish** button that opens the manual entry page.
5. In the review sheet, the host checks or unchecks items, can rename them, and can type in a dish that isn't listed ("not on the list? add it"). Tap **add N dishes** → the selected items are added to the page's dish list, without duplicates, and the sheet closes onto the **review your dishes** state.
6. Dish chips are now editable: tap a chip to rename it inline. Renaming a chip clears its `menuItemId`, so it gets matched again when saved.
7. Tap **next** → `POST /dishes` with objects → lobby (unchanged).

### Speed

**Expected waits.** These are estimates for Opus 5.5 at `effort: "low"`, not measurements. Time them on real photos before launch.

| What | Until the first dish shows | Until finished |
|---|---|---|
| Receipt photo (5–15 items) | ~3–6 s | ~5–15 s |
| Menu photos (40–100 dishes) | ~3–8 s | ~15–40 s |
| Website, first import for a restaurant | ~15–40 s (opening pages) | ~30–90 s |
| Saved menu (fresh) | instant | instant |

Most of the wait is Claude writing the list of dishes, so it grows with the number of dishes. Uploading adds 1–3 s on a weak signal, which is kept low by resizing photos on the phone first (§5).

**Streaming.** See Algorithm §6 and the "Streamed events" table.

**Short output.** See the `ScanResult` notes. On top of that, the prompt tells Claude not to explain or comment, only to return the JSON.

### Menu freshness

`menuState` is internal; it feeds `menuSource` (route 1) and is never sent to the phone. It's worked out in `src/lib/menu/freshness.ts` (pure, tested):

| `menu_imported_at` | `menuState` |
|---|---|
| `null` | `none` |
| ≤ 6 calendar months ago | `fresh` |
| > 6 calendar months ago | `expired` |

"6 calendar months" means adding 6 to the month, not 180 days. If the target day doesn't exist, the menu expires at the end of that month. So an import on Jan 15 expires on Jul 15, and an import on Aug 31 expires on Feb 28 (Feb 29 in a leap year). `onCurrentMenu` is true when `last_seen_on_menu_at >= menu_imported_at`.

**The host never sees expiry.** Option 1 looks and works the same whether the menu was saved last week or has to be read from the website again. The only difference is how long it takes.

**If reading the website again fails** for an expired menu: the old menu is still not shown (the 6-month rule holds). Option 1 shows dishes from past games at this restaurant if there are any. Otherwise it shows the "couldn't load" message with a shortcut to option 2.

**What expiry affects:** only the option 1 list. Autocomplete and name matching (Algorithm §2 and §4) still use **all** of the restaurant's menu items, old ones included. A dish that's been dropped from the menu still matches the same name in later games, which keeps names consistent.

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
- At most 150 characters (the existing dish-name limit, rule 8), with no price.
- **Known names:** if an item is the same dish as one of the provided known names, set `matchedKnownName` to that exact string and set `name` to it too. Otherwise leave it `null`.
- Never invent items that aren't visible.

### §3 Post-processing (server, pure, `src/lib/menu/postprocess.ts`)

Given `ScanResult` and the restaurant's known items:
1. Drop items whose `name` is empty after trimming. Truncate names longer than 150 characters (the existing dish-name limit, rule 8) at a word boundary.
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
- Resize photos one after another, not all at once, so a phone with 10 large photos doesn't run out of memory.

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

### Dish page (`/create/dishes`)

The page has two states, decided only by whether the dish list is empty:

- **Choose** (no dishes yet): title **"what did you order?"** and the three options.
- **Review** (at least one dish): title **"review your dishes"** and the dish list. Removing every dish goes back to **choose**.

#### Choose state, top to bottom

1. Logo, then the title **"what did you order?"** (unchanged). The subtitle "don't forget to include bread, beverages, and desserts" is unchanged.
2. **Three option buttons,** stacked, full width, styled `bg-white/60 rounded-2xl`, each with an icon, a label and a one-line hint:
   1. **📋 select from {restaurant} menu**: "pick what your table ordered". When `menuSource` is `unavailable`, it's greyed out and the hint reads "no online menu for this restaurant". It's still shown, so the page always has the same three options.
   2. **📷 upload photos of menu or receipt**: "we'll read the dishes for you".
   3. **⌨️ enter manually**: "type in each dish yourself". Tapping it opens the manual entry page (below).

   Nothing about websites, saved menus or expiry is shown. The dish page has **no text input** of its own any more.
3. "min 3 dishes" hint.
4. **next**, disabled (styled as today's disabled button).

#### Review state, top to bottom

1. Logo, then the title **"review your dishes"**, subtitle "make sure everything your table had at {restaurant} is here".
2. **+ type another dish**: one full-width dashed button that opens the manual entry page. This is the only way to add more; menu and photos aren't offered again.
3. **Your dishes**: a header ("your dishes", with "{N} of {MAX_DISHES} · tap to rename" on the right), then the dish chips in a block that takes all remaining height and scrolls inside, so the list always has most of the screen. Chips are a little larger than today (white fill, 15 px text, 36 px × target). Tap a chip's text to edit it inline; × removes it.
4. **next** button (unchanged; uses the page's existing `MIN_DISHES` and `MAX_DISHES`, see rule 8).

### Manual entry page (option 3)

Its own full-screen page (a route such as `/create/dishes/manual`, or a full-screen view on the dish page; it shares the page's dish list either way).

1. Back arrow on the left, "{N} of {MAX_DISHES} dishes" on the right.
2. Title **"type your dishes"**, subtitle "don't forget bread, drinks and desserts".
3. **Text input** (today's yellow style), focused on open, with an **autocomplete dropdown** under it, in the page flow so it never covers the list:
   - Up to 5 known items whose key contains the typed key. Items whose key *starts with* the typed key come first, then by `times_used`. Each is labeled "on the menu".
   - The last row is always **add "{typed}" as typed**.
   - Tapping a suggestion adds the dish with its `menuItemId`; enter or "+" adds the typed text as is. The input clears and stays focused for the next dish.
4. **Your dishes**: every dish on the list so far (from any option), as chips in a block that takes the remaining height and scrolls. × removes; tap to rename.
5. **done** button: returns to the dish page. Nothing is lost by going back; dishes are added as they're typed.

### Photo tray (option 2)

A bottom sheet where the host gathers every photo before anything is read.

- **Header:** "add all your menu pages" with the hint "or your receipt".
- **Thumbnail grid** (3 per row) of the photos so far, in the order added. Each has an × to remove it. Tapping a thumbnail shows it larger.
- **+ add photos** tile, always last in the grid. It opens the picker (library with multiple selection, or the camera). New photos are appended. Hidden once there are 10 photos, and a note reads "10 photos max".
- **Footer button:** **read menu ({N} photos)**. Disabled at 0 photos. Tapping it resizes and uploads **all** the photos in one request (§5, route 2).
- **Closing** the tray (✕ or backdrop) discards the photos. Nothing is uploaded.
- The tray opens with the picker already showing on the first tap of option 2, so the common case (select all pages from the library, then tap **read menu**) is two taps.

### Loading states

- **Photo scan:** a full-screen overlay with the photo thumbnails. While uploading it shows an upload progress bar ("uploading 4 photos…", from `XMLHttpRequest` upload progress, since `fetch` can't report it). Once uploaded it shows "reading your menu…" plus animated dots, **only until the first event** (about 3–8 s, longer with more photos). Then the review sheet opens and fills in as dishes arrive. Time out at 60 s.
- **Option 1 when the website has to be read:** the same overlay, titled "getting {restaurant}'s menu…", with the latest `status` message underneath ("opening thaibasil.com…", "found the menu…", "reading dishes…"). After 15 s, add the line "menus can take up to a minute". The sheet opens at the first item. Time out at 120 s.
- **While a list is still streaming,** the sheet shows a last row "still reading…" with animated dots. The host can already check, uncheck and rename rows. The **add** button reads "reading…" and is disabled until `done`, so receipt items still on their way aren't missed.
- Both overlays, and the sheet while streaming, have a **cancel** button. For a photo it stops the Claude call. For the website it only closes the sheet: the import has already been paid for, so it finishes on the server and is saved for next time.

### Review sheet (bottom sheet, up to 85% of screen height, scrolls inside)

- **Header** depends on `kind`:
  - `receipt`: "we found {N} dishes on your receipt".
  - option 1, or a `menu` photo: "check what your table ordered".
  - `mixed`: "we found {N} dishes".
- **Search box:** shown when there are more than 12 items. It filters by key, matching anywhere in the name.
- Items are **grouped by category** with small headers ("appetizers", "mains", …). Each row has a checkbox, the name, and a ✎ edit button that edits the name inline. New rows slide in at the end of their category group (§3 step 7). A group header appears when its first item arrives.
- `preselected` items start checked.
- **Add your own** ("not on the list? add it"): a text field with a + button, pinned above the footer so it stays visible however long the list is. It works in every review sheet (restaurant menu, menu photos, receipt) and while items are still streaming in. A typed name gets the same checks as the dish page's input (trimmed, max 150 characters, `normalizeDishKey`). If its key matches a row already in the list, that row is checked and scrolled into view instead of adding a duplicate. Otherwise a new row is added at the end with the label "added by you", already checked. When added, it gets no `menu_item_id` from the scan and is linked later by §4, the same way a typed dish is.
- **Warning banner** when `merchantMismatch`: "this receipt looks like it's from {merchantName}, not {restaurant}". The items still show.
- **Footer** button: **add {N} dishes**.
  - Disabled at N = 0.
  - If N would push the total over `MAX_DISHES`, the button reads "max {MAX_DISHES} dishes — uncheck {k}" and is disabled. This matches how the page already stops typed dishes at the limit.
- **Closing** (✕, or tapping the backdrop) adds nothing.

### Empty and error states, shown in the review sheet or as a toast on the page

| Case | Message | Next step offered |
|---|---|---|
| Photo: `kind: "none"` (no food found, e.g. blurry or unrelated photos) | "we couldn't read any dishes from those photos" | **try different photos** (reopens the tray, empty) / **enter manually** |
| Option 1: the website has no menu (`no_website` or `not_found`) | "we couldn't find {restaurant}'s menu online" | **upload a photo of the menu** / **enter manually**. Option 1 then shows as greyed out (or switches to past dishes) for this restaurant for 30 days. |
| Option 1 or photo: `failed` (timeout, refusal, 5xx) | "something went wrong reading the menu" | **try again** / **enter manually** |
| Usage limit hit (rule 9) | "that's a lot of scans! enter the rest manually" | Options 1 and 2 are greyed out for this game (a saved menu still opens) |

---

## Edge Cases & Rules

1. Typing always works. No import failure blocks the host from typing dishes and tapping **next**.
2. Only the host can import, and only while the session is in `lobby`. Guests and the ranking phase are out of scope.
3. Photos are never saved: not to the DB, the disk or the logs. Only the extracted names are kept. Log the item count, token usage and timings (time to first item, total time), never the image.
4. Photo results are **not** saved to `menu_items` until the host taps **next** (§4). Website imports are saved straight away (route 3, step 4).
5. A website import is reused for **6 calendar months** per restaurant. During that time, option 1 opens the saved menu without calling Claude. After 6 months, option 1 reads the website again before showing a menu (see "Menu freshness"). The host never sees which of these happened.
5a. The dish page always shows the same three options in the same order, whatever the restaurant's state. Option 1 can be greyed out, but it's never hidden or renamed.
6. Quantities collapse to one dish, modifiers are dropped, and tax, tip, fees, discounts, voids and totals are excluded (§2).
7. Duplicates are removed by normalization key: within one upload (a dish printed on two pages, or on both the menu and the receipt), and against dishes already in the list.
7a. Photos are always read **together**: one upload, one Claude call, one review list. There's no way to read photos one at a time or append more photos to a list that's already been read. Once dishes have been added, options 1 and 2 aren't offered again (the dish page is in its review state), so any dish the photos missed is typed in, either in the review sheet ("not on the list? add it") or on the manual entry page.
8. **Limits are the existing ones; this feature adds none of its own.**
   - **Dish count:** `MIN_DISHES = 3` and `MAX_DISHES = 20`, today in `src/app/create/dishes/page.tsx` and moved unchanged to `src/lib/dishLimits.ts` so the page and the review sheet share them. These match the PRD ("Maximum 20 dishes per session") and `sessions.max_dishes` (default 20). The review sheet uses the same constants, so importing can't get past the limit any more than typing can.
   - **Dish name length:** 150 characters, from `dishes.name VarChar(150)` and the inputs' `maxLength={150}`. `menu_items.name` uses the same length.
   - If the limit ever changes, change it in those places; the import code reads `src/lib/dishLimits.ts` and doesn't keep its own copy.
   - **Not changed by this feature:** the limit is only enforced on the phone today. The bulk `POST /dishes` route doesn't check it, and dishes added during ranking have no limit at all. Enforcing it on the server would be a separate fix.
9. **Cost guard:** at most **3 scan calls** and **2 website calls** per session. A scan call carries all the host's photos, so 3 is enough for one upload plus retries. When over the limit, return `429` with `{ error: "limit" }`. Also cap at 10 images per scan call, 5 MB per image and 25 MB per call after resizing (`413` if exceeded). The tray enforces the same caps before uploading.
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
| `src/lib/menu/freshness.ts` | New | `menuState()` (6 calendar months, with end-of-month handling) and `menuSource()` (route 1 table, including the 30-day retry after `no_website` / `not_found`) |
| `src/lib/menu/freshness.test.ts` | New | `null` → none; 1 day before / on / after expiry; Aug 31 → Feb 28 and leap-year Feb 29; every row of the `menuSource` table, including 29 vs 31 days after `not_found` |
| `src/lib/menu/postprocess.ts` | New | §3: link, merge duplicates, preselect, merchant mismatch, sort (pure) |
| `src/lib/menu/postprocess.test.ts` | New | The worked example, mixed menu+receipt, a dish printed on two pages of one upload, merchant mismatch true/false, the 150-character cap |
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
| `src/app/api/session/[id]/menu/*.test.ts` | New | Route tests using `src/test/fakePrisma.ts` with `extract.ts` mocked: host-only, lobby-only, limits, fresh menu served from the DB without calling Claude, expired menu fetched again, failed refresh keeps the menu expired, no-website path, a second import while one is running doesn't call Claude again |
| `src/app/api/session/[id]/dishes/route.ts` | Modified | Accept dish objects and link each one with `linkMenuItems` (bulk and ranking-phase single add) |
| `src/test/fakePrisma.ts` | Modified | Add `menuItem` and `restaurant` methods the new routes use |
| `src/lib/dishLimits.ts` | New | `MIN_DISHES = 3`, `MAX_DISHES = 20` and `MAX_DISH_NAME_LENGTH = 150`, moved here unchanged so the page and the review sheet share one copy |
| `src/app/create/dishes/page.tsx` | Modified | Three options, overlays, autocomplete, editable chips, sending objects. Imports its limits from `src/lib/dishLimits.ts` instead of defining them. |
| `src/components/ui/DishReviewSheet.tsx` | New | Review sheet (checklist, search, categories, inline rename, limits) |
| `src/components/ui/PhotoTray.tsx` | New | Photo tray: gather up to 10 photos, remove, then **read menu** |
| `src/components/ui/ImportOverlay.tsx` | New | Loading overlay with cancel and status messages |
| `src/lib/menu/readItemStream.ts` | New | Phone side: read the NDJSON events from `fetch` and pass them to the sheet |
| `package.json` | Modified | Add `@anthropic-ai/sdk`, `zod`, and a partial-JSON parser (§6) |
| `.env.example` | Modified | `ANTHROPIC_API_KEY`, `GOOGLE_PLACES_API_KEY` (already used, never listed) |
| `CLAUDE.md` | Modified | New routes, `menu_items` table, the env var, standardization notes |
| `scripts/backfill-menu-items.ts` | New (optional) | Link existing dishes to menu items by key |

---

## Out of Scope

- **Starting the website import automatically** in the background when the host picks the restaurant, so the menu is ready by the dishes step. Left out on purpose: it would import menus nobody uses, which costs money. Reconsider once real timings are logged (rule 19) and we know whether the wait on the button is a problem.
- Guests adding dishes by import; any import during the ranking phase. Typing a dish during ranking does get standardized (§4).
- Prices, item descriptions, nutrition, and splitting the bill.
- Scraped third-party menus (Yelp via SerpApi or Apify) and partner menu APIs (Uber Eats, DoorDash, Toast, Google Business Profile).
- Restaurants correcting or claiming their menu; admin tools to merge duplicate menu items.
- Cross-restaurant dish matching (e.g. "Pad Thai" at two different restaurants as one dish). Menu items are per restaurant.
- Showing analytics built on `menu_items` (dish leaderboards, taste profiles). This spec only makes them possible.
- Switching to a cheaper model (Haiku 5.5). That needs an accuracy eval on real menu and receipt photos first.
