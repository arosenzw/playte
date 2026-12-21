"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { MAX_DISHES, MIN_DISHES } from "@/lib/dishLimits";
import { addDishes, removeDish, renameDish, toDishPayload, type DishEntry, type NewDish } from "@/lib/menu/dishList";
import { readItemStream, uploadAndStream } from "@/lib/menu/readItemStream";
import { resizeAll } from "@/lib/menu/resizeImage";
import { applyItem, resetRows, type ImportOrigin, type ReviewRow } from "@/lib/menu/reviewList";
import type { ImportEvent } from "@/lib/menu/scanSchema";
import type { KnownMenuItem } from "@/lib/menu/suggest";
import { MAX_IMAGES } from "@/lib/menu/photoLimits";
import DishChips from "@/components/ui/DishChips";
import DishReviewSheet, { type ReviewState } from "@/components/ui/DishReviewSheet";
import ImportOverlay from "@/components/ui/ImportOverlay";
import ManualDishEntry from "@/components/ui/ManualDishEntry";
import PhotoTray, { type TrayPhoto } from "@/components/ui/PhotoTray";
import BottomSheet, { CloseButton } from "@/components/ui/BottomSheet";

type MenuSource = "saved" | "website" | "past_dishes" | "unavailable";

interface MenuInfo {
  restaurantName: string | null;
  items: KnownMenuItem[];
  menuSource: MenuSource;
  importEnabled: boolean;
}

interface Importing {
  origin: ImportOrigin;
  title: string;
  message?: string;
  progress?: number;
  thumbnails?: string[];
}

type NoticeAction = "photos" | "manual" | "retry";
interface Notice {
  message: string;
  actions: NoticeAction[];
}

const PHOTO_TIMEOUT_MS = 75_000; // the server stops at 60 s; this covers a slow upload on top
const WEBSITE_TIMEOUT_MS = 120_000;

function credentials() {
  return {
    sessionId: sessionStorage.getItem("sessionId"),
    playerId: sessionStorage.getItem("playerId") ?? "",
    guestToken: sessionStorage.getItem("guestToken") ?? "",
    joinCode: sessionStorage.getItem("joinCode"),
  };
}

let photoCounter = 0;

