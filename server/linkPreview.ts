import dns from 'node:dns/promises';
import net from 'node:net';
import express from 'express';
import { createRateLimiter } from './security.ts';

export interface LinkPreviewPayload {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  siteName: string;
  isWhatsapp?: boolean;
}

const PREVIEW_CACHE_TTL_MS = 30 * 60 * 1000;
const PREVIEW_CACHE_MAX = 250;
const FETCH_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const MAX_HTML_BYTES = 256 * 1024;

const previewCache = new Map<string, { data: LinkPreviewPayload; expiresAt: number }>();

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&([a-zA-Z]+);/g, (m, name) => HTML_ENTITIES[name.toLowerCase()] ?? m);
}

function cleanMetaText(raw: string | null | undefined, maxLen: number): string {
  if (!raw || typeof raw !== 'string') return '';
  return decodeHtmlEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeExternalUrl(rawInput: string | null | undefined): string | null {
  if (!rawInput || typeof rawInput !== 'string') return null;
  let candidate = rawInput.trim();
  if (!candidate || candidate.length > 2000) return null;

  // Allow bare WhatsApp or www links by prefixing https://
  if (/^(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|whatsapp\.com|www\.)/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null;

  // Restrict to standard web ports to prevent internal port probing
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;

  return parsed.toString();
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIp(address: string): boolean {
  const normalized = address.trim().toLowerCase();
  const ver = net.isIP(normalized);
  if (ver === 4) return isPrivateIpv4(normalized);
  if (ver === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true; // Link-local fe80::/10
    if (/^f[cd][0-9a-f]{2}:/i.test(normalized)) return true; // Unique local fc00::/7
    if (normalized.startsWith('ff')) return true; // Multicast ff00::/8
    return false;
  }
  return true;
}

async function assertPublicHost(parsed: URL): Promise<void> {
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Preview unavailable for private or local addresses.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Preview unavailable for private or local addresses.');
    }
    return;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('Could not resolve website address.');
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Preview unavailable for private or local addresses.');
    }
  }
}

export function isWhatsappHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'wa.me' ||
    h === 'api.whatsapp.com' ||
    h === 'chat.whatsapp.com' ||
    h === 'whatsapp.com' ||
    h.endsWith('.whatsapp.com')
  );
}

function buildWhatsappPreview(parsed: URL): LinkPreviewPayload {
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/^\/+/, '').trim();
  if (host === 'chat.whatsapp.com') {
    return {
      url: parsed.toString(),
      domain: 'chat.whatsapp.com',
      title: 'WhatsApp Group Invite',
      description: 'Tap to open this group invite in WhatsApp.',
      image: null,
      siteName: 'WhatsApp',
      isWhatsapp: true,
    };
  }
  if (path.startsWith('channel/')) {
    return {
      url: parsed.toString(),
      domain: host,
      title: 'WhatsApp Channel',
      description: 'Tap to follow or view this channel on WhatsApp.',
      image: null,
      siteName: 'WhatsApp',
      isWhatsapp: true,
    };
  }
  if (path.startsWith('message/') || path.startsWith('catalog/')) {
    return {
      url: parsed.toString(),
      domain: host,
      title: path.startsWith('catalog/') ? 'WhatsApp Business Catalog' : 'WhatsApp Business Chat',
      description: 'Tap to connect directly on WhatsApp.',
      image: null,
      siteName: 'WhatsApp',
      isWhatsapp: true,
    };
  }
  const phoneFromPath = /^\+?\d{7,15}$/.test(path) ? path.replace(/^\+/, '') : '';
  const phoneFromQuery = (parsed.searchParams.get('phone') || '').replace(/[^\d]/g, '');
  const digits = phoneFromPath || (phoneFromQuery.length >= 7 ? phoneFromQuery : '');
  const textParam = parsed.searchParams.get('text');
  return {
    url: parsed.toString(),
    domain: host,
    title: digits ? `Chat on WhatsApp (+${digits})` : 'WhatsApp Chat Link',
    description: textParam
      ? cleanMetaText(textParam, 180)
      : 'Tap to open a direct WhatsApp conversation.',
    image: null,
    siteName: 'WhatsApp',
    isWhatsapp: true,
  };
}

function getAttr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

