import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import compression from 'compression';
import express from 'express';
import path from 'node:path';
import { and, count, desc, eq, gte, ilike, isNotNull, lte, ne, or, sql } from 'drizzle-orm';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
import {
  adminPasswordResetTokens,
  admins,
  auditLogs,
  categories,
  datingPackages,
  datingProfiles,
  datingSubscriptions,
  emailVerificationTokens,
  houses,
  idVerificationSubmissions,
  jobs,
  marketItems,
  notificationDeliveryLogs,
  notifications,
  passwordResetTokens,
  paymentTransactions,
  platformSettings,
  reports,
  socialComments,
  socialPosts,
  sponsorshipPayments,
  sponsorshipPlans,
  users,
  walletTopups,
  walletTransactions,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  generateEmailVerificationToken,
  generateResetToken,
  hashEmailVerificationCode,
  hashPassword,
  hashResetToken,
  signAdminToken,
  signUserToken,
  verifyAdminToken,
  verifyPassword,
  verifyUserToken,
} from './server/auth.ts';
import { registerDatingAndPaymentRoutes } from './server/datingAndPaymentsRoutes.ts';
import { registerSocialRoutes } from './server/socialRoutes.ts';
import {
  checkActionQuota,
  getLimitsForUser,
  getPlatformConfig,
  getPublicPlatformConfigSummary,
  registerPlatformConfigRoutes,
} from './server/limitsAndConfig.ts';
import { registerMediaRoutes } from './server/mediaRoutes.ts';
import { registerTranslationRoutes } from './server/translateService.ts';
import { registerLocationRoutes } from './server/locationRoutes.ts';
import { registerChatRoutes } from './server/chatRoutes.ts';
import { externalizeImageUrl, registerImageOptimizationRoutes } from './server/imageOptimizer.ts';
import { emitRealtimeEvent, registerRealtimeRoutes } from './server/realtimeBus.ts';
import { registerWelcomeRoutes } from './server/welcomeRoutes.ts';
import { injectOpenGraphHtml, registerSeoRoutes } from './server/seoRoutes.ts';
import { registerLinkPreviewRoutes } from './server/linkPreview.ts';
import {
  deriveLegacyAccountStatus,
  deriveLegacyVerificationStatus,
  getBlueVerificationPriceUsd,
  isUserAccountApproved,
  isUserBlueVerified,
  isUserBlueVerifiedSql,
  recordVerificationHistory,
  registerVerificationRoutes,
  resolveAccountApprovalStatus,
  sanitizeUserForClient,
} from './server/verificationService.ts';
import { findProvinceByCity } from './src/data/locations.ts';
import { normalizeLanguageCode } from './src/i18n/translations.ts';
import { getGatewayCapabilities, resolveBaseUrlFromRequest } from './server/payments.ts';
import {
  isValidInternationalPhone,
  isValidZimbabwePhone,
  normalizeInternationalPhone,
  normalizeZimbabwePhone,
  sanitizeBrandAsset,
  sanitizeImageValue,
  sanitizePhotosArray,
} from './server/phone.ts';
import {
  ALL_PERMISSIONS,
  DEFAULT_EXPIRY_DAYS,
  dispatchExternalEmail,
  ensureSeeded,
  expireStaleDatingSubscriptions,
  expireStaleSponsorships,
  getEmailProviderInfo,
  getPublicHouses,
  getPublicJobs,
  getPublicMarketItems,
  logAudit,
  maybeSendProfilePhotoReminder,
  notifyUser,
  ROLE_DEFAULT_PERMISSIONS,
  upsertUserFromFirebase,
  type AdminPermission,
} from './server/repository.ts';
import {
  buildAccountApprovedEmail,
  buildAccountRegisteredEmail,
  buildEmailVerificationEmail,
  buildPasswordResetEmail,
  buildTestEmail,
} from './server/emailTemplates.ts';
import {
  DEFAULT_SUPPORT_WHATSAPP_MESSAGE,
  getLegalPagesFromDb,
  getSupportWhatsappFromDb,
  isValidLegalSlug,
  LEGAL_PAGE_KEYS,
  LEGAL_SLUGS,
  sanitizeWhatsappDigits,
  sanitizeWhatsappLink,
} from './server/legalPages.ts';
import {
  checkLoginLockout,
  clearFailedLoginAttempts,
  createRateLimiter,
  getClientIp,
  recordFailedLoginAttempt,
} from './server/security.ts';

type DbUser = typeof users.$inferSelect;
type DbAdmin = typeof admins.$inferSelect;

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
  impersonatedBy?: { adminId: number; adminName: string } | null;
}

interface AuthedAdminRequest extends express.Request {
  currentAdmin?: DbAdmin;
}

const VALID_HOUSE_TYPES = new Set(['House', 'Room', 'Flat', 'Apartment', 'Cottage', 'Commercial']);
const VALID_EMPLOYMENT_TYPES = new Set(['Full-time', 'Part-time', 'Contract', 'Casual', 'Internship']);

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function parsePositiveId(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function isValidAdminEmail(val: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
}

function isEmailDeliveryConfigured(): boolean {
  return getEmailProviderInfo().configured;
}

function toPublicUser<T extends { passwordHash?: string | null }>(userRow: T) {
  return sanitizeUserForClient(userRow as unknown as Record<string, unknown>);
}

interface ResolvedUserSession {
  user: DbUser;
  impersonatedBy: { adminId: number; adminName: string } | null;
}

async function resolveUserSessionInternal(req: express.Request): Promise<ResolvedUserSession | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  // 1. Check custom platform user Bearer token (email/phone + password accounts)
  const verifiedUser = verifyUserToken(idToken);
  if (verifiedUser) {
    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.id, verifiedUser.userId))
      .limit(1);
    if (!userRow) return null;
    if (verifiedUser.tokenVersion !== undefined && userRow.tokenVersion !== verifiedUser.tokenVersion) {
      return null;
    }
    const impersonatedBy =
      typeof verifiedUser.impersonatedByAdminId === 'number' &&
      verifiedUser.impersonatedByAdminId > 0
        ? {
            adminId: verifiedUser.impersonatedByAdminId,
            adminName: verifiedUser.impersonatedByAdminName || 'Administrator',
          }
        : null;
    return { user: userRow, impersonatedBy };
  }

  // 2. Fallback to Firebase Auth ID token (Continue with Google)
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = decoded.email || `${decoded.uid}@firebase.user`;
    const isEmailVerified = Boolean(decoded.email_verified);
    const userRow = await upsertUserFromFirebase({
      uid: decoded.uid,
      email,
      displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
      photoUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
      emailVerified: isEmailVerified,
    });
    const currentApproval = resolveAccountApprovalStatus(userRow);
    const canAutoApprove =
      currentApproval !== 'suspended' &&
      currentApproval !== 'rejected' &&
      userRow.accountStatus !== 'suspended' &&
      userRow.accountStatus !== 'rejected';
    const needsPromote =
      canAutoApprove &&
      (currentApproval === 'pending' || userRow.accountStatus === 'pending');

    // STRICT SEPARATION: never touch isBlueVerified or verificationBadgeStatus!
    if (isEmailVerified && (!userRow.emailVerified || needsPromote)) {
      const now = new Date();
      const [verifiedRow] = await db
        .update(users)
        .set({
          emailVerified: true,
          emailVerifiedAt: userRow.emailVerifiedAt ?? now,
          ...(canAutoApprove
            ? {
                accountStatus: 'active',
                accountApprovalStatus: 'approved',
                accountApprovedAt: userRow.accountApprovedAt ?? now,
              }
            : {}),
          updatedAt: now,
        })
        .where(eq(users.id, userRow.id))
        .returning();
      if (verifiedRow) return { user: verifiedRow, impersonatedBy: null };
    }
    return { user: userRow, impersonatedBy: null };
  } catch {
    return null;
  }
}

async function resolveUserInternal(req: express.Request): Promise<DbUser | null> {
  const session = await resolveUserSessionInternal(req);
  return session ? session.user : null;
}

async function resolveFirebaseUser(req: express.Request): Promise<DbUser | null> {
  const userRow = await resolveUserInternal(req);
  if (!userRow) return null;
  if (!isUserAccountApproved(userRow)) {
    return null;
  }
  return userRow;
}

/**
 * Allows signed-in users whose accounts are pending or rejected to view their
 * status screen and permitted account settings (profile/password/notifications).
 * Suspended accounts are still blocked.
 */
