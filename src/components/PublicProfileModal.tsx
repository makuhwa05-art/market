import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Calendar,
  Check,
  Copy,
  Eye,
  Home,
  Link2,
  MapPin,
  MessageSquare,
  ShoppingBag,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { MediaAttachment, PublicUserProfileData } from '../types';
import { resolveThumbUrl } from '../utils/assetResolver';
import {
  buildProfilePath,
  formatDisplayName,
  getDisplayInitials,
} from '../utils/displayName';
import { getCachedData, setCachedData } from '../utils/localCache';
import { formatShortDate, formatTimeAgo } from '../utils/whatsapp';
import type { DetailSelection } from './DetailModal';
import { ListingImage } from './ListingImage';
import { MediaViewerModal } from './MediaViewerModal';
import { VideoPlayer } from './VideoPlayer';
import { LinkifiedText } from './LinkifiedText';
import { LinkPreviewCard } from './LinkPreviewCard';
import { buildInstantWhatsappPreview } from '../utils/linkUtils';

interface PublicProfileModalProps {
  userId: number | null;
  currentUserId?: number | null;
  onOpenChat?: (userId: number) => void;
  onRequireAuth?: () => void;
  onClose: () => void;
  onOpenListing: (selection: DetailSelection) => void;
}

type PublicSectionTab = 'all' | 'posts' | 'jobs' | 'houses' | 'market';

