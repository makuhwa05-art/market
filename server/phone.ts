export function normalizeZimbabwePhone(input: string): string {
  const cleaned = String(input || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';

  let digits = cleaned.replace(/^\+/, '');
  if (digits.startsWith('00263')) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('263')) {
    const rest = digits.slice(3);
    if (rest.startsWith('0')) {
      digits = '263' + rest.slice(1);
    }
  } else if (digits.startsWith('0') && digits.length >= 9) {
    digits = '263' + digits.slice(1);
  } else if (/^[78]\d{8}$/.test(digits)) {
    digits = '263' + digits;
  } else if (/^[1-9]\d{6,9}$/.test(digits) && !digits.startsWith('263')) {
    digits = '263' + digits;
  }

  return digits ? `+${digits}` : '';
}

export function isValidZimbabwePhone(input: string): boolean {
  const normalized = normalizeZimbabwePhone(input);
  return /^\+263\d{8,10}$/.test(normalized);
}

/**
 * Normalizes Zimbabwe (+263) and international WhatsApp/phone numbers.
 * Strips spaces, brackets, dashes, dots. Handles leading "00" international prefix.
 */
export function normalizeInternationalPhone(input: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const hasPlus = raw.startsWith('+');
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  if (hasPlus) {
    if (digits.startsWith('2630') && digits.length >= 12) {
      digits = '263' + digits.slice(4);
    }
    return `+${digits}`;
  }

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
    if (digits.startsWith('2630') && digits.length >= 12) {
      digits = '263' + digits.slice(4);
    }
    return digits ? `+${digits}` : '';
  }

  if (digits.startsWith('263')) {
    const rest = digits.slice(3);
    if (rest.startsWith('0')) {
      digits = '263' + rest.slice(1);
    }
    return `+${digits}`;
  }

  // Local Zimbabwe mobile/landline (e.g. 0771234567 or 771234567)
  if ((digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) || /^[78]\d{8}$/.test(digits)) {
    return normalizeZimbabwePhone(digits);
  }

  // Already includes another country code (e.g. 27821234567, 447700900077, 15551234567)
  if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) {
    return `+${digits}`;
  }

  return normalizeZimbabwePhone(digits);
}

export function isValidInternationalPhone(input: string): boolean {
  const normalized = normalizeInternationalPhone(input);
  return /^\+[1-9]\d{7,14}$/.test(normalized);
}

export type WhatsAppPostCategory = 'social' | 'singles' | 'property' | 'job' | 'market';

export const WHATSAPP_MESSAGES: Record<WhatsAppPostCategory, string> = {
  social: 'Hi I Saw your Number On Blueyad',
  singles: 'Hi I Saw your Number On Blueyad',
  property: 'Hi I Saw your Property on Blueyad',
  job: 'Hi I Saw your Job on Blueyad',
  market: 'Hi I got Your Number from Blueyad...',
};

export function detectWhatsAppCategory(
  typeOrCategory?: string | null,
  extraLabel?: string | null
): WhatsAppPostCategory {
  const primary = String(typeOrCategory || '').trim().toLowerCase();
  if (primary === 'house' || primary === 'property' || primary === 'properties') return 'property';
  if (primary === 'job' || primary === 'jobs') return 'job';
  if (primary === 'single' || primary === 'singles' || primary === 'dating') return 'singles';
  if (primary === 'market' || primary === 'marketplace') return 'market';

  const combined = `${primary} ${String(extraLabel || '').trim().toLowerCase()}`.trim();
  if (!combined) return 'social';

  if (/\b(property|properties|house|houses|room|rooms|land|rent|rental|sale|flat|apartment|cottage|commercial|stand|stands)\b|real\s*estate/i.test(combined)) {
    return 'property';
  }
  if (/\b(job|jobs|vacancy|vacancies|recruit|recruitment|career|careers|hiring|employment)\b/i.test(combined)) {
    return 'job';
  }
  if (/\b(single|singles|dating|relationship|match|matches)\b/i.test(combined)) {
    return 'singles';
  }
  if (/\b(market|marketplace|product|products|service|services|advert|adverts|shop|store|buy|sell|vehicle|vehicles|phone|phones|electronic|electronics|fashion|furniture|farm|solar)\b/i.test(combined)) {
    return 'market';
  }

  return 'social';
}

export function getWhatsAppMessageForCategory(
  typeOrCategory?: string | null,
  extraLabel?: string | null
): string {
  return WHATSAPP_MESSAGES[detectWhatsAppCategory(typeOrCategory, extraLabel)];
}

export function buildCategoryWhatsAppUrl(
  phone: string | null | undefined,
  typeOrCategory?: string | null,
  extraLabel?: string | null
): string | null {
  if (!phone) return null;
  const normalized = normalizeInternationalPhone(phone);
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) return null;
  const digitsOnly = normalized.replace(/^\+/, '');
  const message = getWhatsAppMessageForCategory(typeOrCategory, extraLabel);
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}

import { hasValidImageMagicBytes } from './security.ts';

export function sanitizeImageValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Allow compressed JPEG/PNG/WebP data URLs up to ~750KB with verified binary magic bytes
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    if (trimmed.length > 900_000) return null;
    if (!hasValidImageMagicBytes(trimmed)) return null;
    return trimmed;
  }

  // Allow bundled static local asset paths
  if (/^\/src\/assets\/images\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/.test(trimmed)) {
    return trimmed;
  }

  // Allow server-stored uploaded image paths
  if (/^\/api\/media\/files\/[a-f0-9-]{16,64}\.(jpg|jpeg|png|webp)$/i.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function sanitizeBrandAsset(value: unknown, maxChars = 350_000): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    if (trimmed.length > maxChars) return null;
    if (!hasValidImageMagicBytes(trimmed)) return null;
    return trimmed;
  }
  if (/^\/src\/assets\/images\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function sanitizePhotosArray(input: unknown, maxCount = 4): string[] {
  if (!Array.isArray(input)) return [];
  const valid: string[] = [];
  for (const item of input) {
    const clean = sanitizeImageValue(item);
    if (clean) {
      valid.push(clean);
    }
    if (valid.length >= maxCount) break;
  }
  return valid;
}
