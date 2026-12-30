import crypto from 'node:crypto';
import { and, eq, gte, inArray, notInArray, or, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  datingBlocks,
  datingPackages,
  datingProfiles,
  datingSelections,
  datingSubscriptions,
  houses,
  jobs,
  marketItems,
  paymentTransactions,
  socialPosts,
  sponsorshipPayments,
  sponsorshipPlans,
  users,
  walletTopups,
  walletTransactions,
} from '../src/db/schema.ts';
import { sanitizeSelectedProfileIds } from '../src/utils/datingCart.ts';
import { normalizeDatingGender, oppositeGenderOf } from './datingAccess.ts';
import { logAudit, notifyUser } from './repository.ts';
import {
  deriveLegacyVerificationStatus,
  isUserAccountApproved,
  isUserBlueVerified,
  recordVerificationHistory,
  resolveAccountApprovalStatus,
  type VerificationMethod,
} from './verificationService.ts';

export type PaymentGateway = 'paynow' | 'paypal' | 'manual' | 'wallet';
export type PaymentFeatureType =
  | 'dating_package'
  | 'sponsored_job'
  | 'sponsored_market'
  | 'sponsored_house'
  | 'sponsored_social'
  | 'wallet_topup'
  | 'blue_verification';

export type PayPalMode = 'live';

export function resolvePayPalMode(_override?: string): PayPalMode {
  return 'live';
}

export function getPayPalCredentials(_modeOverride?: PayPalMode): {
  mode: PayPalMode;
  apiBase: string;
  clientId: string;
  clientSecret: string;
  webhookId: string;
  configured: boolean;
} {
  const mode: PayPalMode = 'live';

  const clientId = (process.env.PAYPAL_LIVE_CLIENT_ID ?? process.env.PAYPAL_CLIENT_ID ?? '').trim();
  const clientSecret = (process.env.PAYPAL_LIVE_CLIENT_SECRET ?? process.env.PAYPAL_CLIENT_SECRET ?? '').trim();
  const webhookId = (process.env.PAYPAL_LIVE_WEBHOOK_ID ?? process.env.PAYPAL_WEBHOOK_ID ?? '').trim();
  const apiBase = 'https://api-m.paypal.com';

  return {
    mode,
    apiBase,
    clientId,
    clientSecret,
    webhookId,
    configured: Boolean(clientId && clientSecret),
  };
}

export function getGatewayCapabilities() {
  const paynowConfigured = Boolean(
    (process.env.PAYNOW_INTEGRATION_ID ?? '').trim() &&
      (process.env.PAYNOW_INTEGRATION_KEY ?? '').trim()
  );
  const livePayPal = getPayPalCredentials('live');

  return {
    paynowConfigured,
    paypalConfigured: livePayPal.configured,
    paypalMode: livePayPal.mode,
    paypalClientId: livePayPal.configured ? livePayPal.clientId : null,
    paypalWebhookConfigured: Boolean(livePayPal.webhookId),
    paypalLiveConfigured: livePayPal.configured,
    manualEnabled: true,
    walletEnabled: true,
  };
}

function getAppBaseUrl(reqOrigin?: string): string {
  const configured = (process.env.APP_URL ?? '').trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  if (reqOrigin && /^https?:\/\//i.test(reqOrigin)) {
    return reqOrigin.replace(/\/+$/, '');
  }
  const fallbackRaw =
    process.env.APP_PORT ?? (process.env.NODE_ENV === 'production' ? process.env.PORT : undefined);
  const fallbackPort = Number(fallbackRaw);
  const port =
    Number.isInteger(fallbackPort) && fallbackPort > 0 && fallbackPort <= 65535
      ? fallbackPort
      : 3000;
  return `http://localhost:${port}`;
}

// ============================================================================
// Paynow Zimbabwe Helpers (Official SHA-512 URL-encoded Message Protocol)
// ============================================================================
export function generatePaynowHash(fieldsInOrder: Array<[string, string]>, integrationKey: string): string {
  const concatenated = fieldsInOrder.map(([, v]) => v).join('') + integrationKey;
  return crypto.createHash('sha512').update(concatenated, 'utf8').digest('hex').toUpperCase();
}

export function verifyPaynowResponseHash(rawBodyString: string, integrationKey: string): Record<string, string> | null {
  const params = new URLSearchParams(rawBodyString);
  const pairs: Array<[string, string]> = [];
  const obj: Record<string, string> = {};
  let receivedHash = '';

  for (const [k, v] of params.entries()) {
    const lowerKey = k.toLowerCase();
    obj[lowerKey] = v;
    if (lowerKey === 'hash') {
      receivedHash = v.trim().toUpperCase();
    } else {
      pairs.push([k, v]);
    }
  }

  if (!receivedHash) return null;
  const expected = generatePaynowHash(pairs, integrationKey);
  if (receivedHash.length !== expected.length) return null;

  try {
    const match = crypto.timingSafeEqual(Buffer.from(receivedHash), Buffer.from(expected));
    return match ? obj : null;
  } catch {
    return null;
  }
}

