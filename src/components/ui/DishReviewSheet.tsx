"use client";

import { useRef, useState } from "react";
import { MAX_DISH_NAME_LENGTH, MAX_DISHES, MIN_DISHES } from "@/lib/dishLimits";
import type { DishEntry, NewDish } from "@/lib/menu/dishList";
import { groupByCategory } from "@/lib/menu/postprocess";
import {
  addButtonState,
  addTypedRow,
  checkedAsDishes,
  filterRows,
  renameRow,
  toggleRow,
  type ImportOrigin,
  type ReviewRow,
} from "@/lib/menu/reviewList";
import type { Category, ImportKind } from "@/lib/menu/scanSchema";
import BottomSheet, { CloseButton } from "./BottomSheet";

const SEARCH_FROM = 12;
const CATEGORY_LABELS: Record<Category, string> = {
  appetizer: "appetizers",
  main: "mains",
  side: "sides",
  dessert: "desserts",
  drink: "drinks",
  other: "other",
};

export interface ReviewState {
  origin: ImportOrigin;
  rows: ReviewRow[];
  streaming: boolean;
  kind: ImportKind;
  merchantName: string | null;
  merchantMismatch: boolean;
}

function headerFor(s: ReviewState): string {
  const n = s.rows.filter((r) => r.sourceKind !== "typed").length;
  const dishes = `${n} ${n === 1 ? "dish" : "dishes"}`;
  if (s.origin === "photo" && s.kind === "receipt") return `we found ${dishes} on your receipt`;
  if (s.origin === "photo" && s.kind === "mixed") return `we found ${dishes}`;
  return "check what your table ordered";
}

