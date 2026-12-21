"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_DISH_NAME_LENGTH, MAX_DISHES, MIN_DISHES } from "@/lib/dishLimits";
import { dishKey, type DishEntry, type NewDish } from "@/lib/menu/dishList";
import { suggestItems, type KnownMenuItem } from "@/lib/menu/suggest";
import type { Category } from "@/lib/menu/scanSchema";
import DishChips from "./DishChips";

/** Option 3: a full-screen page for typing dishes, with suggestions from the restaurant's known dishes. */
export default function ManualDishEntry({
  dishes,
  known,
  onAdd,
  onRename,
  onRemove,
  onDone,
}: {
  dishes: DishEntry[];
  known: KnownMenuItem[];
  /** Returns a message when the dish wasn't added (a duplicate, or the list is full). */
  onAdd: (dish: NewDish) => string | null;
  onRename: (id: string, name: string) => boolean;
  onRemove: (id: string) => void;
  onDone: () => void;
}) {
  const [input, setInput] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const full = dishes.length >= MAX_DISHES;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const onList = useMemo(() => new Set(dishes.map((d) => dishKey(d.name))), [dishes]);
  const suggestions = useMemo(() => suggestItems(known, input, { exclude: onList }), [known, input, onList]);

  function add(dish: NewDish) {
    const refused = onAdd(dish);
    setNote(refused);
    if (!refused) setInput("");
    inputRef.current?.focus();
  }

  function addTyped() {
    if (!input.trim()) return;
    add({ name: input, menuItemId: null, category: null, source: "manual" });
  }

  return (
    <div className="fixed inset-0 z-30 bg-[#FFF8E8] flex flex-col items-center px-6 pt-5 pb-8">
      <div className="w-full max-w-sm flex items-center justify-between">
        <button type="button" onClick={onDone} aria-label="Back" className="w-11 h-11 -ml-2.5 flex items-center justify-center">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4B4B4B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <span className="text-[#6B7280] text-sm">
          {dishes.length} of {MAX_DISHES} dishes
        </span>
      </div>

      <div className="w-full max-w-sm flex-1 min-h-0 flex flex-col mt-2">
        <h1 className="text-[#FE392D] text-3xl font-bold text-center">type your dishes</h1>
        <p className="text-[#6B7280] text-sm italic text-center mt-1">don&apos;t forget bread, drinks and desserts</p>
        <p className="text-[#9CA3AF] text-xs italic text-center mt-1">
          {dishes.length < MIN_DISHES
            ? `min ${MIN_DISHES} dishes · ${MIN_DISHES - dishes.length} more to go`
            : `min ${MIN_DISHES} dishes ✓`}
        </p>

        <div className="relative mt-5">
          <input
            ref={inputRef}
            type="text"
            value={input}
            disabled={full}
            onChange={(e) => {
              setInput(e.target.value);
              setNote(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTyped();
              }
            }}
            placeholder={full ? `${MAX_DISHES} dishes max` : "enter items"}
            maxLength={MAX_DISH_NAME_LENGTH}
            aria-label="Dish name"
            aria-autocomplete="list"
            className="w-full bg-[#FCCC75] text-[#6B7280] placeholder-[#C8A050] text-xl font-semibold text-center py-4 pl-6 pr-14 rounded-2xl outline-none uppercase disabled:opacity-60"
          />
          <button
            type="button"
            onClick={addTyped}
            disabled={!input.trim() || full}
            className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/50 text-[#6B7280] text-2xl font-bold flex items-center justify-center disabled:opacity-30"
            aria-label="Add dish"
          >
            +
          </button>
        </div>

        {input.trim() && !full && (
          <ul className="mt-2 bg-white rounded-2xl border-2 border-[#F0E4C8] overflow-hidden" role="listbox" aria-label="Suggestions">
            {suggestions.map((s) => (
              <li key={s.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => add({ name: s.name, menuItemId: s.id, category: s.category as Category, source: "manual" })}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left border-b border-[#F5ECD8]"
                >
                  <span className="text-[#4B4B4B] text-[15px] font-medium">{s.name}</span>
                  <span className="text-[#9CA3AF] text-xs flex-none">on the menu</span>
                </button>
              </li>
            ))}
            <li role="option" aria-selected={false}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={addTyped}
                className="w-full px-4 py-3 text-left text-[#6B7280] text-[15px]"
              >
                add “<span className="text-[#4B4B4B] font-medium">{input.trim()}</span>” as typed
              </button>
            </li>
          </ul>
        )}
        {note && (
          <p className="text-center text-[#FE392D] text-xs mt-2" role="alert">
            {note}
          </p>
        )}

        <div className="flex items-center justify-between mt-6 mb-2">
          <h2 className="text-[#4B4B4B] text-sm font-semibold">your dishes</h2>
          {dishes.length > 0 && <span className="text-[#9CA3AF] text-xs">tap to rename</span>}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {dishes.length === 0 ? (
            <p className="text-[#9CA3AF] text-sm italic">nothing yet</p>
          ) : (
            <DishChips dishes={dishes} onRename={onRename} onRemove={onRemove} />
          )}
        </div>
      </div>

      <div className="w-full max-w-sm mt-4">
        {/* Like "next", "done" stays greyed until the list has the minimum number of dishes. */}
        <button
          type="button"
          onClick={onDone}
          disabled={dishes.length < MIN_DISHES}
          className={`w-full text-white text-2xl font-semibold py-5 rounded-full ${
            dishes.length >= MIN_DISHES ? "bg-[#FE392D]" : "bg-[#F88888]"
          }`}
        >
          done
        </button>
      </div>
    </div>
  );
}