export async function initiatePaynowCheckout(params: {
  merchantReference: string;
  amountUsd: number;
  title: string;
  userEmail: string;
  baseUrl: string;
}): Promise<{ browserUrl: string; pollUrl: string; paynowRef?: string }> {
  const integrationId = (process.env.PAYNOW_INTEGRATION_ID ?? '').trim();
  const integrationKey = (process.env.PAYNOW_INTEGRATION_KEY ?? '').trim();

  if (!integrationId || !integrationKey) {
    throw new Error(
      'Paynow Zimbabwe is not configured on this server (missing PAYNOW_INTEGRATION_ID / PAYNOW_INTEGRATION_KEY).'
    );
  }

  const returnUrl = `${params.baseUrl}/?paymentGateway=paynow&paymentRef=${encodeURIComponent(params.merchantReference)}`;
  const resultUrl = `${params.baseUrl}/api/payments/paynow/webhook`;

  const fields: Array<[string, string]> = [
    ['id', integrationId],
    ['reference', params.merchantReference],
    ['amount', params.amountUsd.toFixed(2)],
    ['additionalinfo', params.title.slice(0, 100)],
    ['returnurl', returnUrl],
    ['resulturl', resultUrl],
    ['authemail', params.userEmail],
    ['status', 'Message'],
  ];

  const hash = generatePaynowHash(fields, integrationKey);
  const body = new URLSearchParams([...fields, ['hash', hash]]).toString();

  const response = await fetch('https://www.paynow.co.zw/interface/initiatetransaction', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const text = await response.text();
  const parsed = verifyPaynowResponseHash(text, integrationKey);
  if (!parsed) {
    const raw = Object.fromEntries(new URLSearchParams(text).entries());
    throw new Error(raw.error || 'Paynow response hash verification failed.');
  }

  if ((parsed.status ?? '').toLowerCase() !== 'ok') {
    throw new Error(parsed.error || 'Paynow rejected payment initiation.');
  }

  const browserUrl = parsed.browserurl;
  const pollUrl = parsed.pollurl;
  if (!browserUrl || !pollUrl) {
    throw new Error('Paynow returned an incomplete checkout response.');
  }

  return {
    browserUrl,
    pollUrl,
    paynowRef: parsed.paynowreference,
  };
}

export async function pollPaynowStatus(pollUrl: string): Promise<Record<string, string>> {
  const integrationKey = (process.env.PAYNOW_INTEGRATION_KEY ?? '').trim();
  if (!integrationKey) {
    throw new Error('Paynow integration key is not configured.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(pollUrl);
  } catch {
    throw new Error('Invalid Paynow poll URL.');
  }

  if (
    parsedUrl.protocol !== 'https:' ||
    (parsedUrl.hostname !== 'www.paynow.co.zw' && parsedUrl.hostname !== 'paynow.co.zw')
  ) {
    throw new Error('Blocked non-Paynow poll URL.');
  }

  const response = await fetch(parsedUrl.toString(), { method: 'POST' });
  const text = await response.text();
  const verified = verifyPaynowResponseHash(text, integrationKey);
  if (!verified) {
    throw new Error('Paynow poll response hash verification failed.');
  }
  return verified;
}

// ============================================================================
// PayPal REST API v2 Helpers
// ============================================================================
function getPayPalApiBase(modeOverride?: PayPalMode): string {
  return getPayPalCredentials(modeOverride).apiBase;
}

export async function getPayPalAccessToken(modeOverride?: PayPalMode): Promise<string> {
  const creds = getPayPalCredentials(modeOverride);
  if (!creds.configured) {
    throw new Error(
      `PayPal (${creds.mode}) is not configured on this server (missing client ID / client secret).`
    );
  }

  const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
  const res = await fetch(`${creds.apiBase}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || `Could not authenticate with PayPal (${creds.mode}).`);
  }
  return data.access_token;
}

export async function testPayPalConnectivity(_mode?: PayPalMode): Promise<{
  mode: PayPalMode;
  configured: boolean;
  connected: boolean;
  webhookConfigured: boolean;
  apiBase: string;
  message: string;
}> {
  const creds = getPayPalCredentials('live');
  if (!creds.configured) {
    return {
      mode: 'live',
      configured: false,
      connected: false,
      webhookConfigured: Boolean(creds.webhookId),
      apiBase: creds.apiBase,
      message:
        'Live credentials are not set. Add PAYPAL_LIVE_CLIENT_ID and PAYPAL_LIVE_CLIENT_SECRET (or PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET).',
    };
  }
  try {
    await getPayPalAccessToken('live');
    return {
      mode: 'live',
      configured: true,
      connected: true,
      webhookConfigured: Boolean(creds.webhookId),
      apiBase: creds.apiBase,
      message: 'Connected to PayPal Live REST API successfully.',
    };
  } catch (err) {
    return {
      mode: 'live',
      configured: true,
      connected: false,
      webhookConfigured: Boolean(creds.webhookId),
      apiBase: creds.apiBase,
      message: err instanceof Error ? err.message : 'Failed to authenticate with PayPal Live.',
    };
  }
}

export async function createPayPalOrder(params: {
  merchantReference: string;
  amountUsd: number;
  description: string;
  baseUrl: string;
  channel?: 'sdk' | 'redirect';
  preferredFunding?: 'paypal' | 'card';
}): Promise<{ orderId: string; approveUrl: string | null }> {
  const accessToken = await getPayPalAccessToken();
  const channel = params.channel === 'sdk' ? 'sdk' : 'redirect';
  const returnUrl = `${params.baseUrl}/?paymentGateway=paypal&paymentRef=${encodeURIComponent(params.merchantReference)}`;
  const cancelUrl = `${params.baseUrl}/?paymentGateway=paypal&paymentCancel=1&paymentRef=${encodeURIComponent(params.merchantReference)}`;

  const experienceContext: Record<string, string> = {
    payment_method_preference: 'UNRESTRICTED',
    brand_name: 'BLUEYAD',
    locale: 'en-US',
    landing_page: 'GUEST_CHECKOUT',
    shipping_preference: 'NO_SHIPPING',
    user_action: 'PAY_NOW',
  };
  if (channel === 'redirect') {
    experienceContext.return_url = returnUrl;
    experienceContext.cancel_url = cancelUrl;
  }

  const orderBody: Record<string, unknown> = {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: params.merchantReference,
        custom_id: params.merchantReference,
        description: params.description.slice(0, 120),
        amount: {
          currency_code: 'USD',
          value: params.amountUsd.toFixed(2),
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: experienceContext,
      },
    },
  };

  // For SDK card funding, omit payment_source.paypal so PayPal can honor the card funding source cleanly.
  if (channel === 'sdk' && params.preferredFunding === 'card') {
    delete orderBody.payment_source;
    orderBody.application_context = {
      brand_name: 'BLUEYAD',
      locale: 'en-US',
      landing_page: 'GUEST_CHECKOUT',
      shipping_preference: 'NO_SHIPPING',
      user_action: 'PAY_NOW',
    };
  }

  const res = await fetch(`${getPayPalApiBase()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': params.merchantReference,
    },
    body: JSON.stringify(orderBody),
  });

  const data = (await res.json()) as {
    id?: string;
    links?: Array<{ rel?: string; href?: string }>;
    message?: string;
    details?: Array<{ description?: string; issue?: string }>;
  };
  if (!res.ok || !data.id) {
    const detailMsg = data.details?.[0]?.description || data.message;
    throw new Error(detailMsg || 'PayPal order creation failed.');
  }

  const approveUrl =
    data.links?.find((l) => l.rel === 'payer-action')?.href ||
    data.links?.find((l) => l.rel === 'approve')?.href ||
    null;

  if (channel === 'redirect' && !approveUrl) {
    throw new Error('PayPal did not return a checkout approval URL.');
  }
  return { orderId: data.id, approveUrl };
}

type PayPalOrderResponse = {
  status?: string;
  message?: string;
  details?: Array<{ issue?: string; description?: string }>;
  payment_source?: {
    card?: { last_digits?: string; brand?: string; type?: string };
    paypal?: { email_address?: string };
  };
  purchase_units?: Array<{
    reference_id?: string;
    custom_id?: string;
    payments?: {
      captures?: Array<{
        id?: string;
        status?: string;
        custom_id?: string;
        amount?: { value?: string; currency_code?: string };
      }>;
    };
  }>;
};

function verifyCapturedPayPalOrderData(
  data: PayPalOrderResponse,
  params: { expectedAmountUsd: number; expectedReference?: string }
): { captureId: string; paidAmountUsd: number; fundingSource: 'card' | 'paypal' | 'unknown'; cardBrand?: string } {
  if (data.status !== 'COMPLETED') {
    throw new Error(data.message || 'PayPal payment has not been completed.');
  }

  const unit = data.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (!capture || capture.status !== 'COMPLETED' || !capture.id) {
    throw new Error('PayPal capture record is missing or incomplete.');
  }

  if (params.expectedReference) {
    const returnedRef = capture.custom_id || unit?.custom_id || unit?.reference_id || '';
    if (returnedRef && returnedRef !== params.expectedReference) {
      throw new Error('PayPal order reference does not match this transaction.');
    }
  }

  const paidAmountUsd = Number(capture.amount?.value ?? 0);
  const currency = capture.amount?.currency_code ?? '';
  if (currency !== 'USD' || paidAmountUsd < params.expectedAmountUsd - 0.01) {
    throw new Error('Captured PayPal amount or currency does not match package price.');
  }

  const fundingSource: 'card' | 'paypal' | 'unknown' = data.payment_source?.card
    ? 'card'
    : data.payment_source?.paypal
      ? 'paypal'
      : 'unknown';

  return {
    captureId: capture.id,
    paidAmountUsd,
    fundingSource,
    cardBrand: data.payment_source?.card?.brand,
  };
}

export async function getPayPalOrderDetails(orderId: string): Promise<PayPalOrderResponse> {
  const accessToken = await getPayPalAccessToken();
  const res = await fetch(`${getPayPalApiBase()}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });
  const data = (await res.json()) as PayPalOrderResponse;
  if (!res.ok) {
    throw new Error(data.message || 'Could not retrieve PayPal order details.');
  }
  return data;
}

export async function captureAndVerifyPayPalOrder(params: {
  orderId: string;
  expectedAmountUsd: number;
  expectedReference?: string;
}): Promise<{
  captureId: string;
  paidAmountUsd: number;
  fundingSource: 'card' | 'paypal' | 'unknown';
  cardBrand?: string;
}> {
  const accessToken = await getPayPalAccessToken();
  const res = await fetch(
    `${getPayPalApiBase()}/v2/checkout/orders/${encodeURIComponent(params.orderId)}/capture`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'PayPal-Request-Id': `${params.expectedReference || params.orderId}-capture`,
      },
    }
  );

  const data = (await res.json()) as PayPalOrderResponse;

  // Idempotent retry safety: if PayPal says the order is already captured, re-fetch and verify server-side
  if (!res.ok) {
    const issue = data.details?.[0]?.issue ?? '';
    if (issue === 'ORDER_ALREADY_CAPTURED') {
      const existing = await getPayPalOrderDetails(params.orderId);
      return verifyCapturedPayPalOrderData(existing, params);
    }
    const detailMsg = data.details?.[0]?.description || data.message;
    throw new Error(detailMsg || 'PayPal payment has not been completed.');
  }

  return verifyCapturedPayPalOrderData(data, params);
}

export async function verifyPayPalWebhookSignature(params: {
  headers: Record<string, string | string[] | undefined>;
  rawBody: unknown;
}): Promise<boolean> {
  const creds = getPayPalCredentials();
  if (!creds.webhookId || !creds.configured) return false;

  const accessToken = await getPayPalAccessToken(creds.mode);
  const res = await fetch(`${creds.apiBase}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      auth_algo: params.headers['paypal-auth-algo'],
      cert_url: params.headers['paypal-cert-url'],
      transmission_id: params.headers['paypal-transmission-id'],
      transmission_sig: params.headers['paypal-transmission-sig'],
      transmission_time: params.headers['paypal-transmission-time'],
      webhook_id: creds.webhookId,
      webhook_event: params.rawBody,
    }),
  });

  if (!res.ok) return false;
  const data = (await res.json()) as { verification_status?: string };
  return data.verification_status === 'SUCCESS';
}

