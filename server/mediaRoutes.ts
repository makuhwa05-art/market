import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { admins, mediaAssets, users } from '../src/db/schema.ts';
import { sanitizeImageValue } from './phone.ts';
import { checkActionQuota, getLimitsForUser, getPlatformConfig } from './limitsAndConfig.ts';
import { verifyAdminToken } from './auth.ts';
import { createRateLimiter, getClientIp } from './security.ts';

type DbUser = typeof users.$inferSelect;

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

const UPLOAD_ROOT = path.resolve(process.cwd(), 'data', 'uploads');

function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_ROOT)) {
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
  }
}

function isSafeFilename(name: string): boolean {
  return /^[a-f0-9-]{16,64}\.(mp4|webm|mov|jpg|jpeg|png|webp)$/i.test(name);
}

function detectMagicMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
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
  // WebP: RIFF....WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  // WebM / Matroska: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'video/webm';
  }
  // ISO BMFF (MP4 / QuickTime MOV / M4V): offset 4..8 == 'ftyp'
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase();
    if (brand.startsWith('qt')) return 'video/quicktime';
    return 'video/mp4';
  }
  return null;
}

function extForMime(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'video/webm':
      return 'webm';
    case 'video/quicktime':
      return 'mov';
    case 'video/mp4':
    default:
      return 'mp4';
  }
}

