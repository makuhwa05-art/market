import { useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Megaphone,
  Plus,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { PaymentCapabilities, SocialFeedItem, SponsorshipPlan } from '../types';
import { formatDisplayName } from '../utils/displayName';
import { formatShortDate } from '../utils/whatsapp';

interface SponsorPostModalProps {
  item: SocialFeedItem | null;
  plans: SponsorshipPlan[];
  paymentCapabilities?: PaymentCapabilities;
  paymentInstructions?: string;
  onClose: () => void;
  onAddMoney: () => void;
  onSuccess: (message: string) => void;
}

export function SponsorPostModal({
  item,
  plans,
  paymentCapabilities,
  paymentInstructions,
  onClose,
  onAddMoney,
  onSuccess,
}: SponsorPostModalProps) {
  const { user, authHeaders, updateUser } = useAuth();
  const activePlans = plans.filter((p) => p.isActive !== false);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(() => activePlans[0]?.id ?? 0);
  const [gateway, setGateway] = useState<'wallet' | 'paynow' | 'paypal' | 'manual'>('wallet');
  const [manualMethod, setManualMethod] = useState('EcoCash');
  const [manualReference, setManualReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!item || !user) return null;

  const selectedPlan =
    activePlans.find((p) => p.id === selectedPlanId) ?? activePlans[0] ?? null;
  const walletBalance = Number(user.walletBalanceUsd ?? 0);
  const priceUsd = Number(selectedPlan?.priceUsd ?? 0);
  const hasEnoughBalance = selectedPlan ? walletBalance + 0.0001 >= priceUsd : false;
  const shortfallUsd = Math.max(0, Math.round((priceUsd - walletBalance) * 100) / 100);

  const featureType =
    item.itemType === 'job'
      ? 'sponsored_job'
      : item.itemType === 'market'
        ? 'sponsored_market'
        : item.itemType === 'house'
          ? 'sponsored_house'
          : 'sponsored_social';

  const previewTitle =
    item.title?.trim() ||
    (item.content || '').trim().slice(0, 90) ||
    `${item.categoryLabel} post`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || submitting) return;
    setError('');

    if (gateway === 'wallet' && !hasEnoughBalance) {
      setError(`Add $${shortfallUsd.toFixed(2)} USD more to your ad account to boost with your wallet.`);
      return;
    }
    if (gateway === 'manual' && manualReference.trim().length < 3) {
      setError('Enter your payment transaction reference number.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/payments/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          featureType,
          gateway,
          targetId: item.targetId,
          planOrPackageId: selectedPlan.id,
          manualMethod: gateway === 'manual' ? manualMethod : undefined,
          manualReference: gateway === 'manual' ? manualReference.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not start sponsorship checkout.');
        return;
      }

      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }

      if (typeof data.walletBalanceUsd === 'number') {
        updateUser({ ...user, walletBalanceUsd: data.walletBalanceUsd });
      }
      if (data.paid) {
        onSuccess(
          `Your post is now sponsored for ${selectedPlan.durationDays} days and featured in the feed!`
        );
      } else {
        onSuccess(
          'Sponsorship payment submitted. Your advert will feature in the feed once confirmed.'
        );
      }
      onClose();
    } catch {
      setError('Network error while activating sponsorship. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Sponsor post"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E5EAF1] shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5EAF1] flex items-center justify-between gap-3 bg-[#F7F9FC]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#1877F2] text-white flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-[#14213D] truncate">
                {item.isSponsored ? 'Extend Sponsored Post' : 'Sponsor This Post'}
              </h2>
              <p className="text-xs text-[#64748B] truncate">
                Feature at the top of the BLUEYAD feed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sponsor modal"
            className="min-h-[40px] min-w-[40px] rounded-xl text-[#64748B] hover:text-[#14213D] hover:bg-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-4">
          {/* Post Preview */}
          <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#64748B]">
              <span>{formatDisplayName(item.authorName)} · {item.categoryLabel}</span>
              {item.isSponsored && item.sponsoredUntil && (
                <span className="text-[#1455B8]">
                  Active until {formatShortDate(item.sponsoredUntil)}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm font-semibold text-[#14213D] line-clamp-2">
              {previewTitle}
            </p>
          </div>

          {/* Connected Ad Account / USD Wallet */}
          <div className="p-4 rounded-xl bg-[#EAF3FF] border border-[#CFE2FF] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-[#1877F2] text-white flex items-center justify-center shrink-0">
                <Wallet className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#1455B8]">
                  Ad Account Balance
                </p>
                <p className="text-lg font-extrabold text-[#14213D] tabular-nums leading-tight">
                  ${walletBalance.toFixed(2)} USD
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onAddMoney();
              }}
              className="min-h-[38px] px-3.5 rounded-lg bg-white hover:bg-[#1877F2] text-[#1455B8] hover:text-white border border-[#CFE2FF] text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add Money
            </button>
          </div>

          {/* Sponsorship Plans */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#14213D]">
              Choose Boost Duration
            </label>
            {activePlans.length === 0 ? (
              <div className="p-4 rounded-xl border border-[#E5EAF1] text-xs text-[#64748B]">
                No sponsorship plans are active right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {activePlans.map((plan) => {
                  const selected = selectedPlan?.id === plan.id;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => setSelectedPlanId(plan.id)}
                      className={`p-3 rounded-xl border text-left transition-all ${
                        selected
                          ? 'border-[#1877F2] bg-[#EAF3FF] ring-1 ring-[#1877F2]'
                          : 'border-[#E5EAF1] bg-white hover:border-[#CFE2FF]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-[#14213D]">{plan.durationDays} Days</span>
                        {selected && <CheckCircle2 className="w-4 h-4 text-[#1877F2] shrink-0" />}
                      </div>
                      <p className="text-lg font-extrabold text-[#1877F2] tabular-nums mt-0.5">
                        ${Number(plan.priceUsd).toFixed(2)}
                      </p>
                      <p className="text-[11px] text-[#64748B] truncate">{plan.name}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Payment Method */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#14213D]">
              Payment Method
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setGateway('wallet')}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  gateway === 'wallet'
                    ? 'bg-[#14213D] text-white border-[#14213D]'
                    : 'bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#F7F9FC]'
                }`}
              >
                <Wallet className="w-4 h-4" aria-hidden="true" />
                Ad Wallet (Instant)
              </button>

              {paymentCapabilities?.paynowConfigured && (
                <button
                  type="button"
                  onClick={() => setGateway('paynow')}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    gateway === 'paynow'
                      ? 'bg-[#14213D] text-white border-[#14213D]'
                      : 'bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <CreditCard className="w-4 h-4" aria-hidden="true" />
                  Paynow ZW
                </button>
              )}

              {paymentCapabilities?.paypalConfigured && (
                <button
                  type="button"
                  onClick={() => setGateway('paypal')}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    gateway === 'paypal'
                      ? 'bg-[#14213D] text-white border-[#14213D]'
                      : 'bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <CreditCard className="w-4 h-4" aria-hidden="true" />
                  PayPal
                </button>
              )}

              <button
                type="button"
                onClick={() => setGateway('manual')}
                className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  gateway === 'manual'
                    ? 'bg-[#14213D] text-white border-[#14213D]'
                    : 'bg-white text-[#14213D] border-[#E5EAF1] hover:bg-[#F7F9FC]'
                }`}
              >
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                EcoCash / Ref
              </button>
            </div>
          </div>

          {gateway === 'wallet' && selectedPlan && !hasEnoughBalance && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
              <p className="text-xs text-amber-900 font-medium">
                You need <strong>${shortfallUsd.toFixed(2)} USD</strong> more in your ad account.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddMoney();
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold whitespace-nowrap"
              >
                Top Up Now
              </button>
            </div>
          )}

          {gateway === 'manual' && (
            <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] space-y-2.5">
              {paymentInstructions && (
                <p className="text-[11px] text-[#64748B] leading-relaxed">{paymentInstructions}</p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={manualMethod}
                  onChange={(e) => setManualMethod(e.target.value)}
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-[#E5EAF1] text-xs font-medium text-[#14213D]"
                >
                  <option value="EcoCash">EcoCash</option>
                  <option value="InnBucks">InnBucks</option>
                  <option value="OneMoney">OneMoney</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
                <input
                  type="text"
                  value={manualReference}
                  onChange={(e) => setManualReference(e.target.value)}
                  placeholder="Transaction reference"
                  className="min-h-[40px] px-3 rounded-lg bg-white border border-[#E5EAF1] text-xs text-[#14213D]"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              !selectedPlan ||
              (gateway === 'wallet' && !hasEnoughBalance)
            }
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Processing...
              </>
            ) : gateway === 'wallet' ? (
              <>
                <Megaphone className="w-4 h-4" aria-hidden="true" />
                Sponsor Now · ${priceUsd.toFixed(2)} USD
              </>
            ) : (
              <>
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                Continue to Payment · ${priceUsd.toFixed(2)} USD
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