export async function executePayPalRefund(params: {
  captureId: string;
  amountUsd: number;
  note?: string;
}): Promise<{ refundId: string }> {
  const accessToken = await getPayPalAccessToken();
  const res = await fetch(
    `${getPayPalApiBase()}/v2/payments/captures/${encodeURIComponent(params.captureId)}/refund`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: {
          currency_code: 'USD',
          value: params.amountUsd.toFixed(2),
        },
        note_to_payer: (params.note || 'Refund processed by BLUEYAD').slice(0, 200),
      }),
    }
  );
  const data = (await res.json()) as { id?: string; status?: string; message?: string };
  if (!res.ok || !data.id) {
    throw new Error(data.message || 'PayPal refund failed.');
  }
  return { refundId: data.id };
}

// ============================================================================
// Central Idempotent Transaction Fulfillment & Refund Engine
// ============================================================================
async function recordCartSelectionsForSubscription(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    userId: number;
    subscriptionId: number;
    selectionLimit: number | null;
    isUnlimited: boolean;
    rawSelectedIds: unknown;
  }
): Promise<number> {
  const requestedIds = sanitizeSelectedProfileIds(params.rawSelectedIds, 50);
  if (requestedIds.length === 0) return 0;

  const [buyerUser] = await tx
    .select({ registeredGender: users.registeredGender })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);
  const [buyerProfile] = await tx
    .select({ gender: datingProfiles.gender })
    .from(datingProfiles)
    .where(eq(datingProfiles.userId, params.userId))
    .limit(1);

  const buyerGender =
    normalizeDatingGender(buyerUser?.registeredGender) ??
    normalizeDatingGender(buyerProfile?.gender);
  if (!buyerGender) return 0;
  const targetGender = oppositeGenderOf(buyerGender);

  const candidateRows = await tx
    .select()
    .from(datingProfiles)
    .where(
      and(
        inArray(datingProfiles.id, requestedIds),
        eq(datingProfiles.gender, targetGender),
        gte(datingProfiles.age, 18),
        eq(datingProfiles.approvalStatus, 'approved'),
        eq(datingProfiles.isVisible, true),
        eq(datingProfiles.isSuspended, false)
      )
    );

  const blockRows = await tx
    .select({
      blockerUserId: datingBlocks.blockerUserId,
      blockedProfileId: datingBlocks.blockedProfileId,
    })
    .from(datingBlocks)
    .where(
      or(
        eq(datingBlocks.blockerUserId, params.userId),
        eq(datingBlocks.blockedUserId, params.userId)
      )
    );
  const blockedProfileIds = new Set(blockRows.map((b) => b.blockedProfileId));
  const blockedByUserIds = new Set(blockRows.map((b) => b.blockerUserId));

  const byId = new Map<number, typeof datingProfiles.$inferSelect>();
  for (const row of candidateRows) {
    if (row.userId === params.userId) continue;
    if (blockedProfileIds.has(row.id) || blockedByUserIds.has(row.userId)) continue;
    byId.set(row.id, row);
  }

  let usedCount = 0;
  const maxAllowed =
    params.isUnlimited || params.selectionLimit === null ? requestedIds.length : params.selectionLimit;

  for (const pid of requestedIds) {
    if (usedCount >= maxAllowed) break;
    const target = byId.get(pid);
    if (!target) continue;

    const inserted = await tx
      .insert(datingSelections)
      .values({
        userId: params.userId,
        subscriptionId: params.subscriptionId,
        targetProfileId: target.id,
        targetUserId: target.userId,
      })
      .onConflictDoNothing()
      .returning({ id: datingSelections.id });

    if (inserted.length > 0) {
      usedCount += 1;
    }
  }

  if (usedCount > 0) {
    const shouldExhaust =
      !params.isUnlimited && params.selectionLimit !== null && usedCount >= params.selectionLimit;
    await tx
      .update(datingSubscriptions)
      .set({
        selectionsUsed: usedCount,
        ...(shouldExhaust ? { status: 'exhausted' } : {}),
      })
      .where(eq(datingSubscriptions.id, params.subscriptionId));
  }

  return usedCount;
}

