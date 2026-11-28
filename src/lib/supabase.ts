import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { isValidSupabaseConfig, resolveSupabaseConfig } from '../config';

let client: SupabaseClient | null = null;
let activeKeySignature = '';

const signedUrlCache = new Map<string, { url: string | null; expiresAt: number }>();

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = resolveSupabaseConfig();
  if (!cfg || !isValidSupabaseConfig(cfg.url, cfg.anonKey)) {
    client = null;
    activeKeySignature = '';
    return null;
  }
  const sig = `${cfg.url}::${cfg.anonKey}`;
  if (!client || activeKeySignature !== sig) {
    try {
      client = createClient(cfg.url, cfg.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      });
      activeKeySignature = sig;
      signedUrlCache.clear();
    } catch {
      client = null;
      activeKeySignature = '';
      return null;
    }
  }
  return client;
}

export function resetSupabaseClient(): void {
  client = null;
  activeKeySignature = '';
  signedUrlCache.clear();
}

export function normalizeStoragePath(
  bucket: 'batch-photos' | 'delivery-photos',
  storagePath: string | null | undefined
): string {
  if (!storagePath) return '';
  const trimmed = storagePath.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  let normalized = trimmed.replace(/^\/+/, '');
  const bucketPrefix = `${bucket}/`;
  if (normalized.startsWith(bucketPrefix)) {
    normalized = normalized.slice(bucketPrefix.length).replace(/^\/+/, '');
  }
  return normalized;
}

export function getCachedSignedStorageUrl(
  bucket: 'batch-photos' | 'delivery-photos',
  storagePath: string | null | undefined
): string | null {
  const normalized = normalizeStoragePath(bucket, storagePath);
  if (!normalized) return null;
  if (/^https?:\/\//i.test(normalized)) return normalized;

  const cacheKey = `${bucket}/${normalized}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.url && cached.expiresAt > Date.now() + 60_000) {
    return cached.url;
  }
  return null;
}

export function invalidateSignedStorageUrl(
  bucket: 'batch-photos' | 'delivery-photos',
  storagePath: string | null | undefined
): void {
  const normalized = normalizeStoragePath(bucket, storagePath);
  if (!normalized || /^https?:\/\//i.test(normalized)) return;
  signedUrlCache.delete(`${bucket}/${normalized}`);
}

export async function getSignedStorageUrl(
  bucket: 'batch-photos' | 'delivery-photos',
  storagePath: string | null | undefined,
  options?: { forceRefresh?: boolean }
): Promise<string | null> {
  const normalized = normalizeStoragePath(bucket, storagePath);
  if (!normalized) return null;
  if (/^https?:\/\//i.test(normalized)) return normalized;

  const sb = getSupabaseClient();
  if (!sb) return null;

  const cacheKey = `${bucket}/${normalized}`;
  if (options?.forceRefresh) {
    signedUrlCache.delete(cacheKey);
  } else {
    const cached = signedUrlCache.get(cacheKey);
    if (cached && cached.url && cached.expiresAt > Date.now() + 60_000) {
      return cached.url;
    }
  }

  try {
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(normalized, 3600);
    if (error || !data?.signedUrl) {
      signedUrlCache.delete(cacheKey);
      return null;
    }
    signedUrlCache.set(cacheKey, {
      url: data.signedUrl,
      expiresAt: Date.now() + 50 * 60_000,
    });
    return data.signedUrl;
  } catch {
    signedUrlCache.delete(cacheKey);
    return null;
  }
}

export async function callEdgeFunction<T = unknown>(
  functionName: 'draft-guide' | 'farmer-decision' | 'support-chat' | 'recommend',
  body?: Record<string, unknown>
): Promise<{ data: T | null; error: string | null; unreachable?: boolean }> {
  const sb = getSupabaseClient();
  const cfg = resolveSupabaseConfig();
  if (!sb || !cfg) {
    return { data: null, error: 'not_signed_in' };
  }

  try {
    const { data: sessionData } = await sb.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) {
      return { data: null, error: 'not_signed_in' };
    }

    const res = await fetch(`${cfg.url.replace(/\/$/, '')}/functions/v1/${functionName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: cfg.anonKey,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    const json = (await res.json().catch(() => null)) as T | { ok?: boolean; code?: string; error?: string; message?: string } | null;
    if (!res.ok) {
      const isStructuredEdgeResponse = Boolean(
        json && typeof json === 'object' && ('ok' in json || 'message' in json)
      );
      if (res.status === 404 || ((res.status === 502 || res.status === 503) && !isStructuredEdgeResponse)) {
        return { data: null, error: 'edge_function_unavailable', unreachable: true };
      }
      const errMsg =
        json && typeof json === 'object' && 'message' in json && json.message
          ? String(json.message)
          : json && typeof json === 'object' && 'error' in json && json.error
          ? String(json.error)
          : `Request failed (status ${res.status})`;
      return { data: json as T | null, error: errMsg };
    }

    return { data: json as T, error: null };
  } catch {
    return { data: null, error: 'network_error', unreachable: true };
  }
}
