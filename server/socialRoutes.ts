import express from 'express';
import { and, count, desc, eq, gte, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  datingBlocks,
  datingProfiles,
  houses,
  jobs,
  marketItems,
  platformSettings,
  savedListings,
  socialComments,
  socialLikes,
  socialPosts,
  socialShares,
  users,
} from '../src/db/schema.ts';
import { sanitizeImageValue } from './phone.ts';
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

export interface UnifiedSocialItem {
  id: string;
  itemType: SocialTargetType;
  targetId: number;
  authorId: number;
  authorName: string;
  authorAvatar: string | null;
  authorVerified: boolean;
  location: string;
  categoryLabel: string;
  title: string;
  content: string;
  images: string[];
  createdAt: string;
  editedAt?: string | null;
  isSponsored: boolean;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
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
      const filter = cleanText(req.query.filter, 20).toLowerCase() || 'all';
      const q = cleanText(req.query.q, 100);
      const locationFilter = cleanText(req.query.location, 60);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(40, Math.max(6, Number(req.query.limit) || 16));
      const now = new Date();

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

      const [generalRows, houseRows, jobRows, marketRows, singleRows] = await Promise.all([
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
              .limit(40)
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
              .limit(35)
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
              .limit(35)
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
              .limit(35)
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
              .limit(30)
          : Promise.resolve([]),
      ]);

      const combined: UnifiedSocialItem[] = [];

      for (const r of generalRows) {
        combined.push({
          id: `social:${r.post.id}`,
          itemType: 'social',
          targetId: r.post.id,
          authorId: r.post.userId,
          authorName: r.post.authorName,
          authorAvatar: r.userAvatar ?? r.post.authorAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          location: r.post.location || 'Zimbabwe',
          categoryLabel: r.post.category || 'Community',
          title: '',
          content: r.post.content,
          images: r.post.imageUrl ? [r.post.imageUrl] : [],
          createdAt: r.post.createdAt.toISOString(),
          editedAt: r.post.editedAt ? r.post.editedAt.toISOString() : null,
          isSponsored: false,
          likesCount: r.post.likesCount,
          commentsCount: r.post.commentsCount,
          sharesCount: r.post.sharesCount,
          likedByMe: false,
          savedByMe: false,
          meta: {},
        });
      }