/** Pick the dishes from a menu, menu photos or a receipt; rename them, or type one that's missing. */
export default function DishReviewSheet({
  state,
  restaurantName,
  current,
  onRowsChange,
  onAdd,
  onClose,
}: {
  state: ReviewState;
  restaurantName: string;
  current: DishEntry[];
  onRowsChange: (update: (rows: ReviewRow[]) => ReviewRow[]) => void;
  onAdd: (dishes: NewDish[]) => void;
  /** Closing adds nothing; while streaming it also cancels. */
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const { rows, streaming } = state;
  const shown = filterRows(rows, search);
  const fromImport = shown.filter((r) => r.sourceKind !== "typed");
  const typedRows = shown.filter((r) => r.sourceKind === "typed");
  const groups = groupByCategory(fromImport);
  const button = addButtonState(rows, state.origin, current);

  function addOwn() {
    const res = addTypedRow(rows, typed);
    if (!res) return;
    onRowsChange(() => res.rows);
    setTyped("");
    setSearch("");
    // After the row renders, bring it into view (it may be a row already in the list).
    setTimeout(() => document.getElementById(`review-row-${res.rowId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
  }

  function commitRename(id: string) {
    const next = renameRow(rows, id, draft);
    if (next) onRowsChange(() => next);
    setEditing(null);
  }

  function rowView(r: ReviewRow) {
    const on = r.checked;
    return (
      <div
        key={r.id}
        id={`review-row-${r.id}`}
        className={`flex items-center gap-2.5 min-h-[52px] pl-3.5 pr-1.5 py-1 rounded-[14px] border-2 ${
          on ? "border-[#FE392D] bg-[#FFF0EE]" : "border-[#F0E4C8] bg-white"
        }`}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          aria-label={`Pick ${r.name}`}
          onClick={() => onRowsChange((rs) => toggleRow(rs, r.id))}
          className={`w-7 h-7 flex-none rounded-lg border-2 flex items-center justify-center ${
            on ? "border-[#FE392D] bg-[#FE392D]" : "border-[#C9BC9E] bg-white"
          }`}
        >
          {on && (
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          )}
        </button>
        {editing === r.id ? (
          <input
            autoFocus
            value={draft}
            maxLength={MAX_DISH_NAME_LENGTH}
            aria-label={`Rename ${r.name}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename(r.id);
              if (e.key === "Escape") setEditing(null);
            }}
            onBlur={() => commitRename(r.id)}
            className="flex-1 min-w-0 bg-white rounded-lg px-2 py-1.5 text-[15px] text-[#4B4B4B] outline-none border border-[#FCCC75]"
          />
        ) : (
          <button
            type="button"
            onClick={() => onRowsChange((rs) => toggleRow(rs, r.id))}
            className="flex-1 min-w-0 text-left flex flex-col"
            tabIndex={-1}
          >
            <span className="text-[#4B4B4B] text-[15px] font-medium break-words">{r.name}</span>
            {r.sourceKind === "typed" && <span className="text-[#6B7280] text-xs">added by you</span>}
          </button>
        )}
        <button
          type="button"
          aria-label={`Edit ${r.name}`}
          onClick={() => {
            setEditing(r.id);
            setDraft(r.name);
          }}
          className="w-11 h-11 flex-none flex items-center justify-center"
        >
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#6B7280" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
        </button>
      </div>
    );
  }

  return (
    <BottomSheet onClose={onClose} label="Review dishes" tall>
      <div className="flex items-center justify-between mt-2.5">
        <h2 className="text-[#FE392D] text-[22px] font-bold leading-tight">{headerFor(state)}</h2>
        <CloseButton onClick={onClose} label={streaming ? "Cancel" : "Close"} />
      </div>
      <p className="text-[#6B7280] text-[13px] italic">
        {state.origin === "photo" && state.kind === "receipt"
          ? "everything you ordered is picked. tap to unpick, or ✎ to fix a name."
          : "pick everything your table had. ✎ fixes a name."}
      </p>

      {state.merchantMismatch && state.merchantName && (
        <p className="mt-3 rounded-xl bg-[#FCCC75]/50 px-3 py-2 text-[13px] text-[#4B4B4B]" role="alert">
          this receipt looks like it&apos;s from {state.merchantName}, not {restaurantName}
        </p>
      )}

      {rows.length > SEARCH_FROM && (
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="search dishes"
          aria-label="Search dishes"
          className="mt-3 w-full rounded-[14px] bg-white border-2 border-[#F0E4C8] px-3.5 py-2.5 text-[15px] text-[#4B4B4B] outline-none"
        />
      )}

      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto mt-3 flex flex-col gap-1.5 pb-2">
        {groups.map((g) => (
          <section key={g.category} className="flex flex-col gap-1.5">
            {groups.length > 1 && (
              <h3 className="text-[#9CA3AF] text-xs font-semibold uppercase tracking-wide mt-2">{CATEGORY_LABELS[g.category]}</h3>
            )}
            {g.items.map(rowView)}
          </section>
        ))}
        {typedRows.length > 0 && (
          <section className="flex flex-col gap-1.5">
            {groups.length > 0 && <h3 className="text-[#9CA3AF] text-xs font-semibold uppercase tracking-wide mt-2">added by you</h3>}
            {typedRows.map(rowView)}
          </section>
        )}
        {streaming && (
          <div className="flex items-center gap-2 px-3.5 py-3 text-[#9CA3AF] text-sm italic" role="status">
            still reading
            <span className="flex gap-1" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <span key={i} className="w-1.5 h-1.5 rounded-full bg-[#9CA3AF] animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
              ))}
            </span>
          </div>
        )}
        {!streaming && search && shown.length === 0 && (
          <p className="text-[#9CA3AF] text-sm italic px-1 py-3">no dishes match “{search}”</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5 pt-3 border-t border-[#EFE3C8]">
        <label htmlFor="review-add-own" className="text-[#4B4B4B] text-[13px] font-semibold">
          not on the list? add it
        </label>
        <div className="flex gap-2">
          <input
            id="review-add-own"
            type="text"
            value={typed}
            maxLength={MAX_DISH_NAME_LENGTH}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addOwn())}
            placeholder="e.g. bread basket"
            className="flex-1 min-w-0 px-3.5 py-3 border-2 border-dashed border-[#FCCC75] rounded-[14px] bg-transparent text-[15px] text-[#4B4B4B] outline-none"
          />
          <button
            type="button"
            onClick={addOwn}
            disabled={!typed.trim()}
            aria-label="Add dish"
            className="w-12 h-12 flex-none rounded-[14px] bg-[#FCCC75] flex items-center justify-center disabled:opacity-50"
          >
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#4B4B4B" strokeWidth="2.5" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={streaming || !button.enabled}
        onClick={() => onAdd(checkedAsDishes(rows, state.origin, current))}
        className={`mt-3.5 w-full rounded-full py-[18px] text-white text-xl font-semibold ${
          !streaming && button.enabled ? "bg-[#FE392D]" : "bg-[#F88888]"
        }`}
      >
        {streaming
          ? "reading…"
          : button.over > 0
            ? `max ${MAX_DISHES} dishes — uncheck ${button.over}`
            : button.n > 0 && button.short > 0
              ? `pick ${button.short} more (min ${MIN_DISHES})`
              : `add ${button.n} ${button.n === 1 ? "dish" : "dishes"}`}
      </button>
    </BottomSheet>
  );
}
