import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Home,
  Languages,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import type { AccountModalTab } from './components/AuthProfileModal';
import type { DetailSelection } from './components/DetailModal';
import { HouseCard, JobCard, MarketCard } from './components/ListingCards';
import { LocationSelector, type LocationValue } from './components/LocationSelector';
import type { EditTarget } from './components/PostModal';
import { SocialFeed } from './components/SocialFeed';
import { WelcomePage, type WelcomeIntent } from './components/WelcomePage';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  useOnlineStatus,
  usePWAInstall,
  usePWAUpdate,
  useRealtimeEvent,
} from './hooks/useRealtimeAndPWA';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguageCode,
} from './i18n/translations';
import {
  DEFAULT_JOB_CATEGORIES,
  DEFAULT_MARKET_CATEGORIES,
  HOUSE_TYPES,
} from './types';
import { LegalPageModal } from './components/LegalPageModal';
import { NotificationBell } from './components/NotificationBell';
import { WhatsAppFooterLink, WhatsAppSupportButton } from './components/WhatsAppSupportButton';
import type {
  AdminAccount,
  FeedSortMode,
  HouseListing,
  JobListing,
  LegalPageSlug,
  MarketListing,
  PlatformMeta,
  SavedListingItem,
  SocialFeedItem,
  SupportWhatsappConfig,
  TabType,
  UserProfile,
} from './types';
import { resolveThumbUrl } from './utils/assetResolver';
import { applySiteFavicon } from './utils/branding';
import { formatDisplayName, parseProfileUserIdFromPath } from './utils/displayName';
import {
  enqueueOfflineAction,
  getCachedData,
  removeCachedKeysByPrefix,
  setCachedData,
} from './utils/localCache';

import { AccountStatusGate } from './components/AccountStatusGate';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AuthProfileModal = lazy(() =>
  import('./components/AuthProfileModal').then((m) => ({ default: m.AuthProfileModal }))
);
const ChatModal = lazy(() =>
  import('./components/ChatModal').then((m) => ({ default: m.ChatModal }))
);
const DetailModal = lazy(() =>
  import('./components/DetailModal').then((m) => ({ default: m.DetailModal }))
);
const PostModal = lazy(() =>
  import('./components/PostModal').then((m) => ({ default: m.PostModal }))
);
const PublicProfileModal = lazy(() =>
  import('./components/PublicProfileModal').then((m) => ({ default: m.PublicProfileModal }))
);
const SharedPostModal = lazy(() =>
  import('./components/SharedPostModal').then((m) => ({ default: m.SharedPostModal }))
);
const SinglesSection = lazy(() =>
  import('./components/SinglesSection').then((m) => ({ default: m.SinglesSection }))
);
const SponsorPostModal = lazy(() =>
  import('./components/SponsorPostModal').then((m) => ({ default: m.SponsorPostModal }))
);
const UserDashboardModal = lazy(() =>
  import('./components/UserDashboardModal').then((m) => ({ default: m.UserDashboardModal }))
);

function parseSharedItemKeyFromLocation(): string | null {
  const pathMatch = window.location.pathname.match(/^\/post\/([^/]+)\/?$/i);
  if (pathMatch) {
    try {
      return decodeURIComponent(pathMatch[1]);
    } catch {
      return pathMatch[1];
    }
  }
  const params = new URLSearchParams(window.location.search);
  const queryItem = params.get('item');
  return queryItem ? queryItem.trim() : null;
}

