/**
 * Resolves paths safely against Vite's configured BASE_URL (/field/).
 */
export function getBasePath(): string {
  const raw = import.meta.env.BASE_URL || '/field/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function resolveFieldAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '');
  return `${getBasePath()}${clean}`;
}