export async function fulfillPaidTransaction(params: {
  transactionId: number;
  gatewayReference?: string | null;
  gatewayCaptureId?: string | null;
  adminId?: number | null;
  adminName?: string | null;
  adminNote?: string | null;
}) {
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, params.transactionId))
      .limit(1);

    if (!existing) {
      throw new Error('Payment transaction not found.');
    }

    // Idempotent guard: already paid -> return without double-activating
    if (existing.status === 'paid') {
      return { alreadyPaid: true, transaction: existing };
    }
    if (existing.status === 'refunded') {
      throw new Error('Refunded payment cannot be re-activated.');
    }

    const now = new Date();
    const [updatedTx] = await tx
      .update(paymentTransactions)
      .set({
        status: 'paid',
        gatewayReference: params.gatewayReference ?? existing.gatewayReference,
        gatewayCaptureId: params.gatewayCaptureId ?? existing.gatewayCaptureId,
        confirmedByAdminId: params.adminId ?? existing.confirmedByAdminId,
        adminNote: params.adminNote ?? existing.adminNote,
        paidAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(paymentTransactions.id, existing.id),
          notInArray(paymentTransactions.status, ['paid', 'refunded'])
        )
      )
      .returning();

    if (!updatedTx) {
      const [latest] = await tx
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.id, existing.id))
        .limit(1);
      if (latest?.status === 'refunded') {
        throw new Error('Refunded payment cannot be re-activated.');
      }
      return { alreadyPaid: true, transaction: latest ?? existing };
    }

    if (existing.featureType === 'dating_package') {
      const [pkg] = await tx
        .select()
        .from(datingPackages)
        .where(eq(datingPackages.id, existing.targetId))
        .limit(1);

      if (!pkg) {
        throw new Error('Dating package linked to payment no longer exists.');
      }

      // Mark any older active subscription superseded/expired only if user buys Unlimited or new pack;
      // actually keep old unused or close previous active so user always has one clean current subscription
      await tx
        .update(datingSubscriptions)
        .set({ status: 'expired' })
        .where(
          and(
            eq(datingSubscriptions.userId, existing.userId),
            eq(datingSubscriptions.status, 'active')
          )
        );

      const expiresAt =
        pkg.durationDays && pkg.durationDays > 0
          ? new Date(now.getTime() + 1000 * 60 * 60 * 24 * pkg.durationDays)
          : null;

      const [createdSub] = await tx
        .insert(datingSubscriptions)
        .values({
          userId: existing.userId,
          packageId: pkg.id,
          packageName: pkg.name,
          amountUsd: existing.amountUsd,
          selectionLimit: pkg.isUnlimited ? null : pkg.maxSelections,
          selectionsUsed: 0,
          isUnlimited: pkg.isUnlimited,
          status: 'active',
          paymentTransactionId: existing.id,
          startsAt: now,
          expiresAt,
        })
        .returning();

      if (createdSub) {
        const metaObj = (existing.metadataJson ?? {}) as Record<string, unknown>;
        const unlockedCount = await recordCartSelectionsForSubscription(tx, {
          userId: existing.userId,
          subscriptionId: createdSub.id,
          selectionLimit: createdSub.selectionLimit,
          isUnlimited: createdSub.isUnlimited,
          rawSelectedIds: metaObj.selectedProfileIds,
        });
        if (unlockedCount > 0) {
          await tx
            .update(paymentTransactions)
            .set({
              metadataJson: {
                ...metaObj,
                unlockedSelectionsCount: unlockedCount,
              },
            })
            .where(eq(paymentTransactions.id, existing.id));
        }
      }
    } else if (
      existing.featureType === 'sponsored_job' ||
      existing.featureType === 'sponsored_market' ||
      existing.featureType === 'sponsored_house' ||
      existing.featureType === 'sponsored_social'
    ) {
      const planId = existing.planOrPackageId ?? Number(existing.metadataJson?.planId || 0);
      const [plan] = planId
        ? await tx.select().from(sponsorshipPlans).where(eq(sponsorshipPlans.id, planId)).limit(1)
        : [];
      const durationDays =
        plan?.durationDays ?? Number(existing.metadataJson?.durationDays || 7);
      const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * durationDays);

      const listingType =
        existing.featureType === 'sponsored_job'
          ? 'job'
          : existing.featureType === 'sponsored_market'
            ? 'market'
            : existing.featureType === 'sponsored_social'
              ? 'social'
              : 'house';

      if (listingType === 'job') {
        await tx
          .update(jobs)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(jobs.id, existing.targetId));
      } else if (listingType === 'market') {
        await tx
          .update(marketItems)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(marketItems.id, existing.targetId));
      } else if (listingType === 'social') {
        await tx
          .update(socialPosts)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(socialPosts.id, existing.targetId));
      } else {
        await tx
          .update(houses)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(houses.id, existing.targetId));
      }

      // Sync or insert sponsorship_payments record for complete compatibility
      const legacyPaymentId = Number(existing.metadataJson?.legacySponsorshipPaymentId || 0);
      if (legacyPaymentId > 0) {
        await tx
          .update(sponsorshipPayments)
          .set({
            status: 'confirmed',
            startsAt: now,
            expiresAt,
            confirmedByAdminId: params.adminId ?? null,
            adminNote: params.adminNote ?? null,
          })
          .where(eq(sponsorshipPayments.id, legacyPaymentId));
      } else {
        await tx.insert(sponsorshipPayments).values({
          userId: existing.userId,
          listingType,
          listingId: existing.targetId,
          listingTitle: existing.targetTitle,
          planId: plan?.id ?? null,
          durationDays,
          amountUsd: existing.amountUsd,
          paymentMethod: existing.gateway,
          paymentReference: params.gatewayReference ?? existing.merchantReference,
          status: 'confirmed',
          startsAt: now,
          expiresAt,
          confirmedByAdminId: params.adminId ?? null,
        });
      }
    } else if (existing.featureType === 'wallet_topup') {
      // Guard against race where admin manually approved/rejected the linked wallet top-up simultaneously
      const [lockedTopup] = await tx
        .update(walletTopups)
        .set({
          status: 'approved',
          reviewedByAdminId: params.adminId ?? null,
          adminNote: params.adminNote ?? `Verified via ${existing.gateway.toUpperCase()}`,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(and(eq(walletTopups.paymentTransactionId, existing.id), eq(walletTopups.status, 'pending')))
        .returning();

      if (!lockedTopup) {
        return { alreadyPaid: true, transaction: updatedTx };
      }

      const [creditedUser] = await tx
        .update(users)
        .set({
          walletBalanceUsd: sql`ROUND((${users.walletBalanceUsd} + ${existing.amountUsd})::numeric, 2)::double precision`,
          updatedAt: now,
        })
        .where(eq(users.id, existing.userId))
        .returning();

      if (!creditedUser) {
        throw new Error('User account linked to wallet top-up no longer exists.');
      }

      await tx.insert(walletTransactions).values({
        userId: existing.userId,
        adminId: params.adminId ?? null,
        actorName: params.adminName || `${existing.gateway.toUpperCase()} Gateway`,
        type: 'credit',
        amountUsd: existing.amountUsd,
        balanceAfterUsd: creditedUser.walletBalanceUsd,
        reference: existing.merchantReference,
        note: `Wallet top-up via ${existing.gateway.toUpperCase()}`,
      });
    } else if (existing.featureType === 'blue_verification') {
      const [targetUser] = await tx
        .select()
        .from(users)
        .where(eq(users.id, existing.userId))
        .limit(1);

      if (!targetUser) {
        throw new Error('User account linked to verification payment no longer exists.');
      }

      const approvalStatus = resolveAccountApprovalStatus(targetUser);
      // FINAL BUSINESS RULE: Payment NEVER bypasses account approval!
      if (!isUserAccountApproved(targetUser)) {
        await tx
          .update(paymentTransactions)
          .set({
            adminNote: `Payment received while account is "${approvalStatus}". Blue badge withheld until account is approved.`,
            updatedAt: now,
          })
          .where(eq(paymentTransactions.id, existing.id));
        return {
          alreadyPaid: false,
          badgeWithheldReason: `Account is currently "${approvalStatus}" — badge withheld until account approval.`,
          transaction: updatedTx,
        };
      }

      if (isUserBlueVerified(targetUser)) {
        // Prevent duplicate badge grants
        await tx
          .update(paymentTransactions)
          .set({
            adminNote: params.adminNote ?? 'Account was already blue verified when payment settled.',
            updatedAt: now,
          })
          .where(eq(paymentTransactions.id, existing.id));
        return { alreadyPaid: false, alreadyVerified: true, transaction: updatedTx };
      }

      await tx
        .update(users)
        .set({
          verificationBadgeStatus: 'paid',
          isBlueVerified: true,
          verificationMethod: 'paid',
          verifiedAt: now,
          verifiedByAdminId: params.adminId ?? null,
          verificationRevokedAt: null,
          verificationRevokedReason: null,
          verificationNote: `Verified via ${existing.gateway.toUpperCase()} payment (${existing.merchantReference})`,
          verificationStatus: deriveLegacyVerificationStatus({
            accountApprovalStatus: approvalStatus,
            badgeStatus: 'paid',
            isBlueVerified: true,
          }),
          updatedAt: now,
        })
        .where(eq(users.id, existing.userId));
    }

    return { alreadyPaid: false, transaction: updatedTx };
  });

  if (!result.alreadyPaid) {
    const txRow = result.transaction;
    if (txRow.featureType === 'blue_verification') {
      const withheld = 'badgeWithheldReason' in result ? result.badgeWithheldReason : null;
      const alreadyVerif = 'alreadyVerified' in result ? result.alreadyVerified : false;

      if (!withheld && !alreadyVerif) {
        await recordVerificationHistory({
          userId: txRow.userId,
          eventType: 'paid_verified',
          previousAccountStatus: 'approved',
          newAccountStatus: 'approved',
          newBadgeStatus: 'paid',
          method: 'paid',
          reason: `Confirmed ${txRow.gateway.toUpperCase()} payment $${txRow.amountUsd.toFixed(2)} (${txRow.merchantReference})`,
          paymentTransactionId: txRow.id,
          actorType: params.adminId ? 'admin' : 'system',
          actorId: params.adminId ? String(params.adminId) : null,
          actorName: params.adminName || `${txRow.gateway.toUpperCase()} Gateway`,
        });
      }

      await notifyUser({
        userId: txRow.userId,
        title: withheld
          ? 'Payment Received — Awaiting Account Approval'
          : 'Blue Verified Badge Activated',
        message: withheld
          ? `Your $${txRow.amountUsd.toFixed(2)} payment (${txRow.merchantReference}) was received, but your blue badge will only activate after your account is approved by an administrator.`
          : 'Your account is verified. Your blue badge is now active.',
        category: 'verification',
      });
    } else {
      await notifyUser({
        userId: txRow.userId,
        title:
          txRow.featureType === 'dating_package'
            ? 'Dating Package Activated'
            : txRow.featureType === 'wallet_topup'
              ? 'Wallet Credited'
              : 'Sponsorship Payment Confirmed',
        message:
          txRow.featureType === 'dating_package'
            ? `Your $${txRow.amountUsd.toFixed(2)} payment for "${txRow.targetTitle}" is confirmed. You can now choose singles on the Singles tab.`
            : txRow.featureType === 'wallet_topup'
              ? `$${txRow.amountUsd.toFixed(2)} USD from your ${txRow.gateway.toUpperCase()} top-up (${txRow.merchantReference}) has been credited to your BLUEYAD Wallet.`
              : `Your $${txRow.amountUsd.toFixed(2)} payment for "${txRow.targetTitle}" is confirmed and sponsorship is now active.`,
        category:
          txRow.featureType === 'dating_package'
            ? 'dating'
            : txRow.featureType === 'wallet_topup'
              ? 'wallet'
              : 'payment',
      });
    }

    await logAudit({
      actorType: params.adminId ? 'admin' : 'system',
      actorId: params.adminId ? String(params.adminId) : null,
      actorName: params.adminName || 'Payment Gateway',
      action: 'central_payment_fulfilled',
      targetType: txRow.featureType,
      targetId: String(txRow.id),
      summary: `${params.adminName || txRow.gateway.toUpperCase()} verified & activated $${txRow.amountUsd} (${txRow.featureType}) ref ${txRow.merchantReference}`,
    });
  }

  return result;
}

