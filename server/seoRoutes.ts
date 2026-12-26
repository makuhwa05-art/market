import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { and, desc, eq, gte, or, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { db } from '../src/db/index.ts';
import {
  houses,
  jobs,
  marketItems,
  platformSettings,
  socialPosts,
  sponsoredCampaigns,
  users,
} from '../src/db/schema.ts';
import { buildProfilePath, formatDisplayName, parseProfileUserIdFromPath } from '../src/utils/displayName.ts';
import { externalizeImageUrl, externalizeImagesArray } from './imageOptimizer.ts';
import type { LinkPreviewData, MediaAttachment } from '../src/types.ts';
import type { PostMediaAttachment } from '../src/db/schema.ts';
import { isUserAccountApproved, isUserBlueVerifiedSql } from './verificationService.ts';
import { sanitizeLinkPreviewPayload } from './linkPreview.ts';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const INLINE_CACHE_DIR = path.resolve(DATA_ROOT, 'media-cache');
const UPLOADS_DIR = path.resolve(DATA_ROOT, 'uploads');
const SRC_ASSETS_IMAGES_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');
const SAFE_INLINE_FILE_RE = /^[a-f0-9]{24,64}\.(jpg|jpeg|png|webp|gif|avif)$/i;
const SAFE_UPLOAD_FILE_RE = /^[a-f0-9-]{16,64}\.(jpg|jpeg|png|webp)$/i;
const SAFE_ASSET_FILE_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

function splitExternalizedMedia(raw: PostMediaAttachment[]): {
  media: MediaAttachment[];
  linkPreview: LinkPreviewData | null;
} {
  const media: MediaAttachment[] = [];
  let linkPreview: LinkPreviewData | null = null;
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    if (m.type === 'link') {
      if (!linkPreview) {
        linkPreview = sanitizeLinkPreviewPayload(m);
      }
      continue;
    }
    media.push(
      m.type === 'video'
        ? { type: 'video', url: m.url, thumbnailUrl: externalizeImageUrl(m.thumbnailUrl), mimeType: m.mimeType, sizeBytes: m.sizeBytes }
        : { type: 'image', url: externalizeImageUrl(m.url) || m.url, mimeType: m.mimeType, sizeBytes: m.sizeBytes }
    );
  }
  return { media, linkPreview };
}

interface OpenGraphMeta {
  title: string;
  description: string;
  imageUrl: string;
  imageAlt: string;
  canonicalUrl: string;
  siteName: string;
  ogType: 'website' | 'article' | 'profile';
  authorName?: string;
  publishedTime?: string;
  jsonLd: Record<string, unknown>;
}

const DEFAULT_OG_IMAGE_PATH = path.resolve(process.cwd(), 'public', 'og-image.jpg');
const ogResizedCache = new Map<string, { buf: Buffer; expiresAt: number }>();

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateText(value: string, maxLen: number): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(10, maxLen - 1)).trim()}…`;
}

function resolvePublicOrigin(req: express.Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req.headers.host || '').trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (host) {
    const isLocal = /^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(host);
    const proto = forwardedProto || (isLocal ? 'http' : 'https');
    return `${proto}://${host}`;
  }
  return envUrl || 'https://blueyad.com';
}

function parseSharedItemKey(raw: string): { kind: 'social' | 'job' | 'house' | 'market' | 'campaign'; id: number } | null {
  const decoded = decodeURIComponent(raw || '').trim();
  const match = decoded.match(/^(social|job|house|market|campaign):(\d+)$/i);
  if (match) {
    const id = Number(match[2]);
    if (Number.isInteger(id) && id > 0) {
      return { kind: match[1].toLowerCase() as 'social' | 'job' | 'house' | 'market' | 'campaign', id };
    }
  }
  // Support compact numeric /post/33 links as social posts
  const numericOnly = decoded.match(/^(\d+)$/);
  if (numericOnly) {
    const id = Number(numericOnly[1]);
    if (Number.isInteger(id) && id > 0) {
      return { kind: 'social', id };
    }
  }
  return null;
}

