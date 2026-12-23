import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  History,
  IdCard,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AccountApprovalStatus,
  IdVerificationSubmission,
  PaymentTransaction,
  UserProfile,
  VerificationBadgeStatus,
  VerificationHistoryEntry,
} from '../types';
import { formatShortDate } from '../utils/whatsapp';

type SubTab = 'approvals' | 'id_queue' | 'badges' | 'payments' | 'history';

interface AdminVerificationsTabProps {
  adminToken: string;
  adminPermissions: string[];
  onRefreshOverview: () => void;
}

interface OverviewCounts {
  pendingAccounts: number;
  approvedAccounts: number;
  rejectedAccounts: number;
  suspendedAccounts: number;
  pendingIdSubmissions: number;
  blueVerifiedUsers: number;
  paidVerificationCount: number;
  priceUsd: number;
}

export function AdminVerificationsTab({
  adminToken,
  adminPermissions,
  onRefreshOverview,
}: AdminVerificationsTabProps) {
  const canManageUsers = adminPermissions.includes('manage_users');
  const canVerifyUsers = adminPermissions.includes('verify_users');
  const canManagePayments = adminPermissions.includes('manage_payments');
  const canManageSettings = adminPermissions.includes('manage_settings');

  const [subTab, setSubTab] = useState<SubTab>('approvals');
  const [counts, setCounts] = useState<OverviewCounts | null>(null);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [submissions, setSubmissions] = useState<IdVerificationSubmission[]>([]);
  const [payments, setPayments] = useState<Array<PaymentTransaction & { userName?: string; userEmail?: string }>>([]);
  const [history, setHistory] = useState<Array<VerificationHistoryEntry & { userName?: string; userEmail?: string }>>([]);

  const [search, setSearch] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<string>('pending');
  const [badgeFilter, setBadgeFilter] = useState<string>('all');
  const [idStatusFilter, setIdStatusFilter] = useState<string>('id_submitted');

  const [priceInput, setPriceInput] = useState('10');
  const [savingPrice, setSavingPrice] = useState(false);

  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Action modal (reject / suspend / grant badge / revoke badge)
  const [reasonModal, setReasonModal] = useState<{
    title: string;
    description: string;
    placeholder: string;
    confirmLabel: string;
    danger?: boolean;
    requireMin5?: boolean;
    onConfirm: (reason: string) => Promise<void>;
  } | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [acting, setActing] = useState(false);

  // Secure ID document preview modal (fetches authenticated blobs & revokes object URLs!)
  const [previewSub, setPreviewSub] = useState<IdVerificationSubmission | null>(null);
  const [previewBlobs, setPreviewBlobs] = useState<{
    front?: string;
    back?: string;
    selfie?: string;
  }>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const activeBlobUrlsRef = useRef<string[]>([]);

  const authHeaders = useCallback(
    () => ({ Authorization: `Bearer ${adminToken}` }),
    [adminToken]
  );

  const clearBlobUrls = useCallback(() => {
    for (const url of activeBlobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    activeBlobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearBlobUrls();
  }, [clearBlobUrls]);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/verifications/overview', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok && data.stats) {
        setCounts({
          ...data.stats,
          paidVerificationCount: data.stats.paidVerificationTransactions ?? 0,
          priceUsd: data.priceUsd ?? 10,
        });
        setPriceInput(String(data.priceUsd ?? 10));
      }
    } catch {
      // ignore transient overview failure
    }
  }, [authHeaders]);

  const loadUsers = useCallback(
    async (opts?: { approval?: string; badge?: string; q?: string }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        const a = opts?.approval ?? approvalFilter;
        const b = opts?.badge ?? badgeFilter;
        const q = opts?.q ?? search;
        if (a && a !== 'all') params.set('approvalStatus', a);
        if (b && b !== 'all') params.set('badgeStatus', b);
        if (q.trim()) params.set('q', q.trim());
        const res = await fetch(`/api/admin/verifications/users?${params.toString()}`, {
          headers: authHeaders(),
        });
        const data = await res.json();
        if (res.ok) setUsersList(data.users || []);
        else setNotice({ type: 'err', text: data.error || 'Failed to load accounts.' });
      } catch {
        setNotice({ type: 'err', text: 'Network error loading accounts.' });
      } finally {
        setLoading(false);
      }
    },
    [authHeaders, approvalFilter, badgeFilter, search]
  );

  const loadSubmissions = useCallback(async () => {
    if (!canVerifyUsers) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (idStatusFilter && idStatusFilter !== 'all') params.set('status', idStatusFilter);
      const res = await fetch(`/api/admin/verifications/submissions?${params.toString()}`, {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) setSubmissions(data.submissions || []);
      else setNotice({ type: 'err', text: data.error || 'Failed to load ID submissions.' });
    } catch {
      setNotice({ type: 'err', text: 'Network error loading ID queue.' });
    } finally {
      setLoading(false);
    }
  }, [authHeaders, canVerifyUsers, idStatusFilter]);

  const loadPayments = useCallback(async () => {
    if (!canVerifyUsers && !canManagePayments) return;
    setLoading(true);
    try {
      const res = await fetch('/api/admin/verifications/payments', { headers: authHeaders() });
      const data = await res.json();
      if (res.ok) setPayments(data.transactions || data.payments || []);
      else setNotice({ type: 'err', text: data.error || 'Failed to load paid verifications.' });
    } catch {
      setNotice({ type: 'err', text: 'Network error loading paid verifications.' });
    } finally {
      setLoading(false);
    }
  }, [authHeaders, canVerifyUsers, canManagePayments]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/verifications/history?limit=150', {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (res.ok) setHistory(data.history || []);
      else setNotice({ type: 'err', text: data.error || 'Failed to load verification history.' });
    } catch {
      setNotice({ type: 'err', text: 'Network error loading history.' });
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  const refreshActiveTab = useCallback(() => {
    loadOverview();
    if (subTab === 'approvals') loadUsers({ approval: approvalFilter, badge: 'all', q: search });
    if (subTab === 'badges') loadUsers({ approval: 'all', badge: badgeFilter, q: search });
    if (subTab === 'id_queue') loadSubmissions();
    if (subTab === 'payments') loadPayments();
    if (subTab === 'history') loadHistory();
  }, [
    subTab,
    loadOverview,
    loadUsers,
    loadSubmissions,
    loadPayments,
    loadHistory,
    approvalFilter,
    badgeFilter,
    search,
  ]);

  useEffect(() => {
    refreshActiveTab();
  }, [refreshActiveTab]);

  const runAccountApprovalAction = async (
    userId: number,
    action: 'approve' | 'reject' | 'suspend' | 'reinstate',
    reason?: string
  ) => {
    setActing(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/verifications/users/${userId}/approval`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ action, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Action failed.' });
        return;
      }
      setNotice({ type: 'ok', text: data.message || 'Account status updated.' });
      setReasonModal(null);
      setReasonText('');
      refreshActiveTab();
      onRefreshOverview();
    } catch {
      setNotice({ type: 'err', text: 'Network error updating account status.' });
    } finally {
      setActing(false);
    }
  };

  const runBadgeAction = async (
    userId: number,
    action: 'grant' | 'revoke',
    reason: string
  ) => {
    setActing(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/verifications/users/${userId}/badge`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ action, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Badge action failed.' });
        return;
      }
      setNotice({ type: 'ok', text: data.message || 'Blue badge updated.' });
      setReasonModal(null);
      setReasonText('');
      refreshActiveTab();
      onRefreshOverview();
    } catch {
      setNotice({ type: 'err', text: 'Network error updating blue badge.' });
    } finally {
      setActing(false);
    }
  };

  const openDocumentPreview = async (sub: IdVerificationSubmission) => {
    clearBlobUrls();
    setPreviewSub(sub);
    setPreviewBlobs({});
    setPreviewLoading(true);
    const next: { front?: string; back?: string; selfie?: string } = {};
    try {
      const slots: Array<'front' | 'back' | 'selfie'> = ['front'];
      if (sub.hasBack) slots.push('back');
      if (sub.hasSelfie) slots.push('selfie');

      await Promise.all(
        slots.map(async (slot) => {
          const res = await fetch(
            `/api/admin/verifications/submissions/${sub.id}/file/${slot}`,
            { headers: authHeaders() }
          );
          if (!res.ok) return;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          activeBlobUrlsRef.current.push(url);
          next[slot] = url;
        })
      );
      setPreviewBlobs(next);
    } catch {
      setNotice({ type: 'err', text: 'Could not load private ID images.' });
    } finally {
      setPreviewLoading(false);
    }
  };

  const closeDocumentPreview = () => {
    clearBlobUrls();
    setPreviewSub(null);
    setPreviewBlobs({});
  };

  const reviewIdSubmission = async (
    subId: number,
    decision: 'approve' | 'reject',
    note?: string
  ) => {
    setActing(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/verifications/submissions/${subId}/review`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ decision, reason: note }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Review failed.' });
        return;
      }
      setNotice({ type: 'ok', text: data.message || 'ID verification reviewed.' });
      setReasonModal(null);
      setReasonText('');
      closeDocumentPreview();
      refreshActiveTab();
      onRefreshOverview();
    } catch {
      setNotice({ type: 'err', text: 'Network error reviewing ID submission.' });
    } finally {
      setActing(false);
    }
  };

  const handleSavePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(priceInput);
    if (!Number.isFinite(numeric) || numeric < 1 || numeric > 1000) {
      setNotice({ type: 'err', text: 'Enter a badge price between $1 and $1,000 USD.' });
      return;
    }
    setSavingPrice(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/verifications/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ priceUsd: numeric }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || 'Failed to update price.' });
        return;
      }
      setNotice({ type: 'ok', text: `Blue verified badge price updated to $${Number(data.priceUsd ?? numeric).toFixed(2)} USD.` });
      loadOverview();
    } catch {
      setNotice({ type: 'err', text: 'Network error updating badge price.' });
    } finally {
      setSavingPrice(false);
    }
  };

  const renderApprovalBadge = (status?: AccountApprovalStatus) => {
    const s = status || 'pending';
    const cls =
      s === 'approved'
        ? 'bg-emerald-100 text-emerald-800'
        : s === 'pending'
          ? 'bg-amber-100 text-amber-800'
          : s === 'rejected'
            ? 'bg-red-100 text-red-700'
            : 'bg-slate-200 text-slate-800';
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${cls}`}>
        {s}
      </span>
    );
  };

  const renderBadgeStatus = (user: UserProfile) => {
    const active = Boolean(user.isBlueVerified);
    const s: VerificationBadgeStatus = user.verificationBadgeStatus || 'not_verified';
    if (active) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#EAF3FF] text-[#1877F2]">
          <BadgeCheck className="w-3 h-3" />
          Verified ({user.verificationMethod || 'admin'})
        </span>
      );
    }
    const cls =
      s === 'id_submitted' || s === 'pending'
        ? 'bg-amber-100 text-amber-800'
        : s === 'rejected'
          ? 'bg-red-100 text-red-700'
          : 'bg-slate-100 text-slate-600';
    return (
      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${cls}`}>
        {s === 'id_submitted' ? 'ID Submitted' : s === 'not_verified' ? 'Not Verified' : s}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header + Stats */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#14213D]">
            Account Approvals &amp; Verification
          </h2>
          <p className="text-xs text-[#64748B]">
            Account approval and blue badge verification are strictly separated. Approving an account never grants a badge automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={refreshActiveTab}
          disabled={loading}
          className="min-h-[38px] px-3.5 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#EAF3FF] text-[#14213D] text-xs font-bold inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {counts && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Pending Accounts', value: counts.pendingAccounts, tone: 'text-amber-700' },
            { label: 'Approved Accounts', value: counts.approvedAccounts, tone: 'text-emerald-700' },
            { label: 'Rejected / Suspended', value: counts.rejectedAccounts + counts.suspendedAccounts, tone: 'text-red-700' },
            { label: 'ID Queue', value: counts.pendingIdSubmissions, tone: 'text-[#1877F2]' },
            { label: 'Active Blue Badges', value: counts.blueVerifiedUsers, tone: 'text-[#1877F2]' },
            { label: 'Badge Price (USD)', value: `$${counts.priceUsd.toFixed(2)}`, tone: 'text-[#14213D]' },
          ].map((stat) => (
            <div key={stat.label} className="rounded-2xl border border-[#E5EAF1] bg-white p-3.5">
              <p className="text-[11px] font-semibold text-[#64748B]">{stat.label}</p>
              <p className={`text-xl font-extrabold tabular-nums mt-0.5 ${stat.tone}`}>
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {notice && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF1] pb-2">
        {(
          [
            { id: 'approvals', label: 'Account Approvals', icon: UserCheck, badge: counts?.pendingAccounts },
            ...(canVerifyUsers
              ? [{ id: 'id_queue', label: 'ID Verification Queue', icon: IdCard, badge: counts?.pendingIdSubmissions }]
              : []),
            { id: 'badges', label: 'Blue Badges & Price', icon: BadgeCheck },
            ...(canVerifyUsers || canManagePayments
              ? [{ id: 'payments', label: 'Paid Verifications', icon: CreditCard }]
              : []),
            { id: 'history', label: 'Verification History', icon: History },
          ] as Array<{ id: SubTab; label: string; icon: React.ElementType; badge?: number }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                active
                  ? 'bg-[#1877F2] text-white'
                  : 'bg-white border border-[#E5EAF1] text-[#334155] hover:bg-[#EAF3FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
              {tab.badge && tab.badge > 0 ? (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${
                    active ? 'bg-white text-[#1877F2]' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 1. Account Approvals */}
      {subTab === 'approvals' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, email, phone, or city..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl border border-[#E5EAF1] bg-white text-xs text-[#14213D]"
              />
            </div>
            <select
              value={approvalFilter}
              onChange={(e) => setApprovalFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-xl border border-[#E5EAF1] bg-white text-xs font-semibold text-[#14213D]"
            >
              <option value="pending">Pending Accounts</option>
              <option value="approved">Approved Accounts</option>
              <option value="rejected">Rejected Accounts</option>
              <option value="suspended">Suspended Accounts</option>
              <option value="all">All Statuses</option>
            </select>
          </div>

          <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F9FC] border-b border-[#E5EAF1] text-[#64748B]">
                <tr>
                  <th className="px-4 py-3 font-bold">Member</th>
                  <th className="px-4 py-3 font-bold">Account Status</th>
                  <th className="px-4 py-3 font-bold">Blue Badge</th>
                  <th className="px-4 py-3 font-bold">Registered</th>
                  <th className="px-4 py-3 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {usersList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                      {loading ? 'Loading accounts...' : 'No accounts match this filter.'}
                    </td>
                  </tr>
                ) : (
                  usersList.map((u) => {
                    const st = u.accountApprovalStatus || 'pending';
                    return (
                      <tr key={u.id} className="hover:bg-[#F7F9FC]">
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#14213D]">{u.fullName}</div>
                          <div className="text-[11px] text-[#64748B]">{u.email}</div>
                          {u.city && (
                            <div className="text-[11px] text-[#94A3B8]">{u.city} · {u.phone || 'No phone'}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          {renderApprovalBadge(st)}
                          {u.accountStatusReason && (
                            <div className="text-[11px] text-[#64748B] max-w-[180px] truncate" title={u.accountStatusReason}>
                              {u.accountStatusReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">{renderBadgeStatus(u)}</td>
                        <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                          {u.createdAt ? formatShortDate(u.createdAt) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {canManageUsers ? (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {st === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={acting}
                                    onClick={() => runAccountApprovalAction(u.id, 'approve')}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReasonText('');
                                      setReasonModal({
                                        title: `Reject ${u.fullName}?`,
                                        description: 'Rejected accounts cannot access BLUEYAD features.',
                                        placeholder: 'Enter rejection reason...',
                                        confirmLabel: 'Reject Account',
                                        danger: true,
                                        requireMin5: true,
                                        onConfirm: (r) => runAccountApprovalAction(u.id, 'reject', r),
                                      });
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold inline-flex items-center gap-1"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    Reject
                                  </button>
                                </>
                              )}
                              {st === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReasonText('');
                                    setReasonModal({
                                      title: `Suspend ${u.fullName}?`,
                                      description: 'This signs the user out and hides their badge and content publicly.',
                                      placeholder: 'Enter suspension reason...',
                                      confirmLabel: 'Suspend Account',
                                      danger: true,
                                      requireMin5: true,
                                      onConfirm: (r) => runAccountApprovalAction(u.id, 'suspend', r),
                                    });
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-bold inline-flex items-center gap-1"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  Suspend
                                </button>
                              )}
                              {(st === 'rejected' || st === 'suspended') && (
                                <button
                                  type="button"
                                  disabled={acting}
                                  onClick={() => runAccountApprovalAction(u.id, 'reinstate')}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white font-bold inline-flex items-center gap-1"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  Reinstate
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#94A3B8]">View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. ID Verification Queue */}
      {subTab === 'id_queue' && canVerifyUsers && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <select
              value={idStatusFilter}
              onChange={(e) => setIdStatusFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-xl border border-[#E5EAF1] bg-white text-xs font-semibold text-[#14213D]"
            >
              <option value="id_submitted">Pending ID Reviews</option>
              <option value="approved">Approved IDs</option>
              <option value="rejected">Rejected IDs</option>
              <option value="all">All Submissions</option>
            </select>
          </div>

          <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F9FC] border-b border-[#E5EAF1] text-[#64748B]">
                <tr>
                  <th className="px-4 py-3 font-bold">Applicant</th>
                  <th className="px-4 py-3 font-bold">Document</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold">Submitted</th>
                  <th className="px-4 py-3 font-bold text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {submissions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                      {loading ? 'Loading ID queue...' : 'No ID submissions in this view.'}
                    </td>
                  </tr>
                ) : (
                  submissions.map((sub) => (
                    <tr key={sub.id} className="hover:bg-[#F7F9FC]">
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#14213D]">{sub.userFullName || `User #${sub.userId}`}</div>
                        <div className="text-[11px] text-[#64748B]">{sub.userEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#14213D] capitalize">
                          {sub.documentType.replace('_', ' ')}
                        </div>
                        {sub.documentNumberMasked && (
                          <div className="text-[11px] text-[#64748B]">{sub.documentNumberMasked}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            sub.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-800'
                              : sub.status === 'rejected'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {sub.status === 'id_submitted' ? 'Pending Review' : sub.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                        {formatShortDate(sub.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openDocumentPreview(sub)}
                          className="px-3 py-1.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white font-bold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect Securely
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Blue Badges & Manual Actions + Price */}
      {subTab === 'badges' && (
        <div className="space-y-4">
          {canManageSettings && (
            <form
              onSubmit={handleSavePrice}
              className="rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <p className="text-xs font-bold text-[#14213D]">Paid Blue Verification Price (USD)</p>
                <p className="text-[11px] text-[#64748B]">
                  Applies server-side to all new paid verification checkouts.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  max="1000"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  className="w-28 min-h-[38px] px-3 rounded-xl border border-[#E5EAF1] bg-white text-xs font-bold text-[#14213D]"
                />
                <button
                  type="submit"
                  disabled={savingPrice}
                  className="min-h-[38px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {savingPrice ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Save Price
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search members..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl border border-[#E5EAF1] bg-white text-xs text-[#14213D]"
              />
            </div>
            <select
              value={badgeFilter}
              onChange={(e) => setBadgeFilter(e.target.value)}
              className="min-h-[38px] px-3 rounded-xl border border-[#E5EAF1] bg-white text-xs font-semibold text-[#14213D]"
            >
              <option value="all">All Badge Statuses</option>
              <option value="not_verified">Not Verified</option>
              <option value="pending">Pending</option>
              <option value="id_submitted">ID Submitted</option>
              <option value="approved">Approved (ID / Admin)</option>
              <option value="paid">Paid Verified</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>

          <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F9FC] border-b border-[#E5EAF1] text-[#64748B]">
                <tr>
                  <th className="px-4 py-3 font-bold">Member</th>
                  <th className="px-4 py-3 font-bold">Account</th>
                  <th className="px-4 py-3 font-bold">Blue Badge</th>
                  <th className="px-4 py-3 font-bold">Granted</th>
                  <th className="px-4 py-3 font-bold text-right">Manual Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {usersList.map((u) => {
                  const isApproved = (u.accountApprovalStatus || 'pending') === 'approved';
                  const hasBadge = Boolean(u.isBlueVerified);
                  return (
                    <tr key={u.id} className="hover:bg-[#F7F9FC]">
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#14213D]">{u.fullName}</div>
                        <div className="text-[11px] text-[#64748B]">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">{renderApprovalBadge(u.accountApprovalStatus)}</td>
                      <td className="px-4 py-3">{renderBadgeStatus(u)}</td>
                      <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                        {u.verifiedAt ? formatShortDate(u.verifiedAt) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canVerifyUsers ? (
                          hasBadge ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReasonText('');
                                setReasonModal({
                                  title: `Revoke Blue Badge for ${u.fullName}?`,
                                  description: 'A mandatory reason (at least 5 characters) will be recorded in the audit log.',
                                  placeholder: 'Reason for revoking blue verified badge...',
                                  confirmLabel: 'Revoke Badge',
                                  danger: true,
                                  requireMin5: true,
                                  onConfirm: (r) => runBadgeAction(u.id, 'revoke', r),
                                });
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-bold"
                            >
                              Revoke Badge
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={!isApproved}
                              title={!isApproved ? 'Approve account before granting a badge' : undefined}
                              onClick={() => {
                                setReasonText('');
                                setReasonModal({
                                  title: `Grant Blue Badge to ${u.fullName}?`,
                                  description: 'Provide a mandatory reason (at least 5 characters) for this manual grant.',
                                  placeholder: 'Reason for granting blue verified badge...',
                                  confirmLabel: 'Grant Badge',
                                  requireMin5: true,
                                  onConfirm: (r) => runBadgeAction(u.id, 'grant', r),
                                });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              Grant Badge
                            </button>
                          )
                        ) : (
                          <span className="text-[#94A3B8]">View only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Paid Verifications */}
      {subTab === 'payments' && (
        <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F7F9FC] border-b border-[#E5EAF1] text-[#64748B]">
              <tr>
                <th className="px-4 py-3 font-bold">Member</th>
                <th className="px-4 py-3 font-bold">Reference</th>
                <th className="px-4 py-3 font-bold">Gateway</th>
                <th className="px-4 py-3 font-bold">Amount</th>
                <th className="px-4 py-3 font-bold">Status</th>
                <th className="px-4 py-3 font-bold">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                    {loading ? 'Loading transactions...' : 'No paid verification transactions yet.'}
                  </td>
                </tr>
              ) : (
                payments.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#F7F9FC]">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#14213D]">{tx.userName || `User #${tx.userId}`}</div>
                      <div className="text-[11px] text-[#64748B]">{tx.userEmail}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#334155]">
                      {tx.merchantReference}
                    </td>
                    <td className="px-4 py-3 uppercase font-semibold text-[#334155]">{tx.gateway}</td>
                    <td className="px-4 py-3 font-bold text-[#14213D]">${Number(tx.amountUsd).toFixed(2)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                          tx.status === 'paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : tx.status === 'pending'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                      {formatShortDate(tx.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. Verification History */}
      {subTab === 'history' && (
        <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F7F9FC] border-b border-[#E5EAF1] text-[#64748B]">
              <tr>
                <th className="px-4 py-3 font-bold">Date</th>
                <th className="px-4 py-3 font-bold">Member</th>
                <th className="px-4 py-3 font-bold">Event</th>
                <th className="px-4 py-3 font-bold">Transition</th>
                <th className="px-4 py-3 font-bold">Actor</th>
                <th className="px-4 py-3 font-bold">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                    {loading ? 'Loading history...' : 'No verification history entries yet.'}
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} className="hover:bg-[#F7F9FC]">
                    <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                      {formatShortDate(h.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#14213D]">{h.userFullName || h.userName || `User #${h.userId}`}</div>
                      <div className="text-[11px] text-[#64748B]">{h.userEmail}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#14213D]">
                      {h.eventType.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-[#475569]">
                      {h.previousAccountStatus || h.previousBadgeStatus || '—'} &rarr;{' '}
                      <strong>{h.newAccountStatus || h.newBadgeStatus || '—'}</strong>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">
                      {h.actorName} <span className="text-[#94A3B8]">({h.actorType})</span>
                    </td>
                    <td className="px-4 py-3 text-[#64748B] max-w-[240px]">
                      {h.reason || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Mandatory Reason Modal */}
      {reasonModal && (
        <div className="fixed inset-0 z-[90] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-[#14213D]">{reasonModal.title}</h3>
                <p className="text-xs text-[#64748B] mt-0.5">{reasonModal.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setReasonModal(null)}
                className="p-1 rounded-lg hover:bg-[#F7F9FC]"
              >
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>
            <textarea
              rows={3}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              placeholder={reasonModal.placeholder}
              className="w-full rounded-xl border border-[#E5EAF1] p-3 text-xs text-[#14213D]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReasonModal(null)}
                className="min-h-[38px] px-4 rounded-xl border border-[#E5EAF1] text-xs font-bold text-[#334155]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={acting || (reasonModal.requireMin5 && reasonText.trim().length < 5)}
                onClick={() => reasonModal.onConfirm(reasonText.trim())}
                className={`min-h-[38px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-50 ${
                  reasonModal.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#1877F2] hover:bg-[#1455B8]'
                }`}
              >
                {acting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {reasonModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Secure ID Document Preview Modal */}
      {previewSub && (
        <div className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl">
            <div className="px-5 py-4 border-b border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-[#14213D]">
                  Private ID Review · {previewSub.userFullName || `User #${previewSub.userId}`}
                </h3>
                <p className="text-[11px] text-[#64748B] capitalize">
                  {previewSub.documentType.replace('_', ' ')}
                  {previewSub.documentNumberMasked ? ` · ${previewSub.documentNumberMasked}` : ''}
                  {` · Submitted ${formatShortDate(previewSub.createdAt)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDocumentPreview}
                className="p-1.5 rounded-lg hover:bg-white border border-transparent hover:border-[#E5EAF1]"
              >
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {previewSub.notes && (
                <div className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] p-3 text-xs text-[#334155]">
                  <strong className="text-[#14213D]">User note:</strong> {previewSub.notes}
                </div>
              )}

              {previewLoading ? (
                <div className="py-12 flex flex-col items-center gap-2 text-xs text-[#64748B]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#1877F2]" />
                  Loading private ID images securely...
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {previewBlobs.front && (
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#14213D]">Front of ID</p>
                      <img
                        src={previewBlobs.front}
                        alt="Front of ID document"
                        className="w-full rounded-xl border border-[#E5EAF1] bg-slate-100 max-h-72 object-contain"
                      />
                    </div>
                  )}
                  {previewBlobs.back && (
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-[#14213D]">Back of ID</p>
                      <img
                        src={previewBlobs.back}
                        alt="Back of ID document"
                        className="w-full rounded-xl border border-[#E5EAF1] bg-slate-100 max-h-72 object-contain"
                      />
                    </div>
                  )}
                  {previewBlobs.selfie && (
                    <div className="space-y-1 sm:col-span-2">
                      <p className="text-xs font-bold text-[#14213D]">Selfie with ID</p>
                      <img
                        src={previewBlobs.selfie}
                        alt="Selfie with ID"
                        className="w-full rounded-xl border border-[#E5EAF1] bg-slate-100 max-h-72 object-contain"
                      />
                    </div>
                  )}
                  {!previewBlobs.front && (
                    <div className="col-span-2 py-8 text-center text-xs text-red-700 bg-red-50 rounded-xl border border-red-200">
                      Could not decrypt or locate front ID image.
                    </div>
                  )}
                </div>
              )}

              {previewSub.status === 'id_submitted' && (
                <div className="pt-3 border-t border-[#E5EAF1] flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setReasonText('');
                      setReasonModal({
                        title: 'Reject ID Verification?',
                        description: 'Tell the applicant why their ID submission was rejected so they can resubmit.',
                        placeholder: 'e.g. Photo is blurry or ID details are unreadable...',
                        confirmLabel: 'Reject ID',
                        danger: true,
                        requireMin5: true,
                        onConfirm: (r) => reviewIdSubmission(previewSub.id, 'reject', r),
                      });
                    }}
                    className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" />
                    Reject ID
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => reviewIdSubmission(previewSub.id, 'approve', 'ID document verified')}
                    className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Approve ID &amp; Grant Blue Badge
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
