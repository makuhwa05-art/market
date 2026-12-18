import { useState } from 'react';
import { Home, ShoppingBag } from 'lucide-react';
import { resolveAssetUrl, resolveThumbUrl } from '../utils/assetResolver';

interface ListingImageProps {
  src?: string;
  alt: string;
  variant: 'market' | 'house';
  className?: string;
  photoCount?: number;
  priority?: boolean;
  thumbWidth?: 320 | 480 | 640;
}

export function ListingImage({
  src,
  alt,
  variant,
  className = '',
  photoCount = 0,
  priority = false,
  thumbWidth = 480,
}: ListingImageProps) {
  const [failedThumb, setFailedThumb] = useState(false);
  const [failedFull, setFailedFull] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const thumbSrc = resolveThumbUrl(src, thumbWidth);
  const fallbackSrc = resolveAssetUrl(src);
  const activeSrc = !failedThumb ? thumbSrc : fallbackSrc;

  if (!activeSrc || failedFull) {
    return (
      <div
        className={`relative aspect-[4/3] w-full overflow-hidden bg-[#F7F9FC] flex flex-col items-center justify-center text-slate-400 select-none ${className}`}
      >
        {variant === 'house' ? (
          <Home className="w-9 h-9 stroke-[1.5] text-slate-300" aria-hidden="true" />
        ) : (
          <ShoppingBag className="w-9 h-9 stroke-[1.5] text-slate-300" aria-hidden="true" />
        )}
        <span className="mt-1.5 text-xs font-medium text-slate-400">No photo added</span>
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-[4/3] w-full overflow-hidden bg-[#F7F9FC] flex items-center justify-center ${className}`}
    >
      <img
        src={activeSrc}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (!failedThumb && fallbackSrc && fallbackSrc !== thumbSrc) {
            setFailedThumb(true);
          } else {
            setFailedFull(true);
          }
        }}
        className={`w-full h-full object-contain transition-all duration-300 group-hover:scale-[1.015] ${
          loaded ? 'opacity-100' : 'opacity-85'
        }`}
      />
      {photoCount > 1 && (
        <span className="absolute bottom-2.5 right-2.5 bg-slate-900/75 text-white text-xs font-medium px-2 py-0.5 rounded-md tabular-nums">
          1 / {photoCount}
        </span>
      )}
    </div>
  );
}
