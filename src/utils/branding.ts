export function applySiteFavicon(faviconUrl: string | null | undefined): void {
  if (typeof document === 'undefined') return;
  const href = faviconUrl && faviconUrl.trim() ? faviconUrl.trim() : '/api/branding/favicon';

  let mimeType = 'image/png';
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,/.exec(href);
  if (match) {
    mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  } else if (href.endsWith('.svg')) {
    mimeType = 'image/svg+xml';
  } else if (href.endsWith('.webp')) {
    mimeType = 'image/webp';
  } else if (href.endsWith('.jpg') || href.endsWith('.jpeg')) {
    mimeType = 'image/jpeg';
  }

  // Remove any conflicting static icon tags so browsers immediately switch to the saved favicon
  const existing = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]');
  existing.forEach((el, idx) => {
    if (idx > 0) el.remove();
  });

  let primary = existing[0];
  if (!primary) {
    primary = document.createElement('link');
    primary.rel = 'icon';
    document.head.appendChild(primary);
  }
  primary.rel = 'icon';
  if (match || !href.startsWith('/api/branding/favicon')) {
    primary.type = mimeType;
  } else {
    primary.removeAttribute('type');
  }
  // Add cache-buster for endpoint URLs so refreshes reflect updates immediately
  primary.href = href.startsWith('/api/branding/favicon') ? `${href}?v=${Date.now()}` : href;
}

export function validateBrandImageFile(
  file: File,
  options: { maxInputMb: number; label: string }
): string | null {
  const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  if (!allowedTypes.includes(file.type.toLowerCase())) {
    return `${options.label} must be a PNG, JPG, or WebP image.`;
  }
  if (file.size > options.maxInputMb * 1024 * 1024) {
    return `${options.label} must be under ${options.maxInputMb} MB.`;
  }
  return null;
}
