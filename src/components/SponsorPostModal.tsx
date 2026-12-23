import { useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Loader2,
  Megaphone,
  Smartphone,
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
  onClose,
  onSuccess,
}: SponsorPostModalProps) {
  const { user, authHeaders } = useAuth();
  const activePlans = plans.filter((p) => p.isActive !== false);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(() => activePlans[0]?.id ?? 0);
  const [gateway, setGateway] = useState<'paynow' | 'paypal'>(
    paymentCapabilities?.paynowConfigured
      ? 'paynow'
      : paymentCapabilities?.paypalConfigured
        ? 'paypal'
        : 'paynow'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!item || !user) return null;

  const selectedPlan =
    activePlans.find((p) => p.id === selectedPlanId) ?? activePlans[0] ?? null;
  const priceUsd = Number(selectedPlan?.priceUsd ?? 0);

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

      onSuccess(
        'Sponsorship payment initiated. Your advert will feature in the feed once confirmed.'
      );
      onClose();
    } catch {
      setError('Network error while starting sponsorship checkout. Please try again.');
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

          {/* Payment Method: Paynow and PayPal only */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#14213D]">
              Payment Method
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setGateway('paynow')}
                className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                  gateway === 'paynow'
                    ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                    : 'bg-white border-[#E5EAF1] hover:bg-[#F7F9FC]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Smartphone className="w-4 h-4 text-[#14213D] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#14213D] truncate">Paynow Zimbabwe</p>
                    <p className="text-[11px] text-[#64748B]">
                      {paymentCapabilities?.paynowConfigured ? 'Instant' : 'Setup Needed'}
                    </p>
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setGateway('paypal')}
                className={`p-3 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                  gateway === 'paypal'
                    ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                    : 'bg-white border-[#E5EAF1] hover:bg-[#F7F9FC]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Globe className="w-4 h-4 text-[#14213D] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#14213D] truncate">PayPal (USD)</p>
                    <p className="text-[11px] text-[#64748B]">
                      {paymentCapabilities?.paypalConfigured ? 'Instant' : 'Setup Needed'}
                    </p>
                  </div>
                </div>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !selectedPlan}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Processing...
              </>
            ) : (
              <>
                {gateway === 'paynow' ? (
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Globe className="w-4 h-4" aria-hidden="true" />
                )}
                Pay via {gateway === 'paynow' ? 'Paynow' : 'PayPal'} · ${priceUsd.toFixed(2)} USD
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
