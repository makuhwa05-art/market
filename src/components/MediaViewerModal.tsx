import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { MediaAttachment } from '../types';
import { resolveAssetUrl } from '../utils/assetResolver';

interface MediaViewerModalProps {
  items: MediaAttachment[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
}

export function MediaViewerModal({
  items,
  initialIndex = 0,
  title,
  onClose,
}: MediaViewerModalProps) {
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    setIndex(Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1))));
  }, [initialIndex, items.length]);

  useEffect(() => {
    if (items.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        setIndex((prev) => (prev - 1 + items.length) % items.length);
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        setIndex((prev) => (prev + 1) % items.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, onClose]);

  if (items.length === 0) return null;

  const active = items[index] ?? items[0];
  const resolvedUrl = resolveAssetUrl(active.url) || active.url;
  const resolvedThumb = active.thumbnailUrl ? resolveAssetUrl(active.thumbnailUrl) : undefined;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/95 backdrop-blur-xs flex flex-col justify-between p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Full screen media viewer'}
    >
      {/* Top Bar */}
      <div
        className="flex items-center justify-between gap-3 text-white z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex items-center gap-2.5">
          {items.length > 1 && (
            <span className="px-2.5 py-1 rounded-lg bg-white/15 text-xs font-bold tabular-nums">
              {index + 1} / {items.length}
            </span>
          )}
          {title && (
            <p className="text-xs sm:text-sm font-medium text-slate-200 truncate">{title}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close full-screen viewer"
          className="min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Media Stage — uses object-contain so portrait/landscape/square photos are NEVER cropped */}
      <div
        className="relative flex-1 flex items-center justify-center min-h-0 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        {active.type === 'video' ? (
          <video
            key={resolvedUrl}
            src={resolvedUrl}
            poster={resolvedThumb}
            controls
            autoPlay
            playsInline
            className="max-h-[82vh] max-w-full w-auto h-auto object-contain rounded-xl bg-black"
          />
        ) : (
          <img
            key={resolvedUrl}
            src={resolvedUrl}
            alt={title || `Photo ${index + 1}`}
            referrerPolicy="no-referrer"
            className="max-h-[82vh] max-w-full w-auto h-auto object-contain rounded-xl select-none"
          />
        )}

        {items.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous media"
              onClick={() => setIndex((prev) => (prev - 1 + items.length) % items.length)}
              className="absolute left-1 sm:left-4 top-1/2 -translate-y-1/2 min-h-[48px] min-w-[48px] rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center border border-white/20 transition-colors"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            <button
              type="button"
              aria-label="Next media"
              onClick={() => setIndex((prev) => (prev + 1) % items.length)}
              className="absolute right-1 sm:right-4 top-1/2 -translate-y-1/2 min-h-[48px] min-w-[48px] rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center border border-white/20 transition-colors"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </>
        )}
      </div>

      {/* Thumbnail Strip */}
      {items.length > 1 && (
        <div
          className="flex items-center justify-center gap-2 overflow-x-auto pb-1 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((item, idx) => {
            const thumb = resolveAssetUrl(item.thumbnailUrl || item.url) || item.url;
            return (
              <button
                key={`${item.url}-${idx}`}
                type="button"
                onClick={() => setIndex(idx)}
                className={`w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 bg-slate-900 ${
                  idx === index ? 'border-[#1877F2]' : 'border-white/25 opacity-70 hover:opacity-100'
                }`}
              >
                {item.type === 'video' && !item.thumbnailUrl ? (
                  <span className="text-[10px] font-bold text-white flex items-center justify-center h-full">
                    VIDEO
                  </span>
                ) : (
                  <img src={thumb} alt="" className="w-full h-full object-contain" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
