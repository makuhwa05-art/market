export type WhatsAppPostCategory = 'social' | 'singles' | 'property' | 'job' | 'market';

export const WHATSAPP_MESSAGES: Record<WhatsAppPostCategory, string> = {
  social: 'Hi I Saw your Number On Blueyad',
  singles: 'Hi I Saw your Number On Blueyad',
  property: 'Hi I Saw your Property on Blueyad',
  job: 'Hi I Saw your Job on Blueyad',
  market: 'Hi I got Your Number from Blueyad...',
};

export const STANDARD_WHATSAPP_MESSAGE = WHATSAPP_MESSAGES.social;

export const WHATSAPP_CHAT_BUTTON_LABEL = 'CHAT ON WHATSAPP';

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
  const category = detectWhatsAppCategory(typeOrCategory, extraLabel);
  return WHATSAPP_MESSAGES[category];
}

/**
 * Converts Zimbabwean phone numbers into standard international +263 format.
 * Examples:
 * - "0771234567" -> "+263771234567"
 * - "771234567" -> "+263771234567"
 * - "263771234567" -> "+263771234567"
 * - "+263 77 123 4567" -> "+263771234567"
 */
export function normalizeZimbabwePhone(input: string): string {
  const cleaned = input.replace(/[^\d+]/g, '');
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
 * Strips spaces, brackets, dashes, dots, and handles leading "00" prefix.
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

  // Local Zimbabwe format (e.g. 0771234567 or 771234567)
  if ((digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) || /^[78]\d{8}$/.test(digits)) {
    return normalizeZimbabwePhone(digits);
  }

  // International number provided without "+" (e.g. 27821234567, 447700900077, 15551234567)
  if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) {
    return `+${digits}`;
  }

  return normalizeZimbabwePhone(digits);
}

export function isValidWhatsAppPhone(input: string): boolean {
  const normalized = normalizeInternationalPhone(input);
  return /^\+[1-9]\d{7,14}$/.test(normalized);
}

export function formatZimbabwePhoneDisplay(phone: string): string {
  if (!phone) return 'Not set';
  const normalized = normalizeInternationalPhone(phone);
  if (normalized.startsWith('+263') && normalized.length === 13) {
    return `+263 ${normalized.slice(4, 6)} ${normalized.slice(6, 9)} ${normalized.slice(9)}`;
  }
  return normalized || phone;
}

export function buildWhatsAppUrl(phone: string, message: string = STANDARD_WHATSAPP_MESSAGE): string {
  const normalized = normalizeInternationalPhone(phone);
  const digitsOnly = normalized.replace(/^\+/, '');
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}

export function buildSafeWhatsAppUrl(
  phone: string | null | undefined,
  message: string = STANDARD_WHATSAPP_MESSAGE
): string | null {
  if (!phone || !isValidWhatsAppPhone(phone)) return null;
  const normalized = normalizeInternationalPhone(phone);
  const digitsOnly = normalized.replace(/^\+/, '');
  if (!/^[1-9]\d{7,14}$/.test(digitsOnly)) return null;
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}

export function buildCategoryWhatsAppUrl(
  phone: string | null | undefined,
  typeOrCategory?: string | null,
  extraLabel?: string | null
): string | null {
  return buildSafeWhatsAppUrl(phone, getWhatsAppMessageForCategory(typeOrCategory, extraLabel));
}

export function buildDirectWhatsAppUrl(phone: string, message: string = STANDARD_WHATSAPP_MESSAGE): string {
  const normalized = normalizeInternationalPhone(phone);
  const digitsOnly = normalized.replace(/^\+/, '');
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}

export function buildSocialWhatsAppMessage(): string {
  return WHATSAPP_MESSAGES.social;
}

export function buildDatingWhatsAppMessage(
  _targetName?: string,
  _senderName?: string,
  _senderCity?: string
): string {
  return WHATSAPP_MESSAGES.singles;
}

export function buildJobWhatsAppMessage(
  _title?: string,
  _refOrEmployer?: number | string,
  _location?: string
): string {
  return WHATSAPP_MESSAGES.job;
}

export function buildMarketWhatsAppMessage(
  _title?: string,
  _refOrPrice?: number,
  _currency?: string,
  _location?: string
): string {
  return WHATSAPP_MESSAGES.market;
}

export function buildHouseWhatsAppMessage(
  _title?: string,
  _refOrSuburb?: number | string,
  _city?: string,
  _price?: number
): string {
  return WHATSAPP_MESSAGES.property;
}

export function formatTimeAgo(value: string | number | Date): string {
  const timestampMs =
    typeof value === 'number'
      ? value
      : value instanceof Date
        ? value.getTime()
        : new Date(value).getTime();

  if (!Number.isFinite(timestampMs)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestampMs).toLocaleDateString('en-ZW', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatShortDate(value: string | number | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-ZW', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
