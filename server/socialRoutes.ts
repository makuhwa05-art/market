import crypto from 'node:crypto';
import express from 'express';
import { and, count, desc, eq, gte, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  contentViews,
  datingBlocks,
  datingProfiles,
  houses,
  jobs,
  marketItems,
  mediaAssets,
  platformSettings,
  savedListings,
  socialComments,
  socialLikes,
  socialPosts,
  socialShares,
  sponsoredCampaigns,
  sponsoredEvents,
  users,
  type PostMediaAttachment,
} from '../src/db/schema.ts';
import { sanitizeImageValue } from './phone.ts';
import {
  checkActionQuota,
  getLimitsForUser,
  getPlatformConfig,
} from './limitsAndConfig.ts';
import {
  ensureSeeded,
  expireStaleSponsorships,
  logAudit,
  notifyUser,
  type AdminPermission,
} from './repository.ts';
import { createRateLimiter, getClientIp } from './security.ts';

type DbUser = typeof users.$inferSelect;
type DbAdmin = { id: number; username: string; fullName: string; role: string; permissions: string[] };

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

interface AuthedAdminRequest extends express.Request {
  currentAdmin?: DbAdmin;
}

export type SocialTargetType = 'social' | 'house' | 'single' | 'job' | 'market';
const VALID_TARGET_TYPES = new Set<SocialTargetType>(['social', 'house', 'single', 'job', 'market']);

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function parsePositiveId(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function getSetting(key: string, fallback: string): Promise<string> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
  return row?.value ?? fallback;
}

function buildViewerKey(req: express.Request, viewer: DbUser | null): string {
  if (viewer) return `u:${viewer.id}`;
  const raw = `${getClientIp(req)}|${String(req.headers['user-agent'] || '').slice(0, 80)}`;
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
  return `g:${hash}`;
}

export interface UnifiedSocialItem {
  id: string;
  itemType: SocialTargetType;
  targetId: number;
  authorId: number;
  authorName: string;
  authorAvatar: string | null;
  authorVerified: boolean;
  country?: string;
  province?: string;
  location: string;
  categoryLabel: string;
  title: string;
  content: string;
  images: string[];
  media: PostMediaAttachment[];
  createdAt: string;
  editedAt?: string | null;
  isSponsored: boolean;
  campaignKey?: string;
  ctaUrl?: string | null;
  ctaLabel?: string | null;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  viewsCount: number;
  popularityScore?: number;
  likedByMe: boolean;
  savedByMe?: boolean;
  meta: {
    price?: number;
    currency?: string;
    propertyType?: string;
    bedrooms?: number;
    employer?: string;
    salary?: string;
    employmentType?: string;
    age?: number;
    gender?: string;
    intention?: string;
    childrenCount?: number | null;
    suburb?: string;
    city?: string;
    lifecycleStatus?: string;
  };
  rawItem?: Record<string, unknown>;
}

async function resolveTargetOwnerAndLabel(
  targetType: SocialTargetType,
  targetId: number
): Promise<{ ownerId: number | null; label: string } | null> {
  if (targetType === 'social') {
    const [row] = await db
      .select({ ownerId: socialPosts.userId, content: socialPosts.content })
      .from(socialPosts)
      .where(eq(socialPosts.id, targetId))
      .limit(1);
    if (!row) return null;
    const snippet = row.content ? `"${row.content.slice(0, 40)}${row.content.length > 40 ? '...' : ''}"` : 'Social post';
    return { ownerId: row.ownerId, label: snippet };
  }
  if (targetType === 'house') {
    const [row] = await db.select({ ownerId: houses.userId, title: houses.title }).from(houses).where(eq(houses.id, targetId)).limit(1);
    return row ? { ownerId: row.ownerId, label: `property "${row.title}"` } : null;
  }
  if (targetType === 'job') {
    const [row] = await db.select({ ownerId: jobs.userId, title: jobs.title }).from(jobs).where(eq(jobs.id, targetId)).limit(1);
    return row ? { ownerId: row.ownerId, label: `job "${row.title}"` } : null;
  }
  if (targetType === 'market') {
    const [row] = await db
      .select({ ownerId: marketItems.userId, title: marketItems.title })
      .from(marketItems)
      .where(eq(marketItems.id, targetId))
      .limit(1);
    return row ? { ownerId: row.ownerId, label: `listing "${row.title}"` } : null;
  }
  if (targetType === 'single') {
    const [row] = await db
      .select({ ownerId: datingProfiles.userId })
      .from(datingProfiles)
      .where(eq(datingProfiles.id, targetId))
      .limit(1);
    return row ? { ownerId: row.ownerId, label: 'Singles profile' } : null;
  }
  return null;
}

