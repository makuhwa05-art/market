import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  idVerificationSubmissions,
  notificationDeliveryLogs,
  paymentTransactions,
  platformSettings,
  users,
  verificationHistory,
} from '../src/db/schema.ts';
import { dispatchExternalEmail, logAudit, notifyUser, type AdminPermission } from './repository.ts';
import { buildAccountApprovedEmail } from './emailTemplates.ts';
import { resolveBaseUrlFromRequest } from './payments.ts';
import { createRateLimiter, getClientIp } from './security.ts';

type DbUser = typeof users.$inferSelect;
type DbAdmin = { id: number; username: string; fullName: string; role: string; permissions: string[] };

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

interface AuthedAdminRequest extends express.Request {
  currentAdmin?: DbAdmin;
}

export type AccountApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type VerificationBadgeStatus =
  | 'not_verified'
  | 'pending'
  | 'id_submitted'
  | 'approved'
  | 'rejected'
  | 'paid';
export type VerificationMethod = 'id' | 'paid' | 'admin';

export const VALID_ACCOUNT_APPROVAL_STATUSES = new Set<AccountApprovalStatus>([
  'pending',
  'approved',
  'rejected',
  'suspended',
]);

export const VALID_BADGE_STATUSES = new Set<VerificationBadgeStatus>([
  'not_verified',
  'pending',
  'id_submitted',
  'approved',
  'rejected',
  'paid',
]);

const PRIVATE_ID_ROOT = path.resolve(process.cwd(), 'data', 'private-id-docs');
const MAX_ID_DOC_BYTES = 6 * 1024 * 1024; // 6 MB per image
const DEFAULT_BLUE_VERIFICATION_PRICE_USD = 10;

function ensurePrivateIdDir(): void {
  if (!fs.existsSync(PRIVATE_ID_ROOT)) {
    fs.mkdirSync(PRIVATE_ID_ROOT, { recursive: true, mode: 0o700 });
  }
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function parsePositiveId(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function isSafePrivateFileName(name: string | null | undefined): name is string {
  return typeof name === 'string' && /^[a-f0-9-]{16,64}\.(jpg|jpeg|png|webp)$/i.test(name);
}

function detectImageMagicMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function extForMime(mime: 'image/jpeg' | 'image/png' | 'image/webp'): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function decodeAndValidateDataUrl(raw: unknown): {
  buf: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
} | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (!match) return null;
  try {
    const cleanB64 = match[2].replace(/\s+/g, '');
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length < 128 || buf.length > MAX_ID_DOC_BYTES) return null;
    const detected = detectImageMagicMime(buf);
    if (!detected) return null;
    return { buf, mime: detected };
  } catch {
    return null;
  }
}