export default function DishEntryPage() {
  const router = useRouter();
  const [dishes, setDishes] = useState<DishEntry[]>([]);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState<MenuInfo | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [photos, setPhotos] = useState<TrayPhoto[]>([]);
  const [importing, setImporting] = useState<Importing | null>(null);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [limited, setLimited] = useState({ scan: false, website: false });
  const [lastOrigin, setLastOrigin] = useState<ImportOrigin>("photo");

  const fileInput = useRef<HTMLInputElement>(null);
  const run = useRef<{ id: number; abort: AbortController | null }>({ id: 0, abort: null });
  const photosRef = useRef<TrayPhoto[]>([]);
  photosRef.current = photos;

  const restaurantName = menu?.restaurantName ?? "the restaurant";

  const loadMenu = useCallback(async () => {
    const { sessionId } = credentials();
    if (!sessionId) return;
    const cached = sessionStorage.getItem(`restaurant_${sessionId}`);
    try {
      const res = await fetch(`/api/session/${sessionId}/menu`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setMenu({ ...data, restaurantName: data.restaurantName ?? cached });
    } catch (err) {
      console.error("Failed to load menu:", err);
      // Typing always works (rule 1): without the menu, only option 3 is offered.
      setMenu({ restaurantName: cached, items: [], menuSource: "unavailable", importEnabled: false });
    }
  }, []);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  // Free the photo previews when leaving the page.
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  // ---------- dish list ----------

  function addToList(incoming: NewDish[]) {
    const res = addDishes(dishes, incoming);
    setDishes(res.list);
    return res;
  }

  function addOne(dish: NewDish): string | null {
    if (dishes.length >= MAX_DISHES) return `${MAX_DISHES} dishes max`;
    const { added } = addToList([dish]);
    return added ? null : "already on your list";
  }

  function rename(id: string, name: string) {
    const next = renameDish(dishes, id, name);
    if (!next) return false;
    setDishes(next);
    return true;
  }

  // ---------- streamed imports ----------

  /** Starts a new import; events from an older one (cancelled) are ignored. */
  function beginRun() {
    run.current.abort?.abort();
    const abort = new AbortController();
    run.current = { id: run.current.id + 1, abort };
    pendingDocs.current = null;
    found.current = 0;
    return { id: run.current.id, abort };
  }
  const isCurrent = (id: number) => run.current.id === id;

  function stopRun() {
    run.current.abort?.abort();
    run.current = { id: run.current.id + 1, abort: null };
  }

  function handleEvent(origin: ImportOrigin, e: ImportEvent) {
    switch (e.type) {
      case "status":
        setImporting((im) => (im ? { ...im, message: e.message } : im));
        return;
      case "documents":
        setReview((r) => (r ? { ...r, kind: e.kind, merchantName: e.merchantName, merchantMismatch: e.merchantMismatch } : r));
        pendingDocs.current = e;
        return;
      case "item":
        found.current++;
        setImporting(null);
        setReview((r) => {
          const base: ReviewState = r ?? {
            origin,
            rows: [],
            streaming: true,
            kind: pendingDocs.current?.kind ?? (origin === "website" ? "menu" : "none"),
            merchantName: pendingDocs.current?.merchantName ?? null,
            merchantMismatch: pendingDocs.current?.merchantMismatch ?? false,
          };
          return { ...base, rows: applyItem(base.rows, e.item) };
        });
        return;
      case "reset":
        found.current = 0;
        setReview((r) => (r ? { ...r, rows: resetRows(r.rows) } : r));
        return;
      case "done":
        finish(origin, e.status);
        return;
      case "error":
        fail(origin, e.code === "limit" ? "limit" : "failed");
        return;
    }
  }
  const pendingDocs = useRef<Extract<ImportEvent, { type: "documents" }> | null>(null);
  /** Items received in the current run (a reset starts over). */
  const found = useRef(0);

  /** The stream ended normally. Shows the list, or explains why there's nothing to show. */
  function finish(origin: ImportOrigin, status: "ok" | "not_found" | "no_website") {
    setImporting(null);
    if (found.current > 0 && status === "ok") {
      setReview((r) => (r ? { ...r, streaming: false } : r));
      return;
    }
    setReview(null);
    if (origin === "photo") {
      clearPhotos();
      setNotice({ message: "we couldn't read any dishes from those photos", actions: ["photos", "manual"] });
    } else {
      setNotice({ message: `we couldn't find ${restaurantName}'s menu online`, actions: ["photos", "manual"] });
      loadMenu(); // option 1 now shows as unavailable (or past dishes) for this restaurant
    }
  }

  function fail(origin: ImportOrigin, why: "limit" | "failed") {
    setImporting(null);
    setReview(null);
    if (why === "limit") {
      setLimited((l) => ({ ...l, [origin === "photo" ? "scan" : "website"]: true }));
      setNotice({ message: "that's a lot of scans! enter the rest manually", actions: ["manual"] });
    } else {
      setNotice({ message: "something went wrong reading the menu", actions: ["retry", "manual"] });
    }
  }

  // ---------- option 1: the restaurant's menu ----------

  function openMenu() {
    if (!menu) return;
    setNotice(null);
    setLastOrigin("website");
    if (menu.menuSource === "saved" || menu.menuSource === "past_dishes") {
      const items =
        menu.menuSource === "saved" ? menu.items.filter((i) => i.onCurrentMenu) : menu.items.filter((i) => i.timesUsed > 0);
      const rows = items.reduce<ReviewRow[]>(
        (rs, i) =>
          applyItem(rs, {
            name: i.name,
            category: i.category as ReviewRow["category"],
            menuItemId: i.id,
            preselected: false,
            sourceKind: "menu",
          }),
        []
      );
      setReview({ origin: "website", rows, streaming: false, kind: "menu", merchantName: null, merchantMismatch: false });
      return;
    }
    if (menu.menuSource === "website") importWebsite();
  }

  async function importWebsite() {
    const { sessionId, playerId, guestToken } = credentials();
    const { id, abort } = beginRun();
    setReview(null);
    setImporting({ origin: "website", title: `getting ${restaurantName}'s menu…` });
    const timer = setTimeout(() => abort.abort(new DOMException("timeout", "TimeoutError")), WEBSITE_TIMEOUT_MS);
    try {
      const res = await fetch(`/api/session/${sessionId}/menu/website`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId, guestToken }),
        signal: abort.signal,
      });
      if (!isCurrent(id)) return;
      if (!res.ok) return fail("website", res.status === 429 ? "limit" : "failed");
      let ended = false;
      await readItemStream(res, (e) => {
        if (!isCurrent(id)) return;
        if (e.type === "done" || e.type === "error") ended = true;
        handleEvent("website", e);
      });
      if (isCurrent(id) && !ended) fail("website", "failed");
    } catch (err) {
      // Cancel only closes the screen: the import is already paid for, so the server finishes and saves it.
      if (isCurrent(id) && (abort.signal.reason as DOMException | undefined)?.name === "TimeoutError") fail("website", "failed");
      else if (isCurrent(id) && !abort.signal.aborted) {
        console.error("Website import failed:", err);
        fail("website", "failed");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- option 2: photos ----------

  function openPhotos() {
    setNotice(null);
    setLastOrigin("photo");
    setTrayOpen(true);
    fileInput.current?.click(); // the picker opens on the same tap
  }

  function onFilesPicked(list: FileList | null) {
    const files = Array.from(list ?? []).filter((f) => f.type.startsWith("image/") || f.name.match(/\.(heic|heif)$/i));
    if (fileInput.current) fileInput.current.value = "";
    setPhotos((prev) => [
      ...prev,
      ...files.slice(0, Math.max(0, MAX_IMAGES - prev.length)).map((file) => ({
        id: `p${++photoCounter}`,
        file,
        url: URL.createObjectURL(file),
      })),
    ]);
  }

  function removePhoto(id: string) {
    setPhotos((prev) => {
      const p = prev.find((x) => x.id === id);
      if (p) URL.revokeObjectURL(p.url);
      return prev.filter((x) => x.id !== id);
    });
  }

  function clearPhotos() {
    photosRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
  }

  function closeTray() {
    setTrayOpen(false);
    clearPhotos();
  }

  async function readPhotos() {
    const chosen = photosRef.current;
    if (chosen.length === 0) return;
    const { sessionId, playerId, guestToken } = credentials();
    const { id, abort } = beginRun();
    setTrayOpen(false);
    setReview(null);
    const n = chosen.length;
    const thumbnails = chosen.map((p) => p.url);
    setImporting({ origin: "photo", title: `uploading ${n} ${n === 1 ? "photo" : "photos"}…`, progress: 0, thumbnails });

    let blobs: Blob[];
    try {
      blobs = await resizeAll(chosen.map((p) => p.file));
    } catch (err) {
      console.error("Could not prepare photos:", err);
      if (!isCurrent(id)) return;
      setImporting(null);
      setNotice({ message: "we couldn't open those photos", actions: ["photos", "manual"] });
      clearPhotos();
      return;
    }
    if (!isCurrent(id)) return;

    const form = new FormData();
    form.set("playerId", playerId);
    form.set("guestToken", guestToken);
    blobs.forEach((b, i) => form.append("images", b, `photo-${i + 1}.jpg`));

    let ended = false;
    try {
      const status = await uploadAndStream(
        `/api/session/${sessionId}/menu/scan`,
        form,
        {
          onUploadProgress: (f) => isCurrent(id) && setImporting((im) => (im ? { ...im, progress: f } : im)),
          onUploaded: () =>
            isCurrent(id) && setImporting((im) => (im ? { ...im, title: "reading your menu…", progress: undefined } : im)),
          onEvent: (e) => {
            if (!isCurrent(id)) return;
            if (e.type === "done" || e.type === "error") ended = true;
            handleEvent("photo", e);
          },
        },
        { signal: abort.signal, timeoutMs: PHOTO_TIMEOUT_MS }
      );
      if (!isCurrent(id)) return;
      if (status === 429) fail("photo", "limit");
      else if (status !== 200 || !ended) fail("photo", "failed");
    } catch (err) {
      if (isCurrent(id) && !abort.signal.aborted) {
        console.error("Photo scan failed:", err);
        fail("photo", "failed");
      }
    }
  }

  // ---------- review sheet, overlay and notices ----------

  function cancelImport() {
    stopRun();
    setImporting(null);
    setReview(null);
  }

  function closeReview() {
    if (review?.streaming) stopRun();
    setReview(null);
    clearPhotos();
  }

  function addFromReview(newDishes: NewDish[]) {
    addToList(newDishes);
    setReview(null);
    clearPhotos();
  }

  function noticeAction(a: NoticeAction) {
    setNotice(null);
    if (a === "manual") setManualOpen(true);
    if (a === "photos") {
      clearPhotos();
      openPhotos();
    }
    if (a === "retry") {
      if (lastOrigin === "website") openMenu();
      else if (photosRef.current.length) readPhotos();
      else openPhotos();
    }
  }

  // ---------- next ----------

  async function handleNext() {
    if (dishes.length < MIN_DISHES || creating) return;
    setCreating(true);
    const { sessionId, playerId, guestToken, joinCode } = credentials();
    try {
      const res = await fetch(`/api/session/${sessionId}/dishes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishes: toDishPayload(dishes), playerId, guestToken }),
      });
      if (!res.ok) throw new Error("Failed to add dishes");
      router.push(`/session/${sessionId}/lobby?code=${joinCode}`);
    } catch (err) {
      console.error("Failed to add dishes:", err);
      setCreating(false);
    }
  }

  const canProceed = dishes.length >= MIN_DISHES && !creating;
  const reviewing = dishes.length > 0;

  // The three options are always on screen (rule 5a); an option that can't be used is greyed out with a reason.
  const menuReady = menu !== null;
  const importOff = menuReady && !menu.importEnabled;
  const menuDisabled =
    !menuReady || menu.menuSource === "unavailable" || (menu.menuSource === "website" && limited.website);
  const menuHint = !menuReady
    ? "pick what your table ordered"
    : menuDisabled && importOff
      ? "not available right now"
      : menuDisabled
        ? "no online menu for this restaurant"
        : "pick what your table ordered";
  const photoDisabled = !menuReady || importOff || limited.scan;
  const photoHint = importOff
    ? "not available right now"
    : limited.scan
      ? "enter the rest manually"
      : "we'll read the dishes for you";
  const needed = Math.max(0, MIN_DISHES - dishes.length);

  return (
    <main className="h-dvh bg-[#FFF8E8] flex flex-col items-center px-6 pt-12 pb-8 overflow-hidden">
      <Image src="/logo.png" alt="playte" width={72} height={72} priority />

      <div className="flex-1 min-h-0 flex flex-col w-full max-w-sm mt-6">
        <div className="w-full text-center">
          <h1 className="text-[#FE392D] text-3xl font-bold">{reviewing ? "review your dishes" : "what did you order?"}</h1>
          <p className="text-[#6B7280] text-sm italic mt-1">
            {reviewing ? (
              <>make sure everything your table had at {restaurantName} is here</>
            ) : (
              <>
                don&apos;t forget to include bread,
                <br />
                beverages, and desserts
              </>
            )}
          </p>
        </div>

        {reviewing ? (
          <>
            <button
              type="button"
              onClick={() => setManualOpen(true)}
              disabled={dishes.length >= MAX_DISHES}
              className="mt-5 w-full rounded-2xl border-2 border-dashed border-[#FCCC75] py-3.5 text-[#4B4B4B] text-base font-semibold disabled:opacity-50"
            >
              + type another dish
            </button>
            <div className="flex items-center justify-between mt-5 mb-2">
              <h2 className="text-[#4B4B4B] text-sm font-semibold">your dishes</h2>
              <span className="text-[#9CA3AF] text-xs">
                {dishes.length} of {MAX_DISHES} · tap to rename
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto pb-2">
              <DishChips dishes={dishes} onRename={rename} onRemove={(id) => setDishes((d) => removeDish(d, id))} />
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-3 mt-7">
            <OptionButton
              icon="📋"
              label={`select from ${menu?.restaurantName ?? "restaurant"} menu`}
              hint={menuHint}
              disabled={menuDisabled}
              onClick={openMenu}
            />
            <OptionButton
              icon="📷"
              label="upload photos of menu or receipt"
              hint={photoHint}
              disabled={photoDisabled}
              onClick={openPhotos}
            />
            <OptionButton icon="⌨️" label="enter manually" hint="type in each dish yourself" onClick={() => setManualOpen(true)} />
            <p className="text-center text-[#9CA3AF] text-xs italic mt-1">min {MIN_DISHES} dishes</p>
          </div>
        )}
      </div>

      <div className="w-full max-w-sm mt-4">
        {reviewing && needed > 0 && (
          <p className="text-center text-[#9CA3AF] text-xs italic mb-2">
            add {needed} more {needed === 1 ? "dish" : "dishes"} to continue (min {MIN_DISHES})
          </p>
        )}
        <button
          onClick={handleNext}
          disabled={!canProceed}
          className={`w-full text-white text-2xl font-semibold py-5 rounded-full transition-colors ${
            canProceed ? "bg-[#FE392D]" : "bg-[#F88888]"
          }`}
        >
          {creating ? "creating..." : "next"}
        </button>
      </div>

      {/* No `capture`: with it, iPhones open the camera and allow one photo at a time. */}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => onFilesPicked(e.target.files)}
        data-testid="photo-input"
      />

      {manualOpen && (
        <ManualDishEntry
          dishes={dishes}
          known={menu?.items ?? []}
          onAdd={addOne}
          onRename={rename}
          onRemove={(id) => setDishes((d) => removeDish(d, id))}
          onDone={() => setManualOpen(false)}
        />
      )}

      {trayOpen && (
        <PhotoTray
          photos={photos}
          onAddPhotos={() => fileInput.current?.click()}
          onRemove={removePhoto}
          onRead={readPhotos}
          onClose={closeTray}
        />
      )}

      {importing && (
        <ImportOverlay
          title={importing.title}
          message={importing.message}
          thumbnails={importing.thumbnails}
          progress={importing.progress}
          slowNoteAfterMs={importing.origin === "website" ? 15_000 : undefined}
          onCancel={cancelImport}
        />
      )}

      {review && (
        <DishReviewSheet
          state={review}
          restaurantName={restaurantName}
          current={dishes}
          onRowsChange={(update) => setReview((r) => (r ? { ...r, rows: update(r.rows) } : r))}
          onAdd={addFromReview}
          onClose={closeReview}
        />
      )}

      {notice && (
        <BottomSheet onClose={() => setNotice(null)} label="Notice">
          <div className="flex items-start justify-between mt-2.5 gap-2">
            <p className="text-[#4B4B4B] text-lg font-semibold pt-2.5">{notice.message}</p>
            <CloseButton onClick={() => setNotice(null)} />
          </div>
          <div className="flex flex-col gap-2.5 mt-5">
            {notice.actions.map((a, i) => (
              <button
                key={a}
                type="button"
                onClick={() => noticeAction(a)}
                className={`w-full rounded-full py-4 text-lg font-semibold ${
                  i === 0 ? "bg-[#FE392D] text-white" : "bg-white text-[#4B4B4B] border-2 border-[#F0E4C8]"
                }`}
              >
                {a === "manual"
                  ? "enter manually"
                  : a === "retry"
                    ? "try again"
                    : lastOrigin === "website"
                      ? "upload a photo of the menu"
                      : "try different photos"}
              </button>
            ))}
          </div>
        </BottomSheet>
      )}
    </main>
  );
}

function OptionButton({
  icon,
  label,
  hint,
  onClick,
  disabled = false,
}: {
  icon: string;
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full bg-white/60 rounded-2xl px-4 py-4 flex items-center gap-4 text-left disabled:opacity-45"
    >
      <span className="text-3xl flex-none" aria-hidden="true">
        {icon}
      </span>
      <span className="flex flex-col min-w-0">
        <span className="text-[#4B4B4B] text-base font-semibold">{label}</span>
        <span className="text-[#6B7280] text-[13px]">{hint}</span>
      </span>
    </button>
  );
}
