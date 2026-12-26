import { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Eye,
  Film,
  Heart,
  Maximize2,
  MessageSquare,
  Pause,
  Play,
  Share2,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MediaAttachment, ReactionType, SocialFeedItem } from '../types';
import { resolveAssetUrl } from '../utils/assetResolver';
import { formatTimeAgo } from '../utils/whatsapp';
import { LinkifiedText } from './LinkifiedText';

interface ReelsFeedProps {
  items: SocialFeedItem[];
  currentUserId?: number | null;
  followPendingByAuthor: Record<number, boolean>;
  onFollowToggle: (authorId: number) => void;
  onReact: (item: SocialFeedItem, reactionType?: ReactionType) => void;
  onOpenComments: (item: SocialFeedItem) => void;
  onShare: (item: SocialFeedItem) => void;
  onOpenPublicProfile?: (userId: number) => void;
  onTrackView: (item: SocialFeedItem) => void;
  onExpandVideo: (media: MediaAttachment[], index: number, title: string) => void;
  onShowAllFeed: () => void;
}

function ReelCard({
  item,
  videoAttachment,
  mediaIndex,
  allMedia,
  isActive,
  currentUserId,
  followPending,
  onFollowToggle,
  onReact,
  onOpenComments,
  onShare,
  onOpenPublicProfile,
  onTrackView,
  onExpandVideo,
  onBecomeVisible,
}: {
  item: SocialFeedItem;
  videoAttachment: MediaAttachment;
  mediaIndex: number;
  allMedia: MediaAttachment[];
  isActive: boolean;
  currentUserId?: number | null;
  followPending: boolean;
  onFollowToggle: (authorId: number) => void;
  onReact: (item: SocialFeedItem, reactionType?: ReactionType) => void;
  onOpenComments: (item: SocialFeedItem) => void;
  onShare: (item: SocialFeedItem) => void;
  onOpenPublicProfile?: (userId: number) => void;
  onTrackView: (item: SocialFeedItem) => void;
  onExpandVideo: (media: MediaAttachment[], index: number, title: string) => void;
  onBecomeVisible: (itemId: string) => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [manualPaused, setManualPaused] = useState(false);
  const viewedRef = useRef(false);

  const src = resolveAssetUrl(videoAttachment.url) || videoAttachment.url;
  const poster = videoAttachment.thumbnailUrl
    ? resolveAssetUrl(videoAttachment.thumbnailUrl) ?? undefined
    : undefined;

  useEffect(() => {
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
            onBecomeVisible(item.id);
            if (!viewedRef.current && item.targetId > 0) {
              viewedRef.current = true;
              onTrackView(item);
            }
            break;
          }
        }
      },
      { threshold: [0.65] }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [item, onBecomeVisible, onTrackView]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isActive && !manualPaused) {
      video
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      video.pause();
      setPlaying(false);
    }
  }, [isActive, manualPaused]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      setManualPaused(false);
      video
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      setManualPaused(true);
      video.pause();
      setPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !muted;
    video.muted = nextMuted;
    setMuted(nextMuted);
  };

  return (
    <div
      ref={cardRef}
      className="snap-start relative flex flex-col justify-between min-h-[72vh] sm:min-h-[540px] max-h-[80vh] bg-[#0B1220] text-white overflow-hidden border-b border-slate-800/80 last:border-b-0"
    >
      {/* Video Stage — centered 9:16 portrait or full-aspect video without forced cropping */}
      <div className="relative flex-1 flex items-center justify-center min-h-0 bg-black">
        <video
          ref={videoRef}
          src={src}
          poster={poster}
          muted={muted}
          playsInline
          loop
          preload={isActive ? 'metadata' : 'none'}
          onClick={togglePlay}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          className="max-h-[68vh] w-full h-full object-contain cursor-pointer"
        />

        {!playing && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Play reel"
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-[#1877F2]/90 hover:bg-[#1455B8] text-white flex items-center justify-center shadow-lg transition-transform hover:scale-105"
          >
            <Play className="w-7 h-7 fill-white ml-0.5" aria-hidden="true" />
          </button>
        )}

        {/* Top-Right Playback Controls */}
        <div className="absolute top-3 right-3 flex items-center gap-2 z-10">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause reel' : 'Play reel'}
            className="min-h-[40px] min-w-[40px] rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center border border-white/15"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute reel' : 'Mute reel'}
            className="min-h-[40px] min-w-[40px] rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center border border-white/15"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => onExpandVideo(allMedia, mediaIndex, item.authorName)}
            aria-label="Open full screen reel"
            className="min-h-[40px] min-w-[40px] rounded-full bg-slate-900/75 hover:bg-slate-900 text-white flex items-center justify-center border border-white/15"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>

        {/* Right Side Engagement Rail */}
        <div className="absolute right-3 bottom-4 flex flex-col items-center gap-3 z-10">
          <button
            type="button"
            onClick={() => onReact(item, item.myReaction || 'like')}
            aria-label="React to reel"
            className="flex flex-col items-center gap-0.5 text-white group"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center border transition-colors ${
                item.likedByMe
                  ? 'bg-[#1877F2] border-[#1877F2] text-white'
                  : 'bg-slate-900/75 border-white/20 hover:bg-slate-900'
              }`}
            >
              <Heart className={`w-5 h-5 ${item.likedByMe ? 'fill-white' : ''}`} />
            </span>
            <span className="text-[11px] font-bold tabular-nums drop-shadow">{item.likesCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(item)}
            aria-label="Open reel comments"
            className="flex flex-col items-center gap-0.5 text-white"
          >
            <span className="w-11 h-11 rounded-full bg-slate-900/75 border border-white/20 hover:bg-slate-900 flex items-center justify-center transition-colors">
              <MessageSquare className="w-5 h-5" />
            </span>
            <span className="text-[11px] font-bold tabular-nums drop-shadow">
              {item.commentsCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onShare(item)}
            aria-label="Share reel"
            className="flex flex-col items-center gap-0.5 text-white"
          >
            <span className="w-11 h-11 rounded-full bg-slate-900/75 border border-white/20 hover:bg-slate-900 flex items-center justify-center transition-colors">
              <Share2 className="w-5 h-5" />
            </span>
            <span className="text-[11px] font-bold tabular-nums drop-shadow">{item.sharesCount}</span>
          </button>

          <div className="flex flex-col items-center gap-0.5 text-slate-200">
            <span className="w-11 h-11 rounded-full bg-slate-900/65 border border-white/15 flex items-center justify-center">
              <Eye className="w-4 h-4" />
            </span>
            <span className="text-[11px] font-bold tabular-nums drop-shadow">
              {item.viewsCount ?? 0}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Creator & Caption Footer */}
      <div className="px-4 py-3 bg-gradient-to-t from-slate-950 via-slate-950/90 to-slate-950/75 border-t border-slate-800/70 space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (item.authorId > 0 && onOpenPublicProfile) {
                  onOpenPublicProfile(item.authorId);
                }
              }}
              className="text-sm font-bold text-white hover:text-[#60A5FA] inline-flex items-center gap-1.5 truncate"
            >
              <span className="truncate">{item.authorName}</span>
              {item.authorVerified && <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />}
            </button>
            <span className="text-[11px] text-slate-300 whitespace-nowrap">
              {item.location} · {formatTimeAgo(item.createdAt)}
            </span>
          </div>

          {item.authorId > 0 && currentUserId !== item.authorId && (
            <button
              type="button"
              disabled={followPending}
              onClick={() => onFollowToggle(item.authorId)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                item.authorFollowedByMe
                  ? 'bg-white/15 text-white hover:bg-white/25'
                  : 'bg-[#1877F2] hover:bg-[#1455B8] text-white'
              }`}
            >
              {item.authorFollowedByMe ? (
                <>
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Following
                </>
              ) : (
                <>
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  Follow
                </>
              )}
            </button>
          )}
        </div>

        {item.content && (
          <p className="text-xs sm:text-sm text-slate-200 line-clamp-2 leading-relaxed pr-12 break-words">
            <LinkifiedText text={item.content} variant="onDark" />
          </p>
        )}
      </div>
    </div>
  );
}

