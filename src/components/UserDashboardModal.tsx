import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Bookmark,
  Briefcase,
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  Heart,
  Home,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Pencil,
  Plus,
  Share2,
  ShoppingBag,
  Sparkles,
  ThumbsUp,
  Trash2,
  User as UserIcon,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRealtimeEvent } from '../hooks/useRealtimeAndPWA';
import type {
  HouseListing,
  JobListing,
  MarketListing,
  PaymentCapabilities,
  SocialFeedItem,
  TabType,
  UserDashboardData,
} from '../types';
import { resolveThumbUrl } from '../utils/assetResolver';
import { formatDisplayName } from '../utils/displayName';
import { formatShortDate, formatTimeAgo } from '../utils/whatsapp';
import type { AccountModalTab } from './AuthProfileModal';
import type { DetailSelection } from './DetailModal';
import type { EditTarget } from './PostModal';
import { EmailVerificationCard } from './EmailVerificationCard';
import { VerificationStatusPanel } from './VerificationStatusPanel';

export type UserDashboardTab =
  | 'overview'
  | 'posts'
  | 'ads'
  | 'subscriptions'
  | 'wallet'
  | 'account';

interface UserDashboardModalProps {
  isOpen: boolean;
  initialTab?: UserDashboardTab;
  onClose: () => void;
  onToast?: (message: string) => void;
  onOpenAuthModal: (tab: AccountModalTab, openTopup?: boolean) => void;
  onNavigateTab: (tab: TabType) => void;
  onOpenNewPost: () => void;
  onEditListing: (target: EditTarget) => void;
  onOpenListingDetail: (selection: DetailSelection) => void;
  onOpenChat: () => void;
  onDataChanged: () => void;
  paymentCapabilities?: PaymentCapabilities;
  paymentInstructions?: string;
}