async function savePrivateIdFile(validated: {
  buf: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<{ fileName: string; mimeType: string; sizeBytes: number }> {
  ensurePrivateIdDir();
  const fileName = `${crypto.randomUUID()}.${extForMime(validated.mime)}`;
  const resolved = path.resolve(PRIVATE_ID_ROOT, fileName);
  if (!resolved.startsWith(PRIVATE_ID_ROOT + path.sep)) {
    throw new Error('Invalid private document storage path.');
  }
  await fs.promises.writeFile(resolved, validated.buf, { mode: 0o600 });
  return {
    fileName,
    mimeType: validated.mime,
    sizeBytes: validated.buf.length,
  };
}

function safeUnlinkPrivateFile(fileName: string | null | undefined): void {
  if (!isSafePrivateFileName(fileName)) return;
  const resolved = path.resolve(PRIVATE_ID_ROOT, fileName);
  if (resolved.startsWith(PRIVATE_ID_ROOT + path.sep) && fs.existsSync(resolved)) {
    fs.unlink(resolved, () => {});
  }
}

export function maskDocumentNumber(raw: string): string {
  const cleaned = raw.replace(/\s+/g, '').replace(/[^A-Za-z0-9\-]/g, '').slice(0, 32);
  if (!cleaned) return '';
  if (cleaned.length <= 4) return '•'.repeat(Math.max(2, cleaned.length - 1)) + cleaned.slice(-1);
  return `${'•'.repeat(Math.min(10, cleaned.length - 4))}${cleaned.slice(-4)}`;
}

export function deriveLegacyAccountStatus(approvalStatus: AccountApprovalStatus): string {
  return approvalStatus === 'approved' ? 'active' : approvalStatus;
}

export function deriveLegacyVerificationStatus(params: {
  accountApprovalStatus: AccountApprovalStatus;
  badgeStatus: VerificationBadgeStatus;
  isBlueVerified: boolean;
}): 'verified' | 'pending' | 'suspended' | 'unverified' {
  if (params.accountApprovalStatus === 'suspended') return 'suspended';
  if (
    params.accountApprovalStatus === 'approved' &&
    params.isBlueVerified &&
    (params.badgeStatus === 'approved' || params.badgeStatus === 'paid')
  ) {
    return 'verified';
  }
  if (params.badgeStatus === 'pending' || params.badgeStatus === 'id_submitted') {
    return 'pending';
  }
  return 'unverified';
}

export function resolveAccountApprovalStatus(
  user: Pick<DbUser, 'accountApprovalStatus' | 'accountStatus'> | null | undefined
): AccountApprovalStatus {
  if (!user) return 'pending';
  const raw = (user.accountApprovalStatus || '').trim().toLowerCase();
  if (VALID_ACCOUNT_APPROVAL_STATUSES.has(raw as AccountApprovalStatus)) {
    return raw as AccountApprovalStatus;
  }
  if (user.accountStatus === 'active') return 'approved';
  if (user.accountStatus === 'suspended') return 'suspended';
  if (user.accountStatus === 'rejected') return 'rejected';
  return 'pending';
}

export function isUserAccountApproved(
  user: Pick<DbUser, 'accountApprovalStatus' | 'accountStatus'> | null | undefined
): boolean {
  if (!user) return false;
  return resolveAccountApprovalStatus(user) === 'approved' && user.accountStatus === 'active';
}

/**
 * Single authoritative runtime check for displaying the Blue Verified Badge.
 * Pending, rejected, suspended, unverified, or revoked accounts ALWAYS return false.
 */
export function isUserBlueVerified(
  user:
    | Pick<
        DbUser,
        'accountApprovalStatus' | 'accountStatus' | 'isBlueVerified' | 'verificationBadgeStatus'
      >
    | null
    | undefined
): boolean {
  if (!user) return false;
  if (!isUserAccountApproved(user)) return false;
  if (!user.isBlueVerified) return false;
  return user.verificationBadgeStatus === 'approved' || user.verificationBadgeStatus === 'paid';
}

/**
 * SQL boolean predicate matching isUserBlueVerified() identically across public queries.
 */
export function isUserBlueVerifiedSql() {
  return sql<boolean>`(COALESCE(${users.accountApprovalStatus}, 'pending') = 'approved' AND COALESCE(${users.accountStatus}, 'pending') = 'active' AND COALESCE(${users.isBlueVerified}, false) = true AND COALESCE(${users.verificationBadgeStatus}, 'not_verified') IN ('approved', 'paid'))`;
}

export function isUserAccountApprovedSql() {
  return sql<boolean>`(COALESCE(${users.accountApprovalStatus}, 'pending') = 'approved' AND COALESCE(${users.accountStatus}, 'pending') = 'active')`;
}

export async function getBlueVerificationPriceUsd(): Promise<number> {
  const [row] = await db
    .select({ value: platformSettings.value })
    .from(platformSettings)
    .where(eq(platformSettings.key, 'blue_verification_price_usd'))
    .limit(1);
  const parsed = Number(row?.value);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 1000) {
    return DEFAULT_BLUE_VERIFICATION_PRICE_USD;
  }
  return Math.round(parsed * 100) / 100;
}

export async function recordVerificationHistory(params: {
  userId: number;
  eventType:
    | 'account_pending'
    | 'account_approved'
    | 'account_rejected'
    | 'account_suspended'
    | 'account_reinstated'
    | 'id_submitted'
    | 'id_approved'
    | 'id_rejected'
    | 'paid_verified'
    | 'badge_granted'
    | 'badge_revoked';
  previousAccountStatus?: string | null;
  newAccountStatus?: string | null;
  previousBadgeStatus?: string | null;
  newBadgeStatus?: string | null;
  method?: VerificationMethod | null;
  reason?: string | null;
  paymentTransactionId?: number | null;
  idSubmissionId?: number | null;
  actorType: 'user' | 'admin' | 'system';
  actorId?: string | null;
  actorName: string;
}): Promise<void> {
  try {
    await db.insert(verificationHistory).values({
      userId: params.userId,
      eventType: params.eventType,
      previousAccountStatus: params.previousAccountStatus ?? null,
      newAccountStatus: params.newAccountStatus ?? null,
      previousBadgeStatus: params.previousBadgeStatus ?? null,
      newBadgeStatus: params.newBadgeStatus ?? null,
      method: params.method ?? null,
      reason: params.reason ?? null,
      paymentTransactionId: params.paymentTransactionId ?? null,
      idSubmissionId: params.idSubmissionId ?? null,
      actorType: params.actorType,
      actorId: params.actorId ?? null,
      actorName: params.actorName,
    });
  } catch (err) {
    console.error('Failed to record verification history:', err);
  }
}

export function sanitizeUserForClient<T extends Record<string, unknown>>(userRow: T) {
  const { passwordHash, ...safe } = userRow as T & {
    passwordHash?: string | null;
    accountApprovalStatus?: string;
    accountStatus?: string;
    verificationBadgeStatus?: string;
    isBlueVerified?: boolean;
  };
  const approvalStatus = resolveAccountApprovalStatus(
    safe as unknown as Pick<DbUser, 'accountApprovalStatus' | 'accountStatus'>
  );
  const badgeStatus = VALID_BADGE_STATUSES.has(
    (safe.verificationBadgeStatus || 'not_verified') as VerificationBadgeStatus
  )
    ? (safe.verificationBadgeStatus as VerificationBadgeStatus)
    : 'not_verified';
  const blueVerified = isUserBlueVerified(
    safe as unknown as Pick<
      DbUser,
      'accountApprovalStatus' | 'accountStatus' | 'isBlueVerified' | 'verificationBadgeStatus'
    >
  );
  return {
    ...safe,
    accountApprovalStatus: approvalStatus,
    verificationBadgeStatus: badgeStatus,
    isBlueVerified: blueVerified,
    verificationStatus: deriveLegacyVerificationStatus({
      accountApprovalStatus: approvalStatus,
      badgeStatus,
      isBlueVerified: blueVerified,
    }),
    hasPassword: Boolean(passwordHash),
  };
}

function serializeSubmissionSafe(s: typeof idVerificationSubmissions.$inferSelect) {
  // Never leak private disk filenames or filesystem paths
  return {
    id: s.id,
    userId: s.userId,
    documentType: s.documentType,
    documentNumberMasked: s.documentNumberMasked,
    hasFront: Boolean(s.frontFileName),
    hasBack: Boolean(s.backFileName),
    hasSelfie: Boolean(s.selfieFileName),
    notes: s.notes,
    status: s.status,
    rejectionReason: s.rejectionReason,
    reviewedByAdminId: s.reviewedByAdminId,
    reviewedByAdminName: s.reviewedByAdminName,
    reviewedAt: s.reviewedAt ? s.reviewedAt.toISOString() : null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function registerVerificationRoutes(
  app: express.Express,
  deps: {
    requireUserSession: express.RequestHandler;
    requireApprovedUserAuth: express.RequestHandler;
    requireAdminPerm: (perm?: AdminPermission | AdminPermission[]) => express.RequestHandler;
  }
) {
  ensurePrivateIdDir();

  const idSubmitLimiter = createRateLimiter({
    windowMs: 60 * 60 * 1000,
    maxRequests: 6,
    keyPrefix: 'id_verif_submit',
    message: 'Too many ID verification submissions in an hour. Please try again later.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
  });

  // --------------------------------------------------------------------------
  // Member Routes
  // --------------------------------------------------------------------------
  // Accessible to pending, rejected, and approved users so they can view their exact status
  app.get('/api/verification/status', deps.requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const [priceUsd, latestSubmissions, paidTxs, historyRows] = await Promise.all([
        getBlueVerificationPriceUsd(),
        db
          .select()
          .from(idVerificationSubmissions)
          .where(eq(idVerificationSubmissions.userId, user.id))
          .orderBy(desc(idVerificationSubmissions.createdAt))
          .limit(5),
        db
          .select()
          .from(paymentTransactions)
          .where(
            and(
              eq(paymentTransactions.userId, user.id),
              eq(paymentTransactions.featureType, 'blue_verification')
            )
          )
          .orderBy(desc(paymentTransactions.createdAt))
          .limit(5),
        db
          .select()
          .from(verificationHistory)
          .where(eq(verificationHistory.userId, user.id))
          .orderBy(desc(verificationHistory.createdAt))
          .limit(15),
      ]);

      const approvalStatus = resolveAccountApprovalStatus(user);
      const blueVerified = isUserBlueVerified(user);
      const badgeStatus = VALID_BADGE_STATUSES.has(
        user.verificationBadgeStatus as VerificationBadgeStatus
      )
        ? (user.verificationBadgeStatus as VerificationBadgeStatus)
        : 'not_verified';

      res.json({
        accountApprovalStatus: approvalStatus,
        accountStatusReason: user.accountStatusReason ?? null,
        accountApprovedAt: user.accountApprovedAt ? user.accountApprovedAt.toISOString() : null,
        badgeStatus,
        isBlueVerified: blueVerified,
        verificationMethod: user.verificationMethod ?? null,
        verifiedAt: user.verifiedAt ? user.verifiedAt.toISOString() : null,
        verificationRevokedAt: user.verificationRevokedAt
          ? user.verificationRevokedAt.toISOString()
          : null,
        verificationRevokedReason: user.verificationRevokedReason ?? null,
        priceUsd,
        canApplyForBadge: approvalStatus === 'approved' && !blueVerified,
        latestSubmission: latestSubmissions[0] ? serializeSubmissionSafe(latestSubmissions[0]) : null,
        submissions: latestSubmissions.map(serializeSubmissionSafe),
        paidTransactions: paidTxs.map((t) => ({
          id: t.id,
          merchantReference: t.merchantReference,
          gateway: t.gateway,
          amountUsd: t.amountUsd,
          status: t.status,
          paidAt: t.paidAt ? t.paidAt.toISOString() : null,
          createdAt: t.createdAt.toISOString(),
        })),
        history: historyRows.map((h) => ({
          id: h.id,
          eventType: h.eventType,
          previousAccountStatus: h.previousAccountStatus,
          newAccountStatus: h.newAccountStatus,
          previousBadgeStatus: h.previousBadgeStatus,
          newBadgeStatus: h.newBadgeStatus,
          method: h.method,
          reason: h.reason,
          createdAt: h.createdAt.toISOString(),
        })),
      });
    } catch (err) {
      console.error('Verification status error:', err);
      res.status(500).json({ error: 'Could not load your verification status.' });
    }
  });

  // Submit ID documents for manual admin review (APPROVED ACCOUNTS ONLY)
  app.post(
    '/api/verification/id-submission',
    deps.requireApprovedUserAuth,
    idSubmitLimiter,
    async (req: AuthedUserRequest, res) => {
      let savedFrontName: string | null = null;
      let savedBackName: string | null = null;
      let savedSelfieName: string | null = null;
      try {
        const user = req.currentUser!;
        if (isUserBlueVerified(user)) {
          res.status(409).json({ error: 'Your account already has an active blue verified badge.' });
          return;
        }

        const [existingPending] = await db
          .select({ id: idVerificationSubmissions.id })
          .from(idVerificationSubmissions)
          .where(
            and(
              eq(idVerificationSubmissions.userId, user.id),
              eq(idVerificationSubmissions.status, 'id_submitted')
            )
          )
          .limit(1);

        if (existingPending) {
          res.status(409).json({
            error: 'You already have an ID verification submission pending administrator review.',
          });
          return;
        }

        const docType = cleanText(req.body?.documentType, 30).toLowerCase();
        if (!['national_id', 'passport', 'drivers_license'].includes(docType)) {
          res.status(400).json({
            error: 'Select a valid document type (National ID, Passport, or Driver Licence).',
          });
          return;
        }

        const rawDocNumber = cleanText(req.body?.documentNumber, 40);
        const notes = cleanText(req.body?.notes, 300) || null;
        const frontValid = decodeAndValidateDataUrl(req.body?.frontImage);
        if (!frontValid) {
          res.status(400).json({
            error: 'Please upload a valid front photo of your ID (JPG, PNG, or WebP, max 6 MB).',
          });
          return;
        }

        const backRaw = req.body?.backImage;
        const backValid = backRaw ? decodeAndValidateDataUrl(backRaw) : null;
        if (backRaw && !backValid) {
          res.status(400).json({
            error: 'The back ID image is invalid or exceeds 6 MB. Use JPG, PNG, or WebP.',
          });
          return;
        }

        const selfieRaw = req.body?.selfieImage;
        const selfieValid = selfieRaw ? decodeAndValidateDataUrl(selfieRaw) : null;
        if (selfieRaw && !selfieValid) {
          res.status(400).json({
            error: 'The selfie image is invalid or exceeds 6 MB. Use JPG, PNG, or WebP.',
          });
          return;
        }

        const frontSaved = await savePrivateIdFile(frontValid);
        savedFrontName = frontSaved.fileName;

        const backSaved = backValid ? await savePrivateIdFile(backValid) : null;
        savedBackName = backSaved?.fileName ?? null;

        const selfieSaved = selfieValid ? await savePrivateIdFile(selfieValid) : null;
        savedSelfieName = selfieSaved?.fileName ?? null;

        const now = new Date();
        const prevBadgeStatus = user.verificationBadgeStatus;

        const [created] = await db.transaction(async (tx) => {
          const [sub] = await tx
            .insert(idVerificationSubmissions)
            .values({
              userId: user.id,
              documentType: docType,
              documentNumberMasked: maskDocumentNumber(rawDocNumber),
              frontFileName: frontSaved.fileName,
              frontMimeType: frontSaved.mimeType,
              frontSizeBytes: frontSaved.sizeBytes,
              backFileName: backSaved?.fileName ?? null,
              backMimeType: backSaved?.mimeType ?? null,
              backSizeBytes: backSaved?.sizeBytes ?? null,
              selfieFileName: selfieSaved?.fileName ?? null,
              selfieMimeType: selfieSaved?.mimeType ?? null,
              selfieSizeBytes: selfieSaved?.sizeBytes ?? null,
              notes,
              status: 'id_submitted',
              createdAt: now,
              updatedAt: now,
            })
            .returning();

          await tx
            .update(users)
            .set({
              verificationBadgeStatus: 'id_submitted',
              verificationStatus: 'pending',
              updatedAt: now,
            })
            .where(eq(users.id, user.id));

          return [sub];
        });

        await recordVerificationHistory({
          userId: user.id,
          eventType: 'id_submitted',
          previousAccountStatus: resolveAccountApprovalStatus(user),
          newAccountStatus: resolveAccountApprovalStatus(user),
          previousBadgeStatus: prevBadgeStatus,
          newBadgeStatus: 'id_submitted',
          method: 'id',
          reason: `Submitted ${docType.replace('_', ' ')} for review`,
          idSubmissionId: created.id,
          actorType: 'user',
          actorId: String(user.id),
          actorName: user.fullName,
        });

        await notifyUser({
          userId: user.id,
          title: 'ID Verification Submitted',
          message:
            'Your identification documents were received securely and are awaiting administrator review. Your blue badge is not active yet.',
          category: 'verification',
        });

        await logAudit({
          actorType: 'user',
          actorId: String(user.id),
          actorName: user.fullName,
          action: 'id_verification_submitted',
          targetType: 'id_verification',
          targetId: String(created.id),
          summary: `${user.fullName} submitted ${docType.replace('_', ' ')} for blue badge verification`,
        });

        const [freshUser] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
        res.status(201).json({
          submission: serializeSubmissionSafe(created),
          user: freshUser ? sanitizeUserForClient(freshUser) : undefined,
        });
      } catch (err) {
        safeUnlinkPrivateFile(savedFrontName);
        safeUnlinkPrivateFile(savedBackName);
        safeUnlinkPrivateFile(savedSelfieName);
        console.error('ID verification submission error:', err);
        res.status(500).json({ error: 'Could not save your ID verification submission.' });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Admin Routes — Account Approvals & Verification
  // --------------------------------------------------------------------------
  app.get(
    '/api/admin/verifications/overview',
    deps.requireAdminPerm(['manage_users', 'verify_users']),
    async (_req, res) => {
      try {
        const [
          [pendingAccounts],
          [approvedAccounts],
          [rejectedAccounts],
          [suspendedAccounts],
          [pendingIdDocs],
          [approvedIdDocs],
          [rejectedIdDocs],
          [blueVerifiedTotal],
          [verifiedById],
          [verifiedByPaid],
          [verifiedByAdmin],
          [paidTxCount],
          priceUsd,
        ] = await Promise.all([
          db.select({ c: count() }).from(users).where(eq(users.accountApprovalStatus, 'pending')),
          db.select({ c: count() }).from(users).where(eq(users.accountApprovalStatus, 'approved')),
          db.select({ c: count() }).from(users).where(eq(users.accountApprovalStatus, 'rejected')),
          db.select({ c: count() }).from(users).where(eq(users.accountApprovalStatus, 'suspended')),
          db
            .select({ c: count() })
            .from(idVerificationSubmissions)
            .where(eq(idVerificationSubmissions.status, 'id_submitted')),
          db
            .select({ c: count() })
            .from(idVerificationSubmissions)
            .where(eq(idVerificationSubmissions.status, 'approved')),
          db
            .select({ c: count() })
            .from(idVerificationSubmissions)
            .where(eq(idVerificationSubmissions.status, 'rejected')),
          db.select({ c: count() }).from(users).where(isUserBlueVerifiedSql()),
          db
            .select({ c: count() })
            .from(users)
            .where(and(isUserBlueVerifiedSql(), eq(users.verificationMethod, 'id'))),
          db
            .select({ c: count() })
            .from(users)
            .where(and(isUserBlueVerifiedSql(), eq(users.verificationMethod, 'paid'))),
          db
            .select({ c: count() })
            .from(users)
            .where(and(isUserBlueVerifiedSql(), eq(users.verificationMethod, 'admin'))),
          db
            .select({ c: count() })
            .from(paymentTransactions)
            .where(eq(paymentTransactions.featureType, 'blue_verification')),
          getBlueVerificationPriceUsd(),
        ]);

        res.json({
          stats: {
            pendingAccounts: Number(pendingAccounts?.c ?? 0),
            approvedAccounts: Number(approvedAccounts?.c ?? 0),
            rejectedAccounts: Number(rejectedAccounts?.c ?? 0),
            suspendedAccounts: Number(suspendedAccounts?.c ?? 0),
            pendingIdSubmissions: Number(pendingIdDocs?.c ?? 0),
            approvedIdSubmissions: Number(approvedIdDocs?.c ?? 0),
            rejectedIdSubmissions: Number(rejectedIdDocs?.c ?? 0),
            blueVerifiedTotal: Number(blueVerifiedTotal?.c ?? 0),
            verifiedById: Number(verifiedById?.c ?? 0),
            verifiedByPaid: Number(verifiedByPaid?.c ?? 0),
            verifiedByAdmin: Number(verifiedByAdmin?.c ?? 0),
            paidVerificationTransactions: Number(paidTxCount?.c ?? 0),
          },
          priceUsd,
        });
      } catch (err) {
        console.error('Verification overview error:', err);
        res.status(500).json({ error: 'Failed to load verification overview.' });
      }
    }
  );

  app.get(
    '/api/admin/verifications/users',
    deps.requireAdminPerm(['manage_users', 'verify_users']),
    async (req, res) => {
      try {
        const q = cleanText(req.query.q, 100);
        const approvalStatus = cleanText(req.query.approvalStatus, 30);
        const badgeStatus = cleanText(req.query.badgeStatus, 30);
        const method = cleanText(req.query.method, 20);

        const conditions = [];
        if (q) {
          const pattern = `%${q}%`;
          conditions.push(
            or(
              ilike(users.fullName, pattern),
              ilike(users.email, pattern),
              ilike(users.phone, pattern),
              ilike(users.whatsapp, pattern),
              ilike(users.city, pattern)
            )!
          );
        }
        if (approvalStatus && approvalStatus !== 'all') {
          conditions.push(eq(users.accountApprovalStatus, approvalStatus));
        }
        if (badgeStatus && badgeStatus !== 'all') {
          conditions.push(eq(users.verificationBadgeStatus, badgeStatus));
        }
        if (method && method !== 'all') {
          conditions.push(eq(users.verificationMethod, method));
        }

        const rows = await db
          .select()
          .from(users)
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(
            sql`CASE WHEN ${users.accountApprovalStatus} = 'pending' THEN 0 WHEN ${users.verificationBadgeStatus} = 'id_submitted' THEN 1 ELSE 2 END`,
            desc(users.createdAt)
          )
          .limit(300);

        res.json({ users: rows.map(sanitizeUserForClient) });
      } catch (err) {
        console.error('Admin verification users error:', err);
        res.status(500).json({ error: 'Failed to load user approval records.' });
      }
    }
  );

  // Account Approval action: approve | reject | suspend | reinstate (NEVER grants blue badge!)
  app.patch(
    '/api/admin/verifications/users/:id/approval',
    deps.requireAdminPerm('manage_users'),
    async (req: AuthedAdminRequest, res) => {
      try {
        const admin = req.currentAdmin!;
        const id = parsePositiveId(req.params.id);
        if (!id) {
          res.status(400).json({ error: 'Invalid user ID.' });
          return;
        }

        const action = cleanText(req.body?.action, 20).toLowerCase();
        const reason = cleanText(req.body?.reason, 400);

        if (!['approve', 'reject', 'suspend', 'reinstate'].includes(action)) {
          res.status(400).json({ error: 'Invalid action. Use approve, reject, suspend, or reinstate.' });
          return;
        }
        if ((action === 'reject' || action === 'suspend') && reason.length < 3) {
          res.status(400).json({ error: 'Please provide a brief reason for rejecting or suspending this account.' });
          return;
        }

        const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }

        const prevApproval = resolveAccountApprovalStatus(existing);
        const nextApproval: AccountApprovalStatus =
          action === 'approve' || action === 'reinstate'
            ? 'approved'
            : action === 'reject'
              ? 'rejected'
              : 'suspended';

        const now = new Date();
        // IMPORTANT: Approving or reinstating an account NEVER automatically awards a blue badge.
        // Suspending or rejecting hides the blue badge on public APIs via isUserBlueVerifiedSql()
        // while preserving their earned badge metadata so legitimate reinstatement restores it ONLY if not revoked.
        const nextLegacyAccountStatus = deriveLegacyAccountStatus(nextApproval);
        const nextLegacyVerifStatus = deriveLegacyVerificationStatus({
          accountApprovalStatus: nextApproval,
          badgeStatus: existing.verificationBadgeStatus as VerificationBadgeStatus,
          isBlueVerified: existing.isBlueVerified,
        });

        const shouldInvalidateSessions = nextApproval === 'suspended' || nextApproval === 'rejected';

        const [updated] = await db
          .update(users)
          .set({
            accountApprovalStatus: nextApproval,
            accountStatus: nextLegacyAccountStatus,
            accountStatusReason: nextApproval === 'approved' ? (reason || null) : reason,
            ...(nextApproval === 'approved'
              ? { accountApprovedAt: now, accountApprovedByAdminId: admin.id }
              : {}),
            verificationStatus: nextLegacyVerifStatus,
            ...(shouldInvalidateSessions ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
            updatedAt: now,
          })
          .where(eq(users.id, id))
          .returning();

        const eventType =
          action === 'approve'
            ? 'account_approved'
            : action === 'reject'
              ? 'account_rejected'
              : action === 'suspend'
                ? 'account_suspended'
                : 'account_reinstated';

        await recordVerificationHistory({
          userId: id,
          eventType,
          previousAccountStatus: prevApproval,
          newAccountStatus: nextApproval,
          previousBadgeStatus: existing.verificationBadgeStatus,
          newBadgeStatus: updated.verificationBadgeStatus,
          method: null,
          reason: reason || `Account ${action}d by ${admin.fullName}`,
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
        });

        const isApprovalOrReinstate = action === 'approve' || action === 'reinstate';
        await notifyUser({
          userId: id,
          title:
            action === 'approve'
              ? 'Account Approved'
              : action === 'reinstate'
                ? 'Account Reinstated'
                : action === 'reject'
                  ? 'Account Registration Rejected'
                  : 'Account Suspended',
          message:
            action === 'approve'
              ? 'Your account has been approved. You can now use Blueyad normally. (Note: Blue verified badge is separate and can be requested via ID or paid verification.)'
              : action === 'reinstate'
                ? 'Your account has been reinstated. You can now use Blueyad normally.'
                : action === 'reject'
                  ? `Your account registration was rejected: ${reason}`
                  : `Your account has been suspended by an administrator: ${reason}`,
          category: 'account',
          sendExternal: !isApprovalOrReinstate,
        });

        if (isApprovalOrReinstate && updated.email && !updated.email.endsWith('@firebase.user')) {
          const loginUrl = resolveBaseUrlFromRequest(
            req.headers.origin as string | undefined,
            req.headers.host,
            req.protocol
          );
          const approvedMail = buildAccountApprovedEmail({
            name: updated.fullName,
            loginUrl,
            reinstated: action === 'reinstate',
          });
          const emailRes = await dispatchExternalEmail({
            to: updated.email,
            subject: approvedMail.subject,
            text: approvedMail.text,
            html: approvedMail.html,
          });
          await db
            .insert(notificationDeliveryLogs)
            .values({
              notificationId: null,
              userId: updated.id,
              channel: 'email',
              recipient: updated.email,
              status: emailRes.status,
              provider: emailRes.provider,
              detail: `Account ${action}: ${emailRes.detail}`,
            })
            .catch(() => {});
        }

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: eventType,
          targetType: 'user',
          targetId: String(id),
          summary: `${admin.fullName} ${action}d account for ${updated.fullName}${reason ? ` — Reason: ${reason}` : ''}`,
        });

        res.json({ user: sanitizeUserForClient(updated) });
      } catch (err) {
        console.error('Account approval error:', err);
        res.status(500).json({ error: 'Failed to update account approval status.' });
      }
    }
  );

  // List ID verification submissions (metadata only; documents fetched via authenticated endpoint)
  app.get(
    '/api/admin/verifications/submissions',
    deps.requireAdminPerm('verify_users'),
    async (req, res) => {
      try {
        const statusFilter = cleanText(req.query.status, 30);
        const rows = await db
          .select({
            submission: idVerificationSubmissions,
            userFullName: users.fullName,
            userEmail: users.email,
            userPhone: users.phone,
            userCity: users.city,
            accountApprovalStatus: users.accountApprovalStatus,
            verificationBadgeStatus: users.verificationBadgeStatus,
            isBlueVerified: users.isBlueVerified,
          })
          .from(idVerificationSubmissions)
          .innerJoin(users, eq(idVerificationSubmissions.userId, users.id))
          .where(
            statusFilter && statusFilter !== 'all'
              ? eq(idVerificationSubmissions.status, statusFilter)
              : undefined
          )
          .orderBy(
            sql`CASE WHEN ${idVerificationSubmissions.status} = 'id_submitted' THEN 0 ELSE 1 END`,
            desc(idVerificationSubmissions.createdAt)
          )
          .limit(200);

        res.json({
          submissions: rows.map((r) => ({
            ...serializeSubmissionSafe(r.submission),
            userFullName: r.userFullName,
            userEmail: r.userEmail,
            userPhone: r.userPhone,
            userCity: r.userCity,
            accountApprovalStatus: r.accountApprovalStatus,
            verificationBadgeStatus: r.verificationBadgeStatus,
            isBlueVerified: r.isBlueVerified,
          })),
        });
      } catch (err) {
        console.error('Admin ID submissions list error:', err);
        res.status(500).json({ error: 'Failed to load ID verification submissions.' });
      }
    }
  );

  // Securely stream private ID document file ONLY to authorized verify_users admins
  app.get(
    '/api/admin/verifications/submissions/:id/file/:slot',
    deps.requireAdminPerm('verify_users'),
    async (req, res) => {
      try {
        const id = parsePositiveId(req.params.id);
        const slot = cleanText(req.params.slot, 12).toLowerCase();
        if (!id || !['front', 'back', 'selfie'].includes(slot)) {
          res.status(400).json({ error: 'Invalid document request.' });
          return;
        }

        const [submission] = await db
          .select()
          .from(idVerificationSubmissions)
          .where(eq(idVerificationSubmissions.id, id))
          .limit(1);

        if (!submission) {
          res.status(404).json({ error: 'Submission not found.' });
          return;
        }

        const fileName =
          slot === 'front'
            ? submission.frontFileName
            : slot === 'back'
              ? submission.backFileName
              : submission.selfieFileName;
        const mimeType =
          slot === 'front'
            ? submission.frontMimeType
            : slot === 'back'
              ? submission.backMimeType
              : submission.selfieMimeType;

        if (!isSafePrivateFileName(fileName)) {
          res.status(404).json({ error: 'Requested document image is not attached.' });
          return;
        }

        const resolvedPath = path.resolve(PRIVATE_ID_ROOT, fileName);
        if (!resolvedPath.startsWith(PRIVATE_ID_ROOT + path.sep) || !fs.existsSync(resolvedPath)) {
          res.status(404).json({ error: 'Document file not found on secure storage.' });
          return;
        }

        const safeMime =
          mimeType && ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
            ? mimeType
            : 'image/jpeg';

        res.setHeader('Content-Type', safeMime);
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', `inline; filename="id-${id}-${slot}.${extForMime(safeMime as 'image/jpeg' | 'image/png' | 'image/webp')}"`);
        fs.createReadStream(resolvedPath).pipe(res);
      } catch (err) {
        console.error('Private ID doc stream error:', err);
        res.status(500).json({ error: 'Failed to load verification document.' });
      }
    }
  );

  // Approve or Reject an ID verification submission
  app.patch(
    '/api/admin/verifications/submissions/:id/review',
    deps.requireAdminPerm('verify_users'),
    async (req: AuthedAdminRequest, res) => {
      try {
        const admin = req.currentAdmin!;
        const id = parsePositiveId(req.params.id);
        if (!id) {
          res.status(400).json({ error: 'Invalid submission ID.' });
          return;
        }

        const decision = cleanText(req.body?.decision, 20).toLowerCase();
        const reason = cleanText(req.body?.reason, 400);

        if (!['approve', 'reject'].includes(decision)) {
          res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
          return;
        }
        if (decision === 'reject' && reason.length < 3) {
          res.status(400).json({ error: 'Please provide a reason for rejecting this ID verification.' });
          return;
        }

        const [submission] = await db
          .select()
          .from(idVerificationSubmissions)
          .where(eq(idVerificationSubmissions.id, id))
          .limit(1);

        if (!submission) {
          res.status(404).json({ error: 'ID verification submission not found.' });
          return;
        }
        if (submission.status !== 'id_submitted') {
          res.status(409).json({ error: `This submission has already been ${submission.status}.` });
          return;
        }

        const [targetUser] = await db
          .select()
          .from(users)
          .where(eq(users.id, submission.userId))
          .limit(1);

        if (!targetUser) {
          res.status(404).json({ error: 'Associated user account not found.' });
          return;
        }

        const approvalStatus = resolveAccountApprovalStatus(targetUser);
        if (decision === 'approve' && approvalStatus !== 'approved') {
          res.status(400).json({
            error: `Cannot award a blue badge while the account is "${approvalStatus}". Approve the account first.`,
          });
          return;
        }

        const now = new Date();
        const prevBadgeStatus = targetUser.verificationBadgeStatus;

        const [updatedSub, updatedUser] = await db.transaction(async (tx) => {
          const [subRow] = await tx
            .update(idVerificationSubmissions)
            .set({
              status: decision === 'approve' ? 'approved' : 'rejected',
              rejectionReason: decision === 'reject' ? reason : null,
              reviewedByAdminId: admin.id,
              reviewedByAdminName: admin.fullName,
              reviewedAt: now,
              updatedAt: now,
            })
            .where(and(eq(idVerificationSubmissions.id, id), eq(idVerificationSubmissions.status, 'id_submitted')))
            .returning();

          if (!subRow) {
            throw new Error('ALREADY_REVIEWED');
          }

          const nextBadgeStatus: VerificationBadgeStatus =
            decision === 'approve' ? 'approved' : 'rejected';
          const nextBlue = decision === 'approve';

          const [uRow] = await tx
            .update(users)
            .set({
              verificationBadgeStatus: nextBadgeStatus,
              isBlueVerified: nextBlue,
              ...(nextBlue
                ? {
                    verificationMethod: 'id',
                    verifiedAt: now,
                    verifiedByAdminId: admin.id,
                    verificationRevokedAt: null,
                    verificationRevokedReason: null,
                    verificationNote: reason || 'Approved via ID verification',
                  }
                : {
                    verificationNote: reason,
                  }),
              verificationStatus: deriveLegacyVerificationStatus({
                accountApprovalStatus: approvalStatus,
                badgeStatus: nextBadgeStatus,
                isBlueVerified: nextBlue,
              }),
              updatedAt: now,
            })
            .where(eq(users.id, targetUser.id))
            .returning();

          return [subRow, uRow];
        });

        await recordVerificationHistory({
          userId: targetUser.id,
          eventType: decision === 'approve' ? 'id_approved' : 'id_rejected',
          previousAccountStatus: approvalStatus,
          newAccountStatus: approvalStatus,
          previousBadgeStatus: prevBadgeStatus,
          newBadgeStatus: updatedUser.verificationBadgeStatus,
          method: 'id',
          reason: reason || (decision === 'approve' ? 'ID documents verified and approved' : 'ID verification rejected'),
          idSubmissionId: updatedSub.id,
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
        });

        await notifyUser({
          userId: targetUser.id,
          title:
            decision === 'approve'
              ? 'Blue Verified Badge Activated'
              : 'ID Verification Rejected',
          message:
            decision === 'approve'
              ? 'Your account is verified. Your blue badge is now active.'
              : `Your ID verification was rejected: ${reason}`,
          category: 'verification',
        });

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: decision === 'approve' ? 'id_verification_approved' : 'id_verification_rejected',
          targetType: 'id_verification',
          targetId: String(id),
          summary: `${admin.fullName} ${decision === 'approve' ? 'approved' : 'rejected'} ID verification for ${targetUser.fullName}${reason ? ` — ${reason}` : ''}`,
        });

        res.json({
          submission: serializeSubmissionSafe(updatedSub),
          user: sanitizeUserForClient(updatedUser),
        });
      } catch (err) {
        if (err instanceof Error && err.message === 'ALREADY_REVIEWED') {
          res.status(409).json({ error: 'This ID verification submission has already been reviewed.' });
          return;
        }
        console.error('Review ID submission error:', err);
        res.status(500).json({ error: 'Failed to review ID verification submission.' });
      }
    }
  );

  // Manual Grant or Revoke Blue Badge (MANDATORY reason!)
  app.patch(
    '/api/admin/verifications/users/:id/badge',
    deps.requireAdminPerm('verify_users'),
    async (req: AuthedAdminRequest, res) => {
      try {
        const admin = req.currentAdmin!;
        const id = parsePositiveId(req.params.id);
        if (!id) {
          res.status(400).json({ error: 'Invalid user ID.' });
          return;
        }

        const action = cleanText(req.body?.action, 20).toLowerCase();
        const reason = cleanText(req.body?.reason, 400);

        if (!['grant', 'revoke'].includes(action)) {
          res.status(400).json({ error: 'Action must be "grant" or "revoke".' });
          return;
        }
        if (reason.length < 5) {
          res.status(400).json({
            error: 'A clear reason (at least 5 characters) is mandatory when manually granting or revoking a blue badge.',
          });
          return;
        }

        const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!existing) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }

        const approvalStatus = resolveAccountApprovalStatus(existing);
        if (action === 'grant' && approvalStatus !== 'approved') {
          res.status(400).json({
            error: `Cannot grant a blue badge while the account is "${approvalStatus}". Approve the account first.`,
          });
          return;
        }

        const now = new Date();
        const prevBadgeStatus = existing.verificationBadgeStatus;
        const nextBadgeStatus: VerificationBadgeStatus =
          action === 'grant' ? 'approved' : 'not_verified';
        const nextBlue = action === 'grant';

        const [updated] = await db
          .update(users)
          .set({
            verificationBadgeStatus: nextBadgeStatus,
            isBlueVerified: nextBlue,
            ...(action === 'grant'
              ? {
                  verificationMethod: 'admin',
                  verifiedAt: now,
                  verifiedByAdminId: admin.id,
                  verificationRevokedAt: null,
                  verificationRevokedReason: null,
                  verificationNote: reason,
                }
              : {
                  verificationRevokedAt: now,
                  verificationRevokedReason: reason,
                  verificationNote: reason,
                }),
            verificationStatus: deriveLegacyVerificationStatus({
              accountApprovalStatus: approvalStatus,
              badgeStatus: nextBadgeStatus,
              isBlueVerified: nextBlue,
            }),
            updatedAt: now,
          })
          .where(eq(users.id, id))
          .returning();

        await recordVerificationHistory({
          userId: id,
          eventType: action === 'grant' ? 'badge_granted' : 'badge_revoked',
          previousAccountStatus: approvalStatus,
          newAccountStatus: approvalStatus,
          previousBadgeStatus: prevBadgeStatus,
          newBadgeStatus: nextBadgeStatus,
          method: action === 'grant' ? 'admin' : (existing.verificationMethod as VerificationMethod | null) ?? null,
          reason,
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
        });

        await notifyUser({
          userId: id,
          title: action === 'grant' ? 'Blue Verified Badge Granted' : 'Blue Verified Badge Revoked',
          message:
            action === 'grant'
              ? `Your account is verified. Your blue badge is now active. Note: ${reason}`
              : `Your blue verified badge has been revoked. Reason: ${reason}`,
          category: 'verification',
        });

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: action === 'grant' ? 'blue_badge_granted' : 'blue_badge_revoked',
          targetType: 'user',
          targetId: String(id),
          summary: `${admin.fullName} manually ${action === 'grant' ? 'granted' : 'revoked'} blue badge for ${updated.fullName} — Reason: ${reason}`,
        });

        res.json({ user: sanitizeUserForClient(updated) });
      } catch (err) {
        console.error('Manual badge action error:', err);
        res.status(500).json({ error: 'Failed to update blue verified badge.' });
      }
    }
  );

  // Paid verification transactions
  app.get(
    '/api/admin/verifications/payments',
    deps.requireAdminPerm(['verify_users', 'manage_payments']),
    async (_req, res) => {
      try {
        const rows = await db
          .select({
            tx: paymentTransactions,
            userFullName: users.fullName,
            userEmail: users.email,
            accountApprovalStatus: users.accountApprovalStatus,
            verificationBadgeStatus: users.verificationBadgeStatus,
            isBlueVerified: users.isBlueVerified,
            verificationMethod: users.verificationMethod,
          })
          .from(paymentTransactions)
          .innerJoin(users, eq(paymentTransactions.userId, users.id))
          .where(eq(paymentTransactions.featureType, 'blue_verification'))
          .orderBy(desc(paymentTransactions.createdAt))
          .limit(200);

        res.json({
          transactions: rows.map((r) => ({
            ...r.tx,
            userName: r.userFullName,
            userEmail: r.userEmail,
            accountApprovalStatus: r.accountApprovalStatus,
            verificationBadgeStatus: r.verificationBadgeStatus,
            isBlueVerified: r.isBlueVerified,
            verificationMethod: r.verificationMethod,
          })),
        });
      } catch (err) {
        console.error('Admin verification payments error:', err);
        res.status(500).json({ error: 'Failed to load paid verification transactions.' });
      }
    }
  );

  // Verification & Account Approval audit history
  app.get(
    '/api/admin/verifications/history',
    deps.requireAdminPerm(['manage_users', 'verify_users', 'view_logs']),
    async (req, res) => {
      try {
        const userId = parsePositiveId(req.query.userId);
        const eventType = cleanText(req.query.eventType, 40);
        const conditions = [];
        if (userId) conditions.push(eq(verificationHistory.userId, userId));
        if (eventType && eventType !== 'all') {
          conditions.push(eq(verificationHistory.eventType, eventType));
        }

        const rows = await db
          .select({
            entry: verificationHistory,
            userFullName: users.fullName,
            userEmail: users.email,
          })
          .from(verificationHistory)
          .innerJoin(users, eq(verificationHistory.userId, users.id))
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(desc(verificationHistory.createdAt))
          .limit(250);

        res.json({
          history: rows.map((r) => ({
            ...r.entry,
            userFullName: r.userFullName,
            userEmail: r.userEmail,
            createdAt: r.entry.createdAt.toISOString(),
          })),
        });
      } catch (err) {
        console.error('Verification history error:', err);
        res.status(500).json({ error: 'Failed to load verification history.' });
      }
    }
  );

  app.put(
    '/api/admin/verifications/settings',
    deps.requireAdminPerm('manage_settings'),
    async (req: AuthedAdminRequest, res) => {
      try {
        const admin = req.currentAdmin!;
        const rawPrice = Number(req.body?.priceUsd);
        const priceUsd = Math.round(rawPrice * 100) / 100;
        if (!Number.isFinite(priceUsd) || priceUsd < 1 || priceUsd > 1000) {
          res.status(400).json({ error: 'Enter a valid Blue Verified Badge price between $1 and $1,000 USD.' });
          return;
        }

        await db
          .insert(platformSettings)
          .values({
            key: 'blue_verification_price_usd',
            value: priceUsd.toFixed(2),
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value: priceUsd.toFixed(2), updatedAt: new Date() },
          });

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: 'blue_verification_price_updated',
          targetType: 'platform_settings',
          targetId: 'blue_verification_price_usd',
          summary: `${admin.fullName} set Blue Verified Badge price to $${priceUsd.toFixed(2)} USD`,
        });

        res.json({ priceUsd });
      } catch {
        res.status(500).json({ error: 'Failed to update verification pricing.' });
      }
    }
  );

  // Utility guard exported for convenience if needed elsewhere
  void inArray;
}
