import { isRecord } from './model.ts';

export async function assetsPrepared(path: string) {
  // Pages may return index.html with 200 for a missing static asset.
  try {
    const response = await fetch(path, { signal: AbortSignal.timeout(5000) });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.includes('application/json')
    )
      return false;
    const manifest: unknown = await response.json();
    return isRecord(manifest) && Array.isArray(manifest.parts) && manifest.parts.length > 0;
  } catch {
    return false;
  }
}
