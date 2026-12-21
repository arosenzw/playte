"use client";

import { useEffect, type ReactNode } from "react";

/** A bottom sheet over a dimmed backdrop. Tapping the backdrop or pressing Escape calls onClose. */
export default function BottomSheet({
  onClose,
  children,
  label,
  tall = false,
}: {
  onClose: () => void;
  children: ReactNode;
  label: string;
  tall?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={label}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[rgba(40,30,20,0.45)] cursor-default" />
      <div
        className={`relative w-full max-w-md mx-auto bg-[#FFF8E8] rounded-t-3xl flex flex-col px-5 pt-2.5 pb-7 ${
          tall ? "h-[85dvh]" : "max-h-[85dvh]"
        }`}
      >
        <span className="self-center w-10 h-[5px] rounded-full bg-[#D9CDB2]" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

export function CloseButton({ onClick, label = "Close" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="w-11 h-11 -mr-2.5 flex items-center justify-center">
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#4B4B4B" strokeWidth="2" strokeLinecap="round">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  );
}
