import type express from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { datingProfiles, houses, jobs, marketItems, users } from '../src/db/schema.ts';
import {
  checkViewerSinglesAccess,
  normalizeDatingGender,
  oppositeGenderOf,
  type VerifiedDatingGender,
} from './datingAccess.ts';
import { externalizeImagesArray } from './imageOptimizer.ts';

export interface PublicWelcomeSingle {
  id: number;
  firstName: string;
  age: number;
  gender: 'male' | 'female';
  city: string;
  suburb: string;
  province: string;
  country: string;
  photo: string;
  intention: string;
  isVerified: true;
}

export interface PublicWelcomeHouse {
  id: number;
  title: string;
  propertyType: string;
  price: number;
  bedrooms: number;
  suburb: string;
  city: string;
  province: string;
  country: string;
  description: string;
  facilities: string[];
  photos: string[];
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

export interface PublicWelcomeJob {
  id: number;
  title: string;
  employer: string;
  category: string;
  employmentType: string;
  salary: string | null;
  location: string;
  province: string;
  country: string;
  description: string;
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

export interface PublicWelcomeProduct {
  id: number;
  title: string;
  price: number;
  currency: string;
  category: string;
  location: string;
  province: string;
  country: string;
  description: string;
  photos: string[];
  isSponsored: boolean;
  isVerified: boolean;
  createdAt: string;
}

function cleanQueryText(raw: unknown, maxLen = 80): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function extractFirstName(displayName: string): string {
  const first = displayName.trim().split(/\s+/)[0] || 'Member';
  return first.slice(0, 32);
}

function parseOptionalNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function registerWelcomeRoutes(
  app: express.Express,
  deps: {
    resolveUser: (req: express.Request) => Promise<typeof users.$inferSelect | null>;
    requireUserAuth: express.RequestHandler;
  }
) {
  app.get('/api/public/welcome', async (req, res) => {
    try {
      const section = cleanQueryText(req.query.section, 32).toLowerCase() || 'all';
      const rentLocation = cleanQueryText(req.query.rentLocation, 80);
      const rentType = cleanQueryText(req.query.rentType, 40);
      const rentMinPrice = parseOptionalNumber(req.query.rentMinPrice);
      const rentMaxPrice = parseOptionalNumber(req.query.rentMaxPrice);

      const viewer = await deps.resolveUser(req).catch(() => null);

      const wantAll = section === 'all';
      const wantPrimary = wantAll || section === 'primary';
      const wantSecondary = wantAll || section === 'secondary';
      const wantSingles = wantPrimary || section === 'singles';
      const wantVerifiedHouses = wantPrimary || section === 'verified_houses';
      const wantRentHouses = wantSecondary || section === 'rent_houses';
      const wantJobs = wantSecondary || section === 'jobs';
      const wantProducts = wantSecondary || section === 'products';

      // Enforce strict opposite-gender visibility:
      // - Authenticated members with a valid Singles profile: strictly DB-locked gender
      // - Unauthenticated visitors: previewFor selector defaults to 'male' (shows ladies only);
      //   switching to 'female' shows men only. Private contact info is ALWAYS stripped.
      let viewerMode: 'authenticated_locked' | 'public_preview' = 'public_preview';
      let previewForGender: VerifiedDatingGender =
        normalizeDatingGender(req.query.previewFor) ?? 'male';
      let targetSinglesGender: VerifiedDatingGender = oppositeGenderOf(previewForGender);

      if (viewer) {
        const access = await checkViewerSinglesAccess(viewer.id);
        if (access.ok) {
          viewerMode = 'authenticated_locked';
          previewForGender = access.viewerGender;
          targetSinglesGender = access.oppositeGender;
        }
      }

      const [singlesRows, verifiedHouseRows, rentHouseRows, locationRows, jobRows, productRows] =
        await Promise.all([
          wantSingles
            ? db
                .select({
                  id: datingProfiles.id,
                  displayName: datingProfiles.displayName,
                  age: datingProfiles.age,
                  gender: datingProfiles.gender,
                  city: datingProfiles.city,
                  suburb: datingProfiles.suburb,
                  province: datingProfiles.province,
                  country: datingProfiles.country,
                  photo: datingProfiles.photo,
                  intention: datingProfiles.intention,
                  registeredGender: users.registeredGender,
                })
                .from(datingProfiles)
                .innerJoin(users, eq(datingProfiles.userId, users.id))
                .where(
                  and(
                    eq(datingProfiles.approvalStatus, 'approved'),
                    eq(datingProfiles.isVisible, true),
                    eq(datingProfiles.isSuspended, false),
                    eq(users.accountStatus, 'active'),
                    eq(users.verificationStatus, 'verified'),
                    gte(datingProfiles.age, 18),
                    eq(datingProfiles.gender, targetSinglesGender),
                    or(
                      sql`${users.registeredGender} IS NULL`,
                      eq(users.registeredGender, targetSinglesGender)
                    )
                  )
                )
                .orderBy(desc(datingProfiles.createdAt))
                .limit(12)
            : Promise.resolve([]),

          wantVerifiedHouses
            ? db
                .select({
                  id: houses.id,
                  title: houses.title,
                  propertyType: houses.propertyType,
                  price: houses.price,
                  bedrooms: houses.bedrooms,
                  suburb: houses.suburb,
                  city: houses.city,
                  province: houses.province,
                  country: houses.country,
                  description: houses.description,
                  facilities: houses.facilities,
                  photos: houses.photos,
                  isSponsored: houses.isSponsored,
                  createdAt: houses.createdAt,
                })
                .from(houses)
                .innerJoin(users, eq(houses.userId, users.id))
                .where(
                  and(
                    eq(houses.approvalStatus, 'approved'),
                    eq(houses.lifecycleStatus, 'active'),
                    eq(users.accountStatus, 'active'),
                    eq(users.verificationStatus, 'verified')
                  )
                )
                .orderBy(desc(houses.isSponsored), desc(houses.createdAt))
                .limit(12)
            : Promise.resolve([]),

          wantRentHouses
            ? (() => {
                const conds = [
                  eq(houses.approvalStatus, 'approved'),
                  eq(houses.lifecycleStatus, 'active'),
                ];
                if (rentLocation) {
                  const like = `%${rentLocation}%`;
                  conds.push(
                    or(
                      ilike(houses.city, like),
                      ilike(houses.suburb, like),
                      ilike(houses.province, like),
                      ilike(houses.country, like),
                      ilike(houses.title, like)
                    )!
                  );
                }
                if (rentType && rentType !== 'All') {
                  conds.push(ilike(houses.propertyType, rentType));
                }
                if (rentMinPrice !== null) {
                  conds.push(gte(houses.price, rentMinPrice));
                }
                if (rentMaxPrice !== null) {
                  conds.push(lte(houses.price, rentMaxPrice));
                }
                return db
                  .select({
                    id: houses.id,
                    title: houses.title,
                    propertyType: houses.propertyType,
                    price: houses.price,
                    bedrooms: houses.bedrooms,
                    suburb: houses.suburb,
                    city: houses.city,
                    province: houses.province,
                    country: houses.country,
                    description: houses.description,
                    facilities: houses.facilities,
                    photos: houses.photos,
                    isSponsored: houses.isSponsored,
                    createdAt: houses.createdAt,
                    ownerVerificationStatus: users.verificationStatus,
                  })
                  .from(houses)
                  .leftJoin(users, eq(houses.userId, users.id))
                  .where(and(...conds))
                  .orderBy(desc(houses.isSponsored), desc(houses.createdAt))
                  .limit(18);
              })()
            : Promise.resolve([]),

          wantRentHouses
            ? db
                .selectDistinct({ city: houses.city })
                .from(houses)
                .where(
                  and(eq(houses.approvalStatus, 'approved'), eq(houses.lifecycleStatus, 'active'))
                )
                .orderBy(houses.city)
                .limit(30)
            : Promise.resolve([]),

          wantJobs
            ? db
                .select({
                  id: jobs.id,
                  title: jobs.title,
                  employer: jobs.employer,
                  category: jobs.category,
                  employmentType: jobs.employmentType,
                  salary: jobs.salary,
                  location: jobs.location,
                  province: jobs.province,
                  country: jobs.country,
                  description: jobs.description,
                  isSponsored: jobs.isSponsored,
                  createdAt: jobs.createdAt,
                  ownerVerificationStatus: users.verificationStatus,
                })
                .from(jobs)
                .leftJoin(users, eq(jobs.userId, users.id))
                .where(and(eq(jobs.approvalStatus, 'approved'), eq(jobs.lifecycleStatus, 'active')))
                .orderBy(desc(jobs.isSponsored), desc(jobs.createdAt))
                .limit(12)
            : Promise.resolve([]),

          wantProducts
            ? db
                .select({
                  id: marketItems.id,
                  title: marketItems.title,
                  price: marketItems.price,
                  currency: marketItems.currency,
                  category: marketItems.category,
                  location: marketItems.location,
                  province: marketItems.province,
                  country: marketItems.country,
                  description: marketItems.description,
                  photos: marketItems.photos,
                  isSponsored: marketItems.isSponsored,
                  createdAt: marketItems.createdAt,
                  ownerVerificationStatus: users.verificationStatus,
                })
                .from(marketItems)
                .leftJoin(users, eq(marketItems.userId, users.id))
                .where(
                  and(
                    eq(marketItems.approvalStatus, 'approved'),
                    eq(marketItems.lifecycleStatus, 'active')
                  )
                )
                .orderBy(desc(marketItems.isSponsored), desc(marketItems.createdAt))
                .limit(12)
            : Promise.resolve([]),
        ]);

      const verifiedSingles: PublicWelcomeSingle[] = singlesRows
        .filter((s) => normalizeDatingGender(s.registeredGender ?? s.gender) === targetSinglesGender)
        .map((s) => ({
          id: s.id,
          firstName: extractFirstName(s.displayName),
          age: s.age,
          gender: targetSinglesGender,
          city: s.city,
          suburb: s.suburb,
          province: s.province,
          country: s.country,
          photo: s.photo,
          intention: s.intention,
          isVerified: true as const,
        }));

      const verifiedHouses: PublicWelcomeHouse[] = verifiedHouseRows.map((h) => ({
        id: h.id,
        title: h.title,
        propertyType: h.propertyType,
        price: Number(h.price),
        bedrooms: Number(h.bedrooms),
        suburb: h.suburb,
        city: h.city,
        province: h.province,
        country: h.country,
        description: h.description,
        facilities: Array.isArray(h.facilities) ? h.facilities : [],
        photos: externalizeImagesArray(Array.isArray(h.photos) ? h.photos : []),
        isSponsored: Boolean(h.isSponsored),
        isVerified: true,
        createdAt: h.createdAt.toISOString(),
      }));

      const rentHouses: PublicWelcomeHouse[] = rentHouseRows.map((h) => ({
        id: h.id,
        title: h.title,
        propertyType: h.propertyType,
        price: Number(h.price),
        bedrooms: Number(h.bedrooms),
        suburb: h.suburb,
        city: h.city,
        province: h.province,
        country: h.country,
        description: h.description,
        facilities: Array.isArray(h.facilities) ? h.facilities : [],
        photos: externalizeImagesArray(Array.isArray(h.photos) ? h.photos : []),
        isSponsored: Boolean(h.isSponsored),
        isVerified: h.ownerVerificationStatus === 'verified',
        createdAt: h.createdAt.toISOString(),
      }));

      const publicJobs: PublicWelcomeJob[] = jobRows.map((j) => ({
        id: j.id,
        title: j.title,
        employer: j.employer,
        category: j.category,
        employmentType: j.employmentType,
        salary: j.salary ?? null,
        location: j.location,
        province: j.province,
        country: j.country,
        description: j.description,
        isSponsored: Boolean(j.isSponsored),
        isVerified: j.ownerVerificationStatus === 'verified',
        createdAt: j.createdAt.toISOString(),
      }));

      const products: PublicWelcomeProduct[] = productRows.map((m) => ({
        id: m.id,
        title: m.title,
        price: Number(m.price),
        currency: m.currency || 'USD',
        category: m.category,
        location: m.location,
        province: m.province,
        country: m.country,
        description: m.description,
        photos: externalizeImagesArray(Array.isArray(m.photos) ? m.photos : []),
        isSponsored: Boolean(m.isSponsored),
        isVerified: m.ownerVerificationStatus === 'verified',
        createdAt: m.createdAt.toISOString(),
      }));

      const availableRentLocations = locationRows
        .map((r) => r.city?.trim())
        .filter((c): c is string => Boolean(c));

      res.setHeader('Cache-Control', viewer ? 'no-store' : 'no-cache');
      res.json({
        section,
        singlesPolicy: {
          mode: viewerMode,
          previewFor: previewForGender,
          showingGender: targetSinglesGender,
          requiresAuthForDetails: true,
        },
        ...(wantSingles ? { verifiedSingles } : {}),
        ...(wantVerifiedHouses ? { verifiedHouses } : {}),
        ...(wantRentHouses ? { rentHouses, availableRentLocations } : {}),
        ...(wantJobs ? { jobs: publicJobs } : {}),
        ...(wantProducts ? { products } : {}),
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load welcome showcase.',
      });
    }
  });

  // Authenticated single-item detail endpoints (supports post-login redirect return to the exact item clicked)
  app.get('/api/jobs/:id', deps.requireUserAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      const [row] = await db
        .select({ job: jobs, authorVerified: users.verificationStatus })
        .from(jobs)
        .leftJoin(users, eq(jobs.userId, users.id))
        .where(and(eq(jobs.id, id), eq(jobs.approvalStatus, 'approved'), eq(jobs.lifecycleStatus, 'active')))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Job listing not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ item: { ...row.job, isVerified: row.authorVerified === 'verified' } });
    } catch {
      res.status(500).json({ error: 'Failed to load job details.' });
    }
  });

  app.get('/api/market/:id', deps.requireUserAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }
      const [row] = await db
        .select({ item: marketItems, authorVerified: users.verificationStatus })
        .from(marketItems)
        .leftJoin(users, eq(marketItems.userId, users.id))
        .where(
          and(
            eq(marketItems.id, id),
            eq(marketItems.approvalStatus, 'approved'),
            eq(marketItems.lifecycleStatus, 'active')
          )
        )
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Product listing not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        item: {
          ...row.item,
          photos: externalizeImagesArray(row.item.photos),
          isVerified: row.authorVerified === 'verified',
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load product details.' });
    }
  });

  app.get('/api/houses/:id', deps.requireUserAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid house ID.' });
        return;
      }
      const [row] = await db
        .select({ house: houses, authorVerified: users.verificationStatus })
        .from(houses)
        .leftJoin(users, eq(houses.userId, users.id))
        .where(
          and(eq(houses.id, id), eq(houses.approvalStatus, 'approved'), eq(houses.lifecycleStatus, 'active'))
        )
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'House listing not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        item: {
          ...row.house,
          photos: externalizeImagesArray(row.house.photos),
          isVerified: row.authorVerified === 'verified',
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load house details.' });
    }
  });
}
