import React, { useState } from 'react';
import { CheckCircle2, Globe, Lock, Smartphone, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { PaymentCapabilities } from '../types';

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
  capabilities?: PaymentCapabilities;
  paymentInstructions: string;
  accent?: 'emerald' | 'burgundy';
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function PaymentCheckoutModal({
  isOpen,
  featureType,
  targetId,
  planOrPackageId,
  itemTitle,
  amountUsd,
  subtitle,
  capabilities,
  onClose,
  onSuccess,
}: PaymentCheckoutModalProps) {
  const { authHeaders } = useAuth();

  const [gateway, setGateway] = useState<'paynow' | 'paypal'>(
    capabilities?.paynowConfigured
      ? 'paynow'
      : capabilities?.paypalConfigured
        ? 'paypal'
        : 'paynow'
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

  const handleInitiate = async (e: React.FormEvent) => {
    e.preventDefault();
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
          targetId,
          planOrPackageId,
          gateway,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not initiate payment.');
        return;
      }

      setPendingTx({
        id: data.transaction.id,
        merchantReference: data.transaction.merchantReference,
        checkoutUrl: data.checkoutUrl || null,
        gateway,
      });

      if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
      }
    } catch {
      setError('Network error initiating checkout.');
    } finally {
      setSubmitting(false);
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

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200"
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

        <div className="overflow-y-auto p-5 space-y-4">
          <div className="p-3.5 rounded-xl border bg-[#EAF3FF]/60 border-[#CFE2FF] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#14213D] truncate">{itemTitle}</p>
              {subtitle && <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>}
            </div>
            <span className="text-lg font-extrabold tabular-nums shrink-0 text-[#1455B8]">
              ${amountUsd} USD
            </span>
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
            <form onSubmit={handleInitiate} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Choose Payment Method
                </label>

                <button
                  type="button"
                  onClick={() => setGateway('paynow')}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    gateway === 'paynow'
                      ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                      : 'border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Smartphone className="w-5 h-5 text-[#14213D] shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-[#14213D]">Paynow Zimbabwe</p>
                      <p className="text-xs text-[#64748B]">
                        Mobile money &amp; cards via Paynow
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

                <button
                  type="button"
                  onClick={() => setGateway('paypal')}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    gateway === 'paypal'
                      ? 'border-[#1877F2] bg-[#EAF3FF]/70 ring-1 ring-[#1877F2]'
                      : 'border-[#E5EAF1] hover:bg-[#F7F9FC]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Globe className="w-5 h-5 text-[#14213D] shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-[#14213D]">PayPal (USD)</p>
                      <p className="text-xs text-[#64748B]">
                        International PayPal account or debit/credit card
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
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Verified server-side before activating access. No card data is stored here.</span>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className={`w-full min-h-[46px] rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${primaryBtn}`}
              >
                {submitting
                  ? 'Processing...'
                  : `Pay $${amountUsd} USD via ${gateway === 'paynow' ? 'Paynow' : 'PayPal'}`}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