async function loadSiteBranding(): Promise<{ siteName: string; siteTagline: string; siteDescription: string }> {
  try {
    const rows = await db
      .select({ key: platformSettings.key, value: platformSettings.value })
      .from(platformSettings)
      .where(
        or(
          eq(platformSettings.key, 'site_name'),
          eq(platformSettings.key, 'site_tagline'),
          eq(platformSettings.key, 'site_description')
        )
      );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      siteName: (map.get('site_name') || 'BLUEYAD').trim(),
      siteTagline: (map.get('site_tagline') || 'CONNECT. DISCOVER. GROW.').trim(),
      siteDescription: (
        map.get('site_description') ||
        'Connect with real people, meet verified singles, discover active jobs, rent approved homes, and trade safely on BLUEYAD.'
      ).trim(),
    };
  } catch {
    return {
      siteName: 'BLUEYAD',
      siteTagline: 'CONNECT. DISCOVER. GROW.',
      siteDescription:
        'Connect with real people, meet verified singles, discover active jobs, rent approved homes, and trade safely on BLUEYAD.',
    };
  }
}

function extractSocialMediaImage(post: typeof socialPosts.$inferSelect): string | null {
  const media = Array.isArray(post.mediaJson) ? post.mediaJson : [];
  for (const m of media) {
    if (m && typeof m === 'object') {
      const rec = m as { type?: string; url?: string; thumbnailUrl?: string | null; image?: string | null };
      if (rec.type === 'image' && rec.url) return rec.url;
      if (rec.type === 'video' && rec.thumbnailUrl) return rec.thumbnailUrl;
    }
  }
  if (post.imageUrl) return post.imageUrl;
  for (const m of media) {
    if (m && typeof m === 'object') {
      const rec = m as { type?: string; image?: string | null };
      if (rec.type === 'link' && rec.image) return rec.image;
    }
  }
  return null;
}