export function ReelsFeed({
  items,
  currentUserId = null,
  followPendingByAuthor,
  onFollowToggle,
  onReact,
  onOpenComments,
  onShare,
  onOpenPublicProfile,
  onTrackView,
  onExpandVideo,
  onShowAllFeed,
}: ReelsFeedProps) {
  const reelEntries = items
    .map((item) => {
      const allMedia = Array.isArray(item.media) ? item.media : [];
      const mediaIndex = allMedia.findIndex((m) => m.type === 'video');
      if (mediaIndex < 0) return null;
      return { item, videoAttachment: allMedia[mediaIndex], mediaIndex, allMedia };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const [activeId, setActiveId] = useState<string | null>(reelEntries[0]?.item.id ?? null);

  useEffect(() => {
    if (reelEntries.length > 0 && (!activeId || !reelEntries.some((r) => r.item.id === activeId))) {
      setActiveId(reelEntries[0].item.id);
    }
  }, [reelEntries, activeId]);

  if (reelEntries.length === 0) {
    return (
      <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-[#EAF3FF] text-[#1877F2] flex items-center justify-center mx-auto">
          <Film className="w-6 h-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-bold text-[#14213D]">No video Reels yet</h3>
        <p className="text-xs text-[#64748B] max-w-md mx-auto">
          Upload a video using the post composer above to appear in BLUEYAD Reels, or browse all
          community posts.
        </p>
        <button
          type="button"
          onClick={onShowAllFeed}
          className="min-h-[42px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold transition-colors"
        >
          Back to All Feed
        </button>
      </div>
    );
  }

  return (
    <div className="snap-y snap-mandatory max-h-[82vh] overflow-y-auto scroll-smooth-touch rounded-2xl border border-[#E5EAF1] bg-[#0B1220]">
      {reelEntries.map(({ item, videoAttachment, mediaIndex, allMedia }) => (
        <ReelCard
          key={item.id}
          item={item}
          videoAttachment={videoAttachment}
          mediaIndex={mediaIndex}
          allMedia={allMedia}
          isActive={activeId === item.id}
          currentUserId={currentUserId}
          followPending={Boolean(followPendingByAuthor[item.authorId])}
          onFollowToggle={onFollowToggle}
          onReact={onReact}
          onOpenComments={onOpenComments}
          onShare={onShare}
          onOpenPublicProfile={onOpenPublicProfile}
          onTrackView={onTrackView}
          onExpandVideo={onExpandVideo}
          onBecomeVisible={setActiveId}
        />
      ))}
    </div>
  );
}
