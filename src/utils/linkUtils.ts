export interface LinkSegment {
  type: 'text' | 'link';
  value: string;
  href?: string;
  isWhatsapp?: boolean;
}

/**
 * Matches:
 * - Full http(s) URLs (including wa.me, api.whatsapp.com, chat.whatsapp.com, etc.)
 * - Bare WhatsApp links (wa.me/..., api.whatsapp.com/..., chat.whatsapp.com/..., whatsapp.com/channel/...)
 * - Bare www.* web URLs
 */
const URL_TOKEN_REGEX =
  /(?:https?:\/\/[^\s<>()]+|(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|whatsapp\.com\/channel)\/[^\s<>()]*|www\.[^\s<>()]+\.[a-z]{2,}[^\s<>()]*)/gi;

const TRAILING_PUNCT_RE = /[.,;:!?'"\])]$/;

export function isWhatsappUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'wa.me' ||
      h === 'api.whatsapp.com' ||
      h === 'chat.whatsapp.com' ||
      h === 'whatsapp.com' ||
      h.endsWith('.whatsapp.com')
    );
  } catch {
    return false;
  }
}

export function toSafeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const regex = new RegExp(URL_TOKEN_REGEX.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    let raw = match[0];
    while (raw && TRAILING_PUNCT_RE.test(raw)) {
      raw = raw.slice(0, -1);
    }
    const href = toSafeHref(raw);
    if (href && !seen.has(href)) {
      seen.add(href);
      results.push(href);
    }
  }
  return results;
}

export function extractFirstUrl(text: string): string | null {
  const urls = extractUrlsFromText(text);
  return urls.length > 0 ? urls[0] : null;
}

export function parseLinkSegments(text: string): LinkSegment[] {
  if (!text) return [];
  const segments: LinkSegment[] = [];
  const regex = new RegExp(URL_TOKEN_REGEX.source, 'gi');
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const start = match.index;
    let raw = match[0];
    let trailing = '';
    while (raw && TRAILING_PUNCT_RE.test(raw)) {
      trailing = raw[raw.length - 1] + trailing;
      raw = raw.slice(0, -1);
    }

    if (start > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, start) });
    }

    const href = toSafeHref(raw);
    if (href) {
      segments.push({
        type: 'link',
        value: raw,
        href,
        isWhatsapp: isWhatsappUrl(href),
      });
    } else {
      segments.push({ type: 'text', value: raw });
    }

    if (trailing) {
      segments.push({ type: 'text', value: trailing });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

export function buildInstantWhatsappPreview(text: string): {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: null;
  siteName: string;
  isWhatsapp: true;
} | null {
  const firstUrl = extractFirstUrl(text);
  if (!firstUrl || !isWhatsappUrl(firstUrl)) return null;
  try {
    const parsed = new URL(firstUrl);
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
    const phoneFromPath = /^\+?\d{7,15}$/.test(path) ? path.replace(/^\+/, '') : '';
    const phoneFromQuery = (parsed.searchParams.get('phone') || '').replace(/[^\d]/g, '');
    const digits = phoneFromPath || (phoneFromQuery.length >= 7 ? phoneFromQuery : '');
    const textParam = parsed.searchParams.get('text');
    return {
      url: parsed.toString(),
      domain: host,
      title: digits ? `Chat on WhatsApp (+${digits})` : 'WhatsApp Chat Link',
      description: textParam
        ? textParam.trim().slice(0, 180)
        : 'Tap to open a direct WhatsApp conversation.',
      image: null,
      siteName: 'WhatsApp',
      isWhatsapp: true,
    };
  } catch {
    return null;
  }
}