export function registerSocialRoutes(
  app: express.Express,
  deps: {
    resolveUser: (req: express.Request) => Promise<DbUser | null>;
    requireUserAuth: express.RequestHandler;
    requireAdminPerm: (perm?: AdminPermission | AdminPermission[]) => express.RequestHandler;
  }
) {
  const { resolveUser, requireUserAuth, requireAdminPerm } = deps;
  const socialWriteLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 60,
    keyPrefix: 'social_write',
    message: 'Too many social actions in a short time. Please slow down briefly.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
  });

  // Unified Social Feed: Houses + Singles + Jobs + Market + General Social Posts
  app.get('/api/social/feed', async (req, res) => {
    try {
      await ensureSeeded();
      await expireStaleSponsorships();

      const viewer = await resolveUser(req);
      const config = await getPlatformConfig();
      const filter = cleanText(req.query.filter, 20).toLowerCase() || 'all';
      const q = cleanText(req.query.q, 100);
      const countryFilter = cleanText(req.query.country, 60);
      const provinceFilter = cleanText(req.query.province, 60);
      const locationFilter = cleanText(req.query.location, 60);
      const sortRaw = cleanText(req.query.sort, 20).toLowerCase();
      const sortMode =
        sortRaw === 'recommended' || sortRaw === 'popular' || sortRaw === 'latest'
          ? sortRaw
          : config.ranking.defaultSort;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(40, Math.max(6, Number(req.query.limit) || 16));
      const now = new Date();
      const viewerKey = buildViewerKey(req, viewer);

      const datingEnabled = (await getSetting('dating_enabled', 'true')) === 'true';

      // Check viewer dating profile & blocks for opposite-gender Singles visibility
      let viewerGender: string | null = null;
      const blockedProfileIds = new Set<number>();
      const blockedByUserIds = new Set<number>();

      if (viewer) {
        const [vpRows, blocksAsBlocker, blocksAsTarget] = await Promise.all([
          db.select().from(datingProfiles).where(eq(datingProfiles.userId, viewer.id)).limit(1),
          db
            .select({ profileId: datingBlocks.blockedProfileId })
            .from(datingBlocks)
            .where(eq(datingBlocks.blockerUserId, viewer.id)),
          db
            .select({ blockerUserId: datingBlocks.blockerUserId })
            .from(datingBlocks)
            .where(eq(datingBlocks.blockedUserId, viewer.id)),
        ]);
        if (vpRows[0]?.gender === 'male' || vpRows[0]?.gender === 'female') {
          viewerGender = vpRows[0].gender;
        }
        blocksAsBlocker.forEach((b) => blockedProfileIds.add(b.profileId));
        blocksAsTarget.forEach((b) => blockedByUserIds.add(b.blockerUserId));
      }

      const includeGeneral = filter === 'all' || filter === 'general';
      const includeHouses = filter === 'all' || filter === 'houses';
      const includeJobs = filter === 'all' || filter === 'jobs';
      const includeMarket = filter === 'all' || filter === 'market';
      const includeSingles = (filter === 'all' || filter === 'singles') && datingEnabled;

      const qPattern = q ? `%${q}%` : '';

      const [generalRows, houseRows, jobRows, marketRows, singleRows, campaignRows, recentSponsoredImpressions] =
        await Promise.all([
          includeGeneral
            ? db
                .select({
                  post: socialPosts,
                  userAvatar: users.avatar,
                  userVerified: users.verificationStatus,
                  userStatus: users.accountStatus,
                })
                .from(socialPosts)
                .innerJoin(users, eq(socialPosts.userId, users.id))
                .where(
                  and(
                    eq(socialPosts.isApproved, true),
                    eq(users.accountStatus, 'active'),
                    ...(countryFilter && countryFilter !== 'All'
                      ? [ilike(socialPosts.country, countryFilter)]
                      : []),
                    ...(provinceFilter && provinceFilter !== 'All'
                      ? [ilike(socialPosts.province, provinceFilter)]
                      : []),
                    ...(locationFilter && locationFilter !== 'All'
                      ? [ilike(socialPosts.location, `%${locationFilter}%`)]
                      : []),
                    ...(qPattern
                      ? [
                          or(
                            ilike(socialPosts.content, qPattern),
                            ilike(socialPosts.authorName, qPattern),
                            ilike(socialPosts.location, qPattern),
                            ilike(socialPosts.category, qPattern)
                          )!,
                        ]
                      : [])
                  )
                )
                .orderBy(desc(socialPosts.createdAt))
                .limit(60)
            : Promise.resolve([]),

          includeHouses
            ? db
                .select({
                  house: houses,
                  userAvatar: users.avatar,
                  userName: users.fullName,
                  userVerified: users.verificationStatus,
                })
                .from(houses)
                .leftJoin(users, eq(houses.userId, users.id))
                .where(
                  and(
                    eq(houses.approvalStatus, 'approved'),
                    or(eq(houses.lifecycleStatus, 'active'), eq(houses.lifecycleStatus, 'rented')),
                    or(sql`${houses.expiresAt} IS NULL`, gte(houses.expiresAt, now)),
                    or(sql`${users.accountStatus} IS NULL`, eq(users.accountStatus, 'active')),
                    ...(countryFilter && countryFilter !== 'All'
                      ? [ilike(houses.country, countryFilter)]
                      : []),
                    ...(provinceFilter && provinceFilter !== 'All'
                      ? [ilike(houses.province, provinceFilter)]
                      : []),
                    ...(locationFilter && locationFilter !== 'All'
                      ? [or(ilike(houses.city, locationFilter), ilike(houses.suburb, `%${locationFilter}%`))!]
                      : []),
                    ...(qPattern
                      ? [
                          or(
                            ilike(houses.title, qPattern),
                            ilike(houses.suburb, qPattern),
                            ilike(houses.city, qPattern),
                            ilike(houses.description, qPattern)
                          )!,
                        ]
                      : [])
                  )
                )
                .orderBy(desc(houses.createdAt))
                .limit(45)
            : Promise.resolve([]),

          includeJobs
            ? db
                .select({
                  job: jobs,
                  userAvatar: users.avatar,
                  userVerified: users.verificationStatus,
                })
                .from(jobs)
                .leftJoin(users, eq(jobs.userId, users.id))
                .where(
                  and(
                    eq(jobs.approvalStatus, 'approved'),
                    or(eq(jobs.lifecycleStatus, 'active'), eq(jobs.lifecycleStatus, 'filled')),
                    or(sql`${jobs.expiresAt} IS NULL`, gte(jobs.expiresAt, now)),
                    or(sql`${users.accountStatus} IS NULL`, eq(users.accountStatus, 'active')),
                    ...(countryFilter && countryFilter !== 'All'
                      ? [ilike(jobs.country, countryFilter)]
                      : []),
                    ...(provinceFilter && provinceFilter !== 'All'
                      ? [ilike(jobs.province, provinceFilter)]
                      : []),
                    ...(locationFilter && locationFilter !== 'All'
                      ? [ilike(jobs.location, `%${locationFilter}%`)]
                      : []),
                    ...(qPattern
                      ? [
                          or(
                            ilike(jobs.title, qPattern),
                            ilike(jobs.employer, qPattern),
                            ilike(jobs.description, qPattern),
                            ilike(jobs.location, qPattern)
                          )!,
                        ]
                      : [])
                  )
                )
                .orderBy(desc(jobs.createdAt))
                .limit(45)
            : Promise.resolve([]),

          includeMarket
            ? db
                .select({
                  item: marketItems,
                  userAvatar: users.avatar,
                  userVerified: users.verificationStatus,
                })
                .from(marketItems)
                .leftJoin(users, eq(marketItems.userId, users.id))
                .where(
                  and(
                    eq(marketItems.approvalStatus, 'approved'),
                    or(eq(marketItems.lifecycleStatus, 'active'), eq(marketItems.lifecycleStatus, 'sold')),
                    or(sql`${marketItems.expiresAt} IS NULL`, gte(marketItems.expiresAt, now)),
                    or(sql`${users.accountStatus} IS NULL`, eq(users.accountStatus, 'active')),
                    ...(countryFilter && countryFilter !== 'All'
                      ? [ilike(marketItems.country, countryFilter)]
                      : []),
                    ...(provinceFilter && provinceFilter !== 'All'
                      ? [ilike(marketItems.province, provinceFilter)]
                      : []),
                    ...(locationFilter && locationFilter !== 'All'
                      ? [ilike(marketItems.location, `%${locationFilter}%`)]
                      : []),
                    ...(qPattern
                      ? [
                          or(
                            ilike(marketItems.title, qPattern),
                            ilike(marketItems.description, qPattern),
                            ilike(marketItems.location, qPattern)
                          )!,
                        ]
                      : [])
                  )
                )
                .orderBy(desc(marketItems.createdAt))
                .limit(45)
            : Promise.resolve([]),

          includeSingles
            ? db
                .select({
                  profile: datingProfiles,
                  userVerified: users.verificationStatus,
                })
                .from(datingProfiles)
                .innerJoin(users, eq(datingProfiles.userId, users.id))
                .where(
                  and(
                    eq(datingProfiles.approvalStatus, 'approved'),
                    eq(datingProfiles.isVisible, true),
                    eq(datingProfiles.isSuspended, false),
                    eq(users.accountStatus, 'active'),
                    ...(viewer ? [ne(datingProfiles.userId, viewer.id)] : []),
                    ...(viewerGender
                      ? [eq(datingProfiles.gender, viewerGender === 'male' ? 'female' : 'male')]
                      : []),
                    ...(countryFilter && countryFilter !== 'All'
                      ? [ilike(datingProfiles.country, countryFilter)]
                      : []),
                    ...(provinceFilter && provinceFilter !== 'All'
                      ? [ilike(datingProfiles.province, provinceFilter)]
                      : []),
                    ...(locationFilter && locationFilter !== 'All'
                      ? [
                          or(
                            ilike(datingProfiles.city, locationFilter),
                            ilike(datingProfiles.suburb, `%${locationFilter}%`)
                          )!,
                        ]
                      : []),
                    ...(qPattern
                      ? [
                          or(
                            ilike(datingProfiles.displayName, qPattern),
                            ilike(datingProfiles.description, qPattern),
                            ilike(datingProfiles.city, qPattern),
                            ilike(datingProfiles.suburb, qPattern)
                          )!,
                        ]
                      : [])
                  )
                )
                .orderBy(desc(datingProfiles.createdAt))
                .limit(35)
            : Promise.resolve([]),

          config.sponsored.enabled
            ? db
                .select({
                  campaign: sponsoredCampaigns,
                  userAvatar: users.avatar,
                  userName: users.fullName,
                  userVerified: users.verificationStatus,
                })
                .from(sponsoredCampaigns)
                .leftJoin(users, eq(sponsoredCampaigns.userId, users.id))
                .where(
                  and(
                    eq(sponsoredCampaigns.approvalStatus, 'approved'),
                    eq(sponsoredCampaigns.isActive, true),
                    sql`${sponsoredCampaigns.startsAt} <= ${now}`,
                    or(sql`${sponsoredCampaigns.endsAt} IS NULL`, gte(sponsoredCampaigns.endsAt, now))
                  )
                )
                .orderBy(desc(sponsoredCampaigns.createdAt))
                .limit(20)
            : Promise.resolve([]),

          config.sponsored.enabled
            ? db
                .select({ campaignKey: sponsoredEvents.campaignKey })
                .from(sponsoredEvents)
                .where(
                  and(
                    eq(sponsoredEvents.viewerKey, viewerKey),
                    eq(sponsoredEvents.eventType, 'impression'),
                    gte(sponsoredEvents.createdAt, new Date(now.getTime() - 2 * 60 * 60 * 1000))
                  )
                )
            : Promise.resolve([]),
        ]);

      const combined: UnifiedSocialItem[] = [];

      for (const r of generalRows) {
        const p = r.post;
        const rawMedia = Array.isArray(p.mediaJson) && p.mediaJson.length > 0
          ? p.mediaJson
          : p.imageUrl
            ? [{ type: 'image' as const, url: p.imageUrl }]
            : [];
        combined.push({
          id: `social:${p.id}`,
          itemType: 'social',
          targetId: p.id,
          authorId: p.userId,
          authorName: p.authorName,
          authorAvatar: r.userAvatar ?? p.authorAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          country: p.country,
          province: p.province,
          location: p.location || 'Zimbabwe',
          categoryLabel: p.category || 'Community',
          title: '',
          content: p.content,
          images: rawMedia.filter((m) => m.type === 'image').map((m) => m.url),
          media: rawMedia,
          createdAt: p.createdAt.toISOString(),
          editedAt: p.editedAt ? p.editedAt.toISOString() : null,
          isSponsored: Boolean(p.isSponsored && (!p.sponsoredUntil || p.sponsoredUntil >= now)),
          campaignKey: p.isSponsored ? `social:${p.id}` : undefined,
          likesCount: p.likesCount,
          commentsCount: p.commentsCount,
          sharesCount: p.sharesCount,
          viewsCount: p.viewsCount ?? 0,
          likedByMe: false,
          savedByMe: false,
          meta: {},
        });
      }

      for (const r of houseRows) {
        const h = r.house;
        const photos = Array.isArray(h.photos) ? h.photos : [];
        combined.push({
          id: `house:${h.id}`,
          itemType: 'house',
          targetId: h.id,
          authorId: h.userId ?? 0,
          authorName: h.authorName || r.userName || 'Property Owner',
          authorAvatar: r.userAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          country: h.country,
          province: h.province,
          location: `${h.suburb}, ${h.city}`,
          categoryLabel: `House · ${h.propertyType}`,
          title: h.title,
          content: h.description,
          images: photos,
          media: photos.map((url) => ({ type: 'image' as const, url })),
          createdAt: h.createdAt.toISOString(),
          isSponsored: Boolean(h.isSponsored && (!h.sponsoredUntil || h.sponsoredUntil >= now)),
          campaignKey: h.isSponsored ? `house:${h.id}` : undefined,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          viewsCount: h.viewsCount ?? 0,
          likedByMe: false,
          meta: {
            price: h.price,
            currency: 'USD',
            propertyType: h.propertyType,
            bedrooms: h.bedrooms,
            suburb: h.suburb,
            city: h.city,
            lifecycleStatus: h.lifecycleStatus,
          },
          rawItem: { ...h, isVerified: r.userVerified === 'verified' },
        });
      }

      for (const r of jobRows) {
        const j = r.job;
        combined.push({
          id: `job:${j.id}`,
          itemType: 'job',
          targetId: j.id,
          authorId: j.userId ?? 0,
          authorName: j.employer || j.authorName,
          authorAvatar: r.userAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          country: j.country,
          province: j.province,
          location: j.location,
          categoryLabel: `Job · ${j.category}`,
          title: j.title,
          content: j.description,
          images: [],
          media: [],
          createdAt: j.createdAt.toISOString(),
          isSponsored: Boolean(j.isSponsored && (!j.sponsoredUntil || j.sponsoredUntil >= now)),
          campaignKey: j.isSponsored ? `job:${j.id}` : undefined,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          viewsCount: j.viewsCount ?? 0,
          likedByMe: false,
          meta: {
            employer: j.employer,
            salary: j.salary ?? undefined,
            employmentType: j.employmentType,
            lifecycleStatus: j.lifecycleStatus,
          },
          rawItem: { ...j, isVerified: r.userVerified === 'verified' },
        });
      }

      for (const r of marketRows) {
        const m = r.item;
        const photos = Array.isArray(m.photos) ? m.photos : [];
        combined.push({
          id: `market:${m.id}`,
          itemType: 'market',
          targetId: m.id,
          authorId: m.userId ?? 0,
          authorName: m.authorName,
          authorAvatar: r.userAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          country: m.country,
          province: m.province,
          location: m.location,
          categoryLabel: `Market · ${m.category}`,
          title: m.title,
          content: m.description,
          images: photos,
          media: photos.map((url) => ({ type: 'image' as const, url })),
          createdAt: m.createdAt.toISOString(),
          isSponsored: Boolean(m.isSponsored && (!m.sponsoredUntil || m.sponsoredUntil >= now)),
          campaignKey: m.isSponsored ? `market:${m.id}` : undefined,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          viewsCount: m.viewsCount ?? 0,
          likedByMe: false,
          meta: {
            price: m.price,
            currency: m.currency,
            lifecycleStatus: m.lifecycleStatus,
          },
          rawItem: { ...m, isVerified: r.userVerified === 'verified' },
        });
      }

      for (const r of singleRows) {
        const p = r.profile;
        if (blockedProfileIds.has(p.id) || blockedByUserIds.has(p.userId)) continue;
        // STRICT PRIVACY: Never include WhatsApp or HIV status in Social feed!
        combined.push({
          id: `single:${p.id}`,
          itemType: 'single',
          targetId: p.id,
          authorId: p.userId,
          authorName: `${p.displayName}, ${p.age}`,
          authorAvatar: p.photo,
          authorVerified: r.userVerified === 'verified',
          country: p.country,
          province: p.province,
          location: `${p.suburb}, ${p.city}`,
          categoryLabel: 'Singles',
          title: `${p.displayName} · ${p.age} yrs`,
          content: p.description,
          images: p.photo ? [p.photo] : [],
          media: p.photo ? [{ type: 'image' as const, url: p.photo }] : [],
          createdAt: p.createdAt.toISOString(),
          isSponsored: false,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
          viewsCount: p.viewsCount ?? 0,
          likedByMe: false,
          meta: {
            age: p.age,
            gender: p.gender,
            intention: p.intention,
            childrenCount: p.childrenCount,
            suburb: p.suburb,
            city: p.city,
          },
        });
      }

      // Hydrate exact Likes, Comments, Shares & Bookmarks across candidate items before ranking
      if (combined.length > 0) {
        const [likeAgg, commentAgg, shareAgg, myLikes, mySaves] = await Promise.all([
          db
            .select({
              targetType: socialLikes.targetType,
              targetId: socialLikes.targetId,
              c: count(),
            })
            .from(socialLikes)
            .groupBy(socialLikes.targetType, socialLikes.targetId),
          db
            .select({
              targetType: socialComments.targetType,
              targetId: socialComments.targetId,
              c: count(),
            })
            .from(socialComments)
            .groupBy(socialComments.targetType, socialComments.targetId),
          db
            .select({
              targetType: socialShares.targetType,
              targetId: socialShares.targetId,
              c: count(),
            })
            .from(socialShares)
            .groupBy(socialShares.targetType, socialShares.targetId),
          viewer
            ? db
                .select({
                  targetType: socialLikes.targetType,
                  targetId: socialLikes.targetId,
                })
                .from(socialLikes)
                .where(eq(socialLikes.userId, viewer.id))
            : Promise.resolve([]),
          viewer
            ? db
                .select({
                  targetType: savedListings.targetType,
                  targetId: savedListings.targetId,
                })
                .from(savedListings)
                .where(eq(savedListings.userId, viewer.id))
            : Promise.resolve([]),
        ]);

        const likeMap = new Map(likeAgg.map((x) => [`${x.targetType}:${x.targetId}`, Number(x.c)]));
        const commentMap = new Map(commentAgg.map((x) => [`${x.targetType}:${x.targetId}`, Number(x.c)]));
        const shareMap = new Map(shareAgg.map((x) => [`${x.targetType}:${x.targetId}`, Number(x.c)]));
        const myLikeSet = new Set(myLikes.map((x) => `${x.targetType}:${x.targetId}`));
        const mySaveSet = new Set(mySaves.map((x) => `${x.targetType}:${x.targetId}`));

        const { likesWeight, viewsWeight, commentsWeight, sharesWeight, recencyDecayHours } = config.ranking;
        const viewerCountry = (countryFilter && countryFilter !== 'All' ? countryFilter : viewer?.country || '').toLowerCase();

        for (const item of combined) {
          item.likesCount = likeMap.get(item.id) ?? item.likesCount;
          item.commentsCount = commentMap.get(item.id) ?? item.commentsCount;
          item.sharesCount = shareMap.get(item.id) ?? item.sharesCount;
          item.likedByMe = myLikeSet.has(item.id);
          item.savedByMe = mySaveSet.has(item.id);

          const engagement =
            item.likesCount * likesWeight +
            item.viewsCount * viewsWeight +
            item.commentsCount * commentsWeight +
            item.sharesCount * sharesWeight;

          const ageHours = Math.max(0, (now.getTime() - new Date(item.createdAt).getTime()) / (1000 * 60 * 60));
          const decayFactor = Math.pow(ageHours / Math.max(1, recencyDecayHours) + 1.15, 1.25);
          const localityBonus = viewerCountry && item.country?.toLowerCase() === viewerCountry ? 1.15 : 1;

          item.popularityScore =
            sortMode === 'popular'
              ? Number(engagement.toFixed(4))
              : Number((((engagement + (item.authorVerified ? 1.5 : 1)) * localityBonus) / decayFactor).toFixed(4));
        }
      }

      // Separate organic vs sponsored items so sponsored ads are interleaved at natural intervals (never dumped all at top)
      const organicPool = combined.filter((i) => !i.isSponsored);
      const sponsoredPool: UnifiedSocialItem[] = combined.filter((i) => i.isSponsored);

      // Add eligible dedicated sponsored campaigns when viewing All feed (or matching category)
      const activeTargetCountry = (countryFilter && countryFilter !== 'All' ? countryFilter : viewer?.country || 'All').toLowerCase();
      const activeTargetCity = (locationFilter && locationFilter !== 'All' ? locationFilter : viewer?.city || 'All').toLowerCase();

      if (config.sponsored.enabled && (filter === 'all' || filter === 'general')) {
        for (const row of campaignRows) {
          const c = row.campaign;
          const campCountry = (c.country || 'All').toLowerCase();
          const campCity = (c.city || 'All').toLowerCase();
          if (campCountry !== 'all' && activeTargetCountry !== 'all' && campCountry !== activeTargetCountry) {
            continue;
          }
          if (campCity !== 'all' && activeTargetCity !== 'all' && !activeTargetCity.includes(campCity)) {
            continue;
          }
          if (qPattern) {
            const hay = `${c.title} ${c.description} ${c.city} ${c.country}`.toLowerCase();
            if (!hay.includes(q.toLowerCase())) continue;
          }
          sponsoredPool.push({
            id: `campaign:${c.id}`,
            itemType: 'social',
            targetId: c.targetId ?? c.id,
            authorId: c.userId ?? 0,
            authorName: row.userName || 'Sponsored Partner',
            authorAvatar: row.userAvatar ?? null,
            authorVerified: row.userVerified === 'verified',
            country: c.country,
            location: c.city === 'All' ? c.country : `${c.city}, ${c.country}`,
            categoryLabel: 'Sponsored Promotion',
            title: c.title,
            content: c.description,
            images: c.imageUrl ? [c.imageUrl] : [],
            media: c.imageUrl ? [{ type: 'image', url: c.imageUrl }] : [],
            createdAt: c.startsAt.toISOString(),
            isSponsored: true,
            campaignKey: `campaign:${c.id}`,
            ctaUrl: c.ctaUrl,
            ctaLabel: c.ctaLabel || 'Learn More',
            likesCount: 0,
            commentsCount: 0,
            sharesCount: 0,
            viewsCount: c.impressionsCount,
            likedByMe: false,
            savedByMe: false,
            meta: {},
          });
        }
      }

      // Sort organic pool according to selected sort mode
      organicPool.sort((a, b) => {
        if (sortMode === 'latest') {
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
        const scoreDiff = (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
        if (Math.abs(scoreDiff) > 0.0001) return scoreDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      // Cooldown-aware sponsored selection (prefer ads not seen in the last 2 hours)
      const recentlySeenCampaignKeys = new Set(recentSponsoredImpressions.map((r) => r.campaignKey));
      sponsoredPool.sort((a, b) => {
        const aSeen = recentlySeenCampaignKeys.has(a.campaignKey || a.id) ? 1 : 0;
        const bSeen = recentlySeenCampaignKeys.has(b.campaignKey || b.id) ? 1 : 0;
        if (aSeen !== bSeen) return aSeen - bSeen;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });

      const totalOrganic = organicPool.length;
      const totalPages = Math.max(1, Math.ceil(Math.max(totalOrganic, 1) / limit));
      const pagedOrganic = organicPool.slice((page - 1) * limit, page * limit);

      let finalFeedItems: UnifiedSocialItem[] = pagedOrganic;
      if (config.sponsored.enabled && sponsoredPool.length > 0 && config.sponsored.maxPerFeed > 0) {
        const freq = Math.max(2, config.sponsored.frequency);
        const maxSponsored = config.sponsored.maxPerFeed;
        const injected: UnifiedSocialItem[] = [];
        let spIdx = ((page - 1) * maxSponsored) % sponsoredPool.length;
        let injectedCount = 0;

        if (pagedOrganic.length === 0) {
          finalFeedItems = sponsoredPool.slice(0, maxSponsored);
        } else {
          for (let i = 0; i < pagedOrganic.length; i++) {
            injected.push(pagedOrganic[i]);
            if ((i + 1) % freq === 0 && injectedCount < maxSponsored && injectedCount < sponsoredPool.length) {
              const ad = sponsoredPool[spIdx % sponsoredPool.length];
              // Avoid duplicating if the underlying organic item wouldn't appear anyway
              injected.push(ad);
              spIdx += 1;
              injectedCount += 1;
            }
          }
          finalFeedItems = injected;
        }
      }

      res.json({
        items: finalFeedItems,
        total: totalOrganic,
        page,
        totalPages,
        sortMode,
        counts: {
          general: generalRows.length,
          houses: houseRows.length,
          jobs: jobRows.length,
          market: marketRows.length,
          singles: singleRows.length,
        },
      });
    } catch (err) {
      console.error('Social feed error:', err);
      res.status(500).json({ error: 'Could not load the Social feed right now.' });
    }
  });

  // Create a General Social Post (supports multi-photo + video attachments & tier daily limits)
  app.post('/api/social/posts', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const quotaCheck = await checkActionQuota(user, 'social_post');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }

      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);

      const content = cleanText(req.body?.content, 2000);
      const country = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const province = cleanText(req.body?.province, 60) || user.province || '';
      const location = cleanText(req.body?.location, 60) || user.city || 'Harare';
      const category = cleanText(req.body?.category, 40) || 'Community';
      const rawImage = req.body?.imageUrl;
      const rawMedia = Array.isArray(req.body?.media) ? req.body.media : [];

      const cleanedMedia: PostMediaAttachment[] = [];
      let imageCount = 0;

      for (const m of rawMedia) {
        if (!m || typeof m !== 'object') continue;
        const mType = m.type === 'video' ? 'video' : 'image';
        const rawUrl = typeof m.url === 'string' ? m.url.trim() : '';
        if (!rawUrl) continue;

        if (mType === 'video') {
          if (!rawUrl.startsWith('/api/media/files/')) {
            res.status(400).json({ error: 'Invalid uploaded video reference.' });
            return;
          }
          const filename = rawUrl.replace('/api/media/files/', '');
          const [asset] = await db
            .select()
            .from(mediaAssets)
            .where(and(eq(mediaAssets.filename, filename), eq(mediaAssets.userId, user.id)))
            .limit(1);
          if (!asset || asset.mediaType !== 'video') {
            res.status(400).json({ error: 'Uploaded video was not found or belongs to another account.' });
            return;
          }
          cleanedMedia.push({
            type: 'video',
            url: rawUrl,
            thumbnailUrl: asset.thumbnailUrl || (typeof m.thumbnailUrl === 'string' ? sanitizeImageValue(m.thumbnailUrl) : null),
            mimeType: asset.mimeType,
            sizeBytes: asset.sizeBytes,
          });
        } else {
          imageCount += 1;
          if (imageCount > limits.maxPhotosPerPost) {
            res.status(400).json({
              error: `You can attach up to ${limits.maxPhotosPerPost} photos per post on your account tier.`,
            });
            return;
          }
          if (rawUrl.startsWith('/api/media/files/')) {
            cleanedMedia.push({ type: 'image', url: rawUrl });
          } else {
            const safeImg = sanitizeImageValue(rawUrl);
            if (!safeImg) {
              res.status(400).json({ error: 'One of the attached images is invalid or too large.' });
              return;
            }
            cleanedMedia.push({ type: 'image', url: safeImg });
          }
        }
      }

      // Legacy single imageUrl field compatibility
      let primaryImageUrl: string | null = cleanedMedia.find((m) => m.type === 'image')?.url ?? null;
      if (rawImage && cleanedMedia.length === 0) {
        const sanitized = sanitizeImageValue(rawImage);
        if (!sanitized) {
          res.status(400).json({ error: 'Image is invalid or too large. Please choose a smaller photo.' });
          return;
        }
        primaryImageUrl = sanitized;
        cleanedMedia.push({ type: 'image', url: sanitized });
      }

      if (!content && cleanedMedia.length === 0) {
        res.status(400).json({ error: 'Write a post message or add a photo/video before sharing.' });
        return;
      }

      const [created] = await db
        .insert(socialPosts)
        .values({
          userId: user.id,
          authorName: user.fullName,
          authorAvatar: user.avatar ?? null,
          country,
          province,
          location,
          category,
          content,
          imageUrl: primaryImageUrl,
          mediaJson: cleanedMedia,
          isApproved: true,
        })
        .returning();

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'social_post_created',
        targetType: 'social',
        targetId: String(created.id),
        summary: `${user.fullName} published a Social post (${location})`,
      });

      const item: UnifiedSocialItem = {
        id: `social:${created.id}`,
        itemType: 'social',
        targetId: created.id,
        authorId: user.id,
        authorName: user.fullName,
        authorAvatar: user.avatar ?? null,
        authorVerified: user.verificationStatus === 'verified',
        country: created.country,
        province: created.province,
        location: created.location,
        categoryLabel: created.category,
        title: '',
        content: created.content,
        images: cleanedMedia.filter((m) => m.type === 'image').map((m) => m.url),
        media: cleanedMedia,
        createdAt: created.createdAt.toISOString(),
        isSponsored: false,
        likesCount: 0,
        commentsCount: 0,
        sharesCount: 0,
        viewsCount: 0,
        likedByMe: false,
        meta: {},
      };

      res.status(201).json({ item });
    } catch (err) {
      console.error('Create social post error:', err);
      res.status(500).json({ error: 'Failed to publish post.' });
    }
  });

  // Edit own Social Post (preserves likes, comments, shares, views and sets editedAt)
  app.put('/api/social/posts/:id', requireUserAuth, socialWriteLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid post ID.' });
        return;
      }

      const [existing] = await db.select().from(socialPosts).where(eq(socialPosts.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Post not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only edit your own posts.' });
        return;
      }

      const config = await getPlatformConfig();
      const { limits } = getLimitsForUser(user, config);

      const content =
        req.body?.content !== undefined ? cleanText(req.body.content, 2000) : existing.content;
      const location =
        req.body?.location !== undefined
          ? cleanText(req.body.location, 60) || existing.location
          : existing.location;
      const category =
        req.body?.category !== undefined
          ? cleanText(req.body.category, 40) || existing.category
          : existing.category;

      let nextMedia: PostMediaAttachment[] = Array.isArray(existing.mediaJson) && existing.mediaJson.length > 0
        ? existing.mediaJson
        : existing.imageUrl
          ? [{ type: 'image', url: existing.imageUrl }]
          : [];

      if (Array.isArray(req.body?.media)) {
        const rebuilt: PostMediaAttachment[] = [];
        let imgCount = 0;
        for (const m of req.body.media) {
          if (!m || typeof m !== 'object' || typeof m.url !== 'string') continue;
          const mType = m.type === 'video' ? 'video' : 'image';
          const u = m.url.trim();
          if (!u) continue;
          if (mType === 'video') {
            if (!u.startsWith('/api/media/files/')) continue;
            rebuilt.push({
              type: 'video',
              url: u,
              thumbnailUrl: typeof m.thumbnailUrl === 'string' ? sanitizeImageValue(m.thumbnailUrl) : null,
              mimeType: typeof m.mimeType === 'string' ? m.mimeType : undefined,
              sizeBytes: typeof m.sizeBytes === 'number' ? m.sizeBytes : undefined,
            });
          } else {
            imgCount += 1;
            if (imgCount > limits.maxPhotosPerPost) {
              res.status(400).json({ error: `Max ${limits.maxPhotosPerPost} photos per post.` });
              return;
            }
            if (u.startsWith('/api/media/files/')) {
              rebuilt.push({ type: 'image', url: u });
            } else {
              const sanitized = sanitizeImageValue(u);
              if (!sanitized) {
                res.status(400).json({ error: 'Invalid or oversized image attachment.' });
                return;
              }
              rebuilt.push({ type: 'image', url: sanitized });
            }
          }
        }
        nextMedia = rebuilt;
      } else if (req.body?.removeImage === true || req.body?.imageUrl === null || req.body?.imageUrl === '') {
        nextMedia = nextMedia.filter((m) => m.type !== 'image');
      } else if (typeof req.body?.imageUrl === 'string' && req.body.imageUrl.trim()) {
        const sanitized = sanitizeImageValue(req.body.imageUrl);
        if (!sanitized) {
          res.status(400).json({ error: 'Image is invalid or oversized. Use a compressed JPG, PNG, or WebP.' });
          return;
        }
        nextMedia = [{ type: 'image', url: sanitized }, ...nextMedia.filter((m) => m.type === 'video')];
      }

      const nextPrimaryImage = nextMedia.find((m) => m.type === 'image')?.url ?? null;

      if (!content && nextMedia.length === 0) {
        res.status(400).json({ error: 'A post must have text or media.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(socialPosts)
        .set({
          content,
          location,
          category,
          imageUrl: nextPrimaryImage,
          mediaJson: nextMedia,
          editedAt: now,
          updatedAt: now,
        })
        .where(and(eq(socialPosts.id, id), eq(socialPosts.userId, user.id)))
        .returning();

      const [myLikeRows, mySaveRows] = await Promise.all([
        db
          .select({ id: socialLikes.id })
          .from(socialLikes)
          .where(and(eq(socialLikes.targetType, 'social'), eq(socialLikes.targetId, id), eq(socialLikes.userId, user.id)))
          .limit(1),
        db
          .select({ id: savedListings.id })
          .from(savedListings)
          .where(and(eq(savedListings.targetType, 'social'), eq(savedListings.targetId, id), eq(savedListings.userId, user.id)))
          .limit(1),
      ]);

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'social_post_edited',
        targetType: 'social',
        targetId: String(id),
        summary: `${user.fullName} edited social post #${id}`,
      });

      const item: UnifiedSocialItem = {
        id: `social:${updated.id}`,
        itemType: 'social',
        targetId: updated.id,
        authorId: updated.userId,
        authorName: user.fullName,
        authorAvatar: user.avatar ?? updated.authorAvatar ?? null,
        authorVerified: user.verificationStatus === 'verified',
        country: updated.country,
        province: updated.province,
        location: updated.location,
        categoryLabel: updated.category,
        title: '',
        content: updated.content,
        images: nextMedia.filter((m) => m.type === 'image').map((m) => m.url),
        media: nextMedia,
        createdAt: updated.createdAt.toISOString(),
        editedAt: updated.editedAt ? updated.editedAt.toISOString() : now.toISOString(),
        isSponsored: Boolean(updated.isSponsored),
        likesCount: updated.likesCount,
        commentsCount: updated.commentsCount,
        sharesCount: updated.sharesCount,
        viewsCount: updated.viewsCount ?? 0,
        likedByMe: myLikeRows.length > 0,
        savedByMe: mySaveRows.length > 0,
        meta: {},
      };

      res.json({ item });
    } catch (err) {
      console.error('Edit social post error:', err);
      res.status(500).json({ error: 'Failed to update social post.' });
    }
  });

  // Delete own Social Post
  app.delete('/api/social/posts/:id', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid post ID.' });
        return;
      }

      const [existing] = await db.select().from(socialPosts).where(eq(socialPosts.id, id)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Post not found.' });
        return;
      }
      if (existing.userId !== user.id) {
        res.status(403).json({ error: 'You can only delete your own posts.' });
        return;
      }

      await Promise.all([
        db.delete(socialPosts).where(and(eq(socialPosts.id, id), eq(socialPosts.userId, user.id))),
        db.delete(socialLikes).where(and(eq(socialLikes.targetType, 'social'), eq(socialLikes.targetId, id))),
        db.delete(socialComments).where(and(eq(socialComments.targetType, 'social'), eq(socialComments.targetId, id))),
        db.delete(socialShares).where(and(eq(socialShares.targetType, 'social'), eq(socialShares.targetId, id))),
        db.delete(savedListings).where(and(eq(savedListings.targetType, 'social'), eq(savedListings.targetId, id))),
      ]);

      await logAudit({
        actorType: 'user',
        actorId: String(user.id),
        actorName: user.fullName,
        action: 'social_post_deleted',
        targetType: 'social',
        targetId: String(id),
        summary: `${user.fullName} deleted social post #${id}`,
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete post.' });
    }
  });

  // Admin remove inappropriate social post
  app.delete('/api/admin/social/:id', requireAdminPerm('moderate_ads'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid post ID.' });
        return;
      }
      const [deleted] = await db.delete(socialPosts).where(eq(socialPosts.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Social post not found.' });
        return;
      }
      await Promise.all([
        db.delete(socialLikes).where(and(eq(socialLikes.targetType, 'social'), eq(socialLikes.targetId, id))),
        db.delete(socialComments).where(and(eq(socialComments.targetType, 'social'), eq(socialComments.targetId, id))),
        db.delete(socialShares).where(and(eq(socialShares.targetType, 'social'), eq(socialShares.targetId, id))),
        db.delete(savedListings).where(and(eq(savedListings.targetType, 'social'), eq(savedListings.targetId, id))),
      ]);
      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'admin_social_post_deleted',
        targetType: 'social',
        targetId: String(id),
        summary: `${admin.fullName} removed social post #${id} by ${deleted.authorName}`,
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to remove post.' });
    }
  });

  // Toggle Like on any feed item (Social / House / Single / Job / Market)
  app.post('/api/social/like', requireUserAuth, socialWriteLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const targetType = cleanText(req.body?.targetType, 20) as SocialTargetType;
      const targetId = parsePositiveId(req.body?.targetId);

      if (!VALID_TARGET_TYPES.has(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid item reference.' });
        return;
      }

      // Enforce daily interaction limit only when adding a new like
      const [existingPre] = await db
        .select({ id: socialLikes.id })
        .from(socialLikes)
        .where(
          and(
            eq(socialLikes.targetType, targetType),
            eq(socialLikes.targetId, targetId),
            eq(socialLikes.userId, user.id)
          )
        )
        .limit(1);

      if (!existingPre) {
        const quotaCheck = await checkActionQuota(user, 'interaction');
        if (!quotaCheck.allowed) {
          res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
          return;
        }
      }

      const result = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(socialLikes)
          .where(
            and(
              eq(socialLikes.targetType, targetType),
              eq(socialLikes.targetId, targetId),
              eq(socialLikes.userId, user.id)
            )
          )
          .limit(1);

        let liked = false;
        if (existing) {
          await tx.delete(socialLikes).where(eq(socialLikes.id, existing.id));
          liked = false;
        } else {
          await tx
            .insert(socialLikes)
            .values({ targetType, targetId, userId: user.id })
            .onConflictDoNothing();
          liked = true;
        }

        const [agg] = await tx
          .select({ c: count() })
          .from(socialLikes)
          .where(and(eq(socialLikes.targetType, targetType), eq(socialLikes.targetId, targetId)));

        const likesCount = Number(agg?.c ?? 0);
        if (targetType === 'social') {
          await tx.update(socialPosts).set({ likesCount }).where(eq(socialPosts.id, targetId));
        }

        return { liked, likesCount };
      });

      if (result.liked) {
        const owner = await resolveTargetOwnerAndLabel(targetType, targetId);
        if (owner?.ownerId && owner.ownerId !== user.id) {
          await notifyUser({
            userId: owner.ownerId,
            title: targetType === 'social' ? 'New Like on Your Post' : 'New Like on Your Listing',
            message: `${user.fullName} liked your ${owner.label}.`,
            category: 'social',
            sendExternal: false,
          });
        }
      }

      res.json(result);
    } catch (err) {
      console.error('Social like error:', err);
      res.status(500).json({ error: 'Could not update like.' });
    }
  });

  // Fetch Comments for any feed item
  app.get('/api/social/comments', async (req, res) => {
    try {
      const targetType = cleanText(req.query.targetType, 20) as SocialTargetType;
      const targetId = parsePositiveId(req.query.targetId);
      if (!VALID_TARGET_TYPES.has(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid item reference.' });
        return;
      }

      const rows = await db
        .select({
          comment: socialComments,
          userAvatar: users.avatar,
          userVerified: users.verificationStatus,
        })
        .from(socialComments)
        .leftJoin(users, eq(socialComments.userId, users.id))
        .where(and(eq(socialComments.targetType, targetType), eq(socialComments.targetId, targetId)))
        .orderBy(socialComments.createdAt)
        .limit(100);

      res.json({
        comments: rows.map((r) => ({
          id: r.comment.id,
          targetType: r.comment.targetType,
          targetId: r.comment.targetId,
          userId: r.comment.userId,
          authorName: r.comment.authorName,
          authorAvatar: r.userAvatar ?? r.comment.authorAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          content: r.comment.content,
          createdAt: r.comment.createdAt,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load comments.' });
    }
  });

  // Add Comment to any feed item
  app.post('/api/social/comments', requireUserAuth, socialWriteLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const targetType = cleanText(req.body?.targetType, 20) as SocialTargetType;
      const targetId = parsePositiveId(req.body?.targetId);
      const content = cleanText(req.body?.content, 800);

      if (!VALID_TARGET_TYPES.has(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid item reference.' });
        return;
      }
      if (!content) {
        res.status(400).json({ error: 'Please write a comment before posting.' });
        return;
      }

      const quotaCheck = await checkActionQuota(user, 'interaction');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }

      const [inserted] = await db
        .insert(socialComments)
        .values({
          targetType,
          targetId,
          userId: user.id,
          authorName: user.fullName,
          authorAvatar: user.avatar ?? null,
          content,
        })
        .returning();

      const [agg] = await db
        .select({ c: count() })
        .from(socialComments)
        .where(and(eq(socialComments.targetType, targetType), eq(socialComments.targetId, targetId)));

      const commentsCount = Number(agg?.c ?? 0);
      if (targetType === 'social') {
        await db.update(socialPosts).set({ commentsCount }).where(eq(socialPosts.id, targetId));
      }

      const owner = await resolveTargetOwnerAndLabel(targetType, targetId);
      if (owner?.ownerId && owner.ownerId !== user.id) {
        await notifyUser({
          userId: owner.ownerId,
          title: targetType === 'social' ? 'New Comment on Your Post' : 'New Comment on Your Listing',
          message: `${user.fullName} commented on your ${owner.label}: "${content.slice(0, 90)}${content.length > 90 ? '...' : ''}"`,
          category: 'social',
          sendExternal: false,
        });
      }

      res.status(201).json({
        comment: {
          ...inserted,
          authorVerified: user.verificationStatus === 'verified',
        },
        commentsCount,
      });
    } catch (err) {
      console.error('Social comment error:', err);
      res.status(500).json({ error: 'Could not post comment.' });
    }
  });

  // Record a Share on any feed item
  app.post('/api/social/share', async (req, res) => {
    try {
      const targetType = cleanText(req.body?.targetType, 20) as SocialTargetType;
      const targetId = parsePositiveId(req.body?.targetId);
      if (!VALID_TARGET_TYPES.has(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid item reference.' });
        return;
      }

      const viewer = await resolveUser(req);
      await db.insert(socialShares).values({
        targetType,
        targetId,
        userId: viewer?.id ?? null,
      });

      const [agg] = await db
        .select({ c: count() })
        .from(socialShares)
        .where(and(eq(socialShares.targetType, targetType), eq(socialShares.targetId, targetId)));

      const sharesCount = Number(agg?.c ?? 0);
      if (targetType === 'social') {
        await db.update(socialPosts).set({ sharesCount }).where(eq(socialPosts.id, targetId));
      }

      res.json({ sharesCount });
    } catch {
      res.status(500).json({ error: 'Failed to record share.' });
    }
  });

  // ============================================================================
  // Public User Profile (strictly respects privacy — never exposes email/phone/wallet/Singles)
  // ============================================================================
  app.get('/api/users/:id/public-profile', async (req, res) => {
    try {
      await ensureSeeded();
      await expireStaleSponsorships();

      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const [member] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          city: users.city,
          bio: users.bio,
          avatar: users.avatar,
          verificationStatus: users.verificationStatus,
          accountStatus: users.accountStatus,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);

      if (!member || member.accountStatus !== 'active') {
        res.status(404).json({ error: 'Member profile is unavailable.' });
        return;
      }

      const now = new Date();
      const [userPosts, userJobs, userHouses, userMarket] = await Promise.all([
        db
          .select()
          .from(socialPosts)
          .where(and(eq(socialPosts.userId, id), eq(socialPosts.isApproved, true)))
          .orderBy(desc(socialPosts.createdAt))
          .limit(30),
        db
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.userId, id),
              eq(jobs.approvalStatus, 'approved'),
              or(sql`${jobs.expiresAt} IS NULL`, gte(jobs.expiresAt, now))
            )
          )
          .orderBy(desc(jobs.createdAt))
          .limit(20),
        db
          .select()
          .from(houses)
          .where(
            and(
              eq(houses.userId, id),
              eq(houses.approvalStatus, 'approved'),
              or(sql`${houses.expiresAt} IS NULL`, gte(houses.expiresAt, now))
            )
          )
          .orderBy(desc(houses.createdAt))
          .limit(20),
        db
          .select()
          .from(marketItems)
          .where(
            and(
              eq(marketItems.userId, id),
              eq(marketItems.approvalStatus, 'approved'),
              or(sql`${marketItems.expiresAt} IS NULL`, gte(marketItems.expiresAt, now))
            )
          )
          .orderBy(desc(marketItems.createdAt))
          .limit(20),
      ]);

      const verified = member.verificationStatus === 'verified';
      res.json({
        profile: {
          id: member.id,
          fullName: member.fullName,
          city: member.city,
          bio: member.bio ?? null,
          avatar: member.avatar ?? null,
          isVerified: verified,
          verificationStatus: member.verificationStatus,
          createdAt: member.createdAt,
        },
        posts: userPosts.map((p) => {
          const media = Array.isArray(p.mediaJson) && p.mediaJson.length > 0
            ? p.mediaJson
            : p.imageUrl
              ? [{ type: 'image' as const, url: p.imageUrl }]
              : [];
          return {
            id: `social:${p.id}`,
            itemType: 'social' as const,
            targetId: p.id,
            authorId: p.userId,
            authorName: member.fullName,
            authorAvatar: member.avatar ?? p.authorAvatar ?? null,
            authorVerified: verified,
            country: p.country,
            province: p.province,
            location: p.location,
            categoryLabel: p.category,
            title: '',
            content: p.content,
            images: media.filter((m) => m.type === 'image').map((m) => m.url),
            media,
            createdAt: p.createdAt.toISOString(),
            editedAt: p.editedAt ? p.editedAt.toISOString() : null,
            isSponsored: false,
            likesCount: p.likesCount,
            commentsCount: p.commentsCount,
            sharesCount: p.sharesCount,
            viewsCount: p.viewsCount ?? 0,
            likedByMe: false,
            meta: {},
          };
        }),
        jobs: userJobs.map((j) => ({ ...j, isVerified: verified })),
        houses: userHouses.map((h) => ({ ...h, isVerified: verified })),
        marketItems: userMarket.map((m) => ({ ...m, isVerified: verified })),
      });
    } catch (err) {
      console.error('Public profile error:', err);
      res.status(500).json({ error: 'Could not load public profile.' });
    }
  });

  // ============================================================================
  // Saved Listings / Bookmarks (Jobs, Houses, Marketplace, Social Posts)
  // ============================================================================
  app.get('/api/saved', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const savedRows = await db
        .select()
        .from(savedListings)
        .where(eq(savedListings.userId, user.id))
        .orderBy(desc(savedListings.createdAt))
        .limit(120);

      const jobIds = savedRows.filter((s) => s.targetType === 'job').map((s) => s.targetId);
      const houseIds = savedRows.filter((s) => s.targetType === 'house').map((s) => s.targetId);
      const marketIds = savedRows.filter((s) => s.targetType === 'market').map((s) => s.targetId);
      const socialIds = savedRows.filter((s) => s.targetType === 'social').map((s) => s.targetId);

      const [jobRows, houseRows, marketRows, socialRows] = await Promise.all([
        jobIds.length
          ? db
              .select({ row: jobs, userVerified: users.verificationStatus })
              .from(jobs)
              .leftJoin(users, eq(jobs.userId, users.id))
              .where(inArray(jobs.id, jobIds))
          : Promise.resolve([]),
        houseIds.length
          ? db
              .select({ row: houses, userVerified: users.verificationStatus })
              .from(houses)
              .leftJoin(users, eq(houses.userId, users.id))
              .where(inArray(houses.id, houseIds))
          : Promise.resolve([]),
        marketIds.length
          ? db
              .select({ row: marketItems, userVerified: users.verificationStatus })
              .from(marketItems)
              .leftJoin(users, eq(marketItems.userId, users.id))
              .where(inArray(marketItems.id, marketIds))
          : Promise.resolve([]),
        socialIds.length
          ? db
              .select({ row: socialPosts, userAvatar: users.avatar, userVerified: users.verificationStatus })
              .from(socialPosts)
              .innerJoin(users, eq(socialPosts.userId, users.id))
              .where(inArray(socialPosts.id, socialIds))
          : Promise.resolve([]),
      ]);

      const jobMap = new Map(jobRows.map((x) => [x.row.id, { ...x.row, isVerified: x.userVerified === 'verified' }]));
      const houseMap = new Map(houseRows.map((x) => [x.row.id, { ...x.row, isVerified: x.userVerified === 'verified' }]));
      const marketMap = new Map(marketRows.map((x) => [x.row.id, { ...x.row, isVerified: x.userVerified === 'verified' }]));
      const socialMap = new Map(
        socialRows.map((x) => [
          x.row.id,
          {
            id: `social:${x.row.id}`,
            itemType: 'social' as const,
            targetId: x.row.id,
            authorId: x.row.userId,
            authorName: x.row.authorName,
            authorAvatar: x.userAvatar ?? x.row.authorAvatar ?? null,
            authorVerified: x.userVerified === 'verified',
            location: x.row.location,
            categoryLabel: x.row.category,
            title: '',
            content: x.row.content,
            images: x.row.imageUrl ? [x.row.imageUrl] : [],
            createdAt: x.row.createdAt.toISOString(),
            editedAt: x.row.editedAt ? x.row.editedAt.toISOString() : null,
            isSponsored: false,
            likesCount: x.row.likesCount,
            commentsCount: x.row.commentsCount,
            sharesCount: x.row.sharesCount,
            likedByMe: false,
            savedByMe: true,
            meta: {},
          },
        ])
      );

      const items = savedRows
        .map((s) => {
          if (s.targetType === 'job') {
            const j = jobMap.get(s.targetId);
            if (!j || j.approvalStatus !== 'approved') return null;
            return {
              id: s.id,
              targetType: 'job' as const,
              targetId: s.targetId,
              savedAt: s.createdAt,
              title: j.title,
              subtitle: `${j.employer} · ${j.location}`,
              priceLabel: j.salary || j.employmentType,
              imageUrl: null,
              item: j,
            };
          }
          if (s.targetType === 'house') {
            const h = houseMap.get(s.targetId);
            if (!h || h.approvalStatus !== 'approved') return null;
            return {
              id: s.id,
              targetType: 'house' as const,
              targetId: s.targetId,
              savedAt: s.createdAt,
              title: h.title,
              subtitle: `${h.suburb}, ${h.city}`,
              priceLabel: `$${h.price}/mo`,
              imageUrl: Array.isArray(h.photos) && h.photos.length > 0 ? h.photos[0] : null,
              item: h,
            };
          }
          if (s.targetType === 'market') {
            const m = marketMap.get(s.targetId);
            if (!m || m.approvalStatus !== 'approved') return null;
            return {
              id: s.id,
              targetType: 'market' as const,
              targetId: s.targetId,
              savedAt: s.createdAt,
              title: m.title,
              subtitle: `${m.category} · ${m.location}`,
              priceLabel: m.currency === 'USD' ? `$${m.price}` : `ZiG ${m.price}`,
              imageUrl: Array.isArray(m.photos) && m.photos.length > 0 ? m.photos[0] : null,
              item: m,
            };
          }
          if (s.targetType === 'social') {
            const sp = socialMap.get(s.targetId);
            if (!sp) return null;
            return {
              id: s.id,
              targetType: 'social' as const,
              targetId: s.targetId,
              savedAt: s.createdAt,
              title: sp.content ? `${sp.content.slice(0, 72)}${sp.content.length > 72 ? '...' : ''}` : 'Community Photo Post',
              subtitle: `${sp.authorName} · ${sp.location}`,
              priceLabel: sp.categoryLabel,
              imageUrl: sp.images[0] || null,
              item: sp,
            };
          }
          return null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const savedKeys = items.map((it) => `${it.targetType}:${it.targetId}`);
      res.json({ items, savedKeys });
    } catch (err) {
      console.error('Load saved listings error:', err);
      res.status(500).json({ error: 'Failed to load saved listings.' });
    }
  });

  app.post('/api/saved/toggle', requireUserAuth, socialWriteLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const targetType = cleanText(req.body?.targetType, 20);
      const targetId = parsePositiveId(req.body?.targetId);

      if (!['job', 'house', 'market', 'social'].includes(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid saved item reference.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(savedListings)
        .where(
          and(
            eq(savedListings.userId, user.id),
            eq(savedListings.targetType, targetType),
            eq(savedListings.targetId, targetId)
          )
        )
        .limit(1);

      if (existing) {
        await db.delete(savedListings).where(eq(savedListings.id, existing.id));
        res.json({ saved: false, key: `${targetType}:${targetId}` });
        return;
      }

      // Ensure target still exists
      const owner = await resolveTargetOwnerAndLabel(targetType as SocialTargetType, targetId);
      if (!owner) {
        res.status(404).json({ error: 'Item could not be found.' });
        return;
      }

      await db
        .insert(savedListings)
        .values({ userId: user.id, targetType, targetId })
        .onConflictDoNothing();

      res.json({ saved: true, key: `${targetType}:${targetId}` });
    } catch (err) {
      console.error('Toggle saved listing error:', err);
      res.status(500).json({ error: 'Failed to update saved item.' });
    }
  });

  // ============================================================================
  // Genuine View Tracking (Deduplicated per 24h, Excludes Post Owner)
  // ============================================================================
  app.post('/api/feed/view', async (req, res) => {
    try {
      const targetType = cleanText(req.body?.targetType, 20) as SocialTargetType;
      const targetId = parsePositiveId(req.body?.targetId);
      if (!VALID_TARGET_TYPES.has(targetType) || !targetId) {
        res.status(400).json({ error: 'Invalid view target.' });
        return;
      }

      const viewer = await resolveUser(req);
      const owner = await resolveTargetOwnerAndLabel(targetType, targetId);
      if (!owner) {
        res.status(404).json({ error: 'Item not found.' });
        return;
      }

      // Never count owner's own views
      if (viewer && owner.ownerId === viewer.id) {
        res.json({ counted: false, reason: 'owner_excluded' });
        return;
      }

      const viewerKey = buildViewerKey(req, viewer);
      const now = new Date();
      const cooldownCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      const [existing] = await db
        .select()
        .from(contentViews)
        .where(
          and(
            eq(contentViews.targetType, targetType),
            eq(contentViews.targetId, targetId),
            eq(contentViews.viewerKey, viewerKey)
          )
        )
        .limit(1);

      if (existing && existing.lastViewedAt > cooldownCutoff) {
        res.json({ counted: false, reason: 'deduplicated' });
        return;
      }

      if (existing) {
        await db
          .update(contentViews)
          .set({ lastViewedAt: now })
          .where(eq(contentViews.id, existing.id));
      } else {
        await db
          .insert(contentViews)
          .values({ targetType, targetId, viewerKey, lastViewedAt: now })
          .onConflictDoNothing();
      }

      if (targetType === 'social') {
        await db.update(socialPosts).set({ viewsCount: sql`${socialPosts.viewsCount} + 1` }).where(eq(socialPosts.id, targetId));
      } else if (targetType === 'job') {
        await db.update(jobs).set({ viewsCount: sql`${jobs.viewsCount} + 1` }).where(eq(jobs.id, targetId));
      } else if (targetType === 'house') {
        await db.update(houses).set({ viewsCount: sql`${houses.viewsCount} + 1` }).where(eq(houses.id, targetId));
      } else if (targetType === 'market') {
        await db.update(marketItems).set({ viewsCount: sql`${marketItems.viewsCount} + 1` }).where(eq(marketItems.id, targetId));
      } else if (targetType === 'single') {
        await db.update(datingProfiles).set({ viewsCount: sql`${datingProfiles.viewsCount} + 1` }).where(eq(datingProfiles.id, targetId));
      }

      res.json({ counted: true });
    } catch (err) {
      console.error('View tracking error:', err);
      res.status(500).json({ error: 'Failed to record view.' });
    }
  });

  // ============================================================================
  // Sponsored Ad Impressions / Clicks & Admin Campaign Management
  // ============================================================================
  app.post('/api/sponsored/track', async (req, res) => {
    try {
      const campaignKey = cleanText(req.body?.campaignKey, 60);
      const eventType = req.body?.eventType === 'click' ? 'click' : 'impression';
      if (!campaignKey) {
        res.status(400).json({ error: 'campaignKey is required.' });
        return;
      }

      const viewer = await resolveUser(req);
      const viewerKey = buildViewerKey(req, viewer);
      const now = new Date();

      if (eventType === 'impression') {
        const cooldown = new Date(now.getTime() - 2 * 60 * 60 * 1000);
        const [recent] = await db
          .select({ id: sponsoredEvents.id })
          .from(sponsoredEvents)
          .where(
            and(
              eq(sponsoredEvents.campaignKey, campaignKey),
              eq(sponsoredEvents.viewerKey, viewerKey),
              eq(sponsoredEvents.eventType, 'impression'),
              gte(sponsoredEvents.createdAt, cooldown)
            )
          )
          .limit(1);

        if (recent) {
          res.json({ tracked: false });
          return;
        }
      }

      await db.insert(sponsoredEvents).values({
        campaignKey,
        viewerKey,
        eventType,
        createdAt: now,
      });

      if (campaignKey.startsWith('campaign:')) {
        const campId = parsePositiveId(campaignKey.replace('campaign:', ''));
        if (campId) {
          await db
            .update(sponsoredCampaigns)
            .set(
              eventType === 'click'
                ? { clicksCount: sql`${sponsoredCampaigns.clicksCount} + 1` }
                : { impressionsCount: sql`${sponsoredCampaigns.impressionsCount} + 1` }
            )
            .where(eq(sponsoredCampaigns.id, campId));
        }
      }

      res.json({ tracked: true });
    } catch {
      res.status(500).json({ error: 'Failed to track sponsored event.' });
    }
  });

  app.get('/api/sponsored/my-stats', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const [myCampaigns, mySponsoredJobs, mySponsoredHouses, mySponsoredMarket] = await Promise.all([
        db.select().from(sponsoredCampaigns).where(eq(sponsoredCampaigns.userId, user.id)).orderBy(desc(sponsoredCampaigns.createdAt)),
        db.select({ id: jobs.id, title: jobs.title, viewsCount: jobs.viewsCount, isSponsored: jobs.isSponsored, sponsoredUntil: jobs.sponsoredUntil }).from(jobs).where(and(eq(jobs.userId, user.id), eq(jobs.isSponsored, true))),
        db.select({ id: houses.id, title: houses.title, viewsCount: houses.viewsCount, isSponsored: houses.isSponsored, sponsoredUntil: houses.sponsoredUntil }).from(houses).where(and(eq(houses.userId, user.id), eq(houses.isSponsored, true))),
        db.select({ id: marketItems.id, title: marketItems.title, viewsCount: marketItems.viewsCount, isSponsored: marketItems.isSponsored, sponsoredUntil: marketItems.sponsoredUntil }).from(marketItems).where(and(eq(marketItems.userId, user.id), eq(marketItems.isSponsored, true))),
      ]);

      const sponsoredListingKeys = [
        ...mySponsoredJobs.map((j) => ({ key: `job:${j.id}`, title: j.title, type: 'job', views: j.viewsCount, until: j.sponsoredUntil })),
        ...mySponsoredHouses.map((h) => ({ key: `house:${h.id}`, title: h.title, type: 'house', views: h.viewsCount, until: h.sponsoredUntil })),
        ...mySponsoredMarket.map((m) => ({ key: `market:${m.id}`, title: m.title, type: 'market', views: m.viewsCount, until: m.sponsoredUntil })),
      ];

      const eventAgg = sponsoredListingKeys.length
        ? await db
            .select({
              campaignKey: sponsoredEvents.campaignKey,
              eventType: sponsoredEvents.eventType,
              c: count(),
            })
            .from(sponsoredEvents)
            .where(inArray(sponsoredEvents.campaignKey, sponsoredListingKeys.map((x) => x.key)))
            .groupBy(sponsoredEvents.campaignKey, sponsoredEvents.eventType)
        : [];

      const aggMap = new Map<string, { impressions: number; clicks: number }>();
      for (const row of eventAgg) {
        const cur = aggMap.get(row.campaignKey) || { impressions: 0, clicks: 0 };
        if (row.eventType === 'click') cur.clicks = Number(row.c);
        else cur.impressions = Number(row.c);
        aggMap.set(row.campaignKey, cur);
      }

      res.json({
        campaigns: myCampaigns,
        sponsoredListings: sponsoredListingKeys.map((l) => ({
          ...l,
          impressionsCount: aggMap.get(l.key)?.impressions ?? 0,
          clicksCount: aggMap.get(l.key)?.clicks ?? 0,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load sponsored statistics.' });
    }
  });

  app.get('/api/admin/sponsored-campaigns', requireAdminPerm(['manage_sponsorships', 'manage_settings']), async (_req, res) => {
    try {
      const rows = await db
        .select({
          campaign: sponsoredCampaigns,
          userName: users.fullName,
        })
        .from(sponsoredCampaigns)
        .leftJoin(users, eq(sponsoredCampaigns.userId, users.id))
        .orderBy(desc(sponsoredCampaigns.createdAt))
        .limit(150);

      res.json({
        campaigns: rows.map((r) => ({
          ...r.campaign,
          userName: r.userName ?? 'Admin Campaign',
        })),
      });
    } catch {
      res.status(500).json({ error: 'Failed to load sponsored campaigns.' });
    }
  });

  app.post('/api/admin/sponsored-campaigns', requireAdminPerm('manage_sponsorships'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const title = cleanText(req.body?.title, 120);
      const description = cleanText(req.body?.description, 800);
      const imageUrl = req.body?.imageUrl ? sanitizeImageValue(req.body.imageUrl) : null;
      const ctaUrl = cleanText(req.body?.ctaUrl, 300) || null;
      const ctaLabel = cleanText(req.body?.ctaLabel, 40) || 'Learn More';
      const country = cleanText(req.body?.country, 60) || 'All';
      const city = cleanText(req.body?.city, 60) || 'All';
      const priceUsd = Math.max(0, Number(req.body?.priceUsd) || 0);
      const durationDays = Math.max(1, Math.min(365, Math.round(Number(req.body?.durationDays) || 7)));
      const startsAt = req.body?.startsAt ? new Date(req.body.startsAt) : new Date();
      const endsAt = req.body?.endsAt
        ? new Date(req.body.endsAt)
        : new Date(startsAt.getTime() + durationDays * 24 * 60 * 60 * 1000);

      if (title.length < 3 || description.length < 5) {
        res.status(400).json({ error: 'Campaign title and description are required.' });
        return;
      }

      const [created] = await db
        .insert(sponsoredCampaigns)
        .values({
          targetType: 'banner',
          title,
          description,
          imageUrl,
          ctaUrl,
          ctaLabel,
          country,
          city,
          priceUsd,
          durationDays,
          approvalStatus: 'approved',
          isActive: true,
          startsAt,
          endsAt,
        })
        .returning();

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'sponsored_campaign_created',
        targetType: 'sponsored_campaign',
        targetId: String(created.id),
        summary: `${admin.fullName} created sponsored campaign "${created.title}" (${country}/${city}, ${durationDays}d)`,
      });

      res.status(201).json({ campaign: created });
    } catch (err) {
      console.error('Create campaign error:', err);
      res.status(500).json({ error: 'Failed to create sponsored campaign.' });
    }
  });

  app.patch('/api/admin/sponsored-campaigns/:id', requireAdminPerm('manage_sponsorships'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }

      const patch: Partial<typeof sponsoredCampaigns.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (typeof req.body?.isActive === 'boolean') patch.isActive = req.body.isActive;
      if (['pending', 'approved', 'rejected'].includes(req.body?.approvalStatus)) {
        patch.approvalStatus = req.body.approvalStatus;
      }
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        patch.title = cleanText(req.body.title, 120);
      }
      if (typeof req.body?.description === 'string' && req.body.description.trim()) {
        patch.description = cleanText(req.body.description, 800);
      }
      if (typeof req.body?.country === 'string') patch.country = cleanText(req.body.country, 60) || 'All';
      if (typeof req.body?.city === 'string') patch.city = cleanText(req.body.city, 60) || 'All';
      if (req.body?.endsAt) patch.endsAt = new Date(req.body.endsAt);

      const [updated] = await db
        .update(sponsoredCampaigns)
        .set(patch)
        .where(eq(sponsoredCampaigns.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }

      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'sponsored_campaign_updated',
        targetType: 'sponsored_campaign',
        targetId: String(id),
        summary: `${admin.fullName} updated sponsored campaign "${updated.title}" (active=${updated.isActive}, status=${updated.approvalStatus})`,
      });

      res.json({ campaign: updated });
    } catch {
      res.status(500).json({ error: 'Failed to update campaign.' });
    }
  });

  app.delete('/api/admin/sponsored-campaigns/:id', requireAdminPerm('manage_sponsorships'), async (req: AuthedAdminRequest, res) => {
    try {
      const admin = req.currentAdmin!;
      const id = parsePositiveId(req.params.id);
      if (!id) {
        res.status(400).json({ error: 'Invalid campaign ID.' });
        return;
      }
      const [deleted] = await db.delete(sponsoredCampaigns).where(eq(sponsoredCampaigns.id, id)).returning();
      if (!deleted) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }
      await logAudit({
        actorType: 'admin',
        actorId: String(admin.id),
        actorName: admin.fullName,
        action: 'sponsored_campaign_deleted',
        targetType: 'sponsored_campaign',
        targetId: String(id),
        summary: `${admin.fullName} deleted sponsored campaign "${deleted.title}"`,
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete campaign.' });
    }
  });
}