      for (const r of houseRows) {
        const h = r.house;
        combined.push({
          id: `house:${h.id}`,
          itemType: 'house',
          targetId: h.id,
          authorId: h.userId ?? 0,
          authorName: h.authorName || r.userName || 'Property Owner',
          authorAvatar: r.userAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          location: `${h.suburb}, ${h.city}`,
          categoryLabel: `House · ${h.propertyType}`,
          title: h.title,
          content: h.description,
          images: Array.isArray(h.photos) ? h.photos : [],
          createdAt: h.createdAt.toISOString(),
          isSponsored: h.isSponsored,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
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
          location: j.location,
          categoryLabel: `Job · ${j.category}`,
          title: j.title,
          content: j.description,
          images: [],
          createdAt: j.createdAt.toISOString(),
          isSponsored: j.isSponsored,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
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
        combined.push({
          id: `market:${m.id}`,
          itemType: 'market',
          targetId: m.id,
          authorId: m.userId ?? 0,
          authorName: m.authorName,
          authorAvatar: r.userAvatar ?? null,
          authorVerified: r.userVerified === 'verified',
          location: m.location,
          categoryLabel: `Market · ${m.category}`,
          title: m.title,
          content: m.description,
          images: Array.isArray(m.photos) ? m.photos : [],
          createdAt: m.createdAt.toISOString(),
          isSponsored: m.isSponsored,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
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
          location: `${p.suburb}, ${p.city}`,
          categoryLabel: 'Singles',
          title: `${p.displayName} · ${p.age} yrs`,
          content: p.description,
          images: p.photo ? [p.photo] : [],
          createdAt: p.createdAt.toISOString(),
          isSponsored: false,
          likesCount: 0,
          commentsCount: 0,
          sharesCount: 0,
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

      // Sort chronologically newest first
      combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const total = combined.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const paged = combined.slice((page - 1) * limit, page * limit);

      // Hydrate exact Likes, Comments, Shares & Bookmarks for the paged items
      if (paged.length > 0) {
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

        for (const item of paged) {
          item.likesCount = likeMap.get(item.id) ?? item.likesCount;
          item.commentsCount = commentMap.get(item.id) ?? item.commentsCount;
          item.sharesCount = shareMap.get(item.id) ?? item.sharesCount;
          item.likedByMe = myLikeSet.has(item.id);
          item.savedByMe = mySaveSet.has(item.id);
        }
      }

      res.json({
        items: paged,
        total,
        page,
        totalPages,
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

  // Create a General Social Post
  app.post('/api/social/posts', requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const content = cleanText(req.body?.content, 1500);
      const location = cleanText(req.body?.location, 60) || user.city || 'Harare';
      const category = cleanText(req.body?.category, 40) || 'Community';
      const rawImage = req.body?.imageUrl;
      const imageUrl = rawImage ? sanitizeImageValue(rawImage) : null;

      if (!content && !imageUrl) {
        res.status(400).json({ error: 'Write a post message or add a photo before sharing.' });
        return;
      }
      if (rawImage && !imageUrl) {
        res.status(400).json({ error: 'Image is invalid or too large. Please choose a smaller photo.' });
        return;
      }

      const [created] = await db
        .insert(socialPosts)
        .values({
          userId: user.id,
          authorName: user.fullName,
          authorAvatar: user.avatar ?? null,
          location,
          category,
          content,
          imageUrl,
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
        location: created.location,
        categoryLabel: created.category,
        title: '',
        content: created.content,
        images: created.imageUrl ? [created.imageUrl] : [],
        createdAt: created.createdAt.toISOString(),
        isSponsored: false,
        likesCount: 0,
        commentsCount: 0,
        sharesCount: 0,
        likedByMe: false,
        meta: {},
      };

      res.status(201).json({ item });
    } catch (err) {
      console.error('Create social post error:', err);
      res.status(500).json({ error: 'Failed to publish post.' });
    }
  });

  // Edit own Social Post (preserves likes, comments, shares and sets editedAt)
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

      const content =
        req.body?.content !== undefined ? cleanText(req.body.content, 1500) : existing.content;
      const location =
        req.body?.location !== undefined
          ? cleanText(req.body.location, 60) || existing.location
          : existing.location;
      const category =
        req.body?.category !== undefined
          ? cleanText(req.body.category, 40) || existing.category
          : existing.category;

      let imageUrl: string | null = existing.imageUrl;
      if (req.body?.removeImage === true || req.body?.imageUrl === null || req.body?.imageUrl === '') {
        imageUrl = null;
      } else if (typeof req.body?.imageUrl === 'string' && req.body.imageUrl.trim()) {
        const sanitized = sanitizeImageValue(req.body.imageUrl);
        if (!sanitized) {
          res.status(400).json({ error: 'Image is invalid or oversized. Use a compressed JPG, PNG, or WebP.' });
          return;
        }
        imageUrl = sanitized;
      }

      if (!content && !imageUrl) {
        res.status(400).json({ error: 'A post must have text or an image.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(socialPosts)
        .set({
          content,
          location,
          category,
          imageUrl,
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
        location: updated.location,
        categoryLabel: updated.category,
        title: '',
        content: updated.content,
        images: updated.imageUrl ? [updated.imageUrl] : [],
        createdAt: updated.createdAt.toISOString(),
        editedAt: updated.editedAt ? updated.editedAt.toISOString() : now.toISOString(),
        isSponsored: false,
        likesCount: updated.likesCount,
        commentsCount: updated.commentsCount,
        sharesCount: updated.sharesCount,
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
        posts: userPosts.map((p) => ({
          id: `social:${p.id}`,
          itemType: 'social' as const,
          targetId: p.id,
          authorId: p.userId,
          authorName: member.fullName,
          authorAvatar: member.avatar ?? p.authorAvatar ?? null,
          authorVerified: verified,
          location: p.location,
          categoryLabel: p.category,
          title: '',
          content: p.content,
          images: p.imageUrl ? [p.imageUrl] : [],
          createdAt: p.createdAt.toISOString(),
          editedAt: p.editedAt ? p.editedAt.toISOString() : null,
          isSponsored: false,
          likesCount: p.likesCount,
          commentsCount: p.commentsCount,
          sharesCount: p.sharesCount,
          likedByMe: false,
          meta: {},
        })),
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
}
