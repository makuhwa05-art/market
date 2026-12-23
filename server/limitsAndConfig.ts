import express from 'express';
import { and, count, eq, gte, inArray } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  houses,
  jobs,
  marketItems,
  mediaAssets,
  platformSettings,
  socialComments,
  socialLikes,
  socialPosts,
  socialShares,
  users,
} from '../src/db/schema.ts';
import type { FeedSortMode, PlatformConfig, PlatformConfigSummary, TierUsageLimits, UserQuotaStatus } from '../src/types.ts';
import { logAudit, type AdminPermission } from './repository.ts';
import { isUserBlueVerified } from './verificationService.ts';

type DbUser = typeof users.$inferSelect;
type DbAdmin = { id: number; username: string; fullName: string; role: string; permissions: string[] };

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

interface AuthedAdminRequest extends express.Request {
  currentAdmin?: DbAdmin;
}

const CONFIG_KEY = 'phase3_platform_config';

export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  limits: {
    verified: {
      socialPostsPerDay: 25,
      maxPhotosPerPost: 8,
      maxVideosPerDay: 6,
      maxVideoSizeMb: 40,
      maxImageSizeMb: 8,
      listingSubmissionsPerDay: 15,
      dailyInteractionsLimit: 250,
    },
    nonVerified: {
      socialPostsPerDay: 5,
      maxPhotosPerPost: 2,
      maxVideosPerDay: 1,
      maxVideoSizeMb: 12,
      maxImageSizeMb: 4,
      listingSubmissionsPerDay: 3,
      dailyInteractionsLimit: 50,
    },
  },
  media: {
    allowedImageTypes: ['image/jpeg', 'image/png', 'image/webp'],
    allowedVideoTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
    allowVideoUploads: true,
  },
  languages: {
    supported: ['en', 'sn', 'nd', 'sw', 'fr', 'pt'],
    defaultLanguage: 'en',
    translationEnabled: true,
  },
  location: {
    autoDetectCountry: true,
    defaultCountry: 'Zimbabwe',
  },
  ranking: {
    defaultSort: 'recommended',
    likesWeight: 3.0,
    viewsWeight: 0.45,
    commentsWeight: 4.0,
    sharesWeight: 5.0,
    recencyDecayHours: 24,
  },
  sponsored: {
    enabled: true,
    frequency: 4,
    maxPerFeed: 3,
    defaultPriceUsd: 5,
    defaultDurationDays: 7,
  },
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function normalizeTierLimits(raw: Partial<TierUsageLimits> | undefined, fb: TierUsageLimits): TierUsageLimits {
  return {
    socialPostsPerDay: clampInt(raw?.socialPostsPerDay, 1, 500, fb.socialPostsPerDay),
    maxPhotosPerPost: clampInt(raw?.maxPhotosPerPost, 1, 20, fb.maxPhotosPerPost),
    maxVideosPerDay: clampInt(raw?.maxVideosPerDay, 0, 100, fb.maxVideosPerDay),
    maxVideoSizeMb: clampInt(raw?.maxVideoSizeMb, 1, 250, fb.maxVideoSizeMb),
    maxImageSizeMb: clampInt(raw?.maxImageSizeMb, 1, 25, fb.maxImageSizeMb),
    listingSubmissionsPerDay: clampInt(raw?.listingSubmissionsPerDay, 1, 200, fb.listingSubmissionsPerDay),
    dailyInteractionsLimit: clampInt(raw?.dailyInteractionsLimit, 5, 5000, fb.dailyInteractionsLimit),
  };
}

