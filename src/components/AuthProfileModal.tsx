import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Bell,
  Bookmark,
  Briefcase,
  Camera,
  Check,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Heart,
  Home,
  KeyRound,
  Languages,
  Layers,
  Link2,
  LogOut,
  Megaphone,
  MessageSquare,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  User as UserIcon,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { sendFirebasePasswordResetEmail } from '../lib/firebase';
import { buildProfilePath, formatDisplayName } from '../utils/displayName';
import { evaluatePasswordStrength } from '../utils/passwordStrength';
import { useOnlineStatus, usePWAInstall } from '../hooks/useRealtimeAndPWA';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguageCode,
  type SupportedLanguageCode,
} from '../i18n/translations';
import type {
  HouseListing,
  JobListing,
  MarketListing,
  PaymentCapabilities,
  SavedListingItem,
  SponsoredCampaignItem,
  SponsorshipPayment,
  SponsorshipPlan,
  UserQuotaStatus,
  WalletTopupItem,
  WalletTopupMethod,
} from '../types';
import { compressImageFile } from '../utils/imageCompression';
import {
  clearBlueyadDeviceCache,
  getDeviceCacheStats,
  type DeviceCacheStats,
} from '../utils/localCache';
import {
  formatShortDate,
  formatTimeAgo,
  formatZimbabwePhoneDisplay,
  isValidWhatsAppPhone,
  normalizeInternationalPhone,
} from '../utils/whatsapp';
import { EmailVerificationCard } from './EmailVerificationCard';
import { LocationSelector, type LocationValue } from './LocationSelector';
import { PaymentCheckoutModal } from './PaymentCheckoutModal';
import { PayPalSmartCheckout } from './PayPalSmartCheckout';
import { VerificationStatusPanel } from './VerificationStatusPanel';
import type { EditTarget } from './PostModal';

export type AccountModalTab = 'profile' | 'listings' | 'saved' | 'notifications';
type AuthMode = 'signin' | 'signup' | 'recovery';
type OnboardingStep = 'details' | 'photo' | 'verify' | null;

interface AuthProfileModalProps {
  isOpen: boolean;
  initialTab?: AccountModalTab;
  initialAuthMode?: 'signin' | 'signup';
  initialOpenTopup?: boolean;
  promptMessage?: string;
  siteName?: string;
  siteLogo?: string | null;
  sponsorshipPlans: SponsorshipPlan[];
  paymentCapabilities?: PaymentCapabilities;
  paymentInstructions: string;
  onClose: () => void;
  onAuthSuccess?: () => void;
  onToast?: (message: string) => void;
  onEditListing?: (target: EditTarget) => void;
  onListingChanged?: () => void;
  onOpenSingles?: () => void;
  onOpenSavedItem?: (saved: SavedListingItem) => void;
  onSavedChanged?: () => void;
  onOpenChat?: () => void;
}

const APPROVAL_LABELS: Record<string, { label: string; className: string }> = {
  approved: { label: 'Approved', className: 'text-[#1455B8] bg-[#EAF3FF] border-[#C5DCFD]' },
  pending: { label: 'Pending Approval', className: 'text-amber-800 bg-amber-50 border-amber-200' },
  rejected: { label: 'Rejected', className: 'text-red-700 bg-red-50 border-red-200' },
  correction_requested: {
    label: 'Corrections Requested',
    className: 'text-amber-900 bg-amber-100 border-amber-300',
  },
};

