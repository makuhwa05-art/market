import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  Ban,
  Bell,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileText,
  Flag,
  FolderTree,
  Globe,
  Heart,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Layers,
  Lock,
  LogIn,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { sendFirebasePasswordResetEmail } from '../lib/firebase';
import { evaluatePasswordStrength } from '../utils/passwordStrength';
import type {
  AdminAccount,
  AdminSocialPost,
  LegalPageItem,
  LegalPageSlug,
  DatingPackage,
  DatingProfilePrivate,
  DatingSubscription,
  FeedSortMode,
  HouseListing,
  JobListing,
  MarketListing,
  NotificationDeliveryLogItem,
  PaymentCapabilities,
  PaymentTransaction,
  PlatformConfig,
  SponsoredCampaignItem,
  SponsorshipPayment,
  SponsorshipPlan,
  TierUsageLimits,
  UserProfile,
  WalletTopupItem,
  WalletTransaction,
} from '../types';
import { ZIMBABWE_LOCATIONS } from '../types';
import { ALL_COUNTRIES } from '../data/locations';
import { SUPPORTED_LANGUAGES } from '../i18n/translations';
import { useAuth } from '../context/AuthContext';
import { resolveAssetUrl } from '../utils/assetResolver';
import { applySiteFavicon, validateBrandImageFile } from '../utils/branding';
import { compressImageFile } from '../utils/imageCompression';
import { formatShortDate, formatZimbabwePhoneDisplay } from '../utils/whatsapp';
import { AdminVerificationsTab } from './AdminVerificationsTab';

type AdminSection =
  | 'overview'
  | 'users'
  | 'verification'
  | 'listings'
  | 'dating'
  | 'topups'
  | 'transactions'
  | 'sponsorships'
  | 'reports'
  | 'categories'
  | 'admins'
  | 'config'
  | 'logs';

type AdminNavGroupId =
  | 'overview'
  | 'users'
  | 'content'
  | 'finance'
  | 'advertising'
  | 'settings';

const ADMIN_PAGE_SIZE = 15;