export async function markCentralTransactionFailed(params: {
  transactionId: number;
  reason: string;
  gatewayReference?: string | null;
}) {
  const now = new Date();
  const [updated] = await db
    .update(paymentTransactions)
    .set({
      status: 'failed',
      adminNote: params.reason,
      ...(params.gatewayReference ? { gatewayReference: params.gatewayReference } : {}),
      updatedAt: now,
    })
    .where(and(eq(paymentTransactions.id, params.transactionId), eq(paymentTransactions.status, 'pending')))
    .returning();

  if (!updated) return null;

  if (updated.featureType === 'wallet_topup') {
    await db
      .update(walletTopups)
      .set({
        status: 'failed',
        adminNote: params.reason,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(and(eq(walletTopups.paymentTransactionId, updated.id), eq(walletTopups.status, 'pending')));
  }

  await notifyUser({
    userId: updated.userId,
    title: 'Payment Failed',
    message: `Your $${updated.amountUsd.toFixed(2)} payment (${updated.merchantReference}) did not complete: ${params.reason}`,
    category: 'payment',
  });

  return updated;
}

export async function payWithUserWallet(params: {
  userId: number;
  featureType: PaymentFeatureType;
  targetId: number;
  targetTitle: string;
  planOrPackageId: number | null;
  amountUsd: number;
  metadata: Record<string, unknown>;
  merchantReference: string;
}) {
  const cleanAmount = Math.round(Number(params.amountUsd) * 100) / 100;
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('Invalid payment amount.');
  }

  const txResult = await db.transaction(async (tx) => {
    const now = new Date();
    const [updatedUser] = await tx
      .update(users)
      .set({
        walletBalanceUsd: sql`GREATEST(0, ROUND((${users.walletBalanceUsd} - ${cleanAmount})::numeric, 2))::double precision`,
        updatedAt: now,
      })
      .where(and(eq(users.id, params.userId), gte(users.walletBalanceUsd, cleanAmount - 0.0001)))
      .returning();

    if (!updatedUser) {
      throw new Error('Insufficient wallet balance. Ask an administrator to add funds or use another payment method.');
    }

    const [createdTx] = await tx
      .insert(paymentTransactions)
      .values({
        userId: params.userId,
        featureType: params.featureType,
        targetId: params.targetId,
        targetTitle: params.targetTitle,
        planOrPackageId: params.planOrPackageId,
        gateway: 'wallet',
        amountUsd: cleanAmount,
        currency: 'USD',
        status: 'paid',
        merchantReference: params.merchantReference,
        gatewayReference: params.merchantReference,
        metadataJson: params.metadata,
        adminNote: 'Paid instantly from user USD wallet',
        paidAt: now,
      })
      .returning();

    await tx.insert(walletTransactions).values({
      userId: params.userId,
      adminId: null,
      actorName: updatedUser.fullName,
      type: 'debit',
      amountUsd: cleanAmount,
      balanceAfterUsd: updatedUser.walletBalanceUsd,
      reference: params.merchantReference,
      note: `Paid for ${params.targetTitle}`,
    });

    if (params.featureType === 'dating_package') {
      const [pkg] = await tx
        .select()
        .from(datingPackages)
        .where(eq(datingPackages.id, params.targetId))
        .limit(1);

      if (!pkg) {
        throw new Error('Dating package no longer exists.');
      }

      await tx
        .update(datingSubscriptions)
        .set({ status: 'expired' })
        .where(
          and(
            eq(datingSubscriptions.userId, params.userId),
            eq(datingSubscriptions.status, 'active')
          )
        );

      const expiresAt =
        pkg.durationDays && pkg.durationDays > 0
          ? new Date(now.getTime() + 1000 * 60 * 60 * 24 * pkg.durationDays)
          : null;

      const [createdSub] = await tx
        .insert(datingSubscriptions)
        .values({
          userId: params.userId,
          packageId: pkg.id,
          packageName: pkg.name,
          amountUsd: cleanAmount,
          selectionLimit: pkg.isUnlimited ? null : pkg.maxSelections,
          selectionsUsed: 0,
          isUnlimited: pkg.isUnlimited,
          status: 'active',
          paymentTransactionId: createdTx.id,
          startsAt: now,
          expiresAt,
        })
        .returning();

      if (createdSub) {
        await recordCartSelectionsForSubscription(tx, {
          userId: params.userId,
          subscriptionId: createdSub.id,
          selectionLimit: createdSub.selectionLimit,
          isUnlimited: createdSub.isUnlimited,
          rawSelectedIds: params.metadata?.selectedProfileIds,
        });
      }
    } else if (params.featureType === 'blue_verification') {
      if (!isUserAccountApproved(updatedUser)) {
        throw new Error('Your account must be approved by an administrator before purchasing a blue verified badge.');
      }
      if (isUserBlueVerified(updatedUser)) {
        throw new Error('Your account already has an active blue verified badge.');
      }
      await tx
        .update(users)
        .set({
          verificationBadgeStatus: 'paid',
          isBlueVerified: true,
          verificationMethod: 'paid',
          verifiedAt: now,
          verificationRevokedAt: null,
          verificationRevokedReason: null,
          verificationNote: `Paid verification via BLUEYAD Wallet (${params.merchantReference})`,
          verificationStatus: 'verified',
          updatedAt: now,
        })
        .where(eq(users.id, params.userId));
    } else {
      const planId = params.planOrPackageId ?? Number(params.metadata?.planId || 0);
      const [plan] = planId
        ? await tx.select().from(sponsorshipPlans).where(eq(sponsorshipPlans.id, planId)).limit(1)
        : [];
      const durationDays = plan?.durationDays ?? Number(params.metadata?.durationDays || 7);
      const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * durationDays);

      const listingType =
        params.featureType === 'sponsored_job'
          ? 'job'
          : params.featureType === 'sponsored_market'
            ? 'market'
            : params.featureType === 'sponsored_social'
              ? 'social'
              : 'house';

      if (listingType === 'job') {
        await tx
          .update(jobs)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(jobs.id, params.targetId));
      } else if (listingType === 'market') {
        await tx
          .update(marketItems)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(marketItems.id, params.targetId));
      } else if (listingType === 'social') {
        await tx
          .update(socialPosts)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(socialPosts.id, params.targetId));
      } else {
        await tx
          .update(houses)
          .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: now })
          .where(eq(houses.id, params.targetId));
      }

      await tx.insert(sponsorshipPayments).values({
        userId: params.userId,
        listingType,
        listingId: params.targetId,
        listingTitle: params.targetTitle,
        planId: plan?.id ?? null,
        durationDays,
        amountUsd: cleanAmount,
        paymentMethod: 'wallet',
        paymentReference: params.merchantReference,
        status: 'confirmed',
        startsAt: now,
        expiresAt,
        adminNote: 'Paid from user wallet',
      });
    }

    return { transaction: createdTx, updatedUser };
  });

  if (params.featureType === 'blue_verification') {
    await recordVerificationHistory({
      userId: params.userId,
      eventType: 'paid_verified',
      previousAccountStatus: 'approved',
      newAccountStatus: 'approved',
      previousBadgeStatus: txResult.updatedUser.verificationBadgeStatus,
      newBadgeStatus: 'paid',
      method: 'paid',
      reason: `Paid $${cleanAmount.toFixed(2)} USD via Wallet (${params.merchantReference})`,
      paymentTransactionId: txResult.transaction.id,
      actorType: 'user',
      actorId: String(params.userId),
      actorName: txResult.updatedUser.fullName,
    });
  }

  await notifyUser({
    userId: params.userId,
    title:
      params.featureType === 'dating_package'
        ? 'Dating Package Activated (Wallet)'
        : params.featureType === 'blue_verification'
          ? 'Blue Verified Badge Activated'
          : 'Sponsorship Activated (Wallet)',
    message:
      params.featureType === 'blue_verification'
        ? `Your account is verified. Your blue badge is now active. $${cleanAmount.toFixed(2)} USD was deducted from your wallet (${params.merchantReference}).`
        : `$${cleanAmount.toFixed(2)} USD was deducted from your wallet for "${params.targetTitle}". New balance: $${txResult.updatedUser.walletBalanceUsd.toFixed(2)} USD.`,
    category:
      params.featureType === 'dating_package'
        ? 'dating'
        : params.featureType === 'blue_verification'
          ? 'verification'
          : 'payment',
  });

  await logAudit({
    actorType: 'user',
    actorId: String(params.userId),
    actorName: txResult.updatedUser.fullName,
    action: 'wallet_payment_completed',
    targetType: params.featureType,
    targetId: String(txResult.transaction.id),
    summary: `${txResult.updatedUser.fullName} paid $${cleanAmount.toFixed(2)} via Wallet (${params.merchantReference}) for "${params.targetTitle}"`,
  });

  return {
    transaction: txResult.transaction,
    walletBalanceUsd: txResult.updatedUser.walletBalanceUsd,
  };
}

