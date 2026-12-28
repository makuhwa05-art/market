import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CreditCard, Globe, Loader2, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { PaymentCapabilities } from '../types';

declare global {
  interface Window {
    paypal?: {
      FUNDING: {
        PAYPAL: string;
        CARD: string;
      };
      Buttons: (options: {
        fundingSource?: string;
        style?: {
          layout?: 'vertical' | 'horizontal';
          color?: 'gold' | 'blue' | 'silver' | 'white' | 'black';
          shape?: 'rect' | 'pill';
          label?: 'paypal' | 'checkout' | 'buynow' | 'pay';
          height?: number;
          tagline?: boolean;
        };
        createOrder: () => Promise<string>;
        onApprove: (data: { orderID: string }) => Promise<void>;
        onCancel?: () => void;
        onError?: (err: unknown) => void;
      }) => {
        isEligible: () => boolean;
        render: (container: HTMLElement) => Promise<void>;
        close?: () => Promise<void> | void;
      };
    };
  }
}

interface PayPalSdkConfig {
  configured: boolean;
  mode: 'live';
  clientId: string | null;
  currency: string;
}

export interface CreatedPayPalOrderResult {
  orderId: string;
  transactionId?: number;
  merchantReference?: string;
  checkoutUrl?: string | null;
}

interface PayPalSmartCheckoutProps {
  capabilities?: PaymentCapabilities;
  amountUsd: number;
  preferredView?: 'paypal' | 'card' | 'both';
  alternativeLabel?: string;
  onSelectAlternative?: () => void;
  onCreateOrder: (funding: 'paypal' | 'card') => Promise<CreatedPayPalOrderResult>;
  onVerified: (info: {
    fundingSource?: string;
    cardBrand?: string;
    merchantReference?: string;
    transactionId?: number;
  }) => void;
  onFallbackRedirect?: (funding: 'paypal' | 'card') => Promise<void> | void;
  onError: (message: string) => void;
}

const SCRIPT_ID = 'blueyad-paypal-js-sdk';