function normalizeImageForOg(rawImage: string | null | undefined, fallbackAbsUrl: string, origin: string, ogKind?: string, ogId?: number): string {
  if (!rawImage || !rawImage.trim()) return fallbackAbsUrl;
  const trimmed = rawImage.trim();
  // Always proxy data URIs or inline/thumb media through /api/og/image so WhatsApp/FB/X get a reliable 1200x630 JPEG
  if (ogKind && ogId) {
    return `${origin}/api/og/image/${ogKind}/${ogId}`;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `${origin}${trimmed}`;
  return fallbackAbsUrl;
}

async function resolveOpenGraphMeta(req: express.Request): Promise<OpenGraphMeta> {
  const origin = resolvePublicOrigin(req);
  const branding = await loadSiteBranding();
  const defaultImage = `${origin}/og-image.jpg`;
  const rawPath = (req.path || '/').split('?')[0];
  const defaultTitle = `${branding.siteName} — ${branding.siteTagline}`;
  const defaultDesc = truncateText(
    branding.siteDescription ||
      'Connect with real people, meet verified singles, discover active jobs, rent approved homes, and trade safely on BLUEYAD.',
    160
  );

  const fallbackMeta: OpenGraphMeta = {
    title: defaultTitle,
    description: defaultDesc,
    imageUrl: defaultImage,
    imageAlt: defaultTitle,
    canonicalUrl: `${origin}/`,
    siteName: branding.siteName,
    ogType: 'website',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: branding.siteName,
      url: `${origin}/`,
      image: defaultImage,
      applicationCategory: 'SocialNetworkingApplication',
      operatingSystem: 'All',
      description: defaultDesc,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
    },
  };

  try {
    // 1. Check /post/:itemKey OR /?item=:itemKey
    const postMatch = rawPath.match(/^\/post\/([^/]+)\/?$/i);
    const queryItem = typeof req.query?.item === 'string' ? req.query.item : '';
    const parsedItem = parseSharedItemKey(postMatch ? postMatch[1] : queryItem);

    if (parsedItem) {
      const canonicalUrl = `${origin}/post/${encodeURIComponent(`${parsedItem.kind}:${parsedItem.id}`)}`;
      if (parsedItem.kind === 'social') {
        const [post] = await db
          .select()
          .from(socialPosts)
          .where(and(eq(socialPosts.id, parsedItem.id), eq(socialPosts.isApproved, true)))
          .limit(1);
        if (post) {
          const author = formatDisplayName(post.authorName, 'BLUEYAD Member');
          const excerpt = truncateText(
            post.content || `See ${author}'s latest post in ${post.location || 'BLUEYAD'}.`,
            160
          );
          const hasImage = Boolean(extractSocialMediaImage(post));
          const imageUrl = hasImage
            ? normalizeImageForOg(extractSocialMediaImage(post), defaultImage, origin, 'social', post.id)
            : defaultImage;
          const title = truncateText(`${author} on ${branding.siteName}`, 68);
          return {
            title,
            description: excerpt,
            imageUrl,
            imageAlt: `${author} — ${branding.siteName}`,
            canonicalUrl,
            siteName: branding.siteName,
            ogType: 'article',
            authorName: author,
            publishedTime: post.createdAt.toISOString(),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'SocialMediaPosting',
              headline: truncateText(post.content || title, 110),
              description: excerpt,
              url: canonicalUrl,
              image: imageUrl,
              datePublished: post.createdAt.toISOString(),
              author: { '@type': 'Person', name: author },
              publisher: { '@type': 'Organization', name: branding.siteName, logo: defaultImage },
            },
          };
        }
      } else if (parsedItem.kind === 'house') {
        const [house] = await db
          .select()
          .from(houses)
          .where(and(eq(houses.id, parsedItem.id), eq(houses.approvalStatus, 'approved')))
          .limit(1);
        if (house) {
          const priceStr = `$${Number(house.price).toLocaleString()}/mo`;
          const title = truncateText(`${house.title} — ${priceStr} | ${branding.siteName}`, 68);
          const excerpt = truncateText(
            `${house.suburb ? `${house.suburb}, ` : ''}${house.city} · ${house.propertyType} · ${house.bedrooms} bed. ${house.description}`,
            160
          );
          const firstPhoto = Array.isArray(house.photos) ? house.photos[0] : null;
          const imageUrl = firstPhoto
            ? normalizeImageForOg(firstPhoto, defaultImage, origin, 'house', house.id)
            : defaultImage;
          return {
            title,
            description: excerpt,
            imageUrl,
            imageAlt: house.title,
            canonicalUrl,
            siteName: branding.siteName,
            ogType: 'article',
            publishedTime: house.createdAt.toISOString(),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'Offer',
              name: house.title,
              description: excerpt,
              url: canonicalUrl,
              image: imageUrl,
              price: String(house.price),
              priceCurrency: 'USD',
            },
          };
        }
      } else if (parsedItem.kind === 'job') {
        const [job] = await db
          .select()
          .from(jobs)
          .where(and(eq(jobs.id, parsedItem.id), eq(jobs.approvalStatus, 'approved')))
          .limit(1);
        if (job) {
          const salaryPart = job.salary ? ` · ${job.salary}` : '';
          const title = truncateText(`${job.title} at ${job.employer} | ${branding.siteName}`, 68);
          const excerpt = truncateText(
            `${job.location} · ${job.employmentType}${salaryPart}. ${job.description}`,
            160
          );
          return {
            title,
            description: excerpt,
            imageUrl: defaultImage,
            imageAlt: `${job.title} — ${job.employer}`,
            canonicalUrl,
            siteName: branding.siteName,
            ogType: 'article',
            publishedTime: job.createdAt.toISOString(),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'JobPosting',
              title: job.title,
              description: excerpt,
              hiringOrganization: { '@type': 'Organization', name: job.employer },
              employmentType: job.employmentType,
              datePosted: job.createdAt.toISOString(),
              url: canonicalUrl,
            },
          };
        }
      } else if (parsedItem.kind === 'market') {
        const [item] = await db
          .select()
          .from(marketItems)
          .where(and(eq(marketItems.id, parsedItem.id), eq(marketItems.approvalStatus, 'approved')))
          .limit(1);
        if (item) {
          const priceStr =
            item.currency === 'ZiG'
              ? `ZiG ${Number(item.price).toLocaleString()}`
              : `$${Number(item.price).toLocaleString()}`;
          const title = truncateText(`${item.title} — ${priceStr} | ${branding.siteName}`, 68);
          const excerpt = truncateText(`${item.category} · ${item.location}. ${item.description}`, 160);
          const firstPhoto = Array.isArray(item.photos) ? item.photos[0] : null;
          const imageUrl = firstPhoto
            ? normalizeImageForOg(firstPhoto, defaultImage, origin, 'market', item.id)
            : defaultImage;
          return {
            title,
            description: excerpt,
            imageUrl,
            imageAlt: item.title,
            canonicalUrl,
            siteName: branding.siteName,
            ogType: 'article',
            publishedTime: item.createdAt.toISOString(),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'Product',
              name: item.title,
              description: excerpt,
              image: imageUrl,
              offers: {
                '@type': 'Offer',
                price: String(item.price),
                priceCurrency: item.currency === 'ZiG' ? 'ZWG' : 'USD',
              },
            },
          };
        }
      } else if (parsedItem.kind === 'campaign') {
        const now = new Date();
        const [camp] = await db
          .select()
          .from(sponsoredCampaigns)
          .where(
            and(
              eq(sponsoredCampaigns.id, parsedItem.id),
              eq(sponsoredCampaigns.approvalStatus, 'approved'),
              eq(sponsoredCampaigns.isActive, true),
              sql`${sponsoredCampaigns.startsAt} <= ${now}`,
              or(sql`${sponsoredCampaigns.endsAt} IS NULL`, gte(sponsoredCampaigns.endsAt, now))
            )
          )
          .limit(1);
        if (camp) {
          const title = truncateText(`${camp.title} | ${branding.siteName}`, 68);
          const excerpt = truncateText(camp.description || defaultDesc, 160);
          const imageUrl = camp.imageUrl
            ? normalizeImageForOg(camp.imageUrl, defaultImage, origin, 'campaign', camp.id)
            : defaultImage;
          return {
            title,
            description: excerpt,
            imageUrl,
            imageAlt: camp.title,
            canonicalUrl,
            siteName: branding.siteName,
            ogType: 'article',
            publishedTime: camp.startsAt.toISOString(),
            jsonLd: {
              '@context': 'https://schema.org',
              '@type': 'Article',
              headline: camp.title,
              description: excerpt,
              url: canonicalUrl,
              image: imageUrl,
            },
          };
        }
      }
    }

    // 2. Check /@username.<id> or /profile/<id>
    const profileUserId = parseProfileUserIdFromPath(rawPath);
    if (profileUserId) {
      const [member] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          city: users.city,
          country: users.country,
          bio: users.bio,
          avatar: users.avatar,
          accountStatus: users.accountStatus,
          accountApprovalStatus: users.accountApprovalStatus,
        })
        .from(users)
        .where(eq(users.id, profileUserId))
        .limit(1);
      if (member && isUserAccountApproved(member)) {
        const displayName = formatDisplayName(member.fullName, 'BLUEYAD Member');
        const profilePath = buildProfilePath(member.fullName, member.id);
        const canonicalUrl = `${origin}${profilePath}`;
        const locationText = [member.city, member.country].filter(Boolean).join(', ');
        const description = truncateText(
          member.bio || `View ${displayName}'s posts, jobs, houses, and marketplace listings${locationText ? ` in ${locationText}` : ''} on ${branding.siteName}.`,
          160
        );
        const imageUrl = member.avatar
          ? normalizeImageForOg(member.avatar, defaultImage, origin, 'profile', member.id)
          : defaultImage;
        return {
          title: truncateText(`${displayName} — ${branding.siteName} Profile`, 68),
          description,
          imageUrl,
          imageAlt: `${displayName} on ${branding.siteName}`,
          canonicalUrl,
          siteName: branding.siteName,
          ogType: 'profile',
          jsonLd: {
            '@context': 'https://schema.org',
            '@type': 'Person',
            name: displayName,
            description,
            url: canonicalUrl,
            image: imageUrl,
          },
        };
      }
    }
  } catch (err) {
    console.warn('OG metadata lookup fallback:', err instanceof Error ? err.message : err);
  }

  return fallbackMeta;
}

