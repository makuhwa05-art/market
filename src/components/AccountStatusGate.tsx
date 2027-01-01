import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Clock,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { AccountApprovalStatus } from '../types';
import { EmailVerificationCard } from './EmailVerificationCard';

interface AccountStatusGateProps {
  onOpenSettings: () => void;
  onOpenAdmin?: () => void;
}

export function AccountStatusGate({ onOpenSettings, onOpenAdmin }: AccountStatusGateProps) {
  const { user, refreshProfile, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const approvalStatus: AccountApprovalStatus =
    user?.accountApprovalStatus ||
    (user?.accountStatus === 'suspended'
      ? 'suspended'
      : user?.accountStatus === 'rejected'
        ? 'rejected'
        : user?.accountStatus === 'active'
          ? 'approved'
          : 'pending');

  // Gently poll every 25s while pending so approval unlocks automatically
  useEffect(() => {
    if (approvalStatus !== 'pending') return;
    const timer = window.setInterval(() => {
      refreshProfile().catch(() => {});
    }, 25000);
    return () => window.clearInterval(timer);
  }, [approvalStatus, refreshProfile]);

  const handleCheckStatus = async () => {
    setChecking(true);
    setStatusMessage(null);
    try {
      await refreshProfile();
      setStatusMessage('Status checked just now.');
    } catch {
      setStatusMessage('Could not refresh status. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  if (!user) return null;

  const isPending = approvalStatus === 'pending';
  const isRejected = approvalStatus === 'rejected';
  const isSuspended = approvalStatus === 'suspended';

  return (
    <div className="min-h-screen bg-[#F5F7FB] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl bg-white rounded-3xl border border-[#E5EAF1] shadow-xl overflow-hidden">
        <div
          className={`px-6 sm:px-8 py-6 text-white ${
            isPending
              ? 'bg-gradient-to-r from-[#14213D] via-[#1E3A5F] to-[#1877F2]'
              : isRejected
                ? 'bg-gradient-to-r from-[#7F1D1D] to-[#DC2626]'
                : 'bg-gradient-to-r from-[#334155] to-[#0F172A]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center shrink-0">
              {isPending && <Clock className="w-6 h-6 text-white" />}
              {isRejected && <AlertTriangle className="w-6 h-6 text-white" />}
              {isSuspended && <Ban className="w-6 h-6 text-white" />}
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/80">
                BLUEYAD Account Status
              </p>
              <h1 className="text-xl sm:text-2xl font-bold leading-tight">
                {isPending
                  ? 'Verify Your Email to Start Posting'
                  : isRejected
                    ? 'Account Registration Rejected'
                    : 'Account Suspended'}
              </h1>
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-5">
          <div className="p-4 rounded-2xl border border-[#E5EAF1] bg-[#F7F9FC] space-y-2">
            <p className="text-sm font-semibold text-[#14213D]">
              Hello, {user.fullName}
            </p>
            {isPending && (
              <p className="text-sm text-[#334155] leading-relaxed">
                Verify your email address below to start posting on BLUEYAD immediately.
                Administrator review is only required if you apply for the optional Blue Verified Badge.
              </p>
            )}
            {isRejected && (
              <p className="text-sm text-[#7F1D1D] leading-relaxed">
                Your account registration was rejected by an administrator and cannot access
                BLUEYAD platform features.
              </p>
            )}
            {isSuspended && (
              <p className="text-sm text-[#334155] leading-relaxed">
                Your account has been suspended by an administrator. Access to platform features
                is restricted.
              </p>
            )}
            {user.accountStatusReason && (
              <div className="mt-2 pt-2 border-t border-[#E5EAF1] text-xs text-[#475569]">
                <span className="font-semibold text-[#14213D]">Administrator note: </span>
                {user.accountStatusReason}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-xl border border-[#E5EAF1] bg-white">
              <p className="text-[#64748B] font-medium mb-1">
                {isPending ? 'Posting Access' : 'Account Status'}
              </p>
              <span
                className={`inline-flex items-center gap-1.5 font-bold px-2.5 py-1 rounded-full ${
                  isPending
                    ? 'bg-amber-100 text-amber-800'
                    : isRejected
                      ? 'bg-red-100 text-red-700'
                      : 'bg-slate-200 text-slate-800'
                }`}
              >
                {isPending ? <Clock className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                {isPending
                  ? 'Verify Email'
                  : approvalStatus.charAt(0).toUpperCase() + approvalStatus.slice(1)}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-[#E5EAF1] bg-white">
              <p className="text-[#64748B] font-medium mb-1">Blue Verified Badge</p>
              <span className="inline-flex items-center gap-1.5 font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                Not Active
              </span>
            </div>
          </div>

          <EmailVerificationCard compact />

          {isPending && (
            <div className="text-xs text-[#64748B] leading-relaxed bg-[#EAF3FF] border border-[#BFDBFE] rounded-xl p-3.5">
              <strong className="text-[#14213D]">What happens next?</strong> Confirm your email
              using the link or 6-digit code we sent you. As soon as your email is verified, your
              account unlocks automatically for Social posts, Jobs, Houses, Market, and Singles —
              no waiting for administrator approval. The Blue Verified Badge stays optional and is
              reviewed separately.
            </div>
          )}

          {statusMessage && (
            <p className="text-xs font-medium text-[#1877F2] text-center">{statusMessage}</p>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            {isPending && (
              <button
                type="button"
                onClick={handleCheckStatus}
                disabled={checking}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Checking...' : 'Refresh Status'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex-1 min-h-[44px] px-4 rounded-xl border border-[#E5EAF1] bg-white hover:bg-[#F7F9FC] text-[#14213D] text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              <Settings className="w-4 h-4" />
              Account Settings
            </button>
            <button
              type="button"
              onClick={() => logout()}
              className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
            >
              <LogOut className="w-4 h-4" />
              Log Out
            </button>
          </div>

          {onOpenAdmin && (
            <div className="pt-2 border-t border-[#E5EAF1] text-center">
              <button
                type="button"
                onClick={onOpenAdmin}
                className="text-xs font-semibold text-[#64748B] hover:text-[#1877F2] underline"
              >
                Open Administrator Dashboard
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
