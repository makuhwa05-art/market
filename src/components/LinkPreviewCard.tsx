import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, MessageCircle, X } from 'lucide-react';
import type { LinkPreviewData } from '../types';
import { extractFirstUrl, isWhatsappUrl, toSafeHref } from '../utils/linkUtils';

interface LinkPreviewCardProps {
  preview: LinkPreviewData;
  onRemove?: () => void;
  compact?: boolean;
}

export function LinkPreviewCard({ preview, onRemove, compact = false }: LinkPreviewCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const safeUrl = toSafeHref(preview.url);
  if (!safeUrl) return null;

  const isWa = Boolean(preview.isWhatsapp || isWhatsappUrl(safeUrl));
  const safeImage = !imageFailed && preview.image ? toSafeHref(preview.image) : null;

  if (isWa) {
    return (
      <div className="relative rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50 transition-colors overflow-hidden">
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-3 p-3 sm:p-3.5 min-w-0"
        >
          <div className="w-11 h-11 rounded-xl bg-[#25D366] text-white flex items-center justify-center shrink-0 shadow-xs">
            <MessageCircle className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 pr-6">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
              <span>{preview.siteName || 'WhatsApp'}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate font-semibold normal-case text-emerald-600">
                {preview.domain}
              </span>
            </p>
            <p className="text-sm font-bold text-[#14213D] truncate leading-snug mt-0.5">
              {preview.title || 'Open WhatsApp Link'}
            </p>
            {preview.description && (
              <p className="text-xs text-[#475569] line-clamp-2 mt-0.5 leading-relaxed">
                {preview.description}
              </p>
            )}
          </div>
          <ExternalLink className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
        </a>
        {onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onRemove();
            }}
            aria-label="Remove link preview"
            className="absolute top-2 right-2 w-6 h-6 rounded-full bg-white/90 hover:bg-white border border-emerald-200 text-slate-600 hover:text-slate-900 flex items-center justify-center"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] hover:border-[#CFE2FF] transition-colors overflow-hidden">
      <a
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={(e) => e.stopPropagation()}
        className="block min-w-0 group"
      >
        {safeImage && !compact && (
          <div className="w-full max-h-56 overflow-hidden bg-slate-200/70 border-b border-[#E5EAF1]">
            <img
              src={safeImage}
              alt={preview.title || preview.domain}
              loading="lazy"
              decoding="async"
              onError={() => setImageFailed(true)}
              className="w-full h-44 sm:h-52 object-cover group-hover:scale-[1.01] transition-transform duration-200"
            />
          </div>
        )}
        <div className={`p-3 sm:p-3.5 flex items-start gap-3 ${safeImage && compact ? '' : ''}`}>
          {safeImage && compact ? (
            <img
              src={safeImage}
              alt={preview.title || preview.domain}
              loading="lazy"
              decoding="async"
              onError={() => setImageFailed(true)}
              className="w-16 h-16 rounded-lg object-cover border border-[#E5EAF1] shrink-0 bg-white"
            />
          ) : !safeImage ? (
            <div className="w-10 h-10 rounded-lg bg-[#EAF3FF] border border-[#CFE2FF] text-[#1455B8] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" aria-hidden="true" />
            </div>
          ) : null}

          <div className="min-w-0 flex-1 pr-6">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] truncate flex items-center gap-1">
              <span className="truncate">{preview.domain || preview.siteName}</span>
              <ExternalLink className="w-3 h-3 shrink-0 text-[#94A3B8]" aria-hidden="true" />
            </p>
            <p className="text-sm font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors line-clamp-2 leading-snug mt-0.5">
              {preview.title || preview.domain}
            </p>
            {preview.description && (
              <p className="text-xs text-[#64748B] line-clamp-2 mt-0.5 leading-relaxed">
                {preview.description}
              </p>
            )}
          </div>
        </div>
      </a>
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove();
          }}
          aria-label="Remove link preview"
          className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center shadow-xs"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export function LinkPreviewSkeleton() {
  return (
    <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3 flex items-center gap-3 animate-pulse">
      <div className="w-12 h-12 rounded-lg bg-slate-200 shrink-0" />
      <div className="flex-1 space-y-2 min-w-0">
        <div className="h-2.5 bg-slate-200 rounded w-1/4" />
        <div className="h-3.5 bg-slate-200 rounded w-2/3" />
        <div className="h-2.5 bg-slate-200 rounded w-1/2" />
      </div>
    </div>
  );
}

// Client-side memory cache so typing or editing posts never re-fetches the same URL repeatedly
const clientPreviewCache = new Map<string, LinkPreviewData | null>();

export function useAutoLinkPreview(
  text: string,
  initialPreview: LinkPreviewData | null = null
): {
  preview: LinkPreviewData | null;
  loading: boolean;
  dismissPreview: () => void;
  resetPreview: (next?: LinkPreviewData | null) => void;
} {
  const [preview, setPreview] = useState<LinkPreviewData | null>(initialPreview);
  const [loading, setLoading] = useState(false);
  const dismissedUrlRef = useRef<string | null>(null);
  const lastRequestedUrlRef = useRef<string | null>(initialPreview?.url ?? null);

  useEffect(() => {
    const detectedUrl = extractFirstUrl(text);
    if (!detectedUrl) {
      setPreview(null);
      setLoading(false);
      dismissedUrlRef.current = null;
      lastRequestedUrlRef.current = null;
      return;
    }

    if (dismissedUrlRef.current === detectedUrl) {
      return;
    }

    if (preview && preview.url === detectedUrl) {
      return;
    }

    if (lastRequestedUrlRef.current === detectedUrl && !preview) {
      return;
    }

    if (clientPreviewCache.has(detectedUrl)) {
      const cached = clientPreviewCache.get(detectedUrl) ?? null;
      setPreview(cached);
      setLoading(false);
      lastRequestedUrlRef.current = detectedUrl;
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      lastRequestedUrlRef.current = detectedUrl;
      try {
        const res = await fetch(`/api/link-preview?url=${encodeURIComponent(detectedUrl)}`);
        if (!res.ok) {
          clientPreviewCache.set(detectedUrl, null);
          if (!cancelled) setPreview(null);
          return;
        }
        const data = await res.json();
        const fetched = (data?.preview as LinkPreviewData) ?? null;
        clientPreviewCache.set(detectedUrl, fetched);
        if (!cancelled && dismissedUrlRef.current !== detectedUrl) {
          setPreview(fetched);
        }
      } catch {
        if (!cancelled) setPreview(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, preview]);

  const dismissPreview = () => {
    const detectedUrl = extractFirstUrl(text);
    dismissedUrlRef.current = detectedUrl || preview?.url || '__dismissed__';
    setPreview(null);
    setLoading(false);
  };

  const resetPreview = (next: LinkPreviewData | null = null) => {
    dismissedUrlRef.current = null;
    lastRequestedUrlRef.current = next?.url ?? null;
    setPreview(next);
    setLoading(false);
  };

  return { preview, loading, dismissPreview, resetPreview };
}
