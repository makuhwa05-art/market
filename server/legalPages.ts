import { inArray } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { platformSettings } from '../src/db/schema.ts';

export type LegalPageSlug = 'terms' | 'privacy' | 'cookies' | 'guidelines';

export interface LegalPageRecord {
  slug: LegalPageSlug;
  title: string;
  content: string;
  updatedAt: string | null;
}

export interface SupportWhatsappConfig {
  enabled: boolean;
  number: string;
  message: string;
  link: string;
}

export const LEGAL_PAGE_KEYS: Record<LegalPageSlug, { key: string; title: string; defaultContent: string }> = {
  terms: {
    key: 'legal_terms',
    title: 'Terms of Service',
    defaultContent: `Welcome to BLUEYAD. By accessing or using our social network, dating, chat, jobs, housing, or marketplace services, you agree to these Terms of Service.

## 1. Eligibility & Accounts
You must provide accurate information when creating an account. Newly registered accounts remain pending until reviewed and approved by an administrator. You are responsible for keeping your login credentials confidential and for all activity under your account.

## 2. Acceptable Use
You may not post unlawful, fraudulent, defamatory, hateful, or sexually explicit content, impersonate others, harass members, or attempt to bypass platform security, verification, or payment checks.

## 3. Listings, Sponsorships & Payments
All jobs, marketplace listings, housing ads, and sponsored posts must accurately describe genuine opportunities or items. Payments for sponsorships and blue verification badges are processed securely via Paynow or PayPal and activate only after server-side confirmation.

## 4. Verification & Moderation
Account approval and the blue verified badge are separate systems. Administrators may approve, reject, suspend, or remove content or accounts that violate these terms or pose a risk to the community.

## 5. Limitation of Liability
BLUEYAD connects members directly and does not guarantee third-party listings, employment offers, housing arrangements, or personal interactions. Always verify details independently and meet safely.

## 6. Updates to These Terms
We may update these Terms from time to time. Continued use of the platform after changes are published means you accept the updated Terms.`,
  },
  privacy: {
    key: 'legal_privacy',
    title: 'Privacy Policy',
    defaultContent: `BLUEYAD respects your privacy and is committed to protecting the personal information you share with us.

## 1. Information We Collect
We collect information you provide during registration and profile setup—such as your name, email address, phone/WhatsApp number, location, profile photo, listings, posts, and messages. When you apply for ID verification, submitted documents are stored privately for administrator review only.

## 2. How We Use Your Information
We use your information to operate the platform, verify and approve accounts, connect you with relevant listings and people, send important account and security notifications (including reminders to complete your profile), and process Paynow or PayPal payments.

## 3. Privacy Controls & Visibility
Your private contact details, passwords, and ID verification documents are never publicly exposed. Members can control what they share in Singles profiles, block or report accounts, and manage their profile details at any time.

## 4. Sharing & Security
We do not sell your personal information. Data is only shared with trusted infrastructure providers needed to run BLUEYAD (such as hosting, email delivery, and payment gateways) or when required by law.

## 5. Data Retention & Deletion
We retain account records while your account is active and as needed for legal, payment, and safety obligations. You may contact support to request updates or removal of your personal data.

## 6. Contact Us
If you have privacy questions or requests, please reach out to our support team using the WhatsApp Support link or email listed on BLUEYAD.`,
  },
  cookies: {
    key: 'legal_cookies',
    title: 'Cookie Policy',
    defaultContent: `BLUEYAD uses cookies and similar local browser storage to keep the site fast, secure, and convenient.

## 1. Essential Storage
We use browser storage to maintain your active sign-in session, remember your chosen language, preserve interface preferences, and protect forms against unauthorized requests.

## 2. Performance & Caching
Lightweight local caching helps feeds, listings, and profile details load quickly—even on slower mobile connections—and supports offline-friendly app behavior.

## 3. Third-Party Services
When you complete a payment via Paynow or PayPal, or sign in through Google, those providers may set their own cookies under their respective privacy policies.

## 4. Managing Cookies
You can clear or restrict cookies and local storage in your browser settings at any time. Disabling essential storage may sign you out or prevent some features from working properly.`,
  },
  guidelines: {
    key: 'legal_guidelines',
    title: 'Community Guidelines',
    defaultContent: `BLUEYAD is built for genuine connections, trusted opportunities, and respectful conversations. Every member is expected to follow these guidelines.

## 1. Be Authentic
Use your real name and upload a clear profile photo so others know who they are connecting with. Accounts with complete profiles and photos appear higher in feeds and build stronger community trust.

## 2. Respect Everyone
Treat every member with dignity. Harassment, hate speech, threats, unwanted advances, stalking, and discrimination are strictly prohibited.

## 3. Keep Listings Honest
Post only real jobs, legitimate properties, and genuine products with accurate pricing and photos. Scams, advance-fee requests, and misleading ads result in immediate suspension.

## 4. Stay Safe on Singles & Chat
Never send money to strangers you meet online. Meet in public places, tell a friend where you are going, and use the Block or Report tools immediately if someone behaves suspiciously.

## 5. Report Violations
If you see spam, fake profiles, or abusive content, report it to our moderation team. Every report is reviewed by administrators.`,
  },
};

