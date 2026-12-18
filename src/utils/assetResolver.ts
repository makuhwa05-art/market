const ASSET_MODULES = import.meta.glob('../assets/images/*', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

const ASSET_BY_PATH: Record<string, string> = {};
for (const [relativePath, resolvedUrl] of Object.entries(ASSET_MODULES)) {
  // relativePath looks like "../assets/images/foo.jpg"
  const filename = relativePath.split('/').pop();
  if (filename) {
    ASSET_BY_PATH[`/src/assets/images/${filename}`] = resolvedUrl;
  }
}

export function resolveAssetUrl(src?: string | null): string | undefined {
  if (!src) return undefined;
  return ASSET_BY_PATH[src] ?? src;
}

/**
 * Returns an optimized WebP/AVIF thumbnail URL via `/api/media/thumb` for
 * server-backed or bundled images, while keeping `data:`, `blob:`, and external
 * URLs untouched. Full-resolution viewers (`MediaViewerModal`) continue using `resolveAssetUrl`.
 */
export function resolveThumbUrl(
  src?: string | null,
  width: 160 | 320 | 480 | 640 | 960 = 480
): string | undefined {
  if (!src) return undefined;
  const trimmed = src.trim();
  if (
    trimmed.startsWith('/api/media/inline/') ||
    trimmed.startsWith('/api/media/files/') ||
    trimmed.startsWith('/src/assets/images/')
  ) {
    return `/api/media/thumb?src=${encodeURIComponent(trimmed)}&w=${width}`;
  }
  return resolveAssetUrl(trimmed);
}