function AdminPaginationBar({
  page,
  totalItems,
  onPageChange,
}: {
  page: number;
  totalItems: number;
  onPageChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / ADMIN_PAGE_SIZE));
  if (totalItems <= ADMIN_PAGE_SIZE) return null;
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * ADMIN_PAGE_SIZE + 1;
  const end = Math.min(totalItems, safePage * ADMIN_PAGE_SIZE);
  return (
    <div className="px-4 py-3 border-t border-[#E5EAF1] bg-[#F7F9FC] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
      <span className="tabular-nums">
        Showing <strong className="text-[#14213D]">{start}–{end}</strong> of{' '}
        <strong className="text-[#14213D]">{totalItems}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="min-h-[34px] px-2.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-[#14213D] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>
        <span className="px-2 font-semibold text-[#14213D] tabular-nums">
          {safePage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="min-h-[34px] px-2.5 rounded-lg border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-[#14213D] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

interface OverviewResponse {
  stats: {
    totalUsers: number;
    verifiedUsers: number;
    unverifiedUsers?: number;
    pendingVerificationUsers: number;
    pendingAccounts?: number;
    approvedAccounts?: number;
    rejectedAccounts?: number;
    pendingIdSubmissions?: number;
    suspendedUsers: number;
    totalSocialPosts?: number;
    totalJobs: number;
    totalMarket: number;
    totalHouses: number;
    pendingListings: number;
    approvedListings: number;
    rejectedListings: number;
    activeSponsorships: number;
    pendingPayments: number;
    pendingSponsorPayments?: number;
    pendingTopups?: number;
    confirmedPayments: number;
    expiredSponsorships: number;
    sponsorshipRevenueUsd: number;
    datingMembers: number;
    pendingDatingProfiles: number;
    activeDatingSubscriptions: number;
    centralRevenueUsd: number;
    totalWalletBalanceUsd?: number;
    openReports: number;
  };
  recentLogs: AuditLogRow[];
}

interface AdminListingItem {
  type: 'job' | 'market' | 'house';
  id: number;
  userId: number | null;
  authorName: string;
  title: string;
  subtitle: string;
  location: string;
  priceLabel: string;
  whatsapp: string;
  approvalStatus: string;
  moderationReason: string | null;
  lifecycleStatus: string;
  isSponsored: boolean;
  sponsoredUntil: string | null;
  expiresAt: string | null;
  createdAt: string;
  raw: Record<string, unknown>;
}

interface AdminReportItem {
  id: number;
  listingType: 'job' | 'market' | 'house' | 'dating' | 'social';
  listingId: number;
  listingTitle: string;
  reporterName: string;
  reason: string;
  details: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  resolutionNote: string | null;
  createdAt: string;
}

interface RecoveryRequestRow {
  id: number;
  userId: number;
  email: string;
  userName: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdByAdminId: number | null;
  createdAt: string;
}

interface CategoryItem {
  id: number;
  section: 'job' | 'market' | 'house';
  name: string;
  isActive: boolean;
}

interface AuditLogRow {
  id: number;
  actorType: string;
  actorName: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  createdAt: string;
}

interface ActiveSponsoredSummary {
  type: 'job' | 'market' | 'house';
  id: number;
  title: string;
  authorName: string;
  approvalStatus: string;
  sponsoredUntil: string | null;
}

const ROLE_DEFAULTS: Record<string, string[]> = {
  super_admin: [
    'manage_users',
    'verify_users',
    'moderate_ads',
    'manage_dating',
    'manage_sponsorships',
    'manage_payments',
    'manage_reports',
    'manage_categories',
    'manage_admins',
    'view_logs',
    'manage_settings',
  ],
  moderator: ['moderate_ads', 'manage_dating', 'manage_reports'],
  user_manager: ['manage_users', 'verify_users'],
  sponsorship_manager: ['manage_sponsorships', 'manage_payments'],
};

function formatDateTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-ZW', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface AdminDashboardProps {
  adminToken: string | null;
  currentAdmin: AdminAccount | null;
  onAdminAuthenticated: (token: string, admin: AdminAccount, viaFirebase?: boolean) => void;
  onAdminSignOut: () => void;
  onExitAdmin: () => void;
  onImpersonateUser?: (token: string, targetUser: UserProfile) => Promise<void> | void;
}

export function AdminDashboard({
  adminToken,
  currentAdmin,
  onAdminAuthenticated,
  onAdminSignOut,
  onExitAdmin,
  onImpersonateUser,
}: AdminDashboardProps) {
  const { signInWithGoogle, getFirebaseIdToken, firebaseEmail } = useAuth();
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [viaEnv, setViaEnv] = useState(false);

  // Login / Bootstrap form state
  const [username, setUsername] = useState('makuhwa05@gmail.com');
  const [bootstrapEmail, setBootstrapEmail] = useState('makuhwa05@gmail.com');
  const [adminFullName, setAdminFullName] = useState('Super Administrator');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showAdminLoginPw, setShowAdminLoginPw] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authSuccess, setAuthSuccess] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [adminAuthMode, setAdminAuthMode] = useState<'login' | 'recovery'>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('adminResetToken') ? 'recovery' : 'login';
  });
  const [adminRecoveryStep, setAdminRecoveryStep] = useState<'request' | 'reset'>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('adminResetToken') ? 'reset' : 'request';
  });
  const [adminRecoveryEmail, setAdminRecoveryEmail] = useState('makuhwa05@gmail.com');
  const [adminRecoveryToken, setAdminRecoveryToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('adminResetToken')?.trim() || '';
  });
  const [adminRecoveryNewPw, setAdminRecoveryNewPw] = useState('');
  const [adminRecoveryConfirmPw, setAdminRecoveryConfirmPw] = useState('');
  const [showAdminRecoveryPw, setShowAdminRecoveryPw] = useState(false);
  const [adminRecoveryBusy, setAdminRecoveryBusy] = useState(false);
  const [adminEmailNotConfigured, setAdminEmailNotConfigured] = useState(false);
  const [adminGoogleMismatch, setAdminGoogleMismatch] = useState(false);

  // Signed-in Admin Change Password state
  const [myCurrentAdminPw, setMyCurrentAdminPw] = useState('');
  const [myNewAdminPw, setMyNewAdminPw] = useState('');
  const [myConfirmAdminPw, setMyConfirmAdminPw] = useState('');
  const [showMyAdminPw, setShowMyAdminPw] = useState(false);
  const [myAdminPwBusy, setMyAdminPwBusy] = useState(false);
  const [myAdminPwError, setMyAdminPwError] = useState('');
  const [myAdminPwSuccess, setMyAdminPwSuccess] = useState('');

  // Section & UI state
  const [section, setSection] = useState<AdminSection>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [contentSubTab, setContentSubTab] = useState<'listings' | 'social'>('listings');
  const [socialPosts, setSocialPosts] = useState<AdminSocialPost[]>([]);
  const [socialSearch, setSocialSearch] = useState('');
  const [listPage, setListPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Overview state
  const [overview, setOverview] = useState<OverviewResponse | null>(null);

  // Users & Verification state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userVerificationFilter, setUserVerificationFilter] = useState('all');
  const [inspectedUser, setInspectedUser] = useState<{
    user: UserProfile;
    jobs: JobListing[];
    market: MarketListing[];
    houses: HouseListing[];
    datingProfile?: DatingProfilePrivate | null;
    walletTransactions?: WalletTransaction[];
  } | null>(null);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserCity, setNewUserCity] = useState('Harare');
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserPhone, setEditUserPhone] = useState('');
  const [editUserWhatsapp, setEditUserWhatsapp] = useState('');
  const [editUserCity, setEditUserCity] = useState('Harare');
  const [editUserAvatar, setEditUserAvatar] = useState<string | null>(null);
  const [editUserDatingOptIn, setEditUserDatingOptIn] = useState<'unset' | 'yes' | 'no'>('unset');
  const [editUserVerifyNote, setEditUserVerifyNote] = useState('');
  const [verifyNoteByUser, setVerifyNoteByUser] = useState<Record<number, string>>({});
  const [walletModalUser, setWalletModalUser] = useState<UserProfile | null>(null);
  const [walletTxType, setWalletTxType] = useState<'credit' | 'debit'>('credit');
  const [walletAmount, setWalletAmount] = useState('10');
  const [walletNote, setWalletNote] = useState('');
  const [walletSubmitting, setWalletSubmitting] = useState(false);

  // Listings Moderation state
  const [listings, setListings] = useState<AdminListingItem[]>([]);
  const [listingTypeFilter, setListingTypeFilter] = useState<'all' | 'jobs' | 'market' | 'houses'>('all');
  const [listingApprovalFilter, setListingApprovalFilter] = useState('all');
  const [listingSearch, setListingSearch] = useState('');
  const [previewListing, setPreviewListing] = useState<AdminListingItem | null>(null);
  const [moderationDialog, setModerationDialog] = useState<{
    item: AdminListingItem;
    decision: 'reject' | 'request_correction';
  } | null>(null);
  const [moderationReason, setModerationReason] = useState('');
  const [editingListing, setEditingListing] = useState<AdminListingItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editLifecycle, setEditLifecycle] = useState('active');

  // Sponsorships & Payments state
  const [sponsorshipData, setSponsorshipData] = useState<{
    summary: {
      pendingPayments: number;
      confirmedPayments: number;
      expiredSponsorships: number;
      activeSponsoredPosts: number;
      totalRevenueUsd: number;
    };
    plans: SponsorshipPlan[];
    payments: SponsorshipPayment[];
    activeListings: ActiveSponsoredSummary[];
  } | null>(null);
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanDays, setNewPlanDays] = useState('7');
  const [newPlanPrice, setNewPlanPrice] = useState('5');
  const [paymentNoteById, setPaymentNoteById] = useState<Record<number, string>>({});

  // Reports state
  const [reports, setReports] = useState<AdminReportItem[]>([]);

  // Categories state
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [newCatSection, setNewCatSection] = useState<'job' | 'market' | 'house'>('job');
  const [newCatName, setNewCatName] = useState('');

  // Administrators state (Super Admin)
  const [adminAccounts, setAdminAccounts] = useState<AdminAccount[]>([]);
  const [allPermissions, setAllPermissions] = useState<string[]>([]);
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminFullName, setNewAdminFullName] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'moderator' | 'user_manager' | 'sponsorship_manager' | 'super_admin'>('moderator');
  const [newAdminPerms, setNewAdminPerms] = useState<string[]>(ROLE_DEFAULTS.moderator);
  const [editingAdminEmailId, setEditingAdminEmailId] = useState<number | null>(null);
  const [editingAdminEmailVal, setEditingAdminEmailVal] = useState('');

  // Logs & Settings state
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [siteName, setSiteName] = useState('BLUEYAD');
  const [siteTagline, setSiteTagline] = useState('CONNECT. DISCOVER. GROW.');
  const [adminEmail, setAdminEmail] = useState('makuhwa05@gmail.com');
  const [siteLogo, setSiteLogo] = useState<string | null>(null);
  const [siteFavicon, setSiteFavicon] = useState<string | null>(null);
  const [logoStatus, setLogoStatus] = useState('');
  const [faviconStatus, setFaviconStatus] = useState('');
  const [brandingSaving, setBrandingSaving] = useState(false);
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [listingExpiryDays, setListingExpiryDays] = useState('30');
  const [supportWaEnabled, setSupportWaEnabled] = useState(false);
  const [supportWaNumber, setSupportWaNumber] = useState('');
  const [supportWaLink, setSupportWaLink] = useState('');
  const [supportWaMessage, setSupportWaMessage] = useState(
    'Hello BLUEYAD Support, I need assistance with my account.'
  );
  const [paypalDiagLoading, setPaypalDiagLoading] = useState(false);
  const [paypalDiagResults, setPaypalDiagResults] = useState<Array<{
    mode: 'live';
    configured: boolean;
    connected: boolean;
    webhookConfigured: boolean;
    apiBase: string;
    message: string;
  }> | null>(null);
  const [legalPagesDraft, setLegalPagesDraft] = useState<Record<LegalPageSlug, string>>({
    terms: '',
    privacy: '',
    cookies: '',
    guidelines: '',
  });
  const [activeLegalTab, setActiveLegalTab] = useState<LegalPageSlug>('terms');
  const [legalSaving, setLegalSaving] = useState(false);
  const [waSaving, setWaSaving] = useState(false);
  const [remindingPhotos, setRemindingPhotos] = useState(false);

  // Dating / Singles Management state
  const [datingSearch, setDatingSearch] = useState('');
  const [datingGenderFilter, setDatingGenderFilter] = useState('all');
  const [datingApprovalFilter, setDatingApprovalFilter] = useState('all');
  const [datingCountryFilter, setDatingCountryFilter] = useState('');
  const [datingCityFilter, setDatingCityFilter] = useState('');
  const [datingData, setDatingData] = useState<{
    summary: {
      totalMembers: number;
      pendingApproval: number;
      maleCount: number;
      femaleCount: number;
      activeSubscriptions: number;
      expiredSubscriptions: number;
      totalSelections: number;
      openDatingReports: number;
    };
    profiles: DatingProfilePrivate[];
    packages: DatingPackage[];
    subscriptions: DatingSubscription[];
    selections: Array<{
      id: number;
      chooserName: string;
      targetName: string;
      targetCity: string;
      createdAt: string;
    }>;
    reports: AdminReportItem[];
    settings: {
      datingEnabled: boolean;
      datingRequireApproval: boolean;
      datingAllowHivDisclosure: boolean;
    };
  } | null>(null);
  const [datingPackageEdits, setDatingPackageEdits] = useState<
    Record<
      number,
      {
        name: string;
        description: string;
        priceUsd: string;
        minSelections: string;
        maxSelections: string;
        durationDays: string;
        isUnlimited: boolean;
        isActive: boolean;
      }
    >
  >({});
  const [datingRejectDialog, setDatingRejectDialog] = useState<{
    profile: DatingProfilePrivate;
    reason: string;
  } | null>(null);

  // Phase 3 Platform Configuration & Sponsored Campaigns state
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig | null>(null);
  const [platformIntegrations, setPlatformIntegrations] = useState<{
    geminiConfigured: boolean;
    paynowConfigured: boolean;
    paypalConfigured: boolean;
  } | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [campaigns, setCampaigns] = useState<SponsoredCampaignItem[]>([]);
  const [newCampTitle, setNewCampTitle] = useState('');
  const [newCampDesc, setNewCampDesc] = useState('');
  const [newCampImage, setNewCampImage] = useState('');
  const [newCampCtaUrl, setNewCampCtaUrl] = useState('');
  const [newCampCtaLabel, setNewCampCtaLabel] = useState('Learn More');
  const [newCampCountry, setNewCampCountry] = useState('All');
  const [newCampCity, setNewCampCity] = useState('All');
  const [newCampPrice, setNewCampPrice] = useState('10');
  const [newCampDays, setNewCampDays] = useState('14');
  const [savingCampaign, setSavingCampaign] = useState(false);

  // Central Payments Console state
  const [txSearch, setTxSearch] = useState('');
  const [txFeatureFilter, setTxFeatureFilter] = useState('all');
  const [txGatewayFilter, setTxGatewayFilter] = useState('all');
  const [txStatusFilter, setTxStatusFilter] = useState('all');
  const [txData, setTxData] = useState<{
    capabilities: PaymentCapabilities;
    summary: {
      totalRevenueUsd: number;
      refundedRevenueUsd: number;
      pendingCount: number;
      paidCount: number;
      failedCount: number;
      refundedCount: number;
      revenueByFeature: {
        dating_package: number;
        sponsored_job: number;
        sponsored_market: number;
        sponsored_house: number;
        wallet_topup?: number;
      };
      revenueByGateway: {
        paynow: number;
        paypal: number;
        manual: number;
        wallet?: number;
      };
    };
    transactions: PaymentTransaction[];
  } | null>(null);
  const [txNoteById, setTxNoteById] = useState<Record<number, string>>({});
  const [refundDialog, setRefundDialog] = useState<{
    tx: PaymentTransaction;
    reason: string;
  } | null>(null);

  // Wallet Top-Ups Approval Queue state
  const [topupSearch, setTopupSearch] = useState('');
  const [topupStatusFilter, setTopupStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'failed'>('pending');
  const [topupData, setTopupData] = useState<{
    summary: {
      pendingCount: number;
      approvedCount: number;
      rejectedCount: number;
      failedCount: number;
      approvedVolumeUsd: number;
    };
    topups: WalletTopupItem[];
  } | null>(null);
  const [topupNoteById, setTopupNoteById] = useState<Record<number, string>>({});
  const [topupRejectDialog, setTopupRejectDialog] = useState<{
    topup: WalletTopupItem;
    reason: string;
  } | null>(null);
  const [topupProofPreview, setTopupProofPreview] = useState<string | null>(null);

  // Account Recovery Support state
  const [recoveryRequests, setRecoveryRequests] = useState<RecoveryRequestRow[]>([]);
  const [issuedRecovery, setIssuedRecovery] = useState<{
    email: string;
    token: string;
    expiresAt: string;
  } | null>(null);
  const [impersonatingUserId, setImpersonatingUserId] = useState<number | null>(null);

  // Notification Delivery Status Logs state
  const [notificationChannelFilter, setNotificationChannelFilter] = useState<'all' | 'in_app' | 'email' | 'whatsapp'>('all');
  const [notificationLogsData, setNotificationLogsData] = useState<{
    logs: NotificationDeliveryLogItem[];
    integrations: {
      emailConfigured: boolean;
      emailProvider?: 'resend' | 'smtp' | 'none';
      emailProviderLabel?: string;
      whatsappConfigured: boolean;
    };
  } | null>(null);
  const [testEmailBusy, setTestEmailBusy] = useState(false);
  const [testEmailStatus, setTestEmailStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data) => {
        setConfigured(Boolean(data.configured));
        setViaEnv(Boolean(data.viaEnv));
      })
      .catch(() => {
        setAuthError('Unable to reach server.');
      })
      .finally(() => setStatusLoading(false));

    fetch('/api/meta', { cache: 'no-store' })
      .then((r) => r.json())
      .then((meta) => {
        if (meta.siteName) setSiteName(meta.siteName);
        if (meta.siteTagline) setSiteTagline(meta.siteTagline);
        if (meta.siteLogo !== undefined) setSiteLogo(meta.siteLogo || null);
        if (meta.siteFavicon !== undefined) setSiteFavicon(meta.siteFavicon || null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const label = siteName || 'BLUEYAD';
    document.title = `${label} — Admin`;
    if (siteFavicon) {
      applySiteFavicon(siteFavicon);
    }
  }, [siteName, siteFavicon]);

  const hasPerm = useCallback(
    (perm: string): boolean => {
      if (!currentAdmin) return false;
      if (currentAdmin.role === 'super_admin') return true;
      return currentAdmin.permissions.includes(perm);
    },
    [currentAdmin]
  );

  const adminHeaders = useCallback((): Record<string, string> => {
    return adminToken ? { Authorization: `Bearer ${adminToken}` } : {};
  }, [adminToken]);

  const handleSendTestEmail = useCallback(async () => {
    if (testEmailBusy) return;
    setTestEmailBusy(true);
    setTestEmailStatus(null);
    try {
      const res = await fetch('/api/admin/email/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setTestEmailStatus({
          ok: false,
          text: data.error || 'Could not send test email.',
        });
      } else {
        setTestEmailStatus({
          ok: true,
          text: data.message || 'Test email sent successfully.',
        });
      }
    } catch {
      setTestEmailStatus({ ok: false, text: 'Network error while sending test email.' });
    } finally {
      setTestEmailBusy(false);
    }
  }, [testEmailBusy, adminHeaders]);

  const loadSectionData = useCallback(async () => {
    if (!adminToken) return;
    setLoading(true);
    setError('');
    try {
      if (section === 'overview') {
        const res = await fetch('/api/admin/overview', { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load overview');
        setOverview(data);
      } else if (section === 'users' || section === 'verification') {
        const params = new URLSearchParams();
        if (userSearch.trim()) params.set('q', userSearch.trim());
        const verFilter =
          section === 'verification'
            ? userVerificationFilter === 'all'
              ? 'all'
              : userVerificationFilter
            : 'all';
        if (verFilter !== 'all') params.set('verification', verFilter);
        const reqs: Promise<Response>[] = [
          fetch(`/api/admin/users?${params.toString()}`, { headers: adminHeaders() }),
        ];
        if (section === 'users' && hasPerm('manage_users')) {
          reqs.push(fetch('/api/admin/recovery', { headers: adminHeaders() }));
        }
        const results = await Promise.all(reqs);
        const data = await results[0].json();
        if (!results[0].ok) throw new Error(data.error || 'Failed to load users');
        setUsers(data.users ?? []);
        if (results[1]) {
          const recData = await results[1].json().catch(() => ({}));
          if (results[1].ok) {
            setRecoveryRequests(recData.requests ?? []);
          }
        }
      } else if (section === 'listings') {
        if (contentSubTab === 'social') {
          const params = new URLSearchParams();
          if (socialSearch.trim()) params.set('q', socialSearch.trim());
          const res = await fetch(`/api/admin/social?${params.toString()}`, { headers: adminHeaders() });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to load Social posts');
          setSocialPosts(data.posts ?? []);
        } else {
          const params = new URLSearchParams({
            type: listingTypeFilter,
            approval: listingApprovalFilter,
          });
          if (listingSearch.trim()) params.set('q', listingSearch.trim());
          const res = await fetch(`/api/admin/listings?${params.toString()}`, { headers: adminHeaders() });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Failed to load advertisements');
          setListings(data.items ?? []);
        }
      } else if (section === 'sponsorships') {
        const res = await fetch('/api/admin/sponsorships', { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load sponsorship dashboard');
        setSponsorshipData(data);
      } else if (section === 'reports') {
        const res = await fetch('/api/admin/reports', { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load reports');
        setReports(data.reports ?? []);
      } else if (section === 'categories') {
        const res = await fetch('/api/admin/categories', { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load categories');
        setCategories(data.categories ?? []);
      } else if (section === 'admins') {
        const res = await fetch('/api/admin/admins', { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load administrators');
        setAdminAccounts(data.admins ?? []);
        setAllPermissions(data.allPermissions ?? ROLE_DEFAULTS.super_admin);
      } else if (section === 'dating') {
        const params = new URLSearchParams({
          gender: datingGenderFilter,
          approvalStatus: datingApprovalFilter,
        });
        if (datingSearch.trim()) params.set('q', datingSearch.trim());
        if (datingCountryFilter.trim()) params.set('country', datingCountryFilter.trim());
        if (datingCityFilter.trim()) params.set('city', datingCityFilter.trim());
        const res = await fetch(`/api/admin/dating/overview?${params.toString()}`, {
          headers: adminHeaders(),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load dating management console');
        setDatingData(data);
        const editMap: Record<
          number,
          {
            name: string;
            description: string;
            priceUsd: string;
            minSelections: string;
            maxSelections: string;
            durationDays: string;
            isUnlimited: boolean;
            isActive: boolean;
          }
        > = {};
        for (const p of (data.packages ?? []) as DatingPackage[]) {
          editMap[p.id] = {
            name: p.name,
            description: p.description || '',
            priceUsd: String(p.priceUsd),
            minSelections: String(p.minSelections ?? 1),
            maxSelections: p.maxSelections !== null ? String(p.maxSelections) : '',
            durationDays: p.durationDays !== null ? String(p.durationDays) : '',
            isUnlimited: Boolean(p.isUnlimited),
            isActive: Boolean(p.isActive),
          };
        }
        setDatingPackageEdits(editMap);
      } else if (section === 'topups') {
        const params = new URLSearchParams({
          status: topupStatusFilter,
        });
        if (topupSearch.trim()) params.set('q', topupSearch.trim());
        const res = await fetch(`/api/admin/wallet/topups?${params.toString()}`, {
          headers: adminHeaders(),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load wallet top-ups');
        setTopupData(data);
      } else if (section === 'transactions') {
        const params = new URLSearchParams({
          featureType: txFeatureFilter,
          gateway: txGatewayFilter,
          status: txStatusFilter,
        });
        if (txSearch.trim()) params.set('q', txSearch.trim());
        const res = await fetch(`/api/admin/transactions?${params.toString()}`, {
          headers: adminHeaders(),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load central payment transactions');
        setTxData(data);
      } else if (section === 'config') {
        const reqs: Promise<Response>[] = [];
        const canCfg = hasPerm('manage_settings');
        const canCamp = hasPerm('manage_sponsorships') || hasPerm('manage_settings');
        if (canCfg) reqs.push(fetch('/api/admin/platform-config', { headers: adminHeaders() }));
        if (canCamp) reqs.push(fetch('/api/admin/sponsored-campaigns', { headers: adminHeaders() }));
        const results = await Promise.all(reqs);
        let idx = 0;
        if (canCfg) {
          const cfgRes = results[idx++];
          const cfgData = await cfgRes.json();
          if (!cfgRes.ok) throw new Error(cfgData.error || 'Failed to load platform configuration');
          setPlatformConfig(cfgData.config);
          setPlatformIntegrations(cfgData.integrations ?? null);
        }
        if (canCamp) {
          const campRes = results[idx++];
          const campData = await campRes.json();
          if (campRes.ok) setCampaigns(campData.campaigns ?? []);
        }
      } else if (section === 'logs') {
        const reqs: Promise<Response>[] = [];
        const canLogs = hasPerm('view_logs');
        const canSettings = hasPerm('manage_settings');
        if (canLogs) {
          reqs.push(fetch('/api/admin/logs', { headers: adminHeaders() }));
          reqs.push(
            fetch(`/api/admin/notification-logs?channel=${encodeURIComponent(notificationChannelFilter)}`, {
              headers: adminHeaders(),
            })
          );
        }
        if (canSettings) reqs.push(fetch('/api/admin/settings', { headers: adminHeaders() }));
        const results = await Promise.all(reqs);
        let idx = 0;
        if (canLogs) {
          const d = await results[idx++].json();
          setLogs(d.logs ?? []);
          const nl = await results[idx++].json();
          setNotificationLogsData(nl);
        }
        if (canSettings) {
          const d = await results[idx++].json();
          setSiteName(d.siteName || 'BLUEYAD');
          setSiteTagline(d.siteTagline || 'CONNECT. DISCOVER. GROW.');
          setAdminEmail(d.adminEmail || 'makuhwa05@gmail.com');
          setSiteLogo(d.siteLogo || null);
          setSiteFavicon(d.siteFavicon || null);
          setPaymentInstructions(d.paymentInstructions ?? '');
          setListingExpiryDays(String(d.listingExpiryDays ?? 30));
          if (d.supportWhatsapp) {
            setSupportWaEnabled(Boolean(d.supportWhatsapp.enabled));
            setSupportWaNumber(d.supportWhatsapp.number || '');
            setSupportWaLink(d.supportWhatsapp.link || '');
            setSupportWaMessage(
              d.supportWhatsapp.message || 'Hello BLUEYAD Support, I need assistance with my account.'
            );
          }
          if (Array.isArray(d.legalPages)) {
            const nextDraft: Record<LegalPageSlug, string> = {
              terms: '',
              privacy: '',
              cookies: '',
              guidelines: '',
            };
            for (const p of d.legalPages as LegalPageItem[]) {
              if (p.slug in nextDraft) nextDraft[p.slug] = p.content || '';
            }
            setLegalPagesDraft(nextDraft);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading admin data');
    } finally {
      setLoading(false);
    }
  }, [
    adminToken,
    section,
    contentSubTab,
    socialSearch,
    userSearch,
    userVerificationFilter,
    listingTypeFilter,
    listingApprovalFilter,
    listingSearch,
    datingSearch,
    datingGenderFilter,
    datingApprovalFilter,
    datingCountryFilter,
    datingCityFilter,
    topupSearch,
    topupStatusFilter,
    txSearch,
    txFeatureFilter,
    txGatewayFilter,
    txStatusFilter,
    notificationChannelFilter,
    adminHeaders,
    hasPerm,
  ]);

  useEffect(() => {
    setListPage(1);
    setConfirmDeleteKey(null);
  }, [
    section,
    contentSubTab,
    socialSearch,
    userSearch,
    userVerificationFilter,
    listingTypeFilter,
    listingApprovalFilter,
    listingSearch,
    datingSearch,
    datingGenderFilter,
    datingApprovalFilter,
    datingCountryFilter,
    datingCityFilter,
    topupSearch,
    topupStatusFilter,
    txSearch,
    txFeatureFilter,
    txGatewayFilter,
    txStatusFilter,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadSectionData();
    }, 100);
    return () => clearTimeout(timer);
  }, [loadSectionData]);

  // Auth Handlers
  const handleAdminBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (passcode.trim().length < 8) {
      setAuthError('Super Admin password must be at least 8 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim().toLowerCase(),
          email: bootstrapEmail.trim().toLowerCase(),
          fullName: adminFullName.trim(),
          passcode: passcode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Setup failed.');
        return;
      }
      onAdminAuthenticated(data.token, data.admin, false);
      setConfigured(true);
      setPasscode('');
      setConfirmPasscode('');
    } catch {
      setAuthError('Network error during setup.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: username.trim().toLowerCase(),
          passcode: passcode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Invalid credentials.');
        return;
      }
      onAdminAuthenticated(data.token, data.admin, false);
      setSection('overview');
      setPasscode('');
    } catch {
      setAuthError('Network error signing in.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleGoogleAdminLogin = async (forceAccountPicker = false) => {
    setAuthError('');
    setAuthSuccess('');
    setAdminGoogleMismatch(false);
    setAuthSubmitting(true);
    try {
      let idToken = forceAccountPicker ? null : await getFirebaseIdToken();
      if (!idToken) {
        const picked = await signInWithGoogle();
        if (!picked) return;
        idToken = await getFirebaseIdToken();
      }
      if (!idToken) {
        setAuthError('Google sign-in did not complete.');
        return;
      }
      const res = await fetch('/api/admin/firebase-login', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403) {
          setAdminGoogleMismatch(true);
        }
        setAuthError(data.error || 'This Google email does not have Admin access.');
        return;
      }
      onAdminAuthenticated(data.token, data.admin, true);
      setSection('overview');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google admin sign-in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    setAdminEmailNotConfigured(false);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminRecoveryEmail.trim())) {
      setAuthError('Enter a valid administrator email address.');
      return;
    }
    setAdminRecoveryBusy(true);
    try {
      const res = await fetch('/api/admin/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminRecoveryEmail.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(data.error || 'Unable to submit administrator recovery request.');
        return;
      }
      const configuredEmail = data.emailConfigured !== false;
      setAdminEmailNotConfigured(!configuredEmail);
      setAuthSuccess(
        configuredEmail
          ? data.message ||
              'If an active administrator account matches that email, recovery instructions have been emailed.'
          : 'Recovery request logged. Automated email delivery is not configured yet—use Google Admin Sign-In below or configure RESEND_API_KEY and EMAIL_FROM on the server.'
      );
    } catch {
      setAuthError('Network error submitting administrator recovery request.');
    } finally {
      setAdminRecoveryBusy(false);
    }
  };

  const handleAdminFirebaseResetEmail = async () => {
    setAuthError('');
    setAuthSuccess('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminRecoveryEmail.trim())) {
      setAuthError('Enter your administrator email above first.');
      return;
    }
    setAdminRecoveryBusy(true);
    try {
      const result = await sendFirebasePasswordResetEmail(adminRecoveryEmail.trim());
      if (!result.ok) {
        setAuthError(result.error || 'Could not send Firebase reset email.');
        return;
      }
      setAuthSuccess(
        'If a Firebase Email/Password account exists for that email, a reset link has been sent.'
      );
    } finally {
      setAdminRecoveryBusy(false);
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthSuccess('');
    if (adminRecoveryToken.trim().length < 16) {
      setAuthError('Enter the full administrator recovery token.');
      return;
    }
    if (adminRecoveryNewPw.length < 8) {
      setAuthError('Administrator password must be at least 8 characters.');
      return;
    }
    if (adminRecoveryNewPw !== adminRecoveryConfirmPw) {
      setAuthError('Passwords do not match.');
      return;
    }
    setAdminRecoveryBusy(true);
    try {
      const res = await fetch('/api/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: adminRecoveryToken.trim(),
          newPassword: adminRecoveryNewPw,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(data.error || 'Could not reset administrator password.');
        return;
      }
      setAuthSuccess(
        data.message || 'Administrator password updated. Sign in below with your new password.'
      );
      setAdminRecoveryToken('');
      setAdminRecoveryNewPw('');
      setAdminRecoveryConfirmPw('');
      setAdminRecoveryStep('request');
      setAdminAuthMode('login');
      if (window.location.search.includes('adminResetToken=')) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {
      setAuthError('Network error resetting administrator password.');
    } finally {
      setAdminRecoveryBusy(false);
    }
  };

  const handleChangeMyAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMyAdminPwError('');
    setMyAdminPwSuccess('');
    if (!myCurrentAdminPw) {
      setMyAdminPwError('Enter your current administrator password.');
      return;
    }
    if (myNewAdminPw.length < 8) {
      setMyAdminPwError('New administrator password must be at least 8 characters.');
      return;
    }
    if (myNewAdminPw !== myConfirmAdminPw) {
      setMyAdminPwError('New passwords do not match.');
      return;
    }
    setMyAdminPwBusy(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          currentPassword: myCurrentAdminPw,
          newPassword: myNewAdminPw,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMyAdminPwError(data.error || 'Could not update administrator password.');
        return;
      }
      if (typeof data.token === 'string' && data.admin) {
        onAdminAuthenticated(data.token, data.admin, false);
      }
      setMyCurrentAdminPw('');
      setMyNewAdminPw('');
      setMyConfirmAdminPw('');
      setMyAdminPwSuccess(data.message || 'Administrator password updated.');
    } catch {
      setMyAdminPwError('Network error updating administrator password.');
    } finally {
      setMyAdminPwBusy(false);
    }
  };

  // User Actions
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        fullName: newUserName,
        email: newUserEmail,
        phone: newUserPhone,
        whatsapp: newUserPhone,
        city: newUserCity,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not create user.');
      return;
    }
    setCreateUserOpen(false);
    setNewUserName('');
    setNewUserEmail('');
    setNewUserPhone('');
    setNotice(`Created user profile for ${data.user.fullName}.`);
    loadSectionData();
  };

  const openEditUserModal = (u: UserProfile) => {
    setEditingUser(u);
    setEditUserName(u.fullName);
    setEditUserEmail(u.email);
    setEditUserPhone(u.phone);
    setEditUserWhatsapp(u.whatsapp);
    setEditUserCity(u.city || 'Harare');
    setEditUserAvatar(u.avatar ?? null);
    setEditUserDatingOptIn(u.datingOptIn ?? 'unset');
    setEditUserVerifyNote(u.verificationNote ?? '');
  };

  const handleEditUserAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 512,
        quality: 0.84,
        maxBytes: 120 * 1024,
      });
      setEditUserAvatar(compressed.dataUrl);
    } catch {
      setError('Could not process selected photo.');
    }
    e.target.value = '';
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setError('');
    const res = await fetch(`/api/admin/users/${editingUser.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        fullName: editUserName,
        email: editUserEmail,
        phone: editUserPhone,
        whatsapp: editUserWhatsapp,
        city: editUserCity,
        avatar: editUserAvatar,
        datingOptIn: editUserDatingOptIn,
        verificationNote: editUserVerifyNote,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Failed to update user.');
      return;
    }
    if (inspectedUser && inspectedUser.user.id === editingUser.id) {
      setInspectedUser((prev) => (prev ? { ...prev, user: data.user } : null));
    }
    setEditingUser(null);
    setNotice(`Updated profile for ${data.user.fullName}.`);
    loadSectionData();
  };

  const openWalletModal = (u: UserProfile) => {
    setWalletModalUser(u);
    setWalletTxType('credit');
    setWalletAmount('10');
    setWalletNote('');
  };

  const handleWalletSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walletModalUser) return;
    setError('');
    setWalletSubmitting(true);
    try {
      const res = await fetch(`/api/admin/users/${walletModalUser.id}/wallet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          type: walletTxType,
          amountUsd: Number(walletAmount),
          note: walletNote.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to update wallet.');
        return;
      }
      if (inspectedUser && inspectedUser.user.id === walletModalUser.id) {
        setInspectedUser((prev) =>
          prev
            ? {
                ...prev,
                user: data.user,
                walletTransactions: [data.transaction, ...(prev.walletTransactions ?? [])],
              }
            : null
        );
      }
      setNotice(
        `${walletTxType === 'credit' ? 'Added' : 'Debited'} $${Number(walletAmount).toFixed(2)} USD ${
          walletTxType === 'credit' ? 'to' : 'from'
        } ${data.user.fullName}'s wallet. New balance: $${Number(data.user.walletBalanceUsd ?? 0).toFixed(2)} USD.`
      );
      setWalletModalUser(null);
      loadSectionData();
    } catch {
      setError('Network error updating wallet balance.');
    } finally {
      setWalletSubmitting(false);
    }
  };

  const handleToggleUserStatus = async (userRow: UserProfile) => {
    const nextStatus = userRow.accountStatus === 'suspended' ? 'active' : 'suspended';
    const res = await fetch(`/api/admin/users/${userRow.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ accountStatus: nextStatus }),
    });
    if (res.ok) {
      const data = await res.json();
      if (inspectedUser && inspectedUser.user.id === userRow.id) {
        setInspectedUser((prev) => (prev ? { ...prev, user: data.user } : null));
      }
      setNotice(`${userRow.fullName} is now ${nextStatus}.`);
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to update user status.');
    }
  };

  const handleChangeVerification = async (
    userRow: UserProfile,
    verificationStatus: 'verified' | 'unverified' | 'pending' | 'suspended'
  ) => {
    const note = verifyNoteByUser[userRow.id] ?? '';
    const res = await fetch(`/api/admin/users/${userRow.id}/verification`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ verificationStatus, note }),
    });
    if (res.ok) {
      const data = await res.json();
      if (inspectedUser && inspectedUser.user.id === userRow.id) {
        setInspectedUser((prev) => (prev ? { ...prev, user: data.user } : null));
      }
      setNotice(`Verification for ${userRow.fullName} updated to "${verificationStatus}".`);
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Failed to update verification.');
    }
  };

  const handleDeleteUser = async (userId: number) => {
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) {
      setConfirmDeleteKey(null);
      setInspectedUser(null);
      setNotice('User account and associated listings removed.');
      loadSectionData();
    }
  };

  const handleInspectUser = async (userId: number) => {
    const res = await fetch(`/api/admin/users/${userId}`, { headers: adminHeaders() });
    if (res.ok) {
      const data = await res.json();
      setInspectedUser(data);
    }
  };

  const handleApproveFromInspect = async (type: 'job' | 'market' | 'house', id: number, title: string) => {
    const res = await fetch(`/api/admin/listings/${type}/${id}/moderate`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ decision: 'approve' }),
    });
    if (res.ok) {
      setNotice(`Approved ${type} advert "${title}".`);
      if (inspectedUser) {
        handleInspectUser(inspectedUser.user.id);
      }
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not approve listing.');
    }
  };

  const handleApproveDatingFromInspect = async (profileId: number) => {
    const res = await fetch(`/api/admin/dating/profiles/${profileId}/moderate`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ decision: 'approve' }),
    });
    if (res.ok) {
      setNotice('Approved Singles dating profile.');
      if (inspectedUser) {
        handleInspectUser(inspectedUser.user.id);
      }
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not approve Singles profile.');
    }
  };

  // Listing Moderation Actions
  const handleModerateListing = async (
    item: AdminListingItem,
    decision: 'approve' | 'reject' | 'request_correction',
    reason?: string
  ) => {
    const res = await fetch(`/api/admin/listings/${item.type}/${item.id}/moderate`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ decision, reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Moderation action failed.');
      return;
    }
    setModerationDialog(null);
    setModerationReason('');
    setNotice(`"${item.title}" marked as ${data.approvalStatus}. Author notified.`);
    loadSectionData();
  };

  const handleSaveEditedListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingListing) return;
    const res = await fetch(`/api/admin/listings/${editingListing.type}/${editingListing.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        title: editTitle,
        description: editDescription,
        lifecycleStatus: editLifecycle,
      }),
    });
    if (res.ok) {
      setEditingListing(null);
      setNotice('Listing changes saved.');
      loadSectionData();
    }
  };

  const handleDeleteListing = async (type: string, id: number) => {
    const res = await fetch(`/api/admin/listings/${type}/${id}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) {
      setConfirmDeleteKey(null);
      setPreviewListing(null);
      setNotice('Advertisement deleted.');
      loadSectionData();
    }
  };

  const handlePurgeExpired = async () => {
    const res = await fetch('/api/admin/listings/expired', {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    const data = await res.json();
    if (res.ok) {
      setNotice(`Removed ${data.removed ?? 0} expired advertisement(s).`);
      loadSectionData();
    }
  };

  // Sponsorship & Payment Actions
  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/sponsorship-plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        name: newPlanName,
        durationDays: Number(newPlanDays),
        priceUsd: Number(newPlanPrice),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Failed to add sponsorship plan.');
      return;
    }
    setNewPlanName('');
    setNotice(`Added sponsorship plan "${data.plan.name}".`);
    loadSectionData();
  };

  const handleTogglePlan = async (plan: SponsorshipPlan) => {
    const res = await fetch(`/api/admin/sponsorship-plans/${plan.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ isActive: !plan.isActive }),
    });
    if (res.ok) {
      loadSectionData();
    }
  };

  const handleProcessPayment = async (payment: SponsorshipPayment, action: 'confirm' | 'reject') => {
    const adminNote = paymentNoteById[payment.id] ?? '';
    const res = await fetch(`/api/admin/payments/${payment.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ action, adminNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Could not process payment.');
      return;
    }
    setNotice(
      action === 'confirm'
        ? `Confirmed $${payment.amountUsd} payment and activated ${payment.durationDays}-day sponsorship for "${payment.listingTitle}".`
        : `Rejected payment reference "${payment.paymentReference}".`
    );
    loadSectionData();
  };

  // Reports Actions
  const handleReportStatus = async (reportId: number, status: 'resolved' | 'dismissed') => {
    const res = await fetch(`/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      loadSectionData();
    }
  };

  // Categories Actions
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ section: newCatSection, name: newCatName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not create category.');
      return;
    }
    setNewCatName('');
    setNotice(`Added category "${data.category.name}".`);
    loadSectionData();
  };

  const handleDeleteCategory = async (id: number) => {
    const res = await fetch(`/api/admin/categories/${id}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) loadSectionData();
  };

  // Administrators Actions
  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/admin/admins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        username: newAdminUsername,
        email: newAdminEmail.trim().toLowerCase(),
        fullName: newAdminFullName,
        password: newAdminPassword,
        role: newAdminRole,
        permissions: newAdminPerms,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not create administrator.');
      return;
    }
    setNewAdminUsername('');
    setNewAdminEmail('');
    setNewAdminFullName('');
    setNewAdminPassword('');
    setNotice(`Created ${data.admin.role} account "${data.admin.username}".`);
    loadSectionData();
  };

  const handleSaveAdminEmail = async (acc: AdminAccount) => {
    setError('');
    const res = await fetch(`/api/admin/admins/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ email: editingAdminEmailVal.trim().toLowerCase() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not update administrator email.');
      return;
    }
    if (adminToken && currentAdmin && acc.id === currentAdmin.id) {
      onAdminAuthenticated(adminToken, data.admin);
    }
    setEditingAdminEmailId(null);
    setEditingAdminEmailVal('');
    setNotice(`Updated email for "${acc.username}" to ${data.admin.email || 'none'}.`);
    loadSectionData();
  };

  const handleToggleAdminActive = async (acc: AdminAccount) => {
    const res = await fetch(`/api/admin/admins/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ isActive: !acc.isActive }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not update administrator.');
      return;
    }
    loadSectionData();
  };

  const handleToggleAdminPermission = async (acc: AdminAccount, perm: string) => {
    const nextPerms = acc.permissions.includes(perm)
      ? acc.permissions.filter((p) => p !== perm)
      : [...acc.permissions, perm];
    const res = await fetch(`/api/admin/admins/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ permissions: nextPerms }),
    });
    if (res.ok) loadSectionData();
  };

  // Settings & Backup
  const handleUploadBrandLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    const validationErr = validateBrandImageFile(file, { maxInputMb: 8, label: 'Logo' });
    if (validationErr) {
      setError(validationErr);
      e.target.value = '';
      return;
    }
    try {
      const result = await compressImageFile(file, {
        maxDimension: 600,
        quality: 0.92,
        maxBytes: 420 * 1024,
        preserveTransparency: true,
      });
      setSiteLogo(result.dataUrl);
      setLogoStatus(`Ready: ${result.width}x${result.height} · ${result.sizeKb} KB (click Save Branding)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process site logo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadBrandFavicon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    const validationErr = validateBrandImageFile(file, { maxInputMb: 4, label: 'Favicon' });
    if (validationErr) {
      setError(validationErr);
      e.target.value = '';
      return;
    }
    try {
      const result = await compressImageFile(file, {
        maxDimension: 128,
        quality: 0.94,
        maxBytes: 110 * 1024,
        preserveTransparency: true,
      });
      setSiteFavicon(result.dataUrl);
      setFaviconStatus(`Ready: ${result.width}x${result.height} · ${result.sizeKb} KB (click Save Branding)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process favicon.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveBranding = async () => {
    setError('');
    setNotice('');
    setBrandingSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          siteName: siteName.trim() || 'BLUEYAD',
          siteTagline: siteTagline.trim() || 'CONNECT. DISCOVER. GROW.',
          siteLogo: siteLogo || '',
          siteFavicon: siteFavicon || '',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Failed to save branding settings.');
        return;
      }
      setSiteName(d.siteName || 'BLUEYAD');
      setSiteTagline(d.siteTagline || 'CONNECT. DISCOVER. GROW.');
      setSiteLogo(d.siteLogo || null);
      setSiteFavicon(d.siteFavicon || null);
      setLogoStatus(d.siteLogo ? 'Saved & live across BLUEYAD' : '');
      setFaviconStatus(d.siteFavicon ? 'Saved & active in browser tab' : '');
      applySiteFavicon(d.siteFavicon || null);
      setNotice('Branding saved. Your logo and favicon are now live across BLUEYAD.');
    } catch {
      setError('Network error while saving branding.');
    } finally {
      setBrandingSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        siteName: siteName.trim() || 'BLUEYAD',
        siteTagline: siteTagline.trim() || 'CONNECT. DISCOVER. GROW.',
        adminEmail: adminEmail.trim().toLowerCase(),
        siteLogo: siteLogo || '',
        siteFavicon: siteFavicon || '',
        paymentInstructions,
        listingExpiryDays: Number(listingExpiryDays) || 30,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      applySiteFavicon(d.siteFavicon || null);
      setNotice('Site branding & platform settings saved.');
    } else {
      setError(d.error || 'Failed to save platform settings.');
    }
  };

  const handleSaveSupportWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setWaSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          supportWhatsappEnabled: supportWaEnabled,
          supportWhatsappNumber: supportWaNumber.trim(),
          supportWhatsappLink: supportWaLink.trim(),
          supportWhatsappMessage: supportWaMessage.trim(),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Failed to save WhatsApp support settings.');
        return;
      }
      if (d.supportWhatsapp) {
        setSupportWaEnabled(Boolean(d.supportWhatsapp.enabled));
        setSupportWaNumber(d.supportWhatsapp.number || '');
        setSupportWaLink(d.supportWhatsapp.link || '');
        setSupportWaMessage(d.supportWhatsapp.message || '');
      }
      setNotice('WhatsApp Support settings saved and live across BLUEYAD.');
    } catch {
      setError('Network error saving WhatsApp support settings.');
    } finally {
      setWaSaving(false);
    }
  };

  const handleTestPayPalLive = async () => {
    setError('');
    setNotice('');
    setPaypalDiagLoading(true);
    try {
      const res = await fetch('/api/admin/payments/paypal/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({ mode: 'live' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Failed to test PayPal connectivity.');
        return;
      }
      setPaypalDiagResults(Array.isArray(d.results) ? d.results : []);
    } catch {
      setError('Network error testing PayPal connectivity.');
    } finally {
      setPaypalDiagLoading(false);
    }
  };

  const handleSaveLegalPages = async () => {
    setError('');
    setNotice('');
    setLegalSaving(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          legalPages: legalPagesDraft,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Failed to save legal pages.');
        return;
      }
      setNotice('Legal pages updated and live in the footer.');
    } catch {
      setError('Network error saving legal pages.');
    } finally {
      setLegalSaving(false);
    }
  };

  const handleRemindMissingPhotos = async () => {
    setError('');
    setNotice('');
    setRemindingPhotos(true);
    try {
      const res = await fetch('/api/admin/users/remind-missing-photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({ force: false }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Failed to send profile photo reminders.');
        return;
      }
      const emailNote =
        d.emailsDelivered > 0
          ? `${d.emailsDelivered} emailed`
          : d.emailsSkippedNotConfigured > 0
            ? 'email delivery awaits RESEND_API_KEY / EMAIL_FROM'
            : '0 emailed';
      setNotice(
        `Photo reminders sent: ${d.notified} notified (${d.usersWithoutPhoto} missing photo, ${d.skippedRecent} recently reminded, ${emailNote}).`
      );
    } catch {
      setError('Network error sending photo reminders.');
    } finally {
      setRemindingPhotos(false);
    }
  };

  const handleDownloadBackup = async () => {
    const res = await fetch('/api/admin/export-backup', { headers: adminHeaders() });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blueyad_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setNotice('Database backup snapshot exported.');
  };

  // Dating Management Handlers
  const handleModerateDatingProfile = async (
    profile: DatingProfilePrivate,
    decision: 'approve' | 'reject',
    reason?: string
  ) => {
    setError('');
    const res = await fetch(`/api/admin/dating/profiles/${profile.id}/moderate`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ decision, reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Failed to moderate dating profile.');
      return;
    }
    setDatingRejectDialog(null);
    setNotice(`Dating profile "${profile.displayName}" marked as ${data.profile.approvalStatus}.`);
    loadSectionData();
  };

  const handleToggleDatingSuspend = async (profile: DatingProfilePrivate) => {
    const res = await fetch(`/api/admin/dating/profiles/${profile.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ isSuspended: !profile.isSuspended }),
    });
    if (res.ok) {
      setNotice(
        `${profile.displayName} is now ${profile.isSuspended ? 'active' : 'suspended'} in Singles.`
      );
      loadSectionData();
    }
  };

  const handleDeleteDatingProfile = async (profileId: number) => {
    const res = await fetch(`/api/admin/dating/profiles/${profileId}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) {
      setConfirmDeleteKey(null);
      setNotice('Dating profile removed.');
      loadSectionData();
    }
  };

  const handleSaveDatingPackage = async (pkg: DatingPackage) => {
    const draft = datingPackageEdits[pkg.id];
    const priceUsd = Number(draft?.priceUsd ?? pkg.priceUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      setError('Enter a valid USD package price.');
      return;
    }
    const minSelections = Math.max(1, Math.round(Number(draft?.minSelections ?? pkg.minSelections) || 1));
    const isUnlimited = draft ? draft.isUnlimited : pkg.isUnlimited;
    const maxSelections = isUnlimited
      ? null
      : draft?.maxSelections
        ? Math.max(minSelections, Math.round(Number(draft.maxSelections)))
        : null;
    const durationDays = draft?.durationDays ? Math.max(1, Math.round(Number(draft.durationDays))) : null;

    const res = await fetch(`/api/admin/dating/packages/${pkg.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        name: (draft?.name || pkg.name).trim(),
        description: (draft?.description ?? pkg.description ?? '').trim(),
        priceUsd,
        minSelections,
        maxSelections,
        durationDays,
        isUnlimited,
        isActive: draft ? draft.isActive : pkg.isActive,
      }),
    });
    if (res.ok) {
      setNotice(`Updated "${draft?.name || pkg.name}" ($${priceUsd} USD).`);
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not update dating package.');
    }
  };

  const handleToggleDatingPackageActive = async (pkg: DatingPackage) => {
    const res = await fetch(`/api/admin/dating/packages/${pkg.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ isActive: !pkg.isActive }),
    });
    if (res.ok) loadSectionData();
  };

  // Platform Configuration & Sponsored Campaigns Handlers
  const updateTierLimit = (
    tier: 'verified' | 'nonVerified',
    key: keyof TierUsageLimits,
    rawVal: string
  ) => {
    const parsed = Number(rawVal);
    if (!Number.isFinite(parsed)) return;
    setPlatformConfig((prev) =>
      prev
        ? {
            ...prev,
            limits: {
              ...prev.limits,
              [tier]: {
                ...prev.limits[tier],
                [key]: Math.max(0, Math.round(parsed)),
              },
            },
          }
        : null
    );
  };

  const handleSavePlatformConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!platformConfig) return;
    setError('');
    setSavingConfig(true);
    try {
      const res = await fetch('/api/admin/platform-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({ config: platformConfig }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to save platform configuration.');
        return;
      }
      setPlatformConfig(data.config);
      setNotice('Platform configuration updated (tier limits, media, languages, ranking, sponsored rules).');
    } catch {
      setError('Network error saving platform configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSavingCampaign(true);
    try {
      const res = await fetch('/api/admin/sponsored-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          title: newCampTitle.trim(),
          description: newCampDesc.trim(),
          imageUrl: newCampImage.trim() || null,
          ctaUrl: newCampCtaUrl.trim() || null,
          ctaLabel: newCampCtaLabel.trim() || 'Learn More',
          country: newCampCountry || 'All',
          city: newCampCity.trim() || 'All',
          priceUsd: Number(newCampPrice) || 0,
          durationDays: Number(newCampDays) || 7,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not create campaign.');
        return;
      }
      setNewCampTitle('');
      setNewCampDesc('');
      setNewCampImage('');
      setNewCampCtaUrl('');
      setNotice(`Sponsored campaign "${data.campaign.title}" launched.`);
      loadSectionData();
    } catch {
      setError('Network error creating campaign.');
    } finally {
      setSavingCampaign(false);
    }
  };

  const handleToggleCampaign = async (
    camp: SponsoredCampaignItem,
    patch: { isActive?: boolean; approvalStatus?: 'pending' | 'approved' | 'rejected' }
  ) => {
    const res = await fetch(`/api/admin/sponsored-campaigns/${camp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setNotice(`Campaign "${camp.title}" updated.`);
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not update campaign.');
    }
  };

  const handleDeleteCampaign = async (campId: number) => {
    const res = await fetch(`/api/admin/sponsored-campaigns/${campId}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) {
      setNotice('Sponsored campaign deleted.');
      loadSectionData();
    }
  };

  const handleUpdateDatingSettings = async (patch: {
    datingEnabled?: boolean;
    datingRequireApproval?: boolean;
    datingAllowHivDisclosure?: boolean;
  }) => {
    const res = await fetch('/api/admin/dating/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setNotice('Singles privacy & moderation settings updated.');
      loadSectionData();
    }
  };

  // Central Payments Handlers
  const handleConfirmCentralTx = async (tx: PaymentTransaction) => {
    setError('');
    const adminNote = txNoteById[tx.id] ?? '';
    const res = await fetch(`/api/admin/transactions/${tx.id}/confirm`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ adminNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Could not confirm payment.');
      return;
    }
    setNotice(`Confirmed $${tx.amountUsd} USD (${tx.merchantReference}) & activated access.`);
    loadSectionData();
  };

  const handleFailCentralTx = async (tx: PaymentTransaction) => {
    setError('');
    const adminNote = txNoteById[tx.id] ?? '';
    const res = await fetch(`/api/admin/transactions/${tx.id}/fail`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ adminNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Could not reject payment.');
      return;
    }
    setNotice(`Marked ${tx.merchantReference} as failed/rejected.`);
    loadSectionData();
  };

  const handleRefundCentralTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundDialog) return;
    setError('');
    const res = await fetch(`/api/admin/transactions/${refundDialog.tx.id}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ reason: refundDialog.reason.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Refund failed.');
      return;
    }
    setNotice(
      `Refunded $${refundDialog.tx.amountUsd} USD for ${refundDialog.tx.merchantReference} and revoked granted access.`
    );
    setRefundDialog(null);
    loadSectionData();
  };

  // Wallet Top-Up Approval Handlers
  const handleProcessWalletTopup = async (
    topup: WalletTopupItem,
    decision: 'approve' | 'reject',
    reason?: string
  ) => {
    setError('');
    const adminNote = (reason ?? topupNoteById[topup.id] ?? '').trim();
    const res = await fetch(`/api/admin/wallet/topups/${topup.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ decision, adminNote }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Could not process wallet top-up.');
      return;
    }
    setTopupRejectDialog(null);
    setNotice(
      decision === 'approve'
        ? `Approved $${topup.amountUsd.toFixed(2)} USD top-up for ${topup.userName}. New balance: $${Number(data.walletBalanceUsd ?? data.newBalanceUsd ?? 0).toFixed(2)} USD.`
        : `Rejected wallet top-up request (${topup.reference}).`
    );
    loadSectionData();
  };

  // Account Recovery Support Handler
  const handleIssueRecoveryToken = async (targetUser: UserProfile) => {
    setError('');
    const res = await fetch(`/api/admin/users/${targetUser.id}/recovery-token`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || 'Could not generate recovery token.');
      return;
    }
    setIssuedRecovery({
      email: data.email || targetUser.email,
      token: data.recoveryToken,
      expiresAt: data.expiresAt,
    });
    setNotice(`Generated one-time recovery token for ${targetUser.fullName}.`);
    loadSectionData();
  };

  const handleImpersonateUser = async (targetUser: UserProfile) => {
    if (!onImpersonateUser) return;
    setError('');
    setImpersonatingUserId(targetUser.id);
    try {
      const res = await fetch(`/api/admin/users/${targetUser.id}/impersonate`, {
        method: 'POST',
        headers: adminHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        setError(data.error || 'Could not log in as this user.');
        return;
      }
      await onImpersonateUser(String(data.token), (data.user as UserProfile) || targetUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log in as this user.');
    } finally {
      setImpersonatingUserId(null);
    }
  };

  // Social Content Report Moderation Handler
  const handleDeleteSocialPost = async (postId: number) => {
    const res = await fetch(`/api/admin/social/${postId}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    if (res.ok) {
      setConfirmDeleteKey(null);
      setNotice('Social post removed permanently.');
      loadSectionData();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not remove Social post.');
    }
  };

  // Unauthenticated / First-run Super Admin Bootstrap Gate
  if (!adminToken || !currentAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-[#14213D] text-white flex items-center justify-center">
                <Lock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-base font-bold text-[#14213D]">Administrator Console</h1>
                <p className="text-xs text-[#64748B]">{siteName || 'BLUEYAD'} · CONNECT. DISCOVER. GROW.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onExitAdmin}
              className="min-h-[38px] px-3 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Site
            </button>
          </div>

          {statusLoading ? (
            <p className="text-sm text-slate-500 py-4">Checking administrator status...</p>
          ) : !configured ? (
            <form onSubmit={handleAdminBootstrap} className="space-y-4">
              <p className="text-sm text-slate-600 leading-relaxed">
                No Super Admin exists yet. Claim your initial Super Admin account to manage users, approvals, verifications, sponsorships, and staff admins.
              </p>
              {authError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  {authError}
                </p>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Super Admin Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="superadmin"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Super Admin Email
                </label>
                <input
                  type="email"
                  required
                  value={bootstrapEmail}
                  onChange={(e) => setBootstrapEmail(e.target.value)}
                  placeholder="makuhwa05@gmail.com"
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Super Admin Password (8+ chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full min-h-[46px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-60"
              >
                {authSubmitting ? 'Creating Super Admin...' : 'Claim Super Admin Access'}
              </button>
            </form>
          ) : adminAuthMode === 'recovery' ? (
            <div className="space-y-4">
              {authError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  {authError}
                </p>
              )}
              {authSuccess && (
                <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
                  {authSuccess}
                </p>
              )}

              <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAdminRecoveryStep('request');
                    setAuthError('');
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                    adminRecoveryStep === 'request'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  1. Request Code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminRecoveryStep('reset');
                    setAuthError('');
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                    adminRecoveryStep === 'reset'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  2. Set New Password
                </button>
              </div>

              {adminRecoveryStep === 'request' ? (
                <form onSubmit={handleAdminForgotPassword} className="space-y-3.5">
                  <p className="text-xs text-slate-600">
                    Enter your administrator email address to issue a single-use recovery link (valid for 2 hours).
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Administrator Email
                    </label>
                    <input
                      type="email"
                      required
                      value={adminRecoveryEmail}
                      onChange={(e) => setAdminRecoveryEmail(e.target.value)}
                      placeholder="makuhwa05@gmail.com"
                      className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={adminRecoveryBusy}
                    className="w-full min-h-[44px] rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {adminRecoveryBusy ? 'Sending...' : 'Send Admin Recovery Link'}
                  </button>
                  <button
                    type="button"
                    disabled={adminRecoveryBusy}
                    onClick={handleAdminFirebaseResetEmail}
                    className="w-full min-h-[40px] rounded-lg border border-[#C5DCFD] bg-white hover:bg-[#EAF3FF] text-[#1455B8] text-xs font-semibold disabled:opacity-60"
                  >
                    Send Firebase Reset Email (if enabled)
                  </button>
                  {adminEmailNotConfigured && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      Automated email delivery isn&apos;t configured on the server yet. You can sign in directly using <strong>Continue with Google Admin Email</strong> if your admin email matches your Google account.
                    </div>
                  )}
                </form>
              ) : (
                <form onSubmit={handleAdminResetPassword} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Admin Recovery Token
                    </label>
                    <input
                      type="text"
                      required
                      value={adminRecoveryToken}
                      onChange={(e) => setAdminRecoveryToken(e.target.value)}
                      placeholder="Paste 64-character admin recovery token"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      New Admin Password (8+ chars)
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminRecoveryPw ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={adminRecoveryNewPw}
                        onChange={(e) => setAdminRecoveryNewPw(e.target.value)}
                        placeholder="Create a strong new password"
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminRecoveryPw((v) => !v)}
                        aria-label={showAdminRecoveryPw ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                      >
                        {showAdminRecoveryPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {adminRecoveryNewPw && (() => {
                      const s = evaluatePasswordStrength(adminRecoveryNewPw, 8);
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
                          <p className={`text-[11px] font-semibold ${s.textClass}`}>Strength: {s.label}</p>
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Confirm New Password
                    </label>
                    <input
                      type={showAdminRecoveryPw ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={adminRecoveryConfirmPw}
                      onChange={(e) => setAdminRecoveryConfirmPw(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={adminRecoveryBusy}
                    className="w-full min-h-[46px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {adminRecoveryBusy ? 'Updating Password...' : 'Reset Admin Password'}
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => {
                  setAdminAuthMode('login');
                  setAuthError('');
                }}
                className="text-xs font-semibold text-[#1877F2] hover:underline"
              >
                &larr; Back to Admin Sign In
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                disabled={authSubmitting}
                onClick={() => handleGoogleAdminLogin(false)}
                className="w-full min-h-[46px] px-4 rounded-lg bg-white border border-slate-300 hover:bg-[#EAF3FF] text-[#14213D] text-sm font-semibold inline-flex items-center justify-center gap-2.5 disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                {authSubmitting ? 'Connecting...' : 'Continue with Google Admin Email'}
              </button>
              {adminGoogleMismatch && (
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={() => handleGoogleAdminLogin(true)}
                  className="w-full min-h-[38px] px-3 rounded-lg border border-[#C5DCFD] bg-[#EAF3FF]/60 hover:bg-[#EAF3FF] text-[#1455B8] text-xs font-semibold"
                >
                  Switch Google Account{firebaseEmail ? ` (current: ${firebaseEmail})` : ''}
                </button>
              )}

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-200" />
                <span className="shrink-0 mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Or with password
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <form onSubmit={handleAdminLogin} className="space-y-4">
                <p className="text-xs text-slate-600">
                  {viaEnv
                    ? 'Sign in with your administrator email, username, or Google Admin account.'
                    : 'Sign in with your administrator email or username and password.'}
                </p>
                {authError && (
                  <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                    {authError}
                  </p>
                )}
                {authSuccess && (
                  <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
                    {authSuccess}
                  </p>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin Email or Username
                  </label>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="makuhwa05@gmail.com or superadmin"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => {
                        setAdminAuthMode('recovery');
                        setAdminRecoveryStep('request');
                        if (username.includes('@')) setAdminRecoveryEmail(username.trim());
                        setAuthError('');
                        setAuthSuccess('');
                      }}
                      className="text-xs font-semibold text-[#1877F2] hover:underline"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showAdminLoginPw ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter password"
                      className="w-full min-h-[44px] pl-3.5 pr-11 rounded-lg border border-slate-300 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminLoginPw((v) => !v)}
                      aria-label={showAdminLoginPw ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800"
                    >
                      {showAdminLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full min-h-[46px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {authSubmitting ? 'Signing In...' : 'Sign In to Admin Dashboard'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: AdminSection;
    group: AdminNavGroupId;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
  }> = [
    { id: 'overview', group: 'overview', label: 'Dashboard KPIs', icon: <LayoutDashboard className="w-4 h-4 shrink-0" />, visible: true },
    { id: 'users', group: 'users', label: 'All Users', icon: <Users className="w-4 h-4 shrink-0" />, visible: hasPerm('manage_users') },
    {
      id: 'verification',
      group: 'users',
      label: 'Account Approvals & Verification',
      icon: <BadgeCheck className="w-4 h-4 shrink-0" />,
      visible: hasPerm('verify_users') || hasPerm('manage_users'),
    },
    {
      id: 'listings',
      group: 'content',
      label: 'Ads & Social Posts',
      icon: <Layers className="w-4 h-4 shrink-0" />,
      visible: hasPerm('moderate_ads'),
    },
    {
      id: 'dating',
      group: 'content',
      label: 'Singles Moderation',
      icon: <Heart className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_dating'),
    },
    {
      id: 'reports',
      group: 'content',
      label: 'Reported Content',
      icon: <Flag className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_reports'),
    },
    {
      id: 'topups',
      group: 'finance',
      label: 'Wallet Top-Ups',
      icon: <Wallet className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_payments') || hasPerm('manage_users'),
    },
    {
      id: 'transactions',
      group: 'finance',
      label: 'Payments & Revenue',
      icon: <CreditCard className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_payments'),
    },
    {
      id: 'sponsorships',
      group: 'advertising',
      label: 'Sponsorships & Plans',
      icon: <Megaphone className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_sponsorships') || hasPerm('manage_payments'),
    },
    {
      id: 'categories',
      group: 'settings',
      label: 'Categories',
      icon: <FolderTree className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_categories'),
    },
    {
      id: 'config',
      group: 'settings',
      label: 'Rules & Campaigns',
      icon: <SlidersHorizontal className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_settings') || hasPerm('manage_sponsorships'),
    },
    {
      id: 'admins',
      group: 'settings',
      label: 'Admin Roles',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
      visible: hasPerm('manage_admins'),
    },
    {
      id: 'logs',
      group: 'settings',
      label: 'Branding & Audit',
      icon: <Settings className="w-4 h-4 shrink-0" />,
      visible: hasPerm('view_logs') || hasPerm('manage_settings'),
    },
  ];

  const navGroups: Array<{ id: AdminNavGroupId; title: string }> = [
    { id: 'overview', title: '1. Overview' },
    { id: 'users', title: '2. Users' },
    { id: 'content', title: '3. Content Management' },
    { id: 'finance', title: '4. Finance' },
    { id: 'advertising', title: '5. Advertising' },
    { id: 'settings', title: '6. Platform Settings' },
  ];

  const visibleNav = navItems.filter((n) => n.visible);
  const sectionTitle =
    section === 'listings' && contentSubTab === 'social'
      ? 'Social Posts Moderation'
      : visibleNav.find((n) => n.id === section)?.label ?? 'Dashboard KPIs';

  const selectAdminSection = (next: AdminSection) => {
    setSection(next);
    setMobileDrawerOpen(false);
    setNotice('');
    setError('');
  };

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#14213D] flex flex-col lg:flex-row">
      {/* Collapsible Desktop Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#E5EAF1] transition-all duration-200 z-30 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        }`}
      >
        <div className="h-14 px-3.5 flex items-center justify-between gap-2 border-b border-[#E5EAF1]">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2 min-w-0">
              {siteLogo && (
                <img
                  src={siteLogo}
                  alt={siteName || 'BLUEYAD'}
                  className="h-7 w-auto max-w-[80px] object-contain shrink-0 rounded"
                />
              )}
              <span className="font-display text-xs font-extrabold tracking-tight text-[#14213D] truncate">
                {siteName || 'BLUEYAD'} Admin
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="min-h-[36px] min-w-[36px] rounded-lg border border-[#E5EAF1] hover:bg-[#EAF3FF] text-[#64748B] hover:text-[#1877F2] flex items-center justify-center mx-auto shrink-0 transition-colors"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div className="px-4 py-3 border-b border-[#E5EAF1]">
            <p className="text-xs font-bold text-[#14213D] truncate">{currentAdmin.fullName}</p>
            {currentAdmin.email && (
              <p className="text-[11px] text-[#64748B] truncate">{currentAdmin.email}</p>
            )}
            <p className="text-[11px] text-[#1877F2] font-semibold uppercase tracking-wider mt-0.5">
              {currentAdmin.role.replace('_', ' ')}
            </p>
          </div>
        )}

        <nav className="flex-1 p-2.5 space-y-3 overflow-y-auto" aria-label="Admin sections">
          {navGroups.map((grp) => {
            const items = visibleNav.filter((n) => n.group === grp.id);
            if (items.length === 0) return null;
            return (
              <div key={grp.id} className="space-y-1">
                {!sidebarCollapsed ? (
                  <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    {grp.title}
                  </p>
                ) : (
                  <div className="border-t border-[#E5EAF1] my-1" />
                )}
                {items.map((item) => {
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      onClick={() => selectAdminSection(item.id)}
                      className={`w-full min-h-[38px] rounded-lg flex items-center text-xs font-semibold transition-colors ${
                        sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
                      } ${
                        active
                          ? 'bg-[#1877F2] text-white'
                          : 'text-[#64748B] hover:text-[#14213D] hover:bg-[#EAF3FF]/70'
                      }`}
                    >
                      {item.icon}
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-[#E5EAF1] space-y-1.5">
          <button
            type="button"
            onClick={onExitAdmin}
            title="Switch to Front Site"
            className={`w-full min-h-[38px] rounded-lg flex items-center text-xs font-semibold text-[#1455B8] bg-[#EAF3FF] hover:bg-[#d8e8ff] transition-colors ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2 px-3'
            }`}
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Front Site</span>}
          </button>
          <button
            type="button"
            onClick={onAdminSignOut}
            title="Sign Out"
            className={`w-full min-h-[38px] rounded-lg flex items-center text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2 px-3'
            }`}
          >
            <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-[#14213D]/50 flex"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[85vw] bg-white h-full border-r border-[#E5EAF1] flex flex-col shadow-2xl"
          >
            <div className="h-14 px-4 border-b border-[#E5EAF1] flex items-center justify-between">
              <span className="font-display text-sm font-extrabold text-[#14213D]">
                {siteName || 'BLUEYAD'} Admin
              </span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close admin menu"
                className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-[#64748B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-4 py-3 border-b border-[#E5EAF1]">
              <p className="text-xs font-bold text-[#14213D] truncate">{currentAdmin.fullName}</p>
              <p className="text-[11px] text-[#1877F2] font-semibold uppercase tracking-wider">
                {currentAdmin.role.replace('_', ' ')}
              </p>
            </div>
            <nav className="flex-1 p-3 space-y-4 overflow-y-auto" aria-label="Mobile admin drawer">
              {navGroups.map((grp) => {
                const items = visibleNav.filter((n) => n.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <div key={grp.id} className="space-y-1">
                    <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      {grp.title}
                    </p>
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectAdminSection(item.id)}
                        className={`w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold ${
                          section === item.id
                            ? 'bg-[#1877F2] text-white'
                            : 'text-[#64748B] hover:text-[#14213D] hover:bg-[#EAF3FF]'
                        }`}
                      >
                        {item.icon}
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#E5EAF1] space-y-1.5">
              <button
                type="button"
                onClick={onExitAdmin}
                className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2 text-xs font-semibold text-[#1455B8] bg-[#EAF3FF]"
              >
                <ArrowLeft className="w-4 h-4" />
                Front Site
              </button>
              <button
                type="button"
                onClick={onAdminSignOut}
                className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2 text-xs font-semibold text-red-600 hover:bg-red-50"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:pl-[76px]' : 'lg:pl-64'
        }`}
      >
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-[#E5EAF1] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Open admin navigation drawer"
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-lg border border-[#E5EAF1] flex items-center justify-center text-[#14213D]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-[#64748B] font-medium hidden sm:inline">Admin</span>
            <span className="text-slate-300 hidden sm:inline">/</span>
            <span className="font-bold text-[#14213D] truncate">{sectionTitle}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExitAdmin}
              className="min-h-[38px] px-3 rounded-lg border border-[#C5DCFD] bg-[#EAF3FF] hover:bg-[#d8e8ff] text-xs font-semibold text-[#1455B8] whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Front Site
            </button>
            <button
              type="button"
              onClick={onAdminSignOut}
              className="lg:hidden min-h-[38px] px-3 rounded-lg bg-[#14213D] text-white text-xs font-semibold whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Compact Mobile Quick Group Switcher */}
        <div className="lg:hidden bg-white border-b border-[#E5EAF1] px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
          {visibleNav.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => selectAdminSection(item.id)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                section === item.id ? 'bg-[#1877F2] text-white' : 'bg-[#F7F9FC] text-[#64748B]'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-5">
          {notice && (
            <div className="bg-[#EAF3FF] border border-[#C5DCFD] rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-sm text-[#14213D]">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice('')}
                className="text-xs font-semibold text-[#1455B8] hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* OVERVIEW — ALL 12 REAL-DB KPIS */}
          {section === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <button
                  type="button"
                  onClick={() => hasPerm('manage_users') && selectAdminSection('users')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">1. Total Users</p>
                  <p className="text-2xl font-extrabold text-[#14213D] mt-1 tabular-nums">
                    {overview.stats.totalUsers}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {overview.stats.suspendedUsers} suspended accounts
                  </p>
                </button>

                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">2. Verified Users</p>
                  <p className="text-2xl font-extrabold text-[#1877F2] mt-1 tabular-nums">
                    {overview.stats.verifiedUsers}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">Trusted badge accounts</p>
                </div>

                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">3. Unverified Users</p>
                  <p className="text-2xl font-extrabold text-[#14213D] mt-1 tabular-nums">
                    {overview.stats.unverifiedUsers ??
                      Math.max(0, overview.stats.totalUsers - overview.stats.verifiedUsers)}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">Standard tier accounts</p>
                </div>

                <button
                  type="button"
                  onClick={() => (hasPerm('verify_users') || hasPerm('manage_users')) && selectAdminSection('verification')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">4. Approvals &amp; ID Queue</p>
                  <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {(overview.stats.pendingAccounts ?? 0) +
                      (overview.stats.pendingIdSubmissions ?? overview.stats.pendingVerificationUsers)}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">
                    {overview.stats.pendingAccounts ?? 0} accounts · {overview.stats.pendingIdSubmissions ?? 0} IDs
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => hasPerm('manage_dating') && selectAdminSection('dating')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">5. Active Dating Subscriptions</p>
                  <p className="text-2xl font-extrabold text-[#1877F2] mt-1 tabular-nums">
                    {overview.stats.activeDatingSubscriptions}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {overview.stats.datingMembers} Singles · {overview.stats.pendingDatingProfiles} pending
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => hasPerm('manage_payments') && selectAdminSection('transactions')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">6. Total Revenue</p>
                  <p className="text-2xl font-extrabold text-[#1455B8] mt-1 tabular-nums">
                    ${overview.stats.centralRevenueUsd.toLocaleString()} USD
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    Sponsorships ${overview.stats.sponsorshipRevenueUsd.toLocaleString()}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => hasPerm('manage_users') && selectAdminSection('users')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">7. Total Wallet Balances</p>
                  <p className="text-2xl font-extrabold text-[#14213D] mt-1 tabular-nums">
                    ${Number(overview.stats.totalWalletBalanceUsd ?? 0).toFixed(2)} USD
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">Held across member wallets</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (hasPerm('moderate_ads')) {
                      setContentSubTab('social');
                      selectAdminSection('listings');
                    }
                  }}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">8. Total Social Posts</p>
                  <p className="text-2xl font-extrabold text-[#1877F2] mt-1 tabular-nums">
                    {overview.stats.totalSocialPosts ?? 0}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">Wall updates &amp; Reels</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (hasPerm('moderate_ads')) {
                      setContentSubTab('listings');
                      setListingApprovalFilter('pending');
                      selectAdminSection('listings');
                    }
                  }}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">9. Pending Listings</p>
                  <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {overview.stats.pendingListings}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {overview.stats.totalJobs} Jobs · {overview.stats.totalMarket} Mkt · {overview.stats.totalHouses} Hse
                  </p>
                </button>

                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">10. Approved Listings</p>
                  <p className="text-2xl font-extrabold text-[#1455B8] mt-1 tabular-nums">
                    {overview.stats.approvedListings}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {overview.stats.activeSponsorships} sponsored · {overview.stats.rejectedListings} rejected
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => (hasPerm('manage_payments') || hasPerm('manage_users')) && selectAdminSection('topups')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">11. Pending Payments</p>
                  <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
                    {overview.stats.pendingPayments}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    Top-ups: {overview.stats.pendingTopups ?? 0} · Sponsors: {overview.stats.pendingSponsorPayments ?? 0}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => hasPerm('manage_reports') && selectAdminSection('reports')}
                  className="bg-white border border-[#E5EAF1] hover:border-[#1877F2]/40 rounded-xl p-4 text-left transition-colors"
                >
                  <p className="text-xs font-semibold text-[#64748B]">12. Open Reports</p>
                  <p
                    className={`text-2xl font-extrabold mt-1 tabular-nums ${
                      overview.stats.openReports > 0 ? 'text-red-600' : 'text-[#14213D]'
                    }`}
                  >
                    {overview.stats.openReports}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1">Flagged user &amp; ad reports</p>
                </button>
              </div>

              <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E5EAF1] flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#14213D]">Recent Audit Activity</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {overview.recentLogs.map((log) => (
                    <div key={log.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <p className="text-xs sm:text-sm text-slate-800">{log.summary}</p>
                      <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* USERS */}
          {section === 'users' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[240px] max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, phone, email, or city..."
                    className="w-full min-h-[42px] pl-10 pr-3.5 rounded-lg bg-white border border-slate-200 text-sm"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasPerm('manage_users') && (
                    <button
                      type="button"
                      disabled={remindingPhotos}
                      onClick={() => void handleRemindMissingPhotos()}
                      className="min-h-[42px] px-3.5 rounded-lg border border-[#1877F2] bg-[#EAF3FF] hover:bg-[#dbeafe] text-[#1455B8] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Bell className="w-4 h-4" />
                      {remindingPhotos ? 'Sending...' : 'Remind Missing Photos'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCreateUserOpen((p) => !p)}
                    className="min-h-[42px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-4 h-4" />
                    Add User
                  </button>
                </div>
              </div>

              {createUserOpen && (
                <form
                  onSubmit={handleCreateUser}
                  className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3"
                >
                  <input
                    type="text"
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Full Name"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <input
                    type="email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="Email (optional)"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <input
                    type="tel"
                    required
                    value={newUserPhone}
                    onChange={(e) => setNewUserPhone(e.target.value)}
                    placeholder="0771234567"
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <select
                    value={newUserCity}
                    onChange={(e) => setNewUserCity(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {ZIMBABWE_LOCATIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                  >
                    Create Profile
                  </button>
                </form>
              )}

              <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5EAF1] text-xs font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Name &amp; Surname</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4">Registered</th>
                      <th className="py-3 px-4">Email Status</th>
                      <th className="py-3 px-4">Blue Badge</th>
                      <th className="py-3 px-4">Account</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {users
                      .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                      .map((u) => {
                        const fallbackParts = (u.fullName || '').trim().split(/\s+/);
                        const displayFirstName = (u.firstName || fallbackParts[0] || '').trim() || '—';
                        const displaySurname =
                          (u.surname || fallbackParts.slice(1).join(' ') || '').trim() || '—';
                        const isBadgeVerified = u.verificationStatus === 'verified' || u.isBlueVerified === true;
                        return (
                      <tr key={u.id} className="hover:bg-[#F7F9FC]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            {u.avatar && (
                              <img
                                src={u.avatar}
                                alt={u.fullName}
                                className="w-8 h-8 rounded-full object-contain bg-[#F7F9FC] border border-[#E5EAF1] shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-[#14213D] flex items-center gap-1">
                                <span>{displayFirstName}</span>
                                <span className="font-medium text-slate-600">{displaySurname !== '—' ? displaySurname : ''}</span>
                                {isBadgeVerified && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-label="BLUEYAD Verified Badge" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 tabular-nums">
                                {formatZimbabwePhoneDisplay(u.whatsapp || u.phone) || '—'} · {u.city || '—'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 max-w-[200px] truncate" title={u.email}>
                          {u.email}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap tabular-nums">
                          {u.createdAt ? formatShortDate(u.createdAt) : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              u.emailVerified
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }
                          >
                            {u.emailVerified ? 'Verified' : 'Not Verified'}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              isBadgeVerified
                                ? 'inline-flex items-center gap-1 text-[#1877F2]'
                                : u.verificationStatus === 'pending'
                                  ? 'text-amber-700'
                                  : u.verificationStatus === 'suspended'
                                    ? 'text-red-600'
                                    : 'text-slate-500'
                            }
                          >
                            {isBadgeVerified ? (
                              <>
                                <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                                Verified
                              </>
                            ) : u.verificationStatus === 'pending' ? (
                              'Pending'
                            ) : u.verificationStatus === 'suspended' ? (
                              'Suspended'
                            ) : (
                              'Not Verified'
                            )}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              u.accountStatus === 'suspended'
                                ? 'text-red-600'
                                : u.accountStatus === 'pending'
                                  ? 'text-amber-700'
                                  : u.accountStatus === 'rejected'
                                    ? 'text-red-700'
                                    : 'text-[#1455B8]'
                            }
                          >
                            {u.accountStatus === 'suspended'
                              ? 'Suspended'
                              : u.accountStatus === 'pending'
                                ? 'Pending'
                                : u.accountStatus === 'rejected'
                                  ? 'Rejected'
                                  : 'Active'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleInspectUser(u.id)}
                              className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium"
                            >
                              Inspect
                            </button>
                            {hasPerm('manage_users') && (
                              <button
                                type="button"
                                onClick={() => openEditUserModal(u)}
                                className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium"
                              >
                                Edit
                              </button>
                            )}
                            {(hasPerm('manage_users') || hasPerm('manage_payments')) && (
                              <button
                                type="button"
                                onClick={() => openWalletModal(u)}
                                className="min-h-[34px] px-2.5 rounded-md bg-[#EAF3FF] border border-[#C5DCFD] hover:bg-[#d8e8ff] text-[#1455B8] text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                Wallet
                              </button>
                            )}
                            {hasPerm('verify_users') &&
                              (!isBadgeVerified ? (
                                <button
                                  type="button"
                                  onClick={() => handleChangeVerification(u, 'verified')}
                                  className="min-h-[34px] px-2.5 rounded-md bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <BadgeCheck className="w-3.5 h-3.5" />
                                  Verify Account
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleChangeVerification(u, 'unverified')}
                                  className="min-h-[34px] px-2.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                                >
                                  Remove Verification
                                </button>
                              ))}
                            {hasPerm('manage_users') && (
                              <>
                                {onImpersonateUser && u.accountStatus !== 'suspended' && (
                                  <button
                                    type="button"
                                    disabled={impersonatingUserId === u.id}
                                    onClick={() => handleImpersonateUser(u)}
                                    title={`Open BLUEYAD as ${u.fullName}`}
                                    className="min-h-[34px] px-2.5 rounded-md bg-[#14213D] hover:bg-[#1e2f54] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1"
                                  >
                                    <LogIn className="w-3.5 h-3.5 text-[#60A5FA]" />
                                    {impersonatingUserId === u.id ? 'Opening...' : 'Log in as User'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleIssueRecoveryToken(u)}
                                  title="Generate one-time password recovery token"
                                  className="min-h-[34px] px-2.5 rounded-md border border-[#C5DCFD] bg-[#EAF3FF] hover:bg-[#d8e8ff] text-[#1455B8] text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                  Recovery
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleUserStatus(u)}
                                  className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  {u.accountStatus === 'suspended' ? (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5 text-[#1877F2]" />
                                      Reactivate
                                    </>
                                  ) : (
                                    <>
                                      <UserX className="w-3.5 h-3.5 text-amber-600" />
                                      Suspend
                                    </>
                                  )}
                                </button>
                                {confirmDeleteKey === `user:${u.id}` ? (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u.id)}
                                    className="min-h-[34px] px-2.5 rounded-md bg-red-600 text-white text-xs font-semibold"
                                  >
                                    Confirm
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(`user:${u.id}`)}
                                    className="min-h-[34px] px-2.5 rounded-md text-red-600 hover:bg-red-50 text-xs font-medium"
                                  >
                                    Delete
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                        );
                      })}
                  </tbody>
                </table>
                <AdminPaginationBar
                  page={listPage}
                  totalItems={users.length}
                  onPageChange={setListPage}
                />
              </div>

              {/* Account Recovery Support Panel */}
              {hasPerm('manage_users') && (
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#1877F2]" />
                      <h3 className="text-sm font-bold text-[#14213D]">Account Recovery Support</h3>
                    </div>
                    <span className="text-xs text-[#64748B] tabular-nums">
                      Recent reset requests ({recoveryRequests.length})
                    </span>
                  </div>

                  {issuedRecovery && (
                    <div className="p-3.5 rounded-xl bg-[#EAF3FF] border border-[#C5DCFD] space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-[#1455B8]">
                          One-Time Recovery Link Generated for {issuedRecovery.email}
                        </p>
                        <button
                          type="button"
                          onClick={() => setIssuedRecovery(null)}
                          className="text-xs text-[#1455B8] hover:underline"
                        >
                          Dismiss
                        </button>
                      </div>
                      <p className="text-[11px] font-mono bg-white border border-[#C5DCFD] rounded-lg px-2.5 py-2 break-all text-[#14213D]">
                        {`${window.location.origin}/?resetToken=${encodeURIComponent(issuedRecovery.token)}`}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                        <span>Expires {formatDateTime(issuedRecovery.expiresAt)} (single use)</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(
                              `${window.location.origin}/?resetToken=${encodeURIComponent(issuedRecovery.token)}`
                            );
                            setNotice('Copied recovery reset link to clipboard.');
                          }}
                          className="min-h-[30px] px-2.5 rounded-md bg-[#1877F2] text-white font-semibold inline-flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" />
                          Copy Link
                        </button>
                      </div>
                    </div>
                  )}

                  {recoveryRequests.length === 0 ? (
                    <p className="text-xs text-[#64748B]">No password recovery requests logged yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                      {recoveryRequests.map((reqRow) => {
                        const isUsed = Boolean(reqRow.usedAt);
                        const isExpired = !isUsed && new Date(reqRow.expiresAt).getTime() < Date.now();
                        return (
                          <div
                            key={reqRow.id}
                            className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <p className="font-semibold text-[#14213D]">
                                {reqRow.userName || 'Member'} ({reqRow.email})
                              </p>
                              <p className="text-[11px] text-[#64748B] tabular-nums">
                                Requested {formatDateTime(reqRow.createdAt)} · Expires{' '}
                                {formatDateTime(reqRow.expiresAt)}
                                {reqRow.createdByAdminId ? ' · Admin Support' : ' · Self-Service'}
                              </p>
                            </div>
                            <span
                              className={`font-bold uppercase text-[11px] ${
                                isUsed
                                  ? 'text-[#1455B8]'
                                  : isExpired
                                    ? 'text-slate-400'
                                    : 'text-amber-700'
                              }`}
                            >
                              {isUsed ? 'Completed' : isExpired ? 'Expired' : 'Active Token'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ACCOUNT APPROVALS & VERIFICATION */}
          {section === 'verification' && adminToken && currentAdmin && (
            <AdminVerificationsTab
              adminToken={adminToken}
              adminPermissions={currentAdmin.permissions}
              onRefreshOverview={() => {
                fetch('/api/admin/overview', { headers: adminHeaders() })
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data) => {
                    if (data) setOverview(data);
                  })
                  .catch(() => {});
              }}
            />
          )}

          {/* CONTENT MANAGEMENT (JOBS / MARKET / HOUSES & SOCIAL POSTS) */}
          {section === 'listings' && (
            <div className="space-y-4">
              {/* Content Management Sub-Tabs */}
              <div className="bg-white border border-[#E5EAF1] rounded-xl p-1.5 inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setContentSubTab('listings')}
                  className={`min-h-[38px] px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                    contentSubTab === 'listings'
                      ? 'bg-[#1877F2] text-white'
                      : 'text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  Jobs, Houses &amp; Marketplace
                </button>
                <button
                  type="button"
                  onClick={() => setContentSubTab('social')}
                  className={`min-h-[38px] px-4 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                    contentSubTab === 'social'
                      ? 'bg-[#1877F2] text-white'
                      : 'text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Social Posts
                </button>
              </div>

              {contentSubTab === 'social' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[220px] max-w-md">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={socialSearch}
                        onChange={(e) => setSocialSearch(e.target.value)}
                        placeholder="Search social content, author, city, or category..."
                        className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-sm"
                      />
                    </div>
                    <span className="text-xs font-semibold text-[#64748B] tabular-nums">
                      {socialPosts.length} post{socialPosts.length === 1 ? '' : 's'} loaded
                    </span>
                  </div>

                  <div className="bg-white border border-[#E5EAF1] rounded-xl divide-y divide-slate-100 overflow-hidden">
                    {socialPosts.length === 0 ? (
                      <p className="p-8 text-center text-sm text-slate-500">
                        {loading ? 'Loading social posts...' : 'No social posts match your search.'}
                      </p>
                    ) : (
                      socialPosts
                        .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                        .map((post) => (
                          <div
                            key={post.id}
                            className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              {post.media?.[0] && (
                                <div className="w-16 h-16 rounded-lg border border-[#E5EAF1] bg-[#F7F9FC] overflow-hidden shrink-0 flex items-center justify-center">
                                  {post.media[0].type === 'video' ? (
                                    post.media[0].thumbnailUrl ? (
                                      <img
                                        src={resolveAssetUrl(post.media[0].thumbnailUrl)}
                                        alt=""
                                        className="w-full h-full object-contain"
                                      />
                                    ) : (
                                      <Sparkles className="w-5 h-5 text-[#1877F2]" />
                                    )
                                  ) : (
                                    <img
                                      src={resolveAssetUrl(post.media[0].url)}
                                      alt=""
                                      className="w-full h-full object-contain"
                                    />
                                  )}
                                </div>
                              )}
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-bold text-[#14213D]">{post.authorName}</span>
                                  <span>·</span>
                                  <span className="font-semibold uppercase text-[#1877F2]">{post.category}</span>
                                  {post.isSponsored && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold uppercase">
                                      Sponsored
                                    </span>
                                  )}
                                  <span className="text-[#64748B]">
                                    · {post.location}, {post.country} · {formatDateTime(post.createdAt)}
                                  </span>
                                </div>
                                <p className="text-sm text-[#14213D] line-clamp-2 break-words">
                                  {post.content || '(Media-only social post)'}
                                </p>
                                <div className="flex flex-wrap items-center gap-3 text-xs text-[#64748B] tabular-nums">
                                  <span className="inline-flex items-center gap-1">
                                    <Eye className="w-3.5 h-3.5 text-[#1877F2]" />
                                    {post.viewsCount} views
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <ThumbsUp className="w-3.5 h-3.5 text-[#1877F2]" />
                                    {post.likesCount} reactions
                                  </span>
                                  <span className="inline-flex items-center gap-1">
                                    <MessageSquare className="w-3.5 h-3.5 text-[#1877F2]" />
                                    {post.commentsCount} comments
                                  </span>
                                  <span>{post.sharesCount} shares</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {confirmDeleteKey === `social:${post.id}` ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSocialPost(post.id)}
                                  className="min-h-[36px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold"
                                >
                                  Confirm Delete
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(`social:${post.id}`)}
                                  className="min-h-[36px] px-3 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Remove Post
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                    )}
                    <AdminPaginationBar
                      page={listPage}
                      totalItems={socialPosts.length}
                      onPageChange={setListPage}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                      <div className="relative flex-1 min-w-[180px] max-w-xs">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="search"
                          value={listingSearch}
                          onChange={(e) => setListingSearch(e.target.value)}
                          placeholder="Search title, author, city..."
                          className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-sm"
                        />
                      </div>
                      <select
                        value={listingTypeFilter}
                        onChange={(e) =>
                          setListingTypeFilter(e.target.value as 'all' | 'jobs' | 'market' | 'houses')
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                      >
                        <option value="all">All Types</option>
                        <option value="jobs">Jobs</option>
                        <option value="market">Market</option>
                        <option value="houses">Houses</option>
                      </select>
                      <select
                        value={listingApprovalFilter}
                        onChange={(e) => setListingApprovalFilter(e.target.value)}
                        className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                      >
                        <option value="all">All Approval States</option>
                        <option value="pending">Pending Approval</option>
                        <option value="approved">Approved</option>
                        <option value="correction_requested">Corrections Requested</option>
                        <option value="rejected">Rejected</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handlePurgeExpired}
                      className="min-h-[40px] px-3.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold whitespace-nowrap"
                    >
                      Remove Expired Ads
                    </button>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                    {listings.length === 0 ? (
                      <p className="p-8 text-center text-sm text-slate-500">
                        {loading ? 'Loading listings...' : 'No advertisements match your filters.'}
                      </p>
                    ) : (
                      listings
                        .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                        .map((item) => (
                        <div
                          key={`${item.type}:${item.id}`}
                          className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold uppercase tracking-wider text-slate-500">
                                {item.type}
                              </span>
                              <span>·</span>
                              <span
                                className={`font-semibold uppercase ${
                                  item.approvalStatus === 'approved'
                                    ? 'text-[#1455B8]'
                                    : item.approvalStatus === 'rejected'
                                      ? 'text-red-600'
                                      : 'text-amber-700'
                                }`}
                              >
                                {item.approvalStatus.replace('_', ' ')}
                              </span>
                              {item.isSponsored && (
                                <>
                                  <span>·</span>
                                  <span className="font-bold text-amber-800">SPONSORED</span>
                                </>
                              )}
                              <span>·</span>
                              <span className="text-slate-500 capitalize">{item.lifecycleStatus}</span>
                            </div>
                            <h3 className="text-sm font-bold text-slate-900 truncate">{item.title}</h3>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {item.subtitle} · {item.location} · {item.priceLabel} · by {item.authorName} on{' '}
                              {formatDateTime(item.createdAt)}
                            </p>
                            {item.moderationReason && (
                              <p className="text-xs text-amber-900">Reason: {item.moderationReason}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewListing(item)}
                              className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Preview
                            </button>
                            {item.approvalStatus !== 'approved' && (
                              <button
                                type="button"
                                onClick={() => handleModerateListing(item, 'approve')}
                                className="min-h-[34px] px-2.5 rounded-md bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Approve
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setModerationDialog({ item, decision: 'request_correction' });
                                setModerationReason('');
                              }}
                              className="min-h-[34px] px-2.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                            >
                              Request Fix
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModerationDialog({ item, decision: 'reject' });
                                setModerationReason('');
                              }}
                              className="min-h-[34px] px-2.5 rounded-md border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingListing(item);
                                setEditTitle(item.title);
                                setEditDescription(String(item.raw.description ?? ''));
                                setEditLifecycle(item.lifecycleStatus);
                              }}
                              className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {confirmDeleteKey === `${item.type}:${item.id}` ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteListing(item.type, item.id)}
                                className="min-h-[34px] px-2.5 rounded-md bg-red-600 text-white text-xs font-semibold"
                              >
                                Confirm Delete
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(`${item.type}:${item.id}`)}
                                className="min-h-[34px] px-2.5 rounded-md text-red-600 hover:bg-red-50 text-xs font-medium"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                    <AdminPaginationBar
                      page={listPage}
                      totalItems={listings.length}
                      onPageChange={setListPage}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* DATING / SINGLES MANAGEMENT */}
          {section === 'dating' && datingData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Singles Profiles</p>
                  <p className="text-2xl font-bold text-[#1877F2] mt-1 tabular-nums">
                    {datingData.summary.totalMembers}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {datingData.summary.femaleCount} female · {datingData.summary.maleCount} male
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Pending Approval</p>
                  <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                    {datingData.summary.pendingApproval}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {datingData.summary.openDatingReports} open dating reports
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Paid Packages</p>
                  <p className="text-2xl font-bold text-[#1455B8] mt-1 tabular-nums">
                    {datingData.summary.activeSubscriptions} active
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {datingData.summary.expiredSubscriptions} expired/exhausted
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Recorded Selections</p>
                  <p className="text-2xl font-bold text-[#14213D] mt-1 tabular-nums">
                    {datingData.summary.totalSelections}
                  </p>
                </div>
              </div>

              {/* Privacy & Visibility Controls */}
              <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-[#14213D]">Singles Section Privacy &amp; Controls</h2>
                  <p className="text-xs text-[#64748B]">
                    Opposite-gender visibility &amp; WhatsApp hiding are always enforced server-side.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateDatingSettings({ datingEnabled: !datingData.settings.datingEnabled })
                    }
                    className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold ${
                      datingData.settings.datingEnabled
                        ? 'bg-[#EAF3FF] border-[#C5DCFD] text-[#1455B8]'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    Singles Tab: {datingData.settings.datingEnabled ? 'Enabled' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateDatingSettings({
                        datingRequireApproval: !datingData.settings.datingRequireApproval,
                      })
                    }
                    className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold ${
                      datingData.settings.datingRequireApproval
                        ? 'bg-[#14213D] border-[#14213D] text-white'
                        : 'bg-white border-[#E5EAF1] text-slate-700'
                    }`}
                  >
                    Require Approval: {datingData.settings.datingRequireApproval ? 'Yes' : 'Auto'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateDatingSettings({
                        datingAllowHivDisclosure: !datingData.settings.datingAllowHivDisclosure,
                      })
                    }
                    className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold ${
                      datingData.settings.datingAllowHivDisclosure
                        ? 'bg-[#EAF3FF] border-[#C5DCFD] text-[#1455B8]'
                        : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    Subscriber HIV Consent Option:{' '}
                    {datingData.settings.datingAllowHivDisclosure ? 'Allowed' : 'Hidden'}
                  </button>
                </div>
              </div>

              {/* Package Pricing & Allowance Editor */}
              <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#14213D]">
                    Dating Package Pricing &amp; Selection Rules (USD)
                  </h2>
                  <span className="text-xs text-[#64748B]">
                    Account verification does NOT grant Singles packages; users must hold an active paid package.
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {datingData.packages.map((pkg) => {
                    const draft = datingPackageEdits[pkg.id] ?? {
                      name: pkg.name,
                      description: pkg.description || '',
                      priceUsd: String(pkg.priceUsd),
                      minSelections: String(pkg.minSelections ?? 1),
                      maxSelections: pkg.maxSelections !== null ? String(pkg.maxSelections) : '',
                      durationDays: pkg.durationDays !== null ? String(pkg.durationDays) : '',
                      isUnlimited: pkg.isUnlimited,
                      isActive: pkg.isActive,
                    };
                    const setDraftField = (patch: Partial<typeof draft>) =>
                      setDatingPackageEdits((prev) => ({
                        ...prev,
                        [pkg.id]: { ...draft, ...patch },
                      }));
                    return (
                      <div
                        key={pkg.id}
                        className="p-3.5 rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <input
                            type="text"
                            value={draft.name}
                            onChange={(e) => setDraftField({ name: e.target.value })}
                            aria-label="Package name"
                            className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-[#14213D]"
                          />
                          <button
                            type="button"
                            onClick={() => handleToggleDatingPackageActive(pkg)}
                            className={`min-h-[34px] px-2.5 rounded text-[11px] font-semibold border shrink-0 ${
                              pkg.isActive
                                ? 'bg-[#EAF3FF] text-[#1455B8] border-[#C5DCFD]'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            {pkg.isActive ? 'Active' : 'Disabled'}
                          </button>
                        </div>

                        <textarea
                          rows={2}
                          value={draft.description}
                          onChange={(e) => setDraftField({ description: e.target.value })}
                          placeholder="Package description..."
                          className="w-full p-2 rounded-lg border border-slate-300 bg-white text-xs text-[#14213D]"
                        />

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                              Price (USD)
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              value={draft.priceUsd}
                              onChange={(e) => setDraftField({ priceUsd: e.target.value })}
                              className="w-full min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-semibold tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                              Duration (Days)
                            </label>
                            <input
                              type="number"
                              min="1"
                              placeholder="No expiry"
                              value={draft.durationDays}
                              onChange={(e) => setDraftField({ durationDays: e.target.value })}
                              className="w-full min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-semibold tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                              Min Picks
                            </label>
                            <input
                              type="number"
                              min="1"
                              value={draft.minSelections}
                              onChange={(e) => setDraftField({ minSelections: e.target.value })}
                              className="w-full min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-semibold tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#64748B] mb-0.5">
                              Max Picks
                            </label>
                            <input
                              type="number"
                              min="1"
                              disabled={draft.isUnlimited}
                              placeholder={draft.isUnlimited ? 'Unlimited' : 'e.g. 5'}
                              value={draft.isUnlimited ? '' : draft.maxSelections}
                              onChange={(e) => setDraftField({ maxSelections: e.target.value })}
                              className="w-full min-h-[34px] px-2 rounded-lg border border-slate-300 bg-white font-semibold tabular-nums disabled:bg-slate-100"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14213D] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.isUnlimited}
                              onChange={(e) => setDraftField({ isUnlimited: e.target.checked })}
                              className="rounded border-slate-300 text-[#1877F2]"
                            />
                            Unlimited Picks
                          </label>
                          <button
                            type="button"
                            onClick={() => handleSaveDatingPackage(pkg)}
                            className="min-h-[34px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                          >
                            Save Package
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Member Profiles Directory */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={datingSearch}
                      onChange={(e) => setDatingSearch(e.target.value)}
                      placeholder="Search member name, phone, country, city..."
                      className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-sm"
                    />
                  </div>
                  <select
                    value={datingGenderFilter}
                    onChange={(e) => setDatingGenderFilter(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                  >
                    <option value="all">All Genders</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                  <select
                    value={datingApprovalFilter}
                    onChange={(e) => setDatingApprovalFilter(e.target.value)}
                    className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                  >
                    <option value="all">All Approval</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <input
                    type="text"
                    value={datingCountryFilter}
                    onChange={(e) => setDatingCountryFilter(e.target.value)}
                    placeholder="Country..."
                    className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm w-32"
                  />
                  <input
                    type="text"
                    value={datingCityFilter}
                    onChange={(e) => setDatingCityFilter(e.target.value)}
                    placeholder="City / Suburb..."
                    className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm w-36"
                  />
                </div>

                <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                  {datingData.profiles.length === 0 ? (
                    <p className="p-8 text-center text-sm text-slate-500">
                      No dating profiles match your filters.
                    </p>
                  ) : (
                    datingData.profiles
                      .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                      .map((p) => (
                      <div
                        key={p.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <img
                            src={resolveAssetUrl(p.photo)}
                            alt={p.displayName}
                            className="w-14 h-14 rounded-xl object-contain bg-[#F7F9FC] border border-slate-200 shrink-0"
                          />
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-slate-900 text-sm">
                                {p.displayName}, {p.age}
                              </span>
                              <span className="uppercase font-semibold text-[#1877F2]">{p.gender}</span>
                              <span
                                className={`font-bold uppercase ${
                                  p.approvalStatus === 'approved'
                                    ? 'text-[#1455B8]'
                                    : p.approvalStatus === 'rejected'
                                      ? 'text-red-600'
                                      : 'text-amber-700'
                                }`}
                              >
                                {p.approvalStatus}
                              </span>
                              {p.isSuspended && (
                                <span className="font-bold text-red-600 uppercase">SUSPENDED</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600">
                              {p.suburb}, {p.city}, {p.country} · WA: {p.whatsapp} · Intent:{' '}
                              <span className="capitalize">{p.intention.replace('_', ' ')}</span>
                              {p.childrenCount !== null ? ` · ${p.childrenCount} children` : ''}
                            </p>
                            <p className="text-xs text-slate-500 line-clamp-2">{p.description}</p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {p.approvalStatus !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleModerateDatingProfile(p, 'approve')}
                              className="min-h-[34px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDatingRejectDialog({ profile: p, reason: '' })}
                            className="min-h-[34px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleDatingSuspend(p)}
                            className="min-h-[34px] px-3 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            {p.isSuspended ? 'Unsuspend' : 'Suspend'}
                          </button>
                          {confirmDeleteKey === `dating:${p.id}` ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteDatingProfile(p.id)}
                              className="min-h-[34px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold"
                            >
                              Confirm Delete
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(`dating:${p.id}`)}
                              className="min-h-[34px] px-2.5 rounded-lg text-red-600 hover:bg-red-50 text-xs font-medium"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                  <AdminPaginationBar
                    page={listPage}
                    totalItems={datingData.profiles.length}
                    onPageChange={setListPage}
                  />
                </div>
              </div>

              {/* Active/Expired Subscriptions & Recent Selections */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">
                      Dating Packages &amp; Subscriptions
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {datingData.subscriptions.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">
                        No dating packages purchased yet.
                      </p>
                    ) : (
                      datingData.subscriptions.map((sub) => (
                        <div key={sub.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <p className="font-bold text-slate-900">
                              {sub.userName} · {sub.packageName} (${sub.amountUsd})
                            </p>
                            <p className="text-slate-500 tabular-nums">
                              {sub.isUnlimited
                                ? `30-day unlimited · Expires ${formatShortDate(sub.expiresAt)}`
                                : `${sub.selectionsUsed}/${sub.selectionLimit} selected`}
                            </p>
                          </div>
                          <span
                            className={`font-bold uppercase ${
                              sub.status === 'active'
                                ? 'text-[#1455B8]'
                                : sub.status === 'refunded'
                                  ? 'text-red-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {sub.status}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">Recent Singles Selections</h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {datingData.selections.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">
                        No WhatsApp selections recorded yet.
                      </p>
                    ) : (
                      datingData.selections.map((sel) => (
                        <div key={sel.id} className="px-4 py-3 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-800">
                            <strong>{sel.chooserName}</strong> chose <strong>{sel.targetName}</strong> ({sel.targetCity})
                          </span>
                          <span className="text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTime(sel.createdAt)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* WALLET TOP-UPS APPROVAL QUEUE */}
          {section === 'topups' && topupData && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Pending Review</p>
                  <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                    {topupData.summary.pendingCount}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Approved Top-Ups</p>
                  <p className="text-2xl font-bold text-[#1877F2] mt-1 tabular-nums">
                    {topupData.summary.approvedCount}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Approved Volume</p>
                  <p className="text-2xl font-bold text-[#1455B8] mt-1 tabular-nums">
                    ${topupData.summary.approvedVolumeUsd.toFixed(2)} USD
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Rejected / Failed</p>
                  <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                    {topupData.summary.rejectedCount + topupData.summary.failedCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={topupSearch}
                    onChange={(e) => setTopupSearch(e.target.value)}
                    placeholder="Search reference, user, email, or method..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-sm"
                  />
                </div>
                <select
                  value={topupStatusFilter}
                  onChange={(e) =>
                    setTopupStatusFilter(
                      e.target.value as 'all' | 'pending' | 'approved' | 'rejected' | 'failed'
                    )
                  }
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                >
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="failed">Failed</option>
                </select>
              </div>

              <div className="bg-white border border-[#E5EAF1] rounded-xl divide-y divide-slate-100 overflow-hidden">
                {topupData.topups.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">
                    No wallet top-up requests match your filters.
                  </p>
                ) : (
                  topupData.topups
                    .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                    .map((topup) => (
                    <div
                      key={topup.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {topup.proofImageUrl && (
                          <button
                            type="button"
                            onClick={() => setTopupProofPreview(topup.proofImageUrl)}
                            className="w-16 h-16 rounded-xl border border-[#E5EAF1] overflow-hidden shrink-0 hover:ring-2 hover:ring-[#1877F2]"
                            title="View proof of payment"
                          >
                            <img
                              src={topup.proofImageUrl}
                              alt="Proof of payment"
                              className="w-full h-full object-contain bg-[#F7F9FC]"
                            />
                          </button>
                        )}
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-bold uppercase ${
                                topup.status === 'approved'
                                  ? 'text-[#1455B8]'
                                  : topup.status === 'rejected' || topup.status === 'failed'
                                    ? 'text-red-600'
                                    : 'text-amber-700'
                              }`}
                            >
                              {topup.status}
                            </span>
                            <span>·</span>
                            <span className="font-bold text-[#14213D] tabular-nums">
                              ${topup.amountUsd.toFixed(2)} USD
                            </span>
                            <span>·</span>
                            <span className="uppercase font-semibold text-[#1877F2]">
                              {topup.paymentMethod.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#14213D]">
                            {topup.userName}{' '}
                            <span className="text-xs font-normal text-[#64748B]">
                              ({topup.userEmail})
                            </span>
                          </p>
                          <p className="text-xs text-[#64748B] tabular-nums">
                            Tx Ref: <strong className="text-[#14213D] font-mono">{topup.reference}</strong> ·
                            Order: <span className="font-mono">{topup.merchantReference}</span> · Wallet Now: $
                            {Number(topup.currentWalletUsd ?? 0).toFixed(2)} ·{' '}
                            {formatDateTime(topup.createdAt)}
                          </p>
                          {topup.adminNote && (
                            <p className="text-xs text-[#64748B]">
                              Note: {topup.adminNote}
                              {topup.reviewedByAdminName ? ` (by ${topup.reviewedByAdminName})` : ''}
                            </p>
                          )}
                        </div>
                      </div>

                      {topup.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <input
                            type="text"
                            value={topupNoteById[topup.id] ?? ''}
                            onChange={(e) =>
                              setTopupNoteById((prev) => ({ ...prev, [topup.id]: e.target.value }))
                            }
                            placeholder="Optional admin note..."
                            className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs w-40"
                          />
                          <button
                            type="button"
                            onClick={() => handleProcessWalletTopup(topup, 'approve')}
                            className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve Credit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTopupRejectDialog({
                                topup,
                                reason: topupNoteById[topup.id] ?? '',
                              })
                            }
                            className="min-h-[36px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
                <AdminPaginationBar
                  page={listPage}
                  totalItems={topupData.topups.length}
                  onPageChange={setListPage}
                />
              </div>
            </div>
          )}

          {/* CENTRAL PAYMENTS & REVENUE */}
          {section === 'transactions' && txData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Total Verified Revenue</p>
                  <p className="text-2xl font-bold text-[#1455B8] mt-1 tabular-nums">
                    ${txData.summary.totalRevenueUsd.toLocaleString()} USD
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    {txData.summary.paidCount} paid · {txData.summary.pendingCount} pending
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Wallet Top-Ups &amp; Singles</p>
                  <p className="text-2xl font-bold text-[#1877F2] mt-1 tabular-nums">
                    $
                    {(
                      (txData.summary.revenueByFeature.wallet_topup ?? 0) +
                      txData.summary.revenueByFeature.dating_package
                    ).toLocaleString()}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    Top-Ups ${txData.summary.revenueByFeature.wallet_topup ?? 0} · Singles $
                    {txData.summary.revenueByFeature.dating_package}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Sponsored Ads Revenue</p>
                  <p className="text-2xl font-bold text-[#14213D] mt-1 tabular-nums">
                    $
                    {(
                      txData.summary.revenueByFeature.sponsored_job +
                      txData.summary.revenueByFeature.sponsored_market +
                      txData.summary.revenueByFeature.sponsored_house
                    ).toLocaleString()}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    Jobs ${txData.summary.revenueByFeature.sponsored_job} · Mkt $
                    {txData.summary.revenueByFeature.sponsored_market} · Hse $
                    {txData.summary.revenueByFeature.sponsored_house}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Refunds &amp; Gateways</p>
                  <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                    ${txData.summary.refundedRevenueUsd.toLocaleString()}
                  </p>
                  <p className="text-xs text-[#64748B] mt-1 tabular-nums">
                    PN ${txData.summary.revenueByGateway.paynow} · PP $
                    {txData.summary.revenueByGateway.paypal} · Man $
                    {txData.summary.revenueByGateway.manual} · Wlt $
                    {txData.summary.revenueByGateway.wallet ?? 0}
                  </p>
                </div>
              </div>

              {/* Gateway Configuration Banner */}
              <div className="bg-white border border-[#E5EAF1] rounded-xl px-4 py-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-bold text-slate-700">Gateway Integrations:</span>
                    <span
                      className={`font-semibold ${
                        txData.capabilities.paynowConfigured ? 'text-[#1455B8]' : 'text-amber-700'
                      }`}
                    >
                      Paynow Zimbabwe ({txData.capabilities.paynowConfigured ? 'Configured' : 'Env Required'})
                    </span>
                    <span
                      className={`font-semibold ${
                        txData.capabilities.paypalConfigured ? 'text-[#1455B8]' : 'text-amber-700'
                      }`}
                    >
                      PayPal Live ({txData.capabilities.paypalConfigured ? 'Active' : 'Env Required'})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={paypalDiagLoading}
                      onClick={() => void handleTestPayPalLive()}
                      className="min-h-[32px] px-2.5 rounded-lg border border-[#C5DCFD] bg-[#EAF3FF] hover:bg-[#d8e8ff] text-[#1455B8] text-[11px] font-semibold disabled:opacity-60"
                    >
                      {paypalDiagLoading ? 'Testing...' : 'Test PayPal Live'}
                    </button>
                  </div>
                </div>
                {paypalDiagResults && paypalDiagResults.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                    {paypalDiagResults.map((r) => (
                      <div
                        key={r.mode}
                        className={`p-2.5 rounded-lg border text-[11px] ${
                          r.connected
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <div className="font-bold uppercase">
                          {r.mode}: {r.connected ? 'Connected' : r.configured ? 'Connection Failed' : 'Not Configured'}
                          {' · '}Webhook {r.webhookConfigured ? 'Set' : 'Missing'}
                        </div>
                        <div className="mt-0.5 opacity-90">{r.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={txSearch}
                    onChange={(e) => setTxSearch(e.target.value)}
                    placeholder="Search reference, user, email, or item..."
                    className="w-full min-h-[40px] pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-sm"
                  />
                </div>
                <select
                  value={txFeatureFilter}
                  onChange={(e) => setTxFeatureFilter(e.target.value)}
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                >
                  <option value="all">All Features</option>
                  <option value="wallet_topup">Wallet Top-Ups</option>
                  <option value="dating_package">Dating Packages</option>
                  <option value="sponsored_job">Sponsored Jobs</option>
                  <option value="sponsored_market">Sponsored Market</option>
                  <option value="sponsored_house">Sponsored Houses</option>
                </select>
                <select
                  value={txGatewayFilter}
                  onChange={(e) => setTxGatewayFilter(e.target.value)}
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                >
                  <option value="all">All Gateways</option>
                  <option value="paynow">Paynow Zimbabwe</option>
                  <option value="paypal">PayPal</option>
                </select>
                <select
                  value={txStatusFilter}
                  onChange={(e) => setTxStatusFilter(e.target.value)}
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-sm"
                >
                  <option value="all">All Statuses</option>
                  <option value="pending">Pending</option>
                  <option value="paid">Paid</option>
                  <option value="failed">Failed</option>
                  <option value="refunded">Refunded</option>
                </select>
              </div>

              <div className="bg-white border border-[#E5EAF1] rounded-xl divide-y divide-slate-100 overflow-hidden">
                {txData.transactions.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">
                    No payment transactions match your filters.
                  </p>
                ) : (
                  txData.transactions
                    .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                    .map((tx) => (
                    <div
                      key={tx.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-bold uppercase ${
                              tx.status === 'paid'
                                ? 'text-[#1455B8]'
                                : tx.status === 'refunded' || tx.status === 'failed'
                                  ? 'text-red-600'
                                  : 'text-amber-700'
                            }`}
                          >
                            {tx.status}
                          </span>
                          <span>·</span>
                          <span className="font-bold text-slate-900 tabular-nums">
                            ${tx.amountUsd} {tx.currency}
                          </span>
                          <span>·</span>
                          <span className="uppercase font-semibold text-slate-600">{tx.gateway}</span>
                          <span>·</span>
                          <span className="text-slate-500">{tx.featureType.replace('_', ' ')}</span>
                        </div>
                        <p className="text-sm font-bold text-slate-900">{tx.targetTitle}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          Ref: <span className="font-mono text-slate-800">{tx.merchantReference}</span>
                          {tx.gatewayReference ? ` (Gateway: ${tx.gatewayReference})` : ''} ·{' '}
                          {tx.userName} ({tx.userEmail}) · {formatDateTime(tx.createdAt)}
                        </p>
                        {tx.refundReason && (
                          <p className="text-xs text-red-600">Refund note: {tx.refundReason}</p>
                        )}
                        {tx.adminNote && !tx.refundReason && (
                          <p className="text-xs text-slate-600">Note: {tx.adminNote}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {tx.status === 'pending' && (
                          <>
                            <input
                              type="text"
                              value={txNoteById[tx.id] ?? ''}
                              onChange={(e) =>
                                setTxNoteById((prev) => ({ ...prev, [tx.id]: e.target.value }))
                              }
                              placeholder="Admin note..."
                              className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs w-36"
                            />
                            <button
                              type="button"
                              onClick={() => handleConfirmCentralTx(tx)}
                              className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Confirm Paid
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFailCentralTx(tx)}
                              className="min-h-[36px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {tx.status === 'paid' && (
                          <button
                            type="button"
                            onClick={() => setRefundDialog({ tx, reason: '' })}
                            className="min-h-[36px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Refund
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
                <AdminPaginationBar
                  page={listPage}
                  totalItems={txData.transactions.length}
                  onPageChange={setListPage}
                />
              </div>
            </div>
          )}

          {/* SPONSORSHIPS & PAYMENTS */}
          {section === 'sponsorships' && sponsorshipData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Pending Payments</p>
                  <p className="text-xl font-bold text-amber-700 mt-1 tabular-nums">
                    {sponsorshipData.summary.pendingPayments}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Confirmed</p>
                  <p className="text-xl font-bold text-[#1877F2] mt-1 tabular-nums">
                    {sponsorshipData.summary.confirmedPayments}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Active Sponsored</p>
                  <p className="text-xl font-bold text-[#14213D] mt-1 tabular-nums">
                    {sponsorshipData.summary.activeSponsoredPosts}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4">
                  <p className="text-xs font-semibold text-[#64748B]">Expired</p>
                  <p className="text-xl font-bold text-slate-500 mt-1 tabular-nums">
                    {sponsorshipData.summary.expiredSponsorships}
                  </p>
                </div>
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 col-span-2 lg:col-span-1">
                  <p className="text-xs font-semibold text-[#64748B]">Total Revenue</p>
                  <p className="text-xl font-bold text-[#1455B8] mt-1 tabular-nums">
                    ${sponsorshipData.summary.totalRevenueUsd.toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Sponsorship Plans Manager */}
              {hasPerm('manage_sponsorships') && (
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-4">
                  <h2 className="text-sm font-bold text-[#14213D]">Sponsorship Pricing &amp; Durations</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {sponsorshipData.plans.map((plan) => (
                      <div
                        key={plan.id}
                        className="p-3 rounded-lg border border-slate-200 flex items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">{plan.name}</p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {plan.durationDays} days · ${plan.priceUsd} USD
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleTogglePlan(plan)}
                          className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold ${
                            plan.isActive
                              ? 'bg-[#EAF3FF] text-[#1455B8] border border-[#C5DCFD]'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {plan.isActive ? 'Active' : 'Disabled'}
                        </button>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleCreatePlan} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100">
                    <input
                      type="text"
                      required
                      value={newPlanName}
                      onChange={(e) => setNewPlanName(e.target.value)}
                      placeholder="Plan name (e.g. 60-Day Pro)"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      required
                      value={newPlanDays}
                      onChange={(e) => setNewPlanDays(e.target.value)}
                      placeholder="Days"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      step="any"
                      required
                      value={newPlanPrice}
                      onChange={(e) => setNewPlanPrice(e.target.value)}
                      placeholder="Price USD"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-3 rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs font-semibold"
                    >
                      Add Plan
                    </button>
                  </form>
                </div>
              )}

              {/* Sponsorship Payments Verification Table */}
              <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h2 className="text-sm font-bold text-[#14213D]">Sponsorship Payments Queue</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {sponsorshipData.payments.length === 0 ? (
                    <p className="p-6 text-center text-sm text-slate-500">No payment requests submitted yet.</p>
                  ) : (
                    sponsorshipData.payments
                      .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                      .map((pay) => (
                      <div
                        key={pay.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-bold uppercase ${
                                pay.status === 'confirmed'
                                  ? 'text-[#1455B8]'
                                  : pay.status === 'rejected'
                                    ? 'text-red-600'
                                    : pay.status === 'expired'
                                      ? 'text-slate-500'
                                      : 'text-amber-700'
                              }`}
                            >
                              {pay.status}
                            </span>
                            <span>·</span>
                            <span className="font-semibold text-slate-900 tabular-nums">
                              ${pay.amountUsd} USD ({pay.durationDays} days)
                            </span>
                            <span>·</span>
                            <span className="text-slate-500">{pay.paymentMethod}</span>
                          </div>
                          <h3 className="text-sm font-bold text-slate-900">
                            {pay.listingTitle}{' '}
                            <span className="text-xs font-normal text-slate-500">({pay.listingType} #{pay.listingId})</span>
                          </h3>
                          <p className="text-xs text-slate-500 tabular-nums">
                            Ref: <strong className="text-slate-800">{pay.paymentReference}</strong> · User:{' '}
                            {pay.userName} ({formatZimbabwePhoneDisplay(pay.userPhone || '')})
                            {pay.expiresAt ? ` · Expires ${formatShortDate(pay.expiresAt)}` : ''}
                          </p>
                        </div>

                        {pay.status === 'pending' && hasPerm('manage_payments') && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={paymentNoteById[pay.id] ?? ''}
                              onChange={(e) =>
                                setPaymentNoteById((prev) => ({ ...prev, [pay.id]: e.target.value }))
                              }
                              placeholder="Optional note..."
                              className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs w-40"
                            />
                            <button
                              type="button"
                              onClick={() => handleProcessPayment(pay, 'confirm')}
                              className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Confirm &amp; Activate
                            </button>
                            <button
                              type="button"
                              onClick={() => handleProcessPayment(pay, 'reject')}
                              className="min-h-[36px] px-3 rounded-lg border border-red-200 hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
                <AdminPaginationBar
                  page={listPage}
                  totalItems={sponsorshipData.payments.length}
                  onPageChange={setListPage}
                />
              </div>

              {sponsorshipData.activeListings.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h2 className="text-sm font-bold text-slate-900">Currently Active Sponsored Listings</h2>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {sponsorshipData.activeListings.map((s) => (
                      <div key={`${s.type}:${s.id}`} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-bold uppercase text-slate-500 mr-2">{s.type}</span>
                          <span className="font-semibold text-slate-900">{s.title}</span>
                          <span className="text-slate-500"> · {s.authorName} ({s.approvalStatus})</span>
                        </div>
                        <span className="text-slate-600 tabular-nums">
                          Expires {formatShortDate(s.sponsoredUntil)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* REPORTS */}
          {section === 'reports' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
              {reports.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No suspicious listing reports submitted.</p>
              ) : (
                reports
                  .slice((listPage - 1) * ADMIN_PAGE_SIZE, listPage * ADMIN_PAGE_SIZE)
                  .map((rep) => (
                  <div key={rep.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`font-semibold uppercase ${
                            rep.status === 'open'
                              ? 'text-red-600'
                              : rep.status === 'resolved'
                                ? 'text-[#1455B8]'
                                : 'text-slate-500'
                          }`}
                        >
                          {rep.status}
                        </span>
                        <span>·</span>
                        <span className="uppercase text-slate-500">{rep.listingType}</span>
                        <span>·</span>
                        <span className="text-slate-400">{formatDateTime(rep.createdAt)}</span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">{rep.listingTitle}</h3>
                      <p className="text-xs text-slate-600">
                        <strong>Reason:</strong> {rep.reason}
                        {rep.details ? ` — "${rep.details}"` : ''} (by {rep.reporterName})
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {rep.status === 'open' && (
                        <>
                          {rep.listingType === 'dating' && hasPerm('manage_dating') && (
                            <button
                              type="button"
                              onClick={() => handleDeleteDatingProfile(rep.listingId)}
                              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                            >
                              Delete Profile
                            </button>
                          )}
                          {rep.listingType === 'social' && hasPerm('moderate_ads') && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSocialPost(rep.listingId)}
                              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                            >
                              Remove Social Post
                            </button>
                          )}
                          {rep.listingType !== 'dating' && rep.listingType !== 'social' && hasPerm('moderate_ads') && (
                            <button
                              type="button"
                              onClick={() => handleDeleteListing(rep.listingType, rep.listingId)}
                              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                            >
                              Delete Ad
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleReportStatus(rep.id, 'resolved')}
                            className="min-h-[36px] px-3 rounded-lg border border-[#C5DCFD] bg-[#EAF3FF] text-[#1455B8] text-xs font-semibold"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReportStatus(rep.id, 'dismissed')}
                            className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold"
                          >
                            Dismiss
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
              <AdminPaginationBar
                page={listPage}
                totalItems={reports.length}
                onPageChange={setListPage}
              />
            </div>
          )}

          {/* CATEGORIES */}
          {section === 'categories' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddCategory}
                className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-2.5"
              >
                <select
                  value={newCatSection}
                  onChange={(e) => setNewCatSection(e.target.value as 'job' | 'market' | 'house')}
                  className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="job">Jobs Category</option>
                  <option value="market">Market Category</option>
                  <option value="house">House Type</option>
                </select>
                <input
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Category name..."
                  className="flex-1 min-w-[200px] min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Plus className="w-4 h-4" />
                  Add Category
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(['job', 'market', 'house'] as const).map((sec) => (
                  <div key={sec} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {sec === 'job' ? 'Job Categories' : sec === 'market' ? 'Market Categories' : 'House Types'}
                    </h3>
                    <div className="divide-y divide-slate-100">
                      {categories
                        .filter((c) => c.section === sec)
                        .map((c) => (
                          <div key={c.id} className="py-2 flex items-center justify-between gap-2 text-sm">
                            <span className="text-slate-800">{c.name}</span>
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(c.id)}
                              className="text-xs text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ADMINISTRATORS & PERMISSIONS (SUPER ADMIN) */}
          {section === 'admins' && (
            <div className="space-y-5">
              {currentAdmin.role === 'super_admin' && (
                <form
                  onSubmit={handleCreateAdmin}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
                >
                  <h2 className="text-sm font-bold text-slate-900">Create Administrator Account</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <input
                      type="text"
                      required
                      value={newAdminUsername}
                      onChange={(e) => setNewAdminUsername(e.target.value)}
                      placeholder="Username"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                    <input
                      type="email"
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="Admin Email (optional)"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                    <input
                      type="text"
                      required
                      value={newAdminFullName}
                      onChange={(e) => setNewAdminFullName(e.target.value)}
                      placeholder="Full Name"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      placeholder="Password (8+ chars)"
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
                    />
                    <select
                      value={newAdminRole}
                      onChange={(e) => {
                        const r = e.target.value as typeof newAdminRole;
                        setNewAdminRole(r);
                        setNewAdminPerms(ROLE_DEFAULTS[r] ?? []);
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="moderator">Moderator</option>
                      <option value="user_manager">User Manager</option>
                      <option value="sponsorship_manager">Sponsorship Manager</option>
                      <option value="super_admin">Super Admin</option>
                    </select>
                  </div>

                  {newAdminRole !== 'super_admin' && (
                    <div className="flex flex-wrap gap-2">
                      {(allPermissions.length ? allPermissions : ROLE_DEFAULTS.super_admin).map((perm) => {
                        const checked = newAdminPerms.includes(perm);
                        return (
                          <label
                            key={perm}
                            className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setNewAdminPerms((prev) =>
                                  prev.includes(perm)
                                    ? prev.filter((p) => p !== perm)
                                    : [...prev, perm]
                                )
                              }
                              className="sr-only"
                            />
                            {perm}
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="min-h-[42px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                  >
                    Create Admin Account
                  </button>
                </form>
              )}

              <div className="bg-white border border-[#E5EAF1] rounded-xl divide-y divide-slate-100">
                {adminAccounts.map((acc) => (
                  <div key={acc.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#14213D]">
                          {acc.fullName}{' '}
                          <span className="text-xs font-normal text-slate-500">(@{acc.username})</span>
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Email:{' '}
                          <span className="font-medium text-slate-900">
                            {acc.email || 'Not set'}
                          </span>
                        </p>
                        <p className="text-xs font-semibold uppercase text-[#1877F2] mt-0.5">
                          {acc.role.replace('_', ' ')} · {acc.isActive ? 'Active' : 'Inactive'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {currentAdmin.role === 'super_admin' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (editingAdminEmailId === acc.id) {
                                setEditingAdminEmailId(null);
                                setEditingAdminEmailVal('');
                              } else {
                                setEditingAdminEmailId(acc.id);
                                setEditingAdminEmailVal(acc.email || '');
                              }
                            }}
                            className="min-h-[34px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                            Edit Email
                          </button>
                        )}
                        {currentAdmin.role === 'super_admin' && acc.id !== currentAdmin.id && (
                          <button
                            type="button"
                            onClick={() => handleToggleAdminActive(acc)}
                            className="min-h-[34px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {acc.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </div>
                    {editingAdminEmailId === acc.id && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="email"
                          value={editingAdminEmailVal}
                          onChange={(e) => setEditingAdminEmailVal(e.target.value)}
                          placeholder="makuhwa05@gmail.com"
                          className="min-h-[38px] px-3 rounded-lg border border-slate-300 text-xs flex-1 min-w-[220px]"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveAdminEmail(acc)}
                          className="min-h-[38px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                        >
                          Save Email
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAdminEmailId(null);
                            setEditingAdminEmailVal('');
                          }}
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {(allPermissions.length ? allPermissions : ROLE_DEFAULTS.super_admin).map((perm) => {
                        const enabled = acc.role === 'super_admin' || acc.permissions.includes(perm);
                        return (
                          <button
                            key={perm}
                            type="button"
                            disabled={currentAdmin.role !== 'super_admin' || acc.role === 'super_admin'}
                            onClick={() => handleToggleAdminPermission(acc, perm)}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium border ${
                              enabled
                                ? 'bg-[#EAF3FF] text-[#1455B8] border-[#C5DCFD]'
                                : 'bg-slate-50 text-slate-400 border-slate-200'
                            }`}
                          >
                            {perm}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Change Signed-In Admin Password */}
              <form
                onSubmit={handleChangeMyAdminPassword}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#1877F2]" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Change My Admin Password</h2>
                    <p className="text-xs text-slate-500">
                      Signed in as <strong>{currentAdmin.email || currentAdmin.username}</strong>. Other active admin sessions will be signed out after updating.
                    </p>
                  </div>
                </div>
                {myAdminPwError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {myAdminPwError}
                  </p>
                )}
                {myAdminPwSuccess && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    {myAdminPwSuccess}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type={showMyAdminPw ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={myCurrentAdminPw}
                    onChange={(e) => setMyCurrentAdminPw(e.target.value)}
                    placeholder="Current password"
                    className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <input
                    type={showMyAdminPw ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={myNewAdminPw}
                    onChange={(e) => setMyNewAdminPw(e.target.value)}
                    placeholder="New password (8+ chars)"
                    className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                  <input
                    type={showMyAdminPw ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={myConfirmAdminPw}
                    onChange={(e) => setMyConfirmAdminPw(e.target.value)}
                    placeholder="Confirm new password"
                    className="min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                {myNewAdminPw && (() => {
                  const s = evaluatePasswordStrength(myNewAdminPw, 8);
                  return (
                    <div className="max-w-xs space-y-1">
                      <div className="grid grid-cols-4 gap-1">
                        {[1, 2, 3, 4].map((idx) => (
                          <div
                            key={idx}
                            className={`h-1 rounded-full ${idx <= s.score ? s.barClass : 'bg-slate-200'}`}
                          />
                        ))}
                      </div>
                      <p className={`text-[11px] font-semibold ${s.textClass}`}>Strength: {s.label}</p>
                    </div>
                  );
                })()}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowMyAdminPw((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    {showMyAdminPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {showMyAdminPw ? 'Hide passwords' : 'Show passwords'}
                  </button>
                  <button
                    type="submit"
                    disabled={myAdminPwBusy}
                    className="min-h-[40px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                  >
                    {myAdminPwBusy ? 'Updating...' : 'Update My Password'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* PLATFORM CONFIGURATION & SPONSORED CAMPAIGNS */}
          {section === 'config' && (
            <div className="space-y-6">
              {hasPerm('manage_settings') && platformConfig && (
                <form onSubmit={handleSavePlatformConfig} className="space-y-5">
                  {/* 1. Verified vs Non-Verified Tier Limits */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-[#14213D]">
                          Verified vs. Non-Verified Account Limits
                        </h2>
                        <p className="text-xs text-[#64748B]">
                          Configure daily allowances for each verification tier. Verification never grants paid Singles packages.
                        </p>
                      </div>
                      <button
                        type="submit"
                        disabled={savingConfig}
                        className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-60"
                      >
                        {savingConfig ? 'Saving...' : 'Save Configuration'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {(
                        [
                          { key: 'verified' as const, title: 'Verified Users (Higher Limits)', badge: 'bg-[#EAF3FF] text-[#1455B8]' },
                          { key: 'nonVerified' as const, title: 'Non-Verified Users (Standard Limits)', badge: 'bg-slate-100 text-[#64748B]' },
                        ]
                      ).map((tierInfo) => {
                        const limits = platformConfig.limits[tierInfo.key];
                        const fields: Array<{ k: keyof TierUsageLimits; label: string }> = [
                          { k: 'socialPostsPerDay', label: 'Social Posts / Day' },
                          { k: 'maxPhotosPerPost', label: 'Max Photos / Post' },
                          { k: 'maxVideosPerDay', label: 'Max Videos / Day' },
                          { k: 'maxVideoSizeMb', label: 'Max Video Size (MB)' },
                          { k: 'maxImageSizeMb', label: 'Max Image Size (MB)' },
                          { k: 'listingSubmissionsPerDay', label: 'Max Listings / Day' },
                          { k: 'dailyInteractionsLimit', label: 'Daily Interactions Limit' },
                        ];
                        return (
                          <div key={tierInfo.key} className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-3">
                            <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${tierInfo.badge}`}>
                              {tierInfo.title}
                            </span>
                            <div className="grid grid-cols-2 gap-2.5">
                              {fields.map((f) => (
                                <div key={f.k}>
                                  <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                                    {f.label}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={limits[f.k]}
                                    onChange={(e) => updateTierLimit(tierInfo.key, f.k, e.target.value)}
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold tabular-nums"
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Media, Multilingual & Auto-Location */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                      <h3 className="text-sm font-bold text-[#14213D]">Media Upload Controls</h3>
                      <label className="flex items-center gap-2 text-xs font-semibold text-[#14213D] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={platformConfig.media.allowVideoUploads}
                          onChange={(e) =>
                            setPlatformConfig({
                              ...platformConfig,
                              media: { ...platformConfig.media, allowVideoUploads: e.target.checked },
                            })
                          }
                          className="rounded border-slate-300 text-[#1877F2]"
                        />
                        Allow Video Uploads in Social Feed
                      </label>
                      <div>
                        <p className="text-[11px] font-semibold text-[#64748B] mb-1">Allowed Image Formats</p>
                        <div className="flex flex-wrap gap-3 text-xs">
                          {['image/jpeg', 'image/png', 'image/webp'].map((mime) => {
                            const checked = platformConfig.media.allowedImageTypes.includes(mime);
                            return (
                              <label key={mime} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const cur = platformConfig.media.allowedImageTypes;
                                    const next = checked ? cur.filter((x) => x !== mime) : [...cur, mime];
                                    if (next.length === 0) return;
                                    setPlatformConfig({
                                      ...platformConfig,
                                      media: { ...platformConfig.media, allowedImageTypes: next },
                                    });
                                  }}
                                />
                                {mime.replace('image/', '').toUpperCase()}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-[#64748B] mb-1">Allowed Video Formats</p>
                        <div className="flex flex-wrap gap-3 text-xs">
                          {['video/mp4', 'video/webm', 'video/quicktime'].map((mime) => {
                            const checked = platformConfig.media.allowedVideoTypes.includes(mime);
                            return (
                              <label key={mime} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const cur = platformConfig.media.allowedVideoTypes;
                                    const next = checked ? cur.filter((x) => x !== mime) : [...cur, mime];
                                    if (next.length === 0) return;
                                    setPlatformConfig({
                                      ...platformConfig,
                                      media: { ...platformConfig.media, allowedVideoTypes: next },
                                    });
                                  }}
                                />
                                {mime === 'video/quicktime' ? 'MOV' : mime.replace('video/', '').toUpperCase()}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-[#14213D]">Multilingual &amp; Location</h3>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                            platformIntegrations?.geminiConfigured
                              ? 'bg-[#EAF3FF] text-[#1455B8]'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          Gemini AI Translate:{' '}
                          {platformIntegrations?.geminiConfigured ? 'Configured' : 'GEMINI_API_KEY Needed'}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#14213D]">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={platformConfig.languages.translationEnabled}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                languages: {
                                  ...platformConfig.languages,
                                  translationEnabled: e.target.checked,
                                },
                              })
                            }
                          />
                          Enable On-Demand Translation
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={platformConfig.location.autoDetectCountry}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                location: {
                                  ...platformConfig.location,
                                  autoDetectCountry: e.target.checked,
                                },
                              })
                            }
                          />
                          Auto-Detect Approximate Country
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Default UI Language
                          </label>
                          <select
                            value={platformConfig.languages.defaultLanguage}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                languages: { ...platformConfig.languages, defaultLanguage: e.target.value },
                              })
                            }
                            className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          >
                            {SUPPORTED_LANGUAGES.map((l) => (
                              <option key={l.code} value={l.code}>
                                {l.label} ({l.nativeLabel})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                            Fallback Country
                          </label>
                          <select
                            value={platformConfig.location.defaultCountry}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                location: { ...platformConfig.location, defaultCountry: e.target.value },
                              })
                            }
                            className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                          >
                            {ALL_COUNTRIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 3. Smart Feed Ranking & Sponsored Placement */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                      <h3 className="text-sm font-bold text-[#14213D]">Smart Feed Ranking Weights</h3>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Default Sort</label>
                          <select
                            value={platformConfig.ranking.defaultSort}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: { ...platformConfig.ranking, defaultSort: e.target.value as FeedSortMode },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs"
                          >
                            <option value="recommended">Recommended</option>
                            <option value="popular">Popular</option>
                            <option value="latest">Latest</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Likes Weight</label>
                          <input
                            type="number"
                            step="0.1"
                            value={platformConfig.ranking.likesWeight}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: { ...platformConfig.ranking, likesWeight: Number(e.target.value) || 0 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Views Weight</label>
                          <input
                            type="number"
                            step="0.05"
                            value={platformConfig.ranking.viewsWeight}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: { ...platformConfig.ranking, viewsWeight: Number(e.target.value) || 0 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Comments Weight</label>
                          <input
                            type="number"
                            step="0.1"
                            value={platformConfig.ranking.commentsWeight}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: { ...platformConfig.ranking, commentsWeight: Number(e.target.value) || 0 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Shares Weight</label>
                          <input
                            type="number"
                            step="0.1"
                            value={platformConfig.ranking.sharesWeight}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: { ...platformConfig.ranking, sharesWeight: Number(e.target.value) || 0 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Decay (Hours)</label>
                          <input
                            type="number"
                            min={1}
                            value={platformConfig.ranking.recencyDecayHours}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                ranking: {
                                  ...platformConfig.ranking,
                                  recencyDecayHours: Number(e.target.value) || 24,
                                },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#14213D]">Sponsored Feed Placement Rules</h3>
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={platformConfig.sponsored.enabled}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                sponsored: { ...platformConfig.sponsored, enabled: e.target.checked },
                              })
                            }
                          />
                          Enabled
                        </label>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Every N Posts</label>
                          <input
                            type="number"
                            min={2}
                            max={20}
                            value={platformConfig.sponsored.frequency}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                sponsored: { ...platformConfig.sponsored, frequency: Number(e.target.value) || 4 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Max / Feed Page</label>
                          <input
                            type="number"
                            min={0}
                            max={15}
                            value={platformConfig.sponsored.maxPerFeed}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                sponsored: { ...platformConfig.sponsored, maxPerFeed: Number(e.target.value) || 0 },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Default Price $</label>
                          <input
                            type="number"
                            min={1}
                            step="any"
                            value={platformConfig.sponsored.defaultPriceUsd}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                sponsored: {
                                  ...platformConfig.sponsored,
                                  defaultPriceUsd: Number(e.target.value) || 5,
                                },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-[#64748B] mb-1">Default Days</label>
                          <input
                            type="number"
                            min={1}
                            value={platformConfig.sponsored.defaultDurationDays}
                            onChange={(e) =>
                              setPlatformConfig({
                                ...platformConfig,
                                sponsored: {
                                  ...platformConfig.sponsored,
                                  defaultDurationDays: Number(e.target.value) || 7,
                                },
                              })
                            }
                            className="w-full min-h-[36px] px-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </form>
              )}

              {/* Sponsored Campaigns Manager */}
              {(hasPerm('manage_sponsorships') || hasPerm('manage_settings')) && (
                <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-[#1877F2]" />
                    <h2 className="text-sm font-bold text-[#14213D]">
                      Sponsored Feed Campaigns ({campaigns.length})
                    </h2>
                  </div>

                  {hasPerm('manage_sponsorships') && (
                    <form
                      onSubmit={handleCreateCampaign}
                      className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
                    >
                      <input
                        type="text"
                        required
                        value={newCampTitle}
                        onChange={(e) => setNewCampTitle(e.target.value)}
                        placeholder="Campaign title..."
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:col-span-2"
                      />
                      <select
                        value={newCampCountry}
                        onChange={(e) => setNewCampCountry(e.target.value)}
                        className="min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                      >
                        <option value="All">All Countries</option>
                        {ALL_COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={newCampCity}
                        onChange={(e) => setNewCampCity(e.target.value)}
                        placeholder="City (or All)"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={newCampDesc}
                        onChange={(e) => setNewCampDesc(e.target.value)}
                        placeholder="Sponsored message / description..."
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs sm:col-span-2"
                      />
                      <input
                        type="url"
                        value={newCampImage}
                        onChange={(e) => setNewCampImage(e.target.value)}
                        placeholder="Optional image URL (https://...)"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                      <input
                        type="url"
                        value={newCampCtaUrl}
                        onChange={(e) => setNewCampCtaUrl(e.target.value)}
                        placeholder="CTA link URL (https://...)"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                      <input
                        type="text"
                        value={newCampCtaLabel}
                        onChange={(e) => setNewCampCtaLabel(e.target.value)}
                        placeholder="CTA button label"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={newCampPrice}
                        onChange={(e) => setNewCampPrice(e.target.value)}
                        placeholder="Budget USD"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                      />
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={newCampDays}
                        onChange={(e) => setNewCampDays(e.target.value)}
                        placeholder="Duration days"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                      />
                      <button
                        type="submit"
                        disabled={savingCampaign}
                        className="min-h-[38px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {savingCampaign ? 'Launching...' : 'Launch Campaign'}
                      </button>
                    </form>
                  )}

                  {campaigns.length === 0 ? (
                    <p className="text-xs text-[#64748B] py-4 text-center">
                      No dedicated sponsored campaigns created yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {campaigns.map((camp) => (
                        <div key={camp.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-[#14213D] text-sm">{camp.title}</span>
                              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold uppercase">
                                {camp.approvalStatus}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  camp.isActive ? 'bg-[#EAF3FF] text-[#1455B8]' : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {camp.isActive ? 'Active' : 'Paused'}
                              </span>
                            </div>
                            <p className="text-[#64748B] truncate max-w-xl">{camp.description}</p>
                            <p className="text-[11px] text-[#64748B] tabular-nums">
                              Target: {camp.country} / {camp.city} · {camp.impressionsCount} impressions ·{' '}
                              {camp.clicksCount} clicks · Ends {formatShortDate(camp.endsAt)}
                            </p>
                          </div>

                          {hasPerm('manage_sponsorships') && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleToggleCampaign(camp, { isActive: !camp.isActive })}
                                className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold"
                              >
                                {camp.isActive ? 'Pause' : 'Resume'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCampaign(camp.id)}
                                className="min-h-[32px] px-2 rounded-lg text-red-600 hover:bg-red-50"
                                title="Delete campaign"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* AUDIT LOGS, SETTINGS & BACKUP */}
          {section === 'logs' && (
            <div className="space-y-5">
              {hasPerm('manage_settings') && (
                <div className="space-y-5">
                  {/* Dedicated Branding Card with Live Previews */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[#14213D]">Branding &amp; Site Identity</h2>
                        <p className="text-xs text-[#64748B]">
                          Upload your BLUEYAD logo and browser favicon. Changes persist across restarts and update live on all open pages.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveBranding}
                        disabled={brandingSaving}
                        className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Check className="w-4 h-4" />
                        {brandingSaving ? 'Saving...' : 'Save Branding'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Site Name
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={siteName}
                          onChange={(e) => setSiteName(e.target.value)}
                          placeholder="BLUEYAD"
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Brand Tagline
                        </label>
                        <input
                          type="text"
                          maxLength={90}
                          value={siteTagline}
                          onChange={(e) => setSiteTagline(e.target.value)}
                          placeholder="CONNECT. DISCOVER. GROW."
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* Logo Upload & Preview */}
                      <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="text-xs font-bold text-[#14213D]">BLUEYAD Logo</h3>
                            <p className="text-[11px] text-[#64748B]">
                              PNG, JPG, or WebP · Max 8 MB (auto-optimized under 420 KB)
                            </p>
                          </div>
                          {siteLogo && (
                            <button
                              type="button"
                              onClick={() => {
                                setSiteLogo(null);
                                setLogoStatus('Logo removed (click Save Branding to apply)');
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg border border-red-200 bg-white text-[11px] font-semibold text-red-600 hover:bg-red-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        <div className="rounded-lg border border-[#E5EAF1] bg-white px-4 py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            {siteLogo ? (
                              <img
                                src={siteLogo}
                                alt="Logo header preview"
                                className="h-9 w-auto max-w-[140px] object-contain shrink-0"
                              />
                            ) : (
                              <span className="w-8 h-8 rounded-lg bg-[#1877F2] text-white font-extrabold text-sm flex items-center justify-center shrink-0">
                                {(siteName || 'B').slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <span className="font-display text-sm font-extrabold text-[#14213D] truncate">
                              {siteName || 'BLUEYAD'}
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-[#64748B] uppercase tracking-wider shrink-0">
                            Header Preview
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="min-h-[40px] px-3.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#1877F2]" />
                            {siteLogo ? 'Replace Logo' : 'Upload Logo'}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={handleUploadBrandLogo}
                              className="sr-only"
                            />
                          </label>
                          {logoStatus && (
                            <span className="text-[11px] font-medium text-[#1455B8]">{logoStatus}</span>
                          )}
                        </div>
                      </div>

                      {/* Favicon Upload & Browser Tab Preview */}
                      <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="text-xs font-bold text-[#14213D]">Website Favicon</h3>
                            <p className="text-[11px] text-[#64748B]">
                              Square PNG, JPG, or WebP · Max 4 MB (auto-resized to 128×128)
                            </p>
                          </div>
                          {siteFavicon && (
                            <button
                              type="button"
                              onClick={() => {
                                setSiteFavicon(null);
                                setFaviconStatus('Favicon removed (click Save Branding to apply)');
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg border border-red-200 bg-white text-[11px] font-semibold text-red-600 hover:bg-red-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        <div className="rounded-lg border border-[#E5EAF1] bg-slate-200/70 px-3 pt-2 pb-0">
                          <div className="bg-white rounded-t-lg border border-b-0 border-[#E5EAF1] px-3 py-2 flex items-center gap-2 max-w-[260px]">
                            <div className="w-4 h-4 rounded-sm overflow-hidden flex items-center justify-center shrink-0 bg-[#EAF3FF]">
                              {siteFavicon ? (
                                <img
                                  src={siteFavicon}
                                  alt="Favicon tab preview"
                                  className="w-4 h-4 object-contain"
                                />
                              ) : (
                                <ImageIcon className="w-3 h-3 text-[#1877F2]" />
                              )}
                            </div>
                            <span className="text-[11px] font-semibold text-[#14213D] truncate">
                              {siteName || 'BLUEYAD'} — {siteTagline || 'CONNECT. DISCOVER. GROW.'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <label className="min-h-[40px] px-3.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-[#14213D] inline-flex items-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5 text-[#1877F2]" />
                            {siteFavicon ? 'Replace Favicon' : 'Upload Favicon'}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={handleUploadBrandFavicon}
                              className="sr-only"
                            />
                          </label>
                          {faviconStatus && (
                            <span className="text-[11px] font-medium text-[#1455B8]">{faviconStatus}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Platform Settings & Backup */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-bold text-[#14213D]">Platform Settings &amp; Backup</h2>
                        <p className="text-xs text-[#64748B]">
                          Configure primary admin email, sponsorship payment instructions, default listing expiry, or export a JSON snapshot.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleDownloadBackup}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" />
                        Export JSON Backup
                      </button>
                    </div>

                    <form onSubmit={handleSaveSettings} className="space-y-4 pt-3 border-t border-slate-100">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Primary Admin Email
                          </label>
                          <input
                            type="email"
                            maxLength={120}
                            value={adminEmail}
                            onChange={(e) => setAdminEmail(e.target.value)}
                            placeholder="makuhwa05@gmail.com"
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Default Listing Expiry (Days)
                          </label>
                          <input
                            type="number"
                            min="1"
                            max="365"
                            value={listingExpiryDays}
                            onChange={(e) => setListingExpiryDays(e.target.value)}
                            className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs w-40"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Sponsorship Payment Instructions
                        </label>
                        <textarea
                          rows={2}
                          value={paymentInstructions}
                          onChange={(e) => setPaymentInstructions(e.target.value)}
                          className="w-full p-3 rounded-lg border border-slate-300 text-xs"
                        />
                      </div>
                      <button
                        type="submit"
                        className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
                      >
                        Save Settings
                      </button>
                    </form>
                  </div>

                  {/* Support via WhatsApp */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <MessageSquare className="w-4 h-4 text-[#16A34A]" />
                        <div>
                          <h2 className="text-sm font-bold text-[#14213D]">Support via WhatsApp</h2>
                          <p className="text-xs text-[#64748B]">
                            Configure the WhatsApp support number and default message shown in the footer and floating support button.
                          </p>
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#14213D] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={supportWaEnabled}
                          onChange={(e) => setSupportWaEnabled(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-[#16A34A] focus:ring-[#16A34A]"
                        />
                        Enabled
                      </label>
                    </div>
                    <form onSubmit={handleSaveSupportWhatsapp} className="space-y-3 pt-3 border-t border-slate-100">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Direct WhatsApp Link (No phone number or WhatsApp ID required)
                        </label>
                        <input
                          type="url"
                          value={supportWaLink}
                          onChange={(e) => setSupportWaLink(e.target.value)}
                          placeholder="https://chat.whatsapp.com/... or https://wa.me/message/... or https://whatsapp.com/channel/..."
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                        />
                        <p className="text-[11px] text-[#64748B] mt-1">
                          Paste any official WhatsApp link (`wa.me`, `chat.whatsapp.com`, `whatsapp.com/channel`, `api.whatsapp.com`). Leave the phone number empty if you prefer link-only access.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Support WhatsApp Number (Optional if Link is set)
                          </label>
                          <input
                            type="tel"
                            value={supportWaNumber}
                            onChange={(e) => setSupportWaNumber(e.target.value)}
                            placeholder="+263771234567"
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Default Prefilled Message (used with phone number)
                          </label>
                          <input
                            type="text"
                            value={supportWaMessage}
                            onChange={(e) => setSupportWaMessage(e.target.value)}
                            placeholder="Hello BLUEYAD Support, I need assistance."
                            maxLength={400}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[11px] text-[#64748B] break-all">
                          {supportWaLink.trim()
                            ? `Preview (Link): ${supportWaLink.trim()}`
                            : supportWaNumber.replace(/[^\d]/g, '').length >= 7
                              ? `Preview (Number): https://wa.me/${supportWaNumber.replace(/[^\d]/g, '')}`
                              : 'Enter a WhatsApp link OR a phone number with country code to activate the WhatsApp button.'}
                        </span>
                        <button
                          type="submit"
                          disabled={waSaving}
                          className="min-h-[40px] px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold disabled:opacity-60"
                        >
                          {waSaving ? 'Saving...' : 'Save WhatsApp Support'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Legal Pages Editor */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#1877F2]" />
                        <div>
                          <h2 className="text-sm font-bold text-[#14213D]">Legal Pages</h2>
                          <p className="text-xs text-[#64748B]">
                            Edit the Terms of Service, Privacy Policy, Cookie Policy, and Community Guidelines linked in the footer. Use &ldquo;## Heading&rdquo; for section titles.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={legalSaving}
                        onClick={() => void handleSaveLegalPages()}
                        className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold disabled:opacity-60"
                      >
                        {legalSaving ? 'Saving...' : 'Save Legal Pages'}
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                      {(
                        [
                          { slug: 'terms', label: 'Terms of Service' },
                          { slug: 'privacy', label: 'Privacy Policy' },
                          { slug: 'cookies', label: 'Cookie Policy' },
                          { slug: 'guidelines', label: 'Community Guidelines' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.slug}
                          type="button"
                          onClick={() => setActiveLegalTab(t.slug)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                            activeLegalTab === t.slug
                              ? 'bg-[#14213D] text-white'
                              : 'bg-[#F7F9FC] text-[#64748B] hover:text-[#14213D] hover:bg-[#EAF3FF]'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={12}
                      value={legalPagesDraft[activeLegalTab]}
                      onChange={(e) =>
                        setLegalPagesDraft((prev) => ({
                          ...prev,
                          [activeLegalTab]: e.target.value,
                        }))
                      }
                      className="w-full p-3 rounded-lg border border-slate-300 text-xs font-mono leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                      placeholder="Write policy content here. Use ## for headings and blank lines between paragraphs."
                    />
                  </div>
                </div>
              )}

              {hasPerm('view_logs') && (
                <>
                  {/* Notification Delivery Status */}
                  <div className="bg-white border border-[#E5EAF1] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Bell className="w-4 h-4 text-[#1877F2]" />
                        <h2 className="text-sm font-bold text-[#14213D]">
                          Notification Delivery Status
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-semibold text-[#1455B8]">In-App: Active</span>
                        <span
                          className={`font-semibold ${
                            notificationLogsData?.integrations.emailConfigured
                              ? 'text-[#1455B8]'
                              : 'text-amber-700'
                          }`}
                        >
                          Email
                          {notificationLogsData?.integrations.emailConfigured &&
                          notificationLogsData?.integrations.emailProviderLabel
                            ? ` (${notificationLogsData.integrations.emailProviderLabel})`
                            : ''}
                          :{' '}
                          {notificationLogsData?.integrations.emailConfigured
                            ? 'Configured'
                            : 'Credentials Needed'}
                        </span>
                        <span
                          className={`font-semibold ${
                            notificationLogsData?.integrations.whatsappConfigured
                              ? 'text-[#1455B8]'
                              : 'text-amber-700'
                          }`}
                        >
                          WhatsApp Cloud:{' '}
                          {notificationLogsData?.integrations.whatsappConfigured
                            ? 'Configured'
                            : 'Credentials Needed'}
                        </span>
                        {hasPerm('manage_settings') && (
                          <button
                            type="button"
                            onClick={handleSendTestEmail}
                            disabled={testEmailBusy}
                            className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#14213D] disabled:opacity-50"
                          >
                            {testEmailBusy ? 'Sending…' : 'Send Test Email'}
                          </button>
                        )}
                        <select
                          value={notificationChannelFilter}
                          onChange={(e) =>
                            setNotificationChannelFilter(
                              e.target.value as 'all' | 'in_app' | 'email' | 'whatsapp'
                            )
                          }
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs"
                        >
                          <option value="all">All Channels</option>
                          <option value="in_app">In-App</option>
                          <option value="email">Email</option>
                          <option value="whatsapp">WhatsApp</option>
                        </select>
                      </div>
                    </div>
                    {testEmailStatus && (
                      <div
                        className={`px-4 py-2 text-xs border-b border-slate-100 flex items-center justify-between gap-2 ${
                          testEmailStatus.ok
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        <span>{testEmailStatus.text}</span>
                        <button
                          type="button"
                          onClick={() => setTestEmailStatus(null)}
                          className="text-current opacity-70 hover:opacity-100 font-semibold"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                      {!notificationLogsData || notificationLogsData.logs.length === 0 ? (
                        <p className="p-6 text-center text-xs text-slate-500">
                          No notification delivery records yet.
                        </p>
                      ) : (
                        notificationLogsData.logs.map((nl) => (
                          <div
                            key={nl.id}
                            className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold uppercase text-[#1877F2]">
                                  {nl.channel}
                                </span>
                                <span
                                  className={`font-bold uppercase ${
                                    nl.status === 'delivered'
                                      ? 'text-[#1455B8]'
                                      : nl.status === 'failed'
                                        ? 'text-red-600'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {nl.status}
                                </span>
                                <span className="font-semibold text-[#14213D]">
                                  {nl.userName} ({nl.recipient})
                                </span>
                              </div>
                              <p className="text-slate-700 font-medium mt-0.5 truncate">
                                {nl.title || `${nl.provider} delivery`}
                              </p>
                              {nl.detail && (
                                <p className="text-[11px] text-slate-500 truncate">{nl.detail}</p>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                              {formatDateTime(nl.createdAt)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Audit Log */}
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
                      <Activity className="w-4 h-4 text-slate-500" />
                      <h2 className="text-sm font-bold text-slate-900">Security &amp; Audit Log</h2>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                      {logs.map((log) => (
                        <div key={log.id} className="px-4 py-3 flex items-start justify-between gap-3">
                          <div>
                            <p className="text-sm text-slate-800">{log.summary}</p>
                            <p className="text-xs text-slate-400">
                              {log.actorType.toUpperCase()} · {log.actorName} · {log.action}
                            </p>
                          </div>
                          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTime(log.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Inspect User Modal */}
      {inspectedUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setInspectedUser(null)}
        >
          <div
            className="bg-white w-full max-w-xl rounded-2xl border border-slate-200 max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">User Inspection &amp; Quick Controls</h3>
              <button
                type="button"
                onClick={() => setInspectedUser(null)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {inspectedUser.user.avatar && (
                    <img
                      src={inspectedUser.user.avatar}
                      alt={inspectedUser.user.fullName}
                      className="w-12 h-12 rounded-full object-contain bg-[#F7F9FC] border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold text-[#14213D] text-base flex items-center gap-1.5">
                      <span>{inspectedUser.user.fullName}</span>
                      {inspectedUser.user.verificationStatus === 'verified' && (
                        <BadgeCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      {inspectedUser.user.email} ·{' '}
                      {formatZimbabwePhoneDisplay(inspectedUser.user.whatsapp || inspectedUser.user.phone) || 'No phone'} ·{' '}
                      {inspectedUser.user.city}
                    </p>
                    <p className="text-xs font-semibold mt-1">
                      Email:{' '}
                      <span className={inspectedUser.user.emailVerified ? 'text-emerald-700' : 'text-amber-700'}>
                        {inspectedUser.user.emailVerified ? 'Verified' : 'Not Verified'}
                      </span>{' '}
                      · Blue Badge:{' '}
                      <span className="text-[#1877F2] capitalize">{inspectedUser.user.verificationStatus}</span> ·
                      Account: <span className="text-slate-700 capitalize">{inspectedUser.user.accountStatus}</span>
                      {inspectedUser.user.createdAt ? (
                        <> · Joined: <span className="text-slate-600">{formatShortDate(inspectedUser.user.createdAt)}</span></>
                      ) : null}
                    </p>
                  </div>
                </div>
              </div>

              {/* Quick Super Admin / Manager Action Bar */}
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1]">
                <div className="mr-auto">
                  <p className="text-[11px] font-semibold uppercase text-[#64748B]">Wallet Balance</p>
                  <p className="text-lg font-extrabold text-[#1455B8] tabular-nums">
                    ${Number(inspectedUser.user.walletBalanceUsd ?? 0).toFixed(2)} USD
                  </p>
                </div>
                {(hasPerm('manage_users') || hasPerm('manage_payments')) && (
                  <button
                    type="button"
                    onClick={() => openWalletModal(inspectedUser.user)}
                    className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    Add / Adjust Funds
                  </button>
                )}
                {hasPerm('manage_users') && (
                  <button
                    type="button"
                    onClick={() => openEditUserModal(inspectedUser.user)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Profile
                  </button>
                )}
                {hasPerm('manage_users') &&
                  onImpersonateUser &&
                  inspectedUser.user.accountStatus !== 'suspended' && (
                    <button
                      type="button"
                      disabled={impersonatingUserId === inspectedUser.user.id}
                      onClick={() => handleImpersonateUser(inspectedUser.user)}
                      className="min-h-[36px] px-3 rounded-lg bg-[#14213D] hover:bg-[#1e2f54] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <LogIn className="w-3.5 h-3.5 text-[#60A5FA]" />
                      {impersonatingUserId === inspectedUser.user.id
                        ? 'Opening...'
                        : 'Log in as User'}
                    </button>
                  )}
                {hasPerm('verify_users') &&
                  (inspectedUser.user.verificationStatus !== 'verified' ? (
                    <button
                      type="button"
                      onClick={() => handleChangeVerification(inspectedUser.user, 'verified')}
                      className="min-h-[36px] px-3 rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <BadgeCheck className="w-3.5 h-3.5" />
                      Verify Account
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleChangeVerification(inspectedUser.user, 'unverified')}
                      className="min-h-[36px] px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                    >
                      Remove Verification
                    </button>
                  ))}
              </div>

              {inspectedUser.datingProfile && (
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <p className="text-xs font-bold uppercase text-[#1877F2]">Singles Dating Profile</p>
                  <div className="p-2.5 rounded-lg bg-[#EAF3FF]/60 border border-[#C5DCFD] flex items-center justify-between gap-2 text-xs">
                    <div>
                      <strong>{inspectedUser.datingProfile.displayName}</strong> ({inspectedUser.datingProfile.age} ·{' '}
                      {inspectedUser.datingProfile.gender} · {inspectedUser.datingProfile.city}) —{' '}
                      <span className="uppercase font-semibold">{inspectedUser.datingProfile.approvalStatus}</span>
                    </div>
                    {inspectedUser.datingProfile.approvalStatus !== 'approved' && hasPerm('manage_dating') && (
                      <button
                        type="button"
                        onClick={() => handleApproveDatingFromInspect(inspectedUser.datingProfile!.id)}
                        className="min-h-[30px] px-2.5 rounded bg-[#1877F2] hover:bg-[#1455B8] text-white text-[11px] font-semibold shrink-0"
                      >
                        Approve Profile
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2 border-t border-slate-100 pt-3">
                <p className="text-xs font-bold uppercase text-slate-500">
                  Listings ({inspectedUser.jobs.length + inspectedUser.market.length + inspectedUser.houses.length})
                </p>
                {inspectedUser.jobs.map((j) => (
                  <div
                    key={`j-${j.id}`}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate">
                      <strong>Job:</strong> {j.title} ({j.approvalStatus})
                    </span>
                    {j.approvalStatus !== 'approved' && hasPerm('moderate_ads') && (
                      <button
                        type="button"
                        onClick={() => handleApproveFromInspect('job', j.id, j.title)}
                        className="min-h-[28px] px-2.5 rounded bg-[#1877F2] hover:bg-[#1455B8] text-white text-[11px] font-semibold shrink-0"
                      >
                        Approve Ad
                      </button>
                    )}
                  </div>
                ))}
                {inspectedUser.market.map((m) => (
                  <div
                    key={`m-${m.id}`}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate">
                      <strong>Market:</strong> {m.title} ({m.approvalStatus})
                    </span>
                    {m.approvalStatus !== 'approved' && hasPerm('moderate_ads') && (
                      <button
                        type="button"
                        onClick={() => handleApproveFromInspect('market', m.id, m.title)}
                        className="min-h-[28px] px-2.5 rounded bg-[#1877F2] hover:bg-[#1455B8] text-white text-[11px] font-semibold shrink-0"
                      >
                        Approve Ad
                      </button>
                    )}
                  </div>
                ))}
                {inspectedUser.houses.map((h) => (
                  <div
                    key={`h-${h.id}`}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate">
                      <strong>House:</strong> {h.title} ({h.approvalStatus})
                    </span>
                    {h.approvalStatus !== 'approved' && hasPerm('moderate_ads') && (
                      <button
                        type="button"
                        onClick={() => handleApproveFromInspect('house', h.id, h.title)}
                        className="min-h-[28px] px-2.5 rounded bg-[#1877F2] hover:bg-[#1455B8] text-white text-[11px] font-semibold shrink-0"
                      >
                        Approve Ad
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {(inspectedUser.walletTransactions?.length ?? 0) > 0 && (
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <p className="text-xs font-bold uppercase text-slate-500">Wallet Activity</p>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {inspectedUser.walletTransactions!.map((wt) => (
                      <div
                        key={wt.id}
                        className="px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 truncate">{wt.note}</p>
                          <p className="text-[11px] text-slate-400">
                            {wt.reference} · {wt.actorName} · Balance: ${wt.balanceAfterUsd.toFixed(2)}
                          </p>
                        </div>
                        <span
                          className={`font-bold tabular-nums shrink-0 ${
                            wt.type === 'debit' ? 'text-red-600' : 'text-[#1455B8]'
                          }`}
                        >
                          {wt.type === 'debit' ? '-' : '+'}${wt.amountUsd.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit User Modal (Full Name, Email, Contact, Location, Opt-in, Photo) */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setEditingUser(null)}
        >
          <form
            onSubmit={handleSaveEditedUser}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 max-h-[90vh] overflow-y-auto p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Edit User Profile</h3>
              <button type="button" onClick={() => setEditingUser(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-full bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
                {editUserAvatar ? (
                  <img src={editUserAvatar} alt={editUserName} className="w-full h-full object-contain bg-white" />
                ) : (
                  <Users className="w-6 h-6 text-slate-400" />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[36px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Change Photo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleEditUserAvatarUpload}
                    className="sr-only"
                  />
                </label>
                {editUserAvatar && (
                  <button
                    type="button"
                    onClick={() => setEditUserAvatar(null)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={editUserName}
                onChange={(e) => setEditUserName(e.target.value)}
                placeholder="Full Name"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                value={editUserEmail}
                onChange={(e) => setEditUserEmail(e.target.value)}
                placeholder="Email"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                <input
                  type="tel"
                  value={editUserPhone}
                  onChange={(e) => setEditUserPhone(e.target.value)}
                  placeholder="0771234567"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">WhatsApp</label>
                <input
                  type="tel"
                  value={editUserWhatsapp}
                  onChange={(e) => setEditUserWhatsapp(e.target.value)}
                  placeholder="0771234567"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                <select
                  value={editUserCity}
                  onChange={(e) => setEditUserCity(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {ZIMBABWE_LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Singles Opt-In</label>
                <select
                  value={editUserDatingOptIn}
                  onChange={(e) => setEditUserDatingOptIn(e.target.value as 'unset' | 'yes' | 'no')}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="unset">Unset</option>
                  <option value="yes">Yes (18+ Singles)</option>
                  <option value="no">No</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin / Verification Note</label>
              <input
                type="text"
                value={editUserVerifyNote}
                onChange={(e) => setEditUserVerifyNote(e.target.value)}
                placeholder="Optional note shown to user..."
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full min-h-[44px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold"
            >
              Save User Profile
            </button>
          </form>
        </div>
      )}

      {/* Add / Adjust User Wallet Funds Modal */}
      {walletModalUser && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setWalletModalUser(null)}
        >
          <form
            onSubmit={handleWalletSubmit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#14213D]">Manage User Wallet</h3>
                <p className="text-xs text-[#64748B]">
                  {walletModalUser.fullName} · Current Balance:{' '}
                  <strong className="text-[#1455B8] tabular-nums">
                    ${Number(walletModalUser.walletBalanceUsd ?? 0).toFixed(2)} USD
                  </strong>
                </p>
              </div>
              <button type="button" onClick={() => setWalletModalUser(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => setWalletTxType('credit')}
                className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                  walletTxType === 'credit'
                    ? 'bg-[#1877F2] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                + Add Funds (Credit)
              </button>
              <button
                type="button"
                onClick={() => setWalletTxType('debit')}
                className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                  walletTxType === 'debit'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                - Deduct (Debit)
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Amount (USD)</label>
              <div className="flex items-center gap-2 mb-2">
                {['5', '10', '20', '50'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setWalletAmount(preset)}
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold tabular-nums ${
                      walletAmount === preset
                        ? 'border-[#1877F2] bg-[#EAF3FF] text-[#1455B8]'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    ${preset}
                  </button>
                ))}
              </div>
              <input
                type="number"
                required
                min="0.01"
                max="10000"
                step="0.01"
                value={walletAmount}
                onChange={(e) => setWalletAmount(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Reason / Note</label>
              <input
                type="text"
                value={walletNote}
                onChange={(e) => setWalletNote(e.target.value)}
                placeholder="e.g. Promotional credit or adjustment note"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={walletSubmitting}
              className={`w-full min-h-[44px] rounded-lg text-white text-sm font-semibold disabled:opacity-60 ${
                walletTxType === 'credit'
                  ? 'bg-[#1877F2] hover:bg-[#1455B8]'
                  : 'bg-red-600 hover:bg-red-700'
              }`}
            >
              {walletSubmitting
                ? 'Updating Wallet...'
                : walletTxType === 'credit'
                  ? `Add $${Number(walletAmount || 0).toFixed(2)} USD to Wallet`
                  : `Deduct $${Number(walletAmount || 0).toFixed(2)} USD from Wallet`}
            </button>
          </form>
        </div>
      )}

      {/* Preview Listing Modal */}
      {previewListing && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setPreviewListing(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Advertisement Preview</h3>
              <button type="button" onClick={() => setPreviewListing(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-sm">
              <p className="text-xs font-bold uppercase text-slate-500">
                {previewListing.type} · {previewListing.approvalStatus}
              </p>
              <h4 className="text-lg font-bold text-slate-900">{previewListing.title}</h4>
              <p className="text-xs text-slate-500">
                {previewListing.subtitle} · {previewListing.location} · {previewListing.priceLabel}
              </p>
              <p className="text-slate-700 whitespace-pre-line">
                {String(previewListing.raw.description ?? '')}
              </p>
              {typeof previewListing.raw.requirements === 'string' && (
                <div>
                  <p className="text-xs font-bold uppercase text-slate-500 mt-2">Requirements</p>
                  <p className="text-slate-700 whitespace-pre-line">
                    {previewListing.raw.requirements}
                  </p>
                </div>
              )}
              {Array.isArray(previewListing.raw.photos) && previewListing.raw.photos.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {(previewListing.raw.photos as string[]).map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt=""
                      className="w-24 h-20 object-contain bg-[#F7F9FC] rounded-lg border border-slate-200"
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  handleModerateListing(previewListing, 'approve');
                  setPreviewListing(null);
                }}
                className="min-h-[38px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold"
              >
                Approve Listing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject / Request Corrections Modal */}
      {moderationDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setModerationDialog(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleModerateListing(
                moderationDialog.item,
                moderationDialog.decision,
                moderationReason
              );
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {moderationDialog.decision === 'reject'
                  ? 'Reject Advertisement'
                  : 'Request Corrections'}
              </h3>
              <button type="button" onClick={() => setModerationDialog(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Provide a clear reason for <strong>{moderationDialog.item.title}</strong>. This will be sent to the author as a notification.
            </p>
            <textarea
              required
              rows={3}
              value={moderationReason}
              onChange={(e) => setModerationReason(e.target.value)}
              placeholder="Explain what needs to be fixed or why this ad cannot be approved..."
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-lg bg-slate-900 text-white text-sm font-semibold"
            >
              Send Decision &amp; Notify User
            </button>
          </form>
        </div>
      )}

      {/* Edit Listing Modal */}
      {editingListing && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setEditingListing(null)}
        >
          <form
            onSubmit={handleSaveEditedListing}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Edit Advertisement</h3>
              <button type="button" onClick={() => setEditingListing(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <input
              type="text"
              required
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
            />
            <textarea
              required
              rows={3}
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <select
              value={editLifecycle}
              onChange={(e) => setEditLifecycle(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm bg-white"
            >
              <option value="active">Active</option>
              <option value="filled">Filled (Jobs)</option>
              <option value="sold">Sold (Market)</option>
              <option value="rented">Rented (Houses)</option>
              <option value="expired">Expired</option>
            </select>
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-lg bg-slate-900 text-white text-sm font-semibold"
            >
              Save Changes
            </button>
          </form>
        </div>
      )}

      {/* Dating Profile Rejection Modal */}
      {datingRejectDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setDatingRejectDialog(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleModerateDatingProfile(
                datingRejectDialog.profile,
                'reject',
                datingRejectDialog.reason
              );
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Reject Singles Profile</h3>
              <button type="button" onClick={() => setDatingRejectDialog(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Provide a reason for rejecting <strong>{datingRejectDialog.profile.displayName}</strong>.
            </p>
            <textarea
              required
              rows={3}
              value={datingRejectDialog.reason}
              onChange={(e) =>
                setDatingRejectDialog((prev) =>
                  prev ? { ...prev, reason: e.target.value } : null
                )
              }
              placeholder="e.g. Photo unclear or profile violates Singles terms..."
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-lg bg-red-600 text-white text-sm font-semibold"
            >
              Reject &amp; Notify Member
            </button>
          </form>
        </div>
      )}

      {/* Central Transaction Refund Modal */}
      {refundDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setRefundDialog(null)}
        >
          <form
            onSubmit={handleRefundCentralTx}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Issue Refund</h3>
              <button type="button" onClick={() => setRefundDialog(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Refunding <strong>${refundDialog.tx.amountUsd} USD</strong> ({refundDialog.tx.merchantReference}) will automatically revoke the active subscription or listing sponsorship granted by this transaction.
            </p>
            <textarea
              required
              rows={3}
              value={refundDialog.reason}
              onChange={(e) =>
                setRefundDialog((prev) => (prev ? { ...prev, reason: e.target.value } : null))
              }
              placeholder="Reason for refund (sent to user & recorded in audit log)..."
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold"
            >
              Confirm Refund &amp; Revoke Access
            </button>
          </form>
        </div>
      )}

      {/* Reject Wallet Top-Up Modal */}
      {topupRejectDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setTopupRejectDialog(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleProcessWalletTopup(
                topupRejectDialog.topup,
                'reject',
                topupRejectDialog.reason
              );
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-2xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#14213D]">Reject Wallet Top-Up</h3>
              <button type="button" onClick={() => setTopupRejectDialog(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-[#64748B]">
              Provide a clear reason for rejecting{' '}
              <strong>${topupRejectDialog.topup.amountUsd.toFixed(2)} USD</strong> (Ref:{' '}
              {topupRejectDialog.topup.reference}) from{' '}
              <strong>{topupRejectDialog.topup.userName}</strong>.
            </p>
            <textarea
              required
              minLength={3}
              rows={3}
              value={topupRejectDialog.reason}
              onChange={(e) =>
                setTopupRejectDialog((prev) =>
                  prev ? { ...prev, reason: e.target.value } : null
                )
              }
              placeholder="e.g. Transaction reference not found or proof mismatch..."
              className="w-full p-3 rounded-lg border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="w-full min-h-[42px] rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold"
            >
              Reject &amp; Notify User
            </button>
          </form>
        </div>
      )}

      {/* Proof of Payment Lightbox */}
      {topupProofPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          onClick={() => setTopupProofPreview(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl p-3 max-w-lg w-full space-y-3"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-[#14213D]">Proof of Payment</span>
              <button type="button" onClick={() => setTopupProofPreview(null)}>
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <img
              src={topupProofPreview}
              alt="Proof of payment enlarged"
              className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