function MainApp({
  onOpenAdmin,
  onReturnFromImpersonation,
  isAdminSignedIn,
}: {
  onOpenAdmin: () => void;
  onReturnFromImpersonation: () => Promise<void>;
  isAdminSignedIn: boolean;
}) {
  const {
    user,
    notifications,
    unreadCount,
    chatUnreadCount,
    language,
    setLanguage,
    t,
    authHeaders,
    markNotificationRead,
    markNotificationsRead,
    clearReadNotifications,
    refreshProfile,
    updateUser,
    logout,
  } = useAuth();
  const [legalSlug, setLegalSlug] = useState<LegalPageSlug | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('social');
  const [visitedTabs, setVisitedTabs] = useState<Set<TabType>>(() => new Set(['social']));
  const tabScrollRef = useRef<Record<string, number>>({});
  const [socialRefreshKey, setSocialRefreshKey] = useState(0);
  const { online, queuedCount } = useOnlineStatus();
  const { canPromptInstall, promptInstall } = usePWAInstall();
  const { needRefresh, applyUpdate } = usePWAUpdate();
  const [backgroundListingSync, setBackgroundListingSync] = useState(false);

  // Dynamic metadata (categories + sponsorship plans + dating & payment capabilities)
  const [meta, setMeta] = useState<PlatformMeta>({
    siteName: 'BLUEYAD',
    siteTagline: 'CONNECT. DISCOVER. GROW.',
    siteDescription: 'Your world. Your people. Your opportunities.',
    siteLogo: null,
    siteFavicon: null,
    categories: {
      job: [...DEFAULT_JOB_CATEGORIES],
      market: [...DEFAULT_MARKET_CATEGORIES],
      house: HOUSE_TYPES.filter((t) => t !== 'All'),
    },
    sponsorshipPlans: [],
    datingPackages: [],
    datingEnabled: true,
    datingAllowHivDisclosure: true,
    paymentCapabilities: undefined,
    paymentInstructions: 'Pay securely via Paynow Zimbabwe or PayPal.',
  });
  const [singlesKey, setSinglesKey] = useState(0);

  // Search, filter & pagination state (dedicated Jobs, Houses, Market tabs)
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState<LocationValue>({
    country: 'All',
    province: 'All',
    city: 'All',
    suburb: '',
  });
  const [sortMode, setSortMode] = useState<FeedSortMode>('recommended');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);

  // Feed data state
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [marketItems, setMarketItems] = useState<MarketListing[]>([]);
  const [houses, setHouses] = useState<HouseListing[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [splashMinElapsed, setSplashMinElapsed] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);

  // Profile / Account Dropdown Menu
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Modal state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<AccountModalTab>('profile');
  const [authInitialMode, setAuthInitialMode] = useState<'signin' | 'signup'>('signin');
  const [authInitialOpenTopup, setAuthInitialOpenTopup] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<string | undefined>(undefined);
  const [pendingIntent, setPendingIntent] = useState<WelcomeIntent | null>(null);
  const [resumeIntentAfterAuth, setResumeIntentAfterAuth] = useState(false);
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [detailSelection, setDetailSelection] = useState<DetailSelection | null>(null);
  const [resumePostAfterAuth, setResumePostAfterAuth] = useState(false);
  const [publicProfileUserId, setPublicProfileUserId] = useState<number | null>(null);
  const [sharedPostItem, setSharedPostItem] = useState<SocialFeedItem | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatRecipientId, setChatRecipientId] = useState<number | null>(null);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [sponsorTarget, setSponsorTarget] = useState<SocialFeedItem | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
  const [actionToast, setActionToast] = useState<string>('');
  const [emailVerifyBanner, setEmailVerifyBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [resendingEmailVerif, setResendingEmailVerif] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const showActionToast = useCallback((message: string) => {
    if (!message) return;
    setActionToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setActionToast('');
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadMeta = useCallback(async () => {
    const cachedMeta = await getCachedData<PlatformMeta>('meta');
    if (cachedMeta?.data) {
      setMeta(cachedMeta.data);
      setMetaLoaded(true);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setMetaLoaded(true);
      return;
    }

    try {
      const res = await fetch('/api/meta', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const normalizedMeta: PlatformMeta = {
        siteName: data.siteName || 'BLUEYAD',
        siteTagline: data.siteTagline || 'CONNECT. DISCOVER. GROW.',
        siteDescription: data.siteDescription || 'Your world. Your people. Your opportunities.',
        siteLogo: data.siteLogo || null,
        siteFavicon: data.siteFavicon || null,
        categories: {
          job: data.categories?.job?.length ? data.categories.job : [...DEFAULT_JOB_CATEGORIES],
          market: data.categories?.market?.length
            ? data.categories.market
            : [...DEFAULT_MARKET_CATEGORIES],
          house: data.categories?.house?.length
            ? data.categories.house
            : HOUSE_TYPES.filter((t) => t !== 'All'),
        },
        sponsorshipPlans: data.sponsorshipPlans ?? [],
        datingPackages: data.datingPackages ?? [],
        datingEnabled: data.datingEnabled !== false,
        datingAllowHivDisclosure: data.datingAllowHivDisclosure !== false,
        paymentCapabilities: data.paymentCapabilities,
        paymentInstructions: data.paymentInstructions ?? '',
      };
      setMeta(normalizedMeta);
      void setCachedData('meta', normalizedMeta, 6 * 60 * 60 * 1000);
    } catch {
      // keep cached or fallback categories
    } finally {
      setMetaLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const loadSavedKeys = useCallback(async () => {
    if (!user) {
      setSavedKeys(new Set());
      return;
    }
    try {
      const res = await fetch('/api/saved', { headers: { ...authHeaders() } });
      if (!res.ok) return;
      const data = await res.json();
      const next = new Set<string>();
      for (const item of (data.items ?? []) as SavedListingItem[]) {
        next.add(`${item.targetType}:${item.targetId}`);
      }
      setSavedKeys(next);
    } catch {
      // non-blocking
    }
  }, [user, authHeaders]);

  useEffect(() => {
    loadSavedKeys();
  }, [loadSavedKeys]);

  // Auto-open Account modal for ?resetToken= or verify email for ?verifyEmailToken= links
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('resetToken')) {
      setAuthInitialTab('profile');
      setAuthInitialOpenTopup(false);
      setAuthModalOpen(true);
    }

    const verifyToken = params.get('verifyEmailToken')?.trim();
    if (verifyToken) {
      params.delete('verifyEmailToken');
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
      );
      void (async () => {
        try {
          const res = await fetch('/api/auth/verify-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: verifyToken }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            const msg = data.message || 'Your email address has been verified.';
            setEmailVerifyBanner({ type: 'success', message: msg });
            if (data.user) {
              updateUser(data.user);
            } else {
              await refreshProfile();
            }
            showActionToast(msg);
          } else {
            const msg = data.error || 'This email verification link is invalid or has expired.';
            setEmailVerifyBanner({ type: 'error', message: msg });
            showActionToast(msg);
          }
        } catch {
          const msg = 'Could not verify your email right now. Please try again.';
          setEmailVerifyBanner({ type: 'error', message: msg });
        }
      })();
    }
  }, [refreshProfile, showActionToast, updateUser]);

  const handleResendVerificationEmail = useCallback(async () => {
    if (!user || resendingEmailVerif) return;
    setResendingEmailVerif(true);
    setEmailVerifyBanner(null);
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const msg = data.message || 'Verification email sent! Please check your inbox and spam folder.';
        setEmailVerifyBanner({ type: 'success', message: msg });
        showActionToast(msg);
      } else {
        const msg = data.error || 'Could not resend verification email right now.';
        setEmailVerifyBanner({ type: 'error', message: msg });
        showActionToast(msg);
      }
    } catch {
      setEmailVerifyBanner({
        type: 'error',
        message: 'Network error while sending verification email. Please try again.',
      });
    } finally {
      setResendingEmailVerif(false);
    }
  }, [user, resendingEmailVerif, authHeaders, showActionToast]);

  const clearSharedItemUrl = useCallback(() => {
    const isPostPath = /^\/post\/[^/]+\/?$/i.test(window.location.pathname);
    const params = new URLSearchParams(window.location.search);
    if (isPostPath) {
      window.history.replaceState({}, '', '/');
    } else if (params.has('item')) {
      params.delete('item');
      const nextSearch = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
    }
  }, []);

  // Open PublicProfileModal or shared post/listing modal from direct URL (/post/:key, /?item=:key, /@username.<id>)
  useEffect(() => {
    let active = true;
    const syncFromPath = () => {
      const uid = parseProfileUserIdFromPath(window.location.pathname);
      if (uid) {
        setPublicProfileUserId(uid);
        return;
      }
      const sharedKey = parseSharedItemKeyFromLocation();
      if (!sharedKey) return;
      fetch(`/api/social/item/${encodeURIComponent(sharedKey)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!active || !data) return;
          if (data.item) {
            setSharedPostItem(data.item as SocialFeedItem);
          } else if (
            (data.type === 'job' || data.type === 'house' || data.type === 'market') &&
            data.rawItem
          ) {
            setDetailSelection({ type: data.type, item: data.rawItem } as DetailSelection);
          }
        })
        .catch(() => {});
    };
    syncFromPath();
    window.addEventListener('popstate', syncFromPath);
    return () => {
      active = false;
      window.removeEventListener('popstate', syncFromPath);
    };
  }, []);

  useEffect(() => {
    const minTimer = window.setTimeout(() => setSplashMinElapsed(true), 60);
    const maxTimer = window.setTimeout(() => setMetaLoaded(true), 420);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  const splashExiting = metaLoaded && splashMinElapsed;

  useEffect(() => {
    if (!splashExiting) return;
    const hideTimer = window.setTimeout(() => setSplashVisible(false), 180);
    return () => window.clearTimeout(hideTimer);
  }, [splashExiting]);

  // Sync dynamic Site Title & Favicon whenever branding or active shared view updates
  useEffect(() => {
    const brandName = meta.siteName || 'BLUEYAD';
    const tagline = meta.siteTagline || 'CONNECT. DISCOVER. GROW.';
    if (sharedPostItem) {
      document.title = `${formatDisplayName(sharedPostItem.authorName)} on ${brandName}`;
    } else if (detailSelection) {
      document.title = `${detailSelection.item.title} | ${brandName}`;
    } else {
      document.title = `${brandName} — ${tagline}`;
    }
    applySiteFavicon(meta.siteFavicon);
  }, [meta.siteName, meta.siteTagline, meta.siteFavicon, sharedPostItem, detailSelection]);

  // Apply updated branding in real time across open tabs without page reload
  useRealtimeEvent(['branding:updated'], (ev) => {
    const p = (ev.payload || {}) as {
      siteName?: string;
      siteTagline?: string;
      siteLogo?: string | null;
      siteFavicon?: string | null;
      supportWhatsapp?: SupportWhatsappConfig;
    };
    setMeta((prev) => {
      const next: PlatformMeta = {
        ...prev,
        siteName: typeof p.siteName === 'string' && p.siteName ? p.siteName : prev.siteName || 'BLUEYAD',
        siteTagline:
          typeof p.siteTagline === 'string' && p.siteTagline
            ? p.siteTagline
            : prev.siteTagline || 'CONNECT. DISCOVER. GROW.',
        siteLogo:
          p.siteLogo !== undefined ? (typeof p.siteLogo === 'string' ? p.siteLogo : null) : prev.siteLogo,
        siteFavicon:
          p.siteFavicon !== undefined
            ? typeof p.siteFavicon === 'string'
              ? p.siteFavicon
              : null
            : prev.siteFavicon,
        supportWhatsapp:
          p.supportWhatsapp !== undefined ? p.supportWhatsapp : prev.supportWhatsapp,
      };
      void setCachedData('meta', next, 6 * 60 * 60 * 1000);
      return next;
    });
    if (p.siteFavicon !== undefined) {
      applySiteFavicon(typeof p.siteFavicon === 'string' ? p.siteFavicon : null);
    }
  });

  // Privately apply pending app updates without showing any notification banner
  useEffect(() => {
    if (!needRefresh) return;
    const canApplySilently = () => !postModalOpen && !authModalOpen && !chatOpen && !dashboardOpen;

    const onHidden = () => {
      if (document.hidden && canApplySilently()) {
        applyUpdate();
      }
    };
    document.addEventListener('visibilitychange', onHidden);

    const idleTimer = window.setTimeout(() => {
      if (canApplySilently()) {
        applyUpdate();
      }
    }, 1800);

    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.clearTimeout(idleTimer);
    };
  }, [needRefresh, postModalOpen, authModalOpen, chatOpen, dashboardOpen, applyUpdate]);

  // Verify returning Paynow / PayPal checkouts server-side when user returns from gateway
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentRef = params.get('paymentRef');
    const paymentCancel = params.get('paymentCancel');
    const paypalOrderId = params.get('token');

    if (paymentCancel === '1') {
      window.history.replaceState({}, '', window.location.pathname);
      setBannerMsg('Payment checkout was cancelled. No charges were activated.');
      return;
    }

    if (!paymentRef || !user) return;

    let cancelled = false;
    fetch('/api/payments/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify({
        merchantReference: paymentRef,
        paypalOrderId: paypalOrderId || undefined,
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        window.history.replaceState({}, '', window.location.pathname);
        if (data.paid) {
          setBannerMsg(
            `Payment verified (${data.transaction?.merchantReference || paymentRef})! Your access is now active.`
          );
          if (data.transaction?.featureType === 'dating_package') {
            setActiveTab('singles');
            setSinglesKey((k) => k + 1);
          }
        } else {
          setBannerMsg(
            data.error ||
              data.gatewayStatus ||
              'Payment is still awaiting confirmation from the gateway.'
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBannerMsg('Could not verify payment status automatically. Please check your account.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user, authHeaders]);

  const handleSelectTab = (tab: TabType) => {
    if (tab !== activeTab) {
      tabScrollRef.current[activeTab] = window.scrollY;
      setVisitedTabs((prev) => {
        if (prev.has(tab)) return prev;
        const next = new Set(prev);
        next.add(tab);
        return next;
      });
      setActiveTab(tab);
      setCategoryFilter('All');
      setPage(1);
      window.requestAnimationFrame(() => {
        const targetY = tabScrollRef.current[tab] ?? 0;
        window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      });
    }
    setProfileMenuOpen(false);
  };

  const fetchFeed = useCallback(async () => {
    if (activeTab === 'singles' || activeTab === 'social') return;
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (locationFilter.country !== 'All') params.set('country', locationFilter.country);
    if (locationFilter.province !== 'All') params.set('province', locationFilter.province);
    if (locationFilter.city !== 'All') params.set('location', locationFilter.city);
    params.set('sort', sortMode);
    if (categoryFilter !== 'All') {
      params.set(activeTab === 'houses' ? 'propertyType' : 'category', categoryFilter);
    }
    params.set('page', String(page));
    params.set('limit', '12');

    const cacheKey = `listings:${activeTab}:${params.toString()}`;
    let hasCached = false;
    setError('');

    const cached = await getCachedData<{
      items: JobListing[] | MarketListing[] | HouseListing[];
      total: number;
      totalPages: number;
    }>(cacheKey);

    if (cached?.data && Array.isArray(cached.data.items)) {
      hasCached = true;
      if (activeTab === 'jobs') setJobs(cached.data.items as JobListing[]);
      else if (activeTab === 'market') setMarketItems(cached.data.items as MarketListing[]);
      else setHouses(cached.data.items as HouseListing[]);
      setTotalItems(Number(cached.data.total ?? cached.data.items.length));
      setTotalPages(Math.max(1, Number(cached.data.totalPages ?? 1)));
      setLoading(false);
      setBackgroundListingSync(true);
    } else {
      setLoading(true);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setLoading(false);
      setBackgroundListingSync(false);
      if (!hasCached) {
        setError('You are offline and these listings are not cached on this device yet.');
      }
      return;
    }

    try {
      const endpoint =
        activeTab === 'jobs'
          ? '/api/jobs'
          : activeTab === 'market'
            ? '/api/market'
            : '/api/houses';

      const res = await fetch(`${endpoint}?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        if (!hasCached) setError(data.error || 'Could not load listings.');
        return;
      }

      const incoming = data.items ?? [];
      if (activeTab === 'jobs') {
        setJobs(incoming);
      } else if (activeTab === 'market') {
        setMarketItems(incoming);
      } else {
        setHouses(incoming);
      }
      const nextTotal = Number(data.total ?? 0);
      const nextTotalPages = Math.max(1, Number(data.totalPages ?? 1));
      setTotalItems(nextTotal);
      setTotalPages(nextTotalPages);
      void setCachedData(cacheKey, {
        items: incoming,
        total: nextTotal,
        totalPages: nextTotalPages,
      });
    } catch {
      if (!hasCached) {
        setError('Unable to reach server. Please check your connection and try again.');
      }
    } finally {
      setLoading(false);
      setBackgroundListingSync(false);
    }
  }, [activeTab, searchQuery, locationFilter, sortMode, categoryFilter, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchFeed();
    }, 80);
    return () => clearTimeout(timer);
  }, [fetchFeed]);

  useRealtimeEvent(['listing:moderated'], () => {
    void removeCachedKeysByPrefix('listings:');
    if (activeTab === 'jobs' || activeTab === 'houses' || activeTab === 'market') {
      void fetchFeed();
    }
  });

  // Intelligent background revalidation for authenticated listings view (never interrupts forms/uploads)
  useEffect(() => {
    if (!user) return;
    const revalidate = () => {
      if (
        document.hidden ||
        !navigator.onLine ||
        postModalOpen ||
        authModalOpen ||
        dashboardOpen ||
        chatOpen
      ) {
        return;
      }
      if (activeTab === 'jobs' || activeTab === 'houses' || activeTab === 'market') {
        void fetchFeed();
      }
    };
    const timer = window.setInterval(revalidate, 60_000);
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('online', revalidate);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('online', revalidate);
    };
  }, [user, activeTab, postModalOpen, authModalOpen, dashboardOpen, chatOpen, fetchFeed]);

  const handleDeleteListing = async (type: TabType, id: number) => {
    const endpoint =
      type === 'jobs'
        ? `/api/jobs/${id}`
        : type === 'market'
          ? `/api/market/${id}`
          : `/api/houses/${id}`;
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to delete listing.');
      return;
    }
    fetchFeed();
    setSocialRefreshKey((k) => k + 1);
  };

  const openNewPostModal = () => {
    setEditTarget(null);
    setPostModalOpen(true);
  };

  const openEditModal = (target: EditTarget) => {
    setDetailSelection(null);
    setEditTarget(target);
    setPostModalOpen(true);
  };

  const openAccountModal = (
    tab: AccountModalTab = 'profile',
    prompt?: string,
    openTopup = false,
    mode: 'signin' | 'signup' = 'signin',
    intent?: WelcomeIntent
  ) => {
    setProfileMenuOpen(false);
    setAuthInitialTab(tab);
    setAuthInitialMode(mode);
    setAuthInitialOpenTopup(openTopup);
    setAuthPrompt(prompt);
    if (intent) {
      setPendingIntent(intent);
    }
    setAuthModalOpen(true);
  };

  const resolvePendingIntent = useCallback(
    async (intent: WelcomeIntent) => {
      if (intent.type === 'post') {
        setPostModalOpen(true);
        return;
      }
      setVisitedTabs((prev) => {
        if (prev.has(intent.tab)) return prev;
        const next = new Set(prev);
        next.add(intent.tab);
        return next;
      });
      setActiveTab(intent.tab);
      setCategoryFilter('All');
      setPage(1);
      if (!intent.id) return;
      try {
        const headers = authHeaders();
        if (intent.type === 'house_detail') {
          const res = await fetch(`/api/houses/${intent.id}`, { headers, cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data?.item) setDetailSelection({ type: 'house', item: data.item as HouseListing });
          }
        } else if (intent.type === 'job_detail') {
          const res = await fetch(`/api/jobs/${intent.id}`, { headers, cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data?.item) setDetailSelection({ type: 'job', item: data.item as JobListing });
          }
        } else if (intent.type === 'product_detail') {
          const res = await fetch(`/api/market/${intent.id}`, { headers, cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (data?.item) setDetailSelection({ type: 'market', item: data.item as MarketListing });
          }
        }
      } catch {
        // Tab navigation already succeeded cleanly
      }
    },
    [authHeaders]
  );

  // Execute queued Welcome Page intent only after authenticated user state & token are flushed
  useEffect(() => {
    if (!user || !resumeIntentAfterAuth || !pendingIntent) return;
    const intent = pendingIntent;
    setResumeIntentAfterAuth(false);
    setPendingIntent(null);
    void resolvePendingIntent(intent);
  }, [user, resumeIntentAfterAuth, pendingIntent, resolvePendingIntent]);

  const handleToggleSave = async (
    targetType: 'job' | 'house' | 'market' | 'social',
    targetId: number
  ) => {
    if (!user) {
      openAccountModal('profile', 'Sign in or create an account to bookmark listings and posts.');
      return;
    }
    const key = `${targetType}:${targetId}`;
    const wasSaved = savedKeys.has(key);
    setSavedKeys((prev) => {
      const next = new Set(prev);
      if (wasSaved) next.delete(key);
      else next.add(key);
      return next;
    });

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueueOfflineAction('saved_toggle', { targetType, targetId });
      setBannerMsg('Bookmark saved offline — will sync automatically when back online.');
      return;
    }

    let serverRejected = false;
    try {
      const res = await fetch('/api/saved/toggle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ targetType, targetId }),
      });
      if (!res.ok) {
        serverRejected = true;
        throw new Error('Failed');
      }
      const data = await res.json();
      setSavedKeys((prev) => {
        const next = new Set(prev);
        if (data.saved) next.add(key);
        else next.delete(key);
        return next;
      });
    } catch {
      if (serverRejected) {
        setSavedKeys((prev) => {
          const next = new Set(prev);
          if (wasSaved) next.add(key);
          else next.delete(key);
          return next;
        });
      } else {
        await enqueueOfflineAction('saved_toggle', { targetType, targetId });
      }
    }
  };

  const handleOpenSavedItem = (saved: SavedListingItem) => {
    setAuthModalOpen(false);
    if (saved.targetType === 'social') {
      setActiveTab('social');
      setSocialRefreshKey((k) => k + 1);
      return;
    }
    if (saved.targetType === 'job' && saved.item) {
      setDetailSelection({ type: 'job', item: saved.item as JobListing });
    } else if (saved.targetType === 'market' && saved.item) {
      setDetailSelection({ type: 'market', item: saved.item as MarketListing });
    } else if (saved.targetType === 'house' && saved.item) {
      setDetailSelection({ type: 'house', item: saved.item as HouseListing });
    }
  };

  const categoryOptions =
    activeTab === 'jobs'
      ? ['All', ...meta.categories.job]
      : activeTab === 'market'
        ? ['All', ...meta.categories.market]
        : ['All', ...meta.categories.house];

  const activeItemsCount =
    activeTab === 'jobs'
      ? jobs.length
      : activeTab === 'market'
        ? marketItems.length
        : houses.length;

  const sectionHeading =
    activeTab === 'jobs'
      ? 'Jobs & Vacancies'
      : activeTab === 'market'
        ? 'Marketplace'
        : 'Houses & Rooms for Rent';

  const searchPlaceholder =
    activeTab === 'jobs'
      ? 'Search job title, employer, or skill...'
      : activeTab === 'market'
        ? 'Search products, services, solar, phones...'
        : 'Search suburb, cottage, room, flat...';

  const siteTitle = meta.siteName || 'BLUEYAD';
  const siteTagline = meta.siteTagline || 'CONNECT. DISCOVER. GROW.';
  const siteDescription = meta.siteDescription || 'Your world. Your people. Your opportunities.';

  if (!user) {
    return (
      <>
        {splashVisible && (
          <div
            aria-live="polite"
            aria-label={`Loading ${siteTitle}`}
            className={`fixed inset-0 z-50 flex items-center justify-center bg-[#14213D] text-white px-6 transition-opacity duration-200 ${
              splashExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <div className="blueyad-splash-card w-full max-w-xs text-center space-y-4">
              <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full border-2 border-white/15 border-t-[#60A5FA] blueyad-loader-ring"
                />
                <div className="w-14 h-14 rounded-2xl bg-[#1877F2] border border-white/20 flex items-center justify-center shadow-lg overflow-hidden">
                  {meta.siteLogo ? (
                    <img
                      src={meta.siteLogo}
                      alt={siteTitle}
                      className="w-full h-full object-contain p-1.5"
                    />
                  ) : (
                    <Sparkles className="w-7 h-7 text-white" aria-hidden="true" />
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#93C5FD]">
                  {siteTagline}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  {siteTitle}
                </h2>
              </div>
              <div className="mx-auto w-36 h-1 rounded-full bg-white/15 overflow-hidden">
                <div className="h-full w-1/2 rounded-full bg-[#60A5FA] blueyad-splash-bar" />
              </div>
            </div>
          </div>
        )}

        {emailVerifyBanner && (
          <div
            role="status"
            className={`fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,34rem)] rounded-xl border px-4 py-3 shadow-lg flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
              emailVerifyBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="w-4 h-4 shrink-0" />
              <span>{emailVerifyBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setEmailVerifyBanner(null)}
              aria-label="Dismiss"
              className="shrink-0 opacity-75 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <WelcomePage
          siteName={siteTitle}
          siteTagline={siteTagline}
          siteDescription={siteDescription}
          siteLogo={meta.siteLogo ?? null}
          onSignIn={(intent) => openAccountModal('profile', undefined, false, 'signin', intent)}
          onSignUp={(intent) => openAccountModal('profile', undefined, false, 'signup', intent)}
          onRequireAuth={(intent, message) =>
            openAccountModal('profile', message, false, 'signin', intent)
          }
          onOpenAdmin={onOpenAdmin}
          isAdminSignedIn={isAdminSignedIn}
          supportWhatsapp={meta.supportWhatsapp}
          onOpenLegal={(slug) => setLegalSlug(slug)}
        />

        <Suspense fallback={null}>
          {authModalOpen && (
            <AuthProfileModal
              isOpen={authModalOpen}
              initialTab={authInitialTab}
              initialAuthMode={authInitialMode}
              initialOpenTopup={authInitialOpenTopup}
              promptMessage={authPrompt}
              siteName={siteTitle}
              siteLogo={meta.siteLogo ?? null}
              sponsorshipPlans={meta.sponsorshipPlans}
              paymentCapabilities={meta.paymentCapabilities}
              paymentInstructions={meta.paymentInstructions}
              onClose={() => {
                setAuthModalOpen(false);
                setAuthInitialOpenTopup(false);
                setAuthPrompt(undefined);
                setResumePostAfterAuth(false);
              }}
              onAuthSuccess={() => {
                setAuthModalOpen(false);
                setAuthPrompt(undefined);
                loadSavedKeys();
                setSocialRefreshKey((k) => k + 1);
                if (pendingIntent) {
                  setResumeIntentAfterAuth(true);
                } else {
                  handleSelectTab('social');
                }
              }}
              onToast={showActionToast}
              onEditListing={(target) => openEditModal(target)}
              onListingChanged={() => {
                void fetchFeed();
                setSocialRefreshKey((k) => k + 1);
              }}
              onOpenSavedItem={handleOpenSavedItem}
              onSavedChanged={() => loadSavedKeys()}
              onOpenSingles={() => handleSelectTab('singles')}
              onOpenChat={() => {
                setAuthModalOpen(false);
                setChatRecipientId(null);
                setChatOpen(true);
              }}
            />
          )}

          {sharedPostItem && (
            <SharedPostModal
              item={sharedPostItem}
              currentUserId={null}
              onClose={() => {
                setSharedPostItem(null);
                clearSharedItemUrl();
              }}
              onViewProfile={(uid) => {
                setSharedPostItem(null);
                setPublicProfileUserId(uid);
              }}
              onMessageAuthor={() => {
                setSharedPostItem(null);
                openAccountModal('profile', 'Sign in to message members directly on BLUEYAD.');
              }}
              onRequireAuth={() => {
                setSharedPostItem(null);
                openAccountModal('profile', 'Sign in to message members directly on BLUEYAD.');
              }}
            />
          )}

          {detailSelection && (
            <DetailModal
              selection={detailSelection}
              currentUserId={null}
              onViewAuthor={(uid) => {
                setDetailSelection(null);
                setPublicProfileUserId(uid);
              }}
              onClose={() => {
                setDetailSelection(null);
                clearSharedItemUrl();
              }}
              onEdit={() => {}}
            />
          )}

          {publicProfileUserId !== null && (
            <PublicProfileModal
              userId={publicProfileUserId}
              currentUserId={null}
              onOpenChat={() => {
                setPublicProfileUserId(null);
                openAccountModal('profile', 'Sign in to message members privately.');
              }}
              onRequireAuth={() => {
                setPublicProfileUserId(null);
                openAccountModal('profile', 'Sign in to follow members and message privately.');
              }}
              onClose={() => {
                setPublicProfileUserId(null);
                if (parseProfileUserIdFromPath(window.location.pathname) !== null) {
                  window.history.replaceState({}, '', '/');
                }
              }}
              onOpenListing={(sel) => {
                setPublicProfileUserId(null);
                setDetailSelection(sel);
              }}
            />
          )}
        </Suspense>

        {actionToast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-6 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-[#14213D] text-white border border-[#1877F2]/40 rounded-xl px-4 py-3 shadow-xl flex items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2 text-xs sm:text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 text-[#60A5FA] shrink-0" aria-hidden="true" />
              <span>{actionToast}</span>
            </span>
            <button
              type="button"
              onClick={() => setActionToast('')}
              aria-label="Dismiss notification"
              className="text-slate-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <LegalPageModal
          slug={legalSlug}
          siteName={siteTitle}
          onSelectSlug={(slug) => setLegalSlug(slug)}
          onClose={() => setLegalSlug(null)}
        />
      </>
    );
  }

  const userApprovalStatus =
    user.accountApprovalStatus ||
    (user.accountStatus === 'suspended'
      ? 'suspended'
      : user.accountStatus === 'rejected'
        ? 'rejected'
        : user.accountStatus === 'active'
          ? 'approved'
          : 'pending');

  const isAlreadyVerifiedMember = Boolean(user.emailVerified || user.isBlueVerified);
  const shouldGateAccount =
    userApprovalStatus === 'suspended' ||
    userApprovalStatus === 'rejected' ||
    (userApprovalStatus === 'pending' && !isAlreadyVerifiedMember);

  if (shouldGateAccount) {
    return (
      <>
        <AccountStatusGate
          onOpenSettings={() => openAccountModal('profile')}
          onOpenAdmin={isAdminSignedIn ? onOpenAdmin : undefined}
        />
        <Suspense fallback={null}>
          {authModalOpen && (
            <AuthProfileModal
              isOpen={authModalOpen}
              initialTab="profile"
              initialAuthMode="signin"
              siteName={siteTitle}
              siteLogo={meta.siteLogo ?? null}
              sponsorshipPlans={meta.sponsorshipPlans}
              paymentCapabilities={meta.paymentCapabilities}
              paymentInstructions={meta.paymentInstructions}
              onClose={() => {
                setAuthModalOpen(false);
                setAuthPrompt(undefined);
              }}
              onAuthSuccess={() => {
                setAuthModalOpen(false);
              }}
              onToast={showActionToast}
              onEditListing={() => {}}
              onListingChanged={() => {}}
              onOpenSavedItem={() => {}}
              onSavedChanged={() => {}}
              onOpenSingles={() => {}}
              onOpenChat={() => {}}
            />
          )}
        </Suspense>
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#14213D] flex flex-col">
      {/* Initial BLUEYAD Loading Splash */}
      {splashVisible && (
        <div
          aria-live="polite"
          aria-label={`Loading ${siteTitle}`}
          className={`fixed inset-0 z-50 flex items-center justify-center bg-[#14213D] text-white px-6 transition-opacity duration-200 ${
            splashExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="blueyad-splash-card w-full max-w-xs text-center space-y-4">
            <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full border-2 border-white/15 border-t-[#60A5FA] blueyad-loader-ring"
              />
              <div className="w-14 h-14 rounded-2xl bg-[#1877F2] border border-white/20 flex items-center justify-center shadow-lg overflow-hidden">
                {meta.siteLogo ? (
                  <img
                    src={meta.siteLogo}
                    alt={siteTitle}
                    className="w-full h-full object-contain p-1.5"
                  />
                ) : (
                  <Sparkles className="w-7 h-7 text-white" aria-hidden="true" />
                )}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#93C5FD]">
                {siteTagline}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {siteTitle}
              </h2>
            </div>

            <div className="mx-auto w-36 h-1 rounded-full bg-white/15 overflow-hidden">
              <div className="h-full w-1/2 rounded-full bg-[#60A5FA] blueyad-splash-bar" />
            </div>
          </div>
        </div>
      )}

      {/* Admin View-As-User Session Banner (driven strictly by verified server token claim) */}
      {user?.impersonatedBy && (
        <div
          role="status"
          aria-live="polite"
          className="sticky top-0 z-40 bg-[#14213D] text-white border-b border-white/15 px-4 py-2"
        >
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#60A5FA] shrink-0" aria-hidden="true" />
              <span className="truncate">
                Viewing as <strong className="font-bold">{user.fullName}</strong>{' '}
                <span className="text-white/75 hidden sm:inline">
                  ({user.email} · Admin: {user.impersonatedBy.adminName})
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void onReturnFromImpersonation();
              }}
              className="min-h-[32px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Return to Admin Panel
            </button>
          </div>
        </div>
      )}

      {/* Sticky Compact Top Navigation Bar */}
      <header className={`sticky ${user?.impersonatedBy ? 'top-12 sm:top-[49px]' : 'top-0'} z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#E5EAF1]`}>
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
          <button
            type="button"
            onClick={() => {
              handleSelectTab('social');
              setSearchQuery('');
              setLocationFilter({ country: 'All', province: 'All', city: 'All', suburb: '' });
            }}
            className="inline-flex items-center gap-2.5 font-display text-base sm:text-lg font-extrabold tracking-tight text-[#14213D] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2] rounded"
          >
            {meta.siteLogo ? (
              <img
                src={meta.siteLogo}
                alt={siteTitle}
                className="h-8 w-auto max-w-[120px] object-contain shrink-0 rounded"
              />
            ) : (
              <span className="w-8 h-8 rounded-lg bg-[#1877F2] text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                B
              </span>
            )}
            <span className="flex items-baseline gap-2">
              <span>{siteTitle}</span>
            </span>
          </button>

          {/* Desktop Main Navigation (EXACT ORDER: 1. Social, 2. Singles, 3. Jobs, 4. Houses) */}
          <nav className="hidden md:flex items-center gap-6 h-full" aria-label="Main navigation">
            <button
              type="button"
              onClick={() => handleSelectTab('social')}
              className={`h-full inline-flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'social'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Users className="w-4 h-4" aria-hidden="true" />
              {t('nav.social', 'Social')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('singles')}
              className={`h-full inline-flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'singles'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Heart className="w-4 h-4" aria-hidden="true" />
              {t('nav.singles', 'Singles')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('jobs')}
              className={`h-full inline-flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'jobs'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Briefcase className="w-4 h-4" aria-hidden="true" />
              {t('nav.jobs', 'Jobs')}
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('houses')}
              className={`h-full inline-flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'houses'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Home className="w-4 h-4" aria-hidden="true" />
              {t('nav.houses', 'Houses')}
            </button>
          </nav>

          {/* Language Switcher, Messages, Profile / Account Menu, Admin Switch & + POST */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <label className="hidden sm:inline-flex items-center gap-1 min-h-[38px] px-2 rounded-lg border border-[#E5EAF1] bg-[#F7F9FC] text-xs font-medium text-[#14213D]">
              <Languages className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-hidden="true" />
              <select
                value={language}
                onChange={(e) => setLanguage(normalizeLanguageCode(e.target.value))}
                aria-label="Interface language"
                className="bg-transparent text-xs font-semibold text-[#14213D] focus:outline-none cursor-pointer"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.code.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>

            {user && (
              <NotificationBell
                notifications={notifications}
                unreadCount={unreadCount}
                onMarkOneRead={markNotificationRead}
                onMarkAllRead={markNotificationsRead}
                onClearRead={clearReadNotifications}
                onOpenAll={() => openAccountModal('notifications')}
                onUploadPhotoClick={() => openAccountModal('profile')}
              />
            )}

            {user && (
              <button
                type="button"
                onClick={() => {
                  setChatRecipientId(null);
                  setChatOpen(true);
                }}
                aria-label={t('action.messages', 'Messages')}
                title={t('action.messages', 'Messages')}
                className="relative min-h-[40px] min-w-[40px] px-2 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#14213D] transition-colors shrink-0"
              >
                <MessageSquare className="w-[18px] h-[18px] text-[#14213D]" aria-hidden="true" />
                {chatUnreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-[#E41E3F] text-white text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums ring-2 ring-white">
                    {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                  </span>
                )}
              </button>
            )}

            {isAdminSignedIn && (
              <button
                type="button"
                onClick={onOpenAdmin}
                aria-label="Open Admin Dashboard"
                title="Open Admin Dashboard"
                className="min-h-[40px] px-2.5 sm:px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-[#14213D] hover:bg-[#1e2f54] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <ShieldCheck className="w-4 h-4 text-[#60A5FA] shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Admin Dashboard</span>
                <span className="sm:hidden">Admin</span>
              </button>
            )}

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-label={user ? 'Open account menu' : 'Account & Sign in'}
                className="relative min-h-[40px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#F7F9FC] text-xs sm:text-sm font-medium text-[#14213D] transition-colors whitespace-nowrap shrink-0"
              >
                {user?.avatar ? (
                  <img
                    src={resolveThumbUrl(user.avatar, 160) ?? user.avatar}
                    alt={formatDisplayName(user.fullName)}
                    decoding="async"
                    className="w-6 h-6 rounded-full object-contain bg-[#F7F9FC] shrink-0"
                  />
                ) : (
                  <UserIcon className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
                )}
                <span className="max-w-[125px] sm:max-w-[160px] truncate">
                  {user ? formatDisplayName(user.fullName) : 'Account'}
                </span>
                {unreadCount > 0 && (
                  <span
                    aria-label={`${unreadCount} unread notifications`}
                    className="w-2 h-2 rounded-full bg-[#E41E3F] shrink-0"
                  />
                )}
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E5EAF1] rounded-2xl shadow-lg py-2 z-50">
                  {user ? (
                    <>
                      <div className="px-4 py-2.5 border-b border-[#E5EAF1]">
                        <p className="text-sm font-bold text-[#14213D] truncate">{formatDisplayName(user.fullName)}</p>
                        <p className="text-xs text-[#64748B] truncate">{user.email}</p>
                        <div className="mt-2 flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#EAF3FF]">
                          <span className="text-[11px] font-semibold text-[#1455B8] inline-flex items-center gap-1">
                            <Wallet className="w-3.5 h-3.5" />
                            Wallet
                          </span>
                          <span className="text-xs font-bold text-[#1455B8] tabular-nums">
                            ${Number(user.walletBalanceUsd ?? 0).toFixed(2)} USD
                          </span>
                        </div>
                      </div>

                      <div className="py-1">
                        {isAdminSignedIn && (
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              onOpenAdmin();
                            }}
                            className="w-full min-h-[42px] px-4 text-left text-xs font-bold text-white bg-[#14213D] hover:bg-[#1e2f54] flex items-center gap-2.5 mb-1"
                          >
                            <ShieldCheck className="w-4 h-4 text-[#60A5FA] shrink-0" />
                            Admin Dashboard
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setProfileMenuOpen(false);
                            setDashboardOpen(true);
                          }}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-bold text-[#14213D] hover:bg-[#EAF3FF] flex items-center gap-2.5"
                        >
                          <LayoutDashboard className="w-4 h-4 text-[#1877F2]" />
                          My Dashboard
                        </button>
                        <button
                          type="button"
                          onClick={() => openAccountModal('profile')}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center gap-2.5"
                        >
                          <UserIcon className="w-4 h-4 text-[#1877F2]" />
                          Profile &amp; Account Settings
                        </button>
                        <button
                          type="button"
                          onClick={() => openAccountModal('profile', undefined, true)}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#1455B8] bg-[#EAF3FF]/60 hover:bg-[#EAF3FF] flex items-center gap-2.5"
                        >
                          <Wallet className="w-4 h-4 text-[#1877F2]" />
                          Top Up Wallet
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTab('market')}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center gap-2.5"
                        >
                          <ShoppingBag className="w-4 h-4 text-[#1877F2]" />
                          Marketplace
                        </button>
                        <button
                          type="button"
                          onClick={() => openAccountModal('listings')}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center gap-2.5"
                        >
                          <Layers className="w-4 h-4 text-[#1877F2]" />
                          My Ads &amp; Sponsorships
                        </button>
                        <button
                          type="button"
                          onClick={() => openAccountModal('saved')}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
                        >
                          <span className="flex items-center gap-2.5">
                            <Bookmark className="w-4 h-4 text-[#1877F2]" />
                            Saved Listings
                          </span>
                          {savedKeys.size > 0 && (
                            <span className="text-[11px] font-bold text-[#1877F2] tabular-nums">
                              {savedKeys.size}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openAccountModal('notifications')}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-between"
                        >
                          <span className="flex items-center gap-2.5">
                            <Bell className="w-4 h-4 text-[#1877F2]" />
                            Notifications
                          </span>
                          {unreadCount > 0 && (
                            <span className="text-[11px] font-bold text-[#1877F2] tabular-nums">
                              {unreadCount}
                            </span>
                          )}
                        </button>
                        {canPromptInstall && (
                          <button
                            type="button"
                            onClick={() => {
                              setProfileMenuOpen(false);
                              void promptInstall();
                            }}
                            className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#1455B8] bg-[#EAF3FF]/40 hover:bg-[#EAF3FF] flex items-center gap-2.5"
                          >
                            <Download className="w-4 h-4 text-[#1877F2]" />
                            Install BLUEYAD App
                          </button>
                        )}
                      </div>

                      <div className="pt-1 border-t border-[#E5EAF1]">
                        <button
                          type="button"
                          onClick={async () => {
                            setProfileMenuOpen(false);
                            await logout();
                          }}
                          className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2.5"
                        >
                          <LogOut className="w-4 h-4" />
                          Sign Out
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => openAccountModal('profile')}
                        className="w-full min-h-[42px] px-4 text-left text-xs font-bold text-[#1877F2] hover:bg-[#EAF3FF] flex items-center gap-2.5"
                      >
                        <UserIcon className="w-4 h-4" />
                        Sign In / Create Account
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectTab('market')}
                        className="w-full min-h-[40px] px-4 text-left text-xs font-semibold text-[#14213D] hover:bg-[#F7F9FC] flex items-center gap-2.5"
                      >
                        <ShoppingBag className="w-4 h-4 text-[#1877F2]" />
                        Browse Marketplace
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={openNewPostModal}
              className="min-h-[40px] px-3.5 sm:px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] active:scale-[0.99] text-white text-xs sm:text-sm font-bold tracking-wide transition-all whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
              POST
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12 space-y-5">
        {!online && (
          <div
            role="status"
            className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900"
          >
            <span className="inline-flex items-center gap-2 font-semibold">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
              Offline mode — showing cached content on your device.
            </span>
            {queuedCount > 0 && (
              <span className="text-[11px] font-bold text-amber-800 tabular-nums">
                {queuedCount} queued {queuedCount === 1 ? 'action' : 'actions'} waiting to sync
              </span>
            )}
          </div>
        )}


        {emailVerifyBanner && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
              emailVerifyBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="w-4 h-4 shrink-0" />
              <span>{emailVerifyBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setEmailVerifyBanner(null)}
              className="text-xs font-semibold hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {user.emailVerified === false && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950">
            <div className="flex items-center gap-2.5 min-w-0">
              <Mail className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>Verify Your Email:</strong> Confirm <strong>{user.email}</strong> to unlock posting, messaging, and marketplace actions.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={resendingEmailVerif}
                onClick={() => void handleResendVerificationEmail()}
                className="min-h-[34px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-60"
              >
                {resendingEmailVerif ? 'Sending...' : 'Resend Verification Email'}
              </button>
              <button
                type="button"
                onClick={() => setDashboardOpen(true)}
                className="min-h-[34px] px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-xs font-semibold"
              >
                Enter Code
              </button>
            </div>
          </div>
        )}

        {bannerMsg && (
          <div className="bg-[#EAF3FF] border border-[#CFE2FF] rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#14213D]">
            <span>{bannerMsg}</span>
            <button
              type="button"
              onClick={() => setBannerMsg('')}
              className="text-xs font-semibold text-[#1455B8] hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Visited Tab 1: Social Feed (kept mounted via hidden CSS for 0ms switching & scroll retention) */}
        <div className={activeTab === 'social' ? 'block' : 'hidden'}>
          <SocialFeed
            refreshTrigger={socialRefreshKey}
            savedKeys={savedKeys}
            onToggleSave={handleToggleSave}
            onOpenPublicProfile={(uid) => setPublicProfileUserId(uid)}
            onOpenChat={(uid) => {
              setChatRecipientId(uid);
              setChatOpen(true);
            }}
            onOpenDashboard={() => setDashboardOpen(true)}
            onNavigateTab={handleSelectTab}
            onOpenDetail={(sel) => setDetailSelection(sel)}
            onOpenPostModal={openNewPostModal}
            onSponsorItem={(item) => setSponsorTarget(item)}
            onOpenAuth={(section) => {
              if (section === 'ads') openAccountModal('listings');
              else if (section === 'saved') openAccountModal('saved');
              else if (section === 'notifications') openAccountModal('notifications');
              else if (section === 'wallet') openAccountModal('profile', undefined, true);
              else openAccountModal('profile');
            }}
          />
        </div>

        {/* Visited Tab 2: Singles (lazy-loaded on first visit & kept mounted thereafter) */}
        {visitedTabs.has('singles') && (
          <div className={activeTab === 'singles' ? 'block' : 'hidden'}>
            <Suspense
              fallback={
                <div className="bg-white border border-[#E5EAF1] rounded-2xl p-6 space-y-4 animate-pulse">
                  <div className="h-6 bg-slate-200 rounded w-1/3" />
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-64 bg-slate-100 rounded-xl" />
                    ))}
                  </div>
                </div>
              }
            >
              <SinglesSection
                key={singlesKey}
                datingPackages={meta.datingPackages ?? []}
                datingEnabled={meta.datingEnabled !== false}
                allowHivDisclosure={meta.datingAllowHivDisclosure !== false}
                paymentCapabilities={meta.paymentCapabilities}
                paymentInstructions={meta.paymentInstructions}
                onRequireAuth={() =>
                  openAccountModal('profile', 'Sign in or create an account to access the optional 18+ Singles section.')
                }
                onExitSingles={(reason) => {
                  handleSelectTab('social');
                  showActionToast(reason);
                }}
              />
            </Suspense>
          </div>
        )}

        {/* Visited Tabs 3 & 4 (+ Marketplace): Jobs, Houses & Market */}
        <div
          className={
            activeTab === 'jobs' || activeTab === 'houses' || activeTab === 'market'
              ? 'block space-y-5'
              : 'hidden'
          }
        >
            {/* Dedicated Jobs, Houses, or Marketplace View */}
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                {activeTab === 'market' && (
                  <button
                    type="button"
                    onClick={() => handleSelectTab('social')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1877F2] hover:underline mb-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Back to Social Feed
                  </button>
                )}
                <h1 className="text-xl sm:text-2xl font-bold text-[#14213D] tracking-tight">
                  {sectionHeading}
                </h1>
                <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                  Verified &amp; moderated listings · Direct WhatsApp contact
                </p>
              </div>
              <div className="flex items-center gap-2">
                {backgroundListingSync && (
                  <span className="text-[11px] font-semibold text-[#1455B8] bg-[#EAF3FF] px-2.5 py-1 rounded-md">
                    Updating...
                  </span>
                )}
                {!loading && (
                  <span className="text-xs font-medium text-[#64748B] tabular-nums">
                    {totalItems} {totalItems === 1 ? 'listing' : 'listings'}
                  </span>
                )}
              </div>
            </div>

            {/* Search & Location Filter Bar */}
            <section aria-label="Search and filters" className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-7 relative">
                  <Search
                    className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder={searchPlaceholder}
                    aria-label="Search listings"
                    className="w-full min-h-[44px] pl-10 pr-9 rounded-lg bg-white border border-[#E5EAF1] text-sm text-[#14213D] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setPage(1);
                      }}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#64748B] hover:text-[#14213D]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="sm:col-span-3">
                  <select
                    value={sortMode}
                    onChange={(e) => {
                      setSortMode(e.target.value as FeedSortMode);
                      setPage(1);
                    }}
                    aria-label="Sort listings"
                    className="w-full min-h-[44px] px-3 rounded-lg bg-white border border-[#E5EAF1] text-sm font-medium text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  >
                    <option value="recommended">{t('feed.sort_recommended', 'Recommended')}</option>
                    <option value="popular">{t('feed.sort_popular', 'Popular (Most Viewed)')}</option>
                    <option value="latest">{t('feed.sort_latest', 'Latest')}</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="button"
                    onClick={() =>
                      openAccountModal(
                        'listings',
                        user ? undefined : 'Sign in to view your submitted ads, approval status, and sponsorship options.'
                      )
                    }
                    className="w-full min-h-[44px] px-3 rounded-lg border bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Layers className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                    My Ads
                  </button>
                </div>
              </div>

              <LocationSelector
                mode="filter"
                compact
                includeSuburb={false}
                value={locationFilter}
                onChange={(next) => {
                  setLocationFilter(next);
                  setPage(1);
                }}
              />

              {/* Interactive Category Filter Row */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                {categoryOptions.map((cat) => {
                  const active = categoryFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setCategoryFilter(cat);
                        setPage(1);
                      }}
                      className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#1877F2] text-white border-[#1877F2]'
                          : 'bg-white text-[#64748B] border-[#E5EAF1] hover:text-[#14213D] hover:bg-[#EAF3FF]'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Error Banner */}
            {error && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-3">
                <p className="text-sm text-red-700">{error}</p>
                <button
                  type="button"
                  onClick={fetchFeed}
                  className="min-h-[38px] px-3 rounded-lg bg-white border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Feed Content */}
            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {[1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3 animate-pulse"
                  >
                    {activeTab !== 'jobs' && <div className="aspect-[4/3] bg-slate-100 rounded-lg" />}
                    <div className="h-5 bg-slate-100 rounded w-3/4" />
                    <div className="h-4 bg-slate-100 rounded w-1/2" />
                    <div className="h-10 bg-slate-100 rounded w-full" />
                  </div>
                ))}
              </div>
            ) : activeItemsCount === 0 ? (
              <div className="bg-white border border-[#E5EAF1] rounded-xl p-8 sm:p-12 text-center space-y-3">
                <p className="text-base font-semibold text-[#14213D]">No matching listings found</p>
                <p className="text-sm text-[#64748B] max-w-md mx-auto">
                  Try clearing your search or location filter, or submit a new post in this section.
                </p>
                <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                  {(searchQuery ||
                    locationFilter.country !== 'All' ||
                    locationFilter.city !== 'All' ||
                    categoryFilter !== 'All') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setLocationFilter({ country: 'All', province: 'All', city: 'All', suburb: '' });
                        setCategoryFilter('All');
                        setPage(1);
                      }}
                      className="min-h-[44px] px-4 rounded-lg border border-[#E5EAF1] hover:bg-[#F7F9FC] text-sm font-semibold text-[#14213D]"
                    >
                      Clear Filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openNewPostModal}
                    className="min-h-[44px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    POST NOW
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                  {activeTab === 'jobs' &&
                    jobs.map((job) => (
                      <JobCard
                        key={job.id}
                        job={job}
                        isOwner={Boolean(user && job.userId === user.id)}
                        isSaved={savedKeys.has(`job:${job.id}`)}
                        onToggleSave={() => handleToggleSave('job', job.id)}
                        onViewAuthor={(uid) => setPublicProfileUserId(uid)}
                        onApplyNotify={() => {
                          if (user) {
                            fetch(`/api/jobs/${job.id}/apply-notify`, {
                              method: 'POST',
                              headers: { ...authHeaders() },
                            }).catch(() => {});
                          }
                        }}
                        onSelect={() => setDetailSelection({ type: 'job', item: job })}
                        onEdit={() => openEditModal({ type: 'job', item: job })}
                        onDelete={() => handleDeleteListing('jobs', job.id)}
                      />
                    ))}

                  {activeTab === 'market' &&
                    marketItems.map((item) => (
                      <MarketCard
                        key={item.id}
                        item={item}
                        isOwner={Boolean(user && item.userId === user.id)}
                        isSaved={savedKeys.has(`market:${item.id}`)}
                        onToggleSave={() => handleToggleSave('market', item.id)}
                        onViewAuthor={(uid) => setPublicProfileUserId(uid)}
                        onSelect={() => setDetailSelection({ type: 'market', item })}
                        onEdit={() => openEditModal({ type: 'market', item })}
                        onDelete={() => handleDeleteListing('market', item.id)}
                      />
                    ))}

                  {activeTab === 'houses' &&
                    houses.map((house) => (
                      <HouseCard
                        key={house.id}
                        house={house}
                        isOwner={Boolean(user && house.userId === user.id)}
                        isSaved={savedKeys.has(`house:${house.id}`)}
                        onToggleSave={() => handleToggleSave('house', house.id)}
                        onViewAuthor={(uid) => setPublicProfileUserId(uid)}
                        onSelect={() => setDetailSelection({ type: 'house', item: house })}
                        onEdit={() => openEditModal({ type: 'house', item: house })}
                        onDelete={() => handleDeleteListing('houses', house.id)}
                      />
                    ))}
                </div>

                {totalPages > 1 && (
                  <div className="pt-2 flex items-center justify-center gap-3">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[40px] px-3.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      Previous
                    </button>
                    <span className="text-xs font-medium text-[#64748B] tabular-nums">
                      Page {page} of {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[40px] px-3.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </>
            )}
        </div>

        <footer className="pt-8 pb-6 border-t border-[#E5EAF1] flex flex-col sm:flex-row flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <span>
            <strong className="text-[#14213D]">{siteTitle}</strong> · {siteTagline}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <button
              type="button"
              onClick={() => setLegalSlug('terms')}
              className="hover:text-[#1877F2] transition-colors"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setLegalSlug('privacy')}
              className="hover:text-[#1877F2] transition-colors"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setLegalSlug('cookies')}
              className="hover:text-[#1877F2] transition-colors"
            >
              Cookies
            </button>
            <button
              type="button"
              onClick={() => setLegalSlug('guidelines')}
              className="hover:text-[#1877F2] transition-colors"
            >
              Guidelines
            </button>
            <WhatsAppFooterLink config={meta.supportWhatsapp} />
            <button
              type="button"
              onClick={() => handleSelectTab('market')}
              className="hover:text-[#1877F2] transition-colors"
            >
              Marketplace
            </button>
            <button
              type="button"
              onClick={onOpenAdmin}
              className="hover:text-[#1877F2] transition-colors"
            >
              Admin
            </button>
          </div>
        </footer>
      </main>
      <WhatsAppSupportButton config={meta.supportWhatsapp} />
      <LegalPageModal
        slug={legalSlug}
        siteName={siteTitle}
        onSelectSlug={(slug) => setLegalSlug(slug)}
        onClose={() => setLegalSlug(null)}
      />

      {/* Mobile Fixed Bottom Navigation (EXACT ORDER: 1. Social, 2. Singles, 3. Jobs, 4. Houses) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-[#E5EAF1] pb-safe"
      >
        <div className="grid grid-cols-4 h-full">
          <button
            type="button"
            onClick={() => handleSelectTab('social')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'social' ? 'text-[#1877F2]' : 'text-[#64748B] hover:text-[#14213D]'
            }`}
          >
            <Users className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-none">{t('nav.social', 'Social')}</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab('singles')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'singles' ? 'text-[#1877F2]' : 'text-[#64748B] hover:text-[#14213D]'
            }`}
          >
            <Heart className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-none">{t('nav.singles', 'Singles')}</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab('jobs')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'jobs' ? 'text-[#1877F2]' : 'text-[#64748B] hover:text-[#14213D]'
            }`}
          >
            <Briefcase className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-none">{t('nav.jobs', 'Jobs')}</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectTab('houses')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'houses' ? 'text-[#1877F2]' : 'text-[#64748B] hover:text-[#14213D]'
            }`}
          >
            <Home className="w-5 h-5" aria-hidden="true" />
            <span className="text-[11px] font-semibold leading-none">{t('nav.houses', 'Houses')}</span>
          </button>
        </div>
      </nav>

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {detailSelection && (
          <DetailModal
            selection={detailSelection}
            currentUserId={user?.id ?? null}
            isSaved={savedKeys.has(`${detailSelection.type}:${detailSelection.item.id}`)}
            onToggleSave={() => handleToggleSave(detailSelection.type, detailSelection.item.id)}
            onViewAuthor={(uid) => setPublicProfileUserId(uid)}
            onClose={() => {
              setDetailSelection(null);
              clearSharedItemUrl();
            }}
            onEdit={(sel) => openEditModal(sel)}
          />
        )}

        {sharedPostItem && (
          <SharedPostModal
            item={sharedPostItem}
            currentUserId={user?.id ?? null}
            onClose={() => {
              setSharedPostItem(null);
              clearSharedItemUrl();
            }}
            onViewProfile={(uid) => {
              setSharedPostItem(null);
              setPublicProfileUserId(uid);
            }}
            onMessageAuthor={(uid) => {
              setSharedPostItem(null);
              setChatRecipientId(uid);
              setChatOpen(true);
            }}
          />
        )}

        {publicProfileUserId !== null && (
          <PublicProfileModal
            userId={publicProfileUserId}
            currentUserId={user?.id ?? null}
            onOpenChat={(uid) => {
              setPublicProfileUserId(null);
              setChatRecipientId(uid);
              setChatOpen(true);
            }}
            onRequireAuth={() => {
              setPublicProfileUserId(null);
              openAccountModal('profile', 'Sign in to follow members and message privately.');
            }}
            onClose={() => {
              setPublicProfileUserId(null);
              if (parseProfileUserIdFromPath(window.location.pathname) !== null) {
                window.history.replaceState({}, '', '/');
              }
            }}
            onOpenListing={(sel) => setDetailSelection(sel)}
          />
        )}

        {dashboardOpen && (
          <UserDashboardModal
            isOpen={dashboardOpen}
            onClose={() => setDashboardOpen(false)}
            onToast={showActionToast}
            onOpenAuthModal={(tab, openTopup) => openAccountModal(tab, undefined, openTopup)}
            onNavigateTab={(tab) => handleSelectTab(tab)}
            onOpenNewPost={openNewPostModal}
            onEditListing={(target) => openEditModal(target)}
            onOpenListingDetail={(sel) => setDetailSelection(sel)}
            onOpenChat={() => {
              setChatRecipientId(null);
              setChatOpen(true);
            }}
            onDataChanged={() => {
              void fetchFeed();
              setSocialRefreshKey((k) => k + 1);
            }}
            paymentCapabilities={meta.paymentCapabilities}
            paymentInstructions={meta.paymentInstructions}
          />
        )}

        {sponsorTarget && (
          <SponsorPostModal
            item={sponsorTarget}
            plans={meta.sponsorshipPlans}
            paymentCapabilities={meta.paymentCapabilities}
            paymentInstructions={meta.paymentInstructions}
            onClose={() => setSponsorTarget(null)}
            onAddMoney={() => openAccountModal('profile', undefined, true)}
            onSuccess={(msg) => {
              showActionToast(msg);
              void fetchFeed();
              setSocialRefreshKey((k) => k + 1);
            }}
          />
        )}

        {chatOpen && (
          <ChatModal
            isOpen={chatOpen}
            initialRecipientId={chatRecipientId}
            onClose={() => setChatOpen(false)}
          />
        )}

        {postModalOpen && (
          <PostModal
            isOpen={postModalOpen}
            editTarget={editTarget}
            defaultTab={activeTab === 'singles' || activeTab === 'social' ? 'jobs' : activeTab}
            jobCategories={meta.categories.job}
            marketCategories={meta.categories.market}
            houseTypes={meta.categories.house}
            onClose={() => {
              setPostModalOpen(false);
              setEditTarget(null);
            }}
            onRequireAuth={() => {
              setResumePostAfterAuth(true);
              setPostModalOpen(false);
              openAccountModal('profile', 'Sign in or create an account to publish and manage your listing.');
            }}
            onSaved={(tab, message) => {
              handleSelectTab(tab);
              setCategoryFilter('All');
              setPage(1);
              setBannerMsg(message);
              showActionToast(message);
              void fetchFeed();
              setSocialRefreshKey((k) => k + 1);
            }}
          />
        )}

        {authModalOpen && (
          <AuthProfileModal
            isOpen={authModalOpen}
            initialTab={authInitialTab}
            initialAuthMode={authInitialMode}
            initialOpenTopup={authInitialOpenTopup}
            promptMessage={authPrompt}
            siteName={siteTitle}
            siteLogo={meta.siteLogo ?? null}
            sponsorshipPlans={meta.sponsorshipPlans}
            paymentCapabilities={meta.paymentCapabilities}
            paymentInstructions={meta.paymentInstructions}
            onClose={() => {
              setAuthModalOpen(false);
              setAuthInitialOpenTopup(false);
              setAuthPrompt(undefined);
              setResumePostAfterAuth(false);
            }}
            onAuthSuccess={() => {
              if (resumePostAfterAuth) {
                setResumePostAfterAuth(false);
                setAuthModalOpen(false);
                setPostModalOpen(true);
              } else if (pendingIntent) {
                setAuthModalOpen(false);
                loadSavedKeys();
                setSocialRefreshKey((k) => k + 1);
                setResumeIntentAfterAuth(true);
              } else {
                // Redirect to Social Feed after Sign In / Registration
                handleSelectTab('social');
                setSocialRefreshKey((k) => k + 1);
                loadSavedKeys();
              }
            }}
            onToast={showActionToast}
            onEditListing={(target) => openEditModal(target)}
            onListingChanged={() => {
              void fetchFeed();
              setSocialRefreshKey((k) => k + 1);
            }}
            onOpenSavedItem={handleOpenSavedItem}
            onSavedChanged={() => loadSavedKeys()}
            onOpenSingles={() => handleSelectTab('singles')}
            onOpenChat={() => {
              setAuthModalOpen(false);
              setChatRecipientId(null);
              setChatOpen(true);
            }}
          />
        )}
      </Suspense>

      {/* Non-blocking Smart Completion Toast */}
      {actionToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-6 right-4 left-4 sm:left-auto sm:max-w-md z-50 bg-[#14213D] text-white border border-[#1877F2]/40 rounded-xl px-4 py-3 shadow-xl flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 text-xs sm:text-sm font-medium">
            <CheckCircle2 className="w-4 h-4 text-[#60A5FA] shrink-0" aria-hidden="true" />
            <span>{actionToast}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionToast('')}
            aria-label="Dismiss notification"
            className="text-slate-300 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

function AppShell() {
  const { user, authMethod, getFirebaseIdToken, startImpersonationSession, logout } = useAuth();
  const [isAdminRoute, setIsAdminRoute] = useState(() => {
    const path = window.location.pathname.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    return path === '/admin' || path.startsWith('/admin/') || Boolean(params.get('adminResetToken'));
  });
  // Held strictly in React memory across Front Site <-> Admin Dashboard switching
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [currentAdmin, setCurrentAdmin] = useState<AdminAccount | null>(null);
  const [adminViaFirebase, setAdminViaFirebase] = useState(false);
  const preserveAdminRef = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      setIsAdminRoute(
        path === '/admin' || path.startsWith('/admin/') || Boolean(params.get('adminResetToken'))
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Automatically unlock Admin Dashboard switcher when a verified Google user's email matches an active admin account
  useEffect(() => {
    let cancelled = false;
    if (authMethod === 'firebase' && user) {
      if (adminToken && currentAdmin) return;
      getFirebaseIdToken().then(async (idToken) => {
        if (!idToken || cancelled) return;
        try {
          const res = await fetch('/api/admin/firebase-login', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (!res.ok || cancelled) return;
          const data = await res.json();
          if (!cancelled && data.token && data.admin) {
            setAdminToken(data.token);
            setCurrentAdmin(data.admin);
            setAdminViaFirebase(true);
          }
        } catch {
          // Non-admin user; ignore silently
        }
      });
    } else if (!user && adminViaFirebase && !preserveAdminRef.current && !isAdminRoute) {
      setAdminToken(null);
      setCurrentAdmin(null);
      setAdminViaFirebase(false);
    }
    return () => {
      cancelled = true;
    };
  }, [authMethod, user, adminToken, currentAdmin, adminViaFirebase, isAdminRoute, getFirebaseIdToken]);

  const navigateToAdmin = () => {
    window.history.pushState({}, '', '/admin');
    setIsAdminRoute(true);
  };

  const navigateToPublic = () => {
    window.history.pushState({}, '', '/');
    setIsAdminRoute(false);
  };

  const handleAdminAuthenticated = (token: string, admin: AdminAccount, viaFirebase = false) => {
    setAdminToken(token);
    setCurrentAdmin(admin);
    setAdminViaFirebase(viaFirebase);
  };

  const handleAdminSignOut = () => {
    preserveAdminRef.current = false;
    setAdminToken(null);
    setCurrentAdmin(null);
    setAdminViaFirebase(false);
  };

  const handleImpersonateUser = async (token: string, _targetUser: UserProfile) => {
    preserveAdminRef.current = true;
    try {
      await startImpersonationSession(token);
      navigateToPublic();
    } catch (err) {
      preserveAdminRef.current = false;
      throw err;
    }
  };

  const handleReturnFromImpersonation = async () => {
    preserveAdminRef.current = true;
    navigateToAdmin();
    await logout();
  };

  if (isAdminRoute) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center p-6 text-sm font-semibold text-[#14213D]">
            Loading BLUEYAD Admin Dashboard...
          </div>
        }
      >
        <AdminDashboard
          adminToken={adminToken}
          currentAdmin={currentAdmin}
          onAdminAuthenticated={handleAdminAuthenticated}
          onAdminSignOut={handleAdminSignOut}
          onExitAdmin={navigateToPublic}
          onImpersonateUser={handleImpersonateUser}
        />
      </Suspense>
    );
  }

  return (
    <MainApp
      isAdminSignedIn={Boolean(adminToken && currentAdmin)}
      onOpenAdmin={navigateToAdmin}
      onReturnFromImpersonation={handleReturnFromImpersonation}
    />
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