function extractMetaFromHtml(html: string, finalUrl: URL): LinkPreviewPayload {
  const headSlice = html.slice(0, 65536);
  const metaTags = headSlice.match(/<meta\b[^>]*>/gi) ?? [];

  const byKey = new Map<string, string>();
  for (const tag of metaTags) {
    const key = (getAttr(tag, 'property') || getAttr(tag, 'name') || '').trim().toLowerCase();
    const content = getAttr(tag, 'content');
    if (key && content && !byKey.has(key)) {
      byKey.set(key, content);
    }
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(headSlice);
  const rawTitle =
    byKey.get('og:title') ||
    byKey.get('twitter:title') ||
    (titleMatch ? titleMatch[1] : '') ||
    finalUrl.hostname;
  const rawDesc =
    byKey.get('og:description') ||
    byKey.get('twitter:description') ||
    byKey.get('description') ||
    '';
  const rawSite = byKey.get('og:site_name') || finalUrl.hostname.replace(/^www\./i, '');
  const rawImg =
    byKey.get('og:image:secure_url') ||
    byKey.get('og:image') ||
    byKey.get('twitter:image:src') ||
    byKey.get('twitter:image') ||
    '';

  let safeImage: string | null = null;
  if (rawImg && rawImg.trim()) {
    try {
      const resolved = new URL(decodeHtmlEntities(rawImg.trim()), finalUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') {
        safeImage = resolved.toString().slice(0, 1000);
      }
    } catch {
      safeImage = null;
    }
  }

  return {
    url: finalUrl.toString(),
    domain: finalUrl.hostname.replace(/^www\./i, ''),
    title: cleanMetaText(rawTitle, 160) || finalUrl.hostname.replace(/^www\./i, ''),
    description: cleanMetaText(rawDesc, 260),
    image: safeImage,
    siteName: cleanMetaText(rawSite, 80) || finalUrl.hostname.replace(/^www\./i, ''),
  };
}

async function readLimitedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          const allowed = value.byteLength - (total - maxBytes);
          if (allowed > 0) chunks.push(value.subarray(0, allowed));
          await reader.cancel().catch(() => {});
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(chunks.reduce((sum, c) => sum + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

export function sanitizeLinkPreviewPayload(raw: unknown): LinkPreviewPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const safeUrl = normalizeExternalUrl(typeof obj.url === 'string' ? obj.url : '');
  if (!safeUrl) return null;

  const parsed = new URL(safeUrl);
  const wa = isWhatsappHost(parsed.hostname);
  if (wa) {
    return buildWhatsappPreview(parsed);
  }

  let safeImage: string | null = null;
  if (typeof obj.image === 'string' && obj.image.trim()) {
    const imgUrl = normalizeExternalUrl(obj.image);
    if (imgUrl) {
      safeImage = imgUrl.slice(0, 1000);
    }
  }

  const domain = parsed.hostname.replace(/^www\./i, '');
  const title = cleanMetaText(typeof obj.title === 'string' ? obj.title : '', 160) || domain;
  const description = cleanMetaText(typeof obj.description === 'string' ? obj.description : '', 260);
  const siteName = cleanMetaText(typeof obj.siteName === 'string' ? obj.siteName : '', 80) || domain;

  return {
    url: safeUrl,
    domain,
    title,
    description,
    image: safeImage,
    siteName,
  };
}

function getCached(url: string): LinkPreviewPayload | null {
  const entry = previewCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    previewCache.delete(url);
    return null;
  }
  return entry.data;
}

function setCached(url: string, data: LinkPreviewPayload): void {
  if (previewCache.size >= PREVIEW_CACHE_MAX) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey) previewCache.delete(oldestKey);
  }
  previewCache.set(url, { data, expiresAt: Date.now() + PREVIEW_CACHE_TTL_MS });
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreviewPayload> {
  const normalized = normalizeExternalUrl(rawUrl);
  if (!normalized) {
    throw new Error('Please provide a valid http or https link.');
  }

  const cached = getCached(normalized);
  if (cached) return cached;

  let currentUrl = new URL(normalized);
  if (isWhatsappHost(currentUrl.hostname)) {
    const waPreview = buildWhatsappPreview(currentUrl);
    setCached(normalized, waPreview);
    return waPreview;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await assertPublicHost(currentUrl);

      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'BLUEYAD-LinkPreview/1.0 (+https://bluesate.com)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.2',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop === MAX_REDIRECTS) {
          throw new Error('Too many redirects while loading link preview.');
        }
        const nextNormalized = normalizeExternalUrl(new URL(loc, currentUrl).toString());
        if (!nextNormalized) {
          throw new Error('Redirect target is not a valid web link.');
        }
        currentUrl = new URL(nextNormalized);
        if (isWhatsappHost(currentUrl.hostname)) {
          const waPreview = buildWhatsappPreview(currentUrl);
          setCached(normalized, waPreview);
          return waPreview;
        }
        continue;
      }

      if (!res.ok) {
        const fallback: LinkPreviewPayload = {
          url: currentUrl.toString(),
          domain: currentUrl.hostname.replace(/^www\./i, ''),
          title: currentUrl.hostname.replace(/^www\./i, ''),
          description: '',
          image: null,
          siteName: currentUrl.hostname.replace(/^www\./i, ''),
        };
        setCached(normalized, fallback);
        return fallback;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        const fallback: LinkPreviewPayload = {
          url: currentUrl.toString(),
          domain: currentUrl.hostname.replace(/^www\./i, ''),
          title: currentUrl.hostname.replace(/^www\./i, ''),
          description: '',
          image: contentType.startsWith('image/') ? currentUrl.toString() : null,
          siteName: currentUrl.hostname.replace(/^www\./i, ''),
        };
        setCached(normalized, fallback);
        return fallback;
      }

      const html = await readLimitedText(res, MAX_HTML_BYTES);
      const preview = extractMetaFromHtml(html, currentUrl);
      setCached(normalized, preview);
      setCached(currentUrl.toString(), preview);
      return preview;
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Link preview timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  throw new Error('Could not generate link preview.');
}

const previewRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'link-preview',
  message: 'Too many link preview requests. Please wait a moment.',
});

export function registerLinkPreviewRoutes(app: express.Express): void {
  app.get('/api/link-preview', previewRateLimiter, async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url query parameter.' });
      return;
    }
    try {
      const preview = await fetchLinkPreview(rawUrl);
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.json({ preview });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not fetch link preview.';
      res.status(400).json({ error: message });
    }
  });
}
