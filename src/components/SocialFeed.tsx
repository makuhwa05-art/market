import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Bookmark,
  Briefcase,
  Check,
  Flag,
  Heart,
  Home,
  ImagePlus,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Send,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ZIMBABWE_LOCATIONS } from '../types';
import type {
  SocialCategoryFilter,
  SocialComment,
  SocialFeedItem,
  TabType,
} from '../types';
import { compressImageFile } from '../utils/imageCompression';
import { formatTimeAgo } from '../utils/whatsapp';
import { ListingImage } from './ListingImage';
import type { DetailSelection } from './DetailModal';

interface SocialFeedProps {
  refreshTrigger: number;
  savedKeys?: Set<string>;
  onToggleSave?: (targetType: 'job' | 'house' | 'market' | 'social', targetId: number) => void;
  onOpenPublicProfile?: (userId: number) => void;
  onNavigateTab: (tab: TabType) => void;
  onOpenDetail: (selection: DetailSelection) => void;
  onOpenPostModal: () => void;
  onOpenAuth: (section?: 'profile' | 'ads' | 'saved' | 'notifications' | 'wallet') => void;
}

const FEED_FILTERS: Array<{ id: SocialCategoryFilter; label: string }> = [
  { id: 'all', label: 'All Feed' },
  { id: 'general', label: 'Community' },
  { id: 'houses', label: 'Houses' },
  { id: 'singles', label: 'Singles' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'market', label: 'Market' },
];