function OnboardingStepper({ current }: { current: Exclude<OnboardingStep, null> }) {
  const steps: Array<{ id: Exclude<OnboardingStep, null>; num: number; label: string }> = [
    { id: 'details', num: 1, label: 'Details' },
    { id: 'photo', num: 2, label: 'Profile Photo' },
    { id: 'verify', num: 3, label: 'Verification' },
  ];
  const currentIdx = steps.findIndex((s) => s.id === current);

  return (
    <div className="grid grid-cols-3 gap-2 pb-1" aria-label="Account setup steps">
      {steps.map((step, idx) => {
        const done = idx < currentIdx;
        const active = idx === currentIdx;
        return (
          <div
            key={step.id}
            className={`px-2.5 py-2 rounded-lg border text-xs flex items-center gap-2 ${
              active
                ? 'border-[#1877F2] bg-[#EAF3FF] text-[#14213D] font-semibold'
                : done
                  ? 'border-[#C5DCFD] bg-[#EAF3FF]/50 text-[#1455B8] font-medium'
                  : 'border-[#E5EAF1] bg-[#F7F9FC] text-[#64748B]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center shrink-0 ${
                active
                  ? 'bg-[#1877F2] text-white'
                  : done
                    ? 'bg-[#1455B8] text-white'
                    : 'bg-slate-200 text-slate-600'
              }`}
            >
              {done ? <Check className="w-3 h-3" aria-hidden="true" /> : step.num}
            </span>
            <span className="truncate">{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export function AuthProfileModal({
  isOpen,
  initialTab = 'profile',
  initialAuthMode = 'signin',
  initialOpenTopup = false,
  promptMessage,
  siteName = 'BLUEYAD',
  siteLogo = null,
  sponsorshipPlans,
  paymentCapabilities,
  paymentInstructions,
  onClose,
  onAuthSuccess,
  onToast,
  onEditListing,
  onListingChanged,
  onOpenSingles,
  onOpenSavedItem,
  onSavedChanged,
  onOpenChat,
}: AuthProfileModalProps) {
  const {
    user,
    notifications,
    walletTransactions,
    unreadCount,
    language,
    setLanguage,
    t,
    detectedLocation,
    refreshDetectedLocation,
    signInWithGoogle,
    registerAccount,
    signInWithCredentials,
    updateCredentialToken,
    authMethod,
    refreshProfile,
    updateUser,
    markNotificationsRead,
    markNotificationRead,
    clearReadNotifications,
    logout,
    authHeaders,
  } = useAuth();

  const [tab, setTab] = useState<AccountModalTab>(initialTab);
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>(null);
  const [signingIn, setSigningIn] = useState(false);

  // Sign In fields
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Password Recovery fields
  const [recoveryStep, setRecoveryStep] = useState<'request' | 'reset'>('request');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
  const [showRecoveryPw, setShowRecoveryPw] = useState(false);
  const [recoveryEmailNotConfigured, setRecoveryEmailNotConfigured] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [firebaseResetBusy, setFirebaseResetBusy] = useState(false);

  // Authenticated Change / Set Password fields
  const [pwCardOpen, setPwCardOpen] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmNewPasswordInput, setConfirmNewPasswordInput] = useState('');
  const [showChangePw, setShowChangePw] = useState(false);
  const [changePwBusy, setChangePwBusy] = useState(false);
  const [changePwError, setChangePwError] = useState('');
  const [changePwSuccess, setChangePwSuccess] = useState('');

  // Sign Up / Profile fields
  const [firstName, setFirstName] = useState('');
  const [surname, setSurname] = useState('');
  const [fullName, setFullName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirmPassword, setSignupConfirmPassword] = useState('');
  const [showSignupPw, setShowSignupPw] = useState(false);
  const [showSignupConfirmPw, setShowSignupConfirmPw] = useState(false);
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [country, setCountry] = useState('Zimbabwe');
  const [province, setProvince] = useState('Harare Province');
  const [city, setCity] = useState('Harare');
  const [suburb, setSuburb] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguageCode>('en');
  const [autoTranslateChat, setAutoTranslateChat] = useState(true);
  const [detectingLoc, setDetectingLoc] = useState(false);
  const [quotaStatus, setQuotaStatus] = useState<UserQuotaStatus | null>(null);
  const [bio, setBio] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [datingOptIn, setDatingOptIn] = useState<'unset' | 'yes' | 'no'>('unset');
  const [avatarInfo, setAvatarInfo] = useState('');
  const [copiedProfileLink, setCopiedProfileLink] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingReq, setVerifyingReq] = useState(false);

  // Self-Service Wallet Top-Up state
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupAmount, setTopupAmount] = useState('10');
  const [topupMethod, setTopupMethod] = useState<WalletTopupMethod>('paynow');
  const [topupNote, setTopupNote] = useState('');
  const [topupSubmitting, setTopupSubmitting] = useState(false);
  const [topupsHistory, setTopupsHistory] = useState<WalletTopupItem[]>([]);
  const [topupGatewayRedirect, setTopupGatewayRedirect] = useState<{
    checkoutUrl: string;
    merchantReference: string;
    gateway: string;
  } | null>(null);
  const [verifyingTopup, setVerifyingTopup] = useState(false);

  // Saved Listings state
  const [savedItems, setSavedItems] = useState<SavedListingItem[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);

  // My listings & sponsorship state
  const [listingsLoading, setListingsLoading] = useState(false);
  const [myJobs, setMyJobs] = useState<JobListing[]>([]);
  const [myMarket, setMyMarket] = useState<MarketListing[]>([]);
  const [myHouses, setMyHouses] = useState<HouseListing[]>([]);
  const [myPayments, setMyPayments] = useState<SponsorshipPayment[]>([]);
  const [mySponsoredStats, setMySponsoredStats] = useState<{
    campaigns: SponsoredCampaignItem[];
    sponsoredListings: Array<{
      key: string;
      title: string;
      type: string;
      views: number;
      until: string | null;
      impressionsCount: number;
      clicksCount: number;
    }>;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // Sponsorship request drawer
  const [sponsorTarget, setSponsorTarget] = useState<{
    listingType: 'job' | 'market' | 'house';
    listingId: number;
    title: string;
  } | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(sponsorshipPlans[0]?.id ?? 0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Device Cache & PWA Install state
  const { queuedCount } = useOnlineStatus();
  const { canPromptInstall, isInstalled, canShowIosGuide, promptInstall } = usePWAInstall();
  const [cacheStats, setCacheStats] = useState<DeviceCacheStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  const refreshCacheStats = useCallback(async () => {
    const stats = await getDeviceCacheStats();
    setCacheStats(stats);
  }, []);

  useEffect(() => {
    if (isOpen && tab === 'profile') {
      void refreshCacheStats();
    }
  }, [isOpen, tab, refreshCacheStats, queuedCount]);

  const loadWalletTopups = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch('/api/wallet/topups', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok) {
        setTopupsHistory(data.topups ?? []);
      }
    } catch {
      // silent
    }
  }, [user, authHeaders]);

  const loadSavedListings = useCallback(async () => {
    if (!user) return;
    setSavedLoading(true);
    try {
      const res = await fetch('/api/saved', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok) {
        setSavedItems(data.items ?? []);
      }
    } catch {
      setError('Could not load saved listings.');
    } finally {
      setSavedLoading(false);
    }
  }, [user, authHeaders]);

  useEffect(() => {
    if (!isOpen) {
      setOnboardingStep(null);
      return;
    }
    setTab(initialTab);
    setError('');
    setSuccessMsg('');
    setAvatarInfo('');
    setSponsorTarget(null);
    setCheckoutOpen(false);
    setConfirmDelete(null);
    setTopupOpen(Boolean(initialOpenTopup));
    setTopupGatewayRedirect(null);
    if (sponsorshipPlans.length > 0 && !selectedPlanId) {
      setSelectedPlanId(sponsorshipPlans[0].id);
    }
    if (!user) {
      const params = new URLSearchParams(window.location.search);
      const urlResetToken = params.get('resetToken')?.trim() || '';
      if (urlResetToken) {
        setAuthMode('recovery');
        setRecoveryStep('reset');
        setRecoveryToken(urlResetToken);
      } else {
        setAuthMode(initialAuthMode);
        setRecoveryStep('request');
        setRecoveryToken('');
      }
      setLoginIdentifier('');
      setLoginPassword('');
      setRecoveryEmail('');
      setRecoveryNewPassword('');
      setRecoveryConfirmPassword('');
      setRecoveryEmailNotConfigured(false);
      setSignupEmail('');
      setSignupPassword('');
      setFirstName('');
      setSurname('');
      setFullName('');
      setPhone('');
      setWhatsapp('');
      setCountry(detectedLocation?.detectedCountry || 'Zimbabwe');
      setProvince(detectedLocation?.suggestedProvince || 'Harare Province');
      setCity(detectedLocation?.suggestedCity || 'Harare');
      setSuburb(detectedLocation?.suggestedSuburb || '');
      setPreferredLanguage(language);
      setBio('');
      setAvatar(null);
      setDatingOptIn('unset');
    }
    // Only reset modal UI state when opening/closing or switching initial tab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTab, initialAuthMode, initialOpenTopup]);

  useEffect(() => {
    if (!isOpen || !user) return;
    const parts = (user.fullName || '').trim().split(/\s+/);
    setFirstName(parts[0] ?? '');
    setSurname(parts.slice(1).join(' '));
    setFullName(user.fullName);
    setPhone(user.phone);
    setWhatsapp(user.whatsapp || user.phone);
    setCountry(user.country || 'Zimbabwe');
    setProvince(user.province || 'Harare Province');
    setCity(user.city || 'Harare');
    setSuburb(user.suburb || '');
    setPreferredLanguage(normalizeLanguageCode(user.preferredLanguage));
    setAutoTranslateChat(user.autoTranslateChat !== false);
    setBio(user.bio ?? '');
    setAvatar(user.avatar);
    setDatingOptIn(user.datingOptIn ?? 'unset');
  }, [isOpen, user]);

  useEffect(() => {
    if (isOpen && user && tab === 'profile' && !onboardingStep) {
      loadWalletTopups();
      fetch('/api/limits/me', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.quota) setQuotaStatus(d.quota);
        })
        .catch(() => {});
    }
  }, [isOpen, user, tab, onboardingStep, loadWalletTopups, authHeaders]);

  useEffect(() => {
    if (isOpen && user && tab === 'saved' && !onboardingStep) {
      loadSavedListings();
    }
  }, [isOpen, user, tab, onboardingStep, loadSavedListings]);

  const loadMyListings = useCallback(async () => {
    if (!user) return;
    setListingsLoading(true);
    try {
      const [listRes, statsRes] = await Promise.all([
        fetch('/api/my-listings', { headers: authHeaders() }),
        fetch('/api/sponsored/my-stats', { headers: authHeaders() }),
      ]);
      const data = await listRes.json();
      if (listRes.ok) {
        setMyJobs(data.jobs ?? []);
        setMyMarket(data.market ?? []);
        setMyHouses(data.houses ?? []);
        setMyPayments(data.sponsorshipPayments ?? []);
      }
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setMySponsoredStats({
          campaigns: statsData.campaigns ?? [],
          sponsoredListings: statsData.sponsoredListings ?? [],
        });
      }
    } catch {
      setError('Could not load your listings.');
    } finally {
      setListingsLoading(false);
    }
  }, [user, authHeaders]);

  useEffect(() => {
    if (isOpen && user && tab === 'listings' && !onboardingStep) {
      loadMyListings();
    }
  }, [isOpen, user, tab, onboardingStep, loadMyListings]);

  const handleLocationChange = (loc: LocationValue) => {
    setCountry(loc.country);
    setProvince(loc.province);
    setCity(loc.city);
    setSuburb(loc.suburb);
  };

  const handleDetectLocation = async () => {
    setDetectingLoc(true);
    try {
      const info = await refreshDetectedLocation();
      if (info) {
        setCountry(info.detectedCountry);
        setProvince(info.suggestedProvince);
        setCity(info.suggestedCity);
        setSuburb(info.suggestedSuburb);
      }
    } finally {
      setDetectingLoc(false);
    }
  };

  if (!isOpen) return null;

  const handleCredentialSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!loginIdentifier.trim() || !loginPassword) {
      setError('Please enter your email or phone number and password.');
      return;
    }

    setSigningIn(true);
    try {
      const profile = await signInWithCredentials(loginIdentifier.trim(), loginPassword, rememberMe);
      if (isValidWhatsAppPhone(profile.whatsapp)) {
        onAuthSuccess?.();
        onClose();
      } else {
        setOnboardingStep('details');
        setSuccessMsg('Signed in! Please complete your profile details.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleStage1Register = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const cleanFirst = firstName.trim();
    const cleanSurname = surname.trim();
    if (cleanFirst.length < 2) {
      setError('Please enter your first name (at least 2 characters).');
      return;
    }
    if (cleanSurname.length < 2) {
      setError('Please enter your surname (at least 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signupEmail.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (signupPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (signupPassword !== signupConfirmPassword) {
      setError('Passwords do not match. Please re-enter both passwords.');
      return;
    }
    const targetWa = whatsapp.trim() || phone.trim();
    if (!isValidWhatsAppPhone(phone) || !isValidWhatsAppPhone(targetWa)) {
      setError('Enter valid phone and WhatsApp numbers (e.g. 0771234567 or +263771234567 / +27821234567).');
      return;
    }

    const combinedName = `${cleanFirst} ${cleanSurname}`.trim();
    setFullName(combinedName);
    setSubmitting(true);
    try {
      await registerAccount({
        fullName: combinedName,
        firstName: cleanFirst,
        surname: cleanSurname,
        email: signupEmail.trim(),
        password: signupPassword,
        confirmPassword: signupConfirmPassword,
        rememberMe: true,
        phone: normalizeInternationalPhone(phone.trim()),
        whatsapp: normalizeInternationalPhone(targetWa),
        country,
        province,
        city,
        suburb,
        preferredLanguage: language,
        datingOptIn,
      });
      setSignupPassword('');
      setSignupConfirmPassword('');
      setOnboardingStep('photo');
      setSuccessMsg(
        'Account created! We sent a verification link and 6-digit code to your email. Please verify your email and watch for administrator approval.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setSuccessMsg('');
    setSigningIn(true);
    try {
      const profile = await signInWithGoogle();
      if (!profile) return;
      if (!isValidWhatsAppPhone(profile.whatsapp)) {
        setOnboardingStep('details');
        setSuccessMsg('Signed in with Google! Complete your phone, WhatsApp, and city below.');
      } else if (authMode === 'signup' && !profile.avatar) {
        setOnboardingStep('photo');
        setSuccessMsg('Account connected! Upload a profile photo or continue.');
      } else {
        onAuthSuccess?.();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const { dataUrl, sizeKb } = await compressImageFile(file, {
        maxDimension: 420,
        quality: 0.84,
        maxBytes: 85 * 1024,
      });
      setAvatar(dataUrl);
      setAvatarInfo(`Optimized to ${sizeKb} KB`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process profile picture.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveProfile = async (
    e: React.FormEvent,
    options?: { advanceTo?: OnboardingStep; closeOnSuccess?: boolean }
  ) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (fullName.trim().length < 2) {
      setError('Full name is required.');
      return;
    }
    const targetWa = whatsapp.trim() || phone.trim();
    if (!isValidWhatsAppPhone(phone) || !isValidWhatsAppPhone(targetWa)) {
      setError('Enter valid phone and WhatsApp numbers (e.g. +263771234567 or international format).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone,
          whatsapp: targetWa,
          country,
          province,
          city,
          suburb,
          preferredLanguage,
          autoTranslateChat,
          bio: bio.trim(),
          avatar,
          datingOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not update profile.');
        return;
      }
      updateUser(data.user);
      if (preferredLanguage !== language) {
        await setLanguage(preferredLanguage);
      }
      if (options?.advanceTo) {
        setOnboardingStep(options.advanceTo);
        setSuccessMsg(
          options.advanceTo === 'photo'
            ? 'Details saved! Now upload your profile photo.'
            : 'Profile photo saved! You can request verification below or start right away.'
        );
      } else {
        const savedMsg = data.profilePostCreated
          ? 'Your profile has been saved and your new profile picture is now posted on Social!'
          : 'Your profile and preferences have been saved.';
        setSuccessMsg(data.profilePostCreated ? 'Profile saved & shared on Social!' : 'Profile saved.');
        onToast?.(savedMsg);
        onAuthSuccess?.();
        if (options?.closeOnSuccess) {
          onClose();
        }
      }
    } catch {
      setError('Network error while saving profile.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestVerification = async () => {
    setError('');
    setSuccessMsg('');
    setVerifyingReq(true);
    try {
      const res = await fetch('/api/auth/request-verification', {
        method: 'POST',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not request verification.');
        return;
      }
      updateUser(data.user);
      setSuccessMsg('Verification request submitted! An administrator will review your profile.');
      onToast?.('Verification request submitted for admin review.');
      if (!onboardingStep) {
        onClose();
      }
    } catch {
      setError('Network error requesting verification.');
    } finally {
      setVerifyingReq(false);
    }
  };

  const handleFinishOnboarding = () => {
    setOnboardingStep(null);
    onAuthSuccess?.();
    onClose();
  };

  const handleLifecycleChange = async (
    listingType: 'job' | 'market' | 'house',
    id: number,
    lifecycleStatus: string
  ) => {
    setError('');
    const res = await fetch(`/api/my-listings/${listingType}/${id}/lifecycle`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ lifecycleStatus }),
    });
    if (res.ok) {
      loadMyListings();
      onListingChanged?.();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to update status.');
    }
  };

  const handleDeleteOwn = async (listingType: 'job' | 'market' | 'house', id: number) => {
    const endpoint =
      listingType === 'job'
        ? `/api/jobs/${id}`
        : listingType === 'market'
          ? `/api/market/${id}`
          : `/api/houses/${id}`;
    const res = await fetch(endpoint, { method: 'DELETE', headers: authHeaders() });
    if (res.ok) {
      setConfirmDelete(null);
      loadMyListings();
      onListingChanged?.();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not delete listing.');
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setRecoveryEmailNotConfigured(false);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryEmail.trim())) {
      setError('Enter a valid email address.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: recoveryEmail.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not submit recovery request.');
        return;
      }
      const configured = data.emailConfigured !== false;
      setRecoveryEmailNotConfigured(!configured);
      setSuccessMsg(
        configured
          ? data.message ||
              'If an account exists for that email, a one-time recovery link and code have been emailed.'
          : 'Recovery request logged. Automated email delivery is not configured yet—ask an administrator for a one-time recovery link, or sign in with Google if linked.'
      );
    } catch {
      setError('Network error submitting password recovery request.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleFirebaseResetEmail = async () => {
    setError('');
    setSuccessMsg('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryEmail.trim())) {
      setError('Enter your email address above first.');
      return;
    }
    setFirebaseResetBusy(true);
    try {
      const result = await sendFirebasePasswordResetEmail(recoveryEmail.trim());
      if (!result.ok) {
        setError(result.error || 'Could not send Firebase reset email.');
        return;
      }
      setSuccessMsg(
        'If a Firebase Email/Password account exists for that address, a reset link has been sent. Firebase links expire after 1 hour and only the newest email works—open it right away.'
      );
    } finally {
      setFirebaseResetBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (recoveryToken.trim().length < 16) {
      setError('Enter the full recovery token.');
      return;
    }
    if (recoveryNewPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (recoveryNewPassword !== recoveryConfirmPassword) {
      setError('Passwords do not match. Please re-enter both fields.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: recoveryToken.trim(),
          newPassword: recoveryNewPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not reset password.');
        return;
      }
      setSuccessMsg(data.message || 'Password updated! Sign in below with your new password.');
      setRecoveryToken('');
      setRecoveryNewPassword('');
      setRecoveryConfirmPassword('');
      setRecoveryStep('request');
      setAuthMode('signin');
      if (window.location.search.includes('resetToken=')) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {
      setError('Network error resetting password.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleChangePassword = async () => {
    setChangePwError('');
    setChangePwSuccess('');
    const requiresCurrent = Boolean(user?.hasPassword);
    if (requiresCurrent && !currentPasswordInput) {
      setChangePwError('Enter your current password first.');
      return;
    }
    if (newPasswordInput.length < 6) {
      setChangePwError('New password must be at least 6 characters.');
      return;
    }
    if (newPasswordInput !== confirmNewPasswordInput) {
      setChangePwError('New passwords do not match.');
      return;
    }
    setChangePwBusy(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          currentPassword: currentPasswordInput,
          newPassword: newPasswordInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setChangePwError(data.error || 'Could not update your password.');
        return;
      }
      if (authMethod !== 'firebase' && typeof data.token === 'string') {
        updateCredentialToken(data.token);
      }
      if (data.user) {
        updateUser(data.user);
      }
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setConfirmNewPasswordInput('');
      setChangePwSuccess(data.message || 'Password updated securely.');
      onToast?.('Account password updated.');
    } catch {
      setChangePwError('Network error updating your password.');
    } finally {
      setChangePwBusy(false);
    }
  };

  const handleWalletTopupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    const parsedAmt = Math.round(Number(topupAmount) * 100) / 100;
    if (!Number.isFinite(parsedAmt) || parsedAmt < 1 || parsedAmt > 10000) {
      setError('Enter a valid USD amount between $1.00 and $10,000.00.');
      return;
    }

    setTopupSubmitting(true);
    try {
      const res = await fetch('/api/wallet/topup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          amountUsd: parsedAmt,
          paymentMethod: topupMethod,
          note: topupNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not initiate wallet top-up.');
        return;
      }

      await loadWalletTopups();
      if (data.checkoutUrl) {
        setTopupGatewayRedirect({
          checkoutUrl: data.checkoutUrl,
          merchantReference: data.topup?.merchantReference || data.transaction?.merchantReference || '',
          gateway: topupMethod,
        });
        setSuccessMsg(
          `Gateway session created (${data.topup?.merchantReference || ''}). Complete payment on ${topupMethod === 'paynow' ? 'Paynow' : 'PayPal'} and verify below.`
        );
      } else {
        setTopupNote('');
        setTopupOpen(false);
        const submitMsg = `Top-up session for $${parsedAmt.toFixed(2)} USD created. Your wallet will be credited after gateway confirmation.`;
        setSuccessMsg(submitMsg);
        onToast?.(submitMsg);
      }
    } catch {
      setError('Network error submitting wallet top-up.');
    } finally {
      setTopupSubmitting(false);
    }
  };

  const handleVerifyGatewayTopup = async (merchantReference: string) => {
    setError('');
    setVerifyingTopup(true);
    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ merchantReference }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.paid) {
        setTopupGatewayRedirect(null);
        setTopupOpen(false);
        await Promise.all([refreshProfile(), loadWalletTopups()]);
        const paidMsg = 'Payment verified! Your BLUEYAD wallet balance has been credited.';
        setSuccessMsg(paidMsg);
        onToast?.(paidMsg);
      } else {
        setError(data.error || `Payment status: ${data.gatewayStatus || data.status || 'Pending'}.`);
        await loadWalletTopups();
      }
    } catch {
      setError('Network error verifying payment status.');
    } finally {
      setVerifyingTopup(false);
    }
  };

  const handleRemoveSaved = async (targetType: 'job' | 'house' | 'market' | 'social', targetId: number) => {
    try {
      const res = await fetch('/api/saved/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ targetType, targetId }),
      });
      if (res.ok) {
        setSavedItems((prev) =>
          prev.filter((it) => !(it.targetType === targetType && it.targetId === targetId))
        );
        onSavedChanged?.();
      }
    } catch {
      setError('Could not remove saved item.');
    }
  };

  const totalMyAds = myJobs.length + myMarket.length + myHouses.length;
  const activeSponsorPlan =
    sponsorshipPlans.find((p) => p.id === selectedPlanId) ?? sponsorshipPlans[0] ?? null;

  const modalTitle = !user
    ? authMode === 'signin'
      ? `Sign In to ${siteName}`
      : authMode === 'recovery'
        ? 'Account Recovery'
        : `Join ${siteName} — Step 1 of 3`
    : onboardingStep === 'details'
      ? 'Complete Your Details — Step 1 of 3'
      : onboardingStep === 'photo'
        ? 'Upload Profile Photo — Step 2 of 3'
        : onboardingStep === 'verify'
          ? 'Verification & All Features Ready — Step 3 of 3'
          : `Your ${siteName} Account`;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#14213D]/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E5EAF1]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E5EAF1]">
          <div className="flex items-center gap-2.5 min-w-0">
            {siteLogo ? (
              <img
                src={siteLogo}
                alt={siteName}
                className="h-7 w-auto max-w-[96px] object-contain shrink-0 rounded"
              />
            ) : (
              <span className="w-7 h-7 rounded-lg bg-[#1877F2] text-white font-extrabold text-xs flex items-center justify-center shrink-0">
                {(siteName || 'B').slice(0, 1).toUpperCase()}
              </span>
            )}
            <h2 className="text-base font-bold text-[#14213D] truncate">{modalTitle}</h2>
            {Boolean(user?.isBlueVerified) && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1455B8] bg-[#EAF3FF] px-2 py-0.5 rounded-md border border-[#C5DCFD] shrink-0">
                <BadgeCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Verified
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Account Navigation Tabs (only when signed in and not inside active onboarding steps) */}
        {user && !onboardingStep && (
          <div className="px-5 pt-2.5 border-b border-[#E5EAF1] flex items-center gap-4 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setTab('profile');
                setError('');
              }}
              className={`pb-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'profile'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <UserIcon className="w-4 h-4" aria-hidden="true" />
              Profile &amp; Wallet
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('listings');
                setError('');
              }}
              className={`pb-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'listings'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Layers className="w-4 h-4" aria-hidden="true" />
              My Ads &amp; Sponsor
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('saved');
                setError('');
              }}
              className={`pb-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'saved'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Bookmark className="w-4 h-4" aria-hidden="true" />
              Saved
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('notifications');
                setError('');
                refreshProfile();
              }}
              className={`pb-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                tab === 'notifications'
                  ? 'border-[#1877F2] text-[#1877F2]'
                  : 'border-transparent text-[#64748B] hover:text-[#14213D]'
              }`}
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              Notifications
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-red-600 text-white tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>
          </div>
        )}

        <div className="overflow-y-auto p-5 space-y-4">
          {promptMessage && !user && (
            <p className="text-sm text-[#14213D] bg-[#EAF3FF] border border-[#C5DCFD] rounded-lg px-3.5 py-2.5">
              {promptMessage}
            </p>
          )}

          {error && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5" role="alert">
              {error}
            </p>
          )}

          {successMsg && (
            <p className="text-sm text-[#1455B8] bg-[#EAF3FF] border border-[#C5DCFD] rounded-lg px-3.5 py-2.5">
              {successMsg}
            </p>
          )}

          {!user ? (
            <div className="space-y-4">
              {/* Sign In / Sign Up Switcher */}
              <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setError('');
                    setSuccessMsg('');
                  }}
                  className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                    authMode === 'signin'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signup');
                    setError('');
                    setSuccessMsg('');
                  }}
                  className={`min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
                    authMode === 'signup'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign Up
                </button>
              </div>

              {/* Quick Firebase Google Sign-In above Sign In & Sign Up forms */}
              {authMode !== 'recovery' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={signingIn || submitting}
                    onClick={handleGoogleSignIn}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-white hover:bg-[#F7F9FC] border border-slate-300 text-[#14213D] text-sm font-semibold inline-flex items-center justify-center gap-2.5 shadow-2xs transition-colors disabled:opacity-60"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.98 11.98 0 0 0 0 12c0 1.93.46 3.76 1.29 5.38l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                    {signingIn
                      ? 'Connecting to Google...'
                      : authMode === 'signup'
                        ? 'Sign up with Google'
                        : 'Continue with Google'}
                  </button>
                  <div className="relative flex items-center">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="shrink mx-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
                      or with email / phone
                    </span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>
                </div>
              )}

              {authMode === 'signin' ? (
                <form onSubmit={handleCredentialSignIn} className="space-y-3.5">
                  <p className="text-xs sm:text-sm text-[#64748B]">
                    CONNECT. DISCOVER. GROW. Sign in to explore <strong>Social</strong>,{' '}
                    <strong>Singles</strong>, <strong>Jobs</strong>, <strong>Houses</strong>, and{' '}
                    <strong>Marketplace</strong>.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Email or Zimbabwe Phone Number
                    </label>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      placeholder="you@example.com or 0771234567"
                      className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-xs font-semibold text-slate-700">Password</label>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('recovery');
                          setRecoveryStep('request');
                          setError('');
                          setSuccessMsg('');
                        }}
                        className="text-xs font-semibold text-[#1877F2] hover:underline"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showLoginPw ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPw((v) => !v)}
                        aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-[#1877F2] focus:ring-[#1877F2]"
                      />
                      <span>Remember Me</span>
                    </label>
                    <span className="text-[11px] text-slate-500">
                      {rememberMe ? 'Stay signed in (30 days)' : 'This browser session'}
                    </span>
                  </div>
                  <button
                    type="submit"
                    disabled={signingIn}
                    className="w-full min-h-[46px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    {signingIn ? 'Signing in...' : 'Sign In'}
                  </button>
                </form>
              ) : authMode === 'recovery' ? (
                <div className="space-y-4">
                  {/* Guided 2-step switcher */}
                  <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryStep('request');
                        setError('');
                      }}
                      className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                        recoveryStep === 'request'
                          ? 'bg-white text-[#14213D] shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      1. Request Link / Code
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryStep('reset');
                        setError('');
                      }}
                      className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                        recoveryStep === 'reset'
                          ? 'bg-white text-[#14213D] shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      2. Set New Password
                    </button>
                  </div>

                  {recoveryStep === 'request' ? (
                    <div className="space-y-3">
                      <form
                        onSubmit={handleForgotPassword}
                        className="space-y-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1]"
                      >
                        <div className="flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                          <h3 className="text-sm font-bold text-[#14213D]">Recover Your Account</h3>
                        </div>
                        <p className="text-xs text-[#64748B]">
                          Enter your registered email to issue a single-use reset link and code (valid for 2 hours). For privacy, we never confirm whether an email exists.
                        </p>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Account Email Address
                          </label>
                          <input
                            type="email"
                            required
                            autoComplete="email"
                            value={recoveryEmail}
                            onChange={(e) => setRecoveryEmail(e.target.value)}
                            placeholder="you@example.com"
                            className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={recoveryBusy || firebaseResetBusy}
                          className="w-full min-h-[44px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                        >
                          {recoveryBusy ? 'Sending Request...' : 'Send BLUEYAD Reset Link'}
                        </button>
                        <button
                          type="button"
                          disabled={firebaseResetBusy || recoveryBusy}
                          onClick={handleFirebaseResetEmail}
                          className="w-full min-h-[40px] rounded-lg bg-white hover:bg-[#EAF3FF] border border-[#C5DCFD] text-[#1455B8] text-xs font-semibold disabled:opacity-60"
                        >
                          {firebaseResetBusy ? 'Sending Firebase Email...' : 'Send Firebase Email Reset (if enabled)'}
                        </button>
                      </form>

                      {recoveryEmailNotConfigured && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                          <p className="font-semibold">Tip: Automated email isn&apos;t set up yet</p>
                          <p>
                            Ask a BLUEYAD administrator to send you a one-time recovery link, or sign in with Google if your account uses Google.
                          </p>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setRecoveryStep('reset');
                            setError('');
                          }}
                          className="font-semibold text-[#1877F2] hover:underline"
                        >
                          Already have a recovery token? &rarr;
                        </button>
                        <button
                          type="button"
                          onClick={handleGoogleSignIn}
                          disabled={signingIn}
                          className="font-semibold text-slate-600 hover:text-slate-900"
                        >
                          Use Google instead
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleResetPassword}
                      className="space-y-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1]"
                    >
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                        <h3 className="text-sm font-bold text-[#14213D]">Set a New Password</h3>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Recovery Token
                        </label>
                        <input
                          type="text"
                          required
                          value={recoveryToken}
                          onChange={(e) => setRecoveryToken(e.target.value)}
                          placeholder="Paste your 64-character recovery token"
                          className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          New Password (6+ characters)
                        </label>
                        <div className="relative">
                          <input
                            type={showRecoveryPw ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={recoveryNewPassword}
                            onChange={(e) => setRecoveryNewPassword(e.target.value)}
                            placeholder="Create a strong new password"
                            className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowRecoveryPw((v) => !v)}
                            aria-label={showRecoveryPw ? 'Hide password' : 'Show password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                          >
                            {showRecoveryPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        {recoveryNewPassword && (() => {
                          const s = evaluatePasswordStrength(recoveryNewPassword, 6);
                          return (
                            <div className="mt-1.5 space-y-1">
                              <div className="grid grid-cols-4 gap-1">
                                {[1, 2, 3, 4].map((idx) => (
                                  <div
                                    key={idx}
                                    className={`h-1 rounded-full ${idx <= s.score ? s.barClass : 'bg-slate-200'}`}
                                  />
                                ))}
                              </div>
                              <p className={`text-[11px] font-semibold ${s.textClass}`}>
                                Strength: {s.label}
                              </p>
                            </div>
                          );
                        })()}
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Confirm New Password
                        </label>
                        <input
                          type={showRecoveryPw ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={recoveryConfirmPassword}
                          onChange={(e) => setRecoveryConfirmPassword(e.target.value)}
                          placeholder="Re-enter your new password"
                          className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                        />
                        {recoveryConfirmPassword && recoveryConfirmPassword !== recoveryNewPassword && (
                          <p className="text-[11px] font-medium text-rose-600 mt-1">
                            Passwords do not match.
                          </p>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={recoveryBusy}
                        className="w-full min-h-[44px] rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                      >
                        {recoveryBusy ? 'Updating Password...' : 'Reset Password & Sign Out Old Sessions'}
                      </button>
                    </form>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setRecoveryStep('request');
                      setError('');
                    }}
                    className="text-xs font-semibold text-[#1877F2] hover:underline"
                  >
                    &larr; Back to Sign In
                  </button>
                </div>
              ) : (
                <form onSubmit={handleStage1Register} className="space-y-3.5">
                  <OnboardingStepper current="details" />
                  <p className="text-xs text-[#64748B]">
                    Your world. Your people. Your opportunities. Fill in your details, upload a photo next, and unlock Social, Singles, Jobs, and Houses.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Name</label>
                      <input
                        type="text"
                        required
                        value={firstName}
                        onChange={(e) => {
                          setFirstName(e.target.value);
                          setFullName(`${e.target.value.trim()} ${surname.trim()}`.trim());
                        }}
                        placeholder="e.g. Tatenda"
                        className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Surname</label>
                      <input
                        type="text"
                        required
                        value={surname}
                        onChange={(e) => {
                          setSurname(e.target.value);
                          setFullName(`${firstName.trim()} ${e.target.value.trim()}`.trim());
                        }}
                        placeholder="e.g. Moyo"
                        className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="tatenda@example.co.zw"
                        className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Password (6+ chars)
                        </label>
                        <div className="relative">
                          <input
                            type={showSignupPw ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={signupPassword}
                            onChange={(e) => setSignupPassword(e.target.value)}
                            placeholder="Create password"
                            className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignupPw((v) => !v)}
                            aria-label={showSignupPw ? 'Hide password' : 'Show password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                          >
                            {showSignupPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          Confirm Password
                        </label>
                        <div className="relative">
                          <input
                            type={showSignupConfirmPw ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={signupConfirmPassword}
                            onChange={(e) => setSignupConfirmPassword(e.target.value)}
                            placeholder="Repeat password"
                            className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignupConfirmPw((v) => !v)}
                            aria-label={showSignupConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                          >
                            {showSignupConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone Number</label>
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0771234567 or +26377..."
                        className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        WhatsApp Number
                      </label>
                      <input
                        type="tel"
                        value={whatsapp}
                        onChange={(e) => setWhatsapp(e.target.value)}
                        placeholder="+263... or +27..."
                        className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>
                  </div>
                  {(whatsapp || phone) && (
                    <p className="text-xs text-slate-500 tabular-nums -mt-1">
                      Click-to-chat format: {formatZimbabwePhoneDisplay(normalizeInternationalPhone(whatsapp || phone))}
                    </p>
                  )}

                  <div>
                    <LocationSelector
                      mode="input"
                      value={{ country, province, city, suburb }}
                      onChange={handleLocationChange}
                      onDetect={handleDetectLocation}
                      detecting={detectingLoc}
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-[#EAF3FF]/70 border border-[#C5DCFD] space-y-2">
                    <div className="flex items-start gap-2">
                      <Heart className="w-4 h-4 text-[#1877F2] mt-0.5 shrink-0" aria-hidden="true" />
                      <div>
                        <p className="text-xs font-bold text-[#14213D]">
                          Would you also like to join the Dating section and meet singles?
                        </p>
                        <p className="text-[11px] text-[#64748B] mt-0.5">
                          Optional · Adults 18+ only · You can explore all tabs either way
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setDatingOptIn('yes')}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                          datingOptIn === 'yes'
                            ? 'bg-[#1877F2] text-white border-[#1877F2]'
                            : 'bg-white text-slate-700 border-[#E5EAF1] hover:bg-[#EAF3FF]'
                        }`}
                      >
                        Yes (18+)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDatingOptIn('no')}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                          datingOptIn === 'no'
                            ? 'bg-[#14213D] text-white border-[#14213D]'
                            : 'bg-white text-slate-700 border-[#E5EAF1] hover:bg-slate-50'
                        }`}
                      >
                        No
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {submitting ? 'Creating Account...' : 'Create Account & Upload Profile Photo'}
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </form>
              )}

            </div>
          ) : onboardingStep === 'details' ? (
            <form
              onSubmit={(e) => handleSaveProfile(e, { advanceTo: 'photo' })}
              className="space-y-4"
            >
              <OnboardingStepper current="details" />
              <p className="text-xs text-[#64748B]">
                Complete your Zimbabwe contact details so employers, buyers, landlords, and singles can reach you on WhatsApp.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Name</label>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                      setFullName(`${e.target.value.trim()} ${surname.trim()}`.trim());
                    }}
                    placeholder="e.g. Tatenda"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Surname</label>
                  <input
                    type="text"
                    required
                    value={surname}
                    onChange={(e) => {
                      setSurname(e.target.value);
                      setFullName(`${firstName.trim()} ${e.target.value.trim()}`.trim());
                    }}
                    placeholder="e.g. Moyo"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0771234567"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">WhatsApp Number</label>
                  <input
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="0771234567"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>

              <div>
                <LocationSelector
                  mode="input"
                  value={{ country, province, city, suburb }}
                  onChange={handleLocationChange}
                  onDetect={handleDetectLocation}
                  detecting={detectingLoc}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {submitting ? 'Saving Details...' : 'Save Details & Upload Profile Photo'}
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
          ) : onboardingStep === 'photo' ? (
            <form
              onSubmit={(e) => handleSaveProfile(e, { advanceTo: 'verify' })}
              className="space-y-5"
            >
              <OnboardingStepper current="photo" />

              <div className="text-center space-y-2 pt-1">
                <div className="w-24 h-24 mx-auto rounded-full overflow-hidden bg-[#F7F9FC] border-2 border-[#E5EAF1] flex items-center justify-center">
                  {avatar ? (
                    <img src={avatar} alt={fullName} className="w-full h-full object-contain bg-white" />
                  ) : (
                    <UserIcon className="w-10 h-10 text-slate-400" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#14213D]">Upload Your Profile Picture</h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Photos are automatically compressed to save Zimbabwe mobile data.
                  </p>
                </div>
              </div>

              <div className="flex flex-col items-center gap-2">
                <label className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#E5EAF1] hover:bg-[#EAF3FF] text-xs sm:text-sm font-semibold text-[#14213D] cursor-pointer">
                  <Camera className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                  {avatar ? 'Choose Different Photo' : 'Select Profile Photo'}
                  <input type="file" accept="image/*" onChange={handleAvatarUpload} className="sr-only" />
                </label>
                {avatarInfo && <p className="text-xs text-[#1455B8] font-medium">{avatarInfo}</p>}
                {avatar && (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatar(null);
                      setAvatarInfo('');
                    }}
                    className="text-xs text-slate-500 hover:text-red-600"
                  >
                    Remove photo
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {submitting
                    ? 'Saving Profile...'
                    : avatar
                      ? 'Save Photo & Continue to Verification'
                      : 'Continue to Verification'}
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setSuccessMsg('');
                    setOnboardingStep('verify');
                  }}
                  className="w-full min-h-[40px] rounded-lg text-xs font-semibold text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC]"
                >
                  Skip photo for now
                </button>
                <button
                  type="button"
                  onClick={handleFinishOnboarding}
                  className="w-full min-h-[38px] rounded-lg text-xs font-semibold text-[#1877F2] hover:bg-[#EAF3FF]"
                >
                  Finish Setup &amp; Start Posting Now
                </button>
              </div>
            </form>
          ) : onboardingStep === 'verify' ? (
            <div className="space-y-4">
              <OnboardingStepper current="verify" />

              {/* Account Summary */}
              <div className="p-4 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-full overflow-hidden bg-white border border-[#E5EAF1] flex items-center justify-center shrink-0">
                  {user.avatar ? (
                    <img src={user.avatar} alt={formatDisplayName(user.fullName)} className="w-full h-full object-contain bg-white" />
                  ) : (
                    <UserIcon className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-bold text-[#14213D] truncate">{formatDisplayName(user.fullName)}</p>
                  <p className="text-xs text-[#64748B] truncate">
                    {user.city} · {formatZimbabwePhoneDisplay(user.whatsapp)}
                  </p>
                  <p className="text-[11px] text-[#64748B] truncate">{user.email}</p>
                  <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#E5EAF1] text-[11px] font-medium text-[#1455B8] max-w-full">
                      <Link2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{buildProfilePath(user.fullName, user.id)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const path = buildProfilePath(user.fullName, user.id);
                        try {
                          await navigator.clipboard.writeText(`${window.location.origin}${path}`);
                          setCopiedProfileLink(true);
                          window.setTimeout(() => setCopiedProfileLink(false), 2000);
                        } catch {
                          // ignore clipboard errors
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#E5EAF1] hover:bg-[#EAF3FF] text-[11px] font-semibold text-[#14213D]"
                    >
                      {copiedProfileLink ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* All Tabs Ready Notice */}
              <div className="p-3.5 rounded-xl bg-[#EAF3FF] border border-[#C5DCFD] space-y-2.5">
                <p className="text-xs font-bold text-[#14213D]">
                  Your BLUEYAD account is active across every section right now:
                </p>
                <div className="grid grid-cols-2 gap-2 text-xs text-[#1455B8]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Social: Connect &amp; Share
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Heart className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Singles: Meet &amp; Match
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Briefcase className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Jobs: Post &amp; Apply
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Home className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Houses &amp; Market
                  </span>
                </div>
              </div>

              {/* Late Verification Request Card */}
              <div className="p-4 rounded-xl border border-[#E5EAF1] space-y-3">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#1877F2] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-bold text-[#14213D]">Request Account Verification</h3>
                    <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
                      Now that your details and profile are set up, you can request a Verified Member badge so people, employers, landlords, and singles trust your profile faster.
                    </p>
                  </div>
                </div>

                {Boolean(user.isBlueVerified) ? (
                  <div className="px-3 py-2 rounded-lg bg-[#EAF3FF] border border-[#C5DCFD] text-xs font-semibold text-[#1455B8] inline-flex items-center gap-1.5">
                    <BadgeCheck className="w-4 h-4" aria-hidden="true" />
                    Your account is verified. Your blue badge is now active.
                  </div>
                ) : user.accountApprovalStatus === 'pending' && !user.emailVerified ? (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 inline-flex items-center gap-1.5">
                    <Clock className="w-4 h-4" aria-hidden="true" />
                    Verify your email to start posting immediately. Admin approval is only needed for the Blue Verified Badge.
                  </div>
                ) : (
                  <div className="px-3 py-2 rounded-lg bg-[#F7F9FC] border border-[#E5EAF1] text-xs font-medium text-[#475569]">
                    Your account is approved, but you do not have a blue verified badge. You can apply with ID verification or paid verification anytime from your profile.
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleFinishOnboarding}
                className="w-full min-h-[46px] rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold"
              >
                Continue to BLUEYAD Social Feed
              </button>
            </div>
          ) : tab === 'profile' ? (
            <>
            <form onSubmit={(e) => handleSaveProfile(e, { closeOnSuccess: true })} className="space-y-4">
              {/* Account Setup Progress Strip */}
              <div className="grid grid-cols-3 gap-2">
                <div className="px-2.5 py-2 rounded-lg bg-[#EAF3FF] border border-[#C5DCFD] text-[11px] font-semibold text-[#1455B8] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">1. Details</span>
                </div>
                <div
                  className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 ${
                    avatar
                      ? 'bg-[#EAF3FF] border-[#C5DCFD] text-[#1455B8]'
                      : 'bg-[#F7F9FC] border-[#E5EAF1] text-[#64748B]'
                  }`}
                >
                  {avatar ? (
                    <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">2. Photo</span>
                </div>
                <div
                  className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 ${
                    Boolean(user.isBlueVerified)
                      ? 'bg-[#EAF3FF] border-[#C5DCFD] text-[#1455B8]'
                      : user.verificationBadgeStatus === 'id_submitted' || user.verificationBadgeStatus === 'pending'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-[#F7F9FC] border-[#E5EAF1] text-[#64748B]'
                  }`}
                >
                  {Boolean(user.isBlueVerified) ? (
                    <BadgeCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    3. {Boolean(user.isBlueVerified) ? 'Verified' : user.verificationBadgeStatus === 'id_submitted' || user.verificationBadgeStatus === 'pending' ? 'Pending' : 'Badge'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-full overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                  {avatar ? (
                    <img src={avatar} alt={fullName} className="w-full h-full object-contain bg-white" />
                  ) : (
                    <UserIcon className="w-7 h-7 text-slate-400" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <label className="inline-flex items-center gap-2 min-h-[40px] px-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    {avatar ? 'Change Photo' : 'Add Profile Photo'}
                    <input type="file" accept="image/*" onChange={handleAvatarUpload} className="sr-only" />
                  </label>
                  {avatar && (
                    <button
                      type="button"
                      onClick={() => {
                        setAvatar(null);
                        setAvatarInfo('');
                      }}
                      className="block text-xs text-slate-500 hover:text-red-600"
                    >
                      Remove photo
                    </button>
                  )}
                  {avatarInfo && <p className="text-xs text-slate-500">{avatarInfo}</p>}
                </div>
              </div>

              {/* Email Verification (strictly separate from BLUEYAD Verified Badge) */}
              <EmailVerificationCard compact />

              {/* Account Approval & Blue Verified Badge Panel */}
              <VerificationStatusPanel
                compact
                paymentCapabilities={paymentCapabilities}
                paymentInstructions={paymentInstructions}
              />

              {/* Daily Usage Allowances & Verification Tier */}
              {quotaStatus && (
                <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#14213D]">
                        {t('profile.quotas', 'Daily Usage Allowances')}
                      </h3>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        quotaStatus.tier === 'verified'
                          ? 'bg-[#EAF3FF] text-[#1455B8] border border-[#C5DCFD]'
                          : 'bg-white text-[#64748B] border border-[#E5EAF1]'
                      }`}
                    >
                      {quotaStatus.tier === 'verified' ? 'Verified Tier' : 'Standard Tier'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Social Posts</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {quotaStatus.remainingToday.socialPosts} / {quotaStatus.limits.socialPostsPerDay}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Videos Today</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {quotaStatus.remainingToday.videos} / {quotaStatus.limits.maxVideosPerDay}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Listings Today</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {quotaStatus.remainingToday.listings} / {quotaStatus.limits.listingSubmissionsPerDay}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Max Media / Size</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {quotaStatus.limits.maxPhotosPerPost} imgs · {quotaStatus.limits.maxVideoSizeMb}MB
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#64748B]">
                    Verification increases posting &amp; upload allowances. Paid Singles WhatsApp packages remain a separate subscription.
                  </p>
                </div>
              )}

              {/* Account USD Wallet & Self-Service Top-Up Box */}
              <div className="p-4 rounded-xl bg-[#EAF3FF] border border-[#C5DCFD] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-lg bg-[#1877F2] text-white flex items-center justify-center shrink-0">
                      <Wallet className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-[#1455B8] uppercase tracking-wider">
                        BLUEYAD Wallet (USD)
                      </p>
                      <p className="text-xl font-extrabold text-[#14213D] tabular-nums leading-tight">
                        ${Number(user.walletBalanceUsd ?? 0).toFixed(2)} USD
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTopupOpen((v) => !v);
                      setError('');
                    }}
                    className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    {topupOpen ? 'Close Top Up' : 'Top Up Wallet'}
                  </button>
                </div>

                {topupOpen && (
                  <div className="p-3.5 rounded-xl bg-white border border-[#C5DCFD] space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[#14213D]">
                        Add Funds to Your Wallet
                      </h4>
                      <span className="text-[11px] text-[#64748B]">USD ($1 – $10,000)</span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {['5', '10', '20', '50'].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setTopupAmount(preset)}
                          className={`min-h-[34px] rounded-lg border text-xs font-bold tabular-nums transition-colors ${
                            topupAmount === preset
                              ? 'bg-[#1877F2] text-white border-[#1877F2]'
                              : 'bg-[#F7F9FC] text-[#14213D] border-[#E5EAF1] hover:bg-[#EAF3FF]'
                          }`}
                        >
                          ${preset}
                        </button>
                      ))}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">USD Amount</label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        step="0.01"
                        value={topupAmount}
                        onChange={(e) => setTopupAmount(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm font-semibold tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Method</label>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            {
                              id: 'paynow',
                              label: 'Paynow Zimbabwe',
                              sub: paymentCapabilities?.paynowConfigured ? 'Instant' : 'Needs Setup',
                            },
                            {
                              id: 'paypal',
                              label: 'PayPal (USD)',
                              sub: paymentCapabilities?.paypalConfigured ? 'Instant' : 'Needs Setup',
                            },
                          ] as const
                        ).map((m) => {
                          const active = topupMethod === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setTopupMethod(m.id)}
                              className={`p-2.5 rounded-lg border text-left transition-colors ${
                                active
                                  ? 'border-[#1877F2] bg-[#EAF3FF] text-[#14213D]'
                                  : 'border-[#E5EAF1] bg-[#F7F9FC] text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <div className="text-xs font-bold leading-tight">{m.label}</div>
                              <div className="text-[10px] text-[#64748B] mt-0.5">{m.sub}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {topupMethod === 'paypal' ? (
                      <div className="pt-2 border-t border-slate-100">
                        <PayPalSmartCheckout
                          capabilities={paymentCapabilities}
                          amountUsd={Number(topupAmount) > 0 ? Number(topupAmount) : 0}
                          preferredView="both"
                          alternativeLabel="Switch to Paynow Zimbabwe"
                          onSelectAlternative={() => setTopupMethod('paynow')}
                          onCreateOrder={async (funding) => {
                            const parsedAmt = Math.round(Number(topupAmount) * 100) / 100;
                            if (!Number.isFinite(parsedAmt) || parsedAmt < 1 || parsedAmt > 10000) {
                              throw new Error('Enter a top-up amount between $1.00 and $10,000.00 USD.');
                            }
                            setError('');
                            const res = await fetch('/api/wallet/topup', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json', ...authHeaders() },
                              body: JSON.stringify({
                                amountUsd: parsedAmt,
                                paymentMethod: 'paypal',
                                channel: 'sdk',
                                preferredFunding: funding,
                                note: topupNote.trim() || undefined,
                              }),
                            });
                            const data = await res.json().catch(() => ({}));
                            if (!res.ok || !data.orderId) {
                              throw new Error(data.error || 'Could not initiate PayPal top-up.');
                            }
                            return {
                              orderId: data.orderId,
                              transactionId: data.transaction?.id,
                              merchantReference: data.topup?.merchantReference || data.transaction?.merchantReference,
                              checkoutUrl: data.checkoutUrl || null,
                            };
                          }}
                          onFallbackRedirect={async (funding) => {
                            const parsedAmt = Math.round(Number(topupAmount) * 100) / 100;
                            if (!Number.isFinite(parsedAmt) || parsedAmt < 1 || parsedAmt > 10000) {
                              setError('Enter a top-up amount between $1.00 and $10,000.00 USD.');
                              return;
                            }
                            const res = await fetch('/api/wallet/topup', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json', ...authHeaders() },
                              body: JSON.stringify({
                                amountUsd: parsedAmt,
                                paymentMethod: 'paypal',
                                channel: 'redirect',
                                preferredFunding: funding,
                                note: topupNote.trim() || undefined,
                              }),
                            });
                            const data = await res.json().catch(() => ({}));
                            if (res.ok && data.checkoutUrl) {
                              window.location.assign(data.checkoutUrl);
                            } else {
                              setError(data.error || 'Could not open PayPal checkout page.');
                            }
                          }}
                          onVerified={async () => {
                            setTopupGatewayRedirect(null);
                            setTopupOpen(false);
                            setTopupNote('');
                            await Promise.all([refreshProfile(), loadWalletTopups()]);
                            const paidMsg = 'Payment verified! Your BLUEYAD wallet balance has been credited.';
                            setSuccessMsg(paidMsg);
                            onToast?.(paidMsg);
                          }}
                          onError={(msg) => setError(msg)}
                        />
                      </div>
                    ) : (
                      <>
                        <p className="text-xs text-[#64748B]">
                          You will be redirected to Paynow Zimbabwe to authorize your payment. Your wallet is credited automatically only after verified gateway confirmation.
                        </p>

                        {topupGatewayRedirect && (
                          <div className="p-3 rounded-lg bg-[#EAF3FF] border border-[#C5DCFD] space-y-2">
                            <p className="text-xs font-semibold text-[#14213D]">
                              Gateway Session Ready ({topupGatewayRedirect.merchantReference})
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <a
                                href={topupGatewayRedirect.checkoutUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                Complete Payment on {topupGatewayRedirect.gateway.toUpperCase()}
                              </a>
                              <button
                                type="button"
                                disabled={verifyingTopup}
                                onClick={() => handleVerifyGatewayTopup(topupGatewayRedirect.merchantReference)}
                                className="min-h-[36px] px-3 rounded-lg bg-[#14213D] text-white text-xs font-semibold disabled:opacity-60"
                              >
                                {verifyingTopup ? 'Verifying...' : 'Verify & Credit Wallet'}
                              </button>
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={topupSubmitting}
                          onClick={(e) => handleWalletTopupSubmit(e)}
                          className="w-full min-h-[42px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                        >
                        {topupSubmitting
                          ? 'Submitting...'
                          : 'Continue to Paynow Zimbabwe'}
                        </button>
                      </>
                    )}
                  </div>
                )}

                {topupsHistory.length > 0 && (
                  <div className="pt-2 border-t border-[#C5DCFD] space-y-1.5 max-h-36 overflow-y-auto">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#1455B8]">
                      Recent Top-Up Requests
                    </p>
                    {topupsHistory.slice(0, 8).map((t) => (
                      <div key={t.id} className="p-2 rounded-lg bg-white/85 border border-[#C5DCFD]/70 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#14213D] tabular-nums">
                            ${t.amountUsd.toFixed(2)} via {t.paymentMethod.replace('_', ' ').toUpperCase()}
                          </div>
                          <div className="text-[11px] text-[#64748B] truncate">
                            Ref: {t.reference} · {formatTimeAgo(t.createdAt)}
                            {t.adminNote ? ` · ${t.adminNote}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {t.status === 'pending' && ['paynow', 'paypal'].includes(t.gateway) && (
                            <button
                              type="button"
                              onClick={() => handleVerifyGatewayTopup(t.merchantReference)}
                              className="px-2 py-1 rounded bg-[#14213D] text-white text-[10px] font-semibold"
                            >
                              Verify
                            </button>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              t.status === 'approved'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : t.status === 'rejected' || t.status === 'failed'
                                  ? 'bg-red-50 text-red-700 border border-red-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {walletTransactions.length > 0 && (
                  <div className="pt-2 border-t border-[#C5DCFD] space-y-1.5 max-h-28 overflow-y-auto">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#1455B8]">
                      Wallet Ledger
                    </p>
                    {walletTransactions.slice(0, 6).map((wt) => (
                      <div key={wt.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-700 truncate">{wt.note}</span>
                        <span
                          className={`font-bold tabular-nums shrink-0 ${
                            wt.type === 'debit' ? 'text-red-700' : 'text-[#1455B8]'
                          }`}
                        >
                          {wt.type === 'debit' ? '-' : '+'}${wt.amountUsd.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0771234567"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">WhatsApp Number</label>
                  <input
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    placeholder="0771234567"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                </div>
              </div>
              {(whatsapp || phone) && (
                <p className="text-xs text-slate-500 tabular-nums -mt-2">
                  Click-to-chat format: {formatZimbabwePhoneDisplay(normalizeInternationalPhone(whatsapp || phone))}
                </p>
              )}

              <div>
                <LocationSelector
                  mode="input"
                  value={{ country, province, city, suburb }}
                  onChange={handleLocationChange}
                  onDetect={handleDetectLocation}
                  detecting={detectingLoc}
                />
              </div>

              {/* Language & Private Chat Preferences */}
              <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Languages className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                    <span className="text-xs font-bold text-[#14213D]">
                      {t('profile.language', 'Preferred Language')} &amp; Chat
                    </span>
                  </div>
                  {onOpenChat && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenChat();
                      }}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      {t('action.messages', 'Messages')}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <select
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(normalizeLanguageCode(e.target.value))}
                    aria-label={t('profile.language', 'Preferred Language')}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#E5EAF1] bg-white text-xs sm:text-sm text-[#14213D]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.nativeLabel} ({lang.label})
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-2 text-xs text-[#14213D] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoTranslateChat}
                      onChange={(e) => setAutoTranslateChat(e.target.checked)}
                      className="rounded border-slate-300 text-[#1877F2] focus:ring-[#1877F2]"
                    />
                    <span>{t('profile.auto_translate_chat', 'Auto-translate incoming private chats')}</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Short Biography (shown on your Public Profile)
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell people a bit about your work, business, or interests..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </div>

              {/* Optional Dating / Singles Opt-In Question */}
              <div className="p-3.5 rounded-xl bg-[#EAF3FF]/70 border border-[#C5DCFD] space-y-2.5">
                <div className="flex items-start gap-2">
                  <Heart className="w-4 h-4 text-[#1877F2] mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-bold text-[#14213D]">
                      Would you also like to join the Dating section and meet singles?
                    </p>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      Optional · Adults 18+ only · Opposite-gender private matching
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDatingOptIn('yes')}
                    className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                      datingOptIn === 'yes'
                        ? 'bg-[#1877F2] text-white border-[#1877F2]'
                        : 'bg-white text-slate-700 border-[#E5EAF1] hover:bg-[#EAF3FF]'
                    }`}
                  >
                    Yes (18+)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDatingOptIn('no')}
                    className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                      datingOptIn === 'no'
                        ? 'bg-[#14213D] text-white border-[#14213D]'
                        : 'bg-white text-slate-700 border-[#E5EAF1] hover:bg-slate-50'
                    }`}
                  >
                    No
                  </button>
                </div>
                {datingOptIn === 'yes' && onOpenSingles && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSingles();
                    }}
                    className="text-xs font-semibold text-[#1877F2] hover:underline"
                  >
                    Open Singles section to set up your 18+ dating profile &rarr;
                  </button>
                )}
              </div>

              {/* Device Cache & Offline App Controls */}
              <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#14213D]">
                      Device Cache &amp; App Storage
                    </h3>
                    <p className="text-[11px] text-[#64748B]">
                      Speeds up feeds on mobile data. Wallet, payments &amp; private chats are never cached.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={async () => {
                      setClearingCache(true);
                      await clearBlueyadDeviceCache();
                      await refreshCacheStats();
                      setClearingCache(false);
                      setSuccessMsg('Cached feed pages and images cleared from device storage.');
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-[#E5EAF1] bg-white hover:bg-slate-50 text-xs font-semibold text-[#14213D] disabled:opacity-60 whitespace-nowrap"
                  >
                    {clearingCache ? 'Clearing...' : 'Clear Cached Data'}
                  </button>
                </div>

                {cacheStats && (
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Feed Pages</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {cacheStats.cachedPages}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Cached Images</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {cacheStats.imageCacheEntries}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white border border-[#E5EAF1]">
                      <div className="text-[10px] text-[#64748B]">Sync Queue</div>
                      <div className="font-bold text-[#14213D] tabular-nums">
                        {cacheStats.queuedActions}
                        {cacheStats.approxMb > 0 ? ` · ${cacheStats.approxMb}MB` : ''}
                      </div>
                    </div>
                  </div>
                )}

                {canPromptInstall && (
                  <button
                    type="button"
                    onClick={() => void promptInstall()}
                    className="w-full min-h-[38px] rounded-lg bg-[#EAF3FF] hover:bg-[#D9E9FF] border border-[#C5DCFD] text-[#1455B8] text-xs font-bold"
                  >
                    Install BLUEYAD App to Home Screen
                  </button>
                )}
                {isInstalled && (
                  <p className="text-[11px] font-semibold text-[#1455B8]">
                    Running as installed BLUEYAD App.
                  </p>
                )}
                {canShowIosGuide && !isInstalled && (
                  <p className="text-[11px] text-[#64748B]">
                    Install on iPhone/iPad: tap Safari&apos;s Share button, then choose{' '}
                    <strong>Add to Home Screen</strong>.
                  </p>
                )}
              </div>

              <div className="pt-2 flex flex-col gap-2.5">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[46px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  {submitting ? 'Saving...' : 'Save Profile'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    onClose();
                  }}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm font-medium text-slate-700"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            </form>

            {/* Account Security & Password Management (outside profile form for valid semantics) */}
            <div className="mt-4 p-4 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 text-[#1877F2] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-[#14213D]">Password &amp; Sign-In Security</h3>
                    <p className="text-[11px] text-[#64748B]">
                      {user.hasPassword
                        ? 'Change your password anytime. Other credential sessions are signed out automatically.'
                        : 'You signed in with Google. Add an optional backup password to sign in with email or phone too.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPwCardOpen((v) => !v);
                    setChangePwError('');
                    setChangePwSuccess('');
                  }}
                  className="shrink-0 min-h-[34px] px-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-[#14213D] hover:bg-slate-50"
                >
                  {pwCardOpen ? 'Hide' : user.hasPassword ? 'Change' : 'Set Password'}
                </button>
              </div>

              {pwCardOpen && (
                <div className="space-y-3 pt-2 border-t border-[#E5EAF1]">
                  {changePwError && (
                    <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                      {changePwError}
                    </p>
                  )}
                  {changePwSuccess && (
                    <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      {changePwSuccess}
                    </p>
                  )}
                  {user.hasPassword && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Current Password
                      </label>
                      <input
                        type={showChangePw ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={currentPasswordInput}
                        onChange={(e) => setCurrentPasswordInput(e.target.value)}
                        placeholder="Enter current password"
                        className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      New Password (6+ characters)
                    </label>
                    <div className="relative">
                      <input
                        type={showChangePw ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPasswordInput}
                        onChange={(e) => setNewPasswordInput(e.target.value)}
                        placeholder="Enter a strong new password"
                        className="w-full min-h-[42px] pl-3.5 pr-11 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowChangePw((v) => !v)}
                        aria-label={showChangePw ? 'Hide passwords' : 'Show passwords'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        {showChangePw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {newPasswordInput && (() => {
                      const s = evaluatePasswordStrength(newPasswordInput, 6);
                      return (
                        <div className="mt-1.5 space-y-1">
                          <div className="grid grid-cols-4 gap-1">
                            {[1, 2, 3, 4].map((idx) => (
                              <div
                                key={idx}
                                className={`h-1 rounded-full ${idx <= s.score ? s.barClass : 'bg-slate-200'}`}
                              />
                            ))}
                          </div>
                          <p className={`text-[11px] font-semibold ${s.textClass}`}>
                            Strength: {s.label}
                          </p>
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Confirm New Password
                    </label>
                    <input
                      type={showChangePw ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmNewPasswordInput}
                      onChange={(e) => setConfirmNewPasswordInput(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={changePwBusy}
                    onClick={handleChangePassword}
                    className="w-full min-h-[42px] rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                  >
                    {changePwBusy
                      ? 'Saving Password...'
                      : user.hasPassword
                        ? 'Update Password'
                        : 'Save Backup Password'}
                  </button>
                </div>
              )}
            </div>
            </>
          ) : tab === 'listings' ? (
            <div className="space-y-5">
              {/* Sponsored & Campaign Analytics Summary */}
              {mySponsoredStats &&
                (mySponsoredStats.campaigns.length > 0 ||
                  mySponsoredStats.sponsoredListings.length > 0) && (
                  <div className="p-3.5 rounded-xl bg-[#EAF3FF]/60 border border-[#C5DCFD] space-y-2.5">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[#14213D]">
                        Sponsored Performance
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {mySponsoredStats.sponsoredListings.map((sl) => (
                        <div
                          key={sl.key}
                          className="p-2.5 rounded-lg bg-white border border-[#C5DCFD] text-xs space-y-1"
                        >
                          <div className="font-bold text-[#14213D] truncate">{sl.title}</div>
                          <div className="flex items-center gap-3 text-[11px] text-[#64748B] tabular-nums">
                            <span>{sl.impressionsCount} impressions</span>
                            <span>{sl.clicksCount} clicks</span>
                            <span>{sl.views} views</span>
                          </div>
                        </div>
                      ))}
                      {mySponsoredStats.campaigns.map((camp) => (
                        <div
                          key={camp.id}
                          className="p-2.5 rounded-lg bg-white border border-[#C5DCFD] text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#14213D] truncate">{camp.title}</span>
                            <span className="text-[10px] font-bold uppercase text-[#1455B8]">
                              {camp.approvalStatus}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-[#64748B] tabular-nums">
                            <span>{camp.impressionsCount} impressions</span>
                            <span>{camp.clicksCount} clicks</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Inline Sponsorship Plan Selector -> Opens Central Checkout */}
              {sponsorTarget && (
                <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Sponsor &ldquo;{sponsorTarget.title}&rdquo;
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Boost this listing above regular posts with a SPONSORED badge. Pay securely via Paynow Zimbabwe or PayPal.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSponsorTarget(null)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-900"
                    >
                      Close
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {sponsorshipPlans.map((plan) => {
                      const active = (selectedPlanId || sponsorshipPlans[0]?.id) === plan.id;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlanId(plan.id)}
                          className={`p-2.5 rounded-lg border text-left transition-colors ${
                            active
                              ? 'border-[#1877F2] bg-white ring-1 ring-[#1877F2]'
                              : 'border-slate-200 bg-white/80 hover:bg-white'
                          }`}
                        >
                          <div className="text-xs font-bold text-slate-900">{plan.name}</div>
                          <div className="text-xs font-semibold text-[#1455B8] tabular-nums mt-0.5">
                            ${plan.priceUsd} USD · {plan.durationDays}d
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={!activeSponsorPlan}
                    onClick={() => setCheckoutOpen(true)}
                    className="w-full min-h-[42px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    Proceed to Secure Payment ({activeSponsorPlan ? `$${activeSponsorPlan.priceUsd} USD` : ''})
                  </button>
                </div>
              )}

              {listingsLoading ? (
                <p className="text-sm text-slate-500 py-6 text-center">Loading your advertisements...</p>
              ) : totalMyAds === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">
                  You haven&apos;t posted any Jobs, Market items, or Houses yet. Tap <strong>+ POST</strong> to submit your first ad.
                </p>
              ) : (
                <div className="space-y-3">
                  {[
                    ...myJobs.map((j) => ({ kind: 'job' as const, item: j })),
                    ...myMarket.map((m) => ({ kind: 'market' as const, item: m })),
                    ...myHouses.map((h) => ({ kind: 'house' as const, item: h })),
                  ].map(({ kind, item }) => {
                    const badge = APPROVAL_LABELS[item.approvalStatus] ?? APPROVAL_LABELS.pending;
                    const closedVal = kind === 'job' ? 'filled' : kind === 'market' ? 'sold' : 'rented';
                    const isClosed = item.lifecycleStatus === closedVal;
                    const delKey = `${kind}:${item.id}`;

                    return (
                      <div key={delKey} className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                {kind}
                              </span>
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                              {item.isSponsored && (
                                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                                  SPONSORED{item.sponsoredUntil ? ` until ${formatShortDate(item.sponsoredUntil)}` : ''}
                                </span>
                              )}
                            </div>
                            <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Posted {formatTimeAgo(item.createdAt)} · Status:{' '}
                              <strong className="text-slate-700 capitalize">{item.lifecycleStatus}</strong>
                            </p>
                          </div>
                        </div>

                        {item.moderationReason && (
                          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                            <strong>Admin note:</strong> {item.moderationReason}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {onEditListing && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                if (kind === 'job') onEditListing({ type: 'job', item: item as JobListing });
                                else if (kind === 'market')
                                  onEditListing({ type: 'market', item: item as MarketListing });
                                else onEditListing({ type: 'house', item: item as HouseListing });
                              }}
                              className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              Edit
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              handleLifecycleChange(kind, item.id, isClosed ? 'active' : closedVal)
                            }
                            className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700"
                          >
                            {isClosed ? 'Mark Active' : `Mark ${closedVal}`}
                          </button>

                          {!item.isSponsored && sponsorshipPlans.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setSponsorTarget({
                                  listingType: kind,
                                  listingId: item.id,
                                  title: item.title,
                                })
                              }
                              className="min-h-[34px] px-2.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Megaphone className="w-3.5 h-3.5" aria-hidden="true" />
                              Sponsor
                            </button>
                          )}

                          {confirmDelete === delKey ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteOwn(kind, item.id)}
                              className="min-h-[34px] px-2.5 rounded-md bg-red-600 text-white text-xs font-semibold ml-auto"
                            >
                              Confirm Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(delKey)}
                              className="min-h-[34px] px-2.5 rounded-md text-red-600 hover:bg-red-50 text-xs font-medium inline-flex items-center gap-1 ml-auto"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {myPayments.length > 0 && (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Sponsorship Payment Requests
                  </h3>
                  <div className="space-y-2">
                    {myPayments.map((p) => (
                      <div
                        key={p.id}
                        className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{p.listingTitle}</p>
                          <p className="text-slate-500 tabular-nums">
                            {p.paymentMethod} · Ref: {p.paymentReference} · ${p.amountUsd} ({p.durationDays}d)
                          </p>
                          {p.adminNote && <p className="text-slate-600 mt-0.5">{p.adminNote}</p>}
                        </div>
                        <span
                          className={`font-semibold uppercase text-[11px] shrink-0 ${
                            p.status === 'confirmed'
                              ? 'text-[#1455B8]'
                              : p.status === 'rejected'
                                ? 'text-red-600'
                                : p.status === 'expired'
                                  ? 'text-slate-500'
                                  : 'text-amber-700'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : tab === 'saved' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">
                  Your bookmarked Jobs, Houses, Marketplace items, and Social posts
                </p>
                <span className="text-xs font-semibold text-[#1455B8] tabular-nums">
                  {savedItems.length} saved
                </span>
              </div>

              {savedLoading ? (
                <p className="text-sm text-slate-500 py-8 text-center">Loading saved items...</p>
              ) : savedItems.length === 0 ? (
                <div className="p-6 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] text-center space-y-1">
                  <Bookmark className="w-6 h-6 text-[#64748B] mx-auto" aria-hidden="true" />
                  <p className="text-sm font-semibold text-[#14213D]">No saved items yet</p>
                  <p className="text-xs text-[#64748B]">
                    Tap the Bookmark icon on any Social post, Job, House, or Marketplace product to save it here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {savedItems.map((saved) => (
                    <div
                      key={`${saved.targetType}:${saved.targetId}`}
                      className="p-3 rounded-xl border border-[#E5EAF1] bg-white flex items-center gap-3"
                    >
                      {saved.imageUrl ? (
                        <img
                          src={saved.imageUrl}
                          alt={saved.title}
                          className="w-14 h-14 rounded-lg object-contain bg-[#F7F9FC] border border-[#E5EAF1] shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-lg bg-[#EAF3FF] border border-[#C5DCFD] text-[#1877F2] flex items-center justify-center shrink-0">
                          <Bookmark className="w-5 h-5" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#1455B8]">
                            {saved.targetType}
                          </span>
                          <span className="text-[11px] font-semibold text-[#14213D] tabular-nums">
                            {saved.priceLabel}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-[#14213D] truncate">{saved.title}</p>
                        <p className="text-xs text-[#64748B] truncate">{saved.subtitle}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenSavedItem && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenSavedItem(saved);
                              onClose();
                            }}
                            className="min-h-[36px] px-2.5 rounded-lg bg-[#EAF3FF] hover:bg-[#DCEBFF] text-[#1455B8] text-xs font-semibold whitespace-nowrap"
                          >
                            Open
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveSaved(saved.targetType, saved.targetId)}
                          aria-label="Remove saved item"
                          className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">
                  Recent moderation, verification, and sponsorship updates
                </p>
                <div className="flex items-center gap-3">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markNotificationsRead}
                      className="text-xs font-semibold text-[#1877F2] hover:underline inline-flex items-center gap-1"
                    >
                      <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Mark all read
                    </button>
                  )}
                  {notifications.some((n) => n.isRead) && (
                    <button
                      type="button"
                      onClick={() => void clearReadNotifications()}
                      className="text-xs font-semibold text-red-600 hover:underline inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Clear read
                    </button>
                  )}
                </div>
              </div>

              {notifications.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">No notifications yet.</p>
              ) : (
                <div className="space-y-2">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        if (!n.isRead) void markNotificationRead(n.id);
                        if (n.category === 'profile_reminder') setTab('profile');
                      }}
                      className={`w-full text-left p-3.5 rounded-xl border space-y-1 transition-colors ${
                        n.isRead ? 'bg-white border-[#E5EAF1] hover:bg-slate-50' : 'bg-[#EAF3FF]/60 border-[#C5DCFD] hover:bg-[#EAF3FF]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 inline-flex items-center gap-1.5">
                          {!n.isRead && <span className="w-2 h-2 rounded-full bg-[#E41E3F] shrink-0" />}
                          {n.title}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                          {formatTimeAgo(n.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{n.message}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {sponsorTarget && activeSponsorPlan && (
        <PaymentCheckoutModal
          isOpen={checkoutOpen}
          featureType={
            sponsorTarget.listingType === 'job'
              ? 'sponsored_job'
              : sponsorTarget.listingType === 'market'
                ? 'sponsored_market'
                : 'sponsored_house'
          }
          targetId={sponsorTarget.listingId}
          planOrPackageId={activeSponsorPlan.id}
          itemTitle={`${sponsorTarget.title} (${activeSponsorPlan.name})`}
          amountUsd={activeSponsorPlan.priceUsd}
          subtitle={`${activeSponsorPlan.durationDays}-day featured placement on BLUEYAD`}
          capabilities={paymentCapabilities}
          paymentInstructions={paymentInstructions}
          accent="emerald"
          onClose={() => setCheckoutOpen(false)}
          onSuccess={(msg) => {
            setCheckoutOpen(false);
            setSponsorTarget(null);
            setSuccessMsg(msg);
            onToast?.(msg);
            loadMyListings();
            onListingChanged?.();
          }}
        />
      )}
    </div>
  );
}
