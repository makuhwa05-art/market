import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bookmark,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  Home,
  Languages,
  Layers,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthProfileModal, type AccountModalTab } from './components/AuthProfileModal';
import { ChatModal } from './components/ChatModal';
import { DetailModal, type DetailSelection } from './components/DetailModal';
import { HouseCard, JobCard, MarketCard } from './components/ListingCards';
import { LocationSelector, type LocationValue } from './components/LocationSelector';
import { PostModal, type EditTarget } from './components/PostModal';
import { PublicProfileModal } from './components/PublicProfileModal';
import { SinglesSection } from './components/SinglesSection';
import { SocialFeed } from './components/SocialFeed';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguageCode,
} from './i18n/translations';
import {
  DEFAULT_JOB_CATEGORIES,
  DEFAULT_MARKET_CATEGORIES,
  HOUSE_TYPES,
} from './types';
import type {
  AdminAccount,
  FeedSortMode,
  HouseListing,
  JobListing,
  MarketListing,
  PlatformMeta,
  SavedListingItem,
  TabType,
} from './types';

function MainApp({
  onOpenAdmin,
  isAdminSignedIn,
}: {
  onOpenAdmin: () => void;
  isAdminSignedIn: boolean;
}) {
  const {
    user,
    unreadCount,
    chatUnreadCount,
    language,
    setLanguage,
    t,
    authHeaders,
    logout,
  } = useAuth();
  const [activeTab, setActiveTab] = useState<TabType>('social');
  const [socialRefreshKey, setSocialRefreshKey] = useState(0);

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
    paymentInstructions: 'Pay via Paynow Zimbabwe, PayPal, EcoCash, InnBucks, or Bank Transfer.',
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
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);

  // Profile / Account Dropdown Menu
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  // Modal state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<AccountModalTab>('profile');
  const [authInitialOpenTopup, setAuthInitialOpenTopup] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<string | undefined>(undefined);
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [detailSelection, setDetailSelection] = useState<DetailSelection | null>(null);
  const [resumePostAfterAuth, setResumePostAfterAuth] = useState(false);
  const [publicProfileUserId, setPublicProfileUserId] = useState<number | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatRecipientId, setChatRecipientId] = useState<number | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());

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
    try {
      const res = await fetch('/api/meta');
      if (!res.ok) return;
      const data = await res.json();
      setMeta({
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
      });
    } catch {
      // keep fallback categories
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

  // Auto-open Account modal into Password Recovery when arriving via ?resetToken= link
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('resetToken')) {
      setAuthInitialTab('profile');
      setAuthInitialOpenTopup(false);
      setAuthModalOpen(true);
    }
  }, []);

  useEffect(() => {
    const minTimer = window.setTimeout(() => setSplashMinElapsed(true), 550);
    const maxTimer = window.setTimeout(() => setMetaLoaded(true), 2400);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  const splashExiting = metaLoaded && splashMinElapsed;

  useEffect(() => {
    if (!splashExiting) return;
    const hideTimer = window.setTimeout(() => setSplashVisible(false), 320);
    return () => window.clearTimeout(hideTimer);
  }, [splashExiting]);

  // Sync dynamic Site Title & Favicon whenever branding updates
  useEffect(() => {
    const brandName = meta.siteName || 'BLUEYAD';
    const tagline = meta.siteTagline || 'CONNECT. DISCOVER. GROW.';
    document.title = `${brandName} — ${tagline}`;
    if (meta.siteFavicon) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = meta.siteFavicon;
    }
  }, [meta.siteName, meta.siteTagline, meta.siteFavicon]);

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
    setActiveTab(tab);
    setCategoryFilter('All');
    setPage(1);
    setProfileMenuOpen(false);
  };

  const fetchFeed = useCallback(async () => {
    if (activeTab === 'singles' || activeTab === 'social') return;
    setLoading(true);
    setError('');
    try {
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

      const endpoint =
        activeTab === 'jobs'
          ? '/api/jobs'
          : activeTab === 'market'
            ? '/api/market'
            : '/api/houses';

      const res = await fetch(`${endpoint}?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not load listings.');
        return;
      }

      if (activeTab === 'jobs') {
        setJobs(data.items ?? []);
      } else if (activeTab === 'market') {
        setMarketItems(data.items ?? []);
      } else {
        setHouses(data.items ?? []);
      }
      setTotalItems(Number(data.total ?? 0));
      setTotalPages(Math.max(1, Number(data.totalPages ?? 1)));
    } catch {
      setError('Unable to reach server. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [activeTab, searchQuery, locationFilter, sortMode, categoryFilter, page]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchFeed();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchFeed]);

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
    openTopup = false
  ) => {
    setProfileMenuOpen(false);
    setAuthInitialTab(tab);
    setAuthInitialOpenTopup(openTopup);
    setAuthPrompt(prompt);
    setAuthModalOpen(true);
  };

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
      setSavedKeys((prev) => {
        const next = new Set(prev);
        if (wasSaved) next.add(key);
        else next.delete(key);
        return next;
      });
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

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#14213D] flex flex-col">
      {/* Initial BLUEYAD Loading Splash */}
      {splashVisible && (
        <div
          aria-live="polite"
          aria-label={`Loading ${siteTitle}`}
          className={`fixed inset-0 z-50 flex items-center justify-center bg-[#14213D] text-white px-6 transition-opacity duration-300 ${
            splashExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="blueyad-splash-card w-full max-w-sm text-center space-y-5">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-[#1877F2] border border-white/20 flex items-center justify-center shadow-lg blueyad-emblem-beat overflow-hidden">
              {meta.siteLogo ? (
                <img
                  src={meta.siteLogo}
                  alt={siteTitle}
                  className="w-full h-full object-contain p-1.5"
                />
              ) : (
                <Sparkles className="w-8 h-8 text-white" aria-hidden="true" />
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#93C5FD]">
                {siteTagline}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {siteTitle}
              </h2>
              <p className="text-xs sm:text-sm text-slate-300">{siteDescription}</p>
            </div>

            <div className="mx-auto w-48 h-1.5 rounded-full bg-white/15 overflow-hidden">
              <div className="h-full w-1/2 rounded-full bg-[#1877F2] blueyad-splash-bar" />
            </div>
          </div>
        </div>
      )}

      {/* Sticky Compact Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#E5EAF1]">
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
              <span className="hidden xl:inline text-[10px] font-bold uppercase tracking-widest text-[#1877F2]">
                {siteTagline}
              </span>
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
              <button
                type="button"
                onClick={() => {
                  setChatRecipientId(null);
                  setChatOpen(true);
                }}
                aria-label={t('action.messages', 'Messages')}
                title={t('action.messages', 'Messages')}
                className="relative min-h-[40px] min-w-[40px] px-2 inline-flex items-center justify-center rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-[#14213D] transition-colors shrink-0"
              >
                <MessageSquare className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                {chatUnreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#1877F2] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {chatUnreadCount}
                  </span>
                )}
              </button>
            )}

            {isAdminSignedIn && (
              <button
                type="button"
                onClick={onOpenAdmin}
                aria-label="Switch to Admin Dashboard"
                title="Switch to Admin Dashboard"
                className="min-h-[40px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#14213D] hover:bg-[#1e2f54] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Dashboard</span>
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
                    src={user.avatar}
                    alt={user.fullName}
                    className="w-6 h-6 rounded-full object-contain bg-[#F7F9FC] shrink-0"
                  />
                ) : (
                  <UserIcon className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
                )}
                <span className="max-w-[90px] truncate">
                  {user ? user.fullName.split(' ')[0] : 'Account'}
                </span>
                {unreadCount > 0 && (
                  <span
                    aria-label={`${unreadCount} unread notifications`}
                    className="w-2 h-2 rounded-full bg-[#1877F2] shrink-0"
                  />
                )}
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E5EAF1] rounded-2xl shadow-lg py-2 z-50">
                  {user ? (
                    <>
                      <div className="px-4 py-2.5 border-b border-[#E5EAF1]">
                        <p className="text-sm font-bold text-[#14213D] truncate">{user.fullName}</p>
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
        {!welcomeDismissed && (
          <section
            aria-label="Welcome message"
            className="bg-white border border-[#E5EAF1] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#1877F2] text-white flex items-center justify-center shrink-0 overflow-hidden">
                {meta.siteLogo ? (
                  <img
                    src={meta.siteLogo}
                    alt={siteTitle}
                    className="w-full h-full object-contain p-1"
                  />
                ) : (
                  <Sparkles className="w-5 h-5" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#14213D]">
                    {user
                      ? `Welcome back, ${user.fullName.split(' ')[0]} — ${siteTitle}`
                      : `Welcome to ${siteTitle}`}
                  </h2>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#1877F2]">
                    {siteTagline}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
                  {user ? (
                    <>
                      {siteDescription} Discover Social updates, Singles, Jobs, Houses &amp;
                      Marketplace from one unified account.
                    </>
                  ) : (
                    `${siteDescription} Connect with people, discover jobs, browse rentals, and meet genuine singles.`
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!user ? (
                <button
                  type="button"
                  onClick={() => openAccountModal('profile')}
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Sign In / Join
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openAccountModal('profile', undefined, true)}
                  className="min-h-[40px] px-3 rounded-lg border border-[#E5EAF1] hover:bg-[#F7F9FC] text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Wallet className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                  Wallet: ${Number(user.walletBalanceUsd ?? 0).toFixed(2)}
                </button>
              )}
              <button
                type="button"
                onClick={() => setWelcomeDismissed(true)}
                aria-label="Dismiss welcome message"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC] shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </section>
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

        {activeTab === 'social' ? (
          <SocialFeed
            refreshTrigger={socialRefreshKey}
            savedKeys={savedKeys}
            onToggleSave={handleToggleSave}
            onOpenPublicProfile={(uid) => setPublicProfileUserId(uid)}
            onOpenChat={(uid) => {
              setChatRecipientId(uid);
              setChatOpen(true);
            }}
            onNavigateTab={handleSelectTab}
            onOpenDetail={(sel) => setDetailSelection(sel)}
            onOpenPostModal={openNewPostModal}
            onOpenAuth={(section) => {
              if (section === 'ads') openAccountModal('listings');
              else if (section === 'saved') openAccountModal('saved');
              else if (section === 'notifications') openAccountModal('notifications');
              else if (section === 'wallet') openAccountModal('profile', undefined, true);
              else openAccountModal('profile');
            }}
          />
        ) : activeTab === 'singles' ? (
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
          />
        ) : (
          <>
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
              {!loading && (
                <span className="text-xs font-medium text-[#64748B] tabular-nums">
                  {totalItems} {totalItems === 1 ? 'listing' : 'listings'}
                </span>
              )}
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
          </>
        )}

        <footer className="pt-8 pb-4 border-t border-[#E5EAF1] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>
            <strong className="text-[#14213D]">{siteTitle}</strong> · {siteTagline}
          </span>
          <div className="flex items-center gap-4">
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

      {/* Modals */}
      <DetailModal
        selection={detailSelection}
        currentUserId={user?.id ?? null}
        isSaved={
          detailSelection
            ? savedKeys.has(`${detailSelection.type}:${detailSelection.item.id}`)
            : false
        }
        onToggleSave={
          detailSelection
            ? () => handleToggleSave(detailSelection.type, detailSelection.item.id)
            : undefined
        }
        onViewAuthor={(uid) => setPublicProfileUserId(uid)}
        onClose={() => setDetailSelection(null)}
        onEdit={(sel) => openEditModal(sel)}
      />

      <PublicProfileModal
        userId={publicProfileUserId}
        currentUserId={user?.id ?? null}
        onOpenChat={(uid) => {
          setPublicProfileUserId(null);
          setChatRecipientId(uid);
          setChatOpen(true);
        }}
        onClose={() => setPublicProfileUserId(null)}
        onOpenListing={(sel) => setDetailSelection(sel)}
      />

      <ChatModal
        isOpen={chatOpen}
        initialRecipientId={chatRecipientId}
        onClose={() => setChatOpen(false)}
      />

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
          setActiveTab(tab);
          setCategoryFilter('All');
          setPage(1);
          setBannerMsg(message);
          fetchFeed();
          setSocialRefreshKey((k) => k + 1);
        }}
      />

      <AuthProfileModal
        isOpen={authModalOpen}
        initialTab={authInitialTab}
        initialOpenTopup={authInitialOpenTopup}
        promptMessage={authPrompt}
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
          } else {
            // Redirect to Social Feed after Sign In / Registration
            setActiveTab('social');
            setSocialRefreshKey((k) => k + 1);
            loadSavedKeys();
          }
        }}
        onEditListing={(target) => openEditModal(target)}
        onListingChanged={() => {
          fetchFeed();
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
    </div>
  );
}

function AppShell() {
  const { user, authMethod, getFirebaseIdToken } = useAuth();
  const [isAdminRoute, setIsAdminRoute] = useState(
    () => window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/')
  );
  // Held strictly in React memory across Front Site <-> Admin Dashboard switching
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [currentAdmin, setCurrentAdmin] = useState<AdminAccount | null>(null);
  const [adminViaFirebase, setAdminViaFirebase] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(
        window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/')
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
    } else if (!user && adminViaFirebase) {
      setAdminToken(null);
      setCurrentAdmin(null);
      setAdminViaFirebase(false);
    }
    return () => {
      cancelled = true;
    };
  }, [authMethod, user, adminToken, currentAdmin, adminViaFirebase, getFirebaseIdToken]);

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
    setAdminToken(null);
    setCurrentAdmin(null);
    setAdminViaFirebase(false);
  };

  if (isAdminRoute) {
    return (
      <AdminDashboard
        adminToken={adminToken}
        currentAdmin={currentAdmin}
        onAdminAuthenticated={handleAdminAuthenticated}
        onAdminSignOut={handleAdminSignOut}
        onExitAdmin={navigateToPublic}
      />
    );
  }

  return (
    <MainApp
      isAdminSignedIn={Boolean(adminToken && currentAdmin)}
      onOpenAdmin={navigateToAdmin}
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