export function registerMediaRoutes(
  app: express.Express,
  deps: {
    requireUserAuth: express.RequestHandler;
  }
) {
  ensureUploadDir();

  const uploadLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    maxRequests: 35,
    keyPrefix: 'media_upload',
    message: 'Too many media uploads in a short time. Please wait a moment.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
  });

  // Upload raw binary video or image directly (supports real client XHR progress, no Base64 bloat in PostgreSQL)
  app.post(
    '/api/media/upload',
    deps.requireUserAuth,
    uploadLimiter,
    express.raw({
      type: ['video/*', 'image/*', 'application/octet-stream'],
      limit: '120mb',
    }),
    async (req: AuthedUserRequest, res) => {
      try {
        const user = req.currentUser!;
        const config = await getPlatformConfig();
        const { limits } = getLimitsForUser(user, config);

        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (bodyBuf.length < 32) {
          res.status(400).json({ error: 'Uploaded file is empty or corrupted.' });
          return;
        }

        const detectedMime = detectMagicMime(bodyBuf);
        if (!detectedMime) {
          res.status(400).json({
            error: 'Unsupported or invalid file signature. Allowed formats: MP4, WebM, MOV videos or JPG, PNG, WebP images.',
          });
          return;
        }

        const isVideo = detectedMime.startsWith('video/');
        if (isVideo) {
          if (!config.media.allowVideoUploads) {
            res.status(403).json({ error: 'Video uploads are currently disabled by an administrator.' });
            return;
          }
          if (!config.media.allowedVideoTypes.includes(detectedMime)) {
            res.status(400).json({
              error: `Video format ${detectedMime} is not currently permitted. Allowed: ${config.media.allowedVideoTypes.join(', ')}`,
            });
            return;
          }
          const maxBytes = limits.maxVideoSizeMb * 1024 * 1024;
          if (bodyBuf.length > maxBytes) {
            res.status(413).json({
              error: `Video exceeds your ${limits.maxVideoSizeMb} MB limit (${(bodyBuf.length / (1024 * 1024)).toFixed(1)} MB uploaded).`,
            });
            return;
          }
          const quotaCheck = await checkActionQuota(user, 'video_upload');
          if (!quotaCheck.allowed) {
            res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
            return;
          }
        } else {
          if (!config.media.allowedImageTypes.includes(detectedMime)) {
            res.status(400).json({
              error: `Image format ${detectedMime} is not currently permitted.`,
            });
            return;
          }
          const maxBytes = limits.maxImageSizeMb * 1024 * 1024;
          if (bodyBuf.length > maxBytes) {
            res.status(413).json({
              error: `Image exceeds your ${limits.maxImageSizeMb} MB limit.`,
            });
            return;
          }
        }

        const rawOriginal = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : 'upload';
        const originalName = path.basename(rawOriginal).replace(/[^\w.\- ]/g, '_').slice(0, 80) || 'upload';
        const contextRaw = typeof req.headers['x-media-context'] === 'string' ? req.headers['x-media-context'] : 'social';
        const context = ['social', 'listing', 'chat'].includes(contextRaw) ? contextRaw : 'social';

        let thumbnailUrl: string | null = null;
        if (typeof req.headers['x-thumbnail-data'] === 'string' && req.headers['x-thumbnail-data'].trim()) {
          // Optional small pre-captured video poster thumbnail
          const decodedThumb = Buffer.from(req.headers['x-thumbnail-data'].trim(), 'base64').toString('utf8');
          const cleanThumb = sanitizeImageValue(decodedThumb);
          if (cleanThumb && cleanThumb.length < 180_000) {
            thumbnailUrl = cleanThumb;
          }
        }

        const filename = `${crypto.randomUUID()}.${extForMime(detectedMime)}`;
        const resolvedPath = path.resolve(UPLOAD_ROOT, filename);
        if (!resolvedPath.startsWith(UPLOAD_ROOT + path.sep)) {
          res.status(400).json({ error: 'Invalid upload path.' });
          return;
        }

        ensureUploadDir();
        await fs.promises.writeFile(resolvedPath, bodyBuf);

        const [created] = await db
          .insert(mediaAssets)
          .values({
            userId: user.id,
            filename,
            originalName,
            mediaType: isVideo ? 'video' : 'image',
            mimeType: detectedMime,
            sizeBytes: bodyBuf.length,
            thumbnailUrl,
            context,
          })
          .returning();

        res.status(201).json({
          asset: {
            id: created.id,
            type: created.mediaType,
            url: `/api/media/files/${created.filename}`,
            filename: created.filename,
            mimeType: created.mimeType,
            sizeBytes: created.sizeBytes,
            thumbnailUrl: created.thumbnailUrl,
          },
        });
      } catch (err) {
        console.error('Media upload failed:', err);
        res.status(500).json({ error: 'Failed to store uploaded media.' });
      }
    }
  );

  // Stream uploaded media safely with HTTP Range support (206 Partial Content for mobile/desktop video seeking)
  app.get('/api/media/files/:filename', async (req, res) => {
    try {
      const filename = String(req.params.filename || '').trim();
      if (!isSafeFilename(filename)) {
        res.status(400).json({ error: 'Invalid media filename.' });
        return;
      }

      const resolvedPath = path.resolve(UPLOAD_ROOT, filename);
      if (!resolvedPath.startsWith(UPLOAD_ROOT + path.sep)) {
        res.status(403).json({ error: 'Forbidden path.' });
        return;
      }

      if (!fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: 'Media file not found.' });
        return;
      }

      const [asset] = await db
        .select({ mimeType: mediaAssets.mimeType })
        .from(mediaAssets)
        .where(eq(mediaAssets.filename, filename))
        .limit(1);

      const ext = path.extname(filename).toLowerCase();
      const mimeType =
        asset?.mimeType ||
        (ext === '.mp4'
          ? 'video/mp4'
          : ext === '.webm'
            ? 'video/webm'
            : ext === '.mov'
              ? 'video/quicktime'
              : ext === '.png'
                ? 'image/png'
                : ext === '.webp'
                  ? 'image/webp'
                  : 'image/jpeg');

      const stat = await fs.promises.stat(resolvedPath);
      const fileSize = stat.size;
      const range = req.headers.range;

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= fileSize) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(resolvedPath, { start, end }).pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(fileSize));
      fs.createReadStream(resolvedPath).pipe(res);
    } catch (err) {
      console.error('Media stream error:', err);
      res.status(500).json({ error: 'Failed to stream media file.' });
    }
  });

  // Delete an uploaded file (owner or admin only)
  app.delete('/api/media/files/:filename', async (req: AuthedUserRequest, res) => {
    try {
      const filename = String(req.params.filename || '').trim();
      if (!isSafeFilename(filename)) {
        res.status(400).json({ error: 'Invalid media filename.' });
        return;
      }

      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const rawAdmin = token ? verifyAdminToken(token) : null;
      let adminAuthorized = false;
      if (rawAdmin) {
        const [adminRow] = await db
          .select({ id: admins.id, isActive: admins.isActive, tokenVersion: admins.tokenVersion })
          .from(admins)
          .where(eq(admins.id, rawAdmin.adminId))
          .limit(1);
        if (
          adminRow &&
          adminRow.isActive &&
          (rawAdmin.tokenVersion ?? 1) === (adminRow.tokenVersion ?? 1)
        ) {
          adminAuthorized = true;
        }
      }

      let userId: number | null = null;
      if (!adminAuthorized) {
        // Resolve regular user via middleware chain manually
        await new Promise<void>((resolve) => {
          deps.requireUserAuth(req, res, () => {
            userId = req.currentUser?.id ?? null;
            resolve();
          });
        });
        if (res.headersSent) return;
      }

      const [asset] = await db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.filename, filename))
        .limit(1);

      if (!asset) {
        res.status(404).json({ error: 'Media asset not found.' });
        return;
      }

      if (!adminAuthorized && asset.userId !== userId) {
        res.status(403).json({ error: 'You can only delete your own uploaded media.' });
        return;
      }

      await db.delete(mediaAssets).where(eq(mediaAssets.id, asset.id));

      const resolvedPath = path.resolve(UPLOAD_ROOT, filename);
      if (resolvedPath.startsWith(UPLOAD_ROOT + path.sep) && fs.existsSync(resolvedPath)) {
        await fs.promises.unlink(resolvedPath).catch(() => {});
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Media delete error:', err);
      res.status(500).json({ error: 'Failed to delete media file.' });
    }
  });
}
