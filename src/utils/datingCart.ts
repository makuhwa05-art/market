export interface DatingPackageLike {
  id: number;
  slug: string;
  name: string;
  priceUsd: number;
  minSelections: number;
  maxSelections: number | null;
  durationDays: number | null;
  isUnlimited: boolean;
  description: string;
  isActive?: boolean;
}

export function sanitizeSelectedProfileIds(raw: unknown, maxItems = 50): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

export function canPackageCoverCount(pkg: DatingPackageLike, selectedCount: number): boolean {
  if (selectedCount <= 0) return true;
  if (pkg.isUnlimited || pkg.maxSelections === null) return true;
  return selectedCount <= pkg.maxSelections;
}

export function matchDatingPackageForCount<T extends DatingPackageLike>(
  packages: T[],
  selectedCount: number
): T | null {
  const active = packages.filter((p) => p.isActive !== false);
  if (active.length === 0) return null;

  const sortedByPrice = [...active].sort((a, b) => {
    if (a.priceUsd !== b.priceUsd) return a.priceUsd - b.priceUsd;
    const aMax =
      a.isUnlimited || a.maxSelections === null ? Number.MAX_SAFE_INTEGER : a.maxSelections;
    const bMax =
      b.isUnlimited || b.maxSelections === null ? Number.MAX_SAFE_INTEGER : b.maxSelections;
    return aMax - bMax;
  });

  if (selectedCount <= 0) {
    return sortedByPrice[0] ?? null;
  }

  // 1. Exact range match on capped packages (cheapest first)
  const exactMatch = sortedByPrice.find(
    (p) =>
      !p.isUnlimited &&
      selectedCount >= (p.minSelections ?? 1) &&
      (p.maxSelections === null || selectedCount <= p.maxSelections)
  );
  if (exactMatch) return exactMatch;

  // 2. Smallest capped package that fits all selected profiles
  const capacityMatch = sortedByPrice.find(
    (p) => !p.isUnlimited && p.maxSelections !== null && selectedCount <= p.maxSelections
  );
  if (capacityMatch) return capacityMatch;

  // 3. Fall back to cheapest unlimited package
  const unlimitedMatch = sortedByPrice.find((p) => p.isUnlimited || p.maxSelections === null);
  return unlimitedMatch ?? sortedByPrice[sortedByPrice.length - 1] ?? null;
}

export function formatPackageCapacityLabel(pkg: DatingPackageLike): string {
  if (pkg.isUnlimited || pkg.maxSelections === null) {
    return pkg.durationDays ? `Unlimited · ${pkg.durationDays} days` : 'Unlimited';
  }
  if (pkg.minSelections && pkg.minSelections > 1) {
    return `${pkg.minSelections}–${pkg.maxSelections} singles`;
  }
  return `Up to ${pkg.maxSelections} ${pkg.maxSelections === 1 ? 'single' : 'singles'}`;
}
