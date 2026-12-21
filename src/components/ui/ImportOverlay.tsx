"use client";

import { useEffect, useState } from "react";

/** Full-screen wait while photos upload or a website is read, until the first dish arrives. */
export default function ImportOverlay({
  title,
  message,
  thumbnails = [],
  progress,
  slowNoteAfterMs,
  onCancel,
}: {
  title: string;
  message?: string;
  thumbnails?: string[];
  /** 0–1 while uploading; undefined once uploaded. */
  progress?: number;
  slowNoteAfterMs?: number;
  onCancel: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!slowNoteAfterMs) return;
    const t = setTimeout(() => setSlow(true), slowNoteAfterMs);
    return () => clearTimeout(t);
  }, [slowNoteAfterMs]);

  return (
    <div className="fixed inset-0 z-50 bg-[#FFF8E8] flex flex-col items-center justify-center px-8 text-center" role="status" aria-live="polite">
      {thumbnails.length > 0 && (
        <div className="flex justify-center -space-x-6 mb-8">
          {thumbnails.slice(0, 5).map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={src}
              src={src}
              alt=""
              className="w-20 h-24 object-cover rounded-xl border-4 border-white shadow-md"
              style={{ transform: `rotate(${(i - (Math.min(thumbnails.length, 5) - 1) / 2) * 6}deg)` }}
            />
          ))}
        </div>
      )}
      <h2 className="text-[#FE392D] text-2xl font-bold">{title}</h2>
      {progress !== undefined ? (
        <div className="w-full max-w-xs h-2 rounded-full bg-[#FCCC75]/40 mt-5 overflow-hidden" aria-label="Upload progress">
          <div className="h-full bg-[#FE392D] transition-[width] duration-200" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : (
        <div className="flex gap-1.5 mt-5" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className="w-2.5 h-2.5 rounded-full bg-[#FE392D] animate-bounce" style={{ animationDelay: `${i * 150}ms` }} />
          ))}
        </div>
      )}
      {message && <p className="text-[#6B7280] text-sm mt-4">{message}</p>}
      {slow && <p className="text-[#9CA3AF] text-xs italic mt-2">menus can take up to a minute</p>}
      <button type="button" onClick={onCancel} className="mt-10 text-[#6B7280] text-base font-semibold underline underline-offset-4 px-6 py-3">
        cancel
      </button>
    </div>
  );
}