async function requireUserSession(
  req: AuthedUserRequest,
  res: express.Response,
  next: express.NextFunction
) {
  try {
    await ensureSeeded();
    const session = await resolveUserSessionInternal(req);
    if (!session) {
      res.status(401).json({ error: 'Please sign in to continue.' });
      return;
    }
    const userRow = session.user;
    const approvalStatus = resolveAccountApprovalStatus(userRow);
    if (approvalStatus === 'suspended' || userRow.accountStatus === 'suspended') {
      res.status(403).json({
        error: userRow.accountStatusReason
          ? `Your account has been suspended by an administrator. Reason: ${userRow.accountStatusReason}`
          : 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }
    req.currentUser = userRow;
    req.impersonatedBy = session.impersonatedBy;
    next();
  } catch (err) {
    console.error('Session auth error:', err);
    res.status(500).json({ error: 'Authentication check failed.' });
  }
}

async function requireUserAuth(
  req: AuthedUserRequest,
  res: express.Response,
  next: express.NextFunction
) {
  try {
    await ensureSeeded();
    const session = await resolveUserSessionInternal(req);
    if (!session) {
      res.status(401).json({ error: 'Please sign in to continue.' });
      return;
    }
    const userRow = session.user;
    const approvalStatus = resolveAccountApprovalStatus(userRow);
    if (approvalStatus === 'suspended' || userRow.accountStatus === 'suspended') {
      res.status(403).json({
        error: userRow.accountStatusReason
          ? `Your account has been suspended by an administrator. Reason: ${userRow.accountStatusReason}`
          : 'Your account has been suspended by an administrator.',
        code: 'ACCOUNT_SUSPENDED',
      });
      return;
    }
    if (approvalStatus === 'rejected' || userRow.accountStatus === 'rejected') {
      res.status(403).json({
        error: userRow.accountStatusReason
          ? `Your account registration was rejected by an administrator. Reason: ${userRow.accountStatusReason}`
          : 'Your account registration was rejected by an administrator.',
        code: 'ACCOUNT_REJECTED',
      });
      return;
    }
    if (!userRow.emailVerified && !userRow.isBlueVerified) {
      res.status(403).json({
        error: 'Please verify your email address before posting or using this feature. Check your inbox or click Resend Verification Email in your dashboard.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    let effectiveUser = userRow;
    if (!isUserAccountApproved(userRow) && approvalStatus === 'pending') {
      const now = new Date();
      const [promoted] = await db
        .update(users)
        .set({
          accountStatus: 'active',
          accountApprovalStatus: 'approved',
          accountApprovedAt: userRow.accountApprovedAt ?? now,
          updatedAt: now,
        })
        .where(
          and(
            eq(users.id, userRow.id),
            sql`COALESCE(${users.accountStatus}, 'pending') NOT IN ('suspended', 'rejected')`,
            sql`COALESCE(${users.accountApprovalStatus}, 'pending') NOT IN ('suspended', 'rejected')`
          )
        )
        .returning();
      if (promoted) effectiveUser = promoted;
    }
    req.currentUser = effectiveUser;
    req.impersonatedBy = session.impersonatedBy;
    next();
  } catch (err) {
    console.error('Auth error:', err);
    res.status(500).json({ error: 'Authentication check failed.' });
  }
}

function requireAdminPerm(permission?: AdminPermission | AdminPermission[]) {
  return async (req: AuthedAdminRequest, res: express.Response, next: express.NextFunction) => {
    try {
      await ensureSeeded();
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Administrator sign-in required.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const verified = verifyAdminToken(token);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired administrator session.' });
        return;
      }

      const [adminRow] = await db
        .select()
        .from(admins)
        .where(eq(admins.id, verified.adminId))
        .limit(1);

      if (!adminRow || !adminRow.isActive) {
        res.status(403).json({ error: 'Administrator account is inactive.' });
        return;
      }

      if ((verified.tokenVersion ?? 1) !== (adminRow.tokenVersion ?? 1)) {
        res.status(401).json({
          error: 'Your administrator session was signed out after a password update. Please sign in again.',
        });
        return;
      }

      if (permission && adminRow.role !== 'super_admin') {
        const required = Array.isArray(permission) ? permission : [permission];
        const allowed = required.some((p) => adminRow.permissions.includes(p));
        if (!allowed) {
          res.status(403).json({
            error: `Permission denied: requires "${required.join(' or ')}" privilege.`,
          });
          return;
        }
      }

      req.currentAdmin = adminRow;
      next();
    } catch (err) {
      console.error('Admin auth error:', err);
      res.status(500).json({ error: 'Administrator authorization error.' });
    }
  };
}

async function getSettingValue(key: string, fallback: string): Promise<string> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .limit(1);
  return row?.value ?? fallback;
}

let metaCache: { payload: Record<string, unknown>; expiresAtMs: number } | null = null;
function invalidateMetaCache() {
  metaCache = null;
}

function resolveServerPort(): number {
  const raw =
    process.env.APP_PORT ?? (process.env.NODE_ENV === 'production' ? process.env.PORT : undefined);
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
    return parsed;
  }
  return 3000;
}

async function startServer() {
  const app = express();
  const PORT = resolveServerPort();

  app.set('trust proxy', 1);
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        if (req.path === '/api/realtime/stream') return false;
        return compression.filter(req, res);
      },
    })
  );
  app.use(express.json({ limit: '6mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    next();
  });

  app.use('/api', (req, res, next) => {
    if (req.path === '/realtime/stream') {
      next();
      return;
    }
    const p = req.path;
    const isPrivatePath =
      p.startsWith('/auth') ||
      p.startsWith('/wallet') ||
      p.startsWith('/payments') ||
      p.startsWith('/dating') ||
      p.startsWith('/chat') ||
      p.startsWith('/admin') ||
      p.startsWith('/limits') ||
      p.startsWith('/saved') ||
      p.startsWith('/my-listings') ||
      p.startsWith('/sponsored/my-stats');

    if (isPrivatePath || req.method !== 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      next();
      return;
    }

    if (p === '/meta' || p === '/config/public' || p.startsWith('/locations')) {
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    } else if (
      p === '/jobs' ||
      p === '/market' ||
      p === '/houses' ||
      p === '/social/feed' ||
      p.startsWith('/users/')
    ) {
      res.setHeader('Vary', 'Authorization');
      if (req.headers.authorization) {
        res.setHeader('Cache-Control', 'private, no-store');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
    }
    next();
  });

  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    keyPrefix: 'auth',
    message: 'Too many authentication attempts. Please wait a few minutes and try again.',
  });

  const recoveryRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
    keyPrefix: 'recovery',
    message: 'Too many password recovery attempts. Please wait before trying again.',
  });

  const apiWriteRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 80,
    keyPrefix: 'api-write',
    message: 'You are sending requests too quickly. Please slow down briefly.',
  });

  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      apiWriteRateLimiter(req, res, next);
      return;
    }
    next();
  });

  // ============================================================================
  // Public Metadata & Feed Routes
  // ============================================================================
  app.get('/api/meta', async (_req, res) => {
    try {
      const nowMs = Date.now();
      if (metaCache && metaCache.expiresAtMs > nowMs) {
        res.json(metaCache.payload);
        return;
      }

      await ensureSeeded();
      const [
        allCats,
        plans,
        pkgRows,
        paymentInstructions,
        datingEnabled,
        datingAllowHiv,
        siteName,
        siteTagline,
        siteLogo,
        siteFavicon,
        platformConfigSummary,
        blueVerificationPriceUsd,
        supportWhatsapp,
      ] = await Promise.all([
        db
          .select()
          .from(categories)
          .where(eq(categories.isActive, true))
          .orderBy(categories.sortOrder, categories.name),
        db
          .select()
          .from(sponsorshipPlans)
          .where(eq(sponsorshipPlans.isActive, true))
          .orderBy(sponsorshipPlans.durationDays),
        db
          .select()
          .from(datingPackages)
          .where(eq(datingPackages.isActive, true))
          .orderBy(datingPackages.priceUsd),
        getSettingValue(
          'payment_instructions',
          'Pay securely via Paynow Zimbabwe or PayPal.'
        ),
        getSettingValue('dating_enabled', 'true'),
        getSettingValue('dating_allow_hiv_disclosure', 'true'),
        getSettingValue('site_name', 'BLUEYAD'),
        getSettingValue('site_tagline', 'CONNECT. DISCOVER. GROW.'),
        getSettingValue('site_logo', ''),
        getSettingValue('site_favicon', ''),
        getPublicPlatformConfigSummary(),
        getBlueVerificationPriceUsd(),
        getSupportWhatsappFromDb(),
      ]);

      const payload = {
        siteName: siteName || 'BLUEYAD',
        siteTagline: siteTagline || 'CONNECT. DISCOVER. GROW.',
        siteDescription: 'Your world. Your people. Your opportunities.',
        siteLogo: siteLogo || null,
        siteFavicon: siteFavicon || null,
        categories: {
          job: allCats.filter((c) => c.section === 'job').map((c) => c.name),
          market: allCats.filter((c) => c.section === 'market').map((c) => c.name),
          house: allCats.filter((c) => c.section === 'house').map((c) => c.name),
        },
        sponsorshipPlans: plans,
        datingPackages: pkgRows,
        datingEnabled: datingEnabled === 'true',
        datingAllowHivDisclosure: datingAllowHiv === 'true',
        paymentCapabilities: getGatewayCapabilities(),
        paymentInstructions,
        blueVerificationPriceUsd,
        supportWhatsapp,
        platformConfig: platformConfigSummary,
      };
      metaCache = { payload, expiresAtMs: nowMs + 20_000 };
      res.setHeader('Cache-Control', 'no-cache');
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load metadata.' });
    }
  });

  app.get('/api/branding/favicon', async (_req, res) => {
    try {
      const saved = await getSettingValue('site_favicon', '');
      const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
        (saved || '').trim()
      );
      if (!match) {
        res.redirect(302, '/favicon.png');
        return;
      }
      const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const buffer = Buffer.from(match[2], 'base64');
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.send(buffer);
    } catch {
      res.redirect(302, '/favicon.png');
    }
  });

  app.get('/api/jobs', async (req, res) => {
    try {
      const viewer = await resolveUserInternal(req).catch(() => null);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(48, Math.max(1, Number(req.query.limit) || 12));
      const result = await getPublicJobs({
        q: cleanText(req.query.q, 100),
        country: cleanText(req.query.country, 60),
        province: cleanText(req.query.province, 60),
        location: cleanText(req.query.location, 60),
        category: cleanText(req.query.category, 60),
        sort: cleanText(req.query.sort, 20),
        page,
        limit,
        viewerUserId: viewer?.id ?? null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch jobs.' });
    }
  });

  app.get('/api/market', async (req, res) => {
    try {
      const viewer = await resolveUserInternal(req).catch(() => null);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(48, Math.max(1, Number(req.query.limit) || 12));
      const result = await getPublicMarketItems({
        q: cleanText(req.query.q, 100),
        country: cleanText(req.query.country, 60),
        province: cleanText(req.query.province, 60),
        location: cleanText(req.query.location, 60),
        category: cleanText(req.query.category, 60),
        sort: cleanText(req.query.sort, 20),
        page,
        limit,
        viewerUserId: viewer?.id ?? null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch market items.' });
    }
  });

  app.get('/api/houses', async (req, res) => {
    try {
      const viewer = await resolveUserInternal(req).catch(() => null);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(48, Math.max(1, Number(req.query.limit) || 12));
      const result = await getPublicHouses({
        q: cleanText(req.query.q, 100),
        country: cleanText(req.query.country, 60),
        province: cleanText(req.query.province, 60),
        location: cleanText(req.query.location, 60),
        propertyType: cleanText(req.query.propertyType, 40),
        sort: cleanText(req.query.sort, 20),
        page,
        limit,
        viewerUserId: viewer?.id ?? null,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch houses.' });
    }
  });

  // Public suspicious listing reporting
  app.post('/api/reports', async (req, res) => {
    try {
      await ensureSeeded();
      const listingType = cleanText(req.body?.listingType, 20);
      const listingId = Number(req.body?.listingId);
      const reason = cleanText(req.body?.reason, 100);
      const details = cleanText(req.body?.details, 500) || null;

      if (
        !['job', 'market', 'house', 'dating', 'social'].includes(listingType) ||
        !Number.isInteger(listingId) ||
        listingId <= 0 ||
        !reason
      ) {
        res.status(400).json({ error: 'Please select a reason for this report.' });
        return;
      }

      let listingTitle = '';
      if (listingType === 'job') {
        const [row] = await db.select({ title: jobs.title }).from(jobs).where(eq(jobs.id, listingId)).limit(1);
        listingTitle = row?.title ?? '';
      } else if (listingType === 'market') {
        const [row] = await db
          .select({ title: marketItems.title })
          .from(marketItems)
          .where(eq(marketItems.id, listingId))
          .limit(1);
        listingTitle = row?.title ?? '';
      } else if (listingType === 'house') {
        const [row] = await db.select({ title: houses.title }).from(houses).where(eq(houses.id, listingId)).limit(1);
        listingTitle = row?.title ?? '';
      } else if (listingType === 'social') {
        const [row] = await db
          .select({ authorName: socialPosts.authorName, content: socialPosts.content })
          .from(socialPosts)
          .where(eq(socialPosts.id, listingId))
          .limit(1);
        listingTitle = row ? `Social by ${row.authorName}: ${row.content.slice(0, 45)}` : '';
      } else {
        const [row] = await db
          .select({ name: datingProfiles.displayName })
          .from(datingProfiles)
          .where(eq(datingProfiles.id, listingId))
          .limit(1);
        listingTitle = row ? `Singles: ${row.name}` : '';
      }

      if (!listingTitle) {
        res.status(404).json({ error: 'Listing not found.' });
        return;
      }

      const reporter = await resolveFirebaseUser(req);
      const reporterName = reporter?.fullName ?? 'Guest Visitor';

      const [created] = await db
        .insert(reports)
        .values({
          listingType,
          listingId,
          listingTitle,
          reporterUserId: reporter?.id ?? null,
          reporterName,
          reason,
          details,
        })
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: reporter ? String(reporter.id) : null,
        actorName: reporterName,
        action: 'listing_reported',
        targetType: listingType,
        targetId: String(listingId),
        summary: `${reporterName} reported ${listingType} "${listingTitle}" (${reason})`,
      });

      res.status(201).json({ ok: true, id: created.id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to submit report.' });
    }
  });

  // ============================================================================
  // User Sign Up, Sign In & Profile Onboarding
  // ============================================================================
  app.post('/api/auth/register', authRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const firstName = cleanText(req.body?.firstName, 40);
      const surname = cleanText(req.body?.surname, 40);
      const rawFullName = cleanText(req.body?.fullName, 80);
      let resolvedFirstName = firstName;
      let resolvedSurname = surname;
      if (!resolvedFirstName && rawFullName) {
        const parts = rawFullName.trim().split(/\s+/);
        resolvedFirstName = parts[0] || '';
        resolvedSurname = resolvedSurname || parts.slice(1).join(' ');
      }
      const fullName = [resolvedFirstName, resolvedSurname].filter(Boolean).join(' ').trim() || rawFullName;
      const email = cleanText(req.body?.email, 120).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const confirmPassword =
        typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : undefined;
      const rawPhone = cleanText(req.body?.phone, 30);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || rawPhone;
      const country = cleanText(req.body?.country, 60) || 'Zimbabwe';
      const city = cleanText(req.body?.city, 60) || 'Harare';
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, city);
      const suburb = cleanText(req.body?.suburb, 80);
      const preferredLanguage = normalizeLanguageCode(cleanText(req.body?.preferredLanguage, 12));
      const rawDatingOptIn = cleanText(req.body?.datingOptIn, 10).toLowerCase();
      const datingOptIn = ['yes', 'no', 'unset'].includes(rawDatingOptIn) ? rawDatingOptIn : 'unset';

      if (resolvedFirstName.length < 2) {
        res.status(400).json({ error: 'Please enter your first name (at least 2 characters).' });
        return;
      }
      if (resolvedSurname.length < 2) {
        res.status(400).json({ error: 'Please enter your surname (at least 2 characters).' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
        return;
      }
      if (confirmPassword !== undefined && confirmPassword !== password) {
        res.status(400).json({ error: 'Passwords do not match.' });
        return;
      }
      if (!isValidInternationalPhone(rawPhone) || !isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({
          error: 'Enter valid phone and WhatsApp numbers (e.g. 0771234567 or +263771234567 / +27821234567).',
        });
        return;
      }

      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(sql`LOWER(${users.email})`, email))
        .limit(1);

      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
        return;
      }

      const phone = normalizeInternationalPhone(rawPhone);
      const whatsapp = normalizeInternationalPhone(rawWhatsapp);
      const passwordHash = hashPassword(password);
      const uid = `local-${crypto.randomUUID()}`;

      const [created] = await db
        .insert(users)
        .values({
          uid,
          email,
          passwordHash,
          fullName,
          firstName: resolvedFirstName,
          surname: resolvedSurname,
          emailVerified: false,
          emailVerifiedAt: null,
          phone,
          whatsapp,
          country,
          province,
          city,
          suburb,
          locationManuallySet: Boolean(req.body?.country || req.body?.city),
          preferredLanguage,
          avatar: null,
          datingOptIn,
          verificationStatus: 'unverified',
          verificationBadgeStatus: 'not_verified',
          isBlueVerified: false,
          accountStatus: 'pending',
          accountApprovalStatus: 'pending',
        })
        .returning();

      // Issue cryptographically secure email verification link + 6-digit code (24h expiry)
      const { rawToken, tokenHash, rawCode, codeHash } = generateEmailVerificationToken();
      const verifyExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24);
      await db.insert(emailVerificationTokens).values({
        userId: created.id,
        email: created.email,
        tokenHash,
        codeHash,
        expiresAt: verifyExpiresAt,
      });

      const token = signUserToken({
        userId: created.id,
        uid: created.uid,
        email: created.email,
        tokenVersion: created.tokenVersion,
        rememberMe: Boolean(req.body?.rememberMe),
      });

      await recordVerificationHistory({
        userId: created.id,
        eventType: 'account_pending',
        actorType: 'system',
        actorName: 'BLUEYAD Registration',
        previousAccountStatus: null,
        newAccountStatus: 'pending',
        reason: 'New account registered; awaiting email verification to unlock posting.',
      });

      await logAudit({
        actorType: 'user',
        actorId: String(created.id),
        actorName: created.fullName,
        action: 'user_registered',
        targetType: 'user',
        targetId: String(created.id),
        summary: `${created.fullName} registered a new account (${city}) — email verification issued`,
      });

      const baseUrl = resolveBaseUrlFromRequest(
        req.headers.origin as string | undefined,
        req.headers.host,
        req.protocol
      );
      const verifyUrl = `${baseUrl}/?verifyEmailToken=${encodeURIComponent(rawToken)}`;
      const emailConfigured = isEmailDeliveryConfigured();
      let emailVerificationStatus: 'delivered' | 'skipped_not_configured' | 'failed' =
        emailConfigured ? 'delivered' : 'skipped_not_configured';

      try {
        const verifyMail = buildEmailVerificationEmail({
          name: resolvedFirstName,
          email: created.email,
          verifyUrl,
          verifyCode: rawCode,
          expiresHours: 24,
        });
        const emailRes = await dispatchExternalEmail({
          to: created.email,
          subject: verifyMail.subject,
          text: verifyMail.text,
          html: verifyMail.html,
        });
        emailVerificationStatus = emailRes.status;
        await db.insert(notificationDeliveryLogs).values({
          notificationId: null,
          userId: created.id,
          channel: 'email',
          recipient: created.email,
          status: emailRes.status,
          provider: emailRes.provider,
          detail: `Email verification: ${emailRes.detail}`,
        });
      } catch (err) {
        emailVerificationStatus = 'failed';
        console.error('Email verification dispatch error:', err);
      }

      res.status(201).json({
        token,
        user: toPublicUser(created),
        notifications: [],
        unreadCount: 0,
        emailConfigured,
        emailVerificationSent: emailVerificationStatus === 'delivered',
        emailVerificationStatus,
        message:
          emailVerificationStatus === 'delivered'
            ? 'Account created! We sent a verification link and 6-digit code to your email address. Verify your email to start posting right away.'
            : emailConfigured
              ? 'Account created, but we could not send the verification email right now. Please use Resend Verification Email from your dashboard.'
              : 'Account created! Outbound email delivery is not configured yet—ask an administrator to set SMTP or Resend credentials, then click Resend Verification Email.',
      });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/login', authRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const identifier = cleanText(req.body?.identifier ?? req.body?.email, 120);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!identifier || !password) {
        res.status(400).json({ error: 'Email or phone number and password are required.' });
        return;
      }

      const lockKey = `${getClientIp(req)}:${identifier.toLowerCase()}`;
      const lockCheck = checkLoginLockout(lockKey);
      if (lockCheck.locked) {
        res.status(429).json({
          error: `Too many failed sign-in attempts. Please wait ${Math.ceil(lockCheck.retryAfterSec / 60)} minute(s) or use Forgot Password.`,
        });
        return;
      }

      let userRow: DbUser | undefined;
      if (identifier.includes('@')) {
        const [found] = await db
          .select()
          .from(users)
          .where(eq(sql`LOWER(${users.email})`, identifier.toLowerCase()))
          .limit(1);
        userRow = found;
      } else if (isValidInternationalPhone(identifier)) {
        const normalized = normalizeInternationalPhone(identifier);
        const [found] = await db
          .select()
          .from(users)
          .where(or(eq(users.phone, normalized), eq(users.whatsapp, normalized)))
          .limit(1);
        userRow = found;
      }

      if (!userRow || !userRow.passwordHash || !verifyPassword(password, userRow.passwordHash)) {
        recordFailedLoginAttempt(lockKey);
        res.status(401).json({
          error:
            'Invalid email, phone number, or password. If you created your account with Google, tap Continue with Google.',
        });
        return;
      }

      if (
        resolveAccountApprovalStatus(userRow) === 'suspended' ||
        userRow.accountStatus === 'suspended'
      ) {
        res.status(403).json({
          error: userRow.accountStatusReason
            ? `Your account has been suspended by an administrator. Reason: ${userRow.accountStatusReason}`
            : 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_SUSPENDED',
        });
        return;
      }

      clearFailedLoginAttempts(lockKey);

      const [userNotifs, userWalletTxs] = await Promise.all([
        db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, userRow.id))
          .orderBy(desc(notifications.createdAt))
          .limit(30),
        db
          .select()
          .from(walletTransactions)
          .where(eq(walletTransactions.userId, userRow.id))
          .orderBy(desc(walletTransactions.createdAt))
          .limit(20),
      ]);

      const rememberMe = Boolean(req.body?.rememberMe);
      const token = signUserToken({
        userId: userRow.id,
        uid: userRow.uid,
        email: userRow.email,
        tokenVersion: userRow.tokenVersion,
        rememberMe,
      });

      if (isUserAccountApproved(userRow) && (!userRow.avatar || !userRow.avatar.trim())) {
        void maybeSendProfilePhotoReminder(userRow.id);
      }

      res.json({
        token,
        rememberMe,
        user: toPublicUser(userRow),
        notifications: userNotifs,
        unreadCount: userNotifs.filter((n) => !n.isRead).length,
        walletTransactions: userWalletTxs,
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Failed to sign in.' });
    }
  });

  // Email Verification (strictly separate from Admin-only Blue Verified Badge)
  const handleVerifyEmail = async (req: express.Request, res: express.Response) => {
    try {
      await ensureSeeded();
      const rawToken = cleanText(req.body?.token ?? req.query?.token, 128);
      const rawCode = cleanText(req.body?.code, 12).replace(/\s+/g, '');
      const rawEmail = cleanText(req.body?.email, 120).toLowerCase();

      if (!rawToken && !(rawCode && rawEmail)) {
        res.status(400).json({
          ok: false,
          code: 'MISSING_TOKEN',
          error: 'Please provide a valid verification link or your email and 6-digit code.',
        });
        return;
      }

      let tokenRow: typeof emailVerificationTokens.$inferSelect | undefined;
      if (rawToken) {
        const tokenHash = hashResetToken(rawToken);
        const [found] = await db
          .select()
          .from(emailVerificationTokens)
          .where(eq(emailVerificationTokens.tokenHash, tokenHash))
          .limit(1);
        tokenRow = found;
      } else {
        if (!/^\d{6}$/.test(rawCode)) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_CODE',
            error: 'Please enter the 6-digit numeric verification code from your email.',
          });
          return;
        }
        const codeHash = hashEmailVerificationCode(rawCode);
        const [found] = await db
          .select()
          .from(emailVerificationTokens)
          .where(
            and(
              eq(sql`LOWER(${emailVerificationTokens.email})`, rawEmail),
              eq(emailVerificationTokens.codeHash, codeHash)
            )
          )
          .orderBy(desc(emailVerificationTokens.createdAt))
          .limit(1);
        tokenRow = found;
      }

      if (!tokenRow) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_INVALID',
          error: 'This verification link or code is invalid. Please request a new verification email.',
        });
        return;
      }

      if (tokenRow.usedAt) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_USED',
          error: 'This verification link or code has already been used.',
        });
        return;
      }

      const now = new Date();
      if (tokenRow.expiresAt.getTime() < now.getTime()) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_EXPIRED',
          error: 'This verification link has expired. Please request a new verification email from your dashboard.',
        });
        return;
      }

      const txResult = await db.transaction(async (tx) => {
        const [consumed] = await tx
          .update(emailVerificationTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(emailVerificationTokens.id, tokenRow!.id),
              sql`${emailVerificationTokens.usedAt} IS NULL`
            )
          )
          .returning();
        if (!consumed) return null;

        // Mark any other unused verification tokens for this user as consumed
        await tx
          .update(emailVerificationTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(emailVerificationTokens.userId, consumed.userId),
              sql`${emailVerificationTokens.usedAt} IS NULL`
            )
          );

        // STRICT SEPARATION: never touch isBlueVerified or verificationBadgeStatus!
        // Email verification unlocks posting automatically for non-suspended, non-rejected accounts.
        const [existingUser] = await tx
          .select({
            accountStatus: users.accountStatus,
            accountApprovalStatus: users.accountApprovalStatus,
            accountApprovedAt: users.accountApprovedAt,
          })
          .from(users)
          .where(eq(users.id, consumed.userId))
          .limit(1);
        const existingApproval = existingUser
          ? resolveAccountApprovalStatus(existingUser)
          : 'pending';
        const canAutoApprove =
          existingApproval !== 'suspended' &&
          existingApproval !== 'rejected' &&
          existingUser?.accountStatus !== 'suspended' &&
          existingUser?.accountStatus !== 'rejected';

        const [updatedUser] = await tx
          .update(users)
          .set({
            emailVerified: true,
            emailVerifiedAt: now,
            ...(canAutoApprove
              ? {
                  accountStatus: 'active',
                  accountApprovalStatus: 'approved',
                  accountApprovedAt: existingUser?.accountApprovedAt ?? now,
                }
              : {}),
            updatedAt: now,
          })
          .where(eq(users.id, consumed.userId))
          .returning();

        return updatedUser ?? null;
      });

      if (!txResult) {
        res.status(400).json({
          ok: false,
          code: 'TOKEN_USED',
          error: 'This verification link or code has already been used.',
        });
        return;
      }

      await logAudit({
        actorType: 'user',
        actorId: String(txResult.id),
        actorName: txResult.fullName,
        action: 'email_verified',
        targetType: 'user',
        targetId: String(txResult.id),
        summary: `${txResult.fullName} verified their email address (${txResult.email}) and unlocked posting. Blue badge unchanged.`,
      });

      res.json({
        ok: true,
        user: toPublicUser(txResult),
        message: 'Your email address is verified and you can start posting right away! (The optional Blue Verified Badge is reviewed separately by administrators.)',
      });
    } catch (err) {
      console.error('Verify email error:', err);
      res.status(500).json({ ok: false, error: 'Failed to verify email address.' });
    }
  };

  app.get('/api/auth/verify-email', recoveryRateLimiter, handleVerifyEmail);
  app.post('/api/auth/verify-email', recoveryRateLimiter, handleVerifyEmail);

  app.post(
    '/api/auth/resend-verification',
    requireUserSession,
    recoveryRateLimiter,
    async (req: AuthedUserRequest, res) => {
      try {
        const user = req.currentUser!;
        if (user.emailVerified) {
          res.status(400).json({ ok: false, error: 'Your email address is already verified.' });
          return;
        }
        const now = new Date();
        const { rawToken, tokenHash, rawCode, codeHash } = generateEmailVerificationToken();
        const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24); // 24 hours

        await db.transaction(async (tx) => {
          await tx
            .update(emailVerificationTokens)
            .set({ usedAt: now })
            .where(
              and(
                eq(emailVerificationTokens.userId, user.id),
                sql`${emailVerificationTokens.usedAt} IS NULL`
              )
            );
          await tx.insert(emailVerificationTokens).values({
            userId: user.id,
            email: user.email,
            tokenHash,
            codeHash,
            expiresAt,
          });
        });

        const baseUrl = resolveBaseUrlFromRequest(
          req.headers.origin as string | undefined,
          req.headers.host,
          req.protocol
        );
        const verifyUrl = `${baseUrl}/?verifyEmailToken=${encodeURIComponent(rawToken)}`;
        const mail = buildEmailVerificationEmail({
          name: user.firstName || user.fullName,
          email: user.email,
          verifyUrl,
          verifyCode: rawCode,
          expiresHours: 24,
        });
        const emailRes = await dispatchExternalEmail({
          to: user.email,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        });

        await db.insert(notificationDeliveryLogs).values({
          notificationId: null,
          userId: user.id,
          channel: 'email',
          recipient: user.email,
          status: emailRes.status,
          provider: emailRes.provider,
          detail: `Resend verification: ${emailRes.detail}`,
        });

        const emailConfigured = isEmailDeliveryConfigured();
        if (emailRes.status !== 'delivered') {
          res.status(emailConfigured ? 502 : 503).json({
            ok: false,
            emailConfigured,
            deliveryStatus: emailRes.status,
            error: emailConfigured
              ? `Could not send verification email right now: ${emailRes.detail}`
              : 'Outbound email is not configured on the server yet. An administrator must add SMTP or Resend credentials to deliver verification emails.',
          });
          return;
        }

        res.json({
          ok: true,
          emailConfigured,
          deliveryStatus: emailRes.status,
          message: `A fresh verification link and 6-digit code were sent to ${user.email}.`,
        });
      } catch (err) {
        console.error('Resend verification error:', err);
        res.status(500).json({ ok: false, error: 'Could not resend verification email.' });
      }
    }
  );

  // Forgot Password & Account Recovery (never discloses whether an email exists)
  app.post('/api/auth/forgot-password', recoveryRateLimiter, async (req, res) => {
    const genericMessage =
      'If an account matching that email address exists, password recovery instructions have been issued.';
    try {
      await ensureSeeded();
      const email = cleanText(req.body?.email, 120).toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      const [userRow] = await db
        .select()
        .from(users)
        .where(eq(sql`LOWER(${users.email})`, email))
        .limit(1);

      if (!userRow || userRow.accountStatus === 'suspended') {
        res.json({
          ok: true,
          message: genericMessage,
          emailConfigured: isEmailDeliveryConfigured(),
        });
        return;
      }

      const { rawToken, tokenHash } = generateResetToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 1000 * 60 * 120); // 2 hours

      await db.transaction(async (tx) => {
        // Invalidate any prior unused reset tokens for this user
        await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.userId, userRow.id), sql`${passwordResetTokens.usedAt} IS NULL`));

        await tx.insert(passwordResetTokens).values({
          userId: userRow.id,
          email: userRow.email,
          tokenHash,
          expiresAt,
        });
      });

      const baseUrl = resolveBaseUrlFromRequest(
        req.headers.origin as string | undefined,
        req.headers.host,
        req.protocol
      );

      const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(rawToken)}`;
      const resetMail = buildPasswordResetEmail({
        name: userRow.fullName,
        resetUrl,
        resetCode: rawToken,
        isAdmin: false,
      });
      const emailResult = await dispatchExternalEmail({
        to: userRow.email,
        subject: resetMail.subject,
        text: resetMail.text,
        html: resetMail.html,
      });

      await db.insert(notificationDeliveryLogs).values({
        notificationId: null,
        userId: userRow.id,
        channel: 'email',
        recipient: userRow.email,
        status: emailResult.status,
        provider: emailResult.provider,
        detail: `Password recovery: ${emailResult.detail}`,
      });

      await logAudit({
        actorType: 'user',
        actorId: String(userRow.id),
        actorName: userRow.fullName,
        action: 'password_recovery_requested',
        targetType: 'user',
        targetId: String(userRow.id),
        summary: `Password recovery requested for ${userRow.email} (email channel: ${emailResult.status})`,
      });

      res.json({
        ok: true,
        message: genericMessage,
        emailConfigured: isEmailDeliveryConfigured(),
      });
    } catch (err) {
      console.error('Forgot password error:', err);
      res.status(500).json({ error: 'Unable to process recovery request right now.' });
    }
  });

  app.post('/api/auth/reset-password', recoveryRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const rawToken = cleanText(req.body?.token, 200);
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (!rawToken || rawToken.length < 16) {
        res.status(400).json({ error: 'Enter a valid password recovery token.' });
        return;
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
        return;
      }

      const tokenHash = hashResetToken(rawToken);
      const now = new Date();

      const resetOutcome = await db.transaction(async (tx) => {
        const [tokenRow] = await tx
          .select()
          .from(passwordResetTokens)
          .where(eq(passwordResetTokens.tokenHash, tokenHash))
          .limit(1);

        if (!tokenRow || tokenRow.usedAt !== null || tokenRow.expiresAt <= now) {
          return { valid: false as const };
        }

        const [targetUser] = await tx
          .select()
          .from(users)
          .where(eq(users.id, tokenRow.userId))
          .limit(1);

        if (!targetUser || targetUser.accountStatus === 'suspended') {
          return { valid: false as const };
        }

        // Mark token used atomically (prevents reuse under concurrent calls)
        const [consumed] = await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.id, tokenRow.id), sql`${passwordResetTokens.usedAt} IS NULL`))
          .returning();

        if (!consumed) {
          return { valid: false as const };
        }

        const passwordHash = hashPassword(newPassword);
        const [updatedUser] = await tx
          .update(users)
          .set({
            passwordHash,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: now,
          })
          .where(eq(users.id, targetUser.id))
          .returning();

        return { valid: true as const, user: updatedUser };
      });

      if (!resetOutcome.valid || !resetOutcome.user) {
        res.status(400).json({
          error: 'This recovery token is invalid, expired, or has already been used. Please request a new one.',
        });
        return;
      }

      await notifyUser({
        userId: resetOutcome.user.id,
        title: 'Password Updated',
        message:
          'Your BLUEYAD password was reset and previous active sessions were signed out for your security.',
        category: 'account',
      });

      await logAudit({
        actorType: 'user',
        actorId: String(resetOutcome.user.id),
        actorName: resetOutcome.user.fullName,
        action: 'password_reset_completed',
        targetType: 'user',
        targetId: String(resetOutcome.user.id),
        summary: `${resetOutcome.user.fullName} completed password recovery and rotated active sessions`,
      });

      res.json({
        ok: true,
        message: 'Your password has been updated. All previous sessions have been signed out—please sign in with your new password.',
      });
    } catch (err) {
      console.error('Reset password error:', err);
      res.status(500).json({ error: 'Could not reset password right now.' });
    }
  });

  // Change Password for authenticated users (also lets Google-only users set an initial backup password)
  app.post('/api/auth/change-password', requireUserSession, recoveryRateLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const currentUser = req.currentUser!;
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
        return;
      }

      if (currentUser.passwordHash) {
        if (!currentPassword) {
          res.status(400).json({ error: 'Enter your current password to continue.' });
          return;
        }
        if (!verifyPassword(currentPassword, currentUser.passwordHash)) {
          res.status(401).json({ error: 'Your current password is incorrect.' });
          return;
        }
        if (currentPassword === newPassword) {
          res.status(400).json({ error: 'Choose a new password different from your current password.' });
          return;
        }
      }

      const nextHash = hashPassword(newPassword);
      const [updatedUser] = await db
        .update(users)
        .set({
          passwordHash: nextHash,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, currentUser.id))
        .returning();

      const freshToken = signUserToken({
        userId: updatedUser.id,
        uid: updatedUser.uid,
        email: updatedUser.email,
        tokenVersion: updatedUser.tokenVersion,
      });

      await notifyUser({
        userId: updatedUser.id,
        title: currentUser.passwordHash ? 'Password Changed' : 'Backup Password Added',
        message:
          'Your BLUEYAD password was updated and older credential sessions were signed out for your security.',
        category: 'account',
      });

      await logAudit({
        actorType: 'user',
        actorId: String(updatedUser.id),
        actorName: updatedUser.fullName,
        action: currentUser.passwordHash ? 'password_changed' : 'password_set',
        targetType: 'user',
        targetId: String(updatedUser.id),
        summary: `${updatedUser.fullName} updated their account password`,
      });

      res.json({
        ok: true,
        token: freshToken,
        user: toPublicUser(updatedUser),
        message: currentUser.passwordHash
          ? 'Your password has been updated. Other credential sessions were signed out.'
          : 'Backup password saved! You can now sign in with email or phone too.',
      });
    } catch (err) {
      console.error('Change password error:', err);
      res.status(500).json({ error: 'Could not update your password right now.' });
    }
  });

  // ============================================================================
  // Authenticated User Profile, Listings & Sponsorship Requests
  // ============================================================================
  app.get('/api/auth/me', requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const [userNotifs, userWalletTxs] = await Promise.all([
        db
          .select()
          .from(notifications)
          .where(eq(notifications.userId, user.id))
          .orderBy(desc(notifications.createdAt))
          .limit(30),
        db
          .select()
          .from(walletTransactions)
          .where(eq(walletTransactions.userId, user.id))
          .orderBy(desc(walletTransactions.createdAt))
          .limit(20),
      ]);

      res.json({
        user: {
          ...toPublicUser(user),
          impersonatedBy: req.impersonatedBy ?? null,
        },
        notifications: userNotifs,
        unreadCount: userNotifs.filter((n) => !n.isRead).length,
        walletTransactions: userWalletTxs,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  app.put('/api/auth/profile', requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const reqFirstName =
        req.body?.firstName !== undefined ? cleanText(req.body.firstName, 40) : user.firstName;
      const reqSurname =
        req.body?.surname !== undefined ? cleanText(req.body.surname, 40) : user.surname;
      const fullName =
        req.body?.firstName !== undefined || req.body?.surname !== undefined
          ? [reqFirstName, reqSurname].filter(Boolean).join(' ').trim() || user.fullName
          : req.body?.fullName !== undefined
            ? cleanText(req.body.fullName, 80)
            : user.fullName;
      let firstName = reqFirstName;
      let surname = reqSurname;
      if (!firstName && fullName) {
        const parts = fullName.split(/\s+/);
        firstName = parts[0] || '';
        surname = surname || parts.slice(1).join(' ');
      }
      const rawPhone =
        req.body?.phone !== undefined ? cleanText(req.body.phone, 30) : user.phone;
      const rawWhatsapp =
        req.body?.whatsapp !== undefined
          ? cleanText(req.body.whatsapp, 30) || rawPhone
          : req.body?.phone !== undefined
            ? rawPhone
            : user.whatsapp || rawPhone;
      const country = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const city =
        req.body?.city !== undefined ? cleanText(req.body.city, 60) : user.city;
      const province =
        req.body?.province !== undefined
          ? cleanText(req.body.province, 60) || findProvinceByCity(country, city)
          : req.body?.city !== undefined
            ? findProvinceByCity(country, city)
            : user.province || findProvinceByCity(country, city);
      const locationManuallySet =
        req.body?.city !== undefined ||
        req.body?.country !== undefined ||
        req.body?.province !== undefined ||
        req.body?.suburb !== undefined
          ? true
          : user.locationManuallySet;
      const suburb = req.body?.suburb !== undefined ? cleanText(req.body.suburb, 80) : user.suburb;
      const preferredLanguage =
        req.body?.preferredLanguage !== undefined
          ? normalizeLanguageCode(cleanText(req.body.preferredLanguage, 12))
          : user.preferredLanguage;
      const autoTranslateChat =
        typeof req.body?.autoTranslateChat === 'boolean'
          ? req.body.autoTranslateChat
          : user.autoTranslateChat;
      const rawBio = req.body?.bio;
      const bio =
        rawBio !== undefined ? (cleanText(rawBio, 400) || null) : user.bio ?? null;
      const avatarInput = req.body?.avatar;
      let avatar = user.avatar;
      if (avatarInput === null || avatarInput === '') {
        avatar = null;
      } else if (avatarInput !== undefined) {
        const validated = sanitizeImageValue(avatarInput);
        if (!validated) {
          res.status(400).json({ error: 'Invalid or oversized profile image. Use a compressed JPG, PNG, or WebP.' });
          return;
        }
        avatar = validated;
      }

      if (fullName.length < 2) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      if (!isValidInternationalPhone(rawPhone) || !isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({
          error: 'Enter valid phone and WhatsApp numbers (e.g. 0771234567 or +263771234567 / +27821234567).',
        });
        return;
      }
      if (!city) {
        res.status(400).json({ error: 'Please select your city or location.' });
        return;
      }

      const phone = normalizeInternationalPhone(rawPhone);
      const whatsapp = normalizeInternationalPhone(rawWhatsapp);
      const rawDatingOptIn = cleanText(req.body?.datingOptIn, 10).toLowerCase();
      const datingOptIn = ['yes', 'no', 'unset'].includes(rawDatingOptIn)
        ? rawDatingOptIn
        : user.datingOptIn;

      // Security: strictly allowlist user-editable fields. Never allow self-modifying verification or account status.
      const [updated] = await db
        .update(users)
        .set({
          fullName,
          firstName,
          surname,
          phone,
          whatsapp,
          country,
          province,
          city,
          suburb,
          locationManuallySet,
          preferredLanguage,
          autoTranslateChat,
          bio,
          avatar,
          datingOptIn,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      await Promise.all([
        db.update(jobs).set({ authorName: fullName }).where(eq(jobs.userId, user.id)),
        db.update(marketItems).set({ authorName: fullName }).where(eq(marketItems.userId, user.id)),
        db.update(houses).set({ authorName: fullName }).where(eq(houses.userId, user.id)),
        db
          .update(socialPosts)
          .set({ authorName: fullName, authorAvatar: avatar })
          .where(eq(socialPosts.userId, user.id)),
        db
          .update(socialComments)
          .set({ authorName: fullName, authorAvatar: avatar })
          .where(eq(socialComments.userId, user.id)),
      ]);

      // Auto-publish new/changed main profile picture as a Social post (never touches private Singles photos)
      const avatarChanged = Boolean(avatar) && avatar !== user.avatar;
      const canPublishAvatarPost =
        avatarChanged &&
        (updated.emailVerified || updated.isBlueVerified || isUserAccountApproved(updated)) &&
        updated.accountStatus !== 'suspended' &&
        updated.accountStatus !== 'rejected' &&
        resolveAccountApprovalStatus(updated) !== 'suspended' &&
        resolveAccountApprovalStatus(updated) !== 'rejected';

      let profilePostCreated = false;
      if (canPublishAvatarPost && avatar) {
        try {
          const [createdPost] = await db
            .insert(socialPosts)
            .values({
              userId: updated.id,
              authorName: fullName,
              authorAvatar: avatar,
              country: country || 'Zimbabwe',
              province: province || '',
              location: city || 'Harare',
              category: 'profile_photo',
              content: `${fullName} updated their profile picture.`,
              whatsapp: '',
              imageUrl: avatar,
              mediaJson: [{ type: 'image', url: avatar }],
              isApproved: true,
            })
            .returning();

          if (createdPost) {
            profilePostCreated = true;
            const extImg = externalizeImageUrl(avatar);
            emitRealtimeEvent({
              type: 'post:created',
              payload: {
                item: {
                  id: `social:${createdPost.id}`,
                  itemType: 'social',
                  targetId: createdPost.id,
                  authorId: updated.id,
                  authorName: fullName,
                  authorAvatar: extImg,
                  authorVerified: isUserBlueVerified(updated),
                  country: createdPost.country,
                  province: createdPost.province,
                  location: createdPost.location,
                  categoryLabel: 'Profile Picture',
                  title: '',
                  content: createdPost.content,
                  whatsapp: null,
                  whatsappUrl: null,
                  images: extImg ? [extImg] : [],
                  media: extImg ? [{ type: 'image', url: extImg }] : [],
                  linkPreview: null,
                  createdAt: createdPost.createdAt.toISOString(),
                  isSponsored: false,
                  likesCount: 0,
                  commentsCount: 0,
                  sharesCount: 0,
                  viewsCount: 0,
                  likedByMe: false,
                  meta: {},
                },
              },
            });
          }
        } catch (postErr) {
          console.error('Failed to auto-publish profile picture post:', postErr);
        }
      }

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: fullName,
        action: 'profile_updated',
        targetType: 'user',
        targetId: String(user.id),
        summary: `${fullName} updated their profile (${city})${profilePostCreated ? ' and shared profile picture on Social' : ''}`,
      });

      res.json({ user: toPublicUser(updated), profilePostCreated });
    } catch {
      res.status(500).json({ error: 'Failed to update profile.' });
    }
  });

  app.post('/api/auth/request-verification', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      if (isUserBlueVerified(user)) {
        res.status(400).json({ error: 'Your account already has an active blue verified badge.' });
        return;
      }
      if (user.verificationBadgeStatus === 'id_submitted' || user.verificationBadgeStatus === 'pending') {
        res.status(400).json({ error: 'Your verification request is already under review.' });
        return;
      }
      if (!user.fullName || !isValidInternationalPhone(user.whatsapp) || !user.city) {
        res.status(400).json({
          error: 'Please save your full name, WhatsApp number, and city in your profile before requesting verification.',
        });
        return;
      }

      const [updated] = await db
        .update(users)
        .set({
          verificationBadgeStatus: 'pending',
          verificationStatus: 'pending',
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'verification_requested',
        targetType: 'user',
        targetId: String(user.id),
        summary: `${user.fullName} requested blue badge verification (prompted to submit ID or pay)`,
      });

      res.json({
        user: toPublicUser(updated),
        message: 'To receive a blue verified badge, please submit ID verification documents or complete paid verification.',
      });
    } catch {
      res.status(500).json({ error: 'Could not submit verification request.' });
    }
  });

  app.post('/api/auth/notifications/read', requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      await db.update(notifications).set({ isRead: true }).where(eq(notifications.userId, user.id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update notifications.' });
    }
  });

  app.post('/api/auth/notifications/:id/read', requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const notifId = Number(req.params.id);
      if (!Number.isInteger(notifId) || notifId <= 0) {
        res.status(400).json({ error: 'Invalid notification ID.' });
        return;
      }
      const updated = await db
        .update(notifications)
        .set({ isRead: true })
        .where(and(eq(notifications.id, notifId), eq(notifications.userId, user.id)))
        .returning({ id: notifications.id });
      if (updated.length === 0) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }
      res.json({ ok: true, id: notifId });
    } catch {
      res.status(500).json({ error: 'Failed to mark notification as read.' });
    }
  });

  app.delete('/api/auth/notifications/read', requireUserSession, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const deleted = await db
        .delete(notifications)
        .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, true)))
        .returning({ id: notifications.id });
      res.json({ ok: true, deletedCount: deleted.length });
    } catch {
      res.status(500).json({ error: 'Failed to clear read notifications.' });
    }
  });

  // Public Legal Pages
  app.get('/api/legal', async (_req, res) => {
    try {
      const pages = await getLegalPagesFromDb();
      res.json({ pages });
    } catch {
      res.status(500).json({ error: 'Failed to load legal pages.' });
    }
  });

  app.get('/api/legal/:slug', async (req, res) => {
    try {
      const slug = cleanText(req.params.slug, 30).toLowerCase();
      if (!isValidLegalSlug(slug)) {
        res.status(404).json({ error: 'Legal page not found.' });
        return;
      }
      const pages = await getLegalPagesFromDb();
      const page = pages.find((p) => p.slug === slug);
      res.json({ page });
    } catch {
      res.status(500).json({ error: 'Failed to load legal page.' });
    }
  });

  app.get('/api/my-listings', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      await expireStaleSponsorships();
      const user = req.currentUser!;
      const [myJobs, myMarket, myHouses, myPayments] = await Promise.all([
        db.select().from(jobs).where(eq(jobs.userId, user.id)).orderBy(desc(jobs.createdAt)),
        db.select().from(marketItems).where(eq(marketItems.userId, user.id)).orderBy(desc(marketItems.createdAt)),
        db.select().from(houses).where(eq(houses.userId, user.id)).orderBy(desc(houses.createdAt)),
        db
          .select()
          .from(sponsorshipPayments)
          .where(eq(sponsorshipPayments.userId, user.id))
          .orderBy(desc(sponsorshipPayments.createdAt)),
      ]);

      res.json({
        jobs: myJobs.map((j) => ({ ...j, isVerified: isUserBlueVerified(user) })),
        market: myMarket.map((m) => ({ ...m, isVerified: isUserBlueVerified(user) })),
        houses: myHouses.map((h) => ({ ...h, isVerified: isUserBlueVerified(user) })),
        sponsorshipPayments: myPayments,
      });
    } catch {
      res.status(500).json({ error: 'Could not load your listings.' });
    }
  });

  // Jobs CRUD (Users post into pending approval; edits reset to pending approval)
  app.post('/api/jobs', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const quotaCheck = await checkActionQuota(user, 'listing');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }

      const title = cleanText(req.body?.title, 120);
      const employer = cleanText(req.body?.employer, 100);
      const description = cleanText(req.body?.description, 2500);
      const requirements = cleanText(req.body?.requirements, 1500);
      const salary = cleanText(req.body?.salary, 80) || null;
      const employmentTypeRaw = cleanText(req.body?.employmentType, 30);
      const employmentType = VALID_EMPLOYMENT_TYPES.has(employmentTypeRaw) ? employmentTypeRaw : 'Full-time';
      const category = cleanText(req.body?.category, 60) || 'Sales & Retail';
      const country = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const location = cleanText(req.body?.location, 60);
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, location) || user.province || '';
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || user.whatsapp;

      if (!title || !employer || !description || !requirements || !location) {
        res.status(400).json({ error: 'Please complete title, employer, description, requirements, and location.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const expiryDays = Number(await getSettingValue('listing_expiry_days', String(DEFAULT_EXPIRY_DAYS))) || 30;
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * expiryDays);

      const [created] = await db
        .insert(jobs)
        .values({
          userId: user.id,
          authorUid: user.uid,
          authorName: user.fullName,
          title,
          employer,
          description,
          requirements,
          salary,
          employmentType,
          category,
          country,
          province,
          location,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          lifecycleStatus: 'active',
          isSponsored: false,
          expiresAt,
        })
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'job_submitted',
        targetType: 'job',
        targetId: String(created.id),
        summary: `${user.fullName} submitted job "${title}" for approval`,
      });

      res.status(201).json({ item: created });
    } catch {
      res.status(500).json({ error: 'Failed to submit job listing.' });
    }
  });

  app.put('/api/jobs/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const [existing] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Job listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only edit your own job posts.' });
        return;
      }

      const title = cleanText(req.body?.title, 120);
      const employer = cleanText(req.body?.employer, 100);
      const description = cleanText(req.body?.description, 2500);
      const requirements = cleanText(req.body?.requirements, 1500);
      const salary = cleanText(req.body?.salary, 80) || null;
      const employmentTypeRaw = cleanText(req.body?.employmentType, 30);
      const employmentType = VALID_EMPLOYMENT_TYPES.has(employmentTypeRaw)
        ? employmentTypeRaw
        : existing.employmentType;
      const category = cleanText(req.body?.category, 60) || existing.category;
      const location = cleanText(req.body?.location, 60);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30);

      if (!title || !employer || !description || !requirements || !location) {
        res.status(400).json({ error: 'All required job fields must be completed.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const [updated] = await db
        .update(jobs)
        .set({
          title,
          employer,
          description,
          requirements,
          salary,
          employmentType,
          category,
          location,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          moderationReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(jobs.id, id), eq(jobs.userId, user.id)))
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'job_edited',
        targetType: 'job',
        targetId: String(id),
        summary: `${user.fullName} edited job "${title}" (returned to pending approval)`,
      });

      res.json({ item: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update job listing.' });
    }
  });

  app.delete('/api/jobs/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const [existing] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Job listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only delete your own job posts.' });
        return;
      }
      await db.delete(jobs).where(and(eq(jobs.id, id), eq(jobs.userId, user.id)));
      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'job_deleted',
        targetType: 'job',
        targetId: String(id),
        summary: `${user.fullName} deleted job "${existing.title}"`,
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete job listing.' });
    }
  });

  app.post('/api/jobs/:id/apply-notify', requireUserAuth, apiWriteRateLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const [job] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
      if (!job) {
        res.status(404).json({ error: 'Job listing not found.' });
        return;
      }
      if (job.userId && job.userId !== user.id) {
        await notifyUser({
          userId: job.userId,
          title: 'New Job Application Interest',
          message: `${user.fullName} clicked Apply on your job "${job.title}".`,
          category: 'social',
          sendExternal: false,
        });
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to record job application.' });
    }
  });

  // Market CRUD
  app.post('/api/market', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const quotaCheck = await checkActionQuota(user, 'listing');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }
      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);

      const title = cleanText(req.body?.title, 120);
      const price = Number(req.body?.price);
      const currency = req.body?.currency === 'ZiG' ? 'ZiG' : 'USD';
      const description = cleanText(req.body?.description, 2500);
      const category = cleanText(req.body?.category, 60) || 'Other';
      const country = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const location = cleanText(req.body?.location, 60);
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, location) || user.province || '';
      const photos = sanitizePhotosArray(req.body?.photos, limits.maxPhotosPerPost);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || user.whatsapp;

      if (!title || !description || !location || !Number.isFinite(price) || price < 0) {
        res.status(400).json({ error: 'Please enter item name, valid price, description, and location.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const expiryDays = Number(await getSettingValue('listing_expiry_days', String(DEFAULT_EXPIRY_DAYS))) || 30;
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * expiryDays);

      const [created] = await db
        .insert(marketItems)
        .values({
          userId: user.id,
          authorUid: user.uid,
          authorName: user.fullName,
          title,
          price,
          currency,
          description,
          category,
          country,
          province,
          location,
          photos,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          lifecycleStatus: 'active',
          isSponsored: false,
          expiresAt,
        })
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'market_submitted',
        targetType: 'market',
        targetId: String(created.id),
        summary: `${user.fullName} submitted market listing "${title}" for approval`,
      });

      res.status(201).json({ item: created });
    } catch {
      res.status(500).json({ error: 'Failed to submit market listing.' });
    }
  });

  app.put('/api/market/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid market listing ID.' });
        return;
      }
      const [existing] = await db.select().from(marketItems).where(eq(marketItems.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Market listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only edit your own market listings.' });
        return;
      }

      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);
      const title = cleanText(req.body?.title, 120);
      const price = Number(req.body?.price);
      const currency = req.body?.currency === 'ZiG' ? 'ZiG' : 'USD';
      const description = cleanText(req.body?.description, 2500);
      const category = cleanText(req.body?.category, 60) || existing.category;
      const country = cleanText(req.body?.country, 60) || existing.country || 'Zimbabwe';
      const location = cleanText(req.body?.location, 60);
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, location) || existing.province;
      const photos = sanitizePhotosArray(req.body?.photos, limits.maxPhotosPerPost);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30);

      if (!title || !description || !location || !Number.isFinite(price) || price < 0) {
        res.status(400).json({ error: 'Complete all required listing fields.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const [updated] = await db
        .update(marketItems)
        .set({
          title,
          price,
          currency,
          description,
          category,
          country,
          province,
          location,
          photos,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          moderationReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(marketItems.id, id), eq(marketItems.userId, user.id)))
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'market_edited',
        targetType: 'market',
        targetId: String(id),
        summary: `${user.fullName} edited market listing "${title}" (returned to pending approval)`,
      });

      res.json({ item: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update market listing.' });
    }
  });

  app.delete('/api/market/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid market listing ID.' });
        return;
      }
      const [existing] = await db.select().from(marketItems).where(eq(marketItems.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Market listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only delete your own market listings.' });
        return;
      }
      await db.delete(marketItems).where(and(eq(marketItems.id, id), eq(marketItems.userId, user.id)));
      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'market_deleted',
        targetType: 'market',
        targetId: String(id),
        summary: `${user.fullName} deleted market listing "${existing.title}"`,
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete market listing.' });
    }
  });

  // Houses CRUD
  app.post('/api/houses', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const quotaCheck = await checkActionQuota(user, 'listing');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }
      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);

      const propertyType = cleanText(req.body?.propertyType, 30);
      const title = cleanText(req.body?.title, 120);
      const country = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const suburb = cleanText(req.body?.suburb, 80);
      const city = cleanText(req.body?.city, 60);
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, city) || user.province || '';
      const price = Number(req.body?.price);
      const bedroomsRaw = Number(req.body?.bedrooms);
      const bedrooms = Number.isFinite(bedroomsRaw) ? Math.max(0, Math.min(20, Math.round(bedroomsRaw))) : 1;
      const description = cleanText(req.body?.description, 2500);
      const facilities = Array.isArray(req.body?.facilities)
        ? req.body.facilities
            .filter((f: unknown): f is string => typeof f === 'string')
            .map((f: string) => f.trim().slice(0, 50))
            .filter(Boolean)
            .slice(0, 12)
        : [];
      const photos = sanitizePhotosArray(req.body?.photos, limits.maxPhotosPerPost);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || user.whatsapp;

      if (!VALID_HOUSE_TYPES.has(propertyType)) {
        res.status(400).json({ error: 'Please select a valid property type.' });
        return;
      }
      if (!title || !suburb || !city || !description || !Number.isFinite(price) || price <= 0) {
        res.status(400).json({ error: 'Please complete title, suburb, city, monthly rent, and description.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const expiryDays = Number(await getSettingValue('listing_expiry_days', String(DEFAULT_EXPIRY_DAYS))) || 30;
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * expiryDays);

      const [created] = await db
        .insert(houses)
        .values({
          userId: user.id,
          authorUid: user.uid,
          authorName: user.fullName,
          propertyType,
          title,
          country,
          province,
          suburb,
          city,
          price,
          bedrooms,
          description,
          facilities,
          photos,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          lifecycleStatus: 'active',
          isSponsored: false,
          expiresAt,
        })
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'house_submitted',
        targetType: 'house',
        targetId: String(created.id),
        summary: `${user.fullName} submitted property "${title}" (${suburb}, ${city}) for approval`,
      });

      res.status(201).json({ item: created });
    } catch {
      res.status(500).json({ error: 'Failed to submit property listing.' });
    }
  });

  app.put('/api/houses/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid property ID.' });
        return;
      }
      const [existing] = await db.select().from(houses).where(eq(houses.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Property listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only edit your own property listings.' });
        return;
      }

      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);
      const propertyType = cleanText(req.body?.propertyType, 30);
      const title = cleanText(req.body?.title, 120);
      const country = cleanText(req.body?.country, 60) || existing.country || 'Zimbabwe';
      const suburb = cleanText(req.body?.suburb, 80);
      const city = cleanText(req.body?.city, 60);
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, city) || existing.province;
      const price = Number(req.body?.price);
      const bedroomsRaw = Number(req.body?.bedrooms);
      const bedrooms = Number.isFinite(bedroomsRaw)
        ? Math.max(0, Math.min(20, Math.round(bedroomsRaw)))
        : existing.bedrooms;
      const description = cleanText(req.body?.description, 2500);
      const facilities = Array.isArray(req.body?.facilities)
        ? req.body.facilities
            .filter((f: unknown): f is string => typeof f === 'string')
            .map((f: string) => f.trim().slice(0, 50))
            .filter(Boolean)
            .slice(0, 12)
        : [];
      const photos = sanitizePhotosArray(req.body?.photos, limits.maxPhotosPerPost);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30);

      if (!VALID_HOUSE_TYPES.has(propertyType)) {
        res.status(400).json({ error: 'Please select a valid property type.' });
        return;
      }
      if (!title || !suburb || !city || !description || !Number.isFinite(price) || price <= 0) {
        res.status(400).json({ error: 'Complete all required property fields.' });
        return;
      }
      if (!isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567 / +27821234567).' });
        return;
      }

      const [updated] = await db
        .update(houses)
        .set({
          propertyType,
          title,
          country,
          province,
          suburb,
          city,
          price,
          bedrooms,
          description,
          facilities,
          photos,
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          approvalStatus: 'pending',
          moderationReason: null,
          updatedAt: new Date(),
        })
        .where(and(eq(houses.id, id), eq(houses.userId, user.id)))
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'house_edited',
        targetType: 'house',
        targetId: String(id),
        summary: `${user.fullName} edited property "${title}" (returned to pending approval)`,
      });

      res.json({ item: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update property listing.' });
    }
  });

  app.delete('/api/houses/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid property ID.' });
        return;
      }
      const [existing] = await db.select().from(houses).where(eq(houses.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Property listing not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only delete your own property listings.' });
        return;
      }
      await db.delete(houses).where(and(eq(houses.id, id), eq(houses.userId, user.id)));
      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'house_deleted',
        targetType: 'house',
        targetId: String(id),
        summary: `${user.fullName} deleted property "${existing.title}"`,
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete property listing.' });
    }
  });

  // Owner marks their own listing sold / filled / rented or active
  app.patch('/api/my-listings/:type/:id/lifecycle', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const type = String(req.params.type);
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid listing ID.' });
        return;
      }
      const lifecycleStatus = cleanText(req.body?.lifecycleStatus, 20);

      if (type === 'job' && ['active', 'filled'].includes(lifecycleStatus)) {
        const [updated] = await db
          .update(jobs)
          .set({ lifecycleStatus, updatedAt: new Date() })
          .where(and(eq(jobs.id, id), eq(jobs.userId, user.id)))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'Job listing not found.' });
          return;
        }
        res.json({ item: updated });
        return;
      }
      if (type === 'market' && ['active', 'sold'].includes(lifecycleStatus)) {
        const [updated] = await db
          .update(marketItems)
          .set({ lifecycleStatus, updatedAt: new Date() })
          .where(and(eq(marketItems.id, id), eq(marketItems.userId, user.id)))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'Market listing not found.' });
          return;
        }
        res.json({ item: updated });
        return;
      }
      if (type === 'house' && ['active', 'rented'].includes(lifecycleStatus)) {
        const [updated] = await db
          .update(houses)
          .set({ lifecycleStatus, updatedAt: new Date() })
          .where(and(eq(houses.id, id), eq(houses.userId, user.id)))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'Property listing not found.' });
          return;
        }
        res.json({ item: updated });
        return;
      }

      res.status(400).json({ error: 'Invalid listing type or lifecycle status.' });
    } catch {
      res.status(500).json({ error: 'Failed to update listing status.' });
    }
  });

  // Legacy Sponsorship Request endpoint — restricted to Paynow and PayPal checkout
  app.post('/api/sponsorships/request', requireUserAuth, async (req: AuthedUserRequest, res) => {
    const paymentMethod = cleanText(req.body?.paymentMethod, 40).toLowerCase();
    if (!['paynow', 'paypal'].includes(paymentMethod)) {
      res.status(400).json({
        error: 'Only Paynow and PayPal payment methods are supported. Please use the Paynow or PayPal checkout.',
      });
      return;
    }
    res.status(400).json({
      error: 'Please complete sponsorship checkout securely using Paynow or PayPal.',
    });
  });

  // AI-assisted property description generator
  app.post('/api/houses/generate-description', requireUserAuth, async (req: AuthedUserRequest, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'AI description generation is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const propertyType = cleanText(req.body?.propertyType, 30) || 'Property';
    const title = cleanText(req.body?.title, 120);
    const suburb = cleanText(req.body?.suburb, 80);
    const city = cleanText(req.body?.city, 60);
    const price = cleanText(String(req.body?.price ?? ''), 20);
    const bedrooms = cleanText(String(req.body?.bedrooms ?? ''), 10);
    const facilities = Array.isArray(req.body?.facilities)
      ? req.body.facilities.filter((x: unknown): x is string => typeof x === 'string').slice(0, 12)
      : [];
    const extraNotes = cleanText(req.body?.notes, 300);

    if (!suburb && !title) {
      res.status(400).json({ error: 'Please enter at least a property title or suburb before generating.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const prompt = [
        `Property type: ${propertyType}`,
        title ? `Title: ${title}` : '',
        suburb || city ? `Location: ${[suburb, city].filter(Boolean).join(', ')}, Zimbabwe` : '',
        price ? `Monthly rent: USD ${price}/month` : '',
        propertyType !== 'Commercial' && bedrooms ? `Bedrooms: ${bedrooms}` : '',
        facilities.length > 0 ? `Facilities: ${facilities.join(', ')}` : '',
        extraNotes ? `Landlord notes: ${extraNotes}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Write a clear, inviting rental listing description (70 to 110 words) for a Zimbabwean tenant based ONLY on these property details. Do not invent features not mentioned. Keep the tone natural, trustworthy, and practical. Use plain text (no markdown headings or asterisks).\n\n${prompt}`,
        config: {
          systemInstruction:
            'You are a practical Zimbabwean property rental copywriter. Write concise, warm, accurate property descriptions for Harare, Bulawayo, Mutare, and other Zimbabwean cities without exaggerations or unverified claims.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const description = (response.text ?? '').trim();
      if (!description) {
        res.status(502).json({ error: 'The AI service returned an empty description.' });
        return;
      }

      res.json({ description });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate description.';
      res.status(502).json({ error: `AI generation failed: ${message}` });
    }
  });

  // ============================================================================
  // Administrator Auth & Role-Based Management Routes
  // ============================================================================
  app.get('/api/admin/status', async (_req, res) => {
    try {
      await ensureSeeded();
      const existingSuper = await db
        .select({ id: admins.id })
        .from(admins)
        .where(eq(admins.role, 'super_admin'))
        .limit(1);
      res.json({
        configured: existingSuper.length > 0,
        viaEnv: Boolean((process.env.ADMIN_PASSCODE ?? '').trim()),
        emailConfigured: isEmailDeliveryConfigured(),
      });
    } catch {
      res.status(500).json({ error: 'Failed to check administrator status.' });
    }
  });

  app.post('/api/admin/bootstrap', authRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const username = cleanText(req.body?.username, 40).toLowerCase() || 'superadmin';
      const email = cleanText(req.body?.email, 120).toLowerCase() || 'makuhwa05@gmail.com';
      const fullName = cleanText(req.body?.fullName, 80) || 'Super Administrator';
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

      if (username.length < 3 || !/^[a-z0-9_.-]+$/.test(username)) {
        res.status(400).json({ error: 'Username must be 3+ letters/numbers.' });
        return;
      }
      if (!isValidAdminEmail(email)) {
        res.status(400).json({ error: 'Enter a valid administrator email address.' });
        return;
      }
      if (passcode.length < 8) {
        res.status(400).json({ error: 'Super Admin password must be at least 8 characters.' });
        return;
      }

      const created = await db.transaction(async (tx) => {
        const existingSuper = await tx
          .select({ id: admins.id })
          .from(admins)
          .where(eq(admins.role, 'super_admin'))
          .limit(1);
        if (existingSuper.length > 0) {
          return null;
        }
        const [inserted] = await tx
          .insert(admins)
          .values({
            username,
            email,
            fullName,
            passwordHash: hashPassword(passcode),
            role: 'super_admin',
            permissions: [...ALL_PERMISSIONS],
            isActive: true,
          })
          .returning();
        return inserted;
      });

      if (!created) {
        res.status(403).json({ error: 'Super Admin has already been configured.' });
        return;
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(created.id),
        actorName: created.fullName,
        action: 'super_admin_claimed',
        summary: `Initial Super Admin "${created.username}" (${email}) configured`,
      });

      const token = signAdminToken({
        adminId: created.id,
        username: created.username,
        role: created.role,
        tokenVersion: created.tokenVersion,
      });

      res.status(201).json({
        token,
        admin: {
          id: created.id,
          username: created.username,
          email: created.email,
          fullName: created.fullName,
          role: created.role,
          permissions: created.permissions,
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to claim Super Admin account.' });
    }
  });

  app.post('/api/admin/login', authRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const rawIdentifier = cleanText(req.body?.identifier ?? req.body?.username, 120).toLowerCase();
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

      if (!rawIdentifier || !passcode) {
        res.status(400).json({ error: 'Enter your administrator email or username and password.' });
        return;
      }

      const lockKey = `admin:${getClientIp(req)}:${rawIdentifier}`;
      const lockCheck = checkLoginLockout(lockKey);
      if (lockCheck.locked) {
        res.status(429).json({
          error: `Too many failed administrator attempts. Try again in ${Math.max(1, Math.ceil((lockCheck.retryAfterSec ?? 60) / 60))} minute(s).`,
        });
        return;
      }

      const [adminRow] = await db
        .select()
        .from(admins)
        .where(
          or(
            eq(admins.username, rawIdentifier),
            and(isNotNull(admins.email), ilike(admins.email, rawIdentifier))
          )
        )
        .limit(1);

      if (!adminRow || !verifyPassword(passcode, adminRow.passwordHash)) {
        recordFailedLoginAttempt(lockKey);
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }

      if (!adminRow.isActive) {
        res.status(403).json({ error: 'This administrator account has been deactivated.' });
        return;
      }

      clearFailedLoginAttempts(lockKey);

      await logAudit({
        actorType: 'admin',
        actorId: String(adminRow.id),
        actorName: adminRow.fullName,
        action: 'admin_login',
        summary: `${adminRow.fullName} (${adminRow.role}) signed into Admin Console`,
      });

      const token = signAdminToken({
        adminId: adminRow.id,
        username: adminRow.username,
        role: adminRow.role,
        tokenVersion: adminRow.tokenVersion,
      });

      res.json({
        token,
        admin: {
          id: adminRow.id,
          username: adminRow.username,
          email: adminRow.email,
          fullName: adminRow.fullName,
          role: adminRow.role,
          permissions: adminRow.permissions,
        },
      });
    } catch {
      res.status(500).json({ error: 'Administrator login failed.' });
    }
  });

  // Allow an authenticated Google/Firebase user whose verified email matches an active admin account
  // to obtain a scoped Admin Bearer token seamlessly when switching between Front Site and Dashboard
  app.post('/api/admin/firebase-login', authRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Sign in with Google first.' });
        return;
      }
      const idToken = authHeader.slice(7).trim();
      if (!idToken) {
        res.status(401).json({ error: 'Missing Google sign-in token.' });
        return;
      }

      let decodedEmail = '';
      let emailVerified = false;
      try {
        const decoded = await adminAuth.verifyIdToken(idToken);
        decodedEmail = (decoded.email ?? '').trim().toLowerCase();
        emailVerified = decoded.email_verified !== false;
      } catch {
        res.status(401).json({ error: 'Invalid Google sign-in session.' });
        return;
      }

      if (!decodedEmail || !emailVerified) {
        res.status(403).json({ error: 'A verified Google email is required for Admin access.' });
        return;
      }

      const [adminRow] = await db
        .select()
        .from(admins)
        .where(and(isNotNull(admins.email), ilike(admins.email, decodedEmail)))
        .limit(1);

      if (!adminRow) {
        res.status(403).json({ error: 'No administrator account is assigned to this email.' });
        return;
      }
      if (!adminRow.isActive) {
        res.status(403).json({ error: 'This administrator account has been deactivated.' });
        return;
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(adminRow.id),
        actorName: adminRow.fullName,
        action: 'admin_firebase_login',
        summary: `${adminRow.fullName} (${adminRow.role}) signed into Admin Console via Google`,
      });

      const token = signAdminToken({
        adminId: adminRow.id,
        username: adminRow.username,
        role: adminRow.role,
        tokenVersion: adminRow.tokenVersion,
      });

      res.json({
        token,
        admin: {
          id: adminRow.id,
          username: adminRow.username,
          email: adminRow.email,
          fullName: adminRow.fullName,
          role: adminRow.role,
          permissions: adminRow.permissions,
        },
      });
    } catch {
      res.status(500).json({ error: 'Google administrator sign-in failed.' });
    }
  });

  // Administrator Forgot Password (anti-enumeration, SHA-256 single-use 30-min token)
  app.post('/api/admin/forgot-password', recoveryRateLimiter, async (req, res) => {
    const genericMessage =
      'If an active administrator account matches that email, password recovery instructions have been issued.';
    try {
      await ensureSeeded();
      const email = cleanText(req.body?.email, 120).toLowerCase();
      if (!email || !isValidAdminEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid administrator email address.' });
        return;
      }

      const [adminRow] = await db
        .select()
        .from(admins)
        .where(and(isNotNull(admins.email), ilike(admins.email, email)))
        .limit(1);

      if (!adminRow || !adminRow.isActive || !adminRow.email) {
        res.json({
          ok: true,
          message: genericMessage,
          emailConfigured: isEmailDeliveryConfigured(),
        });
        return;
      }

      const { rawToken, tokenHash } = generateResetToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 1000 * 60 * 120); // 2 hours

      await db.transaction(async (tx) => {
        await tx
          .update(adminPasswordResetTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(adminPasswordResetTokens.adminId, adminRow.id),
              sql`${adminPasswordResetTokens.usedAt} IS NULL`
            )
          );

        await tx.insert(adminPasswordResetTokens).values({
          adminId: adminRow.id,
          email: adminRow.email!,
          tokenHash,
          expiresAt,
        });
      });

      const baseUrl = resolveBaseUrlFromRequest(
        req.headers.origin as string | undefined,
        req.headers.host,
        req.protocol
      );

      const adminResetUrl = `${baseUrl}/?adminResetToken=${encodeURIComponent(rawToken)}`;
      const adminResetMail = buildPasswordResetEmail({
        name: adminRow.fullName,
        resetUrl: adminResetUrl,
        resetCode: rawToken,
        isAdmin: true,
      });
      const emailResult = await dispatchExternalEmail({
        to: adminRow.email,
        subject: adminResetMail.subject,
        text: adminResetMail.text,
        html: adminResetMail.html,
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(adminRow.id),
        actorName: adminRow.fullName,
        action: 'admin_password_recovery_requested',
        targetType: 'admin',
        targetId: String(adminRow.id),
        summary: `Admin password recovery requested for ${adminRow.email} (email channel: ${emailResult.status})`,
      });

      res.json({
        ok: true,
        message: genericMessage,
        emailConfigured: isEmailDeliveryConfigured(),
      });
    } catch (err) {
      console.error('Admin forgot password error:', err);
      res.status(500).json({ error: 'Unable to process administrator recovery request right now.' });
    }
  });

  app.post('/api/admin/reset-password', recoveryRateLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const rawToken = cleanText(req.body?.token, 200);
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (!rawToken || rawToken.length < 16) {
        res.status(400).json({ error: 'Enter a valid administrator recovery token.' });
        return;
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'Administrator password must be between 8 and 128 characters.' });
        return;
      }

      const tokenHash = hashResetToken(rawToken);
      const now = new Date();

      const outcome = await db.transaction(async (tx) => {
        const [tokenRow] = await tx
          .select()
          .from(adminPasswordResetTokens)
          .where(eq(adminPasswordResetTokens.tokenHash, tokenHash))
          .limit(1);

        if (!tokenRow || tokenRow.usedAt !== null || tokenRow.expiresAt <= now) {
          return { valid: false as const };
        }

        const [targetAdmin] = await tx
          .select()
          .from(admins)
          .where(eq(admins.id, tokenRow.adminId))
          .limit(1);

        if (!targetAdmin || !targetAdmin.isActive) {
          return { valid: false as const };
        }

        const [consumed] = await tx
          .update(adminPasswordResetTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(adminPasswordResetTokens.id, tokenRow.id),
              sql`${adminPasswordResetTokens.usedAt} IS NULL`
            )
          )
          .returning();

        if (!consumed) {
          return { valid: false as const };
        }

        const [updatedAdmin] = await tx
          .update(admins)
          .set({
            passwordHash: hashPassword(newPassword),
            tokenVersion: sql`${admins.tokenVersion} + 1`,
          })
          .where(eq(admins.id, targetAdmin.id))
          .returning();

        return { valid: true as const, admin: updatedAdmin };
      });

      if (!outcome.valid || !outcome.admin) {
        res.status(400).json({
          error: 'This recovery token is invalid, expired, or has already been used. Please request a new one.',
        });
        return;
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(outcome.admin.id),
        actorName: outcome.admin.fullName,
        action: 'admin_password_reset_completed',
        targetType: 'admin',
        targetId: String(outcome.admin.id),
        summary: `${outcome.admin.fullName} completed admin password recovery and rotated active sessions`,
      });

      res.json({
        ok: true,
        message: 'Administrator password updated. All previous admin sessions were signed out—please sign in now.',
      });
    } catch (err) {
      console.error('Admin reset password error:', err);
      res.status(500).json({ error: 'Could not reset administrator password right now.' });
    }
  });

  app.post('/api/admin/change-password', requireAdminPerm(), recoveryRateLimiter, async (req: AuthedAdminRequest, res) => {
    try {
      const currentAdmin = req.currentAdmin!;
      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (!currentPassword) {
        res.status(400).json({ error: 'Enter your current password.' });
        return;
      }
      if (!verifyPassword(currentPassword, currentAdmin.passwordHash)) {
        res.status(401).json({ error: 'Your current administrator password is incorrect.' });
        return;
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        res.status(400).json({ error: 'New administrator password must be between 8 and 128 characters.' });
        return;
      }
      if (currentPassword === newPassword) {
        res.status(400).json({ error: 'Choose a new password different from your current password.' });
        return;
      }

      const [updatedAdmin] = await db
        .update(admins)
        .set({
          passwordHash: hashPassword(newPassword),
          tokenVersion: sql`${admins.tokenVersion} + 1`,
        })
        .where(eq(admins.id, currentAdmin.id))
        .returning();

      const freshToken = signAdminToken({
        adminId: updatedAdmin.id,
        username: updatedAdmin.username,
        role: updatedAdmin.role,
        tokenVersion: updatedAdmin.tokenVersion,
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(updatedAdmin.id),
        actorName: updatedAdmin.fullName,
        action: 'admin_password_changed',
        targetType: 'admin',
        targetId: String(updatedAdmin.id),
        summary: `${updatedAdmin.fullName} changed their administrator password`,
      });

      res.json({
        ok: true,
        token: freshToken,
        admin: {
          id: updatedAdmin.id,
          username: updatedAdmin.username,
          email: updatedAdmin.email,
          fullName: updatedAdmin.fullName,
          role: updatedAdmin.role,
          permissions: updatedAdmin.permissions,
        },
        message: 'Administrator password updated. Other active admin sessions were signed out.',
      });
    } catch (err) {
      console.error('Admin change password error:', err);
      res.status(500).json({ error: 'Could not change administrator password right now.' });
    }
  });

  app.get('/api/admin/me', requireAdminPerm(), async (req: AuthedAdminRequest, res) => {
    const admin = req.currentAdmin!;
    res.json({
      admin: {
        id: admin.id,
        username: admin.username,
        email: admin.email,
        fullName: admin.fullName,
        role: admin.role,
        permissions: admin.permissions,
        isActive: admin.isActive,
      },
    });
  });

  app.get('/api/admin/overview', requireAdminPerm(), async (_req, res) => {
    try {
      await Promise.all([expireStaleSponsorships(), expireStaleDatingSubscriptions()]);

      const blueVerifiedPredicate = isUserBlueVerifiedSql();

      const [
        userAggRows,
        listingAggRows,
        opsAggRows,
        pendingIdSubmissionsCount,
        recentLogs,
      ] = await Promise.all([
        db
          .select({
            totalUsers: sql<number>`COUNT(*)::int`,
            verifiedUsers: sql<number>`COUNT(*) FILTER (WHERE ${blueVerifiedPredicate})::int`,
            unverifiedUsers: sql<number>`COUNT(*) FILTER (WHERE NOT (${blueVerifiedPredicate}))::int`,
            pendingVerificationUsers: sql<number>`COUNT(*) FILTER (WHERE ${users.verificationBadgeStatus} IN ('pending', 'id_submitted'))::int`,
            pendingAccounts: sql<number>`COUNT(*) FILTER (WHERE COALESCE(${users.accountApprovalStatus}, 'pending') = 'pending')::int`,
            approvedAccounts: sql<number>`COUNT(*) FILTER (WHERE COALESCE(${users.accountApprovalStatus}, 'pending') = 'approved')::int`,
            rejectedAccounts: sql<number>`COUNT(*) FILTER (WHERE ${users.accountApprovalStatus} = 'rejected')::int`,
            suspendedUsers: sql<number>`COUNT(*) FILTER (WHERE ${users.accountApprovalStatus} = 'suspended' OR ${users.accountStatus} = 'suspended')::int`,
            totalWalletBalanceUsd: sql<number>`COALESCE(SUM(${users.walletBalanceUsd}), 0)::double precision`,
          })
          .from(users),
        db.execute(sql`
          SELECT
            (SELECT COUNT(*)::int FROM social_posts) AS total_social_posts,
            (SELECT COUNT(*)::int FROM jobs) AS total_jobs,
            (SELECT COUNT(*)::int FROM jobs WHERE approval_status = 'pending') AS pending_jobs,
            (SELECT COUNT(*)::int FROM jobs WHERE approval_status = 'approved') AS approved_jobs,
            (SELECT COUNT(*)::int FROM jobs WHERE approval_status = 'rejected') AS rejected_jobs,
            (SELECT COUNT(*)::int FROM jobs WHERE is_sponsored = true) AS sponsored_jobs,
            (SELECT COUNT(*)::int FROM market_items) AS total_market,
            (SELECT COUNT(*)::int FROM market_items WHERE approval_status = 'pending') AS pending_market,
            (SELECT COUNT(*)::int FROM market_items WHERE approval_status = 'approved') AS approved_market,
            (SELECT COUNT(*)::int FROM market_items WHERE approval_status = 'rejected') AS rejected_market,
            (SELECT COUNT(*)::int FROM market_items WHERE is_sponsored = true) AS sponsored_market,
            (SELECT COUNT(*)::int FROM houses) AS total_houses,
            (SELECT COUNT(*)::int FROM houses WHERE approval_status = 'pending') AS pending_houses,
            (SELECT COUNT(*)::int FROM houses WHERE approval_status = 'approved') AS approved_houses,
            (SELECT COUNT(*)::int FROM houses WHERE approval_status = 'rejected') AS rejected_houses,
            (SELECT COUNT(*)::int FROM houses WHERE is_sponsored = true) AS sponsored_houses
        `),
        db.execute(sql`
          SELECT
            (SELECT COUNT(*)::int FROM sponsorship_payments WHERE status = 'pending') AS pending_sponsor_payments,
            (SELECT COUNT(*)::int FROM sponsorship_payments WHERE status = 'confirmed') AS confirmed_payments,
            (SELECT COUNT(*)::int FROM sponsorship_payments WHERE status = 'expired') AS expired_sponsorships,
            (SELECT COALESCE(SUM(amount_usd), 0)::double precision FROM sponsorship_payments WHERE status IN ('confirmed', 'expired')) AS sponsorship_revenue_usd,
            (SELECT COUNT(*)::int FROM payment_transactions WHERE status = 'pending') AS pending_central_payments,
            (SELECT COALESCE(SUM(amount_usd), 0)::double precision FROM payment_transactions WHERE status = 'paid') AS central_revenue_usd,
            (SELECT COUNT(*)::int FROM wallet_topups WHERE status = 'pending') AS pending_topups,
            (SELECT COUNT(*)::int FROM reports WHERE status = 'open') AS open_reports,
            (SELECT COUNT(*)::int FROM dating_profiles) AS dating_members,
            (SELECT COUNT(*)::int FROM dating_profiles WHERE approval_status = 'pending') AS pending_dating_profiles,
            (SELECT COUNT(*)::int FROM dating_subscriptions WHERE status = 'active') AS active_dating_subscriptions
        `),
        db
          .select({ c: count() })
          .from(idVerificationSubmissions)
          .where(eq(idVerificationSubmissions.status, 'id_submitted'))
          .then((rows) => Number(rows[0]?.c ?? 0))
          .catch((subErr) => {
            console.warn('Admin overview ID submissions count skipped:', subErr);
            return 0;
          }),
        db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(12),
      ]);

      const u = userAggRows[0];
      const l = (listingAggRows.rows[0] ?? {}) as Record<string, unknown>;
      const o = (opsAggRows.rows[0] ?? {}) as Record<string, unknown>;

      const pendingTopupsCount = Number(o.pending_topups ?? 0);
      const pendingCentralCount = Number(o.pending_central_payments ?? 0);
      const pendingSponsorCount = Number(o.pending_sponsor_payments ?? 0);

      res.json({
        stats: {
          totalUsers: Number(u?.totalUsers ?? 0),
          verifiedUsers: Number(u?.verifiedUsers ?? 0),
          unverifiedUsers: Number(u?.unverifiedUsers ?? 0),
          pendingVerificationUsers: Number(u?.pendingVerificationUsers ?? 0),
          pendingAccounts: Number(u?.pendingAccounts ?? 0),
          approvedAccounts: Number(u?.approvedAccounts ?? 0),
          rejectedAccounts: Number(u?.rejectedAccounts ?? 0),
          suspendedUsers: Number(u?.suspendedUsers ?? 0),
          pendingIdSubmissions: pendingIdSubmissionsCount,
          totalSocialPosts: Number(l.total_social_posts ?? 0),
          totalJobs: Number(l.total_jobs ?? 0),
          totalMarket: Number(l.total_market ?? 0),
          totalHouses: Number(l.total_houses ?? 0),
          pendingListings:
            Number(l.pending_jobs ?? 0) +
            Number(l.pending_market ?? 0) +
            Number(l.pending_houses ?? 0),
          approvedListings:
            Number(l.approved_jobs ?? 0) +
            Number(l.approved_market ?? 0) +
            Number(l.approved_houses ?? 0),
          rejectedListings:
            Number(l.rejected_jobs ?? 0) +
            Number(l.rejected_market ?? 0) +
            Number(l.rejected_houses ?? 0),
          activeSponsorships:
            Number(l.sponsored_jobs ?? 0) +
            Number(l.sponsored_market ?? 0) +
            Number(l.sponsored_houses ?? 0),
          pendingPayments: pendingSponsorCount + pendingTopupsCount + pendingCentralCount,
          pendingSponsorPayments: pendingSponsorCount,
          pendingTopups: pendingTopupsCount,
          confirmedPayments: Number(o.confirmed_payments ?? 0),
          expiredSponsorships: Number(o.expired_sponsorships ?? 0),
          sponsorshipRevenueUsd: Number(o.sponsorship_revenue_usd ?? 0),
          datingMembers: Number(o.dating_members ?? 0),
          pendingDatingProfiles: Number(o.pending_dating_profiles ?? 0),
          activeDatingSubscriptions: Number(o.active_dating_subscriptions ?? 0),
          centralRevenueUsd: Number(o.central_revenue_usd ?? 0),
          totalWalletBalanceUsd: Number(u?.totalWalletBalanceUsd ?? 0),
          openReports: Number(o.open_reports ?? 0),
        },
        recentLogs,
      });
    } catch (err) {
      console.error('Admin overview error:', err);
      res.status(500).json({ error: 'Failed to load dashboard overview.' });
    }
  });

  // Admin Users & Verification
  app.get('/api/admin/users', requireAdminPerm(['manage_users', 'verify_users']), async (req, res) => {
    try {
      const q = cleanText(req.query.q, 100);
      const verification = cleanText(req.query.verification, 30);

      const conditions = [];
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(users.fullName, pattern),
            ilike(users.phone, pattern),
            ilike(users.whatsapp, pattern),
            ilike(users.city, pattern),
            ilike(users.email, pattern)
          )!
        );
      }
      if (verification && verification !== 'all') {
        conditions.push(eq(users.verificationStatus, verification));
      }

      const rows = await db
        .select()
        .from(users)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(users.createdAt))
        .limit(300);

      res.json({ users: rows.map(toPublicUser) });
    } catch {
      res.status(500).json({ error: 'Failed to load users.' });
    }
  });

  app.get('/api/admin/users/:id', requireAdminPerm(['manage_users', 'verify_users']), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const [userRow] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!userRow) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const [userJobs, userMarket, userHouses, userDatingRows, userWalletTxs] = await Promise.all([
        db.select().from(jobs).where(eq(jobs.userId, id)).orderBy(desc(jobs.createdAt)),
        db.select().from(marketItems).where(eq(marketItems.userId, id)).orderBy(desc(marketItems.createdAt)),
        db.select().from(houses).where(eq(houses.userId, id)).orderBy(desc(houses.createdAt)),
        db.select().from(datingProfiles).where(eq(datingProfiles.userId, id)).limit(1),
        db.select().from(walletTransactions).where(eq(walletTransactions.userId, id)).orderBy(desc(walletTransactions.createdAt)).limit(25),
      ]);
      res.json({
        user: toPublicUser(userRow),
        jobs: userJobs,
        market: userMarket,
        houses: userHouses,
        datingProfile: userDatingRows[0] ?? null,
        walletTransactions: userWalletTxs,
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect user.' });
    }
  });

  app.post('/api/admin/users', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const fullName = cleanText(req.body?.fullName, 80);
      const email = cleanText(req.body?.email, 120) || `manual-${Date.now()}@blueyad.co.zw`;
      const rawPhone = cleanText(req.body?.phone, 30);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || rawPhone;
      const city = cleanText(req.body?.city, 60) || 'Harare';

      if (fullName.length < 2 || !isValidInternationalPhone(rawPhone)) {
        res.status(400).json({ error: 'Full name and valid phone number are required.' });
        return;
      }

      const nameParts = fullName.split(/\s+/);
      const [created] = await db
        .insert(users)
        .values({
          uid: `admin-created-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          email,
          fullName,
          firstName: nameParts[0] || '',
          surname: nameParts.slice(1).join(' '),
          phone: normalizeInternationalPhone(rawPhone),
          whatsapp: normalizeInternationalPhone(rawWhatsapp),
          city,
          verificationStatus: 'unverified',
          verificationBadgeStatus: 'not_verified',
          isBlueVerified: false,
          accountStatus: 'active',
          accountApprovalStatus: 'approved',
          accountApprovedAt: new Date(),
          accountApprovedByAdminId: admin.id,
        })
        .returning();

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_created_user',
        targetType: 'user',
        targetId: String(created.id),
        summary: `${admin.fullName} created user profile for ${fullName}`,
      });

      res.status(201).json({ user: toPublicUser(created) });
    } catch {
      res.status(500).json({ error: 'Failed to create user.' });
    }
  });

  app.put('/api/admin/users/:id', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const fullName = cleanText(req.body?.fullName, 80);
      const emailProvided = req.body?.email !== undefined;
      const nextEmail = emailProvided ? cleanText(req.body.email, 120).toLowerCase() : existing.email;
      const rawPhone = cleanText(req.body?.phone, 30);
      const rawWhatsapp = cleanText(req.body?.whatsapp, 30) || rawPhone;
      const city = cleanText(req.body?.city, 60) || existing.city || 'Harare';
      const rawDatingOptIn = cleanText(req.body?.datingOptIn, 10).toLowerCase();
      const datingOptIn = ['yes', 'no', 'unset'].includes(rawDatingOptIn)
        ? rawDatingOptIn
        : existing.datingOptIn;
      const verificationNote =
        req.body?.verificationNote !== undefined
          ? cleanText(req.body.verificationNote, 300) || null
          : existing.verificationNote;

      let nextAvatar = existing.avatar;
      if (req.body?.avatar !== undefined) {
        if (req.body.avatar === null || req.body.avatar === '') {
          nextAvatar = null;
        } else {
          const sanitized = sanitizeImageValue(req.body.avatar);
          if (!sanitized) {
            res.status(400).json({ error: 'Invalid or oversized profile photo.' });
            return;
          }
          nextAvatar = sanitized;
        }
      }

      if (fullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!isValidAdminEmail(nextEmail)) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      if (rawPhone && !isValidInternationalPhone(rawPhone)) {
        res.status(400).json({ error: 'Enter a valid phone number (e.g. 0771234567 or +263771234567).' });
        return;
      }
      if (rawWhatsapp && !isValidInternationalPhone(rawWhatsapp)) {
        res.status(400).json({ error: 'Enter a valid WhatsApp number (e.g. 0771234567 or +263771234567).' });
        return;
      }

      if (nextEmail !== existing.email.toLowerCase()) {
        const [dup] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(sql`LOWER(${users.email})`, nextEmail), ne(users.id, id)))
          .limit(1);
        if (dup) {
          res.status(409).json({ error: 'Another user account already uses this email.' });
          return;
        }
      }

      const phone = rawPhone ? normalizeInternationalPhone(rawPhone) : '';
      const whatsapp = rawWhatsapp ? normalizeInternationalPhone(rawWhatsapp) : phone;

      const [updated] = await db
        .update(users)
        .set({
          fullName,
          email: nextEmail,
          phone,
          whatsapp,
          city,
          avatar: nextAvatar,
          datingOptIn,
          verificationNote,
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning();

      if (fullName !== existing.fullName || nextAvatar !== existing.avatar) {
        await Promise.all([
          db.update(jobs).set({ authorName: fullName }).where(eq(jobs.userId, id)),
          db.update(marketItems).set({ authorName: fullName }).where(eq(marketItems.userId, id)),
          db.update(houses).set({ authorName: fullName }).where(eq(houses.userId, id)),
          db
            .update(socialPosts)
            .set({ authorName: fullName, authorAvatar: nextAvatar })
            .where(eq(socialPosts.userId, id)),
          db
            .update(socialComments)
            .set({ authorName: fullName, authorAvatar: nextAvatar })
            .where(eq(socialComments.userId, id)),
        ]);
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_edited_user',
        targetType: 'user',
        targetId: String(id),
        summary: `${admin.fullName} edited user profile for ${updated.fullName} (${updated.email})`,
      });

      res.json({ user: toPublicUser(updated) });
    } catch {
      res.status(500).json({ error: 'Failed to update user.' });
    }
  });

  app.post('/api/admin/users/:id/wallet', requireAdminPerm(['manage_users', 'manage_payments']), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const type = req.body?.type === 'debit' ? 'debit' : 'credit';
      const rawAmount = Number(req.body?.amountUsd);
      const amount = Math.round(rawAmount * 100) / 100;
      const note =
        cleanText(req.body?.note, 250) ||
        (type === 'credit' ? `Wallet top-up by ${admin.fullName}` : `Wallet adjustment by ${admin.fullName}`);

      if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) {
        res.status(400).json({ error: 'Enter a valid USD amount between $0.01 and $10,000.' });
        return;
      }

      const txRes = await db.transaction(async (tx) => {
        const [existing] = await tx.select().from(users).where(eq(users.id, id)).limit(1);
        if (!existing) {
          return { notFound: true as const };
        }

        const now = new Date();
        let updatedUser: DbUser | undefined;
        if (type === 'credit') {
          [updatedUser] = await tx
            .update(users)
            .set({
              walletBalanceUsd: sql`ROUND((${users.walletBalanceUsd} + ${amount})::numeric, 2)::double precision`,
              updatedAt: now,
            })
            .where(eq(users.id, id))
            .returning();
        } else {
          [updatedUser] = await tx
            .update(users)
            .set({
              walletBalanceUsd: sql`GREATEST(0, ROUND((${users.walletBalanceUsd} - ${amount})::numeric, 2))::double precision`,
              updatedAt: now,
            })
            .where(and(eq(users.id, id), gte(users.walletBalanceUsd, amount - 0.0001)))
            .returning();

          if (!updatedUser) {
            return { insufficient: true as const, balance: existing.walletBalanceUsd };
          }
        }

        const reference = `WLT-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const [walletTx] = await tx
          .insert(walletTransactions)
          .values({
            userId: id,
            adminId: admin.id,
            actorName: admin.fullName,
            type,
            amountUsd: amount,
            balanceAfterUsd: updatedUser.walletBalanceUsd,
            reference,
            note,
          })
          .returning();

        return { updatedUser, walletTx };
      });

      if ('notFound' in txRes) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if ('insufficient' in txRes) {
        res.status(400).json({
          error: `Cannot debit $${amount.toFixed(2)}. User only has $${Number(txRes.balance || 0).toFixed(2)} USD in wallet.`,
        });
        return;
      }

      await notifyUser({
        userId: id,
        title: type === 'credit' ? 'Wallet Credited' : 'Wallet Adjusted',
        message:
          type === 'credit'
            ? `$${amount.toFixed(2)} USD was added to your BLUEYAD wallet (${note}). Available balance: $${txRes.updatedUser.walletBalanceUsd.toFixed(2)} USD.`
            : `$${amount.toFixed(2)} USD was debited from your wallet (${note}). Remaining balance: $${txRes.updatedUser.walletBalanceUsd.toFixed(2)} USD.`,
        category: 'payment',
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: type === 'credit' ? 'wallet_credited' : 'wallet_debited',
        targetType: 'user',
        targetId: String(id),
        summary: `${admin.fullName} ${type === 'credit' ? 'added' : 'debited'} $${amount.toFixed(2)} USD ${type === 'credit' ? 'to' : 'from'} ${txRes.updatedUser.fullName}'s wallet (New balance: $${txRes.updatedUser.walletBalanceUsd.toFixed(2)})`,
      });

      res.json({
        user: toPublicUser(txRes.updatedUser),
        transaction: txRes.walletTx,
      });
    } catch {
      res.status(500).json({ error: 'Failed to update wallet balance.' });
    }
  });

  app.patch('/api/admin/users/:id/status', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const requestedStatus = cleanText(req.body?.accountStatus, 24).toLowerCase();
      const nextApprovalStatus =
        requestedStatus === 'suspended'
          ? 'suspended'
          : requestedStatus === 'rejected'
            ? 'rejected'
            : requestedStatus === 'pending'
              ? 'pending'
              : 'approved';
      const reason = cleanText(req.body?.reason, 300) || null;

      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const prevApproval = resolveAccountApprovalStatus(existing);
      const nextAccountStatus = deriveLegacyAccountStatus(nextApprovalStatus);
      const nextLegacyVerification = deriveLegacyVerificationStatus({
        accountApprovalStatus: nextApprovalStatus,
        badgeStatus: (existing.verificationBadgeStatus || 'not_verified') as Parameters<
          typeof deriveLegacyVerificationStatus
        >[0]['badgeStatus'],
        isBlueVerified: Boolean(existing.isBlueVerified),
      });

      const [updated] = await db
        .update(users)
        .set({
          accountStatus: nextAccountStatus,
          accountApprovalStatus: nextApprovalStatus,
          accountStatusReason: nextApprovalStatus === 'approved' ? null : reason,
          ...(nextApprovalStatus === 'approved' && !existing.accountApprovedAt
            ? { accountApprovedAt: new Date(), accountApprovedByAdminId: admin.id }
            : {}),
          verificationStatus: nextLegacyVerification,
          ...(nextApprovalStatus === 'suspended' || nextApprovalStatus === 'rejected'
            ? { tokenVersion: sql`${users.tokenVersion} + 1` }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning();

      const eventType =
        nextApprovalStatus === 'approved'
          ? prevApproval === 'pending'
            ? 'account_approved'
            : 'account_reinstated'
          : nextApprovalStatus === 'rejected'
            ? 'account_rejected'
            : nextApprovalStatus === 'suspended'
              ? 'account_suspended'
              : 'account_pending';

      await recordVerificationHistory({
        userId: id,
        eventType,
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        previousAccountStatus: prevApproval,
        newAccountStatus: nextApprovalStatus,
        reason,
      });

      await notifyUser({
        userId: id,
        title:
          nextApprovalStatus === 'suspended'
            ? 'Account Suspended'
            : nextApprovalStatus === 'rejected'
              ? 'Account Registration Rejected'
              : 'Account Approved',
        message:
          nextApprovalStatus === 'suspended'
            ? reason
              ? `Your account has been suspended by an administrator. Reason: ${reason}`
              : 'Your account has been suspended by an administrator.'
            : nextApprovalStatus === 'rejected'
              ? reason
                ? `Your account registration was rejected. Reason: ${reason}`
                : 'Your account registration was rejected by an administrator.'
              : 'Your account has been approved. You can now use Blueyad normally.',
        category: 'account',
        sendExternal: nextApprovalStatus !== 'approved',
      });

      if (nextApprovalStatus === 'approved' && updated.email && !updated.email.endsWith('@firebase.user')) {
        const loginUrl = resolveBaseUrlFromRequest(
          req.headers.origin as string | undefined,
          req.headers.host,
          req.protocol
        );
        const approvedMail = buildAccountApprovedEmail({
          name: updated.fullName,
          loginUrl,
          reinstated: prevApproval !== 'pending',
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
            detail: `Account ${prevApproval === 'pending' ? 'approved' : 'reinstated'}: ${emailRes.detail}`,
          })
          .catch(() => {});
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: `account_${nextApprovalStatus}`,
        targetType: 'user',
        targetId: String(id),
        summary: `${admin.fullName} set account status for ${updated.fullName} to "${nextApprovalStatus}"${reason ? ` (${reason})` : ''}`,
      });

      res.json({ user: toPublicUser(updated) });
    } catch {
      res.status(500).json({ error: 'Failed to change account status.' });
    }
  });

  app.patch('/api/admin/users/:id/verification', requireAdminPerm('verify_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const verificationStatus = cleanText(req.body?.verificationStatus, 30);
      const verificationNote = cleanText(req.body?.note, 300) || null;

      if (!['unverified', 'pending', 'verified', 'suspended'].includes(verificationStatus)) {
        res.status(400).json({ error: 'Invalid verification status.' });
        return;
      }

      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      // Badge grant requires approved account — never bypass account approval
      if (verificationStatus === 'verified' && !isUserAccountApproved(existing)) {
        res.status(400).json({
          error: 'Approve this account first before granting a blue verified badge.',
        });
        return;
      }

      // Legacy 'suspended' value redirects to account suspension (keeps badge separate)
      if (verificationStatus === 'suspended') {
        const [updated] = await db
          .update(users)
          .set({
            accountStatus: 'suspended',
            accountApprovalStatus: 'suspended',
            accountStatusReason: verificationNote,
            verificationStatus: 'suspended',
            verificationNote,
            tokenVersion: sql`${users.tokenVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, id))
          .returning();

        await recordVerificationHistory({
          userId: id,
          eventType: 'account_suspended',
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          previousAccountStatus: resolveAccountApprovalStatus(existing),
          newAccountStatus: 'suspended',
          reason: verificationNote,
        });

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: 'user_suspended',
          targetType: 'user',
          targetId: String(id),
          summary: `${admin.fullName} suspended ${updated.fullName}`,
        });

        res.json({ user: toPublicUser(updated) });
        return;
      }

      const nextBadgeStatus =
        verificationStatus === 'verified'
          ? 'approved'
          : verificationStatus === 'pending'
            ? 'pending'
            : 'not_verified';
      const nextIsBlueVerified = verificationStatus === 'verified';
      const now = new Date();

      const [updated] = await db
        .update(users)
        .set({
          verificationStatus: deriveLegacyVerificationStatus({
            accountApprovalStatus: resolveAccountApprovalStatus(existing),
            badgeStatus: nextBadgeStatus,
            isBlueVerified: nextIsBlueVerified,
          }),
          verificationBadgeStatus: nextBadgeStatus,
          isBlueVerified: nextIsBlueVerified,
          ...(nextIsBlueVerified
            ? {
                verificationMethod: existing.verificationMethod || 'admin',
                verifiedAt: now,
                verifiedByAdminId: admin.id,
                verificationRevokedAt: null,
                verificationRevokedReason: null,
              }
            : verificationStatus === 'unverified' && existing.isBlueVerified
              ? {
                  verificationRevokedAt: now,
                  verificationRevokedReason: verificationNote || 'Revoked by administrator',
                }
              : {}),
          verificationNote,
          updatedAt: now,
        })
        .where(eq(users.id, id))
        .returning();

      if (nextIsBlueVerified || (verificationStatus === 'unverified' && existing.isBlueVerified)) {
        const histMethod = nextIsBlueVerified
          ? 'admin'
          : (existing.verificationMethod as 'id' | 'paid' | 'admin' | null | undefined) ?? null;
        await recordVerificationHistory({
          userId: id,
          eventType: nextIsBlueVerified ? 'badge_granted' : 'badge_revoked',
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          previousBadgeStatus: existing.verificationBadgeStatus,
          newBadgeStatus: nextBadgeStatus,
          method: histMethod,
          reason: verificationNote,
        });
      }

      await notifyUser({
        userId: id,
        title:
          verificationStatus === 'verified'
            ? 'Blue Verified Badge Granted'
            : verificationStatus === 'unverified'
              ? 'Blue Verified Badge Revoked'
              : 'Verification Status Updated',
        message:
          verificationStatus === 'verified'
            ? 'Your account is verified. Your blue badge is now active.'
            : verificationNote || `Your verification status is now: ${verificationStatus}.`,
        category: 'verification',
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'user_verification_changed',
        targetType: 'user',
        targetId: String(id),
        summary: `${admin.fullName} set blue badge status for ${updated.fullName} to "${nextBadgeStatus}"`,
      });

      res.json({ user: toPublicUser(updated) });
    } catch {
      res.status(500).json({ error: 'Failed to update verification status.' });
    }
  });

  app.delete('/api/admin/users/:id', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      await db.delete(users).where(eq(users.id, id));
      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'user_deleted',
        targetType: 'user',
        targetId: String(id),
        summary: `${admin.fullName} deleted user ${existing.fullName} (${existing.email})`,
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete user.' });
    }
  });

  // Admin Listings & Moderation
  app.get('/api/admin/listings', requireAdminPerm('moderate_ads'), async (req, res) => {
    try {
      await expireStaleSponsorships();
      const typeFilter = cleanText(req.query.type, 20) || 'all';
      const approvalFilter = cleanText(req.query.approval, 30) || 'all';
      const q = cleanText(req.query.q, 100).toLowerCase();

      type UnifiedAdminListing = {
        type: 'job' | 'market' | 'house';
        id: number;
        userId: number | null;
        authorName: string;
        title: string;
        subtitle: string;
        location: string;
        priceLabel: string;
        whatsapp: string;
        approvalStatus: string;
        moderationReason: string | null;
        lifecycleStatus: string;
        isSponsored: boolean;
        sponsoredUntil: Date | null;
        expiresAt: Date | null;
        createdAt: Date;
        raw: Record<string, unknown>;
      };

      const items: UnifiedAdminListing[] = [];

      if (typeFilter === 'all' || typeFilter === 'jobs') {
        const rows = await db.select().from(jobs).orderBy(desc(jobs.createdAt)).limit(250);
        for (const r of rows) {
          items.push({
            type: 'job',
            id: r.id,
            userId: r.userId,
            authorName: r.authorName,
            title: r.title,
            subtitle: `${r.employer} · ${r.employmentType} · ${r.category}`,
            location: r.location,
            priceLabel: r.salary || 'Negotiable',
            whatsapp: r.whatsapp,
            approvalStatus: r.approvalStatus,
            moderationReason: r.moderationReason,
            lifecycleStatus: r.lifecycleStatus,
            isSponsored: r.isSponsored,
            sponsoredUntil: r.sponsoredUntil,
            expiresAt: r.expiresAt,
            createdAt: r.createdAt,
            raw: r,
          });
        }
      }

      if (typeFilter === 'all' || typeFilter === 'market') {
        const rows = await db.select().from(marketItems).orderBy(desc(marketItems.createdAt)).limit(250);
        for (const r of rows) {
          items.push({
            type: 'market',
            id: r.id,
            userId: r.userId,
            authorName: r.authorName,
            title: r.title,
            subtitle: r.category,
            location: r.location,
            priceLabel: r.currency === 'USD' ? `$${r.price}` : `ZiG ${r.price}`,
            whatsapp: r.whatsapp,
            approvalStatus: r.approvalStatus,
            moderationReason: r.moderationReason,
            lifecycleStatus: r.lifecycleStatus,
            isSponsored: r.isSponsored,
            sponsoredUntil: r.sponsoredUntil,
            expiresAt: r.expiresAt,
            createdAt: r.createdAt,
            raw: r,
          });
        }
      }

      if (typeFilter === 'all' || typeFilter === 'houses') {
        const rows = await db.select().from(houses).orderBy(desc(houses.createdAt)).limit(250);
        for (const r of rows) {
          items.push({
            type: 'house',
            id: r.id,
            userId: r.userId,
            authorName: r.authorName,
            title: r.title,
            subtitle: `${r.propertyType} · ${r.bedrooms} Beds`,
            location: `${r.suburb}, ${r.city}`,
            priceLabel: `$${r.price}/mo`,
            whatsapp: r.whatsapp,
            approvalStatus: r.approvalStatus,
            moderationReason: r.moderationReason,
            lifecycleStatus: r.lifecycleStatus,
            isSponsored: r.isSponsored,
            sponsoredUntil: r.sponsoredUntil,
            expiresAt: r.expiresAt,
            createdAt: r.createdAt,
            raw: r,
          });
        }
      }

      const filtered = items
        .filter((it) => {
          if (approvalFilter !== 'all' && it.approvalStatus !== approvalFilter) return false;
          if (q) {
            return `${it.title} ${it.subtitle} ${it.location} ${it.authorName}`.toLowerCase().includes(q);
          }
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

      res.json({ items: filtered });
    } catch {
      res.status(500).json({ error: 'Failed to load advertisements.' });
    }
  });

  app.patch('/api/admin/listings/:type/:id/moderate', requireAdminPerm('moderate_ads'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const type = String(req.params.type);
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid listing ID.' });
        return;
      }
      const decision = cleanText(req.body?.decision, 30);
      const reason = cleanText(req.body?.reason, 400) || null;

      const statusMap: Record<string, string> = {
        approve: 'approved',
        reject: 'rejected',
        request_correction: 'correction_requested',
      };
      const nextStatus = statusMap[decision];
      if (!nextStatus) {
        res.status(400).json({ error: 'Invalid moderation decision.' });
        return;
      }
      if ((decision === 'reject' || decision === 'request_correction') && !reason) {
        res.status(400).json({ error: 'Please provide a reason for rejecting or requesting corrections.' });
        return;
      }

      let targetUserId: number | null = null;
      let targetTitle = '';

      if (type === 'job') {
        const [updated] = await db
          .update(jobs)
          .set({ approvalStatus: nextStatus, moderationReason: reason, updatedAt: new Date() })
          .where(eq(jobs.id, id))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'Job not found.' });
          return;
        }
        targetUserId = updated.userId;
        targetTitle = updated.title;
      } else if (type === 'market') {
        const [updated] = await db
          .update(marketItems)
          .set({ approvalStatus: nextStatus, moderationReason: reason, updatedAt: new Date() })
          .where(eq(marketItems.id, id))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'Market listing not found.' });
          return;
        }
        targetUserId = updated.userId;
        targetTitle = updated.title;
      } else if (type === 'house') {
        const [updated] = await db
          .update(houses)
          .set({ approvalStatus: nextStatus, moderationReason: reason, updatedAt: new Date() })
          .where(eq(houses.id, id))
          .returning();
        if (!updated) {
          res.status(404).json({ error: 'House listing not found.' });
          return;
        }
        targetUserId = updated.userId;
        targetTitle = updated.title;
      } else {
        res.status(400).json({ error: 'Invalid listing type.' });
        return;
      }

      if (targetUserId) {
        await notifyUser({
          userId: targetUserId,
          title:
            nextStatus === 'approved'
              ? 'Listing Approved'
              : nextStatus === 'rejected'
                ? 'Listing Rejected'
                : 'Corrections Requested',
          message:
            nextStatus === 'approved'
              ? `Your ${type} "${targetTitle}" is now live publicly.`
              : `Your ${type} "${targetTitle}" requires attention: ${reason}`,
          category: 'approval',
        });
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: `listing_${nextStatus}`,
        targetType: type,
        targetId: String(id),
        summary: `${admin.fullName} marked ${type} "${targetTitle}" as ${nextStatus}${reason ? ` (${reason})` : ''}`,
      });

      emitRealtimeEvent({
        type: 'listing:moderated',
        payload: { listingType: type, listingId: id, approvalStatus: nextStatus },
      });

      res.json({ ok: true, approvalStatus: nextStatus });
    } catch {
      res.status(500).json({ error: 'Failed to moderate listing.' });
    }
  });

  app.patch('/api/admin/listings/:type/:id', requireAdminPerm('moderate_ads'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const type = String(req.params.type);
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid listing ID.' });
        return;
      }
      const title = cleanText(req.body?.title, 120);
      const description = cleanText(req.body?.description, 2500);
      const lifecycleStatus = cleanText(req.body?.lifecycleStatus, 20);
      const expiresAtStr = typeof req.body?.expiresAt === 'string' ? req.body.expiresAt : '';
      const expiresAt = expiresAtStr ? new Date(expiresAtStr) : undefined;

      if (lifecycleStatus && !['active', 'filled', 'sold', 'rented', 'expired'].includes(lifecycleStatus)) {
        res.status(400).json({ error: 'Invalid lifecycle status.' });
        return;
      }

      let updatedRow: { id: number; userId: number | null; title: string } | undefined;
      if (type === 'job') {
        [updatedRow] = await db
          .update(jobs)
          .set({
            ...(title ? { title } : {}),
            ...(description ? { description } : {}),
            ...(lifecycleStatus ? { lifecycleStatus } : {}),
            ...(expiresAt && !Number.isNaN(expiresAt.getTime()) ? { expiresAt } : {}),
            updatedAt: new Date(),
          })
          .where(eq(jobs.id, id))
          .returning({ id: jobs.id, userId: jobs.userId, title: jobs.title });
      } else if (type === 'market') {
        [updatedRow] = await db
          .update(marketItems)
          .set({
            ...(title ? { title } : {}),
            ...(description ? { description } : {}),
            ...(lifecycleStatus ? { lifecycleStatus } : {}),
            ...(expiresAt && !Number.isNaN(expiresAt.getTime()) ? { expiresAt } : {}),
            updatedAt: new Date(),
          })
          .where(eq(marketItems.id, id))
          .returning({ id: marketItems.id, userId: marketItems.userId, title: marketItems.title });
      } else if (type === 'house') {
        [updatedRow] = await db
          .update(houses)
          .set({
            ...(title ? { title } : {}),
            ...(description ? { description } : {}),
            ...(lifecycleStatus ? { lifecycleStatus } : {}),
            ...(expiresAt && !Number.isNaN(expiresAt.getTime()) ? { expiresAt } : {}),
            updatedAt: new Date(),
          })
          .where(eq(houses.id, id))
          .returning({ id: houses.id, userId: houses.userId, title: houses.title });
      } else {
        res.status(400).json({ error: 'Invalid listing type.' });
        return;
      }

      if (!updatedRow) {
        res.status(404).json({ error: 'Listing not found.' });
        return;
      }

      if (updatedRow.userId) {
        await notifyUser({
          userId: updatedRow.userId,
          title: 'Listing Updated',
          message: `An administrator updated your ${type} listing "${updatedRow.title}"${lifecycleStatus ? ` (Status: ${lifecycleStatus})` : ''}.`,
          category: 'approval',
          sendExternal: false,
        });
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_edited_listing',
        targetType: type,
        targetId: String(id),
        summary: `${admin.fullName} updated ${type} #${id}`,
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to update listing.' });
    }
  });

  app.delete('/api/admin/listings/expired', requireAdminPerm('moderate_ads'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const now = new Date();
      const [d1, d2, d3] = await Promise.all([
        db
          .delete(jobs)
          .where(or(eq(jobs.lifecycleStatus, 'expired'), lte(jobs.expiresAt, now)))
          .returning({ id: jobs.id }),
        db
          .delete(marketItems)
          .where(or(eq(marketItems.lifecycleStatus, 'expired'), lte(marketItems.expiresAt, now)))
          .returning({ id: marketItems.id }),
        db
          .delete(houses)
          .where(or(eq(houses.lifecycleStatus, 'expired'), lte(houses.expiresAt, now)))
          .returning({ id: houses.id }),
      ]);
      const removed = d1.length + d2.length + d3.length;

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'expired_ads_purged',
        summary: `${admin.fullName} removed ${removed} expired advertisement(s)`,
      });

      res.json({ ok: true, removed });
    } catch {
      res.status(500).json({ error: 'Failed to remove expired advertisements.' });
    }
  });

  app.delete('/api/admin/listings/:type/:id', requireAdminPerm('moderate_ads'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const type = String(req.params.type);
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid listing ID.' });
        return;
      }

      let deletedRow: { id: number } | undefined;
      if (type === 'job') {
        [deletedRow] = await db.delete(jobs).where(eq(jobs.id, id)).returning({ id: jobs.id });
      } else if (type === 'market') {
        [deletedRow] = await db.delete(marketItems).where(eq(marketItems.id, id)).returning({ id: marketItems.id });
      } else if (type === 'house') {
        [deletedRow] = await db.delete(houses).where(eq(houses.id, id)).returning({ id: houses.id });
      } else {
        res.status(400).json({ error: 'Invalid listing type.' });
        return;
      }

      if (!deletedRow) {
        res.status(404).json({ error: 'Listing not found.' });
        return;
      }

      await db
        .update(reports)
        .set({ status: 'resolved', resolutionNote: 'Listing removed by moderator' })
        .where(and(eq(reports.listingType, type), eq(reports.listingId, id)));

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_deleted_listing',
        targetType: type,
        targetId: String(id),
        summary: `${admin.fullName} deleted ${type} #${id}`,
      });

      emitRealtimeEvent({
        type: 'listing:moderated',
        payload: { listingType: type, listingId: id, approvalStatus: 'deleted' },
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete listing.' });
    }
  });

  // Sponsorships & Payments Management
  app.get('/api/admin/sponsorships', requireAdminPerm(['manage_sponsorships', 'manage_payments']), async (_req, res) => {
    try {
      await expireStaleSponsorships();
      const [plans, paymentsRows, activeJobs, activeMarket, activeHouses] = await Promise.all([
        db.select().from(sponsorshipPlans).orderBy(sponsorshipPlans.durationDays),
        db
          .select({
            payment: sponsorshipPayments,
            userName: users.fullName,
            userPhone: users.whatsapp,
          })
          .from(sponsorshipPayments)
          .leftJoin(users, eq(sponsorshipPayments.userId, users.id))
          .orderBy(desc(sponsorshipPayments.createdAt))
          .limit(200),
        db.select().from(jobs).where(eq(jobs.isSponsored, true)),
        db.select().from(marketItems).where(eq(marketItems.isSponsored, true)),
        db.select().from(houses).where(eq(houses.isSponsored, true)),
      ]);

      const payments = paymentsRows.map((r) => ({
        ...r.payment,
        userName: r.userName ?? 'Member',
        userPhone: r.userPhone ?? '',
      }));

      const totalRevenueUsd = payments
        .filter((p) => p.status === 'confirmed' || p.status === 'expired')
        .reduce((acc, p) => acc + p.amountUsd, 0);

      const activeListings = [
        ...activeJobs.map((j) => ({
          type: 'job' as const,
          id: j.id,
          title: j.title,
          authorName: j.authorName,
          approvalStatus: j.approvalStatus,
          sponsoredUntil: j.sponsoredUntil,
        })),
        ...activeMarket.map((m) => ({
          type: 'market' as const,
          id: m.id,
          title: m.title,
          authorName: m.authorName,
          approvalStatus: m.approvalStatus,
          sponsoredUntil: m.sponsoredUntil,
        })),
        ...activeHouses.map((h) => ({
          type: 'house' as const,
          id: h.id,
          title: h.title,
          authorName: h.authorName,
          approvalStatus: h.approvalStatus,
          sponsoredUntil: h.sponsoredUntil,
        })),
      ];

      res.json({
        summary: {
          pendingPayments: payments.filter((p) => p.status === 'pending').length,
          confirmedPayments: payments.filter((p) => p.status === 'confirmed').length,
          expiredSponsorships: payments.filter((p) => p.status === 'expired').length,
          activeSponsoredPosts: activeListings.length,
          totalRevenueUsd,
        },
        plans,
        payments,
        activeListings,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load sponsorship dashboard.' });
    }
  });

  app.post('/api/admin/sponsorship-plans', requireAdminPerm('manage_sponsorships'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const name = cleanText(req.body?.name, 60);
      const durationDays = Math.max(1, Math.min(365, Number(req.body?.durationDays) || 7));
      const priceUsd = Math.max(0.5, Number(req.body?.priceUsd) || 5);

      if (!name) {
        res.status(400).json({ error: 'Plan name is required.' });
        return;
      }

      const [created] = await db
        .insert(sponsorshipPlans)
        .values({ name, durationDays, priceUsd, isActive: true })
        .returning();

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'sponsorship_plan_created',
        summary: `${admin.fullName} created sponsorship plan "${name}" (${durationDays}d · $${priceUsd})`,
      });

      invalidateMetaCache();
      res.status(201).json({ plan: created });
    } catch {
      res.status(500).json({ error: 'Failed to create sponsorship plan.' });
    }
  });

  app.put('/api/admin/sponsorship-plans/:id', requireAdminPerm('manage_sponsorships'), async (req: AuthedAdminRequest, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid sponsorship plan ID.' });
        return;
      }
      const name = cleanText(req.body?.name, 60);
      const durationDays = Number(req.body?.durationDays);
      const priceUsd = Number(req.body?.priceUsd);
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined;

      const [updated] = await db
        .update(sponsorshipPlans)
        .set({
          ...(name ? { name } : {}),
          ...(Number.isFinite(durationDays) && durationDays > 0 ? { durationDays: Math.round(durationDays) } : {}),
          ...(Number.isFinite(priceUsd) && priceUsd > 0 ? { priceUsd } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
        })
        .where(eq(sponsorshipPlans.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Sponsorship plan not found.' });
        return;
      }
      invalidateMetaCache();
      res.json({ plan: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update sponsorship plan.' });
    }
  });

  app.patch('/api/admin/payments/:id', requireAdminPerm('manage_payments'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const paymentId = parsePositiveId(req.params.id);
      if (!paymentId) {
        res.status(400).json({ error: 'Invalid payment ID.' });
        return;
      }
      const action = req.body?.action === 'confirm' ? 'confirm' : req.body?.action === 'reject' ? 'reject' : null;
      const adminNote = cleanText(req.body?.adminNote, 300) || null;

      if (!action) {
        res.status(400).json({ error: 'Specify action "confirm" or "reject".' });
        return;
      }

      const [payment] = await db
        .select()
        .from(sponsorshipPayments)
        .where(eq(sponsorshipPayments.id, paymentId))
        .limit(1);

      if (!payment) {
        res.status(404).json({ error: 'Payment record not found.' });
        return;
      }
      if (payment.status !== 'pending') {
        res.status(400).json({ error: `Payment is already ${payment.status}.` });
        return;
      }

      if (action === 'reject') {
        const [updated] = await db
          .update(sponsorshipPayments)
          .set({
            status: 'rejected',
            adminNote,
            confirmedByAdminId: admin.id,
          })
          .where(eq(sponsorshipPayments.id, paymentId))
          .returning();

        await db
          .update(paymentTransactions)
          .set({ status: 'failed', adminNote, confirmedByAdminId: admin.id, updatedAt: new Date() })
          .where(sql`(${paymentTransactions.metadataJson}->>'legacySponsorshipPaymentId')::int = ${paymentId}`);

        await notifyUser({
          userId: payment.userId,
          title: 'Sponsorship Payment Not Confirmed',
          message: `Payment reference "${payment.paymentReference}" for "${payment.listingTitle}" could not be confirmed.${adminNote ? ` Note: ${adminNote}` : ''}`,
          category: 'sponsorship',
        });

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: 'payment_rejected',
          targetType: payment.listingType,
          targetId: String(payment.listingId),
          summary: `${admin.fullName} rejected sponsorship payment #${paymentId} (${payment.paymentReference})`,
        });

        res.json({ payment: updated });
        return;
      }

      // Confirm payment -> activate sponsorship on listing (only if listing exists; public display still requires approvalStatus='approved')
      const startsAt = new Date();
      const expiresAt = new Date(startsAt.getTime() + 1000 * 60 * 60 * 24 * payment.durationDays);

      await db.transaction(async (tx) => {
        await tx
          .update(sponsorshipPayments)
          .set({
            status: 'confirmed',
            adminNote,
            confirmedByAdminId: admin.id,
            startsAt,
            expiresAt,
          })
          .where(eq(sponsorshipPayments.id, paymentId));

        await tx
          .update(paymentTransactions)
          .set({
            status: 'paid',
            adminNote,
            confirmedByAdminId: admin.id,
            paidAt: startsAt,
            updatedAt: startsAt,
          })
          .where(sql`(${paymentTransactions.metadataJson}->>'legacySponsorshipPaymentId')::int = ${paymentId}`);

        if (payment.listingType === 'job') {
          await tx
            .update(jobs)
            .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: startsAt })
            .where(eq(jobs.id, payment.listingId));
        } else if (payment.listingType === 'market') {
          await tx
            .update(marketItems)
            .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: startsAt })
            .where(eq(marketItems.id, payment.listingId));
        } else if (payment.listingType === 'house') {
          await tx
            .update(houses)
            .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: startsAt })
            .where(eq(houses.id, payment.listingId));
        } else if (payment.listingType === 'social') {
          await tx
            .update(socialPosts)
            .set({ isSponsored: true, sponsoredUntil: expiresAt, updatedAt: startsAt })
            .where(eq(socialPosts.id, payment.listingId));
        }
      });

      await notifyUser({
        userId: payment.userId,
        title: 'Sponsorship Activated',
        message: `Payment confirmed for "${payment.listingTitle}". Sponsorship runs for ${payment.durationDays} days (requires post approval to appear publicly).`,
        category: 'sponsorship',
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'payment_confirmed',
        targetType: payment.listingType,
        targetId: String(payment.listingId),
        summary: `${admin.fullName} confirmed $${payment.amountUsd} payment (${payment.paymentReference}) and activated ${payment.durationDays}-day sponsorship for "${payment.listingTitle}"`,
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to process payment confirmation.' });
    }
  });

  // Categories Management
  app.get('/api/admin/categories', requireAdminPerm('manage_categories'), async (_req, res) => {
    try {
      const rows = await db.select().from(categories).orderBy(categories.section, categories.sortOrder, categories.name);
      res.json({ categories: rows });
    } catch {
      res.status(500).json({ error: 'Failed to load categories.' });
    }
  });

  app.post('/api/admin/categories', requireAdminPerm('manage_categories'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const section = cleanText(req.body?.section, 20);
      const name = cleanText(req.body?.name, 60);
      if (!['job', 'market', 'house'].includes(section) || !name) {
        res.status(400).json({ error: 'Section and category name are required.' });
        return;
      }
      const [created] = await db.insert(categories).values({ section, name, isActive: true }).returning();
      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'category_created',
        summary: `${admin.fullName} added ${section} category "${name}"`,
      });
      invalidateMetaCache();
      res.status(201).json({ category: created });
    } catch {
      res.status(500).json({ error: 'Failed to create category.' });
    }
  });

  app.delete('/api/admin/categories/:id', requireAdminPerm('manage_categories'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid category ID.' });
        return;
      }
      const [deleted] = await db.delete(categories).where(eq(categories.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Category not found.' });
        return;
      }
      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'category_deleted',
        summary: `${admin.fullName} removed ${deleted.section} category "${deleted.name}"`,
      });
      invalidateMetaCache();
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete category.' });
    }
  });

  // Reports Management
  app.get('/api/admin/reports', requireAdminPerm('manage_reports'), async (_req, res) => {
    try {
      const rows = await db.select().from(reports).orderBy(desc(reports.createdAt)).limit(200);
      res.json({ reports: rows });
    } catch {
      res.status(500).json({ error: 'Failed to load reports.' });
    }
  });

  app.patch('/api/admin/reports/:id', requireAdminPerm('manage_reports'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid report ID.' });
        return;
      }
      const status = cleanText(req.body?.status, 20);
      const resolutionNote = cleanText(req.body?.resolutionNote, 300) || null;
      if (!['open', 'resolved', 'dismissed'].includes(status)) {
        res.status(400).json({ error: 'Invalid report status.' });
        return;
      }

      const [updated] = await db
        .update(reports)
        .set({ status, resolutionNote })
        .where(eq(reports.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'report_updated',
        targetType: 'report',
        targetId: String(id),
        summary: `${admin.fullName} marked report #${id} on "${updated.listingTitle}" as ${status}`,
      });

      res.json({ report: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update report.' });
    }
  });

  // Administrators & Permissions (Super Admin Only!)
  app.get('/api/admin/admins', requireAdminPerm('manage_admins'), async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: admins.id,
          username: admins.username,
          email: admins.email,
          fullName: admins.fullName,
          role: admins.role,
          permissions: admins.permissions,
          isActive: admins.isActive,
          createdAt: admins.createdAt,
        })
        .from(admins)
        .orderBy(admins.createdAt);
      res.json({ admins: rows, allPermissions: ALL_PERMISSIONS });
    } catch {
      res.status(500).json({ error: 'Failed to load administrators.' });
    }
  });

  app.post('/api/admin/admins', requireAdminPerm('manage_admins'), async (req: AuthedAdminRequest, res) => {
    try {
      const actor = req.currentAdmin!;
      if (actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Only Super Admin can create administrator accounts.' });
        return;
      }

      const username = cleanText(req.body?.username, 40).toLowerCase();
      const rawEmail = cleanText(req.body?.email, 120).toLowerCase();
      const email = rawEmail || null;
      const fullName = cleanText(req.body?.fullName, 80);
      const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
      const role = cleanText(req.body?.role, 30);

      if (!username || !/^[a-z0-9_.-]+$/.test(username) || username.length < 3) {
        res.status(400).json({ error: 'Username must be at least 3 alphanumeric characters.' });
        return;
      }
      if (email && !isValidAdminEmail(email)) {
        res.status(400).json({ error: 'Enter a valid administrator email address.' });
        return;
      }
      if (email) {
        const [dupEmail] = await db
          .select({ id: admins.id })
          .from(admins)
          .where(ilike(admins.email, email))
          .limit(1);
        if (dupEmail) {
          res.status(400).json({ error: 'An administrator account with this email already exists.' });
          return;
        }
      }
      if (fullName.length < 2 || password.length < 8) {
        res.status(400).json({ error: 'Full name and password (8+ characters) are required.' });
        return;
      }
      if (!['moderator', 'user_manager', 'sponsorship_manager', 'super_admin'].includes(role)) {
        res.status(400).json({ error: 'Invalid administrator role.' });
        return;
      }

      const customPermissions = Array.isArray(req.body?.permissions)
        ? req.body.permissions.filter((p: unknown): p is AdminPermission =>
            ALL_PERMISSIONS.includes(p as AdminPermission)
          )
        : ROLE_DEFAULT_PERMISSIONS[role];

      const [created] = await db
        .insert(admins)
        .values({
          username,
          email,
          fullName,
          passwordHash: hashPassword(password),
          role,
          permissions: role === 'super_admin' ? [...ALL_PERMISSIONS] : customPermissions,
          isActive: true,
        })
        .returning({
          id: admins.id,
          username: admins.username,
          email: admins.email,
          fullName: admins.fullName,
          role: admins.role,
          permissions: admins.permissions,
          isActive: admins.isActive,
          createdAt: admins.createdAt,
        });

      await logAudit({
        actorType: 'admin',
        actorId: String(actor.id),
        actorName: actor.fullName,
        action: 'admin_created',
        targetType: 'admin',
        targetId: String(created.id),
        summary: `${actor.fullName} created ${role} account "${username}"${email ? ` (${email})` : ''}`,
      });

      res.status(201).json({ admin: created });
    } catch {
      res.status(400).json({ error: 'Username already exists or invalid payload.' });
    }
  });

  app.patch('/api/admin/admins/:id', requireAdminPerm('manage_admins'), async (req: AuthedAdminRequest, res) => {
    try {
      const actor = req.currentAdmin!;
      if (actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Only Super Admin can modify administrator permissions.' });
        return;
      }

      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid administrator ID.' });
        return;
      }
      if (id === actor.id && req.body?.isActive === false) {
        res.status(400).json({ error: 'You cannot deactivate your own Super Admin account.' });
        return;
      }

      const role = typeof req.body?.role === 'string' ? req.body.role : undefined;
      const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined;
      const fullName = typeof req.body?.fullName === 'string' ? cleanText(req.body.fullName, 80) : undefined;
      const emailProvided = req.body?.email !== undefined;
      const nextEmailRaw = emailProvided ? cleanText(req.body.email, 120).toLowerCase() : undefined;
      const nextEmail = nextEmailRaw ? nextEmailRaw : null;

      if (emailProvided && nextEmail && !isValidAdminEmail(nextEmail)) {
        res.status(400).json({ error: 'Enter a valid administrator email address.' });
        return;
      }
      if (emailProvided && nextEmail) {
        const [dupEmail] = await db
          .select({ id: admins.id })
          .from(admins)
          .where(and(ilike(admins.email, nextEmail), ne(admins.id, id)))
          .limit(1);
        if (dupEmail) {
          res.status(400).json({ error: 'Another administrator already uses this email address.' });
          return;
        }
      }

      const permissions = Array.isArray(req.body?.permissions)
        ? req.body.permissions.filter((p: unknown): p is AdminPermission =>
            ALL_PERMISSIONS.includes(p as AdminPermission)
          )
        : undefined;

      const [updated] = await db
        .update(admins)
        .set({
          ...(role && ['moderator', 'user_manager', 'sponsorship_manager', 'super_admin'].includes(role)
            ? { role }
            : {}),
          ...(permissions ? { permissions } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
          ...(fullName && fullName.length >= 2 ? { fullName } : {}),
          ...(emailProvided ? { email: nextEmail } : {}),
        })
        .where(eq(admins.id, id))
        .returning({
          id: admins.id,
          username: admins.username,
          email: admins.email,
          fullName: admins.fullName,
          role: admins.role,
          permissions: admins.permissions,
          isActive: admins.isActive,
          createdAt: admins.createdAt,
        });

      if (!updated) {
        res.status(404).json({ error: 'Administrator not found.' });
        return;
      }

      if (emailProvided && nextEmail && updated.role === 'super_admin') {
        await db
          .insert(platformSettings)
          .values({ key: 'admin_email', value: nextEmail, updatedAt: new Date() })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: { value: nextEmail, updatedAt: new Date() },
          });
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(actor.id),
        actorName: actor.fullName,
        action: 'admin_permissions_updated',
        targetType: 'admin',
        targetId: String(id),
        summary: `${actor.fullName} updated details/permissions for "${updated.username}"`,
      });

      res.json({ admin: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update administrator.' });
    }
  });

  // Audit Logs
  app.get('/api/admin/logs', requireAdminPerm('view_logs'), async (_req, res) => {
    try {
      const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
      res.json({ logs: rows });
    } catch {
      res.status(500).json({ error: 'Failed to load audit logs.' });
    }
  });

  // Notification Delivery Status Logs (In-App, Email, WhatsApp)
  app.get('/api/admin/notification-logs', requireAdminPerm('view_logs'), async (req, res) => {
    try {
      const channel = cleanText(req.query.channel, 20);
      const rows = await db
        .select({
          log: notificationDeliveryLogs,
          userName: users.fullName,
          userEmail: users.email,
          notificationTitle: notifications.title,
        })
        .from(notificationDeliveryLogs)
        .leftJoin(users, eq(notificationDeliveryLogs.userId, users.id))
        .leftJoin(notifications, eq(notificationDeliveryLogs.notificationId, notifications.id))
        .where(channel && channel !== 'all' ? eq(notificationDeliveryLogs.channel, channel) : undefined)
        .orderBy(desc(notificationDeliveryLogs.createdAt))
        .limit(150);

      res.json({
        logs: rows.map((r) => ({
          ...r.log,
          userName: r.userName ?? 'Member',
          userEmail: r.userEmail ?? r.log.recipient,
          title: r.notificationTitle ?? null,
        })),
        integrations: {
          emailConfigured: getEmailProviderInfo().configured,
          emailProvider: getEmailProviderInfo().provider,
          emailProviderLabel: getEmailProviderInfo().label,
          whatsappConfigured: Boolean(
            (process.env.WHATSAPP_CLOUD_TOKEN ?? '').trim() &&
              (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim()
          ),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load notification delivery logs.' });
    }
  });

  app.post('/api/admin/email/test', requireAdminPerm('manage_settings'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const providerInfo = getEmailProviderInfo();
      if (!providerInfo.configured) {
        res.status(400).json({
          ok: false,
          error:
            'Email delivery is not configured yet. Add RESEND_API_KEY + EMAIL_FROM (or SMTP_HOST + SMTP_USER + SMTP_PASS) in your server environment secrets.',
          provider: providerInfo.provider,
        });
        return;
      }

      const [adminDb] = await db
        .select({ email: admins.email, fullName: admins.fullName })
        .from(admins)
        .where(eq(admins.id, admin.id))
        .limit(1);

      const requestedTo = cleanText(req.body?.to, 120).toLowerCase();
      const recipient = requestedTo && isValidAdminEmail(requestedTo) ? requestedTo : (adminDb?.email ?? '').trim();
      if (!recipient || !isValidAdminEmail(recipient)) {
        res.status(400).json({ ok: false, error: 'Please provide a valid recipient email address.' });
        return;
      }

      const mail = buildTestEmail({
        recipientName: adminDb?.fullName || admin.fullName || 'Admin',
        providerLabel: providerInfo.label,
      });
      const result = await dispatchExternalEmail({
        to: recipient,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'email_test_sent',
        targetType: 'settings',
        targetId: 'email',
        summary: `Test email to ${recipient} via ${result.provider}: ${result.status}`,
      });

      if (result.status !== 'delivered') {
        res.status(502).json({
          ok: false,
          error: `Test email failed via ${providerInfo.label}: ${result.detail}`,
          provider: result.provider,
        });
        return;
      }

      res.json({
        ok: true,
        message: `Test email sent to ${recipient} via ${providerInfo.label}.`,
        provider: result.provider,
      });
    } catch (err) {
      console.error('Admin test email error:', err);
      res.status(500).json({ ok: false, error: 'Failed to send test email.' });
    }
  });

  // Admin Account Recovery Support (Generate one-time recovery token for verified helpdesk request)
  app.get('/api/admin/recovery', requireAdminPerm('manage_users'), async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: passwordResetTokens.id,
          userId: passwordResetTokens.userId,
          email: passwordResetTokens.email,
          expiresAt: passwordResetTokens.expiresAt,
          usedAt: passwordResetTokens.usedAt,
          createdByAdminId: passwordResetTokens.createdByAdminId,
          createdAt: passwordResetTokens.createdAt,
          userName: users.fullName,
        })
        .from(passwordResetTokens)
        .leftJoin(users, eq(passwordResetTokens.userId, users.id))
        .orderBy(desc(passwordResetTokens.createdAt))
        .limit(80);
      res.json({ requests: rows });
    } catch {
      res.status(500).json({ error: 'Failed to load recovery requests.' });
    }
  });

  app.post('/api/admin/users/:id/recovery-token', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [targetUser] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!targetUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const { rawToken, tokenHash } = generateResetToken();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 1000 * 60 * 120); // 2 hours

      await db.transaction(async (tx) => {
        await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(and(eq(passwordResetTokens.userId, targetUser.id), sql`${passwordResetTokens.usedAt} IS NULL`));

        await tx.insert(passwordResetTokens).values({
          userId: targetUser.id,
          email: targetUser.email,
          tokenHash,
          expiresAt,
          createdByAdminId: admin.id,
        });
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_recovery_token_issued',
        targetType: 'user',
        targetId: String(targetUser.id),
        summary: `${admin.fullName} issued a one-time recovery token for ${targetUser.fullName} (${targetUser.email})`,
      });

      res.json({
        recoveryToken: rawToken,
        expiresAt: expiresAt.toISOString(),
        email: targetUser.email,
      });
    } catch {
      res.status(500).json({ error: 'Failed to generate recovery token.' });
    }
  });

  app.post('/api/admin/users/:id/impersonate', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [targetUser] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!targetUser) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const approvalStatus = resolveAccountApprovalStatus(targetUser);
      if (approvalStatus === 'suspended' || targetUser.accountStatus === 'suspended') {
        res.status(400).json({
          error: 'This user account is suspended. Reactivate the account first before logging in as this user.',
        });
        return;
      }

      const impersonatedBy = {
        adminId: admin.id,
        adminName: admin.fullName || admin.username || 'Administrator',
      };
      const sessionToken = signUserToken({
        userId: targetUser.id,
        uid: targetUser.uid,
        email: targetUser.email,
        tokenVersion: targetUser.tokenVersion ?? 1,
        rememberMe: false,
        impersonatedByAdminId: impersonatedBy.adminId,
        impersonatedByAdminName: impersonatedBy.adminName,
      });

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_impersonate_user',
        targetType: 'user',
        targetId: String(targetUser.id),
        summary: `${admin.fullName} started a 1-hour view-as-user session for ${targetUser.fullName} (${targetUser.email})`,
      });

      res.json({
        token: sessionToken,
        user: {
          ...toPublicUser(targetUser),
          impersonatedBy,
        },
        impersonatedBy,
        expiresInMinutes: 60,
      });
    } catch {
      res.status(500).json({ error: 'Failed to open user session.' });
    }
  });

  // Admin bulk email & in-app reminder for users without a profile photo
  app.post('/api/admin/users/remind-missing-photos', requireAdminPerm('manage_users'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const force = req.body?.force === true;
      const missingPhotoUsers = await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.accountApprovalStatus, 'approved'),
            sql`COALESCE(NULLIF(TRIM(${users.avatar}), ''), NULL) IS NULL`
          )
        );

      let notified = 0;
      let skippedRecent = 0;
      let emailsDelivered = 0;
      let emailsSkippedNotConfigured = 0;
      let emailsFailed = 0;

      for (const row of missingPhotoUsers) {
        const result = await maybeSendProfilePhotoReminder(row.id, { force });
        if (result.sent) {
          notified += 1;
          if (result.emailStatus === 'delivered') emailsDelivered += 1;
          else if (result.emailStatus === 'skipped_not_configured') emailsSkippedNotConfigured += 1;
          else if (result.emailStatus === 'failed') emailsFailed += 1;
        } else if (result.reason === 'cooldown') {
          skippedRecent += 1;
        }
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'profile_photo_reminders_sent',
        summary: `${admin.fullName} reminded ${notified} user(s) without profile photos (${emailsDelivered} emailed, ${skippedRecent} on cooldown)`,
      });

      res.json({
        ok: true,
        usersWithoutPhoto: missingPhotoUsers.length,
        notified,
        skippedRecent,
        emailsDelivered,
        emailsSkippedNotConfigured,
        emailsFailed,
      });
    } catch (err) {
      console.error('Remind missing photos error:', err);
      res.status(500).json({ error: 'Failed to send profile photo reminders.' });
    }
  });

  // Settings & Data Export Backup
  app.get('/api/admin/settings', requireAdminPerm('manage_settings'), async (_req, res) => {
    try {
      const [
        paymentInstructions,
        listingExpiryDays,
        siteName,
        siteTagline,
        siteLogo,
        siteFavicon,
        adminEmail,
        legalPages,
        supportWhatsapp,
      ] = await Promise.all([
        getSettingValue('payment_instructions', ''),
        getSettingValue('listing_expiry_days', '30'),
        getSettingValue('site_name', 'BLUEYAD'),
        getSettingValue('site_tagline', 'CONNECT. DISCOVER. GROW.'),
        getSettingValue('site_logo', ''),
        getSettingValue('site_favicon', ''),
        getSettingValue('admin_email', 'makuhwa05@gmail.com'),
        getLegalPagesFromDb(),
        getSupportWhatsappFromDb(),
      ]);
      res.json({
        paymentInstructions,
        listingExpiryDays: Number(listingExpiryDays) || 30,
        siteName: siteName || 'BLUEYAD',
        siteTagline: siteTagline || 'CONNECT. DISCOVER. GROW.',
        siteLogo: siteLogo || null,
        siteFavicon: siteFavicon || null,
        adminEmail: adminEmail || 'makuhwa05@gmail.com',
        legalPages,
        supportWhatsapp,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load settings.' });
    }
  });

  app.put('/api/admin/settings', requireAdminPerm('manage_settings'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const upserts: Array<[string, string]> = [];

      if (req.body?.paymentInstructions !== undefined) {
        upserts.push(['payment_instructions', cleanText(req.body.paymentInstructions, 500)]);
      }
      if (req.body?.listingExpiryDays !== undefined) {
        const listingExpiryDays = Math.max(1, Math.min(365, Number(req.body.listingExpiryDays) || 30));
        upserts.push(['listing_expiry_days', String(listingExpiryDays)]);
      }

      if (req.body?.supportWhatsappEnabled !== undefined) {
        upserts.push(['support_whatsapp_enabled', req.body.supportWhatsappEnabled ? 'true' : 'false']);
      }
      if (req.body?.supportWhatsappNumber !== undefined) {
        const rawNumber = cleanText(req.body.supportWhatsappNumber, 30);
        const digits = sanitizeWhatsappDigits(rawNumber);
        if (rawNumber && digits.length < 7) {
          res.status(400).json({ error: 'Enter a valid WhatsApp support number including country code (e.g. +263771234567).' });
          return;
        }
        upserts.push(['support_whatsapp_number', rawNumber]);
      }
      if (req.body?.supportWhatsappMessage !== undefined) {
        const msg = cleanText(req.body.supportWhatsappMessage, 400) || DEFAULT_SUPPORT_WHATSAPP_MESSAGE;
        upserts.push(['support_whatsapp_message', msg]);
      }
      if (req.body?.supportWhatsappLink !== undefined) {
        const rawLink = typeof req.body.supportWhatsappLink === 'string' ? req.body.supportWhatsappLink.trim() : '';
        if (rawLink) {
          const safeLink = sanitizeWhatsappLink(rawLink);
          if (!safeLink) {
            res.status(400).json({
              error: 'Enter a valid WhatsApp HTTPS link (e.g. https://chat.whatsapp.com/..., https://wa.me/message/..., or https://whatsapp.com/channel/...).',
            });
            return;
          }
          upserts.push(['support_whatsapp_link', safeLink]);
        } else {
          upserts.push(['support_whatsapp_link', '']);
        }
      }

      if (req.body?.legalPages && typeof req.body.legalPages === 'object') {
        const incoming = req.body.legalPages as Record<string, unknown>;
        for (const slug of LEGAL_SLUGS) {
          if (typeof incoming[slug] === 'string') {
            upserts.push([LEGAL_PAGE_KEYS[slug].key, (incoming[slug] as string).trim().slice(0, 25000)]);
          }
        }
      }

      const siteNameProvided = req.body?.siteName !== undefined;
      const siteName = siteNameProvided ? cleanText(req.body.siteName, 60) || 'BLUEYAD' : undefined;
      if (siteName !== undefined) {
        upserts.push(['site_name', siteName]);
      }

      const siteTaglineProvided = req.body?.siteTagline !== undefined;
      const siteTagline = siteTaglineProvided
        ? cleanText(req.body.siteTagline, 90) || 'CONNECT. DISCOVER. GROW.'
        : undefined;
      if (siteTagline !== undefined) {
        upserts.push(['site_tagline', siteTagline]);
      }

      const adminEmailProvided = req.body?.adminEmail !== undefined;
      const adminEmail = adminEmailProvided ? cleanText(req.body.adminEmail, 120).toLowerCase() : '';

      if (adminEmailProvided && adminEmail && !isValidAdminEmail(adminEmail)) {
        res.status(400).json({ error: 'Enter a valid primary admin email address.' });
        return;
      }

      if (adminEmailProvided) {
        upserts.push(['admin_email', adminEmail]);
        if (adminEmail && admin.role === 'super_admin') {
          await db
            .update(admins)
            .set({ email: adminEmail })
            .where(eq(admins.id, admin.id));
        }
      }

      if (req.body?.siteLogo !== undefined) {
        if (req.body.siteLogo === null || req.body.siteLogo === '') {
          upserts.push(['site_logo', '']);
        } else {
          const cleanLogo = sanitizeBrandAsset(req.body.siteLogo, 700_000);
          if (!cleanLogo) {
            res.status(400).json({
              error: 'Invalid or oversized site logo image. Use a PNG, JPG, or WebP file under 500 KB.',
            });
            return;
          }
          upserts.push(['site_logo', cleanLogo]);
        }
      }

      if (req.body?.siteFavicon !== undefined) {
        if (req.body.siteFavicon === null || req.body.siteFavicon === '') {
          upserts.push(['site_favicon', '']);
        } else {
          const cleanFavicon = sanitizeBrandAsset(req.body.siteFavicon, 200_000);
          if (!cleanFavicon) {
            res.status(400).json({
              error: 'Invalid or oversized favicon image. Use a PNG, JPG, or WebP file under 150 KB.',
            });
            return;
          }
          upserts.push(['site_favicon', cleanFavicon]);
        }
      }

      if (upserts.length > 0) {
        await Promise.all(
          upserts.map(([key, value]) =>
            db
              .insert(platformSettings)
              .values({ key, value, updatedAt: new Date() })
              .onConflictDoUpdate({
                target: platformSettings.key,
                set: { value, updatedAt: new Date() },
              })
          )
        );
      }

      const [latestSiteName, latestTagline, latestLogo, latestFavicon, latestWhatsapp, latestLegalPages] =
        await Promise.all([
          getSettingValue('site_name', 'BLUEYAD'),
          getSettingValue('site_tagline', 'CONNECT. DISCOVER. GROW.'),
          getSettingValue('site_logo', ''),
          getSettingValue('site_favicon', ''),
          getSupportWhatsappFromDb(),
          getLegalPagesFromDb(),
        ]);

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'settings_updated',
        summary: `${admin.fullName} updated platform settings (${latestSiteName})`,
      });

      invalidateMetaCache();
      emitRealtimeEvent({
        type: 'branding:updated',
        payload: {
          siteName: latestSiteName || 'BLUEYAD',
          siteTagline: latestTagline || 'CONNECT. DISCOVER. GROW.',
          siteLogo: latestLogo || null,
          siteFavicon: latestFavicon || null,
          supportWhatsapp: latestWhatsapp,
        },
      });
      res.json({
        ok: true,
        siteName: latestSiteName || 'BLUEYAD',
        siteTagline: latestTagline || 'CONNECT. DISCOVER. GROW.',
        siteLogo: latestLogo || null,
        siteFavicon: latestFavicon || null,
        supportWhatsapp: latestWhatsapp,
        legalPages: latestLegalPages,
      });
    } catch {
      res.status(500).json({ error: 'Failed to save settings.' });
    }
  });

  app.get('/api/admin/export-backup', requireAdminPerm('manage_settings'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const [
        allUsers,
        allJobs,
        allMarket,
        allHouses,
        allPayments,
        allCentralTx,
        allDatingProfiles,
        allDatingSubs,
        allReports,
        allCategories,
        allWalletTxs,
      ] = await Promise.all([
        db.select().from(users),
        db.select().from(jobs),
        db.select().from(marketItems),
        db.select().from(houses),
        db.select().from(sponsorshipPayments),
        db.select().from(paymentTransactions),
        db.select().from(datingProfiles),
        db.select().from(datingSubscriptions),
        db.select().from(reports),
        db.select().from(categories),
        db.select().from(walletTransactions),
      ]);

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'backup_exported',
        summary: `${admin.fullName} exported full PostgreSQL JSON backup snapshot`,
      });

      res.setHeader('Content-Disposition', `attachment; filename="blueyad_backup_${Date.now()}.json"`);
      res.json({
        exportedAt: new Date().toISOString(),
        users: allUsers.map(toPublicUser),
        jobs: allJobs,
        marketItems: allMarket,
        houses: allHouses,
        sponsorshipPayments: allPayments,
        paymentTransactions: allCentralTx,
        walletTransactions: allWalletTxs,
        datingProfiles: allDatingProfiles,
        datingSubscriptions: allDatingSubs,
        reports: allReports,
        categories: allCategories,
      });
    } catch {
      res.status(500).json({ error: 'Failed to export backup.' });
    }
  });

  // Register Social Feed, Dating/Singles, Media, Translation, Location, Chat & Platform Config Routes
  registerPlatformConfigRoutes(app, {
    requireUserAuth: requireUserAuth as express.RequestHandler,
    requireAdminPerm: (perm) => requireAdminPerm(perm) as express.RequestHandler,
  });

  registerMediaRoutes(app, {
    requireUserAuth: requireUserAuth as express.RequestHandler,
  });

  registerTranslationRoutes(app);

  registerLocationRoutes(app, {
    resolveUser: resolveFirebaseUser,
    requireUserAuth: requireUserAuth as express.RequestHandler,
  });

  registerChatRoutes(app, {
    requireUserAuth: requireUserAuth as express.RequestHandler,
  });

  registerSocialRoutes(app, {
    resolveUser: resolveFirebaseUser,
    requireUserAuth: requireUserAuth as express.RequestHandler,
    requireAdminPerm: (perm) => requireAdminPerm(perm) as express.RequestHandler,
  });

  registerDatingAndPaymentRoutes(app, {
    requireUserAuth: requireUserAuth as express.RequestHandler,
    requireAdminPerm: (perm) => requireAdminPerm(perm) as express.RequestHandler,
  });

  registerImageOptimizationRoutes(app);

  registerRealtimeRoutes(app, {
    resolveUser: resolveFirebaseUser,
  });

  registerWelcomeRoutes(app, {
    resolveUser: resolveFirebaseUser,
    requireUserAuth: requireUserAuth as express.RequestHandler,
  });

  registerSeoRoutes(app);

  registerLinkPreviewRoutes(app);

  registerVerificationRoutes(app, {
    requireUserSession: requireUserSession as express.RequestHandler,
    requireApprovedUserAuth: requireUserAuth as express.RequestHandler,
    requireAdminPerm: (perm) => requireAdminPerm(perm) as express.RequestHandler,
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send('export default function registerDevSW() {}\n');
    });
    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(
        "self.addEventListener('install', () => self.skipWaiting());\n" +
          "self.addEventListener('activate', (e) => e.waitUntil(self.registration.unregister().then(() => caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))))));\n"
      );
    });
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    // Inject dynamic Open Graph & Twitter preview metadata for crawlers and direct links
    // Regex /^\/@[^/]+\.(\d+)\/?$/ matches profile links without touching Vite's /@vite, /@fs, or /@react-refresh
    app.get(['/', '/post/:itemKey', /^\/@[^/]+\.(\d+)\/?$/, '/profile/:id'], async (req, res, next) => {
      try {
        const indexPath = path.resolve(process.cwd(), 'index.html');
        const template = await fs.promises.readFile(indexPath, 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const withOg = await injectOpenGraphHtml(transformed, req);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(withOg);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    const prodIndexPath = path.join(distPath, 'index.html');
    const cachedProdHtml = fs.existsSync(prodIndexPath) ? fs.readFileSync(prodIndexPath, 'utf-8') : null;
    app.use(express.static(distPath, { index: false }));
    app.get('*', async (req, res) => {
      try {
        const rawHtml =
          cachedProdHtml ?? (await fs.promises.readFile(prodIndexPath, 'utf-8'));
        const withOg = await injectOpenGraphHtml(rawHtml, req);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(withOg);
      } catch {
        res.sendFile(prodIndexPath);
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BLUEYAD server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
