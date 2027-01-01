import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Briefcase,
  Check,
  ExternalLink,
  Eye,
  Film,
  Flag,
  Heart,
  Home,
  ImagePlus,
  Languages,
  LayoutDashboard,
  MapPin,
  Maximize2,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Send,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  ThumbsUp,
  Trash2,
  UserCheck,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOnlineStatus, useRealtimeEvent } from '../hooks/useRealtimeAndPWA';
import type {
  FeedSortMode,
  MediaAttachment,
  ReactionSummary,
  ReactionType,
  SocialCategoryFilter,
  SocialComment,
  SocialFeedItem,
  TabType,
  UserQuotaStatus,
} from '../types';
import { resolveAssetUrl, resolveThumbUrl } from '../utils/assetResolver';
import { formatDisplayName } from '../utils/displayName';
import { compressImageFile } from '../utils/imageCompression';
import {
  enqueueOfflineAction,
  getCachedData,
  removeCachedKeysByPrefix,
  setCachedData,
} from '../utils/localCache';
import {
  buildCategoryWhatsAppUrl,
  formatShortDate,
  formatTimeAgo,
  normalizeInternationalPhone,
  WHATSAPP_CHAT_BUTTON_LABEL,
} from '../utils/whatsapp';
import { ListingImage } from './ListingImage';
import { LocationSelector, type LocationValue } from './LocationSelector';
import { MediaViewerModal } from './MediaViewerModal';
import { ReelsFeed } from './ReelsFeed';
import { VideoPlayer } from './VideoPlayer';
import { LinkifiedText } from './LinkifiedText';
import {
  LinkPreviewCard,
  LinkPreviewSkeleton,
  useAutoLinkPreview,
} from './LinkPreviewCard';
import { buildInstantWhatsappPreview } from '../utils/linkUtils';
import type { DetailSelection } from './DetailModal';

interface SocialFeedProps {
  refreshTrigger: number;
  savedKeys?: Set<string>;
  onToggleSave?: (targetType: 'job' | 'house' | 'market' | 'social', targetId: number) => void;
  onOpenPublicProfile?: (userId: number) => void;
  onOpenChat?: (userId: number) => void;
  onOpenDashboard?: () => void;
  onNavigateTab: (tab: TabType) => void;
  onOpenDetail: (selection: DetailSelection) => void;
  onOpenPostModal: () => void;
  onSponsorItem?: (item: SocialFeedItem) => void;
  onOpenAuth: (section?: 'profile' | 'ads' | 'saved' | 'notifications' | 'wallet') => void;
}

const POST_CATEGORIES = ['Community', 'Opportunities', 'Advice', 'Events', 'Discussion'] as const;

const REACTION_OPTIONS: Array<{ type: ReactionType; label: string; emoji: string }> = [
  { type: 'like', label: 'Like', emoji: '👍' },
  { type: 'love', label: 'Love', emoji: '❤️' },
  { type: 'haha', label: 'Haha', emoji: '😂' },
  { type: 'wow', label: 'Wow', emoji: '😮' },
  { type: 'support', label: 'Support', emoji: '🤝' },
];

async function extractVideoPosterDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const video = document.createElement('video');
      const objectUrl = URL.createObjectURL(file);
      let settled = false;
      const cleanup = () => {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(objectUrl);
      };
      const timer = window.setTimeout(() => {
        cleanup();
        resolve(null);
      }, 3000);

      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.onloadeddata = () => {
        try {
          video.currentTime = Math.min(0.6, (video.duration || 1) * 0.2);
        } catch {
          window.clearTimeout(timer);
          cleanup();
          resolve(null);
        }
      };
      video.onseeked = () => {
        window.clearTimeout(timer);
        try {
          const w = video.videoWidth || 480;
          const h = video.videoHeight || 270;
          const scale = Math.min(1, 480 / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            cleanup();
            resolve(null);
            return;
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          cleanup();
          resolve(dataUrl);
        } catch {
          cleanup();
          resolve(null);
        }
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        cleanup();
        resolve(null);
      };
      video.src = objectUrl;
    } catch {
      resolve(null);
    }
  });
}

function uploadVideoBinaryWithProgress(
  file: File,
  headers: Record<string, string>,
  posterDataUrl: string | null,
  onProgress: (pct: number) => void
): Promise<MediaAttachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media/upload');
    if (headers.Authorization) {
      xhr.setRequestHeader('Authorization', headers.Authorization);
    }
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('x-file-name', file.name);
    xhr.setRequestHeader('x-media-context', 'social');
    if (posterDataUrl) {
      try {
        xhr.setRequestHeader('x-thumbnail-data', btoa(posterDataUrl));
      } catch {
        // optional poster
      }
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && data.asset) {
          onProgress(100);
          resolve({
            type: 'video',
            url: data.asset.url,
            thumbnailUrl: data.asset.thumbnailUrl || posterDataUrl || null,
            mimeType: data.asset.mimeType,
            sizeBytes: data.asset.sizeBytes,
          });
        } else {
          reject(new Error(data.error || `Video upload failed (${xhr.status}).`));
        }
      } catch {
        reject(new Error('Unexpected response from media upload server.'));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during video upload.'));
    xhr.send(file);
  });
}

function FeedVisibilityTracker({
  item,
  onViewed,
  onSponsoredImpression,
}: {
  item: SocialFeedItem;
  onViewed: (item: SocialFeedItem) => void;
  onSponsoredImpression: (item: SocialFeedItem) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    let fired = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (fired) return;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
            fired = true;
            if (item.isSponsored && item.campaignKey) {
              onSponsoredImpression(item);
            }
            if (item.targetId > 0) {
              onViewed(item);
            }
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: [0.35] }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [item, onViewed, onSponsoredImpression]);

  return <div ref={ref} className="h-0 w-full pointer-events-none" aria-hidden="true" />;
}