export function sanitizePlatformConfig(input: Partial<PlatformConfig> | undefined): PlatformConfig {
  const validLangs = new Set(['en', 'sn', 'nd', 'sw', 'fr', 'pt']);
  const validImages = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const validVideos = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
  const validSorts = new Set<FeedSortMode>(['recommended', 'popular', 'latest']);

  const supportedRaw = Array.isArray(input?.languages?.supported)
    ? input!.languages!.supported.filter((l): l is string => typeof l === 'string' && validLangs.has(l))
    : DEFAULT_PLATFORM_CONFIG.languages.supported;
  const supported = supportedRaw.length > 0 ? Array.from(new Set(['en', ...supportedRaw])) : ['en'];

  const defLang =
    typeof input?.languages?.defaultLanguage === 'string' && supported.includes(input.languages.defaultLanguage)
      ? input.languages.defaultLanguage
      : 'en';

  const allowedImgRaw = Array.isArray(input?.media?.allowedImageTypes)
    ? input!.media!.allowedImageTypes.filter((m): m is string => typeof m === 'string' && validImages.has(m))
    : DEFAULT_PLATFORM_CONFIG.media.allowedImageTypes;
  const allowedImageTypes = allowedImgRaw.length > 0 ? Array.from(new Set(allowedImgRaw)) : DEFAULT_PLATFORM_CONFIG.media.allowedImageTypes;

  const allowedVidRaw = Array.isArray(input?.media?.allowedVideoTypes)
    ? input!.media!.allowedVideoTypes.filter((m): m is string => typeof m === 'string' && validVideos.has(m))
    : DEFAULT_PLATFORM_CONFIG.media.allowedVideoTypes;
  const allowedVideoTypes = allowedVidRaw.length > 0 ? Array.from(new Set(allowedVidRaw)) : DEFAULT_PLATFORM_CONFIG.media.allowedVideoTypes;

  const defaultSort =
    typeof input?.ranking?.defaultSort === 'string' && validSorts.has(input.ranking.defaultSort as FeedSortMode)
      ? (input.ranking.defaultSort as FeedSortMode)
      : DEFAULT_PLATFORM_CONFIG.ranking.defaultSort;

  return {
    limits: {
      verified: normalizeTierLimits(input?.limits?.verified, DEFAULT_PLATFORM_CONFIG.limits.verified),
      nonVerified: normalizeTierLimits(input?.limits?.nonVerified, DEFAULT_PLATFORM_CONFIG.limits.nonVerified),
    },
    media: {
      allowedImageTypes,
      allowedVideoTypes,
      allowVideoUploads:
        typeof input?.media?.allowVideoUploads === 'boolean'
          ? input.media.allowVideoUploads
          : DEFAULT_PLATFORM_CONFIG.media.allowVideoUploads,
    },
    languages: {
      supported,
      defaultLanguage: defLang,
      translationEnabled:
        typeof input?.languages?.translationEnabled === 'boolean'
          ? input.languages.translationEnabled
          : DEFAULT_PLATFORM_CONFIG.languages.translationEnabled,
    },
    location: {
      autoDetectCountry:
        typeof input?.location?.autoDetectCountry === 'boolean'
          ? input.location.autoDetectCountry
          : DEFAULT_PLATFORM_CONFIG.location.autoDetectCountry,
      defaultCountry:
        typeof input?.location?.defaultCountry === 'string' && input.location.defaultCountry.trim()
          ? input.location.defaultCountry.trim().slice(0, 60)
          : DEFAULT_PLATFORM_CONFIG.location.defaultCountry,
    },
    ranking: {
      defaultSort,
      likesWeight: clampFloat(input?.ranking?.likesWeight, 0, 50, DEFAULT_PLATFORM_CONFIG.ranking.likesWeight),
      viewsWeight: clampFloat(input?.ranking?.viewsWeight, 0, 20, DEFAULT_PLATFORM_CONFIG.ranking.viewsWeight),
      commentsWeight: clampFloat(input?.ranking?.commentsWeight, 0, 50, DEFAULT_PLATFORM_CONFIG.ranking.commentsWeight),
      sharesWeight: clampFloat(input?.ranking?.sharesWeight, 0, 50, DEFAULT_PLATFORM_CONFIG.ranking.sharesWeight),
      recencyDecayHours: clampInt(input?.ranking?.recencyDecayHours, 1, 720, DEFAULT_PLATFORM_CONFIG.ranking.recencyDecayHours),
    },
    sponsored: {
      enabled:
        typeof input?.sponsored?.enabled === 'boolean'
          ? input.sponsored.enabled
          : DEFAULT_PLATFORM_CONFIG.sponsored.enabled,
      frequency: clampInt(input?.sponsored?.frequency, 2, 20, DEFAULT_PLATFORM_CONFIG.sponsored.frequency),
      maxPerFeed: clampInt(input?.sponsored?.maxPerFeed, 0, 15, DEFAULT_PLATFORM_CONFIG.sponsored.maxPerFeed),
      defaultPriceUsd: clampFloat(input?.sponsored?.defaultPriceUsd, 1, 5000, DEFAULT_PLATFORM_CONFIG.sponsored.defaultPriceUsd),
      defaultDurationDays: clampInt(input?.sponsored?.defaultDurationDays, 1, 365, DEFAULT_PLATFORM_CONFIG.sponsored.defaultDurationDays),
    },
  };
}

let cachedConfig: { value: PlatformConfig; expiresAtMs: number } | null = null;

export function invalidatePlatformConfigCache(): void {
  cachedConfig = null;
}

export async function getPlatformConfig(): Promise<PlatformConfig> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAtMs > now) {
    return cachedConfig.value;
  }

  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, CONFIG_KEY))
    .limit(1);

  let resolved = DEFAULT_PLATFORM_CONFIG;
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as Partial<PlatformConfig>;
      resolved = sanitizePlatformConfig(parsed);
    } catch {
      resolved = DEFAULT_PLATFORM_CONFIG;
    }
  }
  cachedConfig = { value: resolved, expiresAtMs: now + 20_000 };
  return resolved;
}

