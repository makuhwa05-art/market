import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  IdCard,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type {
  PaymentCapabilities,
  UserVerificationStatusPayload,
} from '../types';
import { compressImageFile } from '../utils/imageCompression';
import { formatShortDate } from '../utils/whatsapp';
import { PaymentCheckoutModal } from './PaymentCheckoutModal';

interface VerificationStatusPanelProps {
  paymentCapabilities?: PaymentCapabilities;
  paymentInstructions?: string;
  compact?: boolean;
}

const DOC_TYPES: Array<{ value: 'national_id' | 'passport' | 'drivers_license'; label: string }> = [
  { value: 'national_id', label: 'National ID Card' },
  { value: 'passport', label: 'Passport' },
  { value: 'drivers_license', label: "Driver's License" },
];

export function VerificationStatusPanel({
  paymentCapabilities,
  paymentInstructions = 'Pay securely via Paynow Zimbabwe or PayPal.',
  compact = false,
}: VerificationStatusPanelProps) {
  const { user, authHeaders, refreshProfile } = useAuth();
  const [statusData, setStatusData] = useState<UserVerificationStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // ID Verification submission state
  const [showIdForm, setShowIdForm] = useState(false);
  const [documentType, setDocumentType] = useState<'national_id' | 'passport' | 'drivers_license'>('national_id');
  const [documentNumber, setDocumentNumber] = useState('');
  const [frontImage, setFrontImage] = useState<string | null>(null);
  const [backImage, setBackImage] = useState<string | null>(null);
  const [selfieImage, setSelfieImage] = useState<string | null>(null);
  const [userNote, setUserNote] = useState('');
  const [submittingId, setSubmittingId] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  // Paid verification checkout modal
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/verification/status', {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not load verification status.');
        return;
      }
      setStatusData(data);
    } catch {
      setError('Failed to reach server for verification status.');
    } finally {
      setLoading(false);
    }
  }, [user, authHeaders]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleSelectImage = async (
    slot: 'front' | 'back' | 'selfie',
    file: File | undefined
  ) => {
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please select a JPG, PNG, or WebP image.');
      return;
    }
    setError(null);
    setUploadingSlot(slot);
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1600,
        quality: 0.84,
      });
      if (slot === 'front') setFrontImage(compressed.dataUrl);
      if (slot === 'back') setBackImage(compressed.dataUrl);
      if (slot === 'selfie') setSelfieImage(compressed.dataUrl);
    } catch {
      setError('Could not process that image. Try a smaller JPG or PNG file.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleSubmitId = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!frontImage) {
      setError('Please upload a clear photo of the front of your ID document.');
      return;
    }
    setSubmittingId(true);
    try {
      const res = await fetch('/api/verification/id-submission', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          documentType,
          documentNumber: documentNumber.trim() || undefined,
          frontImage,
          backImage: backImage || undefined,
          selfieImage: selfieImage || undefined,
          notes: userNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not submit ID verification.');
        return;
      }
      setSuccessMsg(
        data.message ||
          'ID verification submitted! An administrator will review your documents privately.'
      );
      setShowIdForm(false);
      setFrontImage(null);
      setBackImage(null);
      setSelfieImage(null);
      setDocumentNumber('');
      setUserNote('');
      await Promise.all([loadStatus(), refreshProfile()]);
    } catch {
      setError('Network error while submitting ID documents.');
    } finally {
      setSubmittingId(false);
    }
  };

  if (!user) return null;

  const approvalStatus = statusData?.accountApprovalStatus || user.accountApprovalStatus || 'pending';
  const badgeStatus = statusData?.badgeStatus || user.verificationBadgeStatus || 'not_verified';
  const isBlueVerified = statusData ? statusData.isBlueVerified : Boolean(user.isBlueVerified);
  const method = statusData?.verificationMethod ?? user.verificationMethod ?? null;
  const verifiedAt = statusData?.verifiedAt ?? user.verifiedAt ?? null;
  const revokedAt = statusData?.verificationRevokedAt ?? user.verificationRevokedAt ?? null;
  const revokedReason = statusData?.verificationRevokedReason ?? user.verificationRevokedReason ?? null;
  const priceUsd = Number(statusData?.priceUsd ?? 10);
  const isApproved = approvalStatus === 'approved';
  const hasPendingId = badgeStatus === 'id_submitted';

  const latestPayment = statusData?.paidTransactions?.[0] ?? null;

  return (
    <div className={`space-y-4 ${compact ? '' : 'max-w-3xl'}`}>
      {/* Top Status Banner */}
      <div className="rounded-2xl border border-[#E5EAF1] bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BadgeCheck className={`w-5 h-5 ${isBlueVerified ? 'text-[#1877F2]' : 'text-[#64748B]'}`} />
            <h3 className="text-sm font-bold text-[#14213D]">
              Account Approval &amp; Blue Verified Badge
            </h3>
          </div>
          <button
            type="button"
            onClick={loadStatus}
            disabled={loading}
            className="text-xs font-semibold text-[#1877F2] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-medium text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Account Approval Card */}
            <div className="rounded-xl border border-[#E5EAF1] p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
                  Account Approval
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    approvalStatus === 'approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : approvalStatus === 'pending'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-red-100 text-red-700'
                  }`}
                >
                  {approvalStatus.charAt(0).toUpperCase() + approvalStatus.slice(1)}
                </span>
              </div>
              <p className="text-xs text-[#334155] leading-relaxed">
                {approvalStatus === 'approved' &&
                  'Your account has been approved. You can now use Blueyad normally.'}
                {approvalStatus === 'pending' &&
                  'Verify your email address to start posting immediately. Administrator approval is only required for the optional Blue Verified Badge.'}
                {approvalStatus === 'rejected' &&
                  `Your account registration was rejected.${user.accountStatusReason ? ` Reason: ${user.accountStatusReason}` : ''}`}
                {approvalStatus === 'suspended' &&
                  `Your account is currently suspended.${user.accountStatusReason ? ` Reason: ${user.accountStatusReason}` : ''}`}
              </p>
            </div>

            {/* Blue Verified Badge Card */}
            <div className="rounded-xl border border-[#E5EAF1] p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#64748B]">
                  Blue Verified Badge
                </span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                    isBlueVerified
                      ? 'bg-[#EAF3FF] text-[#1877F2]'
                      : badgeStatus === 'id_submitted' || badgeStatus === 'pending'
                        ? 'bg-amber-100 text-amber-800'
                        : badgeStatus === 'rejected'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {isBlueVerified && <BadgeCheck className="w-3 h-3" />}
                  {isBlueVerified
                    ? 'Active'
                    : badgeStatus === 'id_submitted'
                      ? 'ID Submitted'
                      : badgeStatus === 'pending'
                        ? 'Pending'
                        : badgeStatus === 'rejected'
                          ? 'Rejected'
                          : 'Not Verified'}
                </span>
              </div>
              <p className="text-xs text-[#334155] leading-relaxed">
                {isBlueVerified
                  ? 'Your account is verified. Your blue badge is now active.'
                  : isApproved
                    ? 'Your account is approved, but you do not have a blue verified badge.'
                    : 'Your account must be approved before applying for a blue verified badge.'}
              </p>
              {isBlueVerified && (method || verifiedAt) && (
                <p className="text-[11px] text-[#64748B]">
                  {method === 'id'
                    ? 'Method: ID Verification'
                    : method === 'paid'
                      ? 'Method: Paid Verification'
                      : method === 'admin'
                        ? 'Method: Admin Grant'
                        : ''}
                  {verifiedAt ? ` · Granted ${formatShortDate(verifiedAt)}` : ''}
                </p>
              )}
              {!isBlueVerified && revokedAt && (
                <p className="text-[11px] text-red-700">
                  Badge revoked {formatShortDate(revokedAt)}
                  {revokedReason ? ` — ${revokedReason}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] p-3 text-[11px] text-[#64748B] flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#14213D]" />
            <span>
              <strong className="text-[#14213D]">Account approval and blue verification are separate.</strong>{' '}
              Approving your account lets you use BLUEYAD normally. To earn the blue verified badge,
              complete either ID verification or paid verification below.
            </span>
          </div>

          {/* Methods when approved and NOT verified */}
          {isApproved && !isBlueVerified && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {/* Method A: ID Verification */}
              <div className="rounded-2xl border border-[#E5EAF1] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-[#14213D] font-bold text-sm">
                    <IdCard className="w-4 h-4 text-[#1877F2]" />
                    Method A · ID Verification
                  </div>
                  <p className="text-xs text-[#64748B] leading-relaxed">
                    Submit your National ID, Passport, or Driver&apos;s License privately for
                    administrator review. Documents are stored securely and never shown publicly.
                  </p>
                  {hasPendingId && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      <Clock className="w-3.5 h-3.5" />
                      ID documents awaiting admin review
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={hasPendingId}
                  onClick={() => setShowIdForm((prev) => !prev)}
                  className="min-h-[40px] px-4 rounded-xl border border-[#1877F2] text-[#1877F2] hover:bg-[#EAF3FF] text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {hasPendingId
                    ? 'Submission Under Review'
                    : showIdForm
                      ? 'Hide ID Upload Form'
                      : 'Apply with ID Document'}
                </button>
              </div>

              {/* Method B: Paid Verification */}
              <div className="rounded-2xl border border-[#BFDBFE] bg-[#F5F9FF] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[#14213D] font-bold text-sm">
                      <CreditCard className="w-4 h-4 text-[#1877F2]" />
                      Method B · Paid Verification
                    </span>
                    <span className="text-sm font-extrabold text-[#1877F2]">
                      ${priceUsd.toFixed(2)}
                    </span>
                  </div>
                  <p className="text-xs text-[#475569] leading-relaxed">
                    Pay once via Paynow Zimbabwe or PayPal. Your blue badge
                    activates automatically only after server-verified payment confirmation.
                  </p>
                  {latestPayment && latestPayment.status === 'pending' && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      <Clock className="w-3.5 h-3.5" />
                      Payment {latestPayment.merchantReference} awaiting confirmation
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="min-h-[40px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold transition"
                >
                  Get Blue Badge · ${priceUsd.toFixed(2)} USD
                </button>
              </div>
            </div>
          )}

          {/* ID Verification Upload Form */}
          {isApproved && !isBlueVerified && showIdForm && !hasPendingId && (
            <form
              onSubmit={handleSubmitId}
              className="rounded-2xl border border-[#BFDBFE] bg-[#F7F9FC] p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-[#1877F2]" />
                <h4 className="text-sm font-bold text-[#14213D]">Submit ID Documents Privately</h4>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#14213D]">Document Type</span>
                  <select
                    value={documentType}
                    onChange={(e) =>
                      setDocumentType(
                        e.target.value as 'national_id' | 'passport' | 'drivers_license'
                      )
                    }
                    className="w-full min-h-[40px] rounded-xl border border-[#E5EAF1] bg-white px-3 text-xs text-[#14213D]"
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt.value} value={dt.value}>
                        {dt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#14213D]">
                    Document Number (optional, masked)
                  </span>
                  <input
                    type="text"
                    value={documentNumber}
                    onChange={(e) => setDocumentNumber(e.target.value)}
                    placeholder="e.g. 63-123456A42"
                    maxLength={40}
                    className="w-full min-h-[40px] rounded-xl border border-[#E5EAF1] bg-white px-3 text-xs text-[#14213D]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {(
                  [
                    { slot: 'front', label: 'Front of ID *', value: frontImage },
                    { slot: 'back', label: 'Back of ID (optional)', value: backImage },
                    { slot: 'selfie', label: 'Selfie with ID (optional)', value: selfieImage },
                  ] as const
                ).map(({ slot, label, value }) => (
                  <label
                    key={slot}
                    className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white p-3 cursor-pointer hover:border-[#1877F2] transition text-center min-h-[116px]"
                  >
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => handleSelectImage(slot, e.target.files?.[0])}
                    />
                    {uploadingSlot === slot ? (
                      <Loader2 className="w-5 h-5 animate-spin text-[#1877F2]" />
                    ) : value ? (
                      <img
                        src={value}
                        alt={label}
                        className="w-full h-20 object-cover rounded-lg border border-[#E5EAF1]"
                      />
                    ) : (
                      <Upload className="w-5 h-5 text-[#64748B]" />
                    )}
                    <span className="text-[11px] font-semibold text-[#334155]">
                      {value ? `Change ${label}` : label}
                    </span>
                  </label>
                ))}
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#14213D]">Note for reviewer (optional)</span>
                <textarea
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder="Any helpful details for the administrator reviewing your ID..."
                  className="w-full rounded-xl border border-[#E5EAF1] bg-white px-3 py-2 text-xs text-[#14213D]"
                />
              </label>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-[11px] text-[#64748B] flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Stored privately. Only authorized admins can view these images.
                </span>
                <button
                  type="submit"
                  disabled={submittingId || !frontImage}
                  className="min-h-[40px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {submittingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Submit ID for Review
                </button>
              </div>
            </form>
          )}

          {/* Recent ID Submissions */}
          {statusData && statusData.submissions.length > 0 && (
            <div className="pt-2 border-t border-[#E5EAF1] space-y-2">
              <h4 className="text-xs font-bold text-[#14213D]">Your ID Verification History</h4>
              <div className="space-y-2">
                {statusData.submissions.slice(0, 5).map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-[#14213D] capitalize">
                        {sub.documentType.replace('_', ' ')}
                      </span>
                      {sub.documentNumberMasked && (
                        <span className="text-[#64748B]"> · {sub.documentNumberMasked}</span>
                      )}
                      <p className="text-[11px] text-[#64748B]">
                        Submitted {formatShortDate(sub.createdAt)}
                        {sub.rejectionReason ? ` · ${sub.rejectionReason}` : sub.notes ? ` · ${sub.notes}` : ''}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                        sub.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-800'
                          : sub.status === 'rejected'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {sub.status === 'id_submitted' ? 'Under Review' : sub.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Paid Verification Transactions */}
          {statusData && statusData.paidTransactions.length > 0 && (
            <div className="pt-2 border-t border-[#E5EAF1] space-y-2">
              <h4 className="text-xs font-bold text-[#14213D]">Paid Verification Transactions</h4>
              <div className="space-y-2">
                {statusData.paidTransactions.slice(0, 5).map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-[#14213D]">
                        ${Number(tx.amountUsd).toFixed(2)} USD · {tx.gateway.toUpperCase()}
                      </span>
                      <p className="text-[11px] text-[#64748B]">
                        Ref: {tx.merchantReference} · {formatShortDate(tx.createdAt)}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full capitalize ${
                        tx.status === 'paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : tx.status === 'pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {tx.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {checkoutOpen && (
        <PaymentCheckoutModal
          isOpen={checkoutOpen}
          featureType="blue_verification"
          targetId={user.id}
          planOrPackageId={1}
          itemTitle="Blue Verified Badge"
          amountUsd={priceUsd}
          subtitle="One-time server-verified payment. Activates blue badge after gateway confirmation."
          capabilities={paymentCapabilities}
          paymentInstructions={paymentInstructions}
          onClose={() => setCheckoutOpen(false)}
          onSuccess={async (msg) => {
            setSuccessMsg(msg);
            await Promise.all([loadStatus(), refreshProfile()]);
          }}
        />
      )}
    </div>
  );
}
