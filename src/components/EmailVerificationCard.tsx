import React, { useState } from 'react';
import { CheckCircle2, Loader2, Mail, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface EmailVerificationCardProps {
  compact?: boolean;
}

export function EmailVerificationCard({ compact = false }: EmailVerificationCardProps) {
  const { user, authHeaders, updateUser, refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!user) return null;

  const isVerified = Boolean(user.emailVerified);

  const handleResend = async () => {
    setResending(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { ...authHeaders() },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.error || 'Could not resend verification email right now.',
        });
      } else {
        setFeedback({
          type: 'ok',
          text: data.message || `Verification email sent to ${user.email}.`,
        });
      }
    } catch {
      setFeedback({ type: 'err', text: 'Network error while resending verification email.' });
    } finally {
      setResending(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setFeedback({ type: 'err', text: 'Please enter the 6-digit numeric code from your email.' });
      return;
    }
    setVerifying(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, code: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.error || 'That verification code is invalid or expired.',
        });
        return;
      }
      setCode('');
      if (data.user) {
        updateUser(data.user);
      } else {
        await refreshProfile().catch(() => {});
      }
      setFeedback({
        type: 'ok',
        text: data.message || 'Your email address has been verified!',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Network error while verifying your email.' });
    } finally {
      setVerifying(false);
    }
  };

  if (isVerified) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-3">
        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-emerald-900">Email Verified</p>
          <p className="text-xs text-emerald-800 truncate">{user.email}</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-amber-200 bg-amber-50/70 ${
        compact ? 'p-3.5 space-y-2.5' : 'p-4 sm:p-5 space-y-3'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-bold text-amber-950">Verify Your Email</p>
          <p className="text-xs text-amber-900 leading-relaxed">
            Your email address (<strong>{user.email}</strong>) is not verified yet. Open the
            verification link sent to your inbox or enter the 6-digit code below. Some features
            remain restricted until verified.
          </p>
        </div>
      </div>

      <form onSubmit={handleVerifyCode} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="6-digit code"
          aria-label="6-digit email verification code"
          className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-amber-300 bg-white text-sm font-mono tracking-widest text-[#14213D] placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
        />
        <button
          type="submit"
          disabled={verifying || code.length !== 6}
          className="min-h-[42px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {verifying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Verifying…
            </>
          ) : (
            <>
              <Mail className="w-4 h-4" />
              Verify Email
            </>
          )}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={handleResend}
          disabled={resending}
          className="min-h-[36px] px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
          {resending ? 'Sending…' : 'Resend Verification Email'}
        </button>
        <span className="text-[11px] text-amber-800">
          Separate from the admin-awarded BLUEYAD badge.
        </span>
      </div>

      {feedback && (
        <p
          className={`text-xs font-medium rounded-lg px-3 py-2 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