export async function getPublicPlatformConfigSummary(): Promise<PlatformConfigSummary> {
  const cfg = await getPlatformConfig();
  return {
    supportedLanguages: cfg.languages.supported,
    defaultLanguage: cfg.languages.defaultLanguage,
    translationEnabled: cfg.languages.translationEnabled,
    translationConfigured: Boolean((process.env.GEMINI_API_KEY ?? '').trim()),
    autoDetectCountry: cfg.location.autoDetectCountry,
    defaultCountry: cfg.location.defaultCountry,
    defaultSort: cfg.ranking.defaultSort,
    sponsoredEnabled: cfg.sponsored.enabled,
    sponsoredFrequency: cfg.sponsored.frequency,
    sponsoredMaxPerFeed: cfg.sponsored.maxPerFeed,
    allowVideoUploads: cfg.media.allowVideoUploads,
    allowedImageTypes: cfg.media.allowedImageTypes,
    allowedVideoTypes: cfg.media.allowedVideoTypes,
  };
}

export function getLimitsForUser(
  user: Pick<
    DbUser,
    'accountApprovalStatus' | 'accountStatus' | 'isBlueVerified' | 'verificationBadgeStatus'
  >,
  config: PlatformConfig
): {
  tier: 'verified' | 'non_verified';
  limits: TierUsageLimits;
} {
  const isVerified = isUserBlueVerified(user);
  return {
    tier: isVerified ? 'verified' : 'non_verified',
    limits: isVerified ? config.limits.verified : config.limits.nonVerified,
  };
}

function getUtcDayStart(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
}

export async function getUserQuotaStatus(user: DbUser): Promise<UserQuotaStatus> {
  const config = await getPlatformConfig();
  const { tier, limits } = getLimitsForUser(user, config);
  const since = getUtcDayStart();

  const [
    [postsCount],
    [videosCount],
    [jobsCount],
    [marketCount],
    [housesCount],
    [likesCount],
    [commentsCount],
    [sharesCount],
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(socialPosts)
      .where(and(eq(socialPosts.userId, user.id), gte(socialPosts.createdAt, since))),
    db
      .select({ value: count() })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.userId, user.id), eq(mediaAssets.mediaType, 'video'), gte(mediaAssets.createdAt, since))),
    db
      .select({ value: count() })
      .from(jobs)
      .where(and(eq(jobs.userId, user.id), gte(jobs.createdAt, since))),
    db
      .select({ value: count() })
      .from(marketItems)
      .where(and(eq(marketItems.userId, user.id), gte(marketItems.createdAt, since))),
    db
      .select({ value: count() })
      .from(houses)
      .where(and(eq(houses.userId, user.id), gte(houses.createdAt, since))),
    db
      .select({ value: count() })
      .from(socialLikes)
      .where(and(eq(socialLikes.userId, user.id), gte(socialLikes.createdAt, since))),
    db
      .select({ value: count() })
      .from(socialComments)
      .where(and(eq(socialComments.userId, user.id), gte(socialComments.createdAt, since))),
    db
      .select({ value: count() })
      .from(socialShares)
      .where(and(eq(socialShares.userId, user.id), gte(socialShares.createdAt, since))),
  ]);

  const usedSocialPosts = Number(postsCount?.value ?? 0);
  const usedVideos = Number(videosCount?.value ?? 0);
  const usedListings = Number(jobsCount?.value ?? 0) + Number(marketCount?.value ?? 0) + Number(housesCount?.value ?? 0);
  const usedInteractions =
    Number(likesCount?.value ?? 0) + Number(commentsCount?.value ?? 0) + Number(sharesCount?.value ?? 0);

  return {
    tier,
    limits,
    usedToday: {
      socialPosts: usedSocialPosts,
      videos: usedVideos,
      listings: usedListings,
      interactions: usedInteractions,
    },
    remainingToday: {
      socialPosts: Math.max(0, limits.socialPostsPerDay - usedSocialPosts),
      videos: Math.max(0, limits.maxVideosPerDay - usedVideos),
      listings: Math.max(0, limits.listingSubmissionsPerDay - usedListings),
      interactions: Math.max(0, limits.dailyInteractionsLimit - usedInteractions),
    },
  };
}

