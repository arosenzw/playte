"use client";

import { useState } from "react";
import { MAX_DISH_NAME_LENGTH } from "@/lib/dishLimits";
import type { DishEntry } from "@/lib/menu/dishList";

/** The dish list as chips: tap the name to rename it inline, × to remove it. */
export default function DishChips({
  dishes,
  onRename,
  onRemove,
}: {
  dishes: DishEntry[];
  /** Returns false when the new name is refused (empty or a duplicate). */
  onRename: (id: string, name: string) => boolean;
  onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [refused, setRefused] = useState(false);

  function commit(id: string) {
    if (onRename(id, draft)) {
      setEditing(null);
      setRefused(false);
    } else {
      setRefused(true);
    }
  }

  return (
    <ul className="flex flex-wrap gap-2" aria-label="Your dishes">
      {dishes.map((d) => (
        <li
          key={d.id}
          className="flex items-center bg-white border-2 border-[#FCCC75] rounded-full pl-4 pr-1 min-h-[40px] max-w-full"
        >
          {editing === d.id ? (
            <input
              autoFocus
              value={draft}
              maxLength={MAX_DISH_NAME_LENGTH}
              aria-label={`Rename ${d.name}`}
              aria-invalid={refused}
              onChange={(e) => {
                setDraft(e.target.value);
                setRefused(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit(d.id);
                if (e.key === "Escape") setEditing(null);
              }}
              onBlur={() => {
                // Leaving the field keeps a valid new name and quietly drops an invalid one.
                onRename(d.id, draft);
                setEditing(null);
              }}
              className={`bg-transparent outline-none text-[15px] text-[#4B4B4B] font-medium min-w-0 w-40 ${
                refused ? "text-[#FE392D]" : ""
              }`}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditing(d.id);
                setDraft(d.name);
                setRefused(false);
              }}
              className="text-[15px] text-[#4B4B4B] font-medium text-left break-words min-w-0"
              aria-label={`Rename ${d.name}`}
            >
              {d.name}
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (editing === d.id) setEditing(null);
              onRemove(d.id);
            }}
            className="w-9 h-9 flex-none flex items-center justify-center text-[#9CA3AF] text-xl leading-none"
            aria-label={`Remove ${d.name}`}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