function loadPayPalSdk(clientId: string, currency = 'USD'): Promise<void> {
  return new Promise((resolve, reject) => {
    const desiredSrc = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(
      clientId
    )}&currency=${encodeURIComponent(
      currency
    )}&intent=capture&components=buttons&enable-funding=card&disable-funding=paylater,venmo,credit`;

    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (existing.getAttribute('data-src') === desiredSrc && window.paypal?.Buttons) {
        resolve();
        return;
      }
      if (existing.getAttribute('data-src') === desiredSrc && existing.getAttribute('data-loading') === 'true') {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('PayPal checkout failed to load.')), {
          once: true,
        });
        return;
      }
      existing.remove();
      try {
        delete window.paypal;
      } catch {
        // ignore
      }
    }

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = desiredSrc;
    script.async = true;
    script.setAttribute('data-src', desiredSrc);
    script.setAttribute('data-loading', 'true');
    script.setAttribute('data-sdk-integration-source', 'button-factory');

    script.onload = () => {
      script.setAttribute('data-loading', 'false');
      if (window.paypal?.Buttons) {
        resolve();
      } else {
        reject(new Error('PayPal SDK loaded without checkout buttons.'));
      }
    };
    script.onerror = () => {
      script.setAttribute('data-loading', 'false');
      reject(new Error('Could not load PayPal checkout. Check your connection or use an alternative payment option.'));
    };

    document.head.appendChild(script);
  });
}

export function PayPalSmartCheckout({
  capabilities,
  amountUsd,
  preferredView = 'both',
  alternativeLabel = 'Pay via Paynow Zimbabwe',
  onSelectAlternative,
  onCreateOrder,
  onVerified,
  onFallbackRedirect,
  onError,
}: PayPalSmartCheckoutProps) {
  const { authHeaders } = useAuth();
  const paypalBtnRef = useRef<HTMLDivElement>(null);
  const cardBtnRef = useRef<HTMLDivElement>(null);
  const activeOrderRef = useRef<{
    transactionId?: number;
    merchantReference?: string;
    orderId?: string;
  }>({});

  const onCreateOrderRef = useRef(onCreateOrder);
  onCreateOrderRef.current = onCreateOrder;
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const authHeadersRef = useRef(authHeaders);
  authHeadersRef.current = authHeaders;

  const [config, setConfig] = useState<PayPalSdkConfig | null>(() => {
    if (capabilities?.paypalConfigured && capabilities.paypalClientId) {
      return {
        configured: true,
        mode: 'live',
        clientId: capabilities.paypalClientId,
        currency: 'USD',
      };
    }
    return null;
  });
  const [loadingConfig, setLoadingConfig] = useState(!config);
  const [sdkState, setSdkState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [sdkError, setSdkError] = useState('');
  const [cardEligible, setCardEligible] = useState<boolean | null>(null);
  const [paypalEligible, setPaypalEligible] = useState<boolean | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  // Sync from fresh backend capabilities if clientId wasn't passed in props
  useEffect(() => {
    if (capabilities?.paypalConfigured && capabilities.paypalClientId) {
      setConfig({
        configured: true,
        mode: 'live',
        clientId: capabilities.paypalClientId,
        currency: 'USD',
      });
      setLoadingConfig(false);
      return;
    }

    let cancelled = false;
    setLoadingConfig(true);
    fetch('/api/payments/paypal/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data && data.configured && data.clientId) {
          setConfig({
            configured: true,
            mode: 'live',
            clientId: data.clientId,
            currency: data.currency || 'USD',
          });
        } else {
          setConfig({
            configured: false,
            mode: 'live',
            clientId: null,
            currency: 'USD',
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfig({
            configured: false,
            mode: 'live',
            clientId: null,
            currency: 'USD',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingConfig(false);
      });

    return () => {
      cancelled = true;
    };
  }, [capabilities?.paypalConfigured, capabilities?.paypalClientId]);

  // Load PayPal JS SDK and render separate PayPal + Debit/Credit Card buttons
  useEffect(() => {
    if (!config?.configured || !config.clientId) return;

    let cancelled = false;
    const instances: Array<{ close?: () => Promise<void> | void }> = [];

    const verifyOnServer = async (orderID: string) => {
      setVerifying(true);
      try {
        const meta = activeOrderRef.current;
        const res = await fetch('/api/payments/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeadersRef.current(),
          },
          body: JSON.stringify({
            transactionId: meta.transactionId,
            merchantReference: meta.merchantReference,
            paypalOrderId: orderID,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.paid) {
          onErrorRef.current(
            data.error || 'PayPal payment could not be verified yet. Please check your transaction history.'
          );
          return;
        }
        onVerifiedRef.current({
          fundingSource: data.fundingSource,
          cardBrand: data.cardBrand,
          merchantReference: meta.merchantReference,
          transactionId: meta.transactionId,
        });
      } catch {
        onErrorRef.current('Network error verifying payment with server. Do not pay twice — check your history.');
      } finally {
        setVerifying(false);
      }
    };

    const mountButtons = async () => {
      setSdkState('loading');
      setSdkError('');
      try {
        await loadPayPalSdk(config.clientId!, config.currency);
        if (cancelled || !window.paypal?.Buttons) return;

        const paypal = window.paypal;

        // Render PayPal Account Button
        if (paypalBtnRef.current) {
          paypalBtnRef.current.innerHTML = '';
          const ppButton = paypal.Buttons({
            fundingSource: paypal.FUNDING.PAYPAL,
            style: {
              layout: 'vertical',
              color: 'gold',
              shape: 'rect',
              label: 'paypal',
              height: 46,
              tagline: false,
            },
            createOrder: async () => {
              const created = await onCreateOrderRef.current('paypal');
              activeOrderRef.current = {
                transactionId: created.transactionId,
                merchantReference: created.merchantReference,
                orderId: created.orderId,
              };
              return created.orderId;
            },
            onApprove: async (data) => {
              await verifyOnServer(data.orderID);
            },
            onCancel: () => {
              onErrorRef.current('PayPal checkout was cancelled. No charge was activated.');
            },
            onError: (err) => {
              console.error('PayPal account button error:', err);
              const msg =
                err instanceof Error
                  ? err.message
                  : 'PayPal checkout encountered an error. You can try again or choose another method.';
              onErrorRef.current(msg);
            },
          });

          const eligible = ppButton.isEligible();
          if (!cancelled) setPaypalEligible(eligible);
          if (eligible) {
            instances.push(ppButton);
            await ppButton.render(paypalBtnRef.current);
          }
        }

        // Render Guest Debit / Credit Card Button (Visa, Mastercard, etc. — no PayPal login required when eligible)
        if (cardBtnRef.current) {
          cardBtnRef.current.innerHTML = '';
          const cardButton = paypal.Buttons({
            fundingSource: paypal.FUNDING.CARD,
            style: {
              layout: 'vertical',
              color: 'black',
              shape: 'rect',
              height: 46,
              tagline: false,
            },
            createOrder: async () => {
              const created = await onCreateOrderRef.current('card');
              activeOrderRef.current = {
                transactionId: created.transactionId,
                merchantReference: created.merchantReference,
                orderId: created.orderId,
              };
              return created.orderId;
            },
            onApprove: async (data) => {
              await verifyOnServer(data.orderID);
            },
            onCancel: () => {
              onErrorRef.current('Card checkout was cancelled. No charge was activated.');
            },
            onError: (err) => {
              console.error('PayPal guest card button error:', err);
              const msg =
                err instanceof Error
                  ? err.message
                  : 'Card checkout could not complete. Try using a PayPal account or Paynow Zimbabwe.';
              onErrorRef.current(msg);
            },
          });

          const eligible = cardButton.isEligible();
          if (!cancelled) setCardEligible(eligible);
          if (eligible) {
            instances.push(cardButton);
            await cardButton.render(cardBtnRef.current);
          }
        }

        if (!cancelled) setSdkState('ready');
      } catch (err) {
        if (!cancelled) {
          setSdkState('error');
          setSdkError(
            err instanceof Error
              ? err.message
              : 'Could not load PayPal checkout buttons right now.'
          );
        }
      }
    };

    void mountButtons();

    return () => {
      cancelled = true;
      for (const inst of instances) {
        try {
          void inst.close?.();
        } catch {
          // ignore
        }
      }
    };
  }, [config?.configured, config?.clientId, config?.currency]);

  const handleRedirectFallback = async (funding: 'paypal' | 'card') => {
    if (!onFallbackRedirect || redirecting) return;
    setRedirecting(true);
    try {
      await onFallbackRedirect(funding);
    } finally {
      setRedirecting(false);
    }
  };

  if (loadingConfig) {
    return (
      <div className="p-4 rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-center gap-2 text-xs font-medium text-[#64748B]">
        <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
        Loading secure PayPal &amp; card options...
      </div>
    );
  }

  if (!config?.configured || !config.clientId) {
    return (
      <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 space-y-2.5 text-xs text-amber-950">
        <div className="flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">PayPal &amp; Card checkout is not configured yet</p>
            <p className="text-amber-900">
              An administrator needs to configure PayPal {config?.mode === 'live' ? 'Live' : 'Sandbox'} API credentials on the server before card or PayPal payments can run.
            </p>
          </div>
        </div>
        {onSelectAlternative && (
          <button
            type="button"
            onClick={onSelectAlternative}
            className="min-h-[40px] px-3.5 rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs font-semibold"
          >
            {alternativeLabel}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#14213D]">
          <CreditCard className="w-4 h-4 text-[#1877F2] shrink-0" />
          <span>Pay ${amountUsd.toFixed(2)} USD securely</span>
        </div>
        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-emerald-50 text-emerald-800 border border-emerald-200">
          Live Secure Checkout
        </span>
      </div>

      {verifying && (
        <div className="p-3 rounded-xl bg-[#EAF3FF] border border-[#CFE2FF] flex items-center gap-2 text-xs font-semibold text-[#1455B8]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          Verifying payment with server before activating access...
        </div>
      )}

      {sdkState === 'loading' && (
        <div className="p-4 rounded-xl border border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-center gap-2 text-xs text-[#64748B]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
          Loading PayPal &amp; Visa/Mastercard guest checkout...
        </div>
      )}

      {/* Card Button Section (first when preferredView === 'card') */}
      <div className={`space-y-3 ${preferredView === 'card' ? 'flex flex-col' : 'flex flex-col-reverse'}`}>
        {/* Guest Debit / Credit Card */}
        <div className={cardEligible === false ? 'hidden' : 'space-y-1.5'}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Debit / Credit Card (No PayPal account needed)
            </span>
            <span className="text-[10px] font-semibold text-slate-500">
              Visa · Mastercard · More
            </span>
          </div>
          <div ref={cardBtnRef} className="min-h-[46px] w-full" />
        </div>

        {/* PayPal Account */}
        <div className={paypalEligible === false ? 'hidden' : 'space-y-1.5'}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              PayPal Account
            </span>
            <span className="text-[10px] font-semibold text-slate-500">
              Pay with your PayPal balance or linked bank/card
            </span>
          </div>
          <div ref={paypalBtnRef} className="min-h-[46px] w-full" />
        </div>
      </div>

      {/* Clear fallback when PayPal does not offer guest Debit/Credit Card for this customer or transaction */}
      {sdkState === 'ready' && cardEligible === false && (
        <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 space-y-2 text-xs text-amber-950">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <p>
              Guest debit/credit card checkout is not offered by PayPal for this device, region, or transaction. You can still pay with a <strong>PayPal account</strong> above
              {onSelectAlternative ? (
                <> or use <strong>Paynow Zimbabwe</strong> below.</>
              ) : (
                '.'
              )}
            </p>
          </div>
          {onSelectAlternative && (
            <button
              type="button"
              onClick={onSelectAlternative}
              className="min-h-[38px] px-3 rounded-lg bg-[#14213D] hover:bg-[#1e3157] text-white text-xs font-semibold"
            >
              {alternativeLabel}
            </button>
          )}
        </div>
      )}

      {/* Fallback when SDK script is blocked or network fails */}
      {sdkState === 'error' && (
        <div className="p-3.5 rounded-xl border border-red-200 bg-red-50 space-y-2.5 text-xs text-red-900">
          <p className="font-semibold">{sdkError}</p>
          <div className="flex flex-wrap gap-2">
            {onFallbackRedirect && (
              <button
                type="button"
                disabled={redirecting}
                onClick={() => void handleRedirectFallback(preferredView === 'card' ? 'card' : 'paypal')}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Globe className="w-3.5 h-3.5" />
                {redirecting ? 'Opening...' : 'Open PayPal Checkout Page'}
              </button>
            )}
            {onSelectAlternative && (
              <button
                type="button"
                onClick={onSelectAlternative}
                className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold"
              >
                {alternativeLabel}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-start gap-2 text-[11px] text-slate-500 pt-0.5">
        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Card details are entered strictly inside PayPal&apos;s encrypted checkout and are never collected or stored on BLUEYAD servers. Subscriptions activate only after server confirmation.
        </span>
      </div>
    </div>
  );
}