function AvatarBadge({
  src,
  name,
  size = 'md',
}: {
  src: string | null;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const dim =
    size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-12 h-12 text-base' : 'w-10 h-10 text-sm';
  const initials = (name || 'B')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  if (src) {
    return (
      <img
        src={resolveThumbUrl(src, 160) ?? resolveAssetUrl(src)}
        alt={name}
        loading="lazy"
        decoding="async"
        className={`${dim} rounded-full object-contain border border-[#E5EAF1] shrink-0 bg-[#EAF3FF]`}
      />
    );
  }

  return (
    <div
      className={`${dim} rounded-full bg-[#EAF3FF] text-[#1455B8] border border-[#CFE2FF] font-bold flex items-center justify-center shrink-0`}
      aria-hidden="true"
    >
      {initials || 'B'}
    </div>
  );
}

export function SocialFeed({
  refreshTrigger,
  savedKeys,
  onToggleSave,
  onOpenPublicProfile,
  onOpenChat,
  onOpenDashboard,
  onNavigateTab,
  onOpenDetail,
  onOpenPostModal,
  onSponsorItem,
  onOpenAuth,
}: SocialFeedProps) {
  const {
    user,
    loading: authLoading,
    unreadCount,
    authHeaders,
    language,
    t,
    platformConfig,
    detectedLocation,
  } = useAuth();
  const { online } = useOnlineStatus();
  const [items, setItems] = useState<SocialFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [backgroundUpdating, setBackgroundUpdating] = useState(false);
  const [showingCachedOffline, setShowingCachedOffline] = useState(false);
  const [pendingNewPosts, setPendingNewPosts] = useState<SocialFeedItem[]>([]);
  const [offlineSyncNotice, setOfflineSyncNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<SocialCategoryFilter>('all');
  const [sortMode, setSortMode] = useState<FeedSortMode>('recommended');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [locFilter, setLocFilter] = useState<LocationValue>({
    country: 'All',
    province: 'All',
    city: 'All',
    suburb: '',
  });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [counts, setCounts] = useState({ general: 0, houses: 0, jobs: 0, market: 0, singles: 0 });
  const [requiresSinglesProfile, setRequiresSinglesProfile] = useState(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const itemsRef = useRef<SocialFeedItem[]>([]);
  itemsRef.current = items;

  // Tier usage quotas & media config
  const [quotaStatus, setQuotaStatus] = useState<UserQuotaStatus | null>(null);
  const [mediaRules, setMediaRules] = useState({
    allowVideoUploads: true,
    allowedVideoTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
  });

  // Composer state (multi-photos + videos + full location)
  const [postContent, setPostContent] = useState('');
  const [postLoc, setPostLoc] = useState<LocationValue>({
    country: user?.country || detectedLocation?.detectedCountry || 'Zimbabwe',
    province: user?.province || detectedLocation?.suggestedProvince || 'Harare',
    city: user?.city || detectedLocation?.suggestedCity || 'Harare',
    suburb: user?.suburb || '',
  });
  const [postCategory, setPostCategory] = useState<string>('Community');
  const [postWhatsapp, setPostWhatsapp] = useState('');
  const [postMedia, setPostMedia] = useState<MediaAttachment[]>([]);
  const [videoUploadPct, setVideoUploadPct] = useState<number | null>(null);
  const [posting, setPosting] = useState(false);
  const [composerError, setComposerError] = useState('');
  const [composerSuccess, setComposerSuccess] = useState('');

  // Inline Edit & Delete Confirmation state for own Social posts
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Community');
  const [editLoc, setEditLoc] = useState<LocationValue>({
    country: 'Zimbabwe',
    province: 'Harare',
    city: 'Harare',
    suburb: '',
  });
  const [editMedia, setEditMedia] = useState<MediaAttachment[]>([]);
  const [editVideoPct, setEditVideoPct] = useState<number | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Automatic link previews when typing/pasting links in composer or edit box
  const composerLinkPreview = useAutoLinkPreview(postContent);
  const editLinkPreview = useAutoLinkPreview(editingPostId !== null ? editContent : '');

  // Fullscreen MediaViewerModal & On-Demand Translation & View Deduplication state
  const [lightbox, setLightbox] = useState<{
    items: MediaAttachment[];
    index: number;
    title?: string;
  } | null>(null);
  const [translationsByItem, setTranslationsByItem] = useState<
    Record<
      string,
      {
        loading?: boolean;
        error?: string;
        translated?: string;
        sourceLang?: string;
        showTranslated?: boolean;
      }
    >
  >({});
  const trackedViewsRef = useRef<Set<string>>(new Set());
  const trackedImpressionsRef = useRef<Set<string>>(new Set());

  // Social post reporting state
  const [reportOpenFor, setReportOpenFor] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('Spam or misleading post');
  const [reportingId, setReportingId] = useState<number | null>(null);
  const [reportedIds, setReportedIds] = useState<Record<number, boolean>>({});

  // Comments, replies, reactions, follow & sharing state keyed by composite item.id
  const [openCommentsFor, setOpenCommentsFor] = useState<Record<string, boolean>>({});
  const [commentsByItem, setCommentsByItem] = useState<Record<string, SocialComment[]>>({});
  const [loadingComments, setLoadingComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [replyingToByItem, setReplyingToByItem] = useState<
    Record<string, { id: number; authorName: string } | null>
  >({});
  const [postingComment, setPostingComment] = useState<Record<string, boolean>>({});
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const [followPendingByAuthor, setFollowPendingByAuthor] = useState<Record<number, boolean>>({});
  const [activeReelCommentsItemId, setActiveReelCommentsItemId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const FEED_FILTERS: Array<{ id: SocialCategoryFilter; label: string }> = [
    { id: 'all', label: t('feed.filter_all', 'All Feed') },
    { id: 'following', label: 'Following' },
    { id: 'reels', label: 'Reels' },
    { id: 'general', label: t('feed.filter_general', 'Community') },
    { id: 'houses', label: t('feed.filter_houses', 'Houses') },
    { id: 'singles', label: t('feed.filter_singles', 'Singles') },
    { id: 'jobs', label: t('feed.filter_jobs', 'Jobs') },
    { id: 'market', label: t('feed.filter_market', 'Market') },
  ];

  useEffect(() => {
    if (platformConfig?.defaultSort) {
      setSortMode(platformConfig.defaultSort);
    }
  }, [platformConfig?.defaultSort]);

  useEffect(() => {
    if (user?.city) {
      setPostLoc((prev) => ({
        country: user.country || prev.country || 'Zimbabwe',
        province: user.province || prev.province || 'Harare',
        city: user.city || prev.city || 'Harare',
        suburb: user.suburb ?? prev.suburb ?? '',
      }));
    } else if (detectedLocation?.detectedCountry) {
      setPostLoc((prev) => ({
        country: detectedLocation.detectedCountry || prev.country,
        province: detectedLocation.suggestedProvince || prev.province,
        city: detectedLocation.suggestedCity || prev.city,
        suburb: detectedLocation.suggestedSuburb || prev.suburb,
      }));
    }
  }, [user?.country, user?.province, user?.city, user?.suburb, detectedLocation]);

  const loadQuotas = useCallback(async () => {
    if (!user) {
      setQuotaStatus(null);
      return;
    }
    try {
      const res = await fetch('/api/limits/me', { headers: { ...authHeaders() } });
      if (!res.ok) return;
      const data = await res.json();
      if (data.quota) setQuotaStatus(data.quota);
      if (data.media) {
        setMediaRules({
          allowVideoUploads: data.media.allowVideoUploads !== false,
          allowedVideoTypes: Array.isArray(data.media.allowedVideoTypes)
            ? data.media.allowedVideoTypes
            : ['video/mp4', 'video/webm', 'video/quicktime'],
        });
      }
    } catch {
      // non-blocking
    }
  }, [user, authHeaders]);

  useEffect(() => {
    loadQuotas();
  }, [loadQuotas]);

  const buildFeedCacheKey = useCallback(
    (targetPage: number) =>
      `social:u${user?.id ?? 'anon'}:${filter}:${sortMode}:${searchQuery || '_'}:${locFilter.country}:${locFilter.province}:${locFilter.city}:p${targetPage}`,
    [user?.id, filter, sortMode, searchQuery, locFilter]
  );

  const buildFeedQuery = useCallback(
    (targetPage: number) => {
      const params = new URLSearchParams({
        filter,
        sort: sortMode,
        page: String(targetPage),
        limit: '14',
      });
      if (searchQuery) params.set('q', searchQuery);
      if (locFilter.country && locFilter.country !== 'All') params.set('country', locFilter.country);
      if (locFilter.province && locFilter.province !== 'All') params.set('province', locFilter.province);
      if (locFilter.city && locFilter.city !== 'All') params.set('location', locFilter.city);
      return params.toString();
    },
    [filter, sortMode, searchQuery, locFilter]
  );

  const fetchFeed = useCallback(async () => {
    const cacheKey = buildFeedCacheKey(page);
    const isFirstPage = page === 1;
    let hasCachedPreview = false;

    setError('');
    setShowingCachedOffline(false);

    if (isFirstPage) {
      const cached = await getCachedData<{
        items: SocialFeedItem[];
        totalPages: number;
        counts?: { general: number; houses: number; jobs: number; market: number; singles: number };
      }>(cacheKey);
      if (cached && Array.isArray(cached.data?.items) && cached.data.items.length > 0) {
        hasCachedPreview = true;
        setItems(cached.data.items);
        setTotalPages(cached.data.totalPages || 1);
        if (cached.data.counts) setCounts(cached.data.counts);
        setLoading(false);
        setBackgroundUpdating(true);
      } else if (itemsRef.current.length === 0) {
        setLoading(true);
      } else {
        setBackgroundUpdating(true);
      }
    } else {
      setLoadingMore(true);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (!isFirstPage) {
        const cachedPage = await getCachedData<{ items: SocialFeedItem[] }>(cacheKey);
        if (cachedPage && Array.isArray(cachedPage.data?.items)) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            return [...prev, ...cachedPage.data.items.filter((x) => !seen.has(x.id))];
          });
        }
      }
      setShowingCachedOffline(hasCachedPreview || itemsRef.current.length > 0);
      setLoading(false);
      setLoadingMore(false);
      setBackgroundUpdating(false);
      if (!hasCachedPreview && itemsRef.current.length === 0) {
        setError('You appear to be offline and this feed is not cached yet.');
      }
      return;
    }

    try {
      const res = await fetch(`/api/social/feed?${buildFeedQuery(page)}`, {
        headers: { ...authHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        if (!hasCachedPreview && itemsRef.current.length === 0) {
          setError(data.error || 'Could not load the Social feed.');
        }
        return;
      }

      const incoming: SocialFeedItem[] = Array.isArray(data.items) ? data.items : [];
      const nextTotalPages = Math.max(1, Number(data.totalPages || 1));

      if (isFirstPage) {
        setItems(incoming);
        setPendingNewPosts([]);
      } else {
        setItems((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
        });
      }
      setTotalPages(nextTotalPages);
      if (data.counts) setCounts(data.counts);
      setRequiresSinglesProfile(Boolean(data.requiresSinglesProfile));

      void setCachedData(cacheKey, {
        items: incoming,
        totalPages: nextTotalPages,
        counts: data.counts,
      });

      // Silently prefetch next page into IndexedDB so infinite scroll is instant
      if (page < nextTotalPages && typeof navigator !== 'undefined' && navigator.onLine) {
        const nextPage = page + 1;
        const nextCacheKey = buildFeedCacheKey(nextPage);
        void fetch(`/api/social/feed?${buildFeedQuery(nextPage)}`, {
          headers: { ...authHeaders() },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((nextData) => {
            if (nextData && Array.isArray(nextData.items)) {
              void setCachedData(nextCacheKey, {
                items: nextData.items,
                totalPages: Math.max(1, Number(nextData.totalPages || nextTotalPages)),
                counts: nextData.counts,
              });
            }
          })
          .catch(() => {});
      }
    } catch {
      if (hasCachedPreview || itemsRef.current.length > 0) {
        setShowingCachedOffline(true);
      } else {
        setError('Network error while loading the Social feed.');
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
      setBackgroundUpdating(false);
    }
  }, [page, buildFeedCacheKey, buildFeedQuery, authHeaders]);

  useEffect(() => {
    setItems((prev) => prev.filter((it) => it.itemType !== 'single'));
    setRequiresSinglesProfile(false);
  }, [user?.id]);

  useEffect(() => {
    fetchFeed();
  }, [fetchFeed, refreshTrigger, user?.id]);

  // Infinite scroll IntersectionObserver for bottom sentinel
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    if (loading || loadingMore || page >= totalPages || !online) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setPage((p) => (p < totalPages ? p + 1 : p));
            break;
          }
        }
      },
      { rootMargin: '420px 0px', threshold: 0.01 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loading, loadingMore, page, totalPages, online]);

  // Refresh feed counts gently after offline action queue finishes syncing
  useEffect(() => {
    const onQueueFlushed = () => {
      setOfflineSyncNotice('Offline reactions and comments synced!');
      window.setTimeout(() => setOfflineSyncNotice(''), 3200);
      if (page === 1) void fetchFeed();
    };
    window.addEventListener('blueyad:queue-flushed', onQueueFlushed);
    return () => window.removeEventListener('blueyad:queue-flushed', onQueueFlushed);
  }, [fetchFeed, page]);

  // Real-time Server-Sent Events subscription for instant feed updates
  useRealtimeEvent(
    ['post:created', 'post:updated', 'post:deleted', 'social:liked', 'social:commented', 'listing:moderated'],
    (ev) => {
      if (ev.type === 'post:created') {
        const created = (ev.payload as { item?: SocialFeedItem }).item;
        if (!created) return;
        if (filter !== 'all' && filter !== 'general') return;
        const alreadyVisible = itemsRef.current.some((x) => x.id === created.id);
        if (alreadyVisible) return;
        if (user?.id && created.authorId === user.id) {
          setItems((prev) => (prev.some((x) => x.id === created.id) ? prev : [created, ...prev]));
        } else {
          setPendingNewPosts((prev) =>
            prev.some((x) => x.id === created.id) ? prev : [created, ...prev]
          );
        }
      } else if (ev.type === 'post:updated') {
        const updated = (ev.payload as { item?: SocialFeedItem }).item;
        if (!updated) return;
        setItems((prev) =>
          prev.map((x) => (x.id === updated.id ? { ...x, ...updated } : x))
        );
      } else if (ev.type === 'post:deleted') {
        const postId = Number((ev.payload as { postId?: number }).postId);
        if (postId) {
          setItems((prev) => prev.filter((x) => x.id !== `social:${postId}`));
          setPendingNewPosts((prev) => prev.filter((x) => x.id !== `social:${postId}`));
        }
      } else if (ev.type === 'social:liked') {
        const p = ev.payload as {
          targetType?: string;
          targetId?: number;
          likesCount?: number;
          userId?: number;
          liked?: boolean;
          reactionType?: ReactionType | null;
          reactionSummary?: ReactionSummary;
        };
        const compositeId = `${p.targetType}:${p.targetId}`;
        setItems((prev) =>
          prev.map((x) =>
            x.id === compositeId
              ? {
                  ...x,
                  likesCount: typeof p.likesCount === 'number' ? p.likesCount : x.likesCount,
                  likedByMe: user?.id && p.userId === user.id ? Boolean(p.liked) : x.likedByMe,
                  myReaction:
                    user?.id && p.userId === user.id
                      ? p.liked
                        ? p.reactionType || 'like'
                        : null
                      : x.myReaction,
                  reactionSummary: p.reactionSummary ?? x.reactionSummary,
                }
              : x
          )
        );
      } else if (ev.type === 'social:commented') {
        const p = ev.payload as {
          targetType?: string;
          targetId?: number;
          commentsCount?: number;
          comment?: SocialComment;
        };
        const compositeId = `${p.targetType}:${p.targetId}`;
        setItems((prev) =>
          prev.map((x) =>
            x.id === compositeId
              ? {
                  ...x,
                  commentsCount:
                    typeof p.commentsCount === 'number' ? p.commentsCount : x.commentsCount + 1,
                }
              : x
          )
        );
        if (p.comment && openCommentsFor[compositeId]) {
          const incomingComment = p.comment;
          setCommentsByItem((prev) => {
            const existing = prev[compositeId] ?? [];
            if (existing.some((c) => c.id === incomingComment.id)) return prev;
            return { ...prev, [compositeId]: [...existing, incomingComment] };
          });
        }
      } else if (ev.type === 'listing:moderated') {
        void removeCachedKeysByPrefix('social:');
        if (page === 1) {
          void fetchFeed();
        }
      }
    }
  );

  const maxPhotosPerPost = quotaStatus?.limits.maxPhotosPerPost ?? 5;
  const maxVideoSizeMb = quotaStatus?.limits.maxVideoSizeMb ?? 25;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setComposerError('');
    const currentImagesCount = postMedia.filter((m) => m.type === 'image').length;
    const remainingSlots = maxPhotosPerPost - currentImagesCount;
    if (remainingSlots <= 0) {
      setComposerError(`You can attach up to ${maxPhotosPerPost} photos per post.`);
      e.target.value = '';
      return;
    }
    try {
      const additions: MediaAttachment[] = [];
      for (const file of files.slice(0, remainingSlots)) {
        const compressed = await compressImageFile(file, {
          maxDimension: 1200,
          quality: 0.85,
          maxBytes: 220 * 1024,
        });
        additions.push({ type: 'image', url: compressed.dataUrl });
      }
      setPostMedia((prev) => [...prev, ...additions]);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not prepare image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!user) {
      onOpenAuth('profile');
      return;
    }
    setComposerError('');
    if (!mediaRules.allowVideoUploads) {
      setComposerError('Video uploads are currently paused by an administrator.');
      return;
    }
    if (file.size > maxVideoSizeMb * 1024 * 1024) {
      setComposerError(
        `Video size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds your ${maxVideoSizeMb} MB limit.`
      );
      return;
    }
    setVideoUploadPct(5);
    try {
      const poster = await extractVideoPosterDataUrl(file);
      const uploaded = await uploadVideoBinaryWithProgress(
        file,
        authHeaders(),
        poster,
        (pct) => setVideoUploadPct(pct)
      );
      setPostMedia((prev) => [...prev, uploaded]);
      loadQuotas();
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not upload video.');
    } finally {
      setVideoUploadPct(null);
    }
  };

  const handleRemoveComposerMedia = async (idx: number) => {
    const target = postMedia[idx];
    setPostMedia((prev) => prev.filter((_, i) => i !== idx));
    if (target?.type === 'video' && target.url.startsWith('/api/media/files/')) {
      const filename = target.url.split('/').pop();
      if (filename) {
        fetch(`/api/media/files/${encodeURIComponent(filename)}`, {
          method: 'DELETE',
          headers: { ...authHeaders() },
        }).catch(() => {});
      }
    }
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    if (!user) {
      onOpenAuth('profile');
      return;
    }
    if (!postContent.trim() && postMedia.length === 0) {
      setComposerError('Write something or attach a photo/video to post.');
      return;
    }
    setPosting(true);
    setComposerError('');
    setComposerSuccess('');
    try {
      const res = await fetch('/api/social/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          content: postContent.trim(),
          country: postLoc.country,
          province: postLoc.province,
          location: postLoc.city || 'Harare',
          category: postCategory,
          whatsapp: postWhatsapp.trim() ? normalizeInternationalPhone(postWhatsapp.trim()) : '',
          media: postMedia,
          imageUrl: postMedia.find((m) => m.type === 'image')?.url ?? null,
          linkPreview: composerLinkPreview.preview ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setComposerError(data.error || 'Could not publish post.');
        return;
      }
      setPostContent('');
      setPostWhatsapp('');
      setPostMedia([]);
      composerLinkPreview.resetPreview(null);
      setComposerSuccess('Your post is live on BLUEYAD Social!');
      loadQuotas();
      setTimeout(() => setComposerSuccess(''), 3500);
      if (filter === 'all' || filter === 'general') {
        setItems((prev) => [data.item as SocialFeedItem, ...prev]);
      } else {
        setFilter('all');
        setPage(1);
      }
    } catch {
      setComposerError('Network error publishing post.');
    } finally {
      setPosting(false);
    }
  };

  const handleDeleteSocialPost = async (postId: number, compositeId: string) => {
    if (!user) return;
    try {
      const res = await fetch(`/api/social/posts/${postId}`, {
        method: 'DELETE',
        headers: { ...authHeaders() },
      });
      if (res.ok) {
        setConfirmDeleteId(null);
        setItems((prev) => prev.filter((item) => item.id !== compositeId));
      }
    } catch {
      // ignore transient error
    }
  };

  const startEditPost = (item: SocialFeedItem) => {
    setEditingPostId(item.targetId);
    setEditContent(item.content || '');
    setEditCategory(item.categoryLabel || 'Community');
    setEditLoc({
      country: item.country || user?.country || 'Zimbabwe',
      province: item.province || user?.province || 'Harare',
      city: item.location || user?.city || 'Harare',
      suburb: '',
    });
    const existingMedia: MediaAttachment[] =
      Array.isArray(item.media) && item.media.length > 0
        ? item.media
        : item.images.map((url) => ({ type: 'image' as const, url }));
    setEditMedia(existingMedia);
    editLinkPreview.resetPreview(item.linkPreview ?? null);
    setEditError('');
    setConfirmDeleteId(null);
  };

  const handleEditImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setEditError('');
    const currentImagesCount = editMedia.filter((m) => m.type === 'image').length;
    const remainingSlots = maxPhotosPerPost - currentImagesCount;
    if (remainingSlots <= 0) {
      setEditError(`Maximum ${maxPhotosPerPost} photos per post.`);
      e.target.value = '';
      return;
    }
    try {
      const additions: MediaAttachment[] = [];
      for (const file of files.slice(0, remainingSlots)) {
        const compressed = await compressImageFile(file, {
          maxDimension: 1200,
          quality: 0.85,
          maxBytes: 220 * 1024,
        });
        additions.push({ type: 'image', url: compressed.dataUrl });
      }
      setEditMedia((prev) => [...prev, ...additions]);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not prepare replacement image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleEditVideoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEditError('');
    if (!mediaRules.allowVideoUploads) {
      setEditError('Video uploads are currently paused by an administrator.');
      return;
    }
    if (file.size > maxVideoSizeMb * 1024 * 1024) {
      setEditError(`Video exceeds your ${maxVideoSizeMb} MB limit.`);
      return;
    }
    setEditVideoPct(5);
    try {
      const poster = await extractVideoPosterDataUrl(file);
      const uploaded = await uploadVideoBinaryWithProgress(
        file,
        authHeaders(),
        poster,
        (pct) => setEditVideoPct(pct)
      );
      setEditMedia((prev) => [...prev, uploaded]);
      loadQuotas();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not upload video.');
    } finally {
      setEditVideoPct(null);
    }
  };

  const handleRemoveEditMedia = (idx: number) => {
    const target = editMedia[idx];
    setEditMedia((prev) => prev.filter((_, i) => i !== idx));
    if (target?.type === 'video' && target.url.startsWith('/api/media/files/')) {
      const filename = target.url.split('/').pop();
      if (filename) {
        fetch(`/api/media/files/${encodeURIComponent(filename)}`, {
          method: 'DELETE',
          headers: { ...authHeaders() },
        }).catch(() => {});
      }
    }
  };

  const handleSaveEditPost = async (e: React.FormEvent, item: SocialFeedItem) => {
    e.preventDefault();
    if (!user) return;
    if (!editContent.trim() && editMedia.length === 0) {
      setEditError('Post must have text, a photo, or a video.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      const res = await fetch(`/api/social/posts/${item.targetId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          content: editContent.trim(),
          category: editCategory,
          country: editLoc.country,
          province: editLoc.province,
          location: editLoc.city || 'Harare',
          media: editMedia,
          imageUrl: editMedia.find((m) => m.type === 'image')?.url ?? null,
          linkPreview: editLinkPreview.preview ?? null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || 'Could not save post changes.');
        return;
      }
      const updated = data.item as SocialFeedItem;
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? {
                ...x,
                content: updated.content,
                categoryLabel: updated.categoryLabel,
                country: updated.country,
                province: updated.province,
                location: updated.location,
                images: updated.images,
                media: updated.media,
                linkPreview: updated.linkPreview ?? null,
                editedAt: updated.editedAt ?? new Date().toISOString(),
              }
            : x
        )
      );
      editLinkPreview.resetPreview(null);
      setEditingPostId(null);
    } catch {
      setEditError('Network error saving post changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleTrackView = useCallback(
    (item: SocialFeedItem) => {
      if (trackedViewsRef.current.has(item.id) || item.targetId <= 0) return;
      trackedViewsRef.current.add(item.id);
      fetch('/api/feed/view', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ targetType: item.itemType, targetId: item.targetId }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.counted) {
            setItems((prev) =>
              prev.map((x) =>
                x.id === item.id ? { ...x, viewsCount: (x.viewsCount ?? 0) + 1 } : x
              )
            );
          }
        })
        .catch(() => {});
    },
    [authHeaders]
  );

  const handleTrackSponsored = useCallback(
    (item: SocialFeedItem, eventType: 'impression' | 'click') => {
      if (!item.campaignKey) return;
      if (eventType === 'impression') {
        if (trackedImpressionsRef.current.has(item.campaignKey)) return;
        trackedImpressionsRef.current.add(item.campaignKey);
      }
      fetch('/api/sponsored/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ campaignKey: item.campaignKey, eventType }),
      }).catch(() => {});
    },
    [authHeaders]
  );

  const handleToggleTranslate = async (item: SocialFeedItem) => {
    const existing = translationsByItem[item.id];
    if (existing?.translated) {
      setTranslationsByItem((prev) => ({
        ...prev,
        [item.id]: { ...existing, showTranslated: !existing.showTranslated },
      }));
      return;
    }
    if (!item.content.trim()) return;
    setTranslationsByItem((prev) => ({
      ...prev,
      [item.id]: { loading: true },
    }));
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          text: item.content,
          targetLanguage: language,
          context: item.itemType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTranslationsByItem((prev) => ({
          ...prev,
          [item.id]: { error: data.error || 'Translation unavailable.' },
        }));
        return;
      }
      setTranslationsByItem((prev) => ({
        ...prev,
        [item.id]: {
          translated: data.translatedText,
          sourceLang: data.detectedSourceLanguage,
          showTranslated: true,
        },
      }));
    } catch {
      setTranslationsByItem((prev) => ({
        ...prev,
        [item.id]: { error: 'Network error translating text.' },
      }));
    }
  };

  const handleSubmitSocialReport = async (e: React.FormEvent, item: SocialFeedItem) => {
    e.preventDefault();
    setReportingId(item.targetId);
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          listingType: 'social',
          listingId: item.targetId,
          reason: reportReason,
          details: item.content.slice(0, 140),
        }),
      });
      if (res.ok) {
        setReportedIds((prev) => ({ ...prev, [item.targetId]: true }));
        setReportOpenFor(null);
      }
    } finally {
      setReportingId(null);
    }
  };

  const handleToggleFollow = async (authorId: number) => {
    if (!user) {
      onOpenAuth('profile');
      return;
    }
    if (!authorId || authorId === user.id || followPendingByAuthor[authorId]) return;
    setFollowPendingByAuthor((prev) => ({ ...prev, [authorId]: true }));
    try {
      const res = await fetch(`/api/users/${authorId}/follow`, {
        method: 'POST',
        headers: { ...authHeaders() },
      });
      const data = await res.json();
      if (res.ok) {
        const nextFollowing = Boolean(data.following);
        const nextFollowersCount =
          typeof data.followersCount === 'number' ? data.followersCount : undefined;
        setItems((prev) =>
          prev.map((x) =>
            x.authorId === authorId
              ? {
                  ...x,
                  authorFollowedByMe: nextFollowing,
                  authorFollowersCount:
                    nextFollowersCount !== undefined ? nextFollowersCount : x.authorFollowersCount,
                }
              : x
          )
        );
      }
    } finally {
      setFollowPendingByAuthor((prev) => ({ ...prev, [authorId]: false }));
    }
  };

  const handleToggleLike = async (item: SocialFeedItem, chosenReaction?: ReactionType) => {
    if (!user) {
      onOpenAuth('profile');
      return;
    }

    const prevLiked = item.likedByMe;
    const prevReaction = item.myReaction ?? (prevLiked ? 'like' : null);
    const prevCount = item.likesCount;
    const prevSummary = item.reactionSummary;
    const nextReactionType: ReactionType = chosenReaction ?? prevReaction ?? 'like';
    const isSwitchingReaction = Boolean(prevLiked && chosenReaction && chosenReaction !== prevReaction);
    const optimisticLiked = isSwitchingReaction ? true : !prevLiked;
    const optimisticCount = isSwitchingReaction
      ? prevCount
      : Math.max(0, prevCount + (prevLiked ? -1 : 1));

    setReactionPickerFor(null);

    // Optimistic UI update
    setItems((prev) =>
      prev.map((x) =>
        x.id === item.id
          ? {
              ...x,
              likedByMe: optimisticLiked,
              myReaction: optimisticLiked ? nextReactionType : null,
              likesCount: optimisticCount,
            }
          : x
      )
    );

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueueOfflineAction('social_like', {
        targetType: item.itemType,
        targetId: item.targetId,
        reactionType: nextReactionType,
      });
      setOfflineSyncNotice('Saved offline — reaction will sync when back online.');
      window.setTimeout(() => setOfflineSyncNotice(''), 2800);
      return;
    }

    let serverRejected = false;
    try {
      const res = await fetch('/api/social/like', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          targetType: item.itemType,
          targetId: item.targetId,
          reactionType: nextReactionType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        serverRejected = true;
        throw new Error(data.error || 'Failed');
      }
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? {
                ...x,
                likedByMe: Boolean(data.liked),
                myReaction: data.liked ? ((data.reactionType as ReactionType) || nextReactionType) : null,
                likesCount: Number(data.likesCount ?? 0),
                reactionSummary: data.reactionSummary ?? x.reactionSummary,
              }
            : x
        )
      );
    } catch {
      if (serverRejected) {
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  likedByMe: prevLiked,
                  myReaction: prevReaction,
                  likesCount: prevCount,
                  reactionSummary: prevSummary,
                }
              : x
          )
        );
      } else {
        await enqueueOfflineAction('social_like', {
          targetType: item.itemType,
          targetId: item.targetId,
          reactionType: nextReactionType,
        });
        setOfflineSyncNotice('Saved offline — reaction will sync automatically.');
        window.setTimeout(() => setOfflineSyncNotice(''), 2800);
      }
    }
  };

  const handleToggleComments = async (item: SocialFeedItem) => {
    const currentlyOpen = Boolean(openCommentsFor[item.id]);
    setOpenCommentsFor((prev) => ({ ...prev, [item.id]: !currentlyOpen }));
    if (currentlyOpen || commentsByItem[item.id]) return;

    setLoadingComments((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await fetch(
        `/api/social/comments?targetType=${encodeURIComponent(item.itemType)}&targetId=${item.targetId}`
      );
      const data = await res.json();
      if (res.ok && Array.isArray(data.comments)) {
        setCommentsByItem((prev) => ({ ...prev, [item.id]: data.comments }));
      }
    } catch {
      // ignore offline comments fetch failure
    } finally {
      setLoadingComments((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleSubmitComment = async (e: React.FormEvent, item: SocialFeedItem) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth('profile');
      return;
    }
    const text = (commentDrafts[item.id] ?? '').trim();
    if (!text) return;
    const replyTarget = replyingToByItem[item.id] ?? null;

    const queueCommentLocally = async () => {
      const tempComment: SocialComment = {
        id: -Date.now(),
        targetType: item.itemType,
        targetId: item.targetId,
        userId: user.id,
        parentCommentId: replyTarget?.id ?? null,
        authorName: user.fullName,
        authorAvatar: user.avatar ?? null,
        authorVerified: Boolean(user.isBlueVerified),
        content: text,
        createdAt: new Date().toISOString(),
      };
      setCommentsByItem((prev) => ({
        ...prev,
        [item.id]: [...(prev[item.id] ?? []), tempComment],
      }));
      setCommentDrafts((prev) => ({ ...prev, [item.id]: '' }));
      setReplyingToByItem((prev) => ({ ...prev, [item.id]: null }));
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, commentsCount: x.commentsCount + 1 } : x))
      );
      await enqueueOfflineAction('social_comment', {
        targetType: item.itemType,
        targetId: item.targetId,
        parentCommentId: replyTarget?.id ?? null,
        content: text,
      });
      setOfflineSyncNotice('Comment saved offline — will post automatically when online.');
      window.setTimeout(() => setOfflineSyncNotice(''), 3000);
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queueCommentLocally();
      return;
    }

    setPostingComment((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await fetch('/api/social/comments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          targetType: item.itemType,
          targetId: item.targetId,
          parentCommentId: replyTarget?.id ?? null,
          content: text,
        }),
      });
      const data = await res.json();
      if (res.ok && data.comment) {
        setCommentsByItem((prev) => {
          const existing = prev[item.id] ?? [];
          if (existing.some((c) => c.id === data.comment.id)) return prev;
          return { ...prev, [item.id]: [...existing, data.comment] };
        });
        setCommentDrafts((prev) => ({ ...prev, [item.id]: '' }));
        setReplyingToByItem((prev) => ({ ...prev, [item.id]: null }));
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, commentsCount: Number(data.commentsCount ?? x.commentsCount + 1) }
              : x
          )
        );
      }
    } catch {
      await queueCommentLocally();
    } finally {
      setPostingComment((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleShare = async (item: SocialFeedItem) => {
    const authorLabel =
      item.itemType === 'single' ? item.authorName : formatDisplayName(item.authorName);
    const shareTitle = item.title || `${authorLabel} on BLUEYAD`;
    const shareUrl = `${window.location.origin}/post/${encodeURIComponent(item.id)}`;

    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: item.content.slice(0, 140),
          url: shareUrl,
        });
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareTitle} — ${shareUrl}`);
      }
    } catch {
      // User cancelled share dialog or clipboard blocked
    }

    setCopiedId(item.id);
    setTimeout(() => setCopiedId((curr) => (curr === item.id ? null : curr)), 2200);

    try {
      const res = await fetch('/api/social/share', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          targetType: item.itemType,
          targetId: item.targetId,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, sharesCount: Number(data.sharesCount ?? x.sharesCount + 1) } : x
          )
        );
      }
    } catch {
      // non-blocking
    }
  };

  const handleCategoryAction = (item: SocialFeedItem) => {
    if (item.isSponsored && item.campaignKey) {
      handleTrackSponsored(item, 'click');
    }
    if (item.itemType === 'house' && item.rawItem) {
      onOpenDetail({ type: 'house', item: item.rawItem as never });
    } else if (item.itemType === 'job' && item.rawItem) {
      onOpenDetail({ type: 'job', item: item.rawItem as never });
    } else if (item.itemType === 'market' && item.rawItem) {
      onOpenDetail({ type: 'market', item: item.rawItem as never });
    } else if (item.itemType === 'single') {
      onNavigateTab('singles');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* LEFT RAIL (Desktop): Member Summary & Secondary Navigation */}
      <aside className="hidden lg:block lg:col-span-3 space-y-4 sticky top-20">
        {user ? (
          <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-4">
            <div className="flex items-center gap-3">
              <AvatarBadge src={user.avatar} name={formatDisplayName(user.fullName)} size="lg" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#14213D] truncate flex items-center gap-1">
                  <span className="truncate">{formatDisplayName(user.fullName)}</span>
                  {Boolean(user.isBlueVerified) && (
                    <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" aria-label="Verified" />
                  )}
                </p>
                <p className="text-xs text-[#64748B] truncate">
                  {[user.city, user.country].filter(Boolean).join(', ') || 'Zimbabwe'}
                </p>
              </div>
            </div>

            {quotaStatus &&
              (quotaStatus.remainingToday.socialPosts <= 0 ||
                quotaStatus.remainingToday.videos <= 0) && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1 text-[11px] text-amber-900">
                  <p className="font-bold">Daily limit reached</p>
                  {quotaStatus.remainingToday.socialPosts <= 0 && (
                    <p>You have reached your daily limit of {quotaStatus.limits.socialPostsPerDay} posts. Try again tomorrow.</p>
                  )}
                  {quotaStatus.remainingToday.videos <= 0 && (
                    <p>You have reached your daily limit of {quotaStatus.limits.maxVideosPerDay} videos. Try again tomorrow.</p>
                  )}
                </div>
              )}

            <div className="p-3 rounded-xl bg-[#EAF3FF] border border-[#CFE2FF] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Wallet className="w-4 h-4 text-[#1455B8] shrink-0" />
                <span className="text-xs font-semibold text-[#14213D]">Wallet</span>
              </div>
              <span className="text-sm font-bold text-[#1455B8] tabular-nums">
                ${Number(user.walletBalanceUsd ?? 0).toFixed(2)}
              </span>
            </div>

            <div className="space-y-1 pt-1 border-t border-[#E5EAF1]">
              {onOpenDashboard && (
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-bold text-[#1455B8] bg-[#EAF3FF]/70 hover:bg-[#EAF3FF] flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <LayoutDashboard className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                    My Dashboard
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenAuth('profile')}
                className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
              >
                <span>Profile &amp; Settings</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('wallet')}
                className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
              >
                <span>Wallet &amp; Payments</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('ads')}
                className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
              >
                <span>My Ads &amp; Sponsor</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('saved')}
                className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Bookmark className="w-3.5 h-3.5 text-[#1877F2]" />
                  Saved Listings
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('notifications')}
                className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
              >
                <span>Notifications</span>
                {unreadCount > 0 ? (
                  <span className="text-[11px] font-bold text-[#1877F2] tabular-nums">
                    {unreadCount} new
                  </span>
                ) : (
                  <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#1877F2]">
                {t('brand.tagline', 'CONNECT. DISCOVER. GROW.')}
              </p>
              <h2 className="text-base font-bold text-[#14213D] mt-1">Welcome to BLUEYAD</h2>
              <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                {t('brand.description', 'Your world. Your people. Your opportunities.')} Sign in to
                share updates, meet singles, post jobs, or advertise properties.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenAuth('profile')}
              className="w-full min-h-[44px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold transition-colors"
            >
              Sign In / Create Account
            </button>
          </div>
        )}

        <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] px-1">
            Explore BLUEYAD
          </h3>
          <button
            type="button"
            onClick={() => onNavigateTab('singles')}
            className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#EAF3FF] hover:text-[#1455B8] flex items-center gap-2.5 transition-colors"
          >
            <Heart className="w-4 h-4 text-[#1877F2]" />
            <span>Singles &amp; Dating</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('jobs')}
            className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#EAF3FF] hover:text-[#1455B8] flex items-center gap-2.5 transition-colors"
          >
            <Briefcase className="w-4 h-4 text-[#1877F2]" />
            <span>Jobs &amp; Vacancies</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('houses')}
            className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#EAF3FF] hover:text-[#1455B8] flex items-center gap-2.5 transition-colors"
          >
            <Home className="w-4 h-4 text-[#1877F2]" />
            <span>Houses &amp; Rentals</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('market')}
            className="w-full min-h-[40px] px-3 rounded-lg text-left text-xs font-semibold text-[#14213D] hover:bg-[#EAF3FF] hover:text-[#1455B8] flex items-center gap-2.5 transition-colors"
          >
            <ShoppingBag className="w-4 h-4 text-[#1877F2]" />
            <span>Marketplace</span>
          </button>
        </div>
      </aside>

      {/* CENTER FEED: Composer, Filters, Unified Stream */}
      <div className="lg:col-span-6 space-y-4 min-w-0">
        {/* Post Composer Card */}
        <section className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3">
          <form onSubmit={handlePublishPost} className="space-y-3">
            <div className="flex items-start gap-3">
              <AvatarBadge src={user?.avatar ?? null} name={user ? formatDisplayName(user.fullName) : 'You'} />
              <div className="flex-1 min-w-0">
                <textarea
                  rows={2}
                  value={postContent}
                  onFocus={() => {
                    if (!authLoading && !user) onOpenAuth('profile');
                  }}
                  onChange={(e) => setPostContent(e.target.value)}
                  placeholder={
                    user
                      ? `Share an update, photo, or video with BLUEYAD, ${formatDisplayName(user.fullName)}...`
                      : authLoading
                        ? 'Checking your session...'
                        : t('feed.placeholder', 'Sign in to share updates with your BLUEYAD community...')
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] text-sm text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1877F2] resize-none"
                />
              </div>
            </div>

            {composerLinkPreview.loading && <LinkPreviewSkeleton />}
            {!composerLinkPreview.loading && composerLinkPreview.preview && (
              <LinkPreviewCard
                preview={composerLinkPreview.preview}
                onRemove={composerLinkPreview.dismissPreview}
              />
            )}

            {postMedia.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {postMedia.map((media, idx) => (
                  <div
                    key={`${media.url}-${idx}`}
                    className="relative rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]"
                  >
                    {media.type === 'video' ? (
                      <VideoPlayer
                        src={media.url}
                        poster={media.thumbnailUrl}
                        onDelete={() => handleRemoveComposerMedia(idx)}
                      />
                    ) : (
                      <>
                        <img
                          src={resolveAssetUrl(media.url)}
                          alt={`Attachment ${idx + 1}`}
                          className="w-full max-h-60 object-contain mx-auto"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveComposerMedia(idx)}
                          aria-label="Remove photo"
                          className="absolute top-2 right-2 min-h-[30px] min-w-[30px] rounded-lg bg-[#14213D]/80 text-white text-xs font-semibold hover:bg-[#14213D] flex items-center justify-center"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {videoUploadPct !== null && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold text-[#1455B8]">
                  <span>Uploading video...</span>
                  <span className="tabular-nums">{videoUploadPct}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#EAF3FF] overflow-hidden">
                  <div
                    className="h-full bg-[#1877F2] transition-all"
                    style={{ width: `${videoUploadPct}%` }}
                  />
                </div>
              </div>
            )}

            {quotaStatus &&
              (quotaStatus.remainingToday.socialPosts <= 0 ||
                quotaStatus.remainingToday.videos <= 0) && (
                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {quotaStatus.remainingToday.socialPosts <= 0 &&
                  quotaStatus.remainingToday.videos <= 0
                    ? 'You have reached your daily post and video upload limits. Please try again tomorrow.'
                    : quotaStatus.remainingToday.socialPosts <= 0
                      ? 'You have reached your daily post limit. Please try again tomorrow.'
                      : 'You have reached your daily video upload limit. Please try again tomorrow.'}
                </p>
              )}

            {composerError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {composerError}
              </p>
            )}
            {composerSuccess && (
              <p className="text-xs text-[#1455B8] bg-[#EAF3FF] border border-[#CFE2FF] rounded-lg px-3 py-2">
                {composerSuccess}
              </p>
            )}

            <div className="pt-2 border-t border-[#E5EAF1] space-y-2">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-[#25D366] shrink-0" aria-hidden="true" />
                <input
                  type="tel"
                  value={postWhatsapp}
                  onChange={(e) => setPostWhatsapp(e.target.value)}
                  placeholder="Optional WhatsApp number (kept hidden) — adds CHAT ON WHATSAPP button"
                  className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#25D366]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[38px] px-3 rounded-lg bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-xs font-semibold text-[#14213D] hover:text-[#1455B8] inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                  <ImagePlus className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                  <span>Photos ({postMedia.filter((m) => m.type === 'image').length}/{maxPhotosPerPost})</span>
                  <input type="file" accept="image/*" multiple onChange={handleImagePick} className="sr-only" />
                </label>

                {mediaRules.allowVideoUploads && (
                  <label className="min-h-[38px] px-3 rounded-lg bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-xs font-semibold text-[#14213D] hover:text-[#1455B8] inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                    <Film className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                    <span>Video</span>
                    <input
                      type="file"
                      accept={mediaRules.allowedVideoTypes.join(',')}
                      onChange={handleVideoPick}
                      disabled={videoUploadPct !== null}
                      className="sr-only"
                    />
                  </label>
                )}

                <select
                  value={postCategory}
                  onChange={(e) => setPostCategory(e.target.value)}
                  aria-label="Post category"
                  className="min-h-[38px] px-2.5 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs font-medium text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                >
                  {POST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex-1 min-w-[220px]">
                  <LocationSelector
                    mode="input"
                    compact
                    includeSuburb={false}
                    value={postLoc}
                    onChange={setPostLoc}
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenPostModal}
                    className="min-h-[38px] px-3 rounded-lg border border-[#E5EAF1] hover:bg-[#F7F9FC] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#1877F2]" />
                    Post Listing
                  </button>
                  <button
                    type="submit"
                    disabled={posting || videoUploadPct !== null}
                    className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    {posting ? t('feed.posting', 'Posting...') : t('feed.post_btn', 'Post')}
                  </button>
                </div>
              </div>
            </div>
          </form>
        </section>

        {/* Feed Filter Bar, Ranking Sort & Cascading Location */}
        <section className="bg-white border border-[#E5EAF1] rounded-2xl p-3 space-y-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {FEED_FILTERS.map((f) => {
              const active = filter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    setPage(1);
                  }}
                  className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#1877F2] text-white'
                      : 'bg-[#F7F9FC] text-[#64748B] hover:text-[#14213D] hover:bg-[#EAF3FF]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSearchQuery(searchInput.trim());
              setPage(1);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (!e.target.value.trim() && searchQuery) {
                    setSearchQuery('');
                    setPage(1);
                  }
                }}
                placeholder={t('feed.search_placeholder', 'Search houses, jobs, singles, marketplace, posts...')}
                className="w-full min-h-[38px] pl-9 pr-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1877F2]"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={sortMode}
                onChange={(e) => {
                  setSortMode(e.target.value as FeedSortMode);
                  setPage(1);
                }}
                aria-label="Sort feed"
                className="min-h-[38px] px-2.5 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs font-semibold text-[#14213D]"
              >
                <option value="recommended">{t('feed.sort_recommended', 'Top (Latest & Most Viewed)')}</option>
                <option value="latest">{t('feed.sort_latest', 'Latest First')}</option>
                <option value="most_viewed">{t('feed.sort_most_viewed', 'Most Viewed')}</option>
                <option value="popular">{t('feed.sort_popular', 'Most Popular')}</option>
              </select>
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-[#EAF3FF] hover:bg-[#D9E9FF] text-[#1455B8] text-xs font-semibold whitespace-nowrap"
              >
                Search
              </button>
            </div>
          </form>

          <LocationSelector
            mode="filter"
            compact
            includeSuburb={false}
            value={locFilter}
            onChange={(next) => {
              setLocFilter(next);
              setPage(1);
            }}
          />
        </section>

        {/* Instant Cache / Live Update / Offline Sync Banners */}
        {(backgroundUpdating || showingCachedOffline || offlineSyncNotice || pendingNewPosts.length > 0) && (
          <div className="space-y-2">
            {pendingNewPosts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const toInsert = [...pendingNewPosts];
                  setPendingNewPosts([]);
                  setItems((prev) => {
                    const seen = new Set(prev.map((x) => x.id));
                    return [...toInsert.filter((x) => !seen.has(x.id)), ...prev];
                  });
                }}
                className="w-full min-h-[40px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                {pendingNewPosts.length === 1
                  ? '1 new update available — Tap to view'
                  : `${pendingNewPosts.length} new updates available — Tap to view`}
              </button>
            )}
            {backgroundUpdating && (
              <div className="px-3.5 py-2 rounded-xl bg-[#EAF3FF] border border-[#CFE2FF] text-xs font-semibold text-[#1455B8] flex items-center justify-between">
                <span>Updating feed...</span>
                <span className="w-2 h-2 rounded-full bg-[#1877F2] animate-pulse" aria-hidden="true" />
              </div>
            )}
            {showingCachedOffline && !backgroundUpdating && (
              <div className="px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900">
                Showing cached posts from device storage.
              </div>
            )}
            {offlineSyncNotice && (
              <div className="px-3.5 py-2 rounded-xl bg-[#EAF3FF] border border-[#CFE2FF] text-xs font-semibold text-[#1455B8]">
                {offlineSyncNotice}
              </div>
            )}
          </div>
        )}

        {/* Feed Stream */}
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3 animate-pulse"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-slate-200" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3.5 bg-slate-200 rounded w-1/3" />
                    <div className="h-3 bg-slate-100 rounded w-1/4" />
                  </div>
                </div>
                <div className="h-4 bg-slate-100 rounded w-5/6" />
                <div className="h-44 bg-slate-100 rounded-xl" />
              </div>
            ))}
          </div>
        ) : error && items.length === 0 ? (
          <div className="bg-white border border-red-200 rounded-2xl p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-red-700">{error}</p>
            <button
              type="button"
              onClick={fetchFeed}
              className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
            >
              Retry Feed
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-3">
            <p className="text-base font-bold text-[#14213D]">
              {filter === 'singles' && requiresSinglesProfile
                ? 'Complete your 18+ Singles profile first'
                : filter === 'following'
                  ? 'You are not following anyone yet'
                  : filter === 'reels'
                    ? 'No video Reels found'
                    : 'No updates found'}
            </p>
            <p className="text-xs text-[#64748B] max-w-md mx-auto">
              {filter === 'singles' && requiresSinglesProfile
                ? 'To protect strict opposite-gender privacy (men see women only, women see men only), sign in and finish your 18+ Singles profile before browsing Singles.'
                : filter === 'following'
                  ? 'Follow creators and community members in All Feed to see their updates here.'
                  : 'Try switching filters or share the first update in your city.'}
            </p>
            {filter === 'singles' && requiresSinglesProfile && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => (user ? onNavigateTab('singles') : onOpenAuth('profile'))}
                  className="min-h-[40px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                >
                  {user ? 'Open 18+ Singles Setup' : 'Sign In to Join Singles'}
                </button>
              </div>
            )}
          </div>
        ) : filter === 'reels' ? (
          <div className="space-y-4">
            <ReelsFeed
              items={items}
              currentUserId={user?.id ?? null}
              followPendingByAuthor={followPendingByAuthor}
              onFollowToggle={handleToggleFollow}
              onReact={handleToggleLike}
              onOpenComments={(reelItem) => {
                setActiveReelCommentsItemId(reelItem.id);
                if (!openCommentsFor[reelItem.id]) {
                  void handleToggleComments(reelItem);
                }
              }}
              onShare={handleShare}
              onOpenPublicProfile={onOpenPublicProfile}
              onTrackView={handleTrackView}
              onExpandVideo={(media, index, title) => setLightbox({ items: media, index, title })}
              onShowAllFeed={() => {
                setFilter('all');
                setPage(1);
              }}
            />
            {activeReelCommentsItemId && (() => {
              const targetItem = items.find((x) => x.id === activeReelCommentsItemId);
              if (!targetItem) return null;
              const reelComments = commentsByItem[targetItem.id] ?? [];
              const topLevel = reelComments.filter((c) => !c.parentCommentId);
              const repliesByParent = reelComments.reduce<Record<number, SocialComment[]>>((acc, c) => {
                if (c.parentCommentId) {
                  acc[c.parentCommentId] = acc[c.parentCommentId] ?? [];
                  acc[c.parentCommentId].push(c);
                }
                return acc;
              }, {});
              const replyTarget = replyingToByItem[targetItem.id] ?? null;

              return (
                <section className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-[#14213D]">
                      Comments on {targetItem.itemType === 'single' ? targetItem.authorName : formatDisplayName(targetItem.authorName)}&apos;s Reel ({targetItem.commentsCount})
                    </h4>
                    <button
                      type="button"
                      onClick={() => setActiveReelCommentsItemId(null)}
                      className="text-xs font-semibold text-[#64748B] hover:text-[#14213D]"
                    >
                      Close
                    </button>
                  </div>
                  {loadingComments[targetItem.id] ? (
                    <p className="text-xs text-[#64748B]">Loading comments...</p>
                  ) : topLevel.length === 0 ? (
                    <p className="text-xs text-[#64748B]">No comments yet. Be the first to comment!</p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {topLevel.map((c) => (
                        <div key={c.id} className="space-y-1.5">
                          <div className="flex items-start gap-2">
                            <AvatarBadge src={c.authorAvatar} name={formatDisplayName(c.authorName)} size="sm" />
                            <div className="flex-1 min-w-0 bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl px-3 py-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#14213D] inline-flex items-center gap-1">
                                  {formatDisplayName(c.authorName)}
                                  {c.authorVerified && <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />}
                                </span>
                                <span className="text-[11px] text-[#64748B]">{formatTimeAgo(c.createdAt)}</span>
                              </div>
                              <p className="text-xs text-[#14213D] mt-0.5 break-words">
                                <LinkifiedText text={c.content} />
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  setReplyingToByItem((prev) => ({
                                    ...prev,
                                    [targetItem.id]: { id: c.id, authorName: formatDisplayName(c.authorName) },
                                  }))
                                }
                                className="mt-1 text-[11px] font-semibold text-[#1877F2] hover:underline"
                              >
                                Reply
                              </button>
                            </div>
                          </div>
                          {(repliesByParent[c.id] ?? []).map((reply) => (
                            <div key={reply.id} className="ml-6 pl-3 border-l-2 border-[#E5EAF1] flex items-start gap-2">
                              <AvatarBadge src={reply.authorAvatar} name={formatDisplayName(reply.authorName)} size="sm" />
                              <div className="flex-1 min-w-0 bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl px-3 py-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[#14213D] inline-flex items-center gap-1">
                                    {formatDisplayName(reply.authorName)}
                                    {reply.authorVerified && <BadgeCheck className="w-3 h-3 text-[#1877F2]" />}
                                  </span>
                                  <span className="text-[11px] text-[#64748B]">{formatTimeAgo(reply.createdAt)}</span>
                                </div>
                                <p className="text-xs text-[#14213D] mt-0.5 break-words">
                                  <LinkifiedText text={reply.content} />
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                  <form onSubmit={(e) => handleSubmitComment(e, targetItem)} className="space-y-1.5">
                    {replyTarget && (
                      <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-[#EAF3FF] text-[11px] font-semibold text-[#1455B8]">
                        <span>Replying to {formatDisplayName(replyTarget.authorName)}</span>
                        <button
                          type="button"
                          onClick={() => setReplyingToByItem((prev) => ({ ...prev, [targetItem.id]: null }))}
                          className="underline"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={commentDrafts[targetItem.id] ?? ''}
                        onFocus={() => {
                          if (!authLoading && !user) onOpenAuth('profile');
                        }}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({ ...prev, [targetItem.id]: e.target.value }))
                        }
                        placeholder={replyTarget ? `Reply to ${formatDisplayName(replyTarget.authorName)}...` : 'Write a comment...'}
                        className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D]"
                      />
                      <button
                        type="submit"
                        disabled={postingComment[targetItem.id] || !(commentDrafts[targetItem.id] ?? '').trim()}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Send
                      </button>
                    </div>
                  </form>
                </section>
              );
            })()}
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item, itemIdx) => {
              const isOwnSocial = item.itemType === 'social' && user?.id === item.authorId;
              const commentsOpen = Boolean(openCommentsFor[item.id]);
              const commentsList = commentsByItem[item.id] ?? [];
              const trState = translationsByItem[item.id];
              const mediaList: MediaAttachment[] =
                Array.isArray(item.media) && item.media.length > 0
                  ? item.media
                  : item.images.map((url) => ({ type: 'image' as const, url }));

              let ctaLabel = '';
              if (item.itemType === 'house') ctaLabel = t('action.view_house', 'View House');
              else if (item.itemType === 'job') ctaLabel = t('action.apply_whatsapp', 'Apply Now');
              else if (item.itemType === 'single') ctaLabel = 'View Profile';
              else if (item.itemType === 'market') ctaLabel = t('action.view_listing', 'View Item');

              return (
                <article
                  key={item.id}
                  className={`bg-white border rounded-2xl overflow-hidden transition-shadow ${
                    item.isSponsored
                      ? 'border-[#CFE2FF] ring-1 ring-[#EAF3FF] shadow-sm'
                      : 'border-[#E5EAF1]'
                  }`}
                >
                  <FeedVisibilityTracker
                    item={item}
                    onViewed={handleTrackView}
                    onSponsoredImpression={(it) => handleTrackSponsored(it, 'impression')}
                  />

                  {item.isSponsored && (
                    <div className="px-4 py-1.5 bg-[#EAF3FF] border-b border-[#CFE2FF] flex items-center justify-between gap-2 text-[11px] font-bold text-[#1455B8]">
                      <span className="inline-flex items-center gap-1.5 uppercase tracking-wider">
                        <Megaphone className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                        {t('feed.sponsored_featured', 'Sponsored · Featured Ad')}
                      </span>
                      {user && item.authorId === user.id && item.sponsoredUntil && (
                        <span className="font-semibold text-[#1877F2]">
                          Active until {formatShortDate(item.sponsoredUntil)}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Card Header */}
                  <div className="p-4 pb-2.5 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (item.itemType === 'single') {
                            onNavigateTab('singles');
                          } else if (item.authorId > 0 && onOpenPublicProfile) {
                            onOpenPublicProfile(item.authorId);
                          }
                        }}
                        className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                        title={
                          item.itemType === 'single'
                            ? 'Open Singles section'
                            : `View ${formatDisplayName(item.authorName)}'s profile`
                        }
                      >
                        <AvatarBadge
                          src={item.authorAvatar}
                          name={item.itemType === 'single' ? item.authorName : formatDisplayName(item.authorName)}
                        />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              if (item.itemType === 'single') {
                                onNavigateTab('singles');
                              } else if (item.authorId > 0 && onOpenPublicProfile) {
                                onOpenPublicProfile(item.authorId);
                              }
                            }}
                            className="text-sm font-bold text-[#14213D] hover:text-[#1877F2] hover:underline truncate text-left"
                          >
                            {item.itemType === 'single' ? item.authorName : formatDisplayName(item.authorName)}
                          </button>
                          {item.authorVerified && (
                            <BadgeCheck
                              className="w-4 h-4 text-[#1877F2] shrink-0"
                              aria-label="Verified member"
                            />
                          )}
                          {item.isSponsored && (
                            <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                              {t('feed.sponsored', 'SPONSORED')}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#64748B] flex items-center gap-1 flex-wrap mt-0.5">
                          <span className="font-semibold text-[#1877F2]">{item.categoryLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5">
                            <MapPin className="w-3 h-3" aria-hidden="true" />
                            {[item.location, item.country && item.country !== 'All' ? item.country : '']
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTimeAgo(item.createdAt)}</span>
                          {item.editedAt && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#1455B8] font-medium">
                                Edited {formatTimeAgo(item.editedAt)}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.authorId > 0 &&
                        item.itemType !== 'single' &&
                        user?.id !== item.authorId && (
                          <button
                            type="button"
                            disabled={Boolean(followPendingByAuthor[item.authorId])}
                            onClick={() => handleToggleFollow(item.authorId)}
                            className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                              item.authorFollowedByMe
                                ? 'bg-[#EAF3FF] text-[#1455B8] border border-[#CFE2FF] hover:bg-[#D8E8FF]'
                                : 'bg-white border border-[#E5EAF1] text-[#14213D] hover:bg-[#EAF3FF] hover:text-[#1455B8]'
                            }`}
                          >
                            {item.authorFollowedByMe ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="hidden sm:inline">Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="hidden sm:inline">Follow</span>
                              </>
                            )}
                          </button>
                        )}

                      {item.authorId > 0 &&
                        item.itemType !== 'single' &&
                        user?.id !== item.authorId &&
                        onOpenChat && (
                          <button
                            type="button"
                            onClick={() => onOpenChat(item.authorId)}
                            title={`Message ${formatDisplayName(item.authorName)}`}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#EAF3FF] hover:bg-[#d8e8ff] text-[#1455B8] text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span className="hidden sm:inline">Message</span>
                          </button>
                        )}

                      {isOwnSocial && (
                        <>
                          {confirmDeleteId === item.targetId ? (
                            <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                              <span className="text-[11px] font-semibold text-red-700">Delete?</span>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-[11px] font-semibold text-[#64748B] hover:text-[#14213D] px-1.5"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSocialPost(item.targetId, item.id)}
                                className="text-[11px] font-bold text-white bg-red-600 hover:bg-red-700 rounded px-2 py-0.5"
                              >
                                Confirm
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditPost(item)}
                                aria-label="Edit post"
                                title="Edit post"
                                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-[#64748B] hover:text-[#1455B8] hover:bg-[#EAF3FF] inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                <span className="hidden sm:inline">Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.targetId)}
                                aria-label="Delete post"
                                title="Delete post"
                                className="min-h-[34px] min-w-[34px] rounded-lg text-[#64748B] hover:text-red-600 hover:bg-red-50 flex items-center justify-center"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Edit Form for Owned Social Post */}
                  {isOwnSocial && editingPostId === item.targetId ? (
                    <form
                      onSubmit={(e) => handleSaveEditPost(e, item)}
                      className="px-4 pb-4 space-y-3 border-t border-[#E5EAF1] pt-3 bg-[#F7F9FC]/60"
                    >
                      <textarea
                        rows={3}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        placeholder="Update your post text..."
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E5EAF1] text-sm text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                      {editLinkPreview.loading && <LinkPreviewSkeleton />}
                      {!editLinkPreview.loading && editLinkPreview.preview && (
                        <LinkPreviewCard
                          preview={editLinkPreview.preview}
                          onRemove={editLinkPreview.dismissPreview}
                        />
                      )}
                      {editMedia.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {editMedia.map((m, idx) => (
                            <div
                              key={`${m.url}-${idx}`}
                              className="relative rounded-xl overflow-hidden border border-[#E5EAF1] bg-white"
                            >
                              {m.type === 'video' ? (
                                <VideoPlayer
                                  src={m.url}
                                  poster={m.thumbnailUrl}
                                  onDelete={() => handleRemoveEditMedia(idx)}
                                />
                              ) : (
                                <>
                                  <img
                                    src={resolveAssetUrl(m.url)}
                                    alt={`Edit attachment ${idx + 1}`}
                                    className="w-full max-h-52 object-contain mx-auto"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveEditMedia(idx)}
                                    aria-label="Remove photo"
                                    className="absolute top-2 right-2 min-h-[28px] min-w-[28px] rounded-lg bg-[#14213D]/85 text-white flex items-center justify-center"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {editVideoPct !== null && (
                        <p className="text-xs font-semibold text-[#1455B8] tabular-nums">
                          Uploading video... {editVideoPct}%
                        </p>
                      )}
                      {editError && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {editError}
                        </p>
                      )}
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="min-h-[36px] px-3 rounded-lg bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5 text-[#1877F2]" />
                            Add Photos
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={handleEditImagePick}
                              className="sr-only"
                            />
                          </label>
                          {mediaRules.allowVideoUploads && (
                            <label className="min-h-[36px] px-3 rounded-lg bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 cursor-pointer">
                              <Film className="w-3.5 h-3.5 text-[#1877F2]" />
                              Add Video
                              <input
                                type="file"
                                accept={mediaRules.allowedVideoTypes.join(',')}
                                onChange={handleEditVideoPick}
                                disabled={editVideoPct !== null}
                                className="sr-only"
                              />
                            </label>
                          )}
                          <select
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white border border-[#E5EAF1] text-xs text-[#14213D]"
                          >
                            {POST_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>

                        <LocationSelector
                          mode="input"
                          compact
                          includeSuburb={false}
                          value={editLoc}
                          onChange={setEditLoc}
                        />

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPostId(null)}
                            className="min-h-[36px] px-3 rounded-lg border border-[#E5EAF1] bg-white text-xs font-semibold text-[#64748B]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit || editVideoPct !== null}
                            className="min-h-[36px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-60"
                          >
                            {savingEdit ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : (
                    <>
                      {/* Card Body */}
                      <div className="px-4 pb-3 space-y-2.5">
                        {item.title && item.itemType === 'social' && (
                          <h3 className="text-base font-bold text-[#14213D] leading-snug">
                            {item.title}
                          </h3>
                        )}

                        {item.itemType === 'house' && (
                          <div className="flex items-baseline justify-between gap-3">
                            <h3 className="text-base font-bold text-[#14213D] leading-snug">
                              {item.title}
                            </h3>
                            {item.meta.price !== undefined && (
                              <span className="text-base font-extrabold text-[#1877F2] tabular-nums whitespace-nowrap shrink-0">
                                ${item.meta.price.toLocaleString()}/mo
                              </span>
                            )}
                          </div>
                        )}

                        {item.itemType === 'job' && (
                          <div className="p-3 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <h3 className="text-base font-bold text-[#14213D]">{item.title}</h3>
                              {item.meta.salary && (
                                <span className="text-xs font-bold text-[#1455B8] tabular-nums whitespace-nowrap shrink-0">
                                  {item.meta.salary}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-medium text-[#64748B]">
                              {item.meta.employer} · {item.meta.employmentType} · {item.location}
                            </p>
                          </div>
                        )}

                        {item.itemType === 'market' && (
                          <div className="flex items-baseline justify-between gap-3">
                            <h3 className="text-base font-bold text-[#14213D] leading-snug">
                              {item.title}
                            </h3>
                            {item.meta.price !== undefined && (
                              <span className="text-base font-extrabold text-[#1877F2] tabular-nums whitespace-nowrap shrink-0">
                                {item.meta.currency === 'ZiG'
                                  ? `ZiG ${item.meta.price.toLocaleString()}`
                                  : `$${item.meta.price.toLocaleString()}`}
                              </span>
                            )}
                          </div>
                        )}

                        {item.itemType === 'single' && (
                          <p className="text-xs font-semibold text-[#1455B8]">
                            Looking for{' '}
                            {item.meta.intention === 'marriage'
                              ? 'Marriage'
                              : item.meta.intention === 'serious_relationship'
                                ? 'Serious Relationship'
                                : 'Dating'}
                            {typeof item.meta.childrenCount === 'number'
                              ? ` · ${item.meta.childrenCount} ${item.meta.childrenCount === 1 ? 'child' : 'children'}`
                              : ''}
                          </p>
                        )}

                        {item.content && (
                          <div className="space-y-1.5">
                            <p className="text-sm text-[#14213D] leading-relaxed whitespace-pre-line break-words">
                              <LinkifiedText
                                text={
                                  trState?.showTranslated && trState.translated
                                    ? trState.translated
                                    : item.content
                                }
                              />
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleToggleTranslate(item)}
                                disabled={trState?.loading}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1877F2] hover:underline disabled:opacity-60"
                              >
                                <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                                {trState?.loading
                                  ? t('action.translating', 'Translating...')
                                  : trState?.showTranslated
                                    ? t('action.view_original', 'View Original')
                                    : t('action.translate', 'Translate')}
                              </button>
                              {trState?.showTranslated && trState.sourceLang && (
                                <span className="text-[11px] text-[#64748B]">
                                  {t('feed.translated_from', 'Translated from')} {trState.sourceLang}
                                </span>
                              )}
                              {trState?.error && (
                                <span className="text-[11px] text-amber-700">{trState.error}</span>
                              )}
                            </div>
                          </div>
                        )}

                        {(() => {
                          const previewToShow =
                            item.linkPreview ??
                            (item.content ? buildInstantWhatsappPreview(item.content) : null);
                          return previewToShow ? (
                            <div className="pt-1">
                              <LinkPreviewCard preview={previewToShow} />
                            </div>
                          ) : null;
                        })()}

                      </div>

                      {/* Card Media + Matched-Width Facebook-Style CHAT ON WHATSAPP Button */}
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
                            <div className="px-4 pb-3">
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#25D366] hover:bg-[#1EBE5D] active:bg-[#1AA64F] text-white text-xs sm:text-sm font-semibold tracking-wide transition-colors shadow-xs whitespace-nowrap"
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
                            className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 bg-[#25D366] hover:bg-[#1EBE5D] active:bg-[#1AA64F] text-white text-xs sm:text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
                          >
                            <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            {WHATSAPP_CHAT_BUTTON_LABEL}
                          </a>
                        ) : null;

                        if (item.itemType === 'house' || item.itemType === 'market') {
                          return (
                            <div className="px-4 pb-3">
                              <div className="relative rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]">
                                <button
                                  type="button"
                                  onClick={() => handleCategoryAction(item)}
                                  className="block w-full text-left"
                                >
                                  <ListingImage
                                    src={mediaList[0].url}
                                    alt={item.title || item.authorName}
                                    variant={item.itemType}
                                    photoCount={mediaList.length}
                                    priority={itemIdx < 2}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      items: mediaList,
                                      index: 0,
                                      title: item.title || item.authorName,
                                    })
                                  }
                                  aria-label="View full screen"
                                  className="absolute top-2.5 right-2.5 min-h-[32px] px-2.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <Maximize2 className="w-3.5 h-3.5" />
                                  Full View
                                </button>
                                {attachedWaButton}
                              </div>
                            </div>
                          );
                        }

                        if (item.itemType === 'single') {
                          return (
                            <div className="px-4 pb-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setLightbox({
                                    items: mediaList,
                                    index: 0,
                                    title: item.authorName,
                                  })
                                }
                                className="block w-full rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC] relative group min-h-[180px]"
                              >
                                <img
                                  src={resolveThumbUrl(mediaList[0].url, 480) ?? resolveAssetUrl(mediaList[0].url)}
                                  alt={item.authorName}
                                  className="w-full max-h-[380px] object-contain mx-auto"
                                  loading={itemIdx < 2 ? 'eager' : 'lazy'}
                                  decoding="async"
                                />
                                <span className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded-lg bg-slate-900/70 text-white text-[11px] font-semibold inline-flex items-center gap-1">
                                  <Maximize2 className="w-3 h-3" />
                                  View Full
                                </span>
                              </button>
                            </div>
                          );
                        }

                        if (mediaList.length === 1 && mediaList[0].type === 'image') {
                          const singleImg = mediaList[0];
                          return (
                            <div className="px-4 pb-3 flex flex-col items-center">
                              <div className="inline-flex flex-col max-w-full min-w-[200px] rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightbox({
                                      items: mediaList,
                                      index: 0,
                                      title: item.title || item.authorName,
                                    })
                                  }
                                  className="relative block group flex items-center justify-center bg-[#F7F9FC]"
                                >
                                  <img
                                    src={resolveThumbUrl(singleImg.url, 480) ?? resolveAssetUrl(singleImg.url)}
                                    alt={item.title || 'Attachment 1'}
                                    className="block max-w-full w-auto h-auto max-h-[420px] object-contain"
                                    loading={itemIdx < 2 ? 'eager' : 'lazy'}
                                    decoding="async"
                                  />
                                  <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-slate-900/65 text-white text-[10px] font-semibold opacity-90 group-hover:opacity-100 inline-flex items-center gap-1">
                                    <Maximize2 className="w-3 h-3" />
                                    Full
                                  </span>
                                </button>
                                {attachedWaButton}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="px-4 pb-3">
                            <div className="rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]">
                              <div
                                className={`grid gap-1 ${
                                  mediaList.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                                }`}
                              >
                                {mediaList.map((m, idx) =>
                                  m.type === 'video' ? (
                                    <div key={`${m.url}-${idx}`} className={mediaList.length > 1 ? 'sm:col-span-2' : ''}>
                                      <VideoPlayer
                                        src={m.url}
                                        poster={m.thumbnailUrl}
                                        onExpand={() =>
                                          setLightbox({
                                            items: mediaList,
                                            index: idx,
                                            title: item.authorName,
                                          })
                                        }
                                      />
                                    </div>
                                  ) : (
                                    <button
                                      key={`${m.url}-${idx}`}
                                      type="button"
                                      onClick={() =>
                                        setLightbox({
                                          items: mediaList,
                                          index: idx,
                                          title: item.title || item.authorName,
                                        })
                                      }
                                      className="relative overflow-hidden bg-[#F7F9FC] w-full min-h-[160px] flex items-center justify-center group"
                                    >
                                      <img
                                        src={resolveThumbUrl(m.url, 480) ?? resolveAssetUrl(m.url)}
                                        alt={item.title || `Attachment ${idx + 1}`}
                                        className="w-full max-h-[420px] object-contain mx-auto"
                                        loading={itemIdx < 2 && idx === 0 ? 'eager' : 'lazy'}
                                        decoding="async"
                                      />
                                      <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-slate-900/65 text-white text-[10px] font-semibold opacity-90 group-hover:opacity-100 inline-flex items-center gap-1">
                                        <Maximize2 className="w-3 h-3" />
                                        Full
                                      </span>
                                    </button>
                                  )
                                )}
                              </div>
                              {attachedWaButton}
                            </div>
                          </div>
                        );
                      })()}
                    </>
                  )}

                  {/* Wall Views & Reaction Breakdown Line */}
                  <div className="px-4 py-2 border-t border-[#E5EAF1] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] bg-white">
                    <span className="inline-flex items-center gap-1.5 tabular-nums font-medium">
                      <Eye className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                      <span>{item.viewsCount ?? 0} Views</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.likesCount} Likes</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.commentsCount} Comments</span>
                    </span>
                    {item.reactionSummary && item.likesCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        {REACTION_OPTIONS.filter((opt) => (item.reactionSummary?.[opt.type] ?? 0) > 0).map(
                          (opt) => (
                            <span key={opt.type} className="inline-flex items-center gap-0.5">
                              <span>{opt.emoji}</span>
                              <span>{item.reactionSummary?.[opt.type]}</span>
                            </span>
                          )
                        )}
                      </span>
                    )}
                  </div>

                  {/* Engagement & Action Bar */}
                  <div className="px-4 py-2 border-t border-[#E5EAF1] flex flex-wrap items-center justify-between gap-2 bg-[#F7F9FC]/60 relative">
                    <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
                      <div
                        className="relative"
                        onMouseLeave={() =>
                          setReactionPickerFor((curr) => (curr === item.id ? null : curr))
                        }
                      >
                        {reactionPickerFor === item.id && (
                          <div
                            className="absolute bottom-full left-0 mb-1.5 z-20 flex items-center gap-1 px-2 py-1.5 rounded-2xl bg-white border border-[#E5EAF1] shadow-lg"
                            role="group"
                            aria-label="Choose a reaction"
                          >
                            {REACTION_OPTIONS.map((opt) => (
                              <button
                                key={opt.type}
                                type="button"
                                onClick={() => handleToggleLike(item, opt.type)}
                                title={opt.label}
                                aria-label={opt.label}
                                className={`min-h-[34px] min-w-[34px] rounded-full flex items-center justify-center text-base transition-transform hover:scale-125 ${
                                  item.myReaction === opt.type ? 'bg-[#EAF3FF]' : 'hover:bg-[#F7F9FC]'
                                }`}
                              >
                                {opt.emoji}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="inline-flex items-center">
                          <button
                            type="button"
                            onMouseEnter={() => setReactionPickerFor(item.id)}
                            onClick={() => handleToggleLike(item)}
                            className={`min-h-[40px] px-2.5 rounded-l-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                              item.likedByMe
                                ? 'bg-[#EAF3FF] text-[#1877F2]'
                                : 'text-[#64748B] hover:text-[#14213D] hover:bg-white'
                            }`}
                          >
                            {item.likedByMe && item.myReaction ? (
                              <span className="text-sm leading-none" aria-hidden="true">
                                {REACTION_OPTIONS.find((r) => r.type === item.myReaction)?.emoji || '👍'}
                              </span>
                            ) : (
                              <ThumbsUp className="w-4 h-4" aria-hidden="true" />
                            )}
                            <span className="tabular-nums">{item.likesCount}</span>
                            <span className="hidden sm:inline">
                              {item.likedByMe && item.myReaction
                                ? REACTION_OPTIONS.find((r) => r.type === item.myReaction)?.label || 'Like'
                                : t('action.like', 'Like')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReactionPickerFor((curr) => (curr === item.id ? null : item.id))
                            }
                            aria-label="Open reactions picker"
                            title="More reactions"
                            className={`min-h-[40px] px-1.5 rounded-r-lg border-l border-[#E5EAF1] text-[10px] font-bold transition-colors ${
                              item.likedByMe
                                ? 'bg-[#EAF3FF] text-[#1877F2]'
                                : 'text-[#64748B] hover:text-[#14213D] hover:bg-white'
                            }`}
                          >
                            ▾
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleComments(item)}
                        className={`min-h-[40px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                          commentsOpen
                            ? 'bg-[#EAF3FF] text-[#1877F2]'
                            : 'text-[#64748B] hover:text-[#14213D] hover:bg-white'
                        }`}
                      >
                        <MessageSquare className="w-4 h-4" aria-hidden="true" />
                        <span className="tabular-nums">{item.commentsCount}</span>
                        <span className="hidden sm:inline">{t('action.comment', 'Comment')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleShare(item)}
                        className="min-h-[40px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] hover:text-[#14213D] hover:bg-white transition-colors"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                        ) : (
                          <Share2 className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span className="tabular-nums">{item.sharesCount}</span>
                        <span className="hidden sm:inline">
                          {copiedId === item.id ? t('action.shared', 'Shared') : t('action.share', 'Share')}
                        </span>
                      </button>

                      {item.itemType !== 'single' && onToggleSave && item.targetId > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleSave(
                              item.itemType as 'job' | 'house' | 'market' | 'social',
                              item.targetId
                            )
                          }
                          aria-label="Bookmark item"
                          className={`min-h-[40px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition-colors ${
                            savedKeys?.has(item.id) || item.savedByMe
                              ? 'bg-[#EAF3FF] text-[#1877F2]'
                              : 'text-[#64748B] hover:text-[#14213D] hover:bg-white'
                          }`}
                        >
                          <Bookmark
                            className={`w-4 h-4 ${
                              savedKeys?.has(item.id) || item.savedByMe ? 'fill-[#1877F2]' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span className="hidden sm:inline">
                            {savedKeys?.has(item.id) || item.savedByMe
                              ? t('action.saved', 'Saved')
                              : t('action.save', 'Save')}
                          </span>
                        </button>
                      )}

                      {user &&
                        item.authorId === user.id &&
                        item.itemType !== 'single' &&
                        !item.id.startsWith('campaign:') &&
                        item.targetId > 0 &&
                        onSponsorItem && (
                          <button
                            type="button"
                            onClick={() => onSponsorItem(item)}
                            className={`min-h-[40px] px-3 rounded-lg inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                              item.isSponsored
                                ? 'bg-[#EAF3FF] text-[#1455B8] border border-[#CFE2FF] hover:bg-[#D9E9FF]'
                                : 'bg-[#1877F2] hover:bg-[#1455B8] text-white'
                            }`}
                          >
                            <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{item.isSponsored ? 'Extend Ad' : 'Sponsor'}</span>
                          </button>
                        )}

                      {item.itemType === 'social' && !isOwnSocial && item.targetId > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setReportOpenFor((curr) => (curr === item.targetId ? null : item.targetId))
                          }
                          aria-label="Report post"
                          title="Report post"
                          className="min-h-[40px] px-2 rounded-lg inline-flex items-center text-xs text-[#64748B] hover:text-red-600 hover:bg-white transition-colors"
                        >
                          <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {item.ctaUrl ? (
                      <a
                        href={item.ctaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleTrackSponsored(item, 'click')}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <span>{item.ctaLabel || 'Learn More'}</span>
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : (
                      ctaLabel && (
                        <button
                          type="button"
                          onClick={() => handleCategoryAction(item)}
                          className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <span>{ctaLabel}</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )
                    )}
                  </div>

                  {item.itemType === 'social' && reportedIds[item.targetId] && (
                    <div className="px-4 py-2 bg-[#EAF3FF] border-t border-[#CFE2FF] text-xs text-[#1455B8]">
                      Thank you — this post has been flagged for moderator review.
                    </div>
                  )}

                  {item.itemType === 'social' &&
                    reportOpenFor === item.targetId &&
                    !reportedIds[item.targetId] && (
                      <form
                        onSubmit={(e) => handleSubmitSocialReport(e, item)}
                        className="px-4 py-2.5 bg-[#F7F9FC] border-t border-[#E5EAF1] flex flex-wrap items-center gap-2"
                      >
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value)}
                          className="flex-1 min-w-[180px] min-h-[36px] px-2.5 rounded-lg border border-[#E5EAF1] bg-white text-xs text-[#14213D]"
                        >
                          <option value="Spam or misleading post">Spam or misleading post</option>
                          <option value="Harassment or hate speech">Harassment or hate speech</option>
                          <option value="Scam or fraudulent promotion">Scam or fraudulent promotion</option>
                          <option value="Inappropriate content">Inappropriate content</option>
                        </select>
                        <button
                          type="submit"
                          disabled={reportingId === item.targetId}
                          className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                        >
                          {reportingId === item.targetId ? 'Sending...' : 'Report Post'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportOpenFor(null)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-[#E5EAF1] bg-white text-xs text-[#64748B]"
                        >
                          Cancel
                        </button>
                      </form>
                    )}

                  {/* Expandable Comments Section with Threaded Replies */}
                  {commentsOpen && (() => {
                    const topLevelComments = commentsList.filter((c) => !c.parentCommentId);
                    const repliesMap = commentsList.reduce<Record<number, SocialComment[]>>((acc, c) => {
                      if (c.parentCommentId) {
                        acc[c.parentCommentId] = acc[c.parentCommentId] ?? [];
                        acc[c.parentCommentId].push(c);
                      }
                      return acc;
                    }, {});
                    const replyTarget = replyingToByItem[item.id] ?? null;

                    return (
                      <div className="px-4 py-3 border-t border-[#E5EAF1] bg-white space-y-3">
                        {loadingComments[item.id] ? (
                          <p className="text-xs text-[#64748B]">Loading comments...</p>
                        ) : topLevelComments.length === 0 ? (
                          <p className="text-xs text-[#64748B]">
                            No comments yet. Start the conversation!
                          </p>
                        ) : (
                          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                            {topLevelComments.map((c) => (
                              <div key={c.id} className="space-y-1.5">
                                <div className="flex items-start gap-2.5">
                                  <AvatarBadge src={c.authorAvatar} name={formatDisplayName(c.authorName)} size="sm" />
                                  <div className="flex-1 min-w-0 bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl px-3 py-2">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-[#14213D] inline-flex items-center gap-1">
                                        {formatDisplayName(c.authorName)}
                                        {c.authorVerified && (
                                          <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />
                                        )}
                                      </span>
                                      <span className="text-[11px] text-[#64748B]">
                                        {formatTimeAgo(c.createdAt)}
                                      </span>
                                    </div>
                                    <p className="text-xs text-[#14213D] mt-0.5 leading-relaxed break-words">
                                      <LinkifiedText text={c.content} />
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReplyingToByItem((prev) => ({
                                          ...prev,
                                          [item.id]: { id: c.id, authorName: formatDisplayName(c.authorName) },
                                        }))
                                      }
                                      className="mt-1 text-[11px] font-semibold text-[#1877F2] hover:underline"
                                    >
                                      Reply
                                    </button>
                                  </div>
                                </div>

                                {(repliesMap[c.id] ?? []).map((reply) => (
                                  <div
                                    key={reply.id}
                                    className="ml-6 pl-3 border-l-2 border-[#E5EAF1] flex items-start gap-2"
                                  >
                                    <AvatarBadge
                                      src={reply.authorAvatar}
                                      name={formatDisplayName(reply.authorName)}
                                      size="sm"
                                    />
                                    <div className="flex-1 min-w-0 bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl px-3 py-1.5">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-[#14213D] inline-flex items-center gap-1">
                                          {formatDisplayName(reply.authorName)}
                                          {reply.authorVerified && (
                                            <BadgeCheck className="w-3 h-3 text-[#1877F2]" />
                                          )}
                                        </span>
                                        <span className="text-[11px] text-[#64748B]">
                                          {formatTimeAgo(reply.createdAt)}
                                        </span>
                                      </div>
                                      <p className="text-xs text-[#14213D] mt-0.5 leading-relaxed break-words">
                                        <LinkifiedText text={reply.content} />
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}

                        <form
                          onSubmit={(e) => handleSubmitComment(e, item)}
                          className="space-y-1.5"
                        >
                          {replyTarget && (
                            <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-[#EAF3FF] text-[11px] font-semibold text-[#1455B8]">
                              <span>Replying to {formatDisplayName(replyTarget.authorName)}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setReplyingToByItem((prev) => ({ ...prev, [item.id]: null }))
                                }
                                className="underline"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={commentDrafts[item.id] ?? ''}
                              onFocus={() => {
                                if (!authLoading && !user) onOpenAuth('profile');
                              }}
                              onChange={(e) =>
                                setCommentDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              placeholder={
                                replyTarget
                                  ? `Reply to ${formatDisplayName(replyTarget.authorName)}...`
                                  : user
                                    ? 'Write a comment...'
                                    : authLoading
                                      ? 'Loading...'
                                      : 'Sign in to comment...'
                              }
                              className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1877F2]"
                            />
                            <button
                              type="submit"
                              disabled={postingComment[item.id] || !(commentDrafts[item.id] ?? '').trim()}
                              className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-50"
                            >
                              Send
                            </button>
                          </div>
                        </form>
                      </div>
                    );
                  })()}
                </article>
              );
            })}

            {/* Infinite Scroll Sentinel & Load More Button */}
            <div ref={loadMoreSentinelRef} className="h-2 w-full" aria-hidden="true" />
            {page < totalPages && (
              <div className="flex items-center justify-center pt-1">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[44px] px-5 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-xs font-bold text-[#1455B8] disabled:opacity-50 transition-colors"
                >
                  {loadingMore ? 'Loading more updates...' : 'Load More Updates'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT RAIL (Desktop): Brand Promise & Quick Discovery */}
      <aside className="hidden lg:block lg:col-span-3 space-y-4 sticky top-20">
        <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
            <h3 className="text-sm font-bold text-[#14213D]">BLUEYAD Live</h3>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Your world. Your people. Your opportunities.
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setFilter('houses');
                setPage(1);
              }}
              className="p-2.5 rounded-xl bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-left transition-colors"
            >
              <div className="text-base font-extrabold text-[#1877F2] tabular-nums">
                {counts.houses}
              </div>
              <div className="text-[11px] font-semibold text-[#14213D]">Houses</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter('jobs');
                setPage(1);
              }}
              className="p-2.5 rounded-xl bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-left transition-colors"
            >
              <div className="text-base font-extrabold text-[#1877F2] tabular-nums">
                {counts.jobs}
              </div>
              <div className="text-[11px] font-semibold text-[#14213D]">Jobs</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter('singles');
                setPage(1);
              }}
              className="p-2.5 rounded-xl bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-left transition-colors"
            >
              <div className="text-base font-extrabold text-[#1877F2] tabular-nums">
                {counts.singles}
              </div>
              <div className="text-[11px] font-semibold text-[#14213D]">Singles</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter('market');
                setPage(1);
              }}
              className="p-2.5 rounded-xl bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-left transition-colors"
            >
              <div className="text-base font-extrabold text-[#1877F2] tabular-nums">
                {counts.market}
              </div>
              <div className="text-[11px] font-semibold text-[#14213D]">Market</div>
            </button>
          </div>
        </div>

        <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-[#14213D]">
            <ShieldCheck className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
            <h3 className="text-xs font-bold uppercase tracking-wider">Safe Community Tips</h3>
          </div>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Look for the <strong className="text-[#1877F2]">Verified</strong> badge on member
            profiles, inspect rentals or goods in person before paying deposits, and keep all
            Singles WhatsApp details private.
          </p>
          {user && !user.isBlueVerified && (
            <button
              type="button"
              onClick={() => onOpenAuth('profile')}
              className="w-full min-h-[38px] rounded-lg bg-[#EAF3FF] hover:bg-[#D9E9FF] text-[#1455B8] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Request Account Verification
            </button>
          )}
        </div>
      </aside>

      {lightbox && (
        <MediaViewerModal
          items={lightbox.items}
          initialIndex={lightbox.index}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
