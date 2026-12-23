import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BedDouble,
  Briefcase,
  Building2,
  Heart,
  Home,
  Lock,
  MapPin,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  UserRound,
  X,
} from 'lucide-react';
import { useRealtimeEvent } from '../hooks/useRealtimeAndPWA';
import type { LegalPageSlug, SupportWhatsappConfig, TabType } from '../types';
import { resolveThumbUrl } from '../utils/assetResolver';
import { WhatsAppFooterLink, WhatsAppSupportButton } from './WhatsAppSupportButton';

export interface WelcomeIntent {
  type: 'tab' | 'singles_profile' | 'house_detail' | 'job_detail' | 'product_detail' | 'post';
  tab: TabType;
  id?: number;
  label?: string;
}

interface WelcomeSingle {
  id: number;
  firstName: string;
  age: number;
  gender: 'male' | 'female';
  city: string;
  suburb: string;
  province: string;
  country: string;
  photo: string;
  intention: string;
  isVerified: true;
}

interface WelcomeHouse {
  id: number;
  title: string;
  propertyType: string;
  price: number;
  bedrooms: number;
  suburb: string;
  city: string;
  province: string;
  country: string;
  description: string;
  facilities: string[];
  photos: string[];
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

interface WelcomeJob {
  id: number;
  title: string;
  employer: string;
  category: string;
  employmentType: string;
  salary: string | null;
  location: string;
  province: string;
  country: string;
  description: string;
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

interface WelcomeProduct {
  id: number;
  title: string;
  price: number;
  currency: string;
  category: string;
  location: string;
  province: string;
  country: string;
  description: string;
  photos: string[];
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

interface WelcomePageProps {
  siteName: string;
  siteTagline: string;
  siteDescription: string;
  siteLogo: string | null;
  onSignIn: (intent?: WelcomeIntent) => void;
  onSignUp: (intent?: WelcomeIntent) => void;
  onRequireAuth: (intent: WelcomeIntent, message: string) => void;
  onOpenAdmin?: () => void;
  isAdminSignedIn?: boolean;
  supportWhatsapp?: SupportWhatsappConfig;
  onOpenLegal?: (slug: LegalPageSlug) => void;
}

function formatMoney(amount: number, currency = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
    }).format(safe);
  } catch {
    return `$${safe.toFixed(safe % 1 === 0 ? 0 : 2)}`;
  }
}

function formatIntention(val: string): string {
  if (val === 'marriage') return 'Marriage';
  if (val === 'serious_relationship') return 'Serious Relationship';
  return 'Dating';
}