const POST_CATEGORIES = ['Community', 'Opportunities', 'Advice', 'Events', 'Discussion'] as const;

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
        src={src}
        alt={name}
        className={`${dim} rounded-full object-cover border border-[#E5EAF1] shrink-0 bg-[#EAF3FF]`}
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
  onNavigateTab,
  onOpenDetail,
  onOpenPostModal,
  onOpenAuth,
}: SocialFeedProps) {
  const { user, loading: authLoading, unreadCount, authHeaders } = useAuth();
  const [items, setItems] = useState<SocialFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<SocialCategoryFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [counts, setCounts] = useState({ general: 0, houses: 0, jobs: 0, market: 0, singles: 0 });

  // Composer state
  const [postContent, setPostContent] = useState('');
  const [postLocation, setPostLocation] = useState(user?.city || 'Harare');
  const [postCategory, setPostCategory] = useState<string>('Community');
  const [postImage, setPostImage] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [composerError, setComposerError] = useState('');
  const [composerSuccess, setComposerSuccess] = useState('');

  // Inline Edit & Delete Confirmation state for own Social posts
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Community');
  const [editLocation, setEditLocation] = useState<string>('Harare');
  const [editImage, setEditImage] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Social post reporting state
  const [reportOpenFor, setReportOpenFor] = useState<number | null>(null);
  const [reportReason, setReportReason] = useState('Spam or misleading post');
  const [reportingId, setReportingId] = useState<number | null>(null);
  const [reportedIds, setReportedIds] = useState<Record<number, boolean>>({});

  // Comments & sharing state keyed by composite item.id (e.g. "house:3")
  const [openCommentsFor, setOpenCommentsFor] = useState<Record<string, boolean>>({});
  const [commentsByItem, setCommentsByItem] = useState<Record<string, SocialComment[]>>({});
  const [loadingComments, setLoadingComments] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [postingComment, setPostingComment] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (user?.city) {
      setPostLocation(user.city);
    }
  }, [user?.city]);

  const fetchFeed = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        filter,
        page: String(page),
        limit: '14',
      });
      if (searchQuery) params.set('q', searchQuery);
      if (locationFilter !== 'All') params.set('location', locationFilter);

      const res = await fetch(`/api/social/feed?${params.toString()}`, {
        headers: { ...authHeaders() },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not load the Social feed.');
        return;
      }
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotalPages(data.totalPages || 1);
      if (data.counts) setCounts(data.counts);
    } catch {
      setError('Network error while loading the Social feed.');
    } finally {
      setLoading(false);
    }
  }, [filter, page, searchQuery, locationFilter, authHeaders]);

  useEffect(() => {
    fetchFeed();
  }, [fetchFeed, refreshTrigger, user?.id]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setComposerError('');
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1080,
        quality: 0.84,
        maxBytes: 180 * 1024,
      });
      setPostImage(compressed.dataUrl);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not prepare image.');
    } finally {
      e.target.value = '';
    }
  };

  const handlePublishPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authLoading) return;
    if (!user) {
      onOpenAuth('profile');
      return;
    }
    if (!postContent.trim() && !postImage) {
      setComposerError('Write something or attach a photo to post.');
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
          location: postLocation,
          category: postCategory,
          imageUrl: postImage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setComposerError(data.error || 'Could not publish post.');
        return;
      }
      setPostContent('');
      setPostImage(null);
      setComposerSuccess('Your post is live on BLUEYAD Social!');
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
    setEditLocation(item.location || user?.city || 'Harare');
    setEditImage(item.images[0] ?? null);
    setEditError('');
    setConfirmDeleteId(null);
  };

  const handleEditImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setEditError('');
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1080,
        quality: 0.84,
        maxBytes: 180 * 1024,
      });
      setEditImage(compressed.dataUrl);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not prepare replacement image.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveEditPost = async (e: React.FormEvent, item: SocialFeedItem) => {
    e.preventDefault();
    if (!user) return;
    if (!editContent.trim() && !editImage) {
      setEditError('Post must have text or an image.');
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
          location: editLocation,
          imageUrl: editImage,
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
                location: updated.location,
                images: updated.images,
                editedAt: updated.editedAt ?? new Date().toISOString(),
              }
            : x
        )
      );
      setEditingPostId(null);
    } catch {
      setEditError('Network error saving post changes.');
    } finally {
      setSavingEdit(false);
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

  const handleToggleLike = async (item: SocialFeedItem) => {
    if (!user) {
      onOpenAuth('profile');
      return;
    }

    const prevLiked = item.likedByMe;
    const prevCount = item.likesCount;

    // Optimistic UI update
    setItems((prev) =>
      prev.map((x) =>
        x.id === item.id
          ? {
              ...x,
              likedByMe: !prevLiked,
              likesCount: Math.max(0, prevCount + (prevLiked ? -1 : 1)),
            }
          : x
      )
    );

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
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed');
      }
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? { ...x, likedByMe: Boolean(data.liked), likesCount: Number(data.likesCount ?? 0) }
            : x
        )
      );
    } catch {
      // Roll back
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id ? { ...x, likedByMe: prevLiked, likesCount: prevCount } : x
        )
      );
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
          content: text,
        }),
      });
      const data = await res.json();
      if (res.ok && data.comment) {
        setCommentsByItem((prev) => ({
          ...prev,
          [item.id]: [...(prev[item.id] ?? []), data.comment],
        }));
        setCommentDrafts((prev) => ({ ...prev, [item.id]: '' }));
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, commentsCount: Number(data.commentsCount ?? x.commentsCount + 1) }
              : x
          )
        );
      }
    } finally {
      setPostingComment((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleShare = async (item: SocialFeedItem) => {
    const shareTitle = item.title || `${item.authorName} on BLUEYAD`;
    const shareUrl = `${window.location.origin}/?item=${encodeURIComponent(item.id)}`;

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
              <AvatarBadge src={user.avatar} name={user.fullName} size="lg" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#14213D] truncate flex items-center gap-1">
                  <span className="truncate">{user.fullName}</span>
                  {user.verificationStatus === 'verified' && (
                    <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" aria-label="Verified" />
                  )}
                </p>
                <p className="text-xs text-[#64748B] truncate">{user.city || 'Zimbabwe'}</p>
              </div>
            </div>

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
                CONNECT. DISCOVER. GROW.
              </p>
              <h2 className="text-base font-bold text-[#14213D] mt-1">Welcome to BLUEYAD</h2>
              <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                Your world. Your people. Your opportunities. Sign in to share updates, meet singles,
                post jobs, or advertise properties.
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
              <AvatarBadge src={user?.avatar ?? null} name={user?.fullName || 'You'} />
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
                      ? `Share an update, question, or opportunity with BLUEYAD, ${user.fullName.split(' ')[0]}...`
                      : authLoading
                        ? 'Checking your session...'
                        : 'Sign in to share updates with your BLUEYAD community...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] text-sm text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1877F2] resize-none"
                />
              </div>
            </div>

            {postImage && (
              <div className="relative rounded-xl overflow-hidden border border-[#E5EAF1] max-h-64 bg-[#F7F9FC]">
                <img src={postImage} alt="Post attachment" className="w-full max-h-64 object-cover" />
                <button
                  type="button"
                  onClick={() => setPostImage(null)}
                  className="absolute top-2 right-2 min-h-[34px] px-2.5 rounded-lg bg-[#14213D]/80 text-white text-xs font-semibold hover:bg-[#14213D]"
                >
                  Remove
                </button>
              </div>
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5EAF1]">
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[38px] px-3 rounded-lg bg-[#F7F9FC] hover:bg-[#EAF3FF] border border-[#E5EAF1] text-xs font-semibold text-[#14213D] hover:text-[#1455B8] inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                  <ImagePlus className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                  <span>Photo</span>
                  <input type="file" accept="image/*" onChange={handleImagePick} className="sr-only" />
                </label>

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

                <select
                  value={postLocation}
                  onChange={(e) => setPostLocation(e.target.value)}
                  aria-label="Post location"
                  className="min-h-[38px] px-2.5 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs font-medium text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                >
                  {ZIMBABWE_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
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
                  disabled={posting}
                  className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  {posting ? 'Posting...' : 'Post'}
                </button>
              </div>
            </div>
          </form>
        </section>

        {/* Feed Filter Bar & Search */}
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
                placeholder="Search houses, jobs, singles, marketplace, posts..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1877F2]"
              />
            </div>
            <div className="flex gap-2">
              <select
                value={locationFilter}
                onChange={(e) => {
                  setLocationFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter feed by city"
                className="flex-1 sm:flex-none min-h-[40px] px-3 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs text-[#14213D]"
              >
                <option value="All">All Cities</option>
                {ZIMBABWE_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#EAF3FF] hover:bg-[#D9E9FF] text-[#1455B8] text-xs font-semibold whitespace-nowrap"
              >
                Search
              </button>
            </div>
          </form>
        </section>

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
        ) : error ? (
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
          <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-2">
            <p className="text-base font-bold text-[#14213D]">No updates found</p>
            <p className="text-xs text-[#64748B]">
              Try switching filters or share the first update in your city.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => {
              const isOwnSocial = item.itemType === 'social' && user?.id === item.authorId;
              const commentsOpen = Boolean(openCommentsFor[item.id]);
              const commentsList = commentsByItem[item.id] ?? [];

              let ctaLabel = '';
              if (item.itemType === 'house') ctaLabel = 'View House';
              else if (item.itemType === 'job') ctaLabel = 'Apply Now';
              else if (item.itemType === 'single') ctaLabel = 'View Profile';
              else if (item.itemType === 'market') ctaLabel = 'View Item';

              return (
                <article
                  key={item.id}
                  className="bg-white border border-[#E5EAF1] rounded-2xl overflow-hidden"
                >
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
                        title={item.itemType === 'single' ? 'Open Singles section' : `View ${item.authorName}'s profile`}
                      >
                        <AvatarBadge src={item.authorAvatar} name={item.authorName} />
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
                            {item.authorName}
                          </button>
                          {item.authorVerified && (
                            <BadgeCheck
                              className="w-4 h-4 text-[#1877F2] shrink-0"
                              aria-label="Verified member"
                            />
                          )}
                          {item.isSponsored && (
                            <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                              Sponsored
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#64748B] flex items-center gap-1 flex-wrap mt-0.5">
                          <span className="font-semibold text-[#1877F2]">{item.categoryLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5">
                            <MapPin className="w-3 h-3" aria-hidden="true" />
                            {item.location}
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

                    {isOwnSocial && (
                      <div className="flex items-center gap-1 shrink-0">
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
                      </div>
                    )}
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
                      {editImage && (
                        <div className="relative rounded-xl overflow-hidden border border-[#E5EAF1] max-h-56 bg-white">
                          <img src={editImage} alt="Edit preview" className="w-full max-h-56 object-cover" />
                          <button
                            type="button"
                            onClick={() => setEditImage(null)}
                            className="absolute top-2 right-2 min-h-[32px] px-2.5 rounded-lg bg-[#14213D]/85 text-white text-xs font-semibold"
                          >
                            Remove Photo
                          </button>
                        </div>
                      )}
                      {editError && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {editError}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="min-h-[36px] px-3 rounded-lg bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5 text-[#1877F2]" />
                            {editImage ? 'Replace Photo' : 'Add Photo'}
                            <input type="file" accept="image/*" onChange={handleEditImagePick} className="sr-only" />
                          </label>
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
                          <select
                            value={editLocation}
                            onChange={(e) => setEditLocation(e.target.value)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white border border-[#E5EAF1] text-xs text-[#14213D]"
                          >
                            {ZIMBABWE_LOCATIONS.map((loc) => (
                              <option key={loc} value={loc}>
                                {loc}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPostId(null)}
                            className="min-h-[36px] px-3 rounded-lg border border-[#E5EAF1] bg-white text-xs font-semibold text-[#64748B]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit}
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
                          <p className="text-sm text-[#14213D] leading-relaxed whitespace-pre-line">
                            {item.content}
                          </p>
                        )}
                      </div>

                      {/* Card Media */}
                      {item.images.length > 0 && (
                        <div className="px-4 pb-3">
                          {item.itemType === 'house' || item.itemType === 'market' ? (
                            <button
                              type="button"
                              onClick={() => handleCategoryAction(item)}
                              className="block w-full rounded-xl overflow-hidden border border-[#E5EAF1] text-left"
                            >
                              <ListingImage
                                src={item.images[0]}
                                alt={item.title || item.authorName}
                                variant={item.itemType}
                                photoCount={item.images.length}
                              />
                            </button>
                          ) : item.itemType === 'single' ? (
                            <button
                              type="button"
                              onClick={() => handleCategoryAction(item)}
                              className="block w-full rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]"
                            >
                              <img
                                src={item.images[0]}
                                alt={item.authorName}
                                className="w-full max-h-[340px] object-cover object-top"
                                loading="lazy"
                              />
                            </button>
                          ) : (
                            <div className="rounded-xl overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]">
                              <img
                                src={item.images[0]}
                                alt="Community update"
                                className="w-full max-h-[360px] object-cover"
                                loading="lazy"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* Engagement & Action Bar */}
                  <div className="px-4 py-2.5 border-t border-[#E5EAF1] flex flex-wrap items-center justify-between gap-2 bg-[#F7F9FC]/60">
                    <div className="flex items-center gap-1 sm:gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(item)}
                        className={`min-h-[40px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
                          item.likedByMe
                            ? 'bg-[#EAF3FF] text-[#1877F2]'
                            : 'text-[#64748B] hover:text-[#14213D] hover:bg-white'
                        }`}
                      >
                        <Heart
                          className={`w-4 h-4 ${item.likedByMe ? 'fill-[#1877F2] text-[#1877F2]' : ''}`}
                          aria-hidden="true"
                        />
                        <span className="tabular-nums">{item.likesCount}</span>
                        <span className="hidden sm:inline">Like</span>
                      </button>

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
                        <span className="hidden sm:inline">Comment</span>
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
                          {copiedId === item.id ? 'Shared' : 'Share'}
                        </span>
                      </button>

                      {item.itemType !== 'single' && onToggleSave && (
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
                            {savedKeys?.has(item.id) || item.savedByMe ? 'Saved' : 'Save'}
                          </span>
                        </button>
                      )}

                      {item.itemType === 'social' && !isOwnSocial && (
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

                    {ctaLabel && (
                      <button
                        type="button"
                        onClick={() => handleCategoryAction(item)}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <span>{ctaLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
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

                  {/* Expandable Comments Section */}
                  {commentsOpen && (
                    <div className="px-4 py-3 border-t border-[#E5EAF1] bg-white space-y-3">
                      {loadingComments[item.id] ? (
                        <p className="text-xs text-[#64748B]">Loading comments...</p>
                      ) : commentsList.length === 0 ? (
                        <p className="text-xs text-[#64748B]">
                          No comments yet. Start the conversation!
                        </p>
                      ) : (
                        <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                          {commentsList.map((c) => (
                            <div key={c.id} className="flex items-start gap-2.5">
                              <AvatarBadge src={c.authorAvatar} name={c.authorName} size="sm" />
                              <div className="flex-1 min-w-0 bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl px-3 py-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[#14213D] inline-flex items-center gap-1">
                                    {c.authorName}
                                    {c.authorVerified && (
                                      <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />
                                    )}
                                  </span>
                                  <span className="text-[11px] text-[#64748B]">
                                    {formatTimeAgo(c.createdAt)}
                                  </span>
                                </div>
                                <p className="text-xs text-[#14213D] mt-0.5 leading-relaxed">
                                  {c.content}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => handleSubmitComment(e, item)}
                        className="flex items-center gap-2"
                      >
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
                            user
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
                      </form>
                    </div>
                  )}
                </article>
              );
            })}

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[42px] px-4 rounded-xl border border-[#E5EAF1] bg-white text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-xs font-medium text-[#64748B] tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[42px] px-4 rounded-xl border border-[#E5EAF1] bg-white text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] disabled:opacity-40"
                >
                  Next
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
          {user && user.verificationStatus !== 'verified' && (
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
    </div>
  );
}
