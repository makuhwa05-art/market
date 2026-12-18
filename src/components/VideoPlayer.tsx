import { useEffect, useRef, useState } from 'react';
import { Maximize2, Pause, Play, Trash2, Volume2, VolumeX } from 'lucide-react';
import { resolveAssetUrl, resolveThumbUrl } from '../utils/assetResolver';

interface VideoPlayerProps {
  src: string;
  poster?: string | null;
  className?: string;
  onExpand?: () => void;
  onDelete?: () => void;
}

export function VideoPlayer({
  src,
  poster,
  className = '',
  onExpand,
  onDelete,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [failed, setFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);

  const resolvedSrc = resolveAssetUrl(src) || src;
  const resolvedPoster = poster ? resolveThumbUrl(poster, 480) ?? resolveAssetUrl(poster) : undefined;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setNearViewport(true);
          } else {
            const videoEl = videoRef.current;
            if (videoEl && !videoEl.paused) {
              videoEl.pause();
            }
          }
        }
      },
      { rootMargin: '200px 0px', threshold: 0.1 }
    );

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    const next = !muted;
    el.muted = next;
    setMuted(next);
  };

  const handleFullscreen = () => {
    if (onExpand) {
      onExpand();
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  };

  if (failed) {
    return (
      <div className="rounded-xl bg-slate-900 text-slate-300 p-6 text-center text-xs">
        Video unavailable or could not be loaded.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative rounded-xl overflow-hidden bg-slate-950 border border-[#E5EAF1] group ${className}`}
    >
      <video
        ref={videoRef}
        src={nearViewport || playing ? resolvedSrc : undefined}
        poster={resolvedPoster}
        preload="none"
        muted={muted}
        playsInline
        controls
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
        className="w-full max-h-[440px] object-contain mx-auto bg-black aspect-video"
      />

      {/* Quick Top Controls (Play/Pause indicator, Mute/Unmute, Fullscreen, Delete) */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause video' : 'Play video'}
          className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white inline-flex items-center justify-center border border-white/15 text-xs font-semibold"
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute video' : 'Mute video'}
          className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white inline-flex items-center justify-center border border-white/15"
        >
          {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          onClick={handleFullscreen}
          aria-label="Fullscreen video"
          className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-slate-900/80 hover:bg-slate-900 text-white inline-flex items-center justify-center border border-white/15"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            aria-label="Remove video"
            className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-red-600/90 hover:bg-red-700 text-white inline-flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
