import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Database,
  Info,
  Maximize2,
  Package,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  buildDemoSetupSql,
  getDemoProfileByEmail,
  getSharedDemoPassword,
  getSupabaseDashboardSqlUrl,
  resolveSupabaseConfig,
} from '../config';
import { useAuth } from '../context/AuthContext';
import {
  formatDate,
  formatINR,
  formatProduceUnit,
  friendlyErrorMessage,
  isSupabaseSetupNeededError,
  ORDER_STATUS_MEANING,
} from '../lib/formatters';
import {
  getCachedSignedStorageUrl,
  getSignedStorageUrl,
  invalidateSignedStorageUrl,
} from '../lib/supabase';
import { getValidBatchPhotos } from '../lib/supabaseQueries';
import { resolveGuideContent } from '../lib/guideContent';
import { getOrganicProduceImage, getStoreLookProduceImage } from '../lib/produceImages';
import {
  BatchPhoto,
  ExpectationGuide,
  Farm,
  GuideStatus,
  OrderStatus,
  ProduceCategory,
  ProduceUnit as ProduceUnitType,
  RefundStatus,
  SupermarketStandard,
} from '../types/database';
import { Link, useNavigate } from 'react-router-dom';

export function Money({ amount, className = '' }: { amount: number | null | undefined; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{formatINR(amount)}</span>;
}

export function ProduceUnit({
  price,
  unit,
  className = '',
}: {
  price: number;
  unit: ProduceUnitType | string;
  className?: string;
}) {
  return <span className={`tabular-nums ${className}`}>{formatProduceUnit(price, unit)}</span>;
}

export function StatusChip({
  kind,
  status,
  labelOverride,
}: {
  kind: 'guide' | 'farm' | 'order' | 'refund' | 'batch';
  status: string;
  labelOverride?: string;
}) {
  if (kind === 'guide') {
    const s = String(status ?? '').trim().toLowerCase() as GuideStatus;
    if (s === 'approved' || s === 'published') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{labelOverride ?? (s === 'published' ? 'Published' : 'Guide approved')}</span>
        </span>
      );
    }
    if (s === 'pending_review') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>{labelOverride ?? 'Pending review'}</span>
        </span>
      );
    }
    if (s === 'draft') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>{labelOverride ?? 'Draft'}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#a89074] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
        <span>{labelOverride ?? 'Superseded'}</span>
      </span>
    );
  }

  if (kind === 'farm') {
    if (status === 'verified') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Verified</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        <span>Verification pending</span>
      </span>
    );
  }

  if (kind === 'refund') {
    const r = status as RefundStatus;
    if (r === 'none') return null;
    if (r === 'requested') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Refund requested</span>
        </span>
      );
    }
    if (r === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Refund approved</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#a89074] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>Refund declined</span>
      </span>
    );
  }

  if (kind === 'batch') {
    if (status === 'active') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Active</span>
        </span>
      );
    }
    if (status === 'needs_attention') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#a8431f] text-xs font-semibold whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Needs you</span>
        </span>
      );
    }
    if (status === 'draft') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Draft</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#a89074] text-[#3d1a06] text-xs font-medium whitespace-nowrap">
        <span>{status === 'sold_out' ? 'Sold out' : 'Closed'}</span>
      </span>
    );
  }

  // Order status
  const o = status as OrderStatus;
  const label = ORDER_STATUS_MEANING[o] ?? o;
  if (o === 'delivered') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-medium whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (o === 'out_for_delivery') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#dbe9ee] text-[#1e341d] text-xs font-medium whitespace-nowrap">
        <Truck className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (o === 'rejected' || o === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f6dcc8] text-[#a8431f] text-xs font-medium whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f7e7d0] border border-[#a89074]/50 text-[#3d1a06] text-xs font-medium whitespace-nowrap">
      <Package className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function PlaceholderImage({
  produceName,
  category,
  subtitle,
  variant = 'batch',
  className = 'h-48',
}: {
  produceName: string;
  category?: ProduceCategory | string;
  subtitle?: string;
  illustrative?: boolean;
  variant?: 'batch' | 'store';
  className?: string;
}) {
  const bgMap: Record<string, string> = {
    'Leafy Green': 'bg-[#e3ecd9]',
    'Fruit Vegetable': 'bg-[#f6dcc8]',
    'Root Vegetable': 'bg-[#f7e7d0]',
    Vegetable: 'bg-[#dbe9ee]',
    Herb: 'bg-[#dbe9ee]',
  };
  const bgClass = (category && bgMap[category]) || 'bg-[#f7e7d0]';
  const imageSrc =
    variant === 'store'
      ? getStoreLookProduceImage(produceName)
      : getOrganicProduceImage(produceName);

  return (
    <div
      className={`relative rounded-xl border border-[#a89074]/40 ${bgClass} overflow-hidden ${className}`}
    >
      <img
        src={imageSrc}
        alt={subtitle ? `${produceName} — ${subtitle}` : `${variant === 'store' ? 'Store look' : 'Organic'} ${produceName}`}
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    </div>
  );
}

function BatchPhotoFallback({
  message = 'Batch photo unavailable',
  canRetry = false,
  onRetry,
  className = '',
}: {
  message?: string;
  canRetry?: boolean;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      className={`relative rounded-xl border border-[#a89074]/40 bg-[#f7e7d0] flex flex-col items-center justify-center gap-1.5 p-3 text-center text-[#3d1a06]/80 ${className}`}
    >
      <CameraOff className="w-5 h-5 text-[#a89074]" aria-hidden="true" />
      <span className="text-xs font-medium leading-tight">{message}</span>
      {canRetry && onRetry && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRetry();
          }}
          className="mt-0.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#fcf6ec] border border-[#a89074]/60 text-[11px] font-semibold text-[#1e341d] hover:bg-[#e3ecd9] cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

export function BatchPhotoView({
  photo,
  produceName,
  className = 'aspect-[4/3] w-full',
}: {
  photo?: BatchPhoto | null;
  produceName: string;
  category?: ProduceCategory | string;
  illustrative?: boolean;
  className?: string;
}) {
  const storagePath = photo?.storage_path?.trim() || '';
  const [url, setUrl] = useState<string | null>(() =>
    storagePath ? getCachedSignedStorageUrl('batch-photos', storagePath) : null
  );
  const [resolving, setResolving] = useState<boolean>(() =>
    Boolean(storagePath && !getCachedSignedStorageUrl('batch-photos', storagePath))
  );
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);

  const loadSignedUrl = useCallback(
    async (forceRefresh = false) => {
      if (!storagePath) {
        setUrl(null);
        setResolving(false);
        setFailed(false);
        return;
      }
      if (!forceRefresh) {
        const cached = getCachedSignedStorageUrl('batch-photos', storagePath);
        if (cached) {
          setUrl(cached);
          setResolving(false);
          setFailed(false);
          return;
        }
      }
      setResolving(true);
      setFailed(false);
      const signed = await getSignedStorageUrl('batch-photos', storagePath, {
        forceRefresh,
      });
      setUrl(signed);
      setResolving(false);
      if (!signed) {
        setFailed(true);
      }
    },
    [storagePath]
  );

  useEffect(() => {
    let active = true;
    setFailed(false);
    setRetried(false);

    if (!storagePath) {
      setUrl(null);
      setResolving(false);
      return;
    }

    const cached = getCachedSignedStorageUrl('batch-photos', storagePath);
    if (cached) {
      setUrl(cached);
      setResolving(false);
      return;
    }

    setUrl(null);
    setResolving(true);
    getSignedStorageUrl('batch-photos', storagePath).then((signed) => {
      if (!active) return;
      setUrl(signed);
      setResolving(false);
      if (!signed) setFailed(true);
    });

    return () => {
      active = false;
    };
  }, [storagePath]);

  const handleImgError = async () => {
    if (!retried && storagePath) {
      setRetried(true);
      invalidateSignedStorageUrl('batch-photos', storagePath);
      await loadSignedUrl(true);
      return;
    }
    setFailed(true);
  };

  if (!storagePath) {
    return (
      <BatchPhotoFallback
        message="No batch photo uploaded"
        className={className}
      />
    );
  }

  if (resolving && !url) {
    return (
      <div
        aria-label={`Loading ${produceName} batch photograph`}
        className={`relative rounded-xl border border-[#a89074]/40 overflow-hidden bg-[#f7e7d0] animate-pulse flex items-center justify-center ${className}`}
      >
        <span className="text-[11px] font-medium text-[#3d1a06]/60">Loading photo...</span>
      </div>
    );
  }

  if (!url || failed) {
    return (
      <BatchPhotoFallback
        message="Batch photo unavailable"
        canRetry={Boolean(storagePath)}
        onRetry={() => {
          setRetried(false);
          void loadSignedUrl(true);
        }}
        className={className}
      />
    );
  }

  return (
    <div className={`relative rounded-xl border border-[#a89074]/40 overflow-hidden bg-[#f7e7d0] ${className}`}>
      <img
        src={url}
        alt={photo?.caption || `${produceName} farmer-uploaded batch photo`}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
        onError={() => {
          void handleImgError();
        }}
      />
    </div>
  );
}

export function BatchPhotoGallery({
  photos,
  produceName,
}: {
  photos?: BatchPhoto[] | null;
  produceName: string;
  category?: ProduceCategory | string;
  illustrative?: boolean;
}) {
  const sortedPhotos = useMemo(() => getValidBatchPhotos(photos), [photos]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string | null>>(() => {
    const initial: Record<string, string | null> = {};
    for (const p of getValidBatchPhotos(photos)) {
      const cached = getCachedSignedStorageUrl('batch-photos', p.storage_path);
      if (cached) initial[p.id] = cached;
    }
    return initial;
  });
  const [resolving, setResolving] = useState<boolean>(false);
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [retriedIds, setRetriedIds] = useState<Record<string, boolean>>({});
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    if (sortedPhotos.length === 0) {
      setSignedUrls({});
      setResolving(false);
      return;
    }

    setFailedIds({});
    setRetriedIds({});
    const warm: Record<string, string | null> = {};
    let needsFetch = false;
    for (const p of sortedPhotos) {
      const cached = getCachedSignedStorageUrl('batch-photos', p.storage_path);
      warm[p.id] = cached;
      if (!cached) needsFetch = true;
    }
    setSignedUrls(warm);

    if (!needsFetch) {
      setResolving(false);
      return;
    }

    setResolving(true);
    Promise.all(
      sortedPhotos.map(async (p) => {
        const cached = warm[p.id];
        if (cached) return [p.id, cached] as const;
        const signed = await getSignedStorageUrl('batch-photos', p.storage_path);
        return [p.id, signed] as const;
      })
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, string | null> = {};
      const nextFailed: Record<string, boolean> = {};
      for (const [id, url] of entries) {
        next[id] = url;
        if (!url) nextFailed[id] = true;
      }
      setSignedUrls(next);
      setFailedIds(nextFailed);
      setResolving(false);
    });

    return () => {
      active = false;
    };
  }, [sortedPhotos]);

  const retryPhoto = useCallback(async (photo: BatchPhoto) => {
    setFailedIds((prev) => ({ ...prev, [photo.id]: false }));
    invalidateSignedStorageUrl('batch-photos', photo.storage_path);
    const refreshed = await getSignedStorageUrl('batch-photos', photo.storage_path, {
      forceRefresh: true,
    });
    if (refreshed) {
      setSignedUrls((prev) => ({ ...prev, [photo.id]: refreshed }));
    } else {
      setFailedIds((prev) => ({ ...prev, [photo.id]: true }));
    }
  }, []);

  const handleImageError = useCallback(
    async (photo: BatchPhoto) => {
      if (!retriedIds[photo.id]) {
        setRetriedIds((prev) => ({ ...prev, [photo.id]: true }));
        await retryPhoto(photo);
        return;
      }
      setFailedIds((prev) => ({ ...prev, [photo.id]: true }));
    },
    [retriedIds, retryPhoto]
  );

  useEffect(() => {
    if (previewIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewIdx(null);
      } else if (e.key === 'ArrowRight' && sortedPhotos.length > 1) {
        setPreviewIdx((cur) => (cur === null ? null : (cur + 1) % sortedPhotos.length));
      } else if (e.key === 'ArrowLeft' && sortedPhotos.length > 1) {
        setPreviewIdx((cur) =>
          cur === null ? null : (cur - 1 + sortedPhotos.length) % sortedPhotos.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewIdx, sortedPhotos.length]);

  if (sortedPhotos.length === 0) {
    return (
      <div className="rounded-xl border border-[#a89074]/40 bg-[#fcf6ec] p-4 text-sm text-[#3d1a06]/80">
        No batch photographs uploaded yet.
      </div>
    );
  }

  const activePhoto = previewIdx !== null ? sortedPhotos[previewIdx] ?? null : null;
  const activeUrl =
    activePhoto && !failedIds[activePhoto.id] ? signedUrls[activePhoto.id] ?? null : null;

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {sortedPhotos.map((p, idx) => {
          const url = !failedIds[p.id] ? signedUrls[p.id] ?? null : null;
          const isFailed = Boolean(failedIds[p.id]);
          const label = p.caption || `${produceName} photo ${idx + 1}`;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setPreviewIdx(idx)}
              aria-label={`Open larger preview of ${label}`}
              className="group relative aspect-[4/3] w-full rounded-xl border border-[#a89074]/40 overflow-hidden bg-[#f7e7d0] text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1e341d]"
            >
              {url ? (
                <img
                  src={url}
                  alt={label}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                  onError={() => {
                    void handleImageError(p);
                  }}
                />
              ) : resolving && !isFailed ? (
                <div className="w-full h-full animate-pulse flex items-center justify-center text-xs text-[#3d1a06]/65">
                  Loading photo...
                </div>
              ) : (
                <BatchPhotoFallback
                  message="Batch photo unavailable"
                  canRetry
                  onRetry={() => {
                    void retryPhoto(p);
                  }}
                  className="w-full h-full rounded-none border-0"
                />
              )}

              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1e341d]/80 text-[#fcf6ec] text-[11px] font-medium opacity-90 group-hover:opacity-100">
                <Maximize2 className="w-3 h-3" />
                <span>Preview</span>
              </span>
              {p.is_primary && (
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#fcf6ec]/90 border border-[#a89074]/40 text-[#1e341d] text-[11px] font-semibold">
                  Primary
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activePhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${produceName} photograph preview`}
          onClick={() => setPreviewIdx(null)}
          className="fixed inset-0 z-50 bg-[#1e341d]/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full rounded-2xl bg-[#fcf6ec] border border-[#a89074] p-4 sm:p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-[#1e341d]">
                {activePhoto.caption || `${produceName} photo ${(previewIdx ?? 0) + 1}`}{' '}
                <span className="text-xs font-normal text-[#3d1a06]/75">
                  ({(previewIdx ?? 0) + 1} of {sortedPhotos.length})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewIdx(null)}
                aria-label="Close photograph preview"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-[#1e341d] inline-flex items-center justify-center cursor-pointer hover:bg-[#e3ecd9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative rounded-xl bg-[#f7e7d0] border border-[#a89074]/40 overflow-hidden flex items-center justify-center min-h-[260px] max-h-[75vh]">
              {activeUrl ? (
                <img
                  src={activeUrl}
                  alt={activePhoto.caption || `${produceName} batch photo`}
                  referrerPolicy="no-referrer"
                  className="max-h-[75vh] w-auto max-w-full object-contain"
                  onError={() => {
                    void handleImageError(activePhoto);
                  }}
                />
              ) : resolving && !failedIds[activePhoto.id] ? (
                <div className="w-full aspect-[4/3] max-h-[70vh] animate-pulse flex items-center justify-center text-sm text-[#3d1a06]/70">
                  Loading photograph...
                </div>
              ) : (
                <BatchPhotoFallback
                  message="Batch photograph unavailable"
                  canRetry
                  onRetry={() => {
                    void retryPhoto(activePhoto);
                  }}
                  className="w-full aspect-[4/3] max-h-[70vh] rounded-none border-0"
                />
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#3d1a06]/80">
              <span className="font-mono break-all">{activePhoto.storage_path}</span>
              {sortedPhotos.length > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewIdx((cur) =>
                        cur === null ? 0 : (cur - 1 + sortedPhotos.length) % sortedPhotos.length
                      )
                    }
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-[#1e341d] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Previous</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewIdx((cur) =>
                        cur === null ? 0 : (cur + 1) % sortedPhotos.length
                      )
                    }
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-[#1e341d] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function DeliveryPhotoView({
  storagePath,
  alt = 'Delivery photo',
  className = 'h-48',
}: {
  storagePath: string | null | undefined;
  alt?: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setUrl(null);
    if (!storagePath) return;
    getSignedStorageUrl('delivery-photos', storagePath).then((signed) => {
      if (active) setUrl(signed);
    });
    return () => {
      active = false;
    };
  }, [storagePath]);

  if (!storagePath) {
    return (
      <div className={`rounded-xl border border-[#a89074]/40 bg-[#f7e7d0] flex items-center justify-center p-4 text-sm text-[#3d1a06]/80 ${className}`}>
        No delivery photo attached
      </div>
    );
  }

  if (!url || failed) {
    return (
      <div className={`rounded-xl border border-[#a89074]/40 bg-[#f7e7d0] flex flex-col items-center justify-center p-4 text-center ${className}`}>
        <span className="text-sm font-medium text-[#3d1a06]">Delivery evidence file</span>
        <span className="text-xs text-[#3d1a06]/75 mt-1 break-all">{storagePath}</span>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border border-[#a89074]/40 overflow-hidden bg-[#f7e7d0] ${className}`}>
      <img src={url} alt={alt} className="w-full h-full object-cover" onError={() => setFailed(true)} />
    </div>
  );
}

export function ErrorBanner({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const [copiedSql, setCopiedSql] = useState(false);

  if (!error) return null;
  const message =
    typeof error === 'string' && error.includes(' ')
      ? error
      : friendlyErrorMessage(error);
  const needsSetupSql =
    isSupabaseSetupNeededError(error) || isSupabaseSetupNeededError(message);
  const sqlUrl = needsSetupSql ? getSupabaseDashboardSqlUrl() : null;

  const handleCopySql = async () => {
    const setupSql = buildDemoSetupSql(getSharedDemoPassword(), false);
    let copied = false;
    try {
      await navigator.clipboard.writeText(setupSql);
      copied = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = setupSql;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    }
  };

  return (
    <div
      role="alert"
      className="rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 space-y-3"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-[#a8431f] shrink-0 mt-0.5" />
          <p className="text-sm sm:text-base text-[#3d1a06]">{message}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm font-medium text-[#1e341d] inline-flex items-center gap-2 shrink-0 cursor-pointer hover:bg-[#e3ecd9]/50"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Try again</span>
          </button>
        )}
      </div>

      {needsSetupSql && (
        <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 p-3 flex flex-wrap items-center gap-2 text-xs sm:text-sm">
          <button
            type="button"
            onClick={handleCopySql}
            className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedSql ? 'Copied! Now paste in Supabase' : '1. Copy setup SQL'}</span>
          </button>
          {sqlUrl && (
            <a
              href={sqlUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#e3ecd9] border border-[#1e341d]/25 text-[#1e341d] font-semibold inline-flex items-center gap-1.5"
            >
              <Database className="w-4 h-4" />
              <span>2. Open Supabase SQL Editor</span>
            </a>
          )}
          <span className="text-xs text-[#3d1a06]/80">
            Paste, click the green Run button once, then click Try again.
          </span>
        </div>
      )}
    </div>
  );
}

export function Skeleton({ className = 'h-6 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[#a89074]/20 ${className}`} aria-hidden="true" />;
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </div>
  );
}

export function ComparisonPanels({
  produceName,
  category,
  photos,
  standard,
  comparisonSummary,
  illustrative = true,
}: {
  produceName: string;
  category?: ProduceCategory | string;
  photos?: BatchPhoto[];
  standard?: SupermarketStandard | null;
  comparisonSummary?: string | null;
  illustrative?: boolean;
}) {
  const sortedPhotos = useMemo(() => getValidBatchPhotos(photos), [photos]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const currentPhoto = sortedPhotos[selectedIdx] ?? sortedPhotos[0] ?? null;
  const hasHttpStoreRef = Boolean(
    standard?.reference_uri && /^https?:\/\//i.test(standard.reference_uri.trim())
  );

  return (
    <section aria-label="Batch versus store look comparison" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#1e341d]">
          THIS BATCH vs STORE LOOK
        </h2>
        <span className="text-xs text-[#3d1a06]/75">
          Actual harvest photograph alongside retail reference
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#1e341d]">This batch</div>
            <span className="text-[11px] font-medium text-[#3d1a06]/80">
              Unwashed farm harvest
            </span>
          </div>
          <BatchPhotoView
            photo={currentPhoto}
            produceName={produceName}
            category={category}
            illustrative={illustrative}
            className="aspect-[4/3] w-full"
          />
          <p className="text-xs text-[#3d1a06]/80">
            Natural variation in size, shape, and light farm soil without commercial polishing.
          </p>
          {sortedPhotos.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              {sortedPhotos.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium border cursor-pointer ${
                    idx === selectedIdx
                      ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                      : 'bg-[#f7e7d0] text-[#3d1a06] border-[#a89074]/50'
                  }`}
                >
                  Photo {idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-semibold text-[#1e341d]">Store look</div>
            <span className="text-[11px] font-medium text-[#3d1a06]/80">
              Washed &amp; polished retail
            </span>
          </div>
          {hasHttpStoreRef && standard?.reference_uri ? (
            <div className="relative rounded-xl border border-[#a89074]/40 bg-[#f7e7d0] overflow-hidden aspect-[4/3] w-full">
              <img
                src={standard.reference_uri.trim()}
                alt={`Store look reference for ${produceName}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          ) : (
            <PlaceholderImage
              produceName={produceName}
              category={category}
              variant="store"
              subtitle={standard?.standard_text || 'Uniform polished retail reference'}
              className="aspect-[4/3] w-full"
            />
          )}
          <p className="text-xs text-[#3d1a06]/80">
            {standard?.standard_text || 'Retail reference usually shows uniform size, washed skin, and shiny finish.'}
          </p>
        </div>
      </div>

      <p className="text-sm sm:text-base text-[#3d1a06] bg-[#f7e7d0] border border-[#a89074]/40 rounded-xl px-4 py-3">
        {comparisonSummary || 'This batch may show more natural variation than the uniform retail reference.'}
      </p>
    </section>
  );
}

export function GuideCard({
  guide,
  produceName,
  harvestDate,
  farm,
  compact = false,
}: {
  guide: ExpectationGuide;
  produceName: string;
  harvestDate?: string | null;
  farm?: Farm | null;
  compact?: boolean;
}) {
  const resolved = resolveGuideContent(guide);
  const bullets = resolved.whatToExpect.length > 0 ? resolved.whatToExpect : null;
  const looksLike = resolved.looksLike || 'Not listed';
  const shelfLife = resolved.shelfLifeDays;
  const freshnessSummary = resolved.freshnessSummary;
  const storage = resolved.storageInstructions || 'Not listed';
  const whatToKnow = resolved.whatToKnow || 'Not listed';

  return (
    <section
      aria-label={`Expectation Guide for ${produceName}`}
      className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif-brand text-xl sm:text-2xl font-bold text-[#1e341d]">
          What to expect from this batch
        </h2>
        <StatusChip kind="guide" status={guide.status} />
      </div>

      <dl className={`grid gap-3.5 text-sm sm:text-base text-[#3d1a06] ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            1. Produce and harvest
          </dt>
          <dd>
            {produceName} — {harvestDate ? formatDate(harvestDate) : 'Harvest details not listed'}
          </dd>
        </div>

        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            2. What this batch looks like
          </dt>
          <dd>{looksLike}</dd>
        </div>

        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            3. Normal variation
          </dt>
          <dd>
            {bullets ? (
              <ul className="list-disc pl-5 space-y-1">
                {bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            ) : (
              'Not listed'
            )}
          </dd>
        </div>

        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            4. Freshness
          </dt>
          <dd>
            {freshnessSummary || (shelfLife
              ? `Keeps about ${shelfLife} days under the storage below. This is typical and depends on storage.`
              : 'Not listed')}
            {freshnessSummary && shelfLife ? ` Estimated shelf life: about ${shelfLife} days under the stated storage.` : ''}
          </dd>
        </div>

        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            5. Storage
          </dt>
          <dd>{storage}</dd>
        </div>

        <div className="bg-[#fcf6ec]/70 rounded-xl p-3.5 border border-[#a89074]/30">
          <dt className="font-semibold text-[#1e341d] text-xs uppercase tracking-wide mb-1">
            6. What to know
          </dt>
          <dd>{whatToKnow}</dd>
        </div>
      </dl>

      <div className="pt-2 border-t border-[#a89074]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#3d1a06]/85">
        <span>
          {resolved.importantNote ||
            'Appearance and freshness guidance only. This is not an organic certification or a health claim.'}
        </span>
        <span className="font-medium text-[#1e341d] whitespace-nowrap">
          <span className="font-mono">{guide.id}</span> · Guide v{guide.version}
          {farm?.name ? ` · ${guide.status === 'published' ? 'Published' : 'Approved'} by ${farm.name}` : ''}
          {(guide.published_at || guide.approved_at)
            ? ` on ${formatDate(guide.published_at ?? guide.approved_at)}`
            : ''}
        </span>
      </div>
    </section>
  );
}

export function ConsentGate({ children }: { children: React.ReactNode }) {
  const { mode, profile, hasAcceptedConsent, acceptPrivacyConsent } = useAuth();
  const [checked, setChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (mode !== 'connected' || !profile) {
    return <>{children}</>;
  }

  if (hasAcceptedConsent) {
    return <>{children}</>;
  }

  const handleAccept = async () => {
    if (!checked) return;
    setErr(null);
    setSubmitting(true);
    const res = await acceptPrivacyConsent();
    setSubmitting(false);
    if (res.error) setErr(res.error);
  };

  return (
    <div className="max-w-xl mx-auto my-8 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-4">
      <div className="flex items-start gap-3">
        <Info className="w-6 h-6 text-[#1e341d] shrink-0 mt-0.5" />
        <div>
          <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
            Privacy notice before you continue
          </h2>
          <p className="text-sm text-[#3d1a06] mt-1">
            Before placing an order or chatting with the support assistant, please confirm you have read our draft privacy notice (v0.1).
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 text-sm text-[#3d1a06] space-y-2">
        <p>
          <strong>What we store:</strong> Your account profile, demo orders, delivery area/slot, and masked support messages. Phone numbers, addresses, and names are hidden automatically before any text reaches the AI assistant.
        </p>
        <p>
          <strong>Demo notice:</strong> No real payment is taken. Please do not enter real personal details. You can withdraw consent anytime on{' '}
          <Link to="/trust" className="underline font-medium text-[#1e341d]">
            Trust and privacy
          </Link>
          .
        </p>
      </div>

      <label className="flex items-center gap-3 min-h-[44px] cursor-pointer text-sm font-medium text-[#3d1a06]">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="w-5 h-5 accent-[#1e341d]"
        />
        <span>I have read the privacy notice (v0.1)</span>
      </label>

      {err && <ErrorBanner error={err} />}

      <button
        type="button"
        disabled={!checked || submitting}
        onClick={handleAccept}
        className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium disabled:opacity-50 cursor-pointer"
      >
        {submitting ? 'Saving...' : 'Accept and continue'}
      </button>
    </div>
  );
}

export function RoleGate({
  allowed,
  children,
}: {
  allowed: Array<'shopper' | 'farmer' | 'support'>;
  children: React.ReactNode;
}) {
  const { mode, session, profileError, effectiveRole, loading, signOut, refreshProfileAndFarm } = useAuth();
  const navigate = useNavigate();
  const [refreshingRole, setRefreshingRole] = useState(false);
  const [roleRefreshMsg, setRoleRefreshMsg] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  if (loading) return <PageSkeleton />;

  if (mode !== 'connected') {
    return (
      <div className="max-w-xl mx-auto my-10 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 text-center space-y-4">
        <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
          Connect Supabase to sign in
        </h2>
        <p className="text-base text-[#3d1a06]">
          Preview mode is read-only. Connect your Supabase project to use this workspace.
        </p>
      </div>
    );
  }

  if (effectiveRole === 'guest' && !session) {
    return (
      <div className="max-w-xl mx-auto my-10 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 text-center space-y-4">
        <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">Sign in required</h2>
        <p className="text-base text-[#3d1a06]">Please sign in with an authorised account to view this page.</p>
        <Link
          to="/auth"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (effectiveRole === 'guest' || !allowed.includes(effectiveRole)) {
    const signedInEmail = session?.user?.email?.trim().toLowerCase() || '';
    const demoProf = getDemoProfileByEmail(signedInEmail);
    const isUnlinkedFarmerDemo =
      allowed.includes('farmer') && demoProf?.role === 'farmer';
    const isUnlinkedSupportDemo =
      allowed.includes('support') &&
      (demoProf?.role === 'support' || demoProf?.role === 'admin');
    const isUnlinkedDemo = isUnlinkedFarmerDemo || isUnlinkedSupportDemo;
    const setupSql = buildDemoSetupSql(getSharedDemoPassword(), false);
    const switchTarget = allowed.includes('farmer')
      ? '/auth?demo=farmer'
      : allowed.includes('support')
      ? '/auth?demo=support'
      : '/auth';

    return (
      <div className="max-w-xl mx-auto my-10 rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-6 text-center space-y-4">
        <h2 className="font-serif-brand text-xl font-bold text-[#3d1a06]">Access restricted</h2>
        <p className="text-base text-[#3d1a06]">
          {effectiveRole === 'guest'
            ? `Your sign-in (${signedInEmail || 'account'}) succeeded, but your Supabase database hasn't linked a ${allowed.join(' or ')} profile to it yet.`
            : (
              <>
                Your signed-in account{signedInEmail ? ` (${signedInEmail})` : ''} currently has role{' '}
                <span className="font-semibold">{effectiveRole}</span>, which does not have access to this workspace. This page requires a{' '}
                <span className="font-semibold">{allowed.join(' or ')}</span> account.
              </>
            )}
        </p>

        {profileError && (
          <p className="rounded-lg bg-[#fcf6ec] border border-[#a8431f]/30 px-3 py-2 text-xs text-[#a8431f]">
            Database message: {profileError}
          </p>
        )}

        {isUnlinkedFarmerDemo && (
          <div className="rounded-xl bg-[#fcf6ec] border border-[#1e341d]/25 p-4 text-left space-y-2">
            <p className="text-xs sm:text-sm font-semibold text-[#1e341d]">
              Fastest option (no code steps):
            </p>
            <p className="text-xs text-[#3d1a06]/85">
              Create your own Farmer account in seconds without touching Supabase settings.
            </p>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                navigate('/auth?mode=signup&role=farmer');
              }}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Create my own Farmer account instead</span>
            </button>
          </div>
        )}

        {isUnlinkedDemo && (
          <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/50 p-4 text-left text-sm text-[#3d1a06] space-y-3">
            <p className="font-semibold text-[#1e341d]">
              Or unlock this demo account in 3 clicks
            </p>
            <ol className="list-decimal list-inside space-y-1 text-xs sm:text-sm">
              <li>Click <strong>1. Copy setup script</strong> below.</li>
              <li>Click <strong>2. Open Supabase</strong>, paste into the blank box, and click the green <strong>Run</strong> button.</li>
              <li>Come back here and click <strong>3. Refresh &amp; continue</strong>.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  let copied = false;
                  try {
                    await navigator.clipboard.writeText(setupSql);
                    copied = true;
                  } catch {
                    try {
                      const ta = document.createElement('textarea');
                      ta.value = setupSql;
                      ta.style.position = 'fixed';
                      ta.style.opacity = '0';
                      document.body.appendChild(ta);
                      ta.select();
                      copied = document.execCommand('copy');
                      document.body.removeChild(ta);
                    } catch {
                      copied = false;
                    }
                  }
                  if (copied) {
                    setCopiedSql(true);
                    setTimeout(() => setCopiedSql(false), 2000);
                  }
                }}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-[#1e341d] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSql ? 'Copied! Now paste in Supabase' : '1. Copy setup script'}</span>
              </button>
              {getSupabaseDashboardSqlUrl() && (
                <a
                  href={getSupabaseDashboardSqlUrl()!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#f7e7d0] border border-[#a89074] text-[#1e341d] text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>2. Open Supabase</span>
                </a>
              )}
            </div>
            <details className="pt-1">
              <summary className="cursor-pointer text-xs font-medium text-[#3d1a06]/80 underline">
                View technical script (optional)
              </summary>
              <pre className="mt-2 p-2.5 rounded-lg bg-[#f7e7d0] border border-[#a89074]/40 text-xs font-mono overflow-x-auto select-all max-h-48 overflow-y-auto">
                {setupSql}
              </pre>
            </details>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3">
          {isUnlinkedDemo && (
            <button
              type="button"
              disabled={refreshingRole}
              onClick={async () => {
                setRefreshingRole(true);
                setRoleRefreshMsg(null);
                const updated = await refreshProfileAndFarm();
                setRefreshingRole(false);
                if (!updated || !allowed.includes(updated.role === 'admin' ? 'support' : updated.role)) {
                  let host = '';
                  try {
                    const cfg = resolveSupabaseConfig();
                    if (cfg?.url) host = ` (${new URL(cfg.url).host})`;
                  } catch {
                    host = '';
                  }
                  setRoleRefreshMsg(
                    updated
                      ? `Still seeing role "${updated.role}". Make sure you pasted the setup script in Supabase${host} and clicked the green Run button.`
                      : `No linked profile found yet on${host || ' your Supabase project'}. Make sure you clicked the green Run button in Supabase, or create your own Farmer account above.`
                  );
                }
              }}
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${refreshingRole ? 'animate-spin' : ''}`} />
              <span>{refreshingRole ? 'Checking...' : '3. Refresh & continue'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              await signOut();
              navigate(switchTarget);
            }}
            className={`inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl font-medium cursor-pointer ${
              isUnlinkedDemo
                ? 'bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06]'
                : 'bg-[#1e341d] text-[#f7e7d0]'
            }`}
          >
            {allowed.includes('farmer') && !isUnlinkedDemo
              ? 'Switch to Farmer account'
              : allowed.includes('support') && !isUnlinkedDemo
              ? 'Switch to Support account'
              : 'Sign out & switch account'}
          </button>
          <Link
            to={effectiveRole === 'shopper' ? '/shop' : '/'}
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06] font-medium"
          >
            {effectiveRole === 'shopper' ? 'Go to Shop' : 'Return home'}
          </Link>
        </div>

        {roleRefreshMsg && (
          <p className="text-xs sm:text-sm font-medium text-[#a8431f]">{roleRefreshMsg}</p>
        )}
      </div>
    );
  }

  return <>{children}</>;
}
