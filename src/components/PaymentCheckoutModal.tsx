import React, { useState } from 'react';
import { CheckCircle2, CreditCard, Globe, Lock, Smartphone, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { PaymentCapabilities } from '../types';
import { PayPalSmartCheckout, type CreatedPayPalOrderResult } from './PayPalSmartCheckout';

interface PaymentCheckoutModalProps {
  isOpen: boolean;
  featureType:
    | 'dating_package'
    | 'sponsored_job'
    | 'sponsored_market'
    | 'sponsored_house'
    | 'blue_verification';
  targetId: number;
  planOrPackageId: number;
  itemTitle: string;
  amountUsd: number;
  subtitle?: string;
  selectedProfileIds?: number[];
  selectedSummaryNames?: string[];
  capabilities?: PaymentCapabilities;
  paymentInstructions: string;
  accent?: 'emerald' | 'burgundy';
  onClose: () => void;
  onSuccess: (message: string) => void;
}

type CheckoutOption = 'card' | 'paypal' | 'paynow';

export function PaymentCheckoutModal({
  isOpen,
  featureType,
  targetId,
  planOrPackageId,
  itemTitle,
  amountUsd,
  subtitle,
  selectedProfileIds,
  selectedSummaryNames,
  capabilities,
  onClose,
  onSuccess,
}: PaymentCheckoutModalProps) {
  const { authHeaders } = useAuth();

  const [option, setOption] = useState<CheckoutOption>(
    capabilities?.paypalConfigured
      ? 'card'
      : capabilities?.paynowConfigured
        ? 'paynow'
        : 'paypal'
  );
  const [submitting, setSubmitting] = useState(false);
  const [pendingTx, setPendingTx] = useState<{
    id: number;
    merchantReference: string;
    checkoutUrl: string | null;
    gateway: string;
  } | null>(null);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const primaryBtn = 'bg-[#1877F2] hover:bg-[#1455B8] text-white';

  const createServerOrder = async (
    gateway: 'paynow' | 'paypal',
    channel: 'sdk' | 'redirect',
    preferredFunding: 'paypal' | 'card' = 'paypal'
  ): Promise<CreatedPayPalOrderResult & { transactionId: number; merchantReference: string }> => {
    const res = await fetch('/api/payments/checkout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
      },
      body: JSON.stringify({
        featureType,
        targetId,
        planOrPackageId,
        gateway,
        channel,
        preferredFunding,
        ...(selectedProfileIds && selectedProfileIds.length > 0
          ? { selectedProfileIds }
          : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not initiate payment.');
    }
    return {
      orderId: data.orderId || '',
      transactionId: data.transaction.id,
      merchantReference: data.transaction.merchantReference,
      checkoutUrl: data.checkoutUrl || null,
    };
  };

  const handlePaynowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const created = await createServerOrder('paynow', 'redirect', 'paypal');
      setPendingTx({
        id: created.transactionId,
        merchantReference: created.merchantReference,
        checkoutUrl: created.checkoutUrl || null,
        gateway: 'paynow',
      });
      if (created.checkoutUrl) {
        window.location.assign(created.checkoutUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error initiating checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePayPalRedirectFallback = async (funding: 'paypal' | 'card') => {
    setError('');
    try {
      const created = await createServerOrder('paypal', 'redirect', funding);
      setPendingTx({
        id: created.transactionId,
        merchantReference: created.merchantReference,
        checkoutUrl: created.checkoutUrl || null,
        gateway: 'paypal',
      });
      if (created.checkoutUrl) {
        window.location.assign(created.checkoutUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open PayPal checkout page.');
    }
  };

  const handleVerifyPending = async () => {
    if (!pendingTx) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({ transactionId: pendingTx.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.paid) {
        setError(data.error || data.gatewayStatus || 'Payment has not completed yet.');
        return;
      }
      onSuccess(`Payment verified! "${itemTitle}" is now active.`);
      onClose();
    } catch {
      setError('Could not verify payment right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const isPayPalSelection = option === 'paypal' || option === 'card';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-[#14213D]">Secure USD Checkout</h2>
            <p className="text-xs text-[#64748B]">Server-verified payment · BLUEYAD</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
          <div className="p-3.5 rounded-xl border bg-[#EAF3FF]/60 border-[#CFE2FF] space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#14213D] truncate">{itemTitle}</p>
                {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
              </div>
              <span className="text-lg font-extrabold tabular-nums shrink-0 text-[#1455B8]">
                ${amountUsd} USD
              </span>
            </div>
            {selectedSummaryNames && selectedSummaryNames.length > 0 && (
              <div className="pt-2 border-t border-[#CFE2FF] text-xs text-[#14213D]">
                <span className="font-semibold text-[#1455B8]">
                  Selected ({selectedSummaryNames.length}):
                </span>{' '}
                {selectedSummaryNames.slice(0, 6).join(', ')}
                {selectedSummaryNames.length > 6
                  ? ` +${selectedSummaryNames.length - 6} more`
                  : ''}
              </div>
            )}
          </div>

          {error && (
            <p className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {error}
            </p>
          )}

          {pendingTx ? (
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <p className="text-sm font-semibold text-slate-900">
                Checkout Reference: <span className="font-mono">{pendingTx.merchantReference}</span>
              </p>
              <p className="text-xs text-slate-600">
                Complete your payment on the secure gateway page, then verify below. Access activates only after server confirmation.
              </p>
              {pendingTx.checkoutUrl && (
                <a
                  href={pendingTx.checkoutUrl}
                  className={`w-full min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center ${primaryBtn}`}
                >
                  Continue to {pendingTx.gateway === 'paynow' ? 'Paynow Zimbabwe' : 'PayPal'}
                </a>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={handleVerifyPending}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 inline-flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                {submitting ? 'Verifying with Server...' : 'Verify Payment Status Now'}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Choose Payment Method
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setOption('card');
                  }}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    option === 'card'
                      ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                      : 'border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <CreditCard className="w-5 h-5 text-[#14213D] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#14213D]">Debit / Credit Card</p>
                      <p className="text-xs text-[#64748B]">
                        Visa, Mastercard &amp; more · Guest checkout via PayPal (no login required where eligible)
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      capabilities?.paypalConfigured ? 'text-[#1877F2]' : 'text-[#64748B]'
                    }`}
                  >
                    {capabilities?.paypalConfigured ? 'Guest' : 'Setup Needed'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setOption('paypal');
                  }}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    option === 'paypal'
                      ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                      : 'border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Globe className="w-5 h-5 text-[#14213D] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#14213D]">PayPal Account (USD)</p>
                      <p className="text-xs text-[#64748B]">
                        Pay with your PayPal balance, bank, or linked card
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      capabilities?.paypalConfigured ? 'text-[#1877F2]' : 'text-[#64748B]'
                    }`}
                  >
                    {capabilities?.paypalConfigured ? 'Instant' : 'Setup Needed'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setOption('paynow');
                  }}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    option === 'paynow'
                      ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                      : 'border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Smartphone className="w-5 h-5 text-[#14213D] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#14213D]">Paynow Zimbabwe</p>
                      <p className="text-xs text-[#64748B]">
                        EcoCash, OneMoney &amp; local cards via Paynow
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      capabilities?.paynowConfigured ? 'text-[#1877F2]' : 'text-[#64748B]'
                    }`}
                  >
                    {capabilities?.paynowConfigured ? 'Instant' : 'Setup Needed'}
                  </span>
                </button>
              </div>

              {isPayPalSelection ? (
                <div className="pt-2 border-t border-slate-100">
                  <PayPalSmartCheckout
                    capabilities={capabilities}
                    amountUsd={amountUsd}
                    preferredView={option === 'card' ? 'card' : 'paypal'}
                    alternativeLabel="Switch to Paynow Zimbabwe"
                    onSelectAlternative={() => setOption('paynow')}
                    onCreateOrder={async (funding) => {
                      setError('');
                      const created = await createServerOrder('paypal', 'sdk', funding);
                      if (!created.orderId) {
                        throw new Error('PayPal did not return an order ID.');
                      }
                      return created;
                    }}
                    onFallbackRedirect={handlePayPalRedirectFallback}
                    onVerified={({ fundingSource, cardBrand }) => {
                      const via =
                        fundingSource === 'card'
                          ? ` via ${cardBrand ? `${cardBrand} ` : ''}card`
                          : ' via PayPal';
                      onSuccess(`Payment verified${via}! "${itemTitle}" is now active.`);
                      onClose();
                    }}
                    onError={(msg) => setError(msg)}
                  />
                </div>
              ) : (
                <form onSubmit={handlePaynowSubmit} className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>Verified server-side before activating access. No card data is stored here.</span>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className={`w-full min-h-[46px] rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${primaryBtn}`}
                  >
                    {submitting ? 'Processing...' : `Pay $${amountUsd} USD via Paynow Zimbabwe`}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
