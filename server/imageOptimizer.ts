import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const DATA_ROOT = path.resolve(process.cwd(), 'data');
const INLINE_CACHE_DIR = path.resolve(DATA_ROOT, 'media-cache');
const THUMB_CACHE_DIR = path.resolve(DATA_ROOT, 'thumb-cache');
const UPLOADS_DIR = path.resolve(DATA_ROOT, 'uploads');
const SRC_ASSETS_IMAGES_DIR = path.resolve(process.cwd(), 'src', 'assets', 'images');

function ensureDirs() {
  for (const dir of [INLINE_CACHE_DIR, THUMB_CACHE_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

ensureDirs();

const SAFE_INLINE_FILE_RE = /^[a-f0-9]{24,64}\.(jpg|jpeg|png|webp|gif|avif)$/i;
const SAFE_UPLOAD_FILE_RE = /^[a-f0-9-]{16,64}\.(jpg|jpeg|png|webp)$/i;
const SAFE_ASSET_FILE_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

// In-memory LRU map of hash -> inline filename already written on disk (avoids redundant SHA-256 disk checks)
const materializedCache = new Map<string, string>();

/**
 * Converts bulky inline `data:image/*;base64,...` strings (> 1KB) into a fast,
 * cacheable `/api/media/inline/<hash>.<ext>` URL stored on disk so JSON feed
 * payloads drop by ~95% and images are cached by the browser & Service Worker.
 */
export function externalizeImageUrl(input: string | null | undefined): string | null {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  // Tiny inline SVG/data URIs (< 1KB) are cheaper inline than an HTTP round-trip
  if (trimmed.length < 1024) {
    return trimmed;
  }

  const match = /^data:(image\/(?:jpeg|jpg|png|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/i.exec(trimmed);
  if (!match) {
    return trimmed;
  }

  const mime = match[1].toLowerCase();
  const ext = MIME_TO_EXT[mime] || 'jpg';
  const digest = crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 32);
  const filename = `${digest}.${ext}`;

  if (materializedCache.has(digest)) {
    return `/api/media/inline/${filename}`;
  }

  try {
    ensureDirs();
    const targetPath = path.resolve(INLINE_CACHE_DIR, filename);
    if (!targetPath.startsWith(INLINE_CACHE_DIR + path.sep)) {
      return trimmed;
    }
    if (!fs.existsSync(targetPath)) {
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length > 0 && buf.length <= 8 * 1024 * 1024) {
        fs.writeFileSync(targetPath, buf);
      } else {
        return trimmed;
      }
    }
    if (materializedCache.size > 4000) {
      const firstKey = materializedCache.keys().next().value;
      if (firstKey) materializedCache.delete(firstKey);
    }
    materializedCache.set(digest, filename);
    return `/api/media/inline/${filename}`;
  } catch {
    return trimmed;
  }
}

export function externalizeImagesArray(items: string[] | null | undefined): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((x) => externalizeImageUrl(x))
    .filter((x): x is string => Boolean(x));
}

function resolveLocalImagePath(src: string): { filePath: string; fallbackMime: string } | null {
  const clean = src.trim().split('?')[0];

  if (clean.startsWith('/api/media/inline/')) {
    const filename = clean.slice('/api/media/inline/'.length);
    if (!SAFE_INLINE_FILE_RE.test(filename)) return null;
    const resolved = path.resolve(INLINE_CACHE_DIR, filename);
    if (!resolved.startsWith(INLINE_CACHE_DIR + path.sep) || !fs.existsSync(resolved)) return null;
    const ext = path.extname(filename).slice(1).toLowerCase();
    return { filePath: resolved, fallbackMime: EXT_TO_MIME[ext] || 'image/jpeg' };
  }

  if (clean.startsWith('/api/media/files/')) {
    const filename = clean.slice('/api/media/files/'.length);
    if (!SAFE_UPLOAD_FILE_RE.test(filename)) return null;
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) return null;
    const ext = path.extname(filename).slice(1).toLowerCase();
    return { filePath: resolved, fallbackMime: EXT_TO_MIME[ext] || 'image/jpeg' };
  }

  if (clean.startsWith('/src/assets/images/')) {
    const filename = clean.slice('/src/assets/images/'.length);
    if (!SAFE_ASSET_FILE_RE.test(filename)) return null;
    const resolved = path.resolve(SRC_ASSETS_IMAGES_DIR, filename);
    if (!resolved.startsWith(SRC_ASSETS_IMAGES_DIR + path.sep) || !fs.existsSync(resolved)) return null;
    const ext = path.extname(filename).slice(1).toLowerCase();
    return { filePath: resolved, fallbackMime: EXT_TO_MIME[ext] || 'image/jpeg' };
  }

  return null;
}

function pickBestOutputFormat(acceptHeader: string, requestedFmt?: string): 'avif' | 'webp' | 'jpeg' {
  if (requestedFmt === 'webp' || requestedFmt === 'avif' || requestedFmt === 'jpeg') {
    return requestedFmt;
  }
  const accept = acceptHeader.toLowerCase();
  if (accept.includes('image/webp')) return 'webp';
  if (accept.includes('image/avif')) return 'avif';
  return 'jpeg';
}

export function registerImageOptimizationRoutes(app: express.Express) {
  ensureDirs();

  // Serve materialized inline base64 images cleanly with immutable browser caching
  app.get('/api/media/inline/:filename', async (req, res) => {
    try {
      const filename = String(req.params.filename || '').trim();
      if (!SAFE_INLINE_FILE_RE.test(filename)) {
        res.status(400).json({ error: 'Invalid image identifier.' });
        return;
      }
      const resolved = path.resolve(INLINE_CACHE_DIR, filename);
      if (!resolved.startsWith(INLINE_CACHE_DIR + path.sep) || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'Image not found.' });
        return;
      }

      const etag = `"inline-${filename}"`;
      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      const ext = path.extname(filename).slice(1).toLowerCase();
      res.setHeader('Content-Type', EXT_TO_MIME[ext] || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('ETag', etag);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(resolved).pipe(res);
    } catch {
      res.status(500).json({ error: 'Failed to load image.' });
    }
  });

  // Responsive WebP / AVIF / JPEG thumbnail endpoint (preserves full aspect ratio, never crops faces)
  app.get('/api/media/thumb', async (req, res) => {
    try {
      const rawSrc = typeof req.query.src === 'string' ? req.query.src.trim() : '';
      if (!rawSrc) {
        res.status(400).json({ error: 'Missing src parameter.' });
        return;
      }

      const sourceInfo = resolveLocalImagePath(rawSrc);
      if (!sourceInfo) {
        res.status(404).json({ error: 'Image source not found.' });
        return;
      }

      const allowedWidths = [160, 320, 480, 640, 960];
      const reqW = Number(req.query.w) || 480;
      const width = allowedWidths.reduce((prev, curr) =>
        Math.abs(curr - reqW) < Math.abs(prev - reqW) ? curr : prev
      );
      const reqFmt = typeof req.query.fmt === 'string' ? req.query.fmt.toLowerCase() : undefined;
      const format = pickBestOutputFormat(String(req.headers.accept || ''), reqFmt);
      const quality = width <= 200 ? 74 : 78;

      const stat = await fs.promises.stat(sourceInfo.filePath);
      const cacheKey = crypto
        .createHash('sha1')
        .update(`${rawSrc}|${stat.size}|${stat.mtimeMs}|${width}|${format}`)
        .digest('hex');
      const thumbExt = format === 'jpeg' ? 'jpg' : format;
      const thumbFilename = `${cacheKey}.${thumbExt}`;
      const thumbPath = path.resolve(THUMB_CACHE_DIR, thumbFilename);

      if (!thumbPath.startsWith(THUMB_CACHE_DIR + path.sep)) {
        res.status(403).json({ error: 'Forbidden path.' });
        return;
      }

      const etag = `"thumb-${cacheKey}"`;
      res.setHeader('Vary', 'Accept');
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      if (!fs.existsSync(thumbPath)) {
        let pipeline = sharp(sourceInfo.filePath)
          .rotate()
          .resize({
            width,
            height: Math.round(width * 1.5),
            fit: 'inside',
            withoutEnlargement: true,
          });

        if (format === 'avif') {
          pipeline = pipeline.avif({ quality: Math.max(55, quality - 12), effort: 2 });
        } else if (format === 'webp') {
          pipeline = pipeline.webp({ quality });
        } else {
          pipeline = pipeline.jpeg({ quality, mozjpeg: true });
        }

        const outBuf = await pipeline.toBuffer();
        ensureDirs();
        await fs.promises.writeFile(thumbPath, outBuf);
      }

      res.setHeader(
        'Content-Type',
        format === 'avif' ? 'image/avif' : format === 'webp' ? 'image/webp' : 'image/jpeg'
      );
      fs.createReadStream(thumbPath).pipe(res);
    } catch (err) {
      console.error('Thumbnail generation error:', err);
      res.status(500).json({ error: 'Failed to optimize image.' });
    }
  });
}
