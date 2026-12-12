import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  Ban,
  Check,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  Flag,
  FolderTree,
  Heart,
  Image as ImageIcon,
  LayoutDashboard,
  Layers,
  Lock,
  LogOut,
  Megaphone,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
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
import type {
  AdminAccount,
  DatingPackage,
  DatingProfilePrivate,
  DatingSubscription,
  HouseListing,
  JobListing,
  MarketListing,
  PaymentCapabilities,
  PaymentTransaction,
  SponsorshipPayment,
  SponsorshipPlan,
  UserProfile,
  WalletTransaction,
} from '../types';
import { ZIMBABWE_LOCATIONS } from '../types';
import { useAuth } from '../context/AuthContext';
import { resolveAssetUrl } from '../utils/assetResolver';
import { compressImageFile } from '../utils/imageCompression';
import { formatShortDate, formatZimbabwePhoneDisplay } from '../utils/whatsapp';

type AdminSection =
  | 'overview'
  | 'users'
  | 'verification'
  | 'listings'
  | 'dating'
  | 'transactions'
  | 'sponsorships'
  | 'reports'
  | 'categories'
  | 'admins'
  | 'logs';

interface OverviewResponse {
  stats: {
    totalUsers: number;
    verifiedUsers: number;
    pendingVerificationUsers: number;
    suspendedUsers: number;
    totalJobs: number;
    totalMarket: number;
    totalHouses: number;
    pendingListings: number;
    approvedListings: number;
    rejectedListings: number;
    activeSponsorships: number;
    pendingPayments: number;
    confirmedPayments: number;
    expiredSponsorships: number;
    sponsorshipRevenueUsd: number;
    datingMembers: number;
    pendingDatingProfiles: number;
    activeDatingSubscriptions: number;
    centralRevenueUsd: number;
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
  listingType: 'job' | 'market' | 'house' | 'dating';
  listingId: number;
  listingTitle: string;
  reporterName: string;
  reason: string;
  details: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  resolutionNote: string | null;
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
}

export function AdminDashboard({
  adminToken,
  currentAdmin,
  onAdminAuthenticated,
  onAdminSignOut,
  onExitAdmin,
}: AdminDashboardProps) {
  const { signInWithGoogle, getFirebaseIdToken } = useAuth();
  const [statusLoading, setStatusLoading] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [viaEnv, setViaEnv] = useState(false);

  // Login / Bootstrap form state
  const [username, setUsername] = useState('makuhwa05@gmail.com');
  const [bootstrapEmail, setBootstrapEmail] = useState('makuhwa05@gmail.com');
  const [adminFullName, setAdminFullName] = useState('Super Administrator');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Section & UI state
  const [section, setSection] = useState<AdminSection>('overview');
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
  const [siteName, setSiteName] = useState('DATING WITH BOUNCER');
  const [adminEmail, setAdminEmail] = useState('makuhwa05@gmail.com');
  const [siteLogo, setSiteLogo] = useState<string | null>(null);
  const [siteFavicon, setSiteFavicon] = useState<string | null>(null);
  const [logoStatus, setLogoStatus] = useState('');
  const [faviconStatus, setFaviconStatus] = useState('');
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [listingExpiryDays, setListingExpiryDays] = useState('30');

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
  const [datingPackagePrices, setDatingPackagePrices] = useState<Record<number, string>>({});
  const [datingRejectDialog, setDatingRejectDialog] = useState<{
    profile: DatingProfilePrivate;
    reason: string;
  } | null>(null);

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

    fetch('/api/meta')
      .then((r) => r.json())
      .then((meta) => {
        if (meta.siteName) setSiteName(meta.siteName);
        if (meta.siteLogo !== undefined) setSiteLogo(meta.siteLogo || null);
        if (meta.siteFavicon !== undefined) setSiteFavicon(meta.siteFavicon || null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const label = siteName || 'DATING WITH BOUNCER';
    document.title = `${label} — Admin`;
    if (siteFavicon) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = siteFavicon;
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
        const res = await fetch(`/api/admin/users?${params.toString()}`, { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load users');
        setUsers(data.users ?? []);
      } else if (section === 'listings') {
        const params = new URLSearchParams({
          type: listingTypeFilter,
          approval: listingApprovalFilter,
        });
        if (listingSearch.trim()) params.set('q', listingSearch.trim());
        const res = await fetch(`/api/admin/listings?${params.toString()}`, { headers: adminHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load advertisements');
        setListings(data.items ?? []);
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
        const priceMap: Record<number, string> = {};
        for (const p of (data.packages ?? []) as DatingPackage[]) {
          priceMap[p.id] = String(p.priceUsd);
        }
        setDatingPackagePrices(priceMap);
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
      } else if (section === 'logs') {
        const reqs: Promise<Response>[] = [];
        const canLogs = hasPerm('view_logs');
        const canSettings = hasPerm('manage_settings');
        if (canLogs) reqs.push(fetch('/api/admin/logs', { headers: adminHeaders() }));
        if (canSettings) reqs.push(fetch('/api/admin/settings', { headers: adminHeaders() }));
        const results = await Promise.all(reqs);
        let idx = 0;
        if (canLogs) {
          const d = await results[idx++].json();
          setLogs(d.logs ?? []);
        }
        if (canSettings) {
          const d = await results[idx++].json();
          setSiteName(d.siteName || 'DATING WITH BOUNCER');
          setAdminEmail(d.adminEmail || 'makuhwa05@gmail.com');
          setSiteLogo(d.siteLogo || null);
          setSiteFavicon(d.siteFavicon || null);
          setPaymentInstructions(d.paymentInstructions ?? '');
          setListingExpiryDays(String(d.listingExpiryDays ?? 30));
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
    txSearch,
    txFeatureFilter,
    txGatewayFilter,
    txStatusFilter,
    adminHeaders,
    hasPerm,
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

  const handleGoogleAdminLogin = async () => {
    setAuthError('');
    setAuthSubmitting(true);
    try {
      let idToken = await getFirebaseIdToken();
      if (!idToken) {
        await signInWithGoogle();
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
    try {
      const result = await compressImageFile(file, {
        maxDimension: 420,
        quality: 0.9,
        maxBytes: 100 * 1024,
        preserveTransparency: true,
      });
      setSiteLogo(result.dataUrl);
      setLogoStatus(`Optimized ${result.width}x${result.height} · ${result.sizeKb} KB`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress site logo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadBrandFavicon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const result = await compressImageFile(file, {
        maxDimension: 128,
        quality: 0.92,
        maxBytes: 30 * 1024,
        preserveTransparency: true,
      });
      setSiteFavicon(result.dataUrl);
      setFaviconStatus(`Optimized ${result.width}x${result.height} · ${result.sizeKb} KB`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compress favicon.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        siteName: siteName.trim() || 'DATING WITH BOUNCER',
        adminEmail: adminEmail.trim().toLowerCase(),
        siteLogo: siteLogo || '',
        siteFavicon: siteFavicon || '',
        paymentInstructions,
        listingExpiryDays: Number(listingExpiryDays) || 30,
      }),
    });
    if (res.ok) {
      setNotice('Site branding & platform settings saved.');
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || 'Failed to save platform settings.');
    }
  };

  const handleDownloadBackup = async () => {
    const res = await fetch('/api/admin/export-backup', { headers: adminHeaders() });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `market_jobs_backup_${new Date().toISOString().slice(0, 10)}.json`;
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
    const priceUsd = Number(datingPackagePrices[pkg.id]);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
      setError('Enter a valid USD package price.');
      return;
    }
    const res = await fetch(`/api/admin/dating/packages/${pkg.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ priceUsd }),
    });
    if (res.ok) {
      setNotice(`Updated "${pkg.name}" price to $${priceUsd} USD.`);
      loadSectionData();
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

  // Unauthenticated / First-run Super Admin Bootstrap Gate
  if (!adminToken || !currentAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                <Lock className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900">Administrator Console</h1>
                <p className="text-xs text-slate-500">{siteName || 'DATING WITH BOUNCER'} Zimbabwe Control</p>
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
          ) : (
            <div className="space-y-4">
              <form onSubmit={handleAdminLogin} className="space-y-4">
                <p className="text-sm text-slate-600">
                  {viaEnv
                    ? 'Sign in with your administrator email, username, or Google Admin account.'
                    : 'Sign in with your administrator email or username and password.'}
                </p>
                {authError && (
                  <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                    {authError}
                  </p>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin Email or Username
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="makuhwa05@gmail.com or superadmin"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                  <input
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter password"
                    className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full min-h-[46px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {authSubmitting ? 'Signing In...' : 'Sign In to Admin Dashboard'}
                </button>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200" />
                <span className="shrink-0 mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Or
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <button
                type="button"
                disabled={authSubmitting}
                onClick={handleGoogleAdminLogin}
                className="w-full min-h-[44px] px-4 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                Continue with Google Admin Email
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: AdminSection;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" />, visible: true },
    { id: 'users', label: 'Users', icon: <Users className="w-4 h-4" />, visible: hasPerm('manage_users') },
    {
      id: 'verification',
      label: 'Verification',
      icon: <BadgeCheck className="w-4 h-4" />,
      visible: hasPerm('verify_users'),
    },
    {
      id: 'listings',
      label: 'Ads Moderation',
      icon: <Layers className="w-4 h-4" />,
      visible: hasPerm('moderate_ads'),
    },
    {
      id: 'dating',
      label: 'Dating / Singles',
      icon: <Heart className="w-4 h-4" />,
      visible: hasPerm('manage_dating'),
    },
    {
      id: 'transactions',
      label: 'Central Payments',
      icon: <CreditCard className="w-4 h-4" />,
      visible: hasPerm('manage_payments'),
    },
    {
      id: 'sponsorships',
      label: 'Sponsorship Plans',
      icon: <Megaphone className="w-4 h-4" />,
      visible: hasPerm('manage_sponsorships') || hasPerm('manage_payments'),
    },
    {
      id: 'reports',
      label: 'Reports',
      icon: <Flag className="w-4 h-4" />,
      visible: hasPerm('manage_reports'),
    },
    {
      id: 'categories',
      label: 'Categories',
      icon: <FolderTree className="w-4 h-4" />,
      visible: hasPerm('manage_categories'),
    },
    {
      id: 'admins',
      label: 'Administrators',
      icon: <ShieldCheck className="w-4 h-4" />,
      visible: hasPerm('manage_admins'),
    },
    {
      id: 'logs',
      label: 'Logs & Settings',
      icon: <Settings className="w-4 h-4" />,
      visible: hasPerm('view_logs') || hasPerm('manage_settings'),
    },
  ];

  const visibleNav = navItems.filter((n) => n.visible);
  const sectionTitle = visibleNav.find((n) => n.id === section)?.label ?? 'Overview';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-14 px-5 flex items-center gap-2 border-b border-slate-200">
          {siteLogo && (
            <img
              src={siteLogo}
              alt={siteName || 'DATING WITH BOUNCER'}
              className="h-7 w-auto max-w-[90px] object-contain shrink-0 rounded"
            />
          )}
          <span className="font-display text-xs font-extrabold tracking-tight text-slate-900 truncate">
            {siteName || 'DATING WITH BOUNCER'} Admin
          </span>
        </div>
        <div className="px-4 py-3 border-b border-slate-100">
          <p className="text-xs font-bold text-slate-900 truncate">{currentAdmin.fullName}</p>
          {currentAdmin.email && (
            <p className="text-[11px] text-slate-500 truncate">{currentAdmin.email}</p>
          )}
          <p className="text-[11px] text-emerald-700 font-semibold uppercase tracking-wider mt-0.5">
            {currentAdmin.role.replace('_', ' ')}
          </p>
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Admin sections">
          {visibleNav.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setNotice('');
                  setError('');
                }}
                className={`w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-slate-200 space-y-1.5">
          <button
            type="button"
            onClick={onExitAdmin}
            className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Switch to Front Site
          </button>
          <button
            type="button"
            onClick={onAdminSignOut}
            className="w-full min-h-[40px] px-3 rounded-lg flex items-center gap-2 text-xs font-semibold text-red-600 hover:bg-red-50"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 font-medium hidden sm:inline">Admin</span>
            <span className="text-slate-300 hidden sm:inline">/</span>
            <span className="font-bold text-slate-900 truncate">{sectionTitle}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExitAdmin}
              className="min-h-[38px] px-3 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Front Site
            </button>
            <button
              type="button"
              onClick={onAdminSignOut}
              className="lg:hidden min-h-[38px] px-3 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Mobile Nav */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
          {visibleNav.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                section === item.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-5">
          {notice && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-sm text-emerald-900">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice('')}
                className="text-xs font-semibold text-emerald-800 hover:underline shrink-0"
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

          {/* OVERVIEW */}
          {section === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Users</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.stats.totalUsers}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.verifiedUsers} verified · {overview.stats.suspendedUsers} suspended
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Listings Breakdown</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.stats.totalJobs + overview.stats.totalMarket + overview.stats.totalHouses}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.totalJobs} Jobs · {overview.stats.totalMarket} Market · {overview.stats.totalHouses} Houses
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Approval Queue</p>
                  <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                    {overview.stats.pendingListings} pending
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.approvedListings} approved · {overview.stats.rejectedListings} rejected
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Sponsorship Revenue</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                    ${overview.stats.sponsorshipRevenueUsd.toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.activeSponsorships} active · {overview.stats.pendingPayments} pending pay
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Pending Verification Requests</p>
                  <p className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                    {overview.stats.pendingVerificationUsers}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Dating / Singles Members</p>
                  <p className="text-xl font-bold text-rose-900 mt-1 tabular-nums">
                    {overview.stats.datingMembers}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.pendingDatingProfiles} pending · {overview.stats.activeDatingSubscriptions} active passes
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Central Payments Total</p>
                  <p className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">
                    ${overview.stats.centralRevenueUsd.toLocaleString()} USD
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {overview.stats.confirmedPayments} active / {overview.stats.expiredSponsorships} expired sponsors
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Open Suspicious Reports</p>
                  <p
                    className={`text-xl font-bold mt-1 tabular-nums ${
                      overview.stats.openReports > 0 ? 'text-red-600' : 'text-slate-900'
                    }`}
                  >
                    {overview.stats.openReports}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Recent Audit Activity</h2>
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
                <button
                  type="button"
                  onClick={() => setCreateUserOpen((p) => !p)}
                  className="min-h-[42px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-4 h-4" />
                  Add User
                </button>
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
                    className="min-h-[40px] px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                  >
                    Create Profile
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">WhatsApp</th>
                      <th className="py-3 px-4">City</th>
                      <th className="py-3 px-4">Wallet</th>
                      <th className="py-3 px-4">Verification</th>
                      <th className="py-3 px-4">Account</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {users.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50/75">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            {u.avatar && (
                              <img
                                src={u.avatar}
                                alt={u.fullName}
                                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 flex items-center gap-1">
                                <span>{u.fullName}</span>
                                {u.verificationStatus === 'verified' && (
                                  <BadgeCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-label="Verified" />
                                )}
                              </div>
                              <div className="text-xs text-slate-400 truncate max-w-[200px]">{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                          {formatZimbabwePhoneDisplay(u.whatsapp || u.phone) || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{u.city || '—'}</td>
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                          <span className="text-xs font-bold text-emerald-800">
                            ${Number(u.walletBalanceUsd ?? 0).toFixed(2)}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold capitalize">
                          <span
                            className={
                              u.verificationStatus === 'verified'
                                ? 'text-emerald-700'
                                : u.verificationStatus === 'pending'
                                  ? 'text-amber-700'
                                  : u.verificationStatus === 'suspended'
                                    ? 'text-red-600'
                                    : 'text-slate-500'
                            }
                          >
                            {u.verificationStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              u.accountStatus === 'suspended' ? 'text-red-600' : 'text-emerald-700'
                            }
                          >
                            {u.accountStatus === 'suspended' ? 'Suspended' : 'Active'}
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
                                className="min-h-[34px] px-2.5 rounded-md bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                Wallet
                              </button>
                            )}
                            {hasPerm('verify_users') &&
                              (u.verificationStatus !== 'verified' ? (
                                <button
                                  type="button"
                                  onClick={() => handleChangeVerification(u, 'verified')}
                                  className="min-h-[34px] px-2.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                                >
                                  <BadgeCheck className="w-3.5 h-3.5" />
                                  Verify
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleChangeVerification(u, 'unverified')}
                                  className="min-h-[34px] px-2.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                                >
                                  Revoke
                                </button>
                              ))}
                            {hasPerm('manage_users') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleUserStatus(u)}
                                  className="min-h-[34px] px-2.5 rounded-md border border-slate-200 hover:bg-slate-100 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  {u.accountStatus === 'suspended' ? (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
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
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VERIFICATION QUEUE */}
          {section === 'verification' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {(['all', 'pending', 'verified', 'unverified', 'suspended'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setUserVerificationFilter(status)}
                    className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold border capitalize ${
                      userVerificationFilter === status
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {users.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">No accounts match this verification filter.</p>
                ) : (
                  users.map((u) => (
                    <div key={u.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{u.fullName}</span>
                          <span className="text-xs font-semibold capitalize text-emerald-700">
                            ({u.verificationStatus})
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {u.email} · {formatZimbabwePhoneDisplay(u.whatsapp || u.phone)} · {u.city || 'No city'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={verifyNoteByUser[u.id] ?? u.verificationNote ?? ''}
                          onChange={(e) =>
                            setVerifyNoteByUser((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          placeholder="Verification note..."
                          className="min-h-[36px] px-3 rounded-lg border border-slate-300 text-xs w-44"
                        />
                        {u.verificationStatus !== 'verified' && (
                          <button
                            type="button"
                            onClick={() => handleChangeVerification(u, 'verified')}
                            className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <BadgeCheck className="w-3.5 h-3.5" />
                            Verify
                          </button>
                        )}
                        {u.verificationStatus === 'verified' && (
                          <button
                            type="button"
                            onClick={() => handleChangeVerification(u, 'unverified')}
                            className="min-h-[36px] px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* LISTINGS MODERATION (JOBS / MARKET / HOUSES) */}
          {section === 'listings' && (
            <div className="space-y-4">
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

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {listings.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">
                    {loading ? 'Loading listings...' : 'No advertisements match your filters.'}
                  </p>
                ) : (
                  listings.map((item) => (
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
                                ? 'text-emerald-700'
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
                            className="min-h-[34px] px-2.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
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
              </div>
            </div>
          )}

          {/* DATING / SINGLES MANAGEMENT */}
          {section === 'dating' && datingData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Singles Profiles</p>
                  <p className="text-2xl font-bold text-rose-900 mt-1 tabular-nums">
                    {datingData.summary.totalMembers}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {datingData.summary.femaleCount} female · {datingData.summary.maleCount} male
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Pending Approval</p>
                  <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                    {datingData.summary.pendingApproval}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {datingData.summary.openDatingReports} open dating reports
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Paid Packages</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                    {datingData.summary.activeSubscriptions} active
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {datingData.summary.expiredSubscriptions} expired/exhausted
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Recorded Selections</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    {datingData.summary.totalSelections}
                  </p>
                </div>
              </div>

              {/* Privacy & Visibility Controls */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Singles Section Privacy &amp; Controls</h2>
                  <p className="text-xs text-slate-500">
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
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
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
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-700'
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
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : 'bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    Subscriber HIV Consent Option:{' '}
                    {datingData.settings.datingAllowHivDisclosure ? 'Allowed' : 'Hidden'}
                  </button>
                </div>
              </div>

              {/* Package Pricing Editor */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Dating Package Pricing (USD)</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {datingData.packages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{pkg.name}</p>
                          <p className="text-xs text-slate-500">
                            {pkg.isUnlimited
                              ? `${pkg.durationDays || 30}-day unlimited`
                              : `${pkg.minSelections}–${pkg.maxSelections} selections`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleDatingPackageActive(pkg)}
                          className={`min-h-[28px] px-2 rounded text-[11px] font-semibold border ${
                            pkg.isActive
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          {pkg.isActive ? 'Active' : 'Disabled'}
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          step="any"
                          value={datingPackagePrices[pkg.id] ?? String(pkg.priceUsd)}
                          onChange={(e) =>
                            setDatingPackagePrices((prev) => ({
                              ...prev,
                              [pkg.id]: e.target.value,
                            }))
                          }
                          className="w-24 min-h-[36px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveDatingPackage(pkg)}
                          className="min-h-[36px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                        >
                          Update USD
                        </button>
                      </div>
                    </div>
                  ))}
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

                <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {datingData.profiles.length === 0 ? (
                    <p className="p-8 text-center text-sm text-slate-500">
                      No dating profiles match your filters.
                    </p>
                  ) : (
                    datingData.profiles.map((p) => (
                      <div
                        key={p.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <img
                            src={resolveAssetUrl(p.photo)}
                            alt={p.displayName}
                            className="w-14 h-14 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-slate-900 text-sm">
                                {p.displayName}, {p.age}
                              </span>
                              <span className="uppercase font-semibold text-rose-900">{p.gender}</span>
                              <span
                                className={`font-bold uppercase ${
                                  p.approvalStatus === 'approved'
                                    ? 'text-emerald-700'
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
                              className="min-h-[34px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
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
                                ? 'text-emerald-700'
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

          {/* CENTRAL PAYMENTS & REVENUE */}
          {section === 'transactions' && txData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Total Verified Revenue</p>
                  <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                    ${txData.summary.totalRevenueUsd.toLocaleString()} USD
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {txData.summary.paidCount} paid · {txData.summary.pendingCount} pending
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Dating / Singles Revenue</p>
                  <p className="text-2xl font-bold text-rose-900 mt-1 tabular-nums">
                    ${txData.summary.revenueByFeature.dating_package.toLocaleString()}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Sponsored Ads Revenue</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                    $
                    {(
                      txData.summary.revenueByFeature.sponsored_job +
                      txData.summary.revenueByFeature.sponsored_market +
                      txData.summary.revenueByFeature.sponsored_house
                    ).toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    Jobs ${txData.summary.revenueByFeature.sponsored_job} · Mkt $
                    {txData.summary.revenueByFeature.sponsored_market} · Hse $
                    {txData.summary.revenueByFeature.sponsored_house}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Refunds &amp; Gateways</p>
                  <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                    ${txData.summary.refundedRevenueUsd.toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    PN ${txData.summary.revenueByGateway.paynow} · PP $
                    {txData.summary.revenueByGateway.paypal} · Man $
                    {txData.summary.revenueByGateway.manual} · Wlt $
                    {txData.summary.revenueByGateway.wallet ?? 0}
                  </p>
                </div>
              </div>

              {/* Gateway Configuration Banner */}
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold text-slate-700">Gateway Integrations:</span>
                  <span
                    className={`font-semibold ${
                      txData.capabilities.paynowConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    Paynow Zimbabwe ({txData.capabilities.paynowConfigured ? 'Configured' : 'Env Required'})
                  </span>
                  <span
                    className={`font-semibold ${
                      txData.capabilities.paypalConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    PayPal ({txData.capabilities.paypalConfigured ? `Configured · ${txData.capabilities.paypalMode}` : 'Env Required'})
                  </span>
                  <span className="font-semibold text-emerald-700">
                    Manual Reference &amp; User Wallets (Active)
                  </span>
                </div>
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
                  <option value="wallet">Account Wallet</option>
                  <option value="paynow">Paynow Zimbabwe</option>
                  <option value="paypal">PayPal</option>
                  <option value="manual">Manual / EcoCash</option>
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

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {txData.transactions.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">
                    No payment transactions match your filters.
                  </p>
                ) : (
                  txData.transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-bold uppercase ${
                              tx.status === 'paid'
                                ? 'text-emerald-700'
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
                              className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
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
              </div>
            </div>
          )}

          {/* SPONSORSHIPS & PAYMENTS */}
          {section === 'sponsorships' && sponsorshipData && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Pending Payments</p>
                  <p className="text-xl font-bold text-amber-700 mt-1 tabular-nums">
                    {sponsorshipData.summary.pendingPayments}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Confirmed</p>
                  <p className="text-xl font-bold text-emerald-700 mt-1 tabular-nums">
                    {sponsorshipData.summary.confirmedPayments}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Active Sponsored</p>
                  <p className="text-xl font-bold text-slate-900 mt-1 tabular-nums">
                    {sponsorshipData.summary.activeSponsoredPosts}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs font-semibold text-slate-500">Expired</p>
                  <p className="text-xl font-bold text-slate-500 mt-1 tabular-nums">
                    {sponsorshipData.summary.expiredSponsorships}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
                  <p className="text-xs font-semibold text-slate-500">Total Revenue</p>
                  <p className="text-xl font-bold text-emerald-800 mt-1 tabular-nums">
                    ${sponsorshipData.summary.totalRevenueUsd.toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Sponsorship Plans Manager */}
              {hasPerm('manage_sponsorships') && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                  <h2 className="text-sm font-bold text-slate-900">Sponsorship Pricing &amp; Durations</h2>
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
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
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
                      className="min-h-[40px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                    >
                      Add Plan
                    </button>
                  </form>
                </div>
              )}

              {/* Sponsorship Payments Verification Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h2 className="text-sm font-bold text-slate-900">Sponsorship Payments Queue</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {sponsorshipData.payments.length === 0 ? (
                    <p className="p-6 text-center text-sm text-slate-500">No payment requests submitted yet.</p>
                  ) : (
                    sponsorshipData.payments.map((pay) => (
                      <div
                        key={pay.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-bold uppercase ${
                                pay.status === 'confirmed'
                                  ? 'text-emerald-700'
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
                              className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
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
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
              {reports.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">No suspicious listing reports submitted.</p>
              ) : (
                reports.map((rep) => (
                  <div key={rep.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className={`font-semibold uppercase ${
                            rep.status === 'open'
                              ? 'text-red-600'
                              : rep.status === 'resolved'
                                ? 'text-emerald-700'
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
                          {rep.listingType !== 'dating' && hasPerm('moderate_ads') && (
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
                            className="min-h-[36px] px-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold"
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
                    className="min-h-[42px] px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                  >
                    Create Admin Account
                  </button>
                </form>
              )}

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                {adminAccounts.map((acc) => (
                  <div key={acc.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {acc.fullName}{' '}
                          <span className="text-xs font-normal text-slate-500">(@{acc.username})</span>
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Email:{' '}
                          <span className="font-medium text-slate-900">
                            {acc.email || 'Not set'}
                          </span>
                        </p>
                        <p className="text-xs font-semibold uppercase text-emerald-700 mt-0.5">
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
                          className="min-h-[38px] px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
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
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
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
            </div>
          )}

          {/* AUDIT LOGS, SETTINGS & BACKUP */}
          {section === 'logs' && (
            <div className="space-y-5">
              {hasPerm('manage_settings') && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Platform Settings &amp; Backup</h2>
                      <p className="text-xs text-slate-500">
                        Configure sponsorship payment instructions, default listing expiry, or export a JSON snapshot.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadBackup}
                      className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-4 h-4" />
                      Export JSON Backup
                    </button>
                  </div>

                  <form onSubmit={handleSaveSettings} className="space-y-4 pt-3 border-t border-slate-100">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Site Name
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          value={siteName}
                          onChange={(e) => setSiteName(e.target.value)}
                          placeholder="DATING WITH BOUNCER"
                          className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs font-semibold"
                        />
                      </div>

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
                          Site Logo (Auto-compressed WebP/PNG)
                        </label>
                        <div className="flex items-center gap-2.5">
                          <div className="w-12 h-10 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                            {siteLogo ? (
                              <img src={siteLogo} alt="Site logo preview" className="max-h-9 max-w-11 object-contain" />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <label className="min-h-[40px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            Upload Logo
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleUploadBrandLogo}
                              className="sr-only"
                            />
                          </label>
                          {siteLogo && (
                            <button
                              type="button"
                              onClick={() => {
                                setSiteLogo(null);
                                setLogoStatus('Logo cleared (click Save Settings)');
                              }}
                              className="min-h-[40px] px-2.5 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        {logoStatus && <p className="text-[11px] text-emerald-700 mt-1">{logoStatus}</p>}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Favicon (Browser Tab Icon, Auto-compressed)
                        </label>
                        <div className="flex items-center gap-2.5">
                          <div className="w-10 h-10 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                            {siteFavicon ? (
                              <img src={siteFavicon} alt="Favicon preview" className="w-6 h-6 object-contain" />
                            ) : (
                              <ImageIcon className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <label className="min-h-[40px] px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            Upload Favicon
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handleUploadBrandFavicon}
                              className="sr-only"
                            />
                          </label>
                          {siteFavicon && (
                            <button
                              type="button"
                              onClick={() => {
                                setSiteFavicon(null);
                                setFaviconStatus('Favicon cleared (click Save Settings)');
                              }}
                              className="min-h-[40px] px-2.5 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        {faviconStatus && <p className="text-[11px] text-emerald-700 mt-1">{faviconStatus}</p>}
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
                    <div className="flex flex-wrap items-end gap-3">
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
                          className="min-h-[40px] px-3 rounded-lg border border-slate-300 text-xs w-32"
                        />
                      </div>
                      <button
                        type="submit"
                        className="min-h-[40px] px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                      >
                        Save Settings
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {hasPerm('view_logs') && (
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
                      className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 text-base flex items-center gap-1.5">
                      <span>{inspectedUser.user.fullName}</span>
                      {inspectedUser.user.verificationStatus === 'verified' && (
                        <BadgeCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      {inspectedUser.user.email} ·{' '}
                      {formatZimbabwePhoneDisplay(inspectedUser.user.whatsapp || inspectedUser.user.phone) || 'No phone'} ·{' '}
                      {inspectedUser.user.city}
                    </p>
                    <p className="text-xs font-semibold mt-1 capitalize">
                      Verification: <span className="text-emerald-700">{inspectedUser.user.verificationStatus}</span> ·
                      Account: <span className="text-slate-700">{inspectedUser.user.accountStatus}</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Quick Super Admin / Manager Action Bar */}
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="mr-auto">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Wallet Balance</p>
                  <p className="text-lg font-extrabold text-emerald-800 tabular-nums">
                    ${Number(inspectedUser.user.walletBalanceUsd ?? 0).toFixed(2)} USD
                  </p>
                </div>
                {(hasPerm('manage_users') || hasPerm('manage_payments')) && (
                  <button
                    type="button"
                    onClick={() => openWalletModal(inspectedUser.user)}
                    className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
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
                {hasPerm('verify_users') &&
                  (inspectedUser.user.verificationStatus !== 'verified' ? (
                    <button
                      type="button"
                      onClick={() => handleChangeVerification(inspectedUser.user, 'verified')}
                      className="min-h-[36px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <BadgeCheck className="w-3.5 h-3.5" />
                      Verify User
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleChangeVerification(inspectedUser.user, 'unverified')}
                      className="min-h-[36px] px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold"
                    >
                      Revoke Verify
                    </button>
                  ))}
              </div>

              {inspectedUser.datingProfile && (
                <div className="space-y-1.5 border-t border-slate-100 pt-3">
                  <p className="text-xs font-bold uppercase text-rose-900">Singles Dating Profile</p>
                  <div className="p-2.5 rounded-lg bg-rose-50/50 border border-rose-200 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <strong>{inspectedUser.datingProfile.displayName}</strong> ({inspectedUser.datingProfile.age} ·{' '}
                      {inspectedUser.datingProfile.gender} · {inspectedUser.datingProfile.city}) —{' '}
                      <span className="uppercase font-semibold">{inspectedUser.datingProfile.approvalStatus}</span>
                    </div>
                    {inspectedUser.datingProfile.approvalStatus !== 'approved' && hasPerm('manage_dating') && (
                      <button
                        type="button"
                        onClick={() => handleApproveDatingFromInspect(inspectedUser.datingProfile!.id)}
                        className="min-h-[30px] px-2.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold shrink-0"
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
                        className="min-h-[28px] px-2.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold shrink-0"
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
                        className="min-h-[28px] px-2.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold shrink-0"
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
                        className="min-h-[28px] px-2.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold shrink-0"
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
                            wt.type === 'debit' ? 'text-red-600' : 'text-emerald-700'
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
                  <img src={editUserAvatar} alt={editUserName} className="w-full h-full object-cover" />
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
                <h3 className="text-base font-bold text-slate-900">Manage User Wallet</h3>
                <p className="text-xs text-slate-500">
                  {walletModalUser.fullName} · Current Balance:{' '}
                  <strong className="text-emerald-800 tabular-nums">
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
                    ? 'bg-emerald-700 text-white'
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
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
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
                placeholder="e.g. EcoCash top-up confirmed or Promotional wallet credit"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={walletSubmitting}
              className={`w-full min-h-[44px] rounded-lg text-white text-sm font-semibold disabled:opacity-60 ${
                walletTxType === 'credit'
                  ? 'bg-emerald-700 hover:bg-emerald-800'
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
                      className="w-24 h-20 object-cover rounded-lg border border-slate-200"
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
                className="min-h-[38px] px-3.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold"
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
    </div>
  );
}
