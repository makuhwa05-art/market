import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Check,
  Eye,
  Heart,
  MapPin,
  MessageCircle,
  MessageSquare,
  Share2,
  Sparkles,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { MediaAttachment, SocialFeedItem } from '../types';
import { formatDisplayName } from '../utils/displayName';
import {
  buildCategoryWhatsAppUrl,
  formatTimeAgo,
  WHATSAPP_CHAT_BUTTON_LABEL,
} from '../utils/whatsapp';
import { MediaViewerModal } from './MediaViewerModal';
import { LinkifiedText } from './LinkifiedText';
import { LinkPreviewCard } from './LinkPreviewCard';
import { buildInstantWhatsappPreview } from '../utils/linkUtils';

interface SharedPostModalProps {
  item: SocialFeedItem;
  currentUserId: number | null;
  onClose: () => void;
  onViewProfile: (userId: number) => void;
  onMessageAuthor: (userId: number) => void;
  onRequireAuth?: () => void;
}

export function SharedPostModal({
  item,
  currentUserId,
  onClose,
  onViewProfile,
  onMessageAuthor,
  onRequireAuth,
}: SharedPostModalProps) {
  const [copied, setCopied] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [viewsCount, setViewsCount] = useState<number>(item.viewsCount ?? 0);

  const authorName = formatDisplayName(item.authorName, 'BLUEYAD Member');
  const isOwner = currentUserId !== null && item.authorId === currentUserId;
  const mediaList: MediaAttachment[] =
    item.media && item.media.length > 0
      ? item.media
      : (item.images ?? []).map((url) => ({ type: 'image' as const, url }));

  useEffect(() => {
    setViewsCount(item.viewsCount ?? 0);
    fetch('/api/feed/view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetType: 'social', targetId: item.targetId }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.viewsCount === 'number') setViewsCount(d.viewsCount);
      })
      .catch(() => {});
  }, [item.targetId, item.viewsCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && viewerIndex === null) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, viewerIndex]);

  const handleCopyShareLink = async () => {
    const shareUrl = `${window.location.origin}/post/${encodeURIComponent(item.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${authorName} on BLUEYAD`,
          text: (item.content || '').slice(0, 140),
          url: shareUrl,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // User dismissed share sheet
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Shared post by ${authorName}`}
    >
      <div
        className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-200 bg-slate-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Shared Post
            </span>
            {item.isSponsored && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                Sponsored
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-200/70 transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Share
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close shared post"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => item.authorId && onViewProfile(item.authorId)}
              className="w-11 h-11 rounded-full overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0"
            >
              {item.authorAvatar ? (
                <img
                  src={item.authorAvatar}
                  alt={authorName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <UserIcon className="w-5 h-5 text-slate-400" aria-hidden="true" />
              )}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => item.authorId && onViewProfile(item.authorId)}
                  className="font-bold text-slate-900 hover:text-[#1877F2] hover:underline truncate"
                >
                  {authorName}
                </button>
                {item.authorVerified && (
                  <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" aria-label="Verified" />
                )}
              </div>
              <p className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                <span>{formatTimeAgo(item.createdAt)}</span>
                {item.location && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-0.5">
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      {item.location}
                    </span>
                  </>
                )}
                {item.categoryLabel && (
                  <>
                    <span>·</span>
                    <span className="font-medium text-[#1455B8]">{item.categoryLabel}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          {item.content && (
            <p className="text-[15px] text-slate-800 whitespace-pre-line leading-relaxed break-words">
              <LinkifiedText text={item.content} />
            </p>
          )}

          {(() => {
            const previewToShow =
              item.linkPreview ??
              (item.content ? buildInstantWhatsappPreview(item.content) : null);
            return previewToShow ? <LinkPreviewCard preview={previewToShow} /> : null;
          })()}

          {(() => {
            const rawWa =
              item.itemType !== 'single'
                ? item.whatsapp ||
                  (item.rawItem && 'whatsapp' in item.rawItem ? item.rawItem.whatsapp : null)
                : null;
            const waHref =
              item.itemType !== 'single'
                ? item.whatsappUrl ||
                  (item.rawItem && 'whatsappUrl' in item.rawItem ? item.rawItem.whatsappUrl : null) ||
                  buildCategoryWhatsAppUrl(rawWa, item.itemType, item.categoryLabel)
                : null;

            if (mediaList.length === 0) {
              if (!waHref) return null;
              return (
                <div>
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#25D366] hover:bg-[#1EBE5D] active:bg-[#1AA64F] text-white text-xs sm:text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {WHATSAPP_CHAT_BUTTON_LABEL}
                  </a>
                </div>
              );
            }

            const attachedWaButton = waHref ? (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[42px] px-3.5 bg-[#25D366] hover:bg-[#1EBE5D] active:bg-[#1AA64F] text-white text-xs sm:text-sm font-semibold tracking-wide inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                {WHATSAPP_CHAT_BUTTON_LABEL}
              </a>
            ) : null;

            if (mediaList.length === 1 && mediaList[0].type === 'image') {
              const singleImg = mediaList[0];
              return (
                <div className="flex flex-col items-center">
                  <div className="inline-flex flex-col max-w-full min-w-[200px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                    <button
                      type="button"
                      onClick={() => setViewerIndex(0)}
                      className="block hover:opacity-95 transition-opacity bg-slate-100"
                    >
                      <img
                        src={singleImg.url}
                        alt={`${authorName} post media 1`}
                        className="block max-w-full w-auto h-auto max-h-[420px] object-contain"
                      />
                    </button>
                    {attachedWaButton}
                  </div>
                </div>
              );
            }

            return (
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                <div
                  className={`grid gap-1 ${
                    mediaList.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                  }`}
                >
                  {mediaList.map((m, idx) =>
                    m.type === 'video' ? (
                      <div
                        key={`${m.url}-${idx}`}
                        className="bg-slate-950 aspect-video"
                      >
                        <video
                          src={m.url}
                          poster={m.thumbnailUrl || undefined}
                          controls
                          playsInline
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <button
                        key={`${m.url}-${idx}`}
                        type="button"
                        onClick={() => setViewerIndex(idx)}
                        className="block bg-slate-100 hover:opacity-95 transition-opacity"
                      >
                        <img
                          src={m.url}
                          alt={`${authorName} post media ${idx + 1}`}
                          className={`w-full object-cover ${
                            mediaList.length === 1 ? 'max-h-[420px]' : 'h-48'
                          }`}
                        />
                      </button>
                    )
                  )}
                </div>
                {attachedWaButton}
              </div>
            );
          })()}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <div className="flex items-center gap-4 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Heart className="w-3.5 h-3.5 text-rose-500" aria-hidden="true" />
                {item.likesCount}
              </span>
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                {item.commentsCount}
              </span>
              <span className="inline-flex items-center gap-1">
                <Share2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                {item.sharesCount}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              {viewsCount} views
            </span>
          </div>
        </div>

        <div className="p-4 sm:px-5 border-t border-slate-200 bg-white flex flex-col sm:flex-row gap-2.5 pb-safe">
          {item.authorId && (
            <button
              type="button"
              onClick={() => onViewProfile(item.authorId!)}
              className="flex-1 min-h-[44px] px-4 rounded-xl border border-slate-300 text-slate-800 hover:bg-slate-50 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <UserIcon className="w-4 h-4" aria-hidden="true" />
              View Profile
            </button>
          )}
          {!isOwner && item.authorId && (
            <button
              type="button"
              onClick={() => {
                if (!currentUserId && onRequireAuth) {
                  onRequireAuth();
                } else {
                  onMessageAuthor(item.authorId!);
                }
              }}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              {currentUserId ? `Message ${authorName.split(' ')[0]}` : 'Sign in to Chat'}
            </button>
          )}
        </div>
      </div>

      {viewerIndex !== null && (
        <MediaViewerModal
          items={mediaList}
          initialIndex={viewerIndex}
          title={`${authorName} on BLUEYAD`}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </div>
  );
}