export const LEGAL_SLUGS: LegalPageSlug[] = ['terms', 'privacy', 'cookies', 'guidelines'];

export const SUPPORT_WHATSAPP_KEYS = [
  'support_whatsapp_enabled',
  'support_whatsapp_number',
  'support_whatsapp_message',
  'support_whatsapp_link',
] as const;

export const DEFAULT_SUPPORT_WHATSAPP_MESSAGE =
  'Hello BLUEYAD Support, I need assistance with my account.';

const ALLOWED_WHATSAPP_HOSTS = new Set([
  'wa.me',
  'api.whatsapp.com',
  'chat.whatsapp.com',
  'whatsapp.com',
  'www.whatsapp.com',
  'web.whatsapp.com',
]);

export function sanitizeWhatsappLink(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const candidate = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_WHATSAPP_HOSTS.has(host)) return '';
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

export function sanitizeWhatsappDigits(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^\d]/g, '').slice(0, 16);
}

export function isValidLegalSlug(value: string): value is LegalPageSlug {
  return (LEGAL_SLUGS as string[]).includes(value);
}

export async function getLegalPagesFromDb(): Promise<LegalPageRecord[]> {
  const dbKeys = LEGAL_SLUGS.map((slug) => LEGAL_PAGE_KEYS[slug].key);
  const rows = await db
    .select({
      key: platformSettings.key,
      value: platformSettings.value,
      updatedAt: platformSettings.updatedAt,
    })
    .from(platformSettings)
    .where(inArray(platformSettings.key, dbKeys));

  const rowMap = new Map(rows.map((r) => [r.key, r]));

  return LEGAL_SLUGS.map((slug) => {
    const meta = LEGAL_PAGE_KEYS[slug];
    const row = rowMap.get(meta.key);
    const trimmed = row?.value?.trim();
    return {
      slug,
      title: meta.title,
      content: trimmed ? row!.value : meta.defaultContent,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    };
  });
}

export async function getSupportWhatsappFromDb(): Promise<SupportWhatsappConfig> {
  const rows = await db
    .select({ key: platformSettings.key, value: platformSettings.value })
    .from(platformSettings)
    .where(inArray(platformSettings.key, [...SUPPORT_WHATSAPP_KEYS]));

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const rawEnabled = map.get('support_whatsapp_enabled');
  const rawNumber = map.get('support_whatsapp_number') ?? '';
  const digits = sanitizeWhatsappDigits(rawNumber);
  const rawMessage = map.get('support_whatsapp_message');
  const safeLink = sanitizeWhatsappLink(map.get('support_whatsapp_link') ?? '');

  return {
    enabled: rawEnabled === 'true' && (Boolean(safeLink) || digits.length >= 7),
    number: digits ? rawNumber.trim().slice(0, 24) : '',
    message: rawMessage?.trim() ? rawMessage.trim().slice(0, 400) : DEFAULT_SUPPORT_WHATSAPP_MESSAGE,
    link: safeLink,
  };
}