function SafeMediaFrame({
  src,
  alt,
  fallbackIcon,
  aspectClass = 'aspect-[4/3]',
}: {
  src: string | null | undefined;
  alt: string;
  fallbackIcon: React.ReactNode;
  aspectClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  const resolved = src ? resolveThumbUrl(src, 480) ?? src : '';

  if (!resolved || failed) {
    return (
      <div
        className={`${aspectClass} w-full bg-[#F1F5F9] flex items-center justify-center text-[#94A3B8]`}
      >
        {fallbackIcon}
      </div>
    );
  }

  return (
    <div
      className={`${aspectClass} w-full bg-[#F1F5F9] flex items-center justify-center overflow-hidden`}
    >
      <img
        src={resolved}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
}

function CardSkeleton({ count = 4, aspect = 'aspect-[4/3]' }: { count?: number; aspect?: string }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="bg-white border border-[#E5EAF1] rounded-2xl overflow-hidden animate-pulse"
        >
          <div className={`${aspect} w-full bg-slate-200/70`} />
          <div className="p-3.5 space-y-2">
            <div className="h-4 w-2/3 bg-slate-200 rounded" />
            <div className="h-3 w-1/2 bg-slate-200/80 rounded" />
            <div className="h-3 w-4/5 bg-slate-100 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function WelcomePage({
  siteName,
  siteTagline,
  siteDescription: _siteDescription,
  siteLogo,
  onSignIn,
  onSignUp,
  onRequireAuth,
  onOpenAdmin,
  isAdminSignedIn,
  supportWhatsapp,
  onOpenLegal,
}: WelcomePageProps) {
  const [previewFor, setPreviewFor] = useState<'male' | 'female'>('male');
  const [singles, setSingles] = useState<WelcomeSingle[]>([]);
  const [verifiedHouses, setVerifiedHouses] = useState<WelcomeHouse[]>([]);
  const [rentHouses, setRentHouses] = useState<WelcomeHouse[]>([]);
  const [availableLocations, setAvailableLocations] = useState<string[]>([]);
  const [jobs, setJobs] = useState<WelcomeJob[]>([]);
  const [products, setProducts] = useState<WelcomeProduct[]>([]);

  const [primaryLoading, setPrimaryLoading] = useState(true);
  const [secondaryLoading, setSecondaryLoading] = useState(true);
  const [rentFiltering, setRentFiltering] = useState(false);

  // Rent & To Let filter state
  const [rentLocation, setRentLocation] = useState('');
  const [rentMinPrice, setRentMinPrice] = useState('');
  const [rentMaxPrice, setRentMaxPrice] = useState('');

  const rentLocationRef = useRef(rentLocation);
  const rentMinRef = useRef(rentMinPrice);
  const rentMaxRef = useRef(rentMaxPrice);
  rentLocationRef.current = rentLocation;
  rentMinRef.current = rentMinPrice;
  rentMaxRef.current = rentMaxPrice;

  const isEditingFilterRef = useRef(false);

  const loadPrimary = useCallback(async (viewerGender: 'male' | 'female', silent = false) => {
    if (!silent) setPrimaryLoading(true);
    try {
      const res = await fetch(
        `/api/public/welcome?section=primary&previewFor=${encodeURIComponent(viewerGender)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      setSingles(Array.isArray(data.verifiedSingles) ? data.verifiedSingles : []);
      setVerifiedHouses(Array.isArray(data.verifiedHouses) ? data.verifiedHouses : []);
    } catch {
      // silent failure preserves previous displayed content
    } finally {
      if (!silent) setPrimaryLoading(false);
    }
  }, []);

  const loadSecondary = useCallback(
    async (
      filters?: { location?: string; minPrice?: string; maxPrice?: string },
      silent = false
    ) => {
      if (!silent) setSecondaryLoading(true);
      try {
        const params = new URLSearchParams({ section: 'secondary' });
        const loc = (filters?.location ?? rentLocationRef.current).trim();
        const minP = (filters?.minPrice ?? rentMinRef.current).trim();
        const maxP = (filters?.maxPrice ?? rentMaxRef.current).trim();
        if (loc) params.set('rentLocation', loc);
        if (minP) params.set('rentMinPrice', minP);
        if (maxP) params.set('rentMaxPrice', maxP);

        const res = await fetch(`/api/public/welcome?${params.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        setRentHouses(Array.isArray(data.rentHouses) ? data.rentHouses : []);
        if (Array.isArray(data.availableRentLocations)) {
          setAvailableLocations(data.availableRentLocations);
        }
        setJobs(Array.isArray(data.jobs) ? data.jobs : []);
        setProducts(Array.isArray(data.products) ? data.products : []);
      } catch {
        // preserve existing items
      } finally {
        if (!silent) setSecondaryLoading(false);
      }
    },
    []
  );

  const loadRentOnly = useCallback(async (loc: string, minP: string, maxP: string) => {
    setRentFiltering(true);
    try {
      const params = new URLSearchParams({ section: 'rent_houses' });
      if (loc.trim()) params.set('rentLocation', loc.trim());
      if (minP.trim()) params.set('rentMinPrice', minP.trim());
      if (maxP.trim()) params.set('rentMaxPrice', maxP.trim());

      const res = await fetch(`/api/public/welcome?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setRentHouses(Array.isArray(data.rentHouses) ? data.rentHouses : []);
      if (Array.isArray(data.availableRentLocations)) {
        setAvailableLocations(data.availableRentLocations);
      }
    } catch {
      // silent
    } finally {
      setRentFiltering(false);
    }
  }, []);

  // Progressive initial loading: load Verified Singles & Verified Houses first
  useEffect(() => {
    void loadPrimary(previewFor);
  }, [previewFor, loadPrimary]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSecondary();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [loadSecondary]);

  // Debounced live filter for Rent & To Let
  const filterMountedRef = useRef(false);
  useEffect(() => {
    if (!filterMountedRef.current) {
      filterMountedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void loadRentOnly(rentLocation, rentMinPrice, rentMaxPrice);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [rentLocation, rentMinPrice, rentMaxPrice, loadRentOnly]);

  // Intelligent background sync (SSE + visibility + online + gentle interval, preserving scroll)
  useRealtimeEvent(['listing:moderated', 'post:created', 'post:deleted'], () => {
    if (isEditingFilterRef.current) return;
    void loadPrimary(previewFor, true);
    void loadSecondary(undefined, true);
  });

  useEffect(() => {
    const revalidate = () => {
      if (document.hidden || isEditingFilterRef.current || !navigator.onLine) return;
      void loadPrimary(previewFor, true);
      void loadSecondary(undefined, true);
    };
    const interval = window.setInterval(revalidate, 60_000);
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('online', revalidate);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('online', revalidate);
    };
  }, [previewFor, loadPrimary, loadSecondary]);

  const clearRentFilters = () => {
    setRentLocation('');
    setRentMinPrice('');
    setRentMaxPrice('');
  };

  const hasRentFilters = Boolean(rentLocation.trim() || rentMinPrice.trim() || rentMaxPrice.trim());

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#14213D] flex flex-col overflow-x-clip">
      {/* Sticky Welcome Header with Dynamic Logo + Visible SIGN IN & SIGN UP */}
      <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-[#E5EAF1]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="inline-flex items-center gap-2.5 font-display text-base sm:text-lg font-extrabold tracking-tight text-[#14213D] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2] rounded"
          >
            {siteLogo ? (
              <img
                src={siteLogo}
                alt={siteName}
                className="h-8 w-auto max-w-[130px] object-contain shrink-0 rounded"
              />
            ) : (
              <span className="w-8 h-8 rounded-lg bg-[#1877F2] text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                {(siteName || 'B').slice(0, 1).toUpperCase()}
              </span>
            )}
            <span>{siteName}</span>
          </button>

          <nav
            aria-label="Explore sections"
            className="hidden lg:flex items-center gap-5 text-sm font-semibold text-[#64748B]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('welcome-singles')}
              className="hover:text-[#1877F2] whitespace-nowrap transition-colors"
            >
              Singles
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('welcome-verified-houses')}
              className="hover:text-[#1877F2] whitespace-nowrap transition-colors"
            >
              Verified Houses
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('welcome-rent-houses')}
              className="hover:text-[#1877F2] whitespace-nowrap transition-colors"
            >
              Rent &amp; To Let
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('welcome-jobs')}
              className="hover:text-[#1877F2] whitespace-nowrap transition-colors"
            >
              Jobs
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('welcome-products')}
              className="hover:text-[#1877F2] whitespace-nowrap transition-colors"
            >
              Products
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSignIn()}
              className="min-h-[40px] px-3 sm:px-4 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#EAF3FF] hover:border-[#1877F2] text-[#14213D] text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors"
            >
              SIGN IN
            </button>
            <button
              type="button"
              onClick={() => onSignUp()}
              className="min-h-[40px] px-3.5 sm:px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors"
            >
              SIGN UP
            </button>
          </div>
        </div>
      </header>

      {/* Compact Welcome Header Band */}
      <section className="bg-white border-b border-[#E5EAF1]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#1877F2]">
              {siteTagline}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D] leading-tight">
              {siteName}
            </h1>
          </div>

          <nav
            aria-label="Browse sections"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full"
          >
            {[
              { id: 'welcome-singles', label: 'Verified Singles' },
              { id: 'welcome-verified-houses', label: 'Houses' },
              { id: 'welcome-jobs', label: 'Jobs' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="min-h-[40px] px-4 rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] hover:bg-[#EAF3FF] hover:border-[#1877F2] text-xs sm:text-sm font-bold text-[#14213D] whitespace-nowrap shrink-0 transition-colors"
              >
                {item.label}
              </button>
            ))}
          </nav>
        </div>
      </section>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-10 sm:space-y-12">
        {/* ===================================================================== */}
        {/* 1. FIRST SECTION – VERIFIED SINGLES                                   */}
        {/* ===================================================================== */}
        <section id="welcome-singles" className="scroll-mt-20 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1877F2]">
                <Heart className="w-4 h-4" aria-hidden="true" />
                Verified Singles · 18+
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D]">
                Verified Singles
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Approved, active, and verified profiles. Private phone numbers and WhatsApp contacts
                remain hidden.
              </p>
            </div>

            {/* Strict Opposite-Gender Preview Toggle */}
            <div
              role="group"
              aria-label="Opposite-gender preview filter"
              className="inline-flex p-1 rounded-xl bg-white border border-[#E5EAF1] shrink-0 self-start sm:self-auto"
            >
              <button
                type="button"
                onClick={() => setPreviewFor('male')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                  previewFor === 'male'
                    ? 'bg-[#1877F2] text-white'
                    : 'text-[#64748B] hover:text-[#14213D]'
                }`}
              >
                Men viewing Ladies
              </button>
              <button
                type="button"
                onClick={() => setPreviewFor('female')}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                  previewFor === 'female'
                    ? 'bg-[#1877F2] text-white'
                    : 'text-[#64748B] hover:text-[#14213D]'
                }`}
              >
                Ladies viewing Men
              </button>
            </div>
          </div>

          {primaryLoading ? (
            <CardSkeleton count={4} aspect="aspect-[3/4]" />
          ) : singles.length === 0 ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-3">
              <Heart className="w-8 h-8 text-[#94A3B8] mx-auto" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#14213D]">
                No verified {previewFor === 'male' ? 'ladies' : 'men'} profiles are publicly listed right now.
              </p>
              <button
                type="button"
                onClick={() =>
                  onSignUp({ type: 'tab', tab: 'singles', label: 'Verified Singles' })
                }
                className="min-h-[40px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold"
              >
                Join Singles
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {singles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      {
                        type: 'singles_profile',
                        tab: 'singles',
                        id: profile.id,
                        label: `${profile.firstName}, ${profile.age}`,
                      },
                      'Sign in or create an account to view this verified Singles profile and manage access.'
                    )
                  }
                  className="group text-left bg-white border border-[#E5EAF1] hover:border-[#1877F2] rounded-2xl overflow-hidden transition-colors flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                >
                  <div className="relative">
                    <SafeMediaFrame
                      src={profile.photo}
                      alt={`${profile.firstName}, ${profile.age}`}
                      aspectClass="aspect-[3/4]"
                      fallbackIcon={<UserRound className="w-10 h-10" aria-hidden="true" />}
                    />
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1877F2] text-white text-[10px] font-extrabold tracking-wide shadow-xs">
                      <BadgeCheck className="w-3 h-3" aria-hidden="true" />
                      VERIFIED
                    </span>
                  </div>

                  <div className="p-3.5 space-y-1.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors truncate tabular-nums">
                        {profile.firstName}, {profile.age}
                      </h3>
                      <p className="text-xs font-medium text-[#64748B]">
                        {profile.gender === 'female' ? 'Woman' : 'Man'} ·{' '}
                        {formatIntention(profile.intention)}
                      </p>
                      <p className="text-xs text-[#64748B] flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {profile.suburb ? `${profile.suburb}, ` : ''}
                          {profile.city}
                        </span>
                      </p>
                    </div>

                    <span className="pt-2 border-t border-[#F1F5F9] inline-flex items-center gap-1 text-[11px] font-bold text-[#1455B8]">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Sign in to view profile
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ===================================================================== */}
        {/* 2. SECOND SECTION – VERIFIED HOUSES                                   */}
        {/* ===================================================================== */}
        <section id="welcome-verified-houses" className="scroll-mt-20 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1877F2]">
                <Home className="w-4 h-4" aria-hidden="true" />
                Approved &amp; Verified Properties
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D]">
                Verified Houses
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Only active, approved listings posted by verified BLUEYAD owners display the
                VERIFIED badge.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onRequireAuth(
                  { type: 'tab', tab: 'houses', label: 'Houses' },
                  'Sign in or create an account to browse full house details and contact verified owners.'
                )
              }
              className="min-h-[40px] px-4 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-xs font-bold text-[#14213D] inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
            >
              View All Houses
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {primaryLoading ? (
            <CardSkeleton count={3} aspect="aspect-[4/3]" />
          ) : verifiedHouses.length === 0 ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center">
              <Building2 className="w-8 h-8 text-[#94A3B8] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#14213D]">
                No verified houses are currently available.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {verifiedHouses.map((house) => (
                <button
                  key={house.id}
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      {
                        type: 'house_detail',
                        tab: 'houses',
                        id: house.id,
                        label: house.title,
                      },
                      'Sign in or create an account to view full property details and contact the owner.'
                    )
                  }
                  className="group text-left bg-white border border-[#E5EAF1] hover:border-[#1877F2] rounded-2xl overflow-hidden transition-colors flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                >
                  <div className="relative">
                    <SafeMediaFrame
                      src={house.photos[0]}
                      alt={house.title}
                      aspectClass="aspect-[4/3]"
                      fallbackIcon={<Home className="w-10 h-10" aria-hidden="true" />}
                    />
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1877F2] text-white text-[10px] font-extrabold tracking-wide shadow-xs">
                      <BadgeCheck className="w-3 h-3" aria-hidden="true" />
                      VERIFIED
                    </span>
                  </div>

                  <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-lg font-extrabold text-[#1455B8] tabular-nums">
                          {formatMoney(house.price, 'USD')}
                          <span className="text-xs font-medium text-[#64748B]">/mo</span>
                        </span>
                        <span className="text-[11px] font-semibold text-[#64748B] truncate">
                          {house.propertyType}
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors line-clamp-2">
                        {house.title}
                      </h3>
                      <p className="text-xs text-[#64748B] flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {house.suburb ? `${house.suburb}, ` : ''}
                          {house.city}
                        </span>
                        <span aria-hidden="true">·</span>
                        <BedDouble className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="tabular-nums">{house.bedrooms} bed</span>
                      </p>
                    </div>

                    <p className="pt-2 border-t border-[#F1F5F9] text-[11px] font-bold text-[#1455B8] inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Sign in for owner contact
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ===================================================================== */}
        {/* 3. THIRD SECTION – HOUSES FOR RENT AND TO LET                         */}
        {/* ===================================================================== */}
        <section id="welcome-rent-houses" className="scroll-mt-20 space-y-5">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1877F2]">
              <Building2 className="w-4 h-4" aria-hidden="true" />
              Browse Rentals &amp; Rooms
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D]">
              Houses for Rent and To Let
            </h2>
            <p className="text-xs sm:text-sm text-[#64748B]">
              Filter available houses, cottages, apartments, and rooms by location and monthly price.
            </p>
          </div>

          {/* Location & Price Filters */}
          <div className="bg-white border border-[#E5EAF1] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div>
              <label
                htmlFor="welcome-rent-location"
                className="block text-[11px] font-bold text-[#14213D] mb-1"
              >
                Location
              </label>
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="welcome-rent-location"
                  type="text"
                  list="welcome-rent-cities"
                  value={rentLocation}
                  onFocus={() => {
                    isEditingFilterRef.current = true;
                  }}
                  onBlur={() => {
                    isEditingFilterRef.current = false;
                  }}
                  onChange={(e) => setRentLocation(e.target.value)}
                  placeholder="City or suburb..."
                  className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-[#CBD5E1] bg-[#F7F9FC] focus:bg-white focus:border-[#1877F2] focus:outline-none text-xs sm:text-sm text-[#14213D]"
                />
                <datalist id="welcome-rent-cities">
                  {availableLocations.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              </div>
            </div>

            <div>
              <label
                htmlFor="welcome-rent-min"
                className="block text-[11px] font-bold text-[#14213D] mb-1"
              >
                Min Price (USD)
              </label>
              <input
                id="welcome-rent-min"
                type="number"
                min="0"
                step="10"
                value={rentMinPrice}
                onFocus={() => {
                  isEditingFilterRef.current = true;
                }}
                onBlur={() => {
                  isEditingFilterRef.current = false;
                }}
                onChange={(e) => setRentMinPrice(e.target.value)}
                placeholder="e.g. 80"
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#CBD5E1] bg-[#F7F9FC] focus:bg-white focus:border-[#1877F2] focus:outline-none text-xs sm:text-sm text-[#14213D] tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="welcome-rent-max"
                className="block text-[11px] font-bold text-[#14213D] mb-1"
              >
                Max Price (USD)
              </label>
              <input
                id="welcome-rent-max"
                type="number"
                min="0"
                step="10"
                value={rentMaxPrice}
                onFocus={() => {
                  isEditingFilterRef.current = true;
                }}
                onBlur={() => {
                  isEditingFilterRef.current = false;
                }}
                onChange={(e) => setRentMaxPrice(e.target.value)}
                placeholder="e.g. 500"
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#CBD5E1] bg-[#F7F9FC] focus:bg-white focus:border-[#1877F2] focus:outline-none text-xs sm:text-sm text-[#14213D] tabular-nums"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-[#64748B] flex items-center gap-1.5 min-h-[42px]">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#1877F2]" aria-hidden="true" />
                <span className="tabular-nums font-medium">
                  {rentFiltering
                    ? 'Updating...'
                    : `${rentHouses.length} ${rentHouses.length === 1 ? 'listing' : 'listings'}`}
                </span>
              </div>
              {hasRentFilters && (
                <button
                  type="button"
                  onClick={clearRentFilters}
                  className="min-h-[42px] px-3 rounded-xl border border-[#E5EAF1] hover:bg-slate-100 text-xs font-semibold text-[#14213D] inline-flex items-center gap-1 shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Clear
                </button>
              )}
            </div>
          </div>

          {secondaryLoading ? (
            <CardSkeleton count={3} aspect="aspect-[4/3]" />
          ) : rentHouses.length === 0 ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-[#14213D]">
                No rentals match your current filters.
              </p>
              {hasRentFilters && (
                <button
                  type="button"
                  onClick={clearRentFilters}
                  className="min-h-[40px] px-4 rounded-xl bg-[#EAF3FF] hover:bg-[#DCEBFF] text-[#1455B8] text-xs font-bold"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {rentHouses.map((house) => (
                <button
                  key={house.id}
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      {
                        type: 'house_detail',
                        tab: 'houses',
                        id: house.id,
                        label: house.title,
                      },
                      'Sign in or create an account to view full rental details and message the landlord.'
                    )
                  }
                  className="group text-left bg-white border border-[#E5EAF1] hover:border-[#1877F2] rounded-2xl overflow-hidden transition-colors flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                >
                  <div className="relative">
                    <SafeMediaFrame
                      src={house.photos[0]}
                      alt={house.title}
                      aspectClass="aspect-[4/3]"
                      fallbackIcon={<Home className="w-10 h-10" aria-hidden="true" />}
                    />
                    {house.isVerified && (
                      <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1877F2] text-white text-[10px] font-extrabold tracking-wide shadow-xs">
                        <BadgeCheck className="w-3 h-3" aria-hidden="true" />
                        VERIFIED
                      </span>
                    )}
                  </div>
                  <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-base sm:text-lg font-extrabold text-[#1455B8] tabular-nums">
                          {formatMoney(house.price, 'USD')}
                          <span className="text-xs font-medium text-[#64748B]">/mo</span>
                        </span>
                        <span className="text-[11px] font-semibold text-[#64748B]">
                          {house.propertyType} · {house.bedrooms} bed
                        </span>
                      </div>
                      <h3 className="text-sm sm:text-base font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors line-clamp-1">
                        {house.title}
                      </h3>
                      <p className="text-xs text-[#64748B] flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {house.suburb ? `${house.suburb}, ` : ''}
                          {house.city}
                        </span>
                      </p>
                      <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed">
                        {house.description}
                      </p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ===================================================================== */}
        {/* 4. FOURTH SECTION – JOBS                                              */}
        {/* ===================================================================== */}
        <section id="welcome-jobs" className="scroll-mt-20 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1877F2]">
                <Briefcase className="w-4 h-4" aria-hidden="true" />
                Active Opportunities
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D]">
                Jobs
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Current approved job openings from local employers and advertisers.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onRequireAuth(
                  { type: 'tab', tab: 'jobs', label: 'Jobs' },
                  'Sign in or create an account to apply for jobs and view advertiser contact details.'
                )
              }
              className="min-h-[40px] px-4 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-xs font-bold text-[#14213D] inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
            >
              Browse All Jobs
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {secondaryLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[0, 1, 2].map((k) => (
                <div
                  key={k}
                  className="bg-white border border-[#E5EAF1] rounded-2xl p-4 space-y-3 animate-pulse"
                >
                  <div className="h-3 w-1/3 bg-slate-200 rounded" />
                  <div className="h-5 w-3/4 bg-slate-200 rounded" />
                  <div className="h-3 w-1/2 bg-slate-100 rounded" />
                  <div className="h-10 w-full bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : jobs.length === 0 ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center">
              <Briefcase className="w-8 h-8 text-[#94A3B8] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#14213D]">
                No open jobs are currently listed.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {jobs.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      {
                        type: 'job_detail',
                        tab: 'jobs',
                        id: job.id,
                        label: job.title,
                      },
                      'Sign in or create an account to see full job requirements and contact the employer.'
                    )
                  }
                  className="group text-left bg-white border border-[#E5EAF1] hover:border-[#1877F2] rounded-2xl p-5 transition-colors flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                      <span className="text-[#1455B8] uppercase tracking-wide truncate">
                        {job.category}
                      </span>
                      <span className="text-[#64748B] shrink-0">{job.employmentType}</span>
                    </div>
                    <h3 className="text-base font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors line-clamp-2">
                      {job.title}
                    </h3>
                    <p className="text-xs font-semibold text-[#334155] flex items-center gap-1.5 flex-wrap">
                      <span>{job.employer}</span>
                      {job.isVerified && (
                        <BadgeCheck
                          className="w-3.5 h-3.5 text-[#1877F2] shrink-0"
                          aria-label="Verified advertiser"
                        />
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-normal text-[#64748B]">{job.location}</span>
                    </p>
                    <p className="text-xs text-[#64748B] line-clamp-3 leading-relaxed">
                      {job.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#F1F5F9] flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#14213D] truncate">
                      {job.salary || 'Negotiable'}
                    </span>
                    <span className="font-bold text-[#1455B8] inline-flex items-center gap-1 shrink-0">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Sign in to apply
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ===================================================================== */}
        {/* 5. FIFTH SECTION – PRODUCTS (MARKETPLACE)                             */}
        {/* ===================================================================== */}
        <section id="welcome-products" className="scroll-mt-20 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1877F2]">
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                Marketplace
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#14213D]">
                Products
              </h2>
              <p className="text-xs sm:text-sm text-[#64748B]">
                Explore available products locally. Private seller contacts stay protected until you
                sign in.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onRequireAuth(
                  { type: 'tab', tab: 'market', label: 'Marketplace' },
                  'Sign in or create an account to view seller contact details and message sellers.'
                )
              }
              className="min-h-[40px] px-4 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-xs font-bold text-[#14213D] inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
            >
              View Marketplace
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {secondaryLoading ? (
            <CardSkeleton count={3} aspect="aspect-[4/3]" />
          ) : products.length === 0 ? (
            <div className="bg-white border border-[#E5EAF1] rounded-2xl p-8 text-center">
              <ShoppingBag className="w-8 h-8 text-[#94A3B8] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#14213D]">
                No marketplace products are currently listed.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {products.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() =>
                    onRequireAuth(
                      {
                        type: 'product_detail',
                        tab: 'market',
                        id: product.id,
                        label: product.title,
                      },
                      'Sign in or create an account to view product details and contact the seller.'
                    )
                  }
                  className="group text-left bg-white border border-[#E5EAF1] hover:border-[#1877F2] rounded-2xl overflow-hidden transition-colors flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1877F2]"
                >
                  <div className="relative">
                    <SafeMediaFrame
                      src={product.photos[0]}
                      alt={product.title}
                      aspectClass="aspect-[4/3]"
                      fallbackIcon={<ShoppingBag className="w-10 h-10" aria-hidden="true" />}
                    />
                    {product.isVerified && (
                      <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#1877F2] text-white text-[10px] font-extrabold tracking-wide shadow-xs">
                        <BadgeCheck className="w-3 h-3" aria-hidden="true" />
                        VERIFIED
                      </span>
                    )}
                  </div>
                  <div className="p-4 space-y-1.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <span className="text-base sm:text-lg font-extrabold text-[#1455B8] tabular-nums">
                        {formatMoney(product.price, product.currency)}
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-[#14213D] group-hover:text-[#1877F2] transition-colors line-clamp-2">
                        {product.title}
                      </h3>
                      <p className="text-xs text-[#64748B] flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-hidden="true" />
                        <span className="truncate">{product.location}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{product.category}</span>
                      </p>
                    </div>

                    <span className="pt-2 border-t border-[#F1F5F9] inline-flex items-center gap-1 text-[11px] font-bold text-[#1455B8]">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Sign in for seller details
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Closing Call to Action */}
        <section className="bg-[#14213D] text-white rounded-3xl p-6 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
              Ready to join {siteName}?
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Create your account to post on the Social feed, connect with verified Singles, apply
              for Jobs, list Houses, and trade on the Marketplace.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onSignUp()}
              className="min-h-[44px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-bold whitespace-nowrap transition-colors"
            >
              SIGN UP FREE
            </button>
            <button
              type="button"
              onClick={() => onSignIn()}
              className="min-h-[44px] px-5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm font-bold whitespace-nowrap transition-colors"
            >
              SIGN IN
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E5EAF1] bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#64748B]">
          <div className="flex items-center gap-2">
            {siteLogo && (
              <img src={siteLogo} alt={siteName} className="h-6 w-auto max-w-[90px] object-contain" />
            )}
            <span className="font-bold text-[#14213D]">{siteName}</span>
            <span aria-hidden="true">·</span>
            <span>{siteTagline}</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            {onOpenLegal && (
              <>
                <button type="button" onClick={() => onOpenLegal('terms')} className="hover:text-[#1877F2] transition-colors">
                  Terms
                </button>
                <button type="button" onClick={() => onOpenLegal('privacy')} className="hover:text-[#1877F2] transition-colors">
                  Privacy
                </button>
                <button type="button" onClick={() => onOpenLegal('cookies')} className="hover:text-[#1877F2] transition-colors">
                  Cookies
                </button>
                <button type="button" onClick={() => onOpenLegal('guidelines')} className="hover:text-[#1877F2] transition-colors">
                  Guidelines
                </button>
              </>
            )}
            <WhatsAppFooterLink config={supportWhatsapp} />
            {onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="font-semibold text-[#64748B] hover:text-[#1877F2] transition-colors"
              >
                {isAdminSignedIn ? 'Admin Dashboard' : 'Admin'}
              </button>
            )}
            <p>&copy; {new Date().getFullYear()} {siteName}. All rights reserved.</p>
          </div>
        </div>
      </footer>
      <WhatsAppSupportButton config={supportWhatsapp} />
    </div>
  );
}