export function PublicProfileModal({
  userId,
  currentUserId = null,
  onOpenChat,
  onRequireAuth,
  onClose,
  onOpenListing,
}: PublicProfileModalProps) {
  const { authHeaders } = useAuth();
  const [data, setData] = useState<PublicUserProfileData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [followLoading, setFollowLoading] = useState(false);
  const [tab, setTab] = useState<PublicSectionTab>('all');
  const [copiedLink, setCopiedLink] = useState(false);
  const [viewerState, setViewerState] = useState<{
    items: MediaAttachment[];
    initialIndex: number;
    title?: string;
  } | null>(null);

  useEffect(() => {
    if (!userId) {
      setData(null);
      return;
    }
    let cancelled = false;
    const cacheKey = `public_profile:${userId}`;
    setError('');
    setTab('all');

    let hadCache = false;
    getCachedData<PublicUserProfileData>(cacheKey).then((cached) => {
      if (!cancelled && cached?.data) {
        hadCache = true;
        setData(cached.data);
        setLoading(false);
      } else if (!cancelled) {
        setLoading(true);
      }
    });

    fetch(`/api/users/${userId}/public-profile`, {
      headers: { ...authHeaders() },
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'Could not load public profile.');
        return body as PublicUserProfileData;
      })
      .then((profileData) => {
        if (!cancelled) {
          setData(profileData);
          void setCachedData(cacheKey, profileData, 6 * 60 * 60 * 1000);
        }
      })
      .catch((err) => {
        if (!cancelled && !hadCache) {
          setError(err instanceof Error ? err.message : 'Unable to load profile.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    // Record anonymized wall/profile view (backend handles owner exclusion, 24h dedup & bot filtering)
    fetch('/api/feed/view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ targetType: 'profile', targetId: userId }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (!cancelled && v?.counted && typeof v.viewsCount === 'number') {
          setData((prev) =>
            prev
              ? { ...prev, profile: { ...prev.profile, profileViewsCount: v.viewsCount } }
              : prev
          );
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [userId, authHeaders]);

  const handleToggleFollow = async () => {
    if (!data) return;
    if (!currentUserId) {
      if (onRequireAuth) {
        onClose();
        onRequireAuth();
      }
      return;
    }
    if (currentUserId === data.profile.id || followLoading) return;
    setFollowLoading(true);
    try {
      const res = await fetch(`/api/users/${data.profile.id}/follow`, {
        method: 'POST',
        headers: { ...authHeaders() },
      });
      const body = await res.json();
      if (res.ok) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                profile: {
                  ...prev.profile,
                  followedByMe: Boolean(body.following),
                  followersCount: Number(body.followersCount ?? prev.profile.followersCount ?? 0),
                },
              }
            : prev
        );
      }
    } finally {
      setFollowLoading(false);
    }
  };

  if (!userId) return null;

  const displayName = data ? formatDisplayName(data.profile.fullName) : '';
  const profilePath = data ? buildProfilePath(data.profile.fullName, data.profile.id) : '';
  const handleCopyProfileLink = async () => {
    if (!profilePath) return;
    const fullUrl = `${window.location.origin}${profilePath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const totalCount = data
    ? data.posts.length + data.jobs.length + data.houses.length + data.marketItems.length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Member public profile"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#E5EAF1]"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E5EAF1] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-[#14213D] truncate">
              {data ? `${displayName}'s Profile` : 'Member Profile'}
            </h2>
            <p className="text-[11px] text-[#64748B]">BLUEYAD Public Profile</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close public profile"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 sm:p-6 space-y-5">
          {loading ? (
            <div className="space-y-4 animate-pulse py-4">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-full bg-slate-200 shrink-0" />
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-200 rounded w-1/3" />
                  <div className="h-3 bg-slate-100 rounded w-1/2" />
                </div>
              </div>
              <div className="h-20 bg-slate-100 rounded-xl" />
            </div>
          ) : error ? (
            <div className="p-6 rounded-xl bg-red-50 border border-red-200 text-center space-y-2">
              <p className="text-sm font-semibold text-red-700">{error}</p>
            </div>
          ) : data ? (
            <>
              {/* Identity Card */}
              <section className="p-4 sm:p-5 rounded-2xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-3">
                <div className="flex items-start gap-4">
                  {data.profile.avatar ? (
                    <button
                      type="button"
                      onClick={() =>
                        setViewerState({
                          items: [{ type: 'image', url: data.profile.avatar! }],
                          initialIndex: 0,
                          title: displayName,
                        })
                      }
                      aria-label={`View ${displayName}'s profile picture`}
                      className="w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden border-2 border-white shadow-xs shrink-0 bg-[#EAF3FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                    >
                      <img
                        src={resolveThumbUrl(data.profile.avatar, 160) ?? data.profile.avatar}
                        alt={displayName}
                        decoding="async"
                        className="w-full h-full object-contain bg-[#EAF3FF]"
                      />
                    </button>
                  ) : (
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#EAF3FF] border border-[#CFE2FF] text-[#1455B8] font-extrabold text-xl flex items-center justify-center shrink-0">
                      {getDisplayInitials(data.profile.fullName)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-lg font-extrabold text-[#14213D]">
                          {displayName}
                        </h3>
                        {Boolean(data.profile.isVerified) && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1877F2]">
                            <BadgeCheck className="w-4 h-4" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {currentUserId !== data.profile.id && (
                          <button
                            type="button"
                            disabled={followLoading}
                            onClick={handleToggleFollow}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                              data.profile.followedByMe
                                ? 'bg-[#EAF3FF] text-[#1455B8] border border-[#CFE2FF] hover:bg-[#D8E8FF]'
                                : 'bg-[#1877F2] hover:bg-[#1455B8] text-white'
                            }`}
                          >
                            {data.profile.followedByMe ? (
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
                        {currentUserId && currentUserId !== data.profile.id && onOpenChat && (
                          <button
                            type="button"
                            onClick={() => {
                              const uid = data.profile.id;
                              onClose();
                              onOpenChat(uid);
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] hover:text-[#1455B8] text-[#14213D] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                          >
                            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                            Message
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
                      {data.profile.city && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                          {data.profile.city}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                        Joined {formatShortDate(data.profile.createdAt)}
                      </span>
                    </div>

                    {profilePath && (
                      <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                        <a
                          href={profilePath}
                          onClick={(e) => e.preventDefault()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#E5EAF1] text-[11px] font-medium text-[#1455B8] hover:border-[#CFE2FF] max-w-full"
                        >
                          <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{profilePath}</span>
                        </a>
                        <button
                          type="button"
                          onClick={handleCopyProfileLink}
                          aria-label="Copy profile link"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] text-[11px] font-semibold text-[#14213D] transition-colors"
                        >
                          {copiedLink ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
                              Copy link
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {data.profile.bio ? (
                      <p className="text-sm text-[#14213D] leading-relaxed pt-1 whitespace-pre-line break-words">
                        <LinkifiedText text={data.profile.bio} />
                      </p>
                    ) : (
                      <p className="text-xs text-[#64748B] pt-1">
                        Member of the BLUEYAD community.
                      </p>
                    )}
                  </div>
                </div>

                {/* Network & Wall Views Summary */}
                <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[#E5EAF1] text-xs text-[#64748B]">
                  <span className="tabular-nums">
                    <strong className="text-[#14213D]">{data.profile.followersCount ?? 0}</strong> Followers
                  </span>
                  <span className="tabular-nums">
                    <strong className="text-[#14213D]">{data.profile.followingCount ?? 0}</strong> Following
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Eye className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                    <strong className="text-[#14213D]">{data.profile.profileViewsCount ?? 0}</strong> Profile Views
                  </span>
                </div>

                {/* Activity summary */}
                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[#E5EAF1] text-center">
                  <div className="bg-white rounded-xl p-2 border border-[#E5EAF1]">
                    <p className="text-sm font-extrabold text-[#1877F2] tabular-nums">
                      {data.posts.length}
                    </p>
                    <p className="text-[11px] font-semibold text-[#64748B]">Posts</p>
                  </div>
                  <div className="bg-white rounded-xl p-2 border border-[#E5EAF1]">
                    <p className="text-sm font-extrabold text-[#1877F2] tabular-nums">
                      {data.jobs.length}
                    </p>
                    <p className="text-[11px] font-semibold text-[#64748B]">Jobs</p>
                  </div>
                  <div className="bg-white rounded-xl p-2 border border-[#E5EAF1]">
                    <p className="text-sm font-extrabold text-[#1877F2] tabular-nums">
                      {data.houses.length}
                    </p>
                    <p className="text-[11px] font-semibold text-[#64748B]">Houses</p>
                  </div>
                  <div className="bg-white rounded-xl p-2 border border-[#E5EAF1]">
                    <p className="text-sm font-extrabold text-[#1877F2] tabular-nums">
                      {data.marketItems.length}
                    </p>
                    <p className="text-[11px] font-semibold text-[#64748B]">Market</p>
                  </div>
                </div>
              </section>

              {/* Filter Tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    { id: 'all', label: `All (${totalCount})` },
                    { id: 'posts', label: `Posts (${data.posts.length})` },
                    { id: 'jobs', label: `Jobs (${data.jobs.length})` },
                    { id: 'houses', label: `Houses (${data.houses.length})` },
                    { id: 'market', label: `Market (${data.marketItems.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      tab === t.id
                        ? 'bg-[#1877F2] text-white'
                        : 'bg-[#F7F9FC] text-[#64748B] hover:text-[#14213D]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {totalCount === 0 ? (
                <div className="p-8 text-center rounded-xl border border-[#E5EAF1] bg-[#F7F9FC]">
                  <p className="text-sm font-semibold text-[#14213D]">No public posts or listings yet</p>
                  <p className="text-xs text-[#64748B] mt-1">
                    Approved listings and public community posts by {displayName} will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Social Posts */}
                  {(tab === 'all' || tab === 'posts') && data.posts.length > 0 && (
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#1877F2]" />
                        Public Social Posts
                      </h4>
                      {data.posts.map((post) => {
                        const mediaList: MediaAttachment[] =
                          post.media && post.media.length > 0
                            ? post.media
                            : (post.images ?? []).map((url) => ({ type: 'image' as const, url }));
                        return (
                          <div
                            key={post.id}
                            className="p-4 rounded-xl border border-[#E5EAF1] bg-white space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                              <span className="font-semibold text-[#1877F2]">
                                {post.categoryLabel} · {post.location}
                              </span>
                              <span>
                                {formatTimeAgo(post.createdAt)}
                                {post.editedAt ? ` · Edited ${formatTimeAgo(post.editedAt)}` : ''}
                              </span>
                            </div>
                            {post.content && (
                              <p className="text-sm text-[#14213D] whitespace-pre-line leading-relaxed break-words">
                                <LinkifiedText text={post.content} />
                              </p>
                            )}
                            {(() => {
                              const previewToShow =
                                post.linkPreview ??
                                (post.content ? buildInstantWhatsappPreview(post.content) : null);
                              return previewToShow ? (
                                <LinkPreviewCard preview={previewToShow} compact />
                              ) : null;
                            })()}
                            {mediaList.length > 0 && (
                              <div className={`grid gap-2 ${mediaList.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                                {mediaList.map((m, idx) =>
                                  m.type === 'video' ? (
                                    <VideoPlayer
                                      key={`${post.id}-m-${idx}`}
                                      src={m.url}
                                      poster={m.thumbnailUrl}
                                      onExpand={() =>
                                        setViewerState({
                                          items: mediaList,
                                          initialIndex: idx,
                                          title: `${displayName} — Post`,
                                        })
                                      }
                                    />
                                  ) : (
                                    <button
                                      key={`${post.id}-m-${idx}`}
                                      type="button"
                                      onClick={() =>
                                        setViewerState({
                                          items: mediaList,
                                          initialIndex: idx,
                                          title: `${displayName} — Post`,
                                        })
                                      }
                                      className="block w-full rounded-lg overflow-hidden border border-[#E5EAF1] bg-[#F7F9FC]"
                                    >
                                      <img
                                        src={resolveThumbUrl(m.url, 480) ?? m.url}
                                        alt="Social post"
                                        loading="lazy"
                                        decoding="async"
                                        className="w-full max-h-72 object-contain mx-auto"
                                      />
                                    </button>
                                  )
                                )}
                              </div>
                            )}
                            <div className="flex items-center gap-4 text-xs text-[#64748B] pt-1">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                {post.viewsCount ?? 0} views
                              </span>
                              <span className="tabular-nums">{post.likesCount} reactions</span>
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                                {post.commentsCount} comments
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Jobs */}
                  {(tab === 'all' || tab === 'jobs') && data.jobs.length > 0 && (
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1.5">
                        <Briefcase className="w-3.5 h-3.5 text-[#1877F2]" />
                        Public Jobs
                      </h4>
                      {data.jobs.map((job) => (
                        <button
                          key={job.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenListing({ type: 'job', item: job });
                          }}
                          className="w-full text-left p-4 rounded-xl border border-[#E5EAF1] hover:border-[#1877F2] bg-white transition-colors space-y-1"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="text-sm font-bold text-[#14213D]">{job.title}</p>
                            {job.salary && (
                              <span className="text-xs font-bold text-[#1455B8] tabular-nums whitespace-nowrap">
                                {job.salary}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#64748B]">
                            {job.employer} · {job.employmentType} · {job.location}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Houses */}
                  {(tab === 'all' || tab === 'houses') && data.houses.length > 0 && (
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1.5">
                        <Home className="w-3.5 h-3.5 text-[#1877F2]" />
                        Public Houses &amp; Rentals
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {data.houses.map((house) => (
                          <button
                            key={house.id}
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenListing({ type: 'house', item: house });
                            }}
                            className="text-left rounded-xl border border-[#E5EAF1] hover:border-[#1877F2] overflow-hidden bg-white transition-colors"
                          >
                            <ListingImage
                              src={house.photos[0]}
                              alt={house.title}
                              variant="house"
                            />
                            <div className="p-3 space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <p className="text-sm font-bold text-[#14213D] truncate">
                                  {house.title}
                                </p>
                                <span className="text-xs font-extrabold text-[#1877F2] tabular-nums whitespace-nowrap">
                                  ${house.price.toLocaleString()}/mo
                                </span>
                              </div>
                              <p className="text-xs text-[#64748B] truncate">
                                {house.suburb}, {house.city} · {house.propertyType}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Marketplace */}
                  {(tab === 'all' || tab === 'market') && data.marketItems.length > 0 && (
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B] inline-flex items-center gap-1.5">
                        <ShoppingBag className="w-3.5 h-3.5 text-[#1877F2]" />
                        Public Marketplace Items
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {data.marketItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenListing({ type: 'market', item });
                            }}
                            className="text-left rounded-xl border border-[#E5EAF1] hover:border-[#1877F2] overflow-hidden bg-white transition-colors"
                          >
                            <ListingImage
                              src={item.photos[0]}
                              alt={item.title}
                              variant="market"
                            />
                            <div className="p-3 space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <p className="text-sm font-bold text-[#14213D] truncate">
                                  {item.title}
                                </p>
                                <span className="text-xs font-extrabold text-[#1877F2] tabular-nums whitespace-nowrap">
                                  {item.currency === 'ZiG'
                                    ? `ZiG ${item.price.toLocaleString()}`
                                    : `$${item.price.toLocaleString()}`}
                                </span>
                              </div>
                              <p className="text-xs text-[#64748B] truncate">
                                {item.category} · {item.location}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      {viewerState && (
        <MediaViewerModal
          items={viewerState.items}
          initialIndex={viewerState.initialIndex}
          title={viewerState.title}
          onClose={() => setViewerState(null)}
        />
      )}
    </div>
  );
}