export async function injectOpenGraphHtml(rawHtml: string, req: express.Request): Promise<string> {
  const meta = await resolveOpenGraphMeta(req);
  const escTitle = escapeHtmlAttr(meta.title);
  const escDesc = escapeHtmlAttr(meta.description);
  const escImg = escapeHtmlAttr(meta.imageUrl);
  const escAlt = escapeHtmlAttr(meta.imageAlt);
  const escUrl = escapeHtmlAttr(meta.canonicalUrl);
  const escSite = escapeHtmlAttr(meta.siteName);

  const headTags = [
    `<title>${escTitle}</title>`,
    `<meta name="description" content="${escDesc}" />`,
    `<link rel="canonical" href="${escUrl}" />`,
    `<meta property="og:site_name" content="${escSite}" />`,
    `<meta property="og:type" content="${meta.ogType}" />`,
    `<meta property="og:url" content="${escUrl}" />`,
    `<meta property="og:title" content="${escTitle}" />`,
    `<meta property="og:description" content="${escDesc}" />`,
    `<meta property="og:image" content="${escImg}" />`,
    `<meta property="og:image:secure_url" content="${escImg}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escAlt}" />`,
    `<meta property="og:locale" content="en_US" />`,
    meta.authorName ? `<meta property="article:author" content="${escapeHtmlAttr(meta.authorName)}" />` : '',
    meta.publishedTime ? `<meta property="article:published_time" content="${escapeHtmlAttr(meta.publishedTime)}" />` : '',
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escTitle}" />`,
    `<meta name="twitter:description" content="${escDesc}" />`,
    `<meta name="twitter:image" content="${escImg}" />`,
    `<meta name="twitter:image:alt" content="${escAlt}" />`,
    `<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');

  // Strip existing static OG/Twitter/title/description/canonical/ld+json tags so there are zero duplicates
  let cleaned = rawHtml
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*\/?>/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*\/?>/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*\/?>/gi, '')
    .replace(/<meta\s+property="article:[^"]*"[^>]*\/?>/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*\/?>/gi, '')
    .replace(/<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/gi, '');

  return cleaned.replace('</head>', `    ${headTags}\n  </head>`);
}

async function resolveImageBuffer(rawImage: string | null | undefined): Promise<Buffer | null> {
  if (!rawImage || typeof rawImage !== 'string') return null;
  const trimmed = rawImage.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('data:image/')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx === -1) return null;
    try {
      return Buffer.from(trimmed.slice(commaIdx + 1), 'base64');
    } catch {
      return null;
    }
  }

  // Handle local inline, uploaded, or bundled asset paths matching server/imageOptimizer.ts
  const cleanPath = trimmed.split('?')[0];
  if (cleanPath.startsWith('/api/media/inline/')) {
    const filename = cleanPath.slice('/api/media/inline/'.length);
    if (SAFE_INLINE_FILE_RE.test(filename)) {
      const resolved = path.resolve(INLINE_CACHE_DIR, filename);
      if (resolved.startsWith(INLINE_CACHE_DIR + path.sep) && fs.existsSync(resolved)) {
        return fs.readFileSync(resolved);
      }
    }
  }

  if (cleanPath.startsWith('/api/media/files/')) {
    const filename = cleanPath.slice('/api/media/files/'.length);
    if (SAFE_UPLOAD_FILE_RE.test(filename)) {
      const resolved = path.resolve(UPLOADS_DIR, filename);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        return fs.readFileSync(resolved);
      }
    }
  }

  if (cleanPath.startsWith('/src/assets/images/')) {
    const filename = cleanPath.slice('/src/assets/images/'.length);
    if (SAFE_ASSET_FILE_RE.test(filename)) {
      const resolved = path.resolve(SRC_ASSETS_IMAGES_DIR, filename);
      if (resolved.startsWith(SRC_ASSETS_IMAGES_DIR + path.sep) && fs.existsSync(resolved)) {
        return fs.readFileSync(resolved);
      }
    }
  }

  if (cleanPath === '/og-image.jpg' && fs.existsSync(DEFAULT_OG_IMAGE_PATH)) {
    return fs.readFileSync(DEFAULT_OG_IMAGE_PATH);
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(trimmed, { signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok) {
        const arr = await res.arrayBuffer();
        return Buffer.from(arr);
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function registerSeoRoutes(app: express.Express): void {
  // Fast 1200x630 JPEG Open Graph image proxy for social posts, listings, campaigns, and profiles
  app.get('/api/og/image/:kind/:id', async (req, res) => {
    const kind = String(req.params.kind || '').toLowerCase();
    const id = Number(req.params.id);
    const cacheKey = `${kind}:${id}`;

    const sendFallback = () => {
      if (fs.existsSync(DEFAULT_OG_IMAGE_PATH)) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.sendFile(DEFAULT_OG_IMAGE_PATH);
      } else {
        res.status(404).end();
      }
    };

    if (!Number.isInteger(id) || id <= 0) {
      sendFallback();
      return;
    }

    const cached = ogResizedCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(cached.buf);
      return;
    }

    try {
      let rawImage: string | null = null;
      if (kind === 'social') {
        const [post] = await db
          .select()
          .from(socialPosts)
          .where(and(eq(socialPosts.id, id), eq(socialPosts.isApproved, true)))
          .limit(1);
        if (post) rawImage = extractSocialMediaImage(post);
      } else if (kind === 'house') {
        const [house] = await db
          .select({ photos: houses.photos })
          .from(houses)
          .where(and(eq(houses.id, id), eq(houses.approvalStatus, 'approved')))
          .limit(1);
        if (house && Array.isArray(house.photos)) rawImage = house.photos[0] ?? null;
      } else if (kind === 'market') {
        const [item] = await db
          .select({ photos: marketItems.photos })
          .from(marketItems)
          .where(and(eq(marketItems.id, id), eq(marketItems.approvalStatus, 'approved')))
          .limit(1);
        if (item && Array.isArray(item.photos)) rawImage = item.photos[0] ?? null;
      } else if (kind === 'campaign') {
        const [camp] = await db
          .select({ imageUrl: sponsoredCampaigns.imageUrl })
          .from(sponsoredCampaigns)
          .where(and(eq(sponsoredCampaigns.id, id), eq(sponsoredCampaigns.approvalStatus, 'approved')))
          .limit(1);
        if (camp) rawImage = camp.imageUrl ?? null;
      } else if (kind === 'profile') {
        const [member] = await db
          .select({
            avatar: users.avatar,
            accountStatus: users.accountStatus,
            accountApprovalStatus: users.accountApprovalStatus,
          })
          .from(users)
          .where(eq(users.id, id))
          .limit(1);
        if (member && isUserAccountApproved(member)) rawImage = member.avatar ?? null;
      }

      const sourceBuf = await resolveImageBuffer(rawImage);
      if (!sourceBuf) {
        sendFallback();
        return;
      }

      const resized = await sharp(sourceBuf)
        .rotate()
        .resize(1200, 630, {
          fit: kind === 'profile' ? 'contain' : 'cover',
          background: { r: 20, g: 33, b: 61, alpha: 1 },
          position: 'center',
        })
        .jpeg({ quality: 84, progressive: true })
        .toBuffer();

      // Keep cache bounded
      if (ogResizedCache.size > 150) {
        const oldestKey = ogResizedCache.keys().next().value;
        if (oldestKey) ogResizedCache.delete(oldestKey);
      }
      ogResizedCache.set(cacheKey, { buf: resized, expiresAt: Date.now() + 60 * 60 * 1000 });

      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(resized);
    } catch {
      sendFallback();
    }
  });

  // Public single shared item endpoint so /post/:itemKey & /?item=:itemKey always resolve cleanly
  app.get('/api/social/item/:itemKey', async (req, res) => {
    try {
      const parsed = parseSharedItemKey(req.params.itemKey);
      if (!parsed) {
        res.status(404).json({ error: 'Shared post not found.' });
        return;
      }

      if (parsed.kind === 'social') {
        const [row] = await db
          .select({
            post: socialPosts,
            userAvatar: users.avatar,
            userVerified: isUserBlueVerifiedSql(),
          })
          .from(socialPosts)
          .leftJoin(users, eq(socialPosts.userId, users.id))
          .where(
            and(
              eq(socialPosts.id, parsed.id),
              eq(socialPosts.isApproved, true),
              or(
                sql`${users.id} IS NULL`,
                and(eq(users.accountStatus, 'active'), eq(users.accountApprovalStatus, 'approved'))
              )
            )
          )
          .limit(1);
        if (!row) {
          res.status(404).json({ error: 'Post not found or awaiting approval.' });
          return;
        }
        const p = row.post;
        const rawMedia =
          Array.isArray(p.mediaJson) && p.mediaJson.length > 0
            ? p.mediaJson
            : p.imageUrl
              ? [{ type: 'image' as const, url: p.imageUrl }]
              : [];
        const { media: extMedia, linkPreview } = splitExternalizedMedia(rawMedia);
        res.json({
          item: {
            id: `social:${p.id}`,
            itemType: 'social',
            targetId: p.id,
            authorId: p.userId,
            authorName: formatDisplayName(p.authorName, 'BLUEYAD Member'),
            authorAvatar: externalizeImageUrl(row.userAvatar ?? p.authorAvatar ?? null),
            authorVerified: Boolean(row.userVerified),
            country: p.country,
            province: p.province,
            location: p.location || 'Zimbabwe',
            categoryLabel: p.category || 'Community',
            title: '',
            content: p.content,
            images: extMedia.filter((m) => m.type === 'image').map((m) => m.url),
            media: extMedia,
            linkPreview,
            createdAt: p.createdAt.toISOString(),
            editedAt: p.editedAt ? p.editedAt.toISOString() : null,
            isSponsored: Boolean(p.isSponsored && (!p.sponsoredUntil || p.sponsoredUntil >= new Date())),
            sponsoredUntil: p.sponsoredUntil ? p.sponsoredUntil.toISOString() : null,
            likesCount: p.likesCount,
            commentsCount: p.commentsCount,
            sharesCount: p.sharesCount,
            viewsCount: p.viewsCount ?? 0,
            likedByMe: false,
            savedByMe: false,
            meta: {},
          },
        });
        return;
      }

      if (parsed.kind === 'house') {
        const [house] = await db
          .select()
          .from(houses)
          .where(and(eq(houses.id, parsed.id), eq(houses.approvalStatus, 'approved')))
          .limit(1);
        if (!house) {
          res.status(404).json({ error: 'House listing not found.' });
          return;
        }
        res.json({
          type: 'house',
          rawItem: {
            ...house,
            authorName: formatDisplayName(house.authorName, 'Property Owner'),
            photos: externalizeImagesArray(Array.isArray(house.photos) ? house.photos : []),
          },
        });
        return;
      }

      if (parsed.kind === 'job') {
        const [job] = await db
          .select()
          .from(jobs)
          .where(and(eq(jobs.id, parsed.id), eq(jobs.approvalStatus, 'approved')))
          .limit(1);
        if (!job) {
          res.status(404).json({ error: 'Job listing not found.' });
          return;
        }
        res.json({
          type: 'job',
          rawItem: {
            ...job,
            authorName: formatDisplayName(job.authorName, 'Employer'),
          },
        });
        return;
      }

      if (parsed.kind === 'market') {
        const [item] = await db
          .select()
          .from(marketItems)
          .where(and(eq(marketItems.id, parsed.id), eq(marketItems.approvalStatus, 'approved')))
          .limit(1);
        if (!item) {
          res.status(404).json({ error: 'Marketplace listing not found.' });
          return;
        }
        res.json({
          type: 'market',
          rawItem: {
            ...item,
            authorName: formatDisplayName(item.authorName, 'Seller'),
            photos: externalizeImagesArray(Array.isArray(item.photos) ? item.photos : []),
          },
        });
        return;
      }

      res.status(404).json({ error: 'Shared item not found.' });
    } catch {
      res.status(500).json({ error: 'Could not load shared post.' });
    }
  });

  // Dynamic robots.txt
  app.get('/robots.txt', (req, res) => {
    const origin = resolvePublicOrigin(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/admin/',
        'Disallow: /api/auth/',
        'Disallow: /api/chat/',
        'Disallow: /api/wallet/',
        'Disallow: /api/payments/',
        `Sitemap: ${origin}/sitemap.xml`,
      ].join('\n')
    );
  });

  // Dynamic sitemap.xml with homepage + latest approved posts, listings, and profiles
  app.get('/sitemap.xml', async (req, res) => {
    try {
      const origin = resolvePublicOrigin(req);
      const [postRows, houseRows, jobRows, marketRows, userRows] = await Promise.all([
        db
          .select({ id: socialPosts.id, updatedAt: socialPosts.createdAt })
          .from(socialPosts)
          .where(eq(socialPosts.isApproved, true))
          .orderBy(desc(socialPosts.createdAt))
          .limit(100),
        db
          .select({ id: houses.id, updatedAt: houses.updatedAt })
          .from(houses)
          .where(eq(houses.approvalStatus, 'approved'))
          .orderBy(desc(houses.createdAt))
          .limit(50),
        db
          .select({ id: jobs.id, updatedAt: jobs.updatedAt })
          .from(jobs)
          .where(eq(jobs.approvalStatus, 'approved'))
          .orderBy(desc(jobs.createdAt))
          .limit(50),
        db
          .select({ id: marketItems.id, updatedAt: marketItems.updatedAt })
          .from(marketItems)
          .where(eq(marketItems.approvalStatus, 'approved'))
          .orderBy(desc(marketItems.createdAt))
          .limit(50),
        db
          .select({ id: users.id, fullName: users.fullName, updatedAt: users.updatedAt })
          .from(users)
          .where(and(eq(users.accountStatus, 'active'), eq(users.accountApprovalStatus, 'approved')))
          .orderBy(desc(users.createdAt))
          .limit(50),
      ]);

      const urls: Array<{ loc: string; lastmod?: string; priority: string }> = [
        { loc: `${origin}/`, priority: '1.0' },
        ...postRows.map((p) => ({
          loc: `${origin}/post/social%3A${p.id}`,
          lastmod: p.updatedAt?.toISOString().split('T')[0],
          priority: '0.8',
        })),
        ...houseRows.map((h) => ({
          loc: `${origin}/post/house%3A${h.id}`,
          lastmod: h.updatedAt?.toISOString().split('T')[0],
          priority: '0.8',
        })),
        ...jobRows.map((j) => ({
          loc: `${origin}/post/job%3A${j.id}`,
          lastmod: j.updatedAt?.toISOString().split('T')[0],
          priority: '0.8',
        })),
        ...marketRows.map((m) => ({
          loc: `${origin}/post/market%3A${m.id}`,
          lastmod: m.updatedAt?.toISOString().split('T')[0],
          priority: '0.7',
        })),
        ...userRows.map((u) => ({
          loc: `${origin}${buildProfilePath(u.fullName, u.id)}`,
          lastmod: u.updatedAt?.toISOString().split('T')[0],
          priority: '0.6',
        })),
      ];

      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls.map(
          (u) =>
            `  <url><loc>${escapeXml(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`
        ),
        '</urlset>',
      ].join('\n');

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(xml);
    } catch {
      res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
    }
  });
}