export async function checkActionQuota(
  user: DbUser,
  kind: 'social_post' | 'video_upload' | 'listing' | 'interaction'
): Promise<{ allowed: boolean; error?: string; quota: UserQuotaStatus }> {
  const quota = await getUserQuotaStatus(user);
  const tierLabel = quota.tier === 'verified' ? 'Verified' : 'Non-Verified';
  if (kind === 'social_post' && quota.remainingToday.socialPosts <= 0) {
    return {
      allowed: false,
      quota,
      error: `Daily Social post limit reached (${quota.limits.socialPostsPerDay}/day for ${tierLabel} accounts).${
        quota.tier === 'non_verified' ? ' Verify your account for higher daily limits.' : ''
      }`,
    };
  }
  if (kind === 'video_upload' && quota.remainingToday.videos <= 0) {
    return {
      allowed: false,
      quota,
      error: `Daily video upload limit reached (${quota.limits.maxVideosPerDay}/day for ${tierLabel} accounts).`,
    };
  }
  if (kind === 'listing' && quota.remainingToday.listings <= 0) {
    return {
      allowed: false,
      quota,
      error: `Daily listing submission limit reached (${quota.limits.listingSubmissionsPerDay}/day for ${tierLabel} accounts).`,
    };
  }
  if (kind === 'interaction' && quota.remainingToday.interactions <= 0) {
    return {
      allowed: false,
      quota,
      error: `Daily interaction limit reached (${quota.limits.dailyInteractionsLimit}/day for ${tierLabel} accounts).`,
    };
  }
  return { allowed: true, quota };
}

export function registerPlatformConfigRoutes(
  app: express.Express,
  deps: {
    requireUserAuth: express.RequestHandler;
    requireAdminPerm: (perm?: AdminPermission | AdminPermission[]) => express.RequestHandler;
  }
) {
  app.get('/api/config/public', async (_req, res) => {
    try {
      const summary = await getPublicPlatformConfigSummary();
      res.json({ config: summary });
    } catch {
      res.status(500).json({ error: 'Failed to load platform configuration.' });
    }
  });

  app.get('/api/limits/me', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const quota = await getUserQuotaStatus(user);
      const config = await getPlatformConfig();
      res.json({
        quota,
        media: config.media,
      });
    } catch {
      res.status(500).json({ error: 'Failed to load account limits.' });
    }
  });

  app.get('/api/admin/platform-config', deps.requireAdminPerm('manage_settings'), async (_req, res) => {
    try {
      const config = await getPlatformConfig();
      res.json({
        config,
        integrations: {
          geminiConfigured: Boolean((process.env.GEMINI_API_KEY ?? '').trim()),
          paynowConfigured: Boolean(
            (process.env.PAYNOW_INTEGRATION_ID ?? '').trim() && (process.env.PAYNOW_INTEGRATION_KEY ?? '').trim()
          ),
          paypalConfigured: Boolean(
            (process.env.PAYPAL_CLIENT_ID ?? '').trim() && (process.env.PAYPAL_CLIENT_SECRET ?? '').trim()
          ),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load platform configuration.' });
    }
  });

  app.put(
    '/api/admin/platform-config',
    deps.requireAdminPerm('manage_settings'),
    async (req: AuthedAdminRequest, res) => {
      try {
        const admin = req.currentAdmin!;
        const current = await getPlatformConfig();
        const incoming = req.body?.config ?? req.body ?? {};
        const merged: Partial<PlatformConfig> = {
          limits: {
            verified: { ...current.limits.verified, ...(incoming.limits?.verified ?? {}) },
            nonVerified: { ...current.limits.nonVerified, ...(incoming.limits?.nonVerified ?? {}) },
          },
          media: { ...current.media, ...(incoming.media ?? {}) },
          languages: { ...current.languages, ...(incoming.languages ?? {}) },
          location: { ...current.location, ...(incoming.location ?? {}) },
          ranking: { ...current.ranking, ...(incoming.ranking ?? {}) },
          sponsored: { ...current.sponsored, ...(incoming.sponsored ?? {}) },
        };

        const sanitized = sanitizePlatformConfig(merged);
        await db
          .insert(platformSettings)
          .values({
            key: CONFIG_KEY,
            value: JSON.stringify(sanitized),
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: platformSettings.key,
            set: {
              value: JSON.stringify(sanitized),
              updatedAt: new Date(),
            },
          });

        invalidatePlatformConfigCache();

        await logAudit({
          actorType: 'admin',
          actorId: String(admin.id),
          actorName: admin.fullName,
          action: 'platform_config_updated',
          targetType: 'platform_settings',
          targetId: CONFIG_KEY,
          summary: `${admin.fullName} updated Phase 3 Platform Configuration (limits, media, languages, ranking, sponsored rules)`,
        });

        res.json({ config: sanitized });
      } catch (err) {
        console.error('Platform config save error:', err);
        res.status(500).json({ error: 'Failed to save platform configuration.' });
      }
    }
  );
}
