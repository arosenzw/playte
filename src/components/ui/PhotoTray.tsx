"use client";

import { useState } from "react";
import { MAX_IMAGES } from "@/lib/menu/photoLimits";
import BottomSheet, { CloseButton } from "./BottomSheet";

export interface TrayPhoto {
  id: string;
  file: File;
  url: string;
}

/** Gather every menu page (or the receipt) before anything is read. */
export default function PhotoTray({
  photos,
  onAddPhotos,
  onRemove,
  onRead,
  onClose,
}: {
  photos: TrayPhoto[];
  onAddPhotos: () => void;
  onRemove: (id: string) => void;
  onRead: () => void;
  onClose: () => void;
}) {
  const [zoomed, setZoomed] = useState<TrayPhoto | null>(null);
  const full = photos.length >= MAX_IMAGES;

  return (
    <BottomSheet onClose={onClose} label="Add photos">
      <div className="flex items-center justify-between mt-2.5">
        <h2 className="text-[#FE392D] text-[22px] font-bold">add all your menu pages</h2>
        <CloseButton onClick={onClose} />
      </div>
      <p className="text-[#6B7280] text-[13px] italic">or your receipt</p>

      <div className="grid grid-cols-3 gap-2.5 mt-4 overflow-y-auto min-h-0">
        {photos.map((p, i) => (
          <div key={p.id} className="relative aspect-[3/4]">
            <button type="button" onClick={() => setZoomed(p)} className="w-full h-full" aria-label={`View photo ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="" className="w-full h-full object-cover rounded-xl" />
            </button>
            <button
              type="button"
              onClick={() => onRemove(p.id)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute top-1 right-1 w-8 h-8 rounded-full bg-black/55 text-white text-lg leading-none flex items-center justify-center"
            >
              ×
            </button>
          </div>
        ))}
        {!full && (
          <button
            type="button"
            onClick={onAddPhotos}
            className="aspect-[3/4] rounded-xl border-2 border-dashed border-[#FCCC75] flex flex-col items-center justify-center text-[#4B4B4B] text-sm font-semibold gap-1"
          >
            <span className="text-3xl leading-none text-[#C8A050]">+</span>
            add photos
          </button>
        )}
      </div>
      {full && <p className="text-[#9CA3AF] text-xs italic text-center mt-2">{MAX_IMAGES} photos max</p>}

      <button
        type="button"
        onClick={onRead}
        disabled={photos.length === 0}
        className={`mt-5 w-full rounded-full py-[18px] text-white text-xl font-semibold ${
          photos.length ? "bg-[#FE392D]" : "bg-[#F88888]"
        }`}
      >
        read menu ({photos.length} {photos.length === 1 ? "photo" : "photos"})
      </button>

      {zoomed && (
        <button
          type="button"
          onClick={() => setZoomed(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          aria-label="Close photo"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoomed.url} alt="" className="max-w-full max-h-full object-contain rounded-lg" />
        </button>
      )}
    </BottomSheet>
  );
}
