import { MessageCircle } from 'lucide-react';
import type { SupportWhatsappConfig } from '../types';

const ALLOWED_WHATSAPP_HOSTS = new Set([
  'wa.me',
  'api.whatsapp.com',
  'chat.whatsapp.com',
  'whatsapp.com',
  'www.whatsapp.com',
  'web.whatsapp.com',
]);

export function sanitizeWhatsappLinkUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_WHATSAPP_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildWhatsappSupportUrl(config?: SupportWhatsappConfig | null): string | null {
  if (!config || !config.enabled) return null;
  // Direct WhatsApp link works with no phone number or WhatsApp ID required
  const directLink = sanitizeWhatsappLinkUrl(config.link);
  if (directLink) return directLink;

  const digits = (config.number || '').replace(/[^\d]/g, '');
  if (digits.length < 7) return null;
  const text = (config.message || 'Hello, I need support.').trim();
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function WhatsAppFooterLink({
  config,
  className = '',
}: {
  config?: SupportWhatsappConfig | null;
  className?: string;
}) {
  const url = buildWhatsappSupportUrl(config);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 font-semibold text-[#16A34A] hover:text-[#15803D] transition-colors ${className}`}
    >
      <MessageCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>WhatsApp Support</span>
    </a>
  );
}

export function WhatsAppSupportButton({
  config,
}: {
  config?: SupportWhatsappConfig | null;
}) {
  const url = buildWhatsappSupportUrl(config);
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with support on WhatsApp"
      title="Support via WhatsApp"
      className="fixed right-4 bottom-20 md:bottom-5 z-30 h-11 px-3.5 rounded-full bg-[#25D366] hover:bg-[#1FB857] text-white shadow-lg flex items-center gap-2 text-xs font-bold transition-transform hover:scale-[1.03] active:scale-[0.98]"
    >
      <MessageCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">Support</span>
    </a>
  );
}