const APPROVAL_STYLES: Record<string, { label: string; cls: string }> = {
  approved: {
    label: 'Approved',
    cls: 'bg-[#EAF3FF] text-[#1455B8] border-[#C5DCFD]',
  },
  pending: {
    label: 'Pending Review',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  rejected: {
    label: 'Rejected',
    cls: 'bg-red-50 text-red-700 border-red-200',
  },
  correction_requested: {
    label: 'Needs Fix',
    cls: 'bg-amber-100 text-amber-900 border-amber-300',
  },
};

export function UserDashboardModal({
  isOpen,
  initialTab = 'overview',
  onClose,
  onToast,
  onOpenAuthModal,
  onNavigateTab,
  onOpenNewPost,
  onEditListing,
  onOpenListingDetail,
  onOpenChat,
  onDataChanged,
  paymentCapabilities,
  paymentInstructions,
}: UserDashboardModalProps) {
  const { user, authHeaders, refreshProfile } = useAuth();
  const [activeTab, setActiveTab] = useState<UserDashboardTab>(initialTab);
  const [data, setData] = useState<UserDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadDashboard = useCallback(async (silent = false) => {
    if (!user) return;
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await fetch('/api/dashboard/me', {
        headers: authHeaders(),
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!silent) setError(body.error || 'Could not load your dashboard.');
        return;
      }
      setData(body as UserDashboardData);
    } catch {
      if (!silent) setError('Network error loading dashboard.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [user, authHeaders]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setConfirmDeleteKey(null);
      void loadDashboard(false);
    }
  }, [isOpen, initialTab, loadDashboard]);

  // Silent background refresh while dashboard is open (never stale-caches wallet/payments)
  useRealtimeEvent(
    ['listing:moderated', 'notification:new', 'post:created', 'post:deleted'],
    () => {
      if (!isOpen || !user || document.hidden) return;
      void Promise.all([loadDashboard(true), refreshProfile()]);
    },
    isOpen && Boolean(user)
  );

  useEffect(() => {
    if (!isOpen || !user) return;
    const syncFresh = () => {
      if (document.hidden || !navigator.onLine) return;
      void Promise.all([loadDashboard(true), refreshProfile()]);
    };
    const timer = window.setInterval(syncFresh, 45_000);
    document.addEventListener('visibilitychange', syncFresh);
    window.addEventListener('online', syncFresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncFresh);
      window.removeEventListener('online', syncFresh);
    };
  }, [isOpen, user, loadDashboard, refreshProfile]);

  if (!isOpen) return null;

  const handleDeleteSocialPost = async (postId: number) => {
    setBusyKey(`post:${postId}`);
    setError('');
    try {
      const res = await fetch(`/api/social/posts/${postId}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || 'Could not delete social post.');
        return;
      }
      setConfirmDeleteKey(null);
      onToast?.('Social post deleted.');
      onDataChanged();
      await loadDashboard();
    } catch {
      setError('Network error deleting post.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChangeLifecycle = async (
    listingType: 'job' | 'market' | 'house',
    id: number,
    lifecycleStatus: string
  ) => {
    setBusyKey(`${listingType}:${id}`);
    setError('');
    try {
      const res = await fetch(`/api/my-listings/${listingType}/${id}/lifecycle`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ lifecycleStatus }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || 'Could not update ad status.');
        return;
      }
      onToast?.(`Listing marked as ${lifecycleStatus}.`);
      onDataChanged();
      await loadDashboard();
    } catch {
      setError('Network error updating ad status.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteListing = async (listingType: 'job' | 'market' | 'house', id: number) => {
    const endpoint =
      listingType === 'job'
        ? `/api/jobs/${id}`
        : listingType === 'market'
          ? `/api/market/${id}`
          : `/api/houses/${id}`;
    setBusyKey(`del:${listingType}:${id}`);
    setError('');
    try {
      const res = await fetch(endpoint, { method: 'DELETE', headers: authHeaders() });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || 'Could not delete listing.');
        return;
      }
      setConfirmDeleteKey(null);
      onToast?.('Listing deleted.');
      onDataChanged();
      await loadDashboard();
    } catch {
      setError('Network error deleting listing.');
    } finally {
      setBusyKey(null);
    }
  };

  const overview = data?.overview;
  const totalAds = overview
    ? overview.pendingAds + overview.approvedAds + overview.rejectedAds
    : (data?.myJobs.length ?? 0) + (data?.myHouses.length ?? 0) + (data?.myMarket.length ?? 0);

  const combinedAds: Array<{
    type: 'job' | 'house' | 'market';
    id: number;
    title: string;
    subtitle: string;
    priceLabel: string;
    location: string;
    approvalStatus: string;
    moderationReason: string | null;
    lifecycleStatus: string;
    isSponsored: boolean;
    viewsCount: number;
    createdAt: string;
    raw: JobListing | HouseListing | MarketListing;
  }> = data
    ? [
        ...data.myJobs.map((j) => ({
          type: 'job' as const,
          id: j.id,
          title: j.title,
          subtitle: `${j.employer} · ${j.employmentType}`,
          priceLabel: j.salary || 'Negotiable',
          location: j.location,
          approvalStatus: j.approvalStatus,
          moderationReason: j.moderationReason,
          lifecycleStatus: j.lifecycleStatus,
          isSponsored: j.isSponsored,
          viewsCount: j.viewsCount ?? 0,
          createdAt: j.createdAt,
          raw: j,
        })),
        ...data.myHouses.map((h) => ({
          type: 'house' as const,
          id: h.id,
          title: h.title,
          subtitle: `${h.propertyType}${h.bedrooms > 0 ? ` · ${h.bedrooms} bed` : ''}`,
          priceLabel: `$${h.price}/mo`,
          location: `${h.suburb}, ${h.city}`,
          approvalStatus: h.approvalStatus,
          moderationReason: h.moderationReason,
          lifecycleStatus: h.lifecycleStatus,
          isSponsored: h.isSponsored,
          viewsCount: h.viewsCount ?? 0,
          createdAt: h.createdAt,
          raw: h,
        })),
        ...data.myMarket.map((m) => ({
          type: 'market' as const,
          id: m.id,
          title: m.title,
          subtitle: m.category,
          priceLabel: m.currency === 'ZiG' ? `ZiG ${m.price}` : `$${m.price}`,
          location: m.location,
          approvalStatus: m.approvalStatus,
          moderationReason: m.moderationReason,
          lifecycleStatus: m.lifecycleStatus,
          isSponsored: m.isSponsored,
          viewsCount: m.viewsCount ?? 0,
          createdAt: m.createdAt,
          raw: m,
        })),
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#14213D]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="My BLUEYAD Dashboard"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#F7F9FC] w-full sm:max-w-4xl h-[92dvh] sm:h-auto sm:max-h-[90vh] rounded-t-2xl sm:rounded-2xl border border-[#E5EAF1] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <header className="bg-white border-b border-[#E5EAF1] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#EAF3FF] border border-[#C5DCFD] text-[#1877F2] flex items-center justify-center shrink-0">
              <LayoutDashboard className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-[#14213D] truncate">
                My BLUEYAD Dashboard
              </h2>
              <p className="text-xs text-[#64748B] truncate">
                {user
                  ? `${formatDisplayName(user.fullName)} · Wall insights, ads, wallet & subscriptions`
                  : 'Sign in to view your personal insights'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dashboard"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E5EAF1] bg-white hover:bg-slate-100 text-[#64748B] flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Sub-navigation tabs */}
        {user && (
          <nav
            aria-label="Dashboard sections"
            className="bg-white border-b border-[#E5EAF1] px-4 sm:px-6 flex items-center gap-1.5 overflow-x-auto shrink-0"
          >
            {(
              [
                { id: 'overview', label: 'Overview', icon: LayoutDashboard },
                { id: 'posts', label: `My Posts (${overview?.totalSocialPosts ?? data?.myPosts.length ?? 0})`, icon: Sparkles },
                { id: 'ads', label: `My Ads (${totalAds})`, icon: Layers },
                { id: 'subscriptions', label: 'My Subscriptions', icon: Crown },
                { id: 'wallet', label: 'My Wallet', icon: Wallet },
                { id: 'account', label: 'My Account', icon: UserIcon },
              ] as const
            ).map((tItem) => {
              const Icon = tItem.icon;
              const active = activeTab === tItem.id;
              return (
                <button
                  key={tItem.id}
                  type="button"
                  onClick={() => setActiveTab(tItem.id)}
                  className={`min-h-[44px] px-3 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#1877F2] text-[#1877F2]'
                      : 'border-transparent text-[#64748B] hover:text-[#14213D]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {tItem.label}
                </button>
              );
            })}
          </nav>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!user ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-3">
              <UserIcon className="w-9 h-9 text-[#1877F2] mx-auto" />
              <h3 className="text-base font-bold text-[#14213D]">Sign in to access My Dashboard</h3>
              <p className="text-sm text-[#64748B] max-w-md mx-auto">
                Track wall views, reactions, followers, active advertisements, Singles subscriptions, and your BLUEYAD Wallet in one place.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAuthModal('profile');
                }}
                className="min-h-[44px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold"
              >
                Sign In / Create Account
              </button>
            </div>
          ) : (
            <>
              {error && (
                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs sm:text-sm text-red-700">
                  {error}
                </div>
              )}

              {loading && !data ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 animate-pulse">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <div key={n} className="h-24 bg-white border border-[#E5EAF1] rounded-xl" />
                  ))}
                </div>
              ) : (
                data && (
                  <>
                    {/* OVERVIEW TAB */}
                    {activeTab === 'overview' && overview && (
                      <div className="space-y-5">
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-1">
                            <p className="text-[11px] font-semibold text-[#64748B] flex items-center gap-1.5">
                              <Eye className="w-3.5 h-3.5 text-[#1877F2]" />
                              Total Wall Views
                            </p>
                            <p className="text-2xl font-extrabold text-[#14213D] tabular-nums">
                              {overview.totalWallViews.toLocaleString()}
                            </p>
                            <p className="text-[11px] text-[#1455B8] font-medium tabular-nums">
                              +{overview.viewsLast7Days.toLocaleString()} this week
                            </p>
                          </div>

                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-1">
                            <p className="text-[11px] font-semibold text-[#64748B] flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-[#1877F2]" />
                              Social Posts &amp; Engagement
                            </p>
                            <p className="text-2xl font-extrabold text-[#14213D] tabular-nums">
                              {overview.totalSocialPosts}
                            </p>
                            <p className="text-[11px] text-[#64748B] tabular-nums">
                              {overview.totalLikesReceived} reactions · {overview.totalCommentsReceived} comments · {overview.totalShares} shares
                            </p>
                          </div>

                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-1">
                            <p className="text-[11px] font-semibold text-[#64748B] flex items-center gap-1.5">
                              <Users className="w-3.5 h-3.5 text-[#1877F2]" />
                              Audience Network
                            </p>
                            <p className="text-2xl font-extrabold text-[#14213D] tabular-nums">
                              {overview.followersCount}
                            </p>
                            <p className="text-[11px] text-[#64748B] tabular-nums">
                              Followers · Following {overview.followingCount} · {overview.profileViews} profile views
                            </p>
                          </div>

                          <div className="bg-[#EAF3FF] border border-[#C5DCFD] rounded-xl p-4 space-y-1">
                            <p className="text-[11px] font-semibold text-[#1455B8] flex items-center gap-1.5">
                              <Wallet className="w-3.5 h-3.5 text-[#1877F2]" />
                              BLUEYAD Wallet
                            </p>
                            <p className="text-2xl font-extrabold text-[#14213D] tabular-nums">
                              ${Number(overview.walletBalanceUsd).toFixed(2)}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenAuthModal('profile', true);
                              }}
                              className="text-[11px] font-bold text-[#1877F2] hover:underline inline-flex items-center gap-0.5"
                            >
                              Top Up Wallet <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <h3 className="text-sm font-bold text-[#14213D] flex items-center gap-2">
                                <Layers className="w-4 h-4 text-[#1877F2]" />
                                Advertisements Summary
                              </h3>
                              <button
                                type="button"
                                onClick={() => setActiveTab('ads')}
                                className="text-xs font-semibold text-[#1877F2] hover:underline"
                              >
                                Manage Ads
                              </button>
                            </div>
                            <div className="grid grid-cols-4 gap-2 text-center">
                              <div className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1]">
                                <p className="text-[10px] text-[#64748B]">Active</p>
                                <p className="text-base font-bold text-[#14213D] tabular-nums">{overview.activeAds}</p>
                              </div>
                              <div className="p-2.5 rounded-lg bg-[#EAF3FF] border border-[#C5DCFD]">
                                <p className="text-[10px] text-[#1455B8]">Approved</p>
                                <p className="text-base font-bold text-[#1455B8] tabular-nums">{overview.approvedAds}</p>
                              </div>
                              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                                <p className="text-[10px] text-amber-800">Pending</p>
                                <p className="text-base font-bold text-amber-800 tabular-nums">{overview.pendingAds}</p>
                              </div>
                              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200">
                                <p className="text-[10px] text-red-700">Rejected</p>
                                <p className="text-base font-bold text-red-700 tabular-nums">{overview.rejectedAds}</p>
                              </div>
                            </div>
                            <p className="text-xs text-[#64748B] tabular-nums">
                              Listing impressions: <strong className="text-[#14213D]">{overview.totalListingViews} views</strong> across Jobs, Houses &amp; Marketplace.
                            </p>
                          </div>

                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <h3 className="text-sm font-bold text-[#14213D] flex items-center gap-2">
                                <Crown className="w-4 h-4 text-[#1877F2]" />
                                Subscriptions &amp; Quick Actions
                              </h3>
                              <span className="text-xs font-bold text-[#1455B8] tabular-nums">
                                {overview.activeSubscriptions} active pass{overview.activeSubscriptions === 1 ? '' : 'es'}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenNewPost();
                                }}
                                className="min-h-[42px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <Plus className="w-4 h-4" />
                                Post New Ad
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenAuthModal('profile', true);
                                }}
                                className="min-h-[42px] px-3 rounded-lg bg-[#EAF3FF] hover:bg-[#d8e8ff] text-[#1455B8] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <Wallet className="w-4 h-4" />
                                Top Up Wallet
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenAuthModal('profile');
                                }}
                                className="min-h-[42px] px-3 rounded-lg border border-[#E5EAF1] hover:bg-[#F7F9FC] text-[#14213D] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <UserIcon className="w-4 h-4 text-[#1877F2]" />
                                Profile Settings
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenChat();
                                }}
                                className="min-h-[42px] px-3 rounded-lg border border-[#E5EAF1] hover:bg-[#F7F9FC] text-[#14213D] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                              >
                                <MessageSquare className="w-4 h-4 text-[#1877F2]" />
                                Open Messages
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* MY POSTS TAB */}
                    {activeTab === 'posts' && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-[#64748B]">
                            Your Social wall posts, Reels, reactions, comments, and views.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onNavigateTab('social');
                            }}
                            className="min-h-[38px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <Plus className="w-4 h-4" />
                            Create Social Post
                          </button>
                        </div>

                        {data.myPosts.length === 0 ? (
                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-8 text-center text-sm text-[#64748B]">
                            You haven&apos;t published any Social posts yet.
                          </div>
                        ) : (
                          data.myPosts.map((post: SocialFeedItem) => {
                            const thumb = post.media?.[0]?.thumbnailUrl || post.images?.[0] || null;
                            const isConfirming = confirmDeleteKey === `post:${post.targetId}`;
                            return (
                              <div
                                key={post.id}
                                className="bg-white border border-[#E5EAF1] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="flex items-start gap-3 min-w-0">
                                  {thumb && (
                                    <img
                                      src={resolveThumbUrl(thumb, 160) ?? thumb}
                                      alt=""
                                      className="w-16 h-16 rounded-lg border border-[#E5EAF1] object-contain bg-[#F7F9FC] shrink-0"
                                    />
                                  )}
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                                      <span className="font-bold text-[#1455B8] uppercase">
                                        {post.categoryLabel}
                                      </span>
                                      <span>·</span>
                                      <span>{formatTimeAgo(post.createdAt)}</span>
                                      {post.editedAt && (
                                        <>
                                          <span>·</span>
                                          <span>Edited</span>
                                        </>
                                      )}
                                    </div>
                                    <p className="text-sm text-[#14213D] line-clamp-2 break-words">
                                      {post.content || '(Media post)'}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#64748B] tabular-nums">
                                      <span className="inline-flex items-center gap-1">
                                        <Eye className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {post.viewsCount ?? 0} Views
                                      </span>
                                      <span className="inline-flex items-center gap-1">
                                        <ThumbsUp className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {post.likesCount} Likes
                                      </span>
                                      <span className="inline-flex items-center gap-1">
                                        <MessageSquare className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {post.commentsCount} Comments
                                      </span>
                                      <span className="inline-flex items-center gap-1">
                                        <Share2 className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {post.sharesCount} Shares
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onNavigateTab('social');
                                    }}
                                    className="min-h-[38px] px-3 rounded-lg border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs font-semibold text-[#14213D]"
                                  >
                                    View Wall
                                  </button>
                                  {isConfirming ? (
                                    <button
                                      type="button"
                                      disabled={busyKey === `post:${post.targetId}`}
                                      onClick={() => handleDeleteSocialPost(post.targetId)}
                                      className="min-h-[38px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                      Confirm Delete
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteKey(`post:${post.targetId}`)}
                                      aria-label="Delete social post"
                                      className="min-h-[38px] px-3 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* MY ADS TAB */}
                    {activeTab === 'ads' && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-[#64748B]">
                            Manage your Jobs, Houses &amp; Marketplace listings, view counts, and sponsorship upgrades.
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenAuthModal('listings');
                              }}
                              className="min-h-[38px] px-3 rounded-lg border border-[#C5DCFD] bg-[#EAF3FF] text-[#1455B8] text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              Sponsor Ads
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenNewPost();
                              }}
                              className="min-h-[38px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Plus className="w-4 h-4" />
                              Post Ad
                            </button>
                          </div>
                        </div>

                        {combinedAds.length === 0 ? (
                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-8 text-center text-sm text-[#64748B]">
                            You haven&apos;t submitted any Jobs, Houses, or Marketplace listings yet.
                          </div>
                        ) : (
                          combinedAds.map((ad) => {
                            const appStyle = APPROVAL_STYLES[ad.approvalStatus] ?? {
                              label: ad.approvalStatus,
                              cls: 'bg-slate-100 text-slate-700 border-slate-200',
                            };
                            const Icon =
                              ad.type === 'job' ? Briefcase : ad.type === 'house' ? Home : ShoppingBag;
                            const isConfirming = confirmDeleteKey === `${ad.type}:${ad.id}`;
                            return (
                              <div
                                key={`${ad.type}:${ad.id}`}
                                className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3"
                              >
                                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                  <div className="space-y-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="inline-flex items-center gap-1 font-bold uppercase text-[#14213D]">
                                        <Icon className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {ad.type}
                                      </span>
                                      <span className={`px-2 py-0.5 rounded border font-semibold ${appStyle.cls}`}>
                                        {appStyle.label}
                                      </span>
                                      {ad.isSponsored && (
                                        <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-bold uppercase">
                                          Sponsored
                                        </span>
                                      )}
                                      <span className="text-[#64748B] tabular-nums inline-flex items-center gap-1 ml-1">
                                        <Eye className="w-3.5 h-3.5 text-[#1877F2]" />
                                        {ad.viewsCount} views
                                      </span>
                                    </div>
                                    <h4 className="text-sm font-bold text-[#14213D] truncate">{ad.title}</h4>
                                    <p className="text-xs text-[#64748B] tabular-nums">
                                      {ad.subtitle} · {ad.location} · <strong className="text-[#1455B8]">{ad.priceLabel}</strong> · {formatShortDate(ad.createdAt)}
                                    </p>
                                    {ad.moderationReason && (
                                      <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                        Moderator Note: {ad.moderationReason}
                                      </p>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    <select
                                      value={ad.lifecycleStatus}
                                      disabled={busyKey === `${ad.type}:${ad.id}`}
                                      onChange={(e) => handleChangeLifecycle(ad.type, ad.id, e.target.value)}
                                      aria-label={`Lifecycle status for ${ad.title}`}
                                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E5EAF1] bg-[#F7F9FC] text-xs font-semibold text-[#14213D]"
                                    >
                                      <option value="active">Active</option>
                                      {ad.type === 'job' && <option value="filled">Filled</option>}
                                      {ad.type === 'market' && <option value="sold">Sold</option>}
                                      {ad.type === 'house' && <option value="rented">Rented</option>}
                                      <option value="expired">Paused / Expired</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onOpenListingDetail({ type: ad.type, item: ad.raw } as DetailSelection);
                                      }}
                                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs font-semibold text-[#14213D]"
                                    >
                                      View
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onEditListing({ type: ad.type, item: ad.raw } as EditTarget);
                                      }}
                                      className="min-h-[36px] px-2.5 rounded-lg border border-[#E5EAF1] hover:bg-slate-50 text-xs font-semibold text-[#14213D] inline-flex items-center gap-1"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      Edit
                                    </button>
                                    {isConfirming ? (
                                      <button
                                        type="button"
                                        disabled={busyKey === `del:${ad.type}:${ad.id}`}
                                        onClick={() => handleDeleteListing(ad.type, ad.id)}
                                        className="min-h-[36px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                                      >
                                        Confirm
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteKey(`${ad.type}:${ad.id}`)}
                                        aria-label={`Delete ${ad.title}`}
                                        className="min-h-[36px] px-2.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* MY SUBSCRIPTIONS TAB */}
                    {activeTab === 'subscriptions' && (
                      <div className="space-y-4">
                        <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h3 className="text-sm font-bold text-[#14213D] flex items-center gap-2">
                              <Heart className="w-4 h-4 text-[#1877F2]" />
                              Singles &amp; Subscription Passes
                            </h3>
                            <p className="text-xs text-[#64748B] tabular-nums mt-0.5">
                              Total Singles connections unlocked: <strong>{data.datingSelectionsCount}</strong>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onNavigateTab('singles');
                            }}
                            className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                          >
                            Browse Singles Packages
                          </button>
                        </div>

                        {data.mySubscriptions.length === 0 ? (
                          <div className="bg-white border border-[#E5EAF1] rounded-xl p-8 text-center text-sm text-[#64748B]">
                            No Singles subscriptions purchased yet.
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {data.mySubscriptions.map((sub) => (
                              <div
                                key={sub.id}
                                className="bg-white border border-[#E5EAF1] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
                              >
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm font-bold text-[#14213D]">{sub.packageName}</span>
                                    <span
                                      className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                                        sub.status === 'active'
                                          ? 'bg-[#EAF3FF] text-[#1455B8]'
                                          : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {sub.status}
                                    </span>
                                  </div>
                                  <p className="text-xs text-[#64748B] tabular-nums">
                                    {sub.isUnlimited
                                      ? `Unlimited selections · Expires ${formatShortDate(sub.expiresAt)}`
                                      : `${sub.selectionsUsed} / ${sub.selectionLimit} selections used (${sub.remainingSelections ?? 0} left)`}
                                  </p>
                                </div>
                                <span className="text-sm font-extrabold text-[#1455B8] tabular-nums">
                                  ${Number(sub.amountUsd).toFixed(2)} USD
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {data.myPayments.length > 0 && (
                          <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[#E5EAF1]">
                              <h4 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                                Recent Gateway Payments
                              </h4>
                            </div>
                            <div className="divide-y divide-slate-100">
                              {data.myPayments.map((p) => (
                                <div key={p.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#14213D] truncate">{p.targetTitle}</p>
                                    <p className="text-[#64748B] tabular-nums">
                                      {p.gateway.toUpperCase()} · {p.merchantReference} · {formatShortDate(p.createdAt)}
                                    </p>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <p className="font-bold text-[#14213D] tabular-nums">${Number(p.amountUsd).toFixed(2)}</p>
                                    <p className="text-[11px] uppercase font-bold text-[#1455B8]">{p.status}</p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* MY WALLET TAB */}
                    {activeTab === 'wallet' && (
                      <div className="space-y-4">
                        <div className="bg-[#EAF3FF] border border-[#C5DCFD] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
                          <div className="space-y-1">
                            <p className="text-xs font-bold uppercase tracking-wider text-[#1455B8]">
                              Available BLUEYAD Wallet Balance
                            </p>
                            <p className="text-3xl font-extrabold text-[#14213D] tabular-nums">
                              ${Number(overview?.walletBalanceUsd ?? user.walletBalanceUsd ?? 0).toFixed(2)} USD
                            </p>
                            <p className="text-xs text-[#64748B]">
                              Use your wallet for instant ad sponsorships and Singles packages.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAuthModal('profile', true);
                            }}
                            className="min-h-[44px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center gap-2"
                          >
                            <Plus className="w-4 h-4" />
                            Top Up Wallet
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[#E5EAF1]">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                                Top-Up Requests ({data.myTopups.length})
                              </h3>
                            </div>
                            {data.myTopups.length === 0 ? (
                              <p className="p-6 text-center text-xs text-[#64748B]">
                                No top-up requests submitted yet.
                              </p>
                            ) : (
                              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                                {data.myTopups.map((topup) => (
                                  <div key={topup.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                                    <div className="min-w-0">
                                      <p className="font-bold text-[#14213D] tabular-nums">
                                        ${Number(topup.amountUsd).toFixed(2)} USD · {topup.paymentMethod.replace('_', ' ')}
                                      </p>
                                      <p className="text-[#64748B] font-mono truncate">
                                        Ref: {topup.reference}
                                      </p>
                                      <p className="text-[11px] text-[#64748B]">{formatShortDate(topup.createdAt)}</p>
                                    </div>
                                    <span
                                      className={`px-2 py-0.5 rounded font-bold uppercase text-[11px] shrink-0 ${
                                        topup.status === 'approved'
                                          ? 'bg-[#EAF3FF] text-[#1455B8]'
                                          : topup.status === 'rejected' || topup.status === 'failed'
                                            ? 'bg-red-50 text-red-700'
                                            : 'bg-amber-50 text-amber-800'
                                      }`}
                                    >
                                      {topup.status}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                            <div className="px-4 py-3 border-b border-[#E5EAF1]">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                                Wallet Ledger ({data.myWalletTransactions.length})
                              </h3>
                            </div>
                            {data.myWalletTransactions.length === 0 ? (
                              <p className="p-6 text-center text-xs text-[#64748B]">
                                No wallet ledger activity yet.
                              </p>
                            ) : (
                              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                                {data.myWalletTransactions.map((tx) => (
                                  <div key={tx.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                                    <div className="min-w-0">
                                      <p className="font-semibold text-[#14213D] truncate">{tx.note}</p>
                                      <p className="text-[11px] text-[#64748B] tabular-nums">
                                        Balance after: ${Number(tx.balanceAfterUsd).toFixed(2)} · {formatShortDate(tx.createdAt)}
                                      </p>
                                    </div>
                                    <span
                                      className={`font-bold tabular-nums shrink-0 ${
                                        tx.type === 'debit' ? 'text-red-600' : 'text-[#1455B8]'
                                      }`}
                                    >
                                      {tx.type === 'debit' ? '-' : '+'}${Number(tx.amountUsd).toFixed(2)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* MY ACCOUNT TAB */}
                    {activeTab === 'account' && (
                      <div className="space-y-4">
                      <div className="bg-white border border-[#E5EAF1] rounded-2xl p-5 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-16 h-16 rounded-full border border-[#E5EAF1] bg-[#F7F9FC] overflow-hidden flex items-center justify-center shrink-0">
                              {user.avatar ? (
                                <img
                                  src={resolveThumbUrl(user.avatar, 160) ?? user.avatar}
                                  alt={formatDisplayName(user.fullName)}
                                  className="w-full h-full object-contain bg-white"
                                />
                              ) : (
                                <UserIcon className="w-7 h-7 text-[#64748B]" />
                              )}
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <h3 className="text-base font-bold text-[#14213D] truncate">{formatDisplayName(user.fullName)}</h3>
                                {Boolean(user.isBlueVerified) && (
                                  <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" aria-label="Verified" />
                                )}
                              </div>
                              <p className="text-xs text-[#64748B] truncate">{user.email}</p>
                              <p className="text-xs text-[#64748B]">
                                {user.city}{user.country ? `, ${user.country}` : ''} · Language: {(user.preferredLanguage || 'en').toUpperCase()}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {Boolean(user.isBlueVerified) ? (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#EAF3FF] text-[#1455B8] text-xs font-bold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Blue Verified
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold capitalize">
                                <Clock className="w-3.5 h-3.5" />
                                {(user.verificationBadgeStatus || 'not_verified').replace('_', ' ')}
                              </span>
                            )}
                          </div>
                        </div>

                        {user.bio && (
                          <p className="text-sm text-[#14213D] bg-[#F7F9FC] border border-[#E5EAF1] rounded-xl p-3.5">
                            {user.bio}
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Name &amp; Surname</p>
                            <p className="text-sm font-bold text-[#14213D] mt-0.5 truncate">
                              {user.firstName || user.surname
                                ? `${user.firstName || ''} ${user.surname || ''}`.trim()
                                : user.fullName}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Registered Email</p>
                            <p className="text-sm font-bold text-[#14213D] mt-0.5 truncate">{user.email}</p>
                          </div>
                          <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Account Status</p>
                            <p className="text-sm font-bold text-[#14213D] mt-0.5 capitalize">
                              {user.accountApprovalStatus || user.accountStatus || 'pending'}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">Email Verification</p>
                            <p className={`text-sm font-bold mt-0.5 ${user.emailVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
                              {user.emailVerified ? 'Verified' : 'Not Verified'}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">BLUEYAD Account Badge</p>
                            <p className={`text-sm font-bold mt-0.5 ${user.isBlueVerified ? 'text-[#1877F2]' : 'text-slate-600'}`}>
                              {user.isBlueVerified ? 'Verified' : 'Not Verified'}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAuthModal('profile');
                            }}
                            className="min-h-[44px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
                          >
                            <Pencil className="w-4 h-4" />
                            Edit Profile &amp; Language
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAuthModal('saved');
                            }}
                            className="min-h-[44px] px-4 rounded-xl border border-[#E5EAF1] hover:bg-[#EAF3FF] text-[#14213D] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
                          >
                            <Bookmark className="w-4 h-4 text-[#1877F2]" />
                            Saved Listings
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenAuthModal('notifications');
                            }}
                            className="min-h-[44px] px-4 rounded-xl border border-[#E5EAF1] hover:bg-[#EAF3FF] text-[#14213D] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
                          >
                            <Bell className="w-4 h-4 text-[#1877F2]" />
                            Notifications
                          </button>
                        </div>
                      </div>
                      <EmailVerificationCard />
                      <VerificationStatusPanel
                        compact
                        paymentCapabilities={paymentCapabilities}
                        paymentInstructions={paymentInstructions}
                      />
                      </div>
                    )}
                  </>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