export async function refundCentralTransaction(params: {
  transactionId: number;
  adminId: number;
  adminName: string;
  reason: string;
}) {
  const [txRow] = await db
    .select()
    .from(paymentTransactions)
    .where(eq(paymentTransactions.id, params.transactionId))
    .limit(1);

  if (!txRow) {
    throw new Error('Transaction not found.');
  }
  if (txRow.status !== 'paid') {
    throw new Error(`Only paid transactions can be refunded (current status: ${txRow.status}).`);
  }

  const now = new Date();
  // Atomically claim the transaction as 'refunded' before issuing external PayPal refund to prevent double-refund races
  const [claimed] = await db
    .update(paymentTransactions)
    .set({
      status: 'refunded',
      refundedAmountUsd: txRow.amountUsd,
      refundReason: params.reason,
      confirmedByAdminId: params.adminId,
      refundedAt: now,
      updatedAt: now,
    })
    .where(and(eq(paymentTransactions.id, txRow.id), eq(paymentTransactions.status, 'paid')))
    .returning();

  if (!claimed) {
    throw new Error('This transaction was already refunded or is no longer eligible for refund.');
  }

  let gatewayRefundNote = '';
  if (txRow.gateway === 'paypal' && txRow.gatewayCaptureId) {
    try {
      const refund = await executePayPalRefund({
        captureId: txRow.gatewayCaptureId,
        amountUsd: txRow.amountUsd,
        note: params.reason,
      });
      gatewayRefundNote = `PayPal Refund ID: ${refund.refundId}`;
    } catch (refundErr) {
      // Revert claim so admin can retry if PayPal rejected the refund
      await db
        .update(paymentTransactions)
        .set({
          status: 'paid',
          refundedAmountUsd: null,
          refundReason: null,
          refundedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(paymentTransactions.id, txRow.id));
      throw refundErr;
    }
  }

  const [updated] = await db.transaction(async (tx) => {
    const resRows = gatewayRefundNote
      ? await tx
          .update(paymentTransactions)
          .set({
            refundReason: `${params.reason} (${gatewayRefundNote})`,
            updatedAt: new Date(),
          })
          .where(eq(paymentTransactions.id, txRow.id))
          .returning()
      : [claimed];

    if (txRow.featureType === 'dating_package') {
      await tx
        .update(datingSubscriptions)
        .set({ status: 'refunded' })
        .where(eq(datingSubscriptions.paymentTransactionId, txRow.id));
    } else if (txRow.featureType === 'sponsored_job') {
      await tx
        .update(jobs)
        .set({ isSponsored: false, sponsoredUntil: null, updatedAt: now })
        .where(eq(jobs.id, txRow.targetId));
    } else if (txRow.featureType === 'sponsored_market') {
      await tx
        .update(marketItems)
        .set({ isSponsored: false, sponsoredUntil: null, updatedAt: now })
        .where(eq(marketItems.id, txRow.targetId));
    } else if (txRow.featureType === 'sponsored_house') {
      await tx
        .update(houses)
        .set({ isSponsored: false, sponsoredUntil: null, updatedAt: now })
        .where(eq(houses.id, txRow.targetId));
    } else if (txRow.featureType === 'sponsored_social') {
      await tx
        .update(socialPosts)
        .set({ isSponsored: false, sponsoredUntil: null, updatedAt: now })
        .where(eq(socialPosts.id, txRow.targetId));
    } else if (txRow.featureType === 'blue_verification') {
      await tx
        .update(users)
        .set({
          verificationBadgeStatus: 'not_verified',
          isBlueVerified: false,
          verificationStatus: 'unverified',
          verificationRevokedAt: now,
          verificationRevokedReason: `Payment refunded: ${params.reason}`,
          updatedAt: now,
        })
        .where(and(eq(users.id, txRow.userId), eq(users.verificationMethod, 'paid')));
    }

    if (txRow.gateway === 'wallet') {
      const [creditedUser] = await tx
        .update(users)
        .set({
          walletBalanceUsd: sql`ROUND((${users.walletBalanceUsd} + ${txRow.amountUsd})::numeric, 2)::double precision`,
          updatedAt: now,
        })
        .where(eq(users.id, txRow.userId))
        .returning();

      if (creditedUser) {
        await tx.insert(walletTransactions).values({
          userId: txRow.userId,
          adminId: params.adminId,
          actorName: params.adminName,
          type: 'refund',
          amountUsd: txRow.amountUsd,
          balanceAfterUsd: creditedUser.walletBalanceUsd,
          reference: txRow.merchantReference,
          note: `Refund for ${txRow.targetTitle}: ${params.reason}`,
        });
      }
    }

    return resRows;
  });

  if (txRow.featureType === 'blue_verification') {
    await recordVerificationHistory({
      userId: txRow.userId,
      eventType: 'badge_revoked',
      previousBadgeStatus: 'paid',
      newBadgeStatus: 'not_verified',
      method: 'paid' as VerificationMethod,
      reason: `Payment refunded: ${params.reason}`,
      paymentTransactionId: txRow.id,
      actorType: 'admin',
      actorId: String(params.adminId),
      actorName: params.adminName,
    });
  }

  await notifyUser({
    userId: txRow.userId,
    title: 'Payment Refunded',
    message: `Your $${txRow.amountUsd} payment for "${txRow.targetTitle}" (${txRow.merchantReference}) has been refunded. Reason: ${params.reason}`,
    category: 'payment',
  });

  await logAudit({
    actorType: 'admin',
    actorId: String(params.adminId),
    actorName: params.adminName,
    action: 'payment_refunded',
    targetType: txRow.featureType,
    targetId: String(txRow.id),
    summary: `${params.adminName} refunded $${txRow.amountUsd} (${txRow.gateway}) for ${txRow.merchantReference}: ${params.reason}`,
  });

  return updated;
}

export function resolveBaseUrlFromRequest(originHeader?: string, hostHeader?: string, protocol?: string): string {
  if (originHeader) return getAppBaseUrl(originHeader);
  if (hostHeader) return getAppBaseUrl(`${protocol || 'https'}://${hostHeader}`);
  return getAppBaseUrl();
}
