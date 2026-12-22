/**
 * Formats a member's visible display name strictly as "FirstName Surname".
 * Strips email domains, leading "@", trailing commas/ages, or extra username fragments.
 */
export function formatDisplayName(rawName: string | null | undefined, fallback = 'Member'): string {
  if (!rawName || typeof rawName !== 'string') return fallback;
  let cleaned = rawName.trim();
  if (!cleaned) return fallback;

  // Strip email domain if an email accidentally slipped in as display name
  if (cleaned.includes('@') && !cleaned.startsWith('@')) {
    cleaned = cleaned.split('@')[0] ?? cleaned;
  }
  // Remove leading "@" handle prefix
  cleaned = cleaned.replace(/^@+/, '');
  // Remove trailing age/suffix like ", 28" or " · 28 yrs"
  cleaned = cleaned.replace(/[,·|].*$/, '').trim();
  // Replace dots/underscores used in email-style usernames with spaces
  if (!/\s/.test(cleaned) && /[._-]/.test(cleaned)) {
    cleaned = cleaned.replace(/[._-]+/g, ' ');
  }

  const parts = cleaned
    .split(/\s+/)
    .map((p) => p.replace(/[^A-Za-zÀ-ÿ'-]/g, ''))
    .filter(Boolean);

  if (parts.length === 0) return fallback;

  const firstTwo = parts.length >= 2 ? [parts[0], parts[parts.length - 1]] : [parts[0]];

  return firstTwo
    .map((word) => {
      // Preserve intentional mixed case (e.g. McDonald), capitalize all-lowercase (e.g. francis -> Francis)
      if (word === word.toLowerCase() || word === word.toUpperCase()) {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      }
      return word;
    })
    .join(' ');
}

/**
 * Generates a clean URL-safe username slug for profile links (e.g. "francis.mugebe").
 * Usernames belong on profile links, never cluttering visible display names.
 */
export function buildProfileUsername(rawName: string | null | undefined, userId?: number | null): string {
  const display = formatDisplayName(rawName, 'member');
  const slug = display
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '.');
  if (slug && userId && Number.isFinite(userId)) {
    return `${slug}.${userId}`;
  }
  return slug || (userId ? `member.${userId}` : 'member');
}

/**
 * Returns the canonical shareable path for a user's public profile link.
 */
export function buildProfilePath(rawName: string | null | undefined, userId: number): string {
  return `/@${buildProfileUsername(rawName, userId)}`;
}

/**
 * Extracts a numeric user ID from a `/@slug.<id>` or `/profile/<id>` URL path if present.
 */
export function parseProfileUserIdFromPath(pathname: string): number | null {
  const trimmed = pathname.trim();
  const handleMatch = trimmed.match(/^\/@[^/]*\.(\d+)\/?$/);
  if (handleMatch) {
    const id = Number(handleMatch[1]);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  const pathMatch = trimmed.match(/^\/profile\/(\d+)\/?$/i);
  if (pathMatch) {
    const id = Number(pathMatch[1]);
    return Number.isInteger(id) && id > 0 ? id : null;
  }
  return null;
}

/**
 * Extracts 1-2 uppercase initials from a formatted display name.
 */
export function getDisplayInitials(rawName: string | null | undefined): string {
  const formatted = formatDisplayName(rawName, 'B');
  return formatted
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}
