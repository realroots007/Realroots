import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  Edit3,
  ExternalLink,
  Eye,
  LayoutDashboard,
  PlusCircle,
  RefreshCw,
  Sprout,
  Truck,
} from 'lucide-react';
import { getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { PREVIEW_PRODUCTS } from '../data/previewFixtures';
import {
  formatDate,
  formatINR,
  formatProduceUnit,
  formatSlotLabel,
  getTodayDateString,
  getTomorrowDateString,
  isMissingRelationOrFunctionError,
  ORDER_STATUS_MEANING,
} from '../lib/formatters';
import { runDraftGuideWithFallback, runFarmerDecision } from '../lib/aiFallback';
import { resolveGuideContent } from '../lib/guideContent';
import { getSupabaseClient } from '../lib/supabase';
import {
  fetchBatchesWithRelations,
  fetchFarmerOrderItemsWithRelations,
  selectLatestPublishedGuide,
} from '../lib/supabaseQueries';
import {
  BatchWithDetails,
  ExpectationGuide,
  OrderWithItems,
  Product,
  SupermarketStandard,
} from '../types/database';
import {
  BatchPhotoGallery,
  ComparisonPanels,
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  PlaceholderImage,
  RoleGate,
  StatusChip,
} from '../components/SharedUI';

type FarmTab = 'overview' | 'new' | 'review' | 'orders';

function randomHex8(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Client-side sharpness check using 2D canvas Laplacian variance
async function checkImageSharpness(file: File): Promise<{ ok: boolean; variance: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const size = 200;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve({ ok: true, variance: 999 });
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        const gray = new Float32Array(size * size);
        for (let i = 0; i < size * size; i++) {
          const idx = i * 4;
          gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        }
        let sum = 0;
        let sumSq = 0;
        let count = 0;
        for (let y = 1; y < size - 1; y++) {
          for (let x = 1; x < size - 1; x++) {
            const c = y * size + x;
            const lap =
              gray[c - size] + gray[c + size] + gray[c - 1] + gray[c + 1] - 4 * gray[c];
            sum += lap;
            sumSq += lap * lap;
            count++;
          }
        }
        const mean = sum / count;
        const variance = sumSq / count - mean * mean;
        URL.revokeObjectURL(url);
        // Only reject clearly blurry / flat images (very low edge variance)
        resolve({ ok: variance >= 18, variance });
      } catch {
        URL.revokeObjectURL(url);
        resolve({ ok: true, variance: 999 });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ ok: false, variance: 0 });
    };
    img.src = url;
  });
}

export function FarmerPortalPage() {
  return (
    <RoleGate allowed={['farmer']}>
      <FarmerPortalInner />
    </RoleGate>
  );
}

function FarmerPortalInner() {
  const { farm, profile, session, createFarm } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = (searchParams.get('tab') as FarmTab) || 'overview';
  const activeTab: FarmTab = ['overview', 'new', 'review', 'orders'].includes(tabParam)
    ? tabParam
    : 'overview';

  const setActiveTab = (tab: FarmTab, batchId?: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    if (batchId) next.set('batch', batchId);
    setSearchParams(next);
  };

  // Farm setup form when farmer has no farm yet
  const [newFarmName, setNewFarmName] = useState('');
  const [newFarmLoc, setNewFarmLoc] = useState('Delhi');
  const [farmErr, setFarmErr] = useState<string | null>(null);
  const [farmSaving, setFarmSaving] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [standards, setStandards] = useState<SupermarketStandard[]>([]);
  const [batches, setBatches] = useState<BatchWithDetails[]>([]);
  const [orders, setOrders] = useState<OrderWithItems[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadFarmData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!farm) {
      setLoading(false);
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) return;
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const [prodRes, stdRes, batchRes, orderItemsRes] = await Promise.all([
        sb.from('products').select('*').eq('active', true).order('name'),
        sb.from('supermarket_standards').select('*').eq('active', true),
        fetchBatchesWithRelations(sb, {
          farmId: farm.id,
          orderBy: 'created_at',
          include: ['product', 'photos', 'guides'],
        }),
        fetchFarmerOrderItemsWithRelations(sb, farm.id),
      ]);

      if (prodRes.error && !isMissingRelationOrFunctionError(prodRes.error)) throw prodRes.error;
      if (batchRes.error) throw batchRes.error;
      if (orderItemsRes.error && !isMissingRelationOrFunctionError(orderItemsRes.error)) {
        throw orderItemsRes.error;
      }

      const loadedProds = (prodRes.data ?? []) as Product[];
      setProducts(loadedProds.length > 0 ? loadedProds : PREVIEW_PRODUCTS);
      setStandards((stdRes.data ?? []) as SupermarketStandard[]);

      const formattedBatches = ((batchRes.data ?? []) as BatchWithDetails[]).map((b) => ({
        ...b,
        approved_guide: selectLatestPublishedGuide(b.guides),
      }));
      setBatches(formattedBatches);

      // Group order items into farm orders
      const orderMap = new Map<string, OrderWithItems>();
      for (const row of (orderItemsRes.data ?? []) as Array<
        OrderWithItems['items'][number] & { order?: OrderWithItems }
      >) {
        if (!row.order) continue;
        const existing = orderMap.get(row.order.id);
        if (existing) {
          existing.items.push(row);
        } else {
          orderMap.set(row.order.id, { ...row.order, items: [row] });
        }
      }
      const orderList = Array.from(orderMap.values()).sort((a, b) =>
        (b.created_at ?? '').localeCompare(a.created_at ?? '')
      );
      setOrders(orderList);
    } catch (err) {
      setError(err);
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [farm]);

  const refreshFarmData = useCallback(() => loadFarmData({ silent: true }), [loadFarmData]);

  useEffect(() => {
    loadFarmData();
  }, [loadFarmData]);

  if (!farm) {
    const handleCreateFarm = async (e: React.FormEvent) => {
      e.preventDefault();
      setFarmErr(null);
      setFarmSaving(true);
      const res = await createFarm(newFarmName, newFarmLoc);
      setFarmSaving(false);
      if (res.error) setFarmErr(res.error);
    };

    return (
      <div className="max-w-lg mx-auto px-4 py-10">
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-5">
          <div className="flex items-center gap-3">
            <Sprout className="w-7 h-7 text-[#1e341d]" />
            <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              Set up your farm
            </h1>
          </div>
          <p className="text-base text-[#3d1a06]">
            Tell shoppers your farm name and city so you can add batches. Verification stays pending until reviewed.
          </p>
          <form onSubmit={handleCreateFarm} className="space-y-4">
            <div>
              <label htmlFor="farm-name" className="block text-sm font-medium mb-1">
                Farm name
              </label>
              <input
                id="farm-name"
                type="text"
                required
                value={newFarmName}
                onChange={(e) => setNewFarmName(e.target.value)}
                placeholder="Sunrise Organic Farm"
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>
            <div>
              <label htmlFor="farm-loc" className="block text-sm font-medium mb-1">
                Location
              </label>
              <input
                id="farm-loc"
                type="text"
                required
                value={newFarmLoc}
                onChange={(e) => setNewFarmLoc(e.target.value)}
                placeholder="Delhi"
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>
            {farmErr && <ErrorBanner error={farmErr} />}
            <button
              type="submit"
              disabled={farmSaving}
              className="w-full min-h-[48px] px-5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              {farmSaving ? 'Saving...' : 'Save farm'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  const activeCount = batches.filter((b) => b.status === 'active').length;
  const waitingGuidesCount = batches.filter((b) =>
    (b.guides ?? []).some((g) => g.status === 'draft' || g.status === 'pending_review')
  ).length;
  const ordersToPackCount = orders.filter((o) => o.status === 'placed' || o.status === 'confirmed').length;
  const lowStockCount = batches.filter((b) => b.status === 'active' && b.stock_qty < 10).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Farmer portal sections">
        {[
          { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-5 h-5" /> },
          { id: 'new', label: 'New batch', icon: <PlusCircle className="w-5 h-5" /> },
          { id: 'review', label: 'Review guide', icon: <Sprout className="w-5 h-5" /> },
          { id: 'orders', label: 'Farm orders', icon: <ClipboardList className="w-5 h-5" /> },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            onClick={() => setActiveTab(t.id as FarmTab)}
            className={`min-h-[48px] px-4 sm:px-5 py-2.5 rounded-full text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer border ${
              activeTab === t.id
                ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                : 'bg-[#f7e7d0] text-[#1e341d] border-[#a89074]/50'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadFarmData} />}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Farm Card */}
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-serif-brand text-2xl sm:text-3xl font-bold text-[#1e341d]">
                  {farm.name}
                </h1>
                <StatusChip kind="farm" status={farm.verification_status} />
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#fcf6ec] border border-[#a89074]/40 text-[#3d1a06]">
                  {farm.id}
                </span>
              </div>
              <p className="text-sm text-[#3d1a06]/85">
                {farm.location || 'Delhi'}
                {farm.verification_reference ? ` · Ref: ${farm.verification_reference}` : ''}
              </p>
              {(() => {
                const owner = getFarmOwnerInfo(farm.owner_profile_id);
                const ownerName = profile?.full_name || owner?.fullName;
                const ownerEmail = session?.user?.email || owner?.email;
                return (
                  <p className="text-xs text-[#3d1a06]/80">
                    Owner: {ownerName || farm.owner_profile_id} ({farm.owner_profile_id}
                    {ownerEmail ? `, ${ownerEmail}` : ''})
                  </p>
                );
              })()}
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('new')}
              className="min-h-[48px] px-5 py-3 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <PlusCircle className="w-5 h-5" />
              <span>Add today&apos;s harvest</span>
            </button>
          </div>

          {/* 4 Tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Active batches', val: activeCount, bg: 'bg-[#e3ecd9]' },
              { label: 'Guides waiting for you', val: waitingGuidesCount, bg: 'bg-[#f6dcc8]' },
              { label: 'Orders to pack', val: ordersToPackCount, bg: 'bg-[#dbe9ee]' },
              { label: 'Low stock (under 10)', val: lowStockCount, bg: 'bg-[#f7e7d0]' },
            ].map((tile) => (
              <div
                key={tile.label}
                className={`rounded-2xl ${tile.bg} border border-[#a89074]/40 p-4 space-y-1`}
              >
                <div className="font-serif-brand text-3xl font-bold text-[#1e341d] tabular-nums">
                  {tile.val}
                </div>
                <div className="text-sm font-medium text-[#3d1a06]">{tile.label}</div>
              </div>
            ))}
          </div>

          {/* Batches List */}
          <div className="space-y-3">
            <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">Your batches</h2>
            {batches.length === 0 ? (
              <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 text-center text-base">
                No batches yet. Tap &ldquo;Add today&apos;s harvest&rdquo; to start.
              </div>
            ) : (
              <div className="space-y-3">
                {batches.map((b) => {
                  const latestGuide = [...(b.guides ?? [])].sort((x, y) => y.version - x.version)[0];
                  const needsAction =
                    b.status === 'needs_attention' ||
                    b.status === 'draft' ||
                    latestGuide?.status === 'draft' ||
                    latestGuide?.status === 'pending_review';
                  const resolvedLatest = latestGuide ? resolveGuideContent(latestGuide) : null;
                  const shelfLife = resolvedLatest?.shelfLifeDays ?? null;
                  const storageText = resolvedLatest?.storageInstructions || null;

                  return (
                    <div
                      key={b.id}
                      className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif-brand text-lg font-bold text-[#1e341d]">
                            {b.product?.name ?? 'Produce'}
                          </span>
                          <span className="font-mono text-xs text-[#3d1a06]/80">{b.batch_code}</span>
                          <span className="font-mono text-[11px] text-[#3d1a06]/65">{b.id}</span>
                          {b.product?.category && (
                            <span className="text-xs text-[#3d1a06]/75">· {b.product.category}</span>
                          )}
                          {needsAction && (
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#f6dcc8] text-[#a8431f] text-xs font-bold">
                              Needs you
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-[#3d1a06]/85 tabular-nums">
                          Harvested {formatDate(b.harvest_date)} · {b.stock_qty} {b.product?.unit ?? ''} ·{' '}
                          {formatProduceUnit(b.price, b.product?.unit ?? 'kg')}
                          {shelfLife ? ` · Shelf life: ${shelfLife} days` : ''}
                        </div>
                        {storageText && (
                          <div className="text-xs text-[#3d1a06]/80">
                            Storage: {storageText}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <StatusChip kind="batch" status={b.status} />
                          {latestGuide && <StatusChip kind="guide" status={latestGuide.status} />}
                          {latestGuide?.id && (
                            <span className="font-mono text-[11px] text-[#1e341d]/80">
                              Guide: {latestGuide.id}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveTab('review', b.id)}
                        className="min-h-[48px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Sprout className="w-4 h-4" />
                        <span>Open guide</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'new' && (
        <NewBatchWizard
          farmId={farm.id}
          products={products}
          onComplete={async (batchId) => {
            await refreshFarmData();
            setActiveTab('review', batchId);
          }}
        />
      )}

      {activeTab === 'review' && (
        <ReviewGuidePanel
          batches={batches}
          standards={standards}
          initialBatchId={searchParams.get('batch')}
          onUpdated={refreshFarmData}
        />
      )}

      {activeTab === 'orders' && (
        <FarmOrdersPanel orders={orders} onUpdated={refreshFarmData} />
      )}
    </div>
  );
}

function NewBatchWizard({
  farmId,
  products,
  onComplete,
}: {
  farmId: string;
  products: Product[];
  onComplete: (batchId: string) => Promise<void>;
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [productId, setProductId] = useState(products[0]?.id ?? 'prod_001');
  const todayDefault = getTodayDateString();
  const [harvestDate, setHarvestDate] = useState(todayDefault);
  const [availableFrom, setAvailableFrom] = useState(getTomorrowDateString());
  const [stockQty, setStockQty] = useState('25');
  const [price, setPrice] = useState('75');
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [createdBatchId, setCreatedBatchId] = useState<string | null>(null);

  const selectedProduct = products.find((p) => p.id === productId) ?? products[0];

  const handlePhotoFiles = async (fileList: FileList | null) => {
    if (!fileList) return;
    setPhotoError(null);
    const chosen = Array.from(fileList);
    for (const f of chosen) {
      const check = await checkImageSharpness(f);
      if (!check.ok) {
        setPhotoError('This photo is blurry. Please take it again in daylight.');
        return;
      }
    }
    setPhotos((prev) => [...prev, ...chosen]);
  };

  const handleSubmit = async () => {
    const sb = getSupabaseClient();
    if (!sb) return;
    setError(null);
    setSubmitting(true);
    setStatusText(createdBatchId ? 'Retrying Expectation Guide workflow...' : 'Saving batch details...');

    // Re-check against the real local date at submit time, not a frozen demo date.
    const today = getTodayDateString();
    if (!harvestDate || harvestDate < today) {
      setError(new Error('Harvest date cannot be in the past. Please choose today or a future date.'));
      setSubmitting(false);
      setStatusText(null);
      return;
    }
    if (!availableFrom || availableFrom < today) {
      setError(new Error('Available-from date cannot be in the past. Please choose today or a future date.'));
      setSubmitting(false);
      setStatusText(null);
      return;
    }
    if (availableFrom < harvestDate) {
      setError(new Error('Available-from date cannot be earlier than the harvest date.'));
      setSubmitting(false);
      setStatusText(null);
      return;
    }

    try {
      let batchId = createdBatchId;

      if (!batchId) {
        const { data: codeData, error: codeErr } = await sb.rpc('next_batch_code', {
          p_farm_id: farmId,
          p_product_id: productId,
          p_harvest_date: harvestDate,
        });

        let resolvedCode: string;
        if (codeErr) {
          if (!isMissingRelationOrFunctionError(codeErr)) throw codeErr;
          const prod = products.find((p) => p.id === productId);
          const pcode =
            (prod?.name ?? 'PRO')
              .replace(/[^A-Za-z]/g, '')
              .slice(0, 3)
              .toUpperCase() || 'PRO';
          const farmDigits = farmId.replace(/\D/g, '');
          const fnum = String(Number(farmDigits || '0')).padStart(2, '0');
          const yymm = harvestDate.slice(2, 4) + harvestDate.slice(5, 7);
          const suffix = String((Math.floor(Date.now() / 1000) % 89) + 10);
          resolvedCode = `${pcode}-${fnum}-${yymm}-${suffix}`;
        } else {
          resolvedCode = String(codeData);
        }

        batchId = `batch_${randomHex8()}`;

        if (!selectedProduct?.id || selectedProduct.id !== productId || !selectedProduct.name?.trim()) {
          throw new Error('Please select a valid produce item before saving this batch.');
        }

        const { error: insErr } = await sb.from('batches').insert({
          id: batchId,
          farm_id: farmId,
          product_id: selectedProduct.id,
          product_name: selectedProduct.name.trim(),
          batch_code: resolvedCode,
          harvest_date: harvestDate,
          available_from: availableFrom || harvestDate,
          stock_qty: Number(stockQty),
          price: Number(price),
          farmer_notes: notes.trim() || null,
          status: 'draft',
          illustrative_data: false,
        });
        if (insErr) throw insErr;

        setStatusText('Uploading batch photos...');
        for (let i = 0; i < photos.length; i++) {
          const file = photos[i];
          const path = `${farmId}/${batchId}/${i + 1}.jpg`;
          const { error: upErr } = await sb.storage
            .from('batch-photos')
            .upload(path, file, { upsert: true });
          if (upErr) throw upErr;

          const { error: photoRowErr } = await sb.from('batch_photos').insert({
            id: `photo_${randomHex8()}`,
            batch_id: batchId,
            storage_path: path,
            caption: i === 0 ? 'Primary batch photo' : `Close-up photo ${i + 1}`,
            is_primary: i === 0,
            photo_quality: 'good',
          });
          if (photoRowErr) throw photoRowErr;
        }

        setCreatedBatchId(batchId);
      }

      setStatusText('Generating Expectation Guide via n8n workflow...');
      const draftRes = await runDraftGuideWithFallback(sb, {
        batch_id: batchId,
      });

      if (!draftRes.ok) {
        setError(
          draftRes.message ||
            'Could not generate the Expectation Guide right now. Your batch is saved—please try again.'
        );
        setSubmitting(false);
        setStatusText(null);
        return;
      }

      await onComplete(batchId);
    } catch (err) {
      setError(err);
      setSubmitting(false);
      setStatusText(null);
    }
  };

  return (
    <div className="max-w-xl mx-auto rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
          Add today&apos;s harvest
        </h2>
        <span className="text-xs font-semibold text-[#3d1a06]/80">Step {step} of 6</span>
      </div>

      {Boolean(error) && (
        <ErrorBanner
          error={error}
          onRetry={createdBatchId && !submitting ? () => void handleSubmit() : undefined}
        />
      )}

      {step === 1 && (
        <div className="space-y-4">
          <label htmlFor="nb-prod" className="block text-base font-semibold text-[#1e341d]">
            1. What did you harvest?
          </label>
          <select
            id="nb-prod"
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-base"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.category} (sold per {p.unit})
              </option>
            ))}
          </select>
          {selectedProduct && (
            <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-3 text-sm text-[#3d1a06] space-y-0.5">
              <div>
                <strong>{selectedProduct.name}</strong> ({selectedProduct.category}) · per{' '}
                <strong>{selectedProduct.unit}</strong> ·{' '}
                <span className="font-mono text-xs">{selectedProduct.id}</span>
              </div>
              {selectedProduct.description && (
                <div className="text-xs text-[#3d1a06]/80">{selectedProduct.description}</div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setStep(2)}
            className="w-full min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
          >
            Next
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="text-base font-semibold text-[#1e341d]">
            2. When was it harvested and when is it ready?
          </div>
          <div>
            <label htmlFor="nb-hdate" className="block text-sm font-medium mb-1">
              Harvest date
            </label>
            <input
              id="nb-hdate"
              type="date"
              min={getTodayDateString()}
              value={harvestDate}
              onChange={(e) => setHarvestDate(e.target.value)}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
            />
          </div>
          <div>
            <label htmlFor="nb-adate" className="block text-sm font-medium mb-1">
              Available from
            </label>
            <input
              id="nb-adate"
              type="date"
              min={harvestDate || getTodayDateString()}
              value={availableFrom}
              onChange={(e) => setAvailableFrom(e.target.value)}
              className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#fcf6ec] border border-[#a89074] font-semibold cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={!harvestDate}
              onClick={() => setStep(3)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <label htmlFor="nb-stock" className="block text-base font-semibold text-[#1e341d]">
            3. How much do you have? ({selectedProduct?.unit ?? 'kg'})
          </label>
          <input
            id="nb-stock"
            type="number"
            min={1}
            value={stockQty}
            onChange={(e) => setStockQty(e.target.value)}
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-lg"
          />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#fcf6ec] border border-[#a89074] font-semibold cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={Number(stockQty) <= 0}
              onClick={() => setStep(4)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-4">
          <label htmlFor="nb-price" className="block text-base font-semibold text-[#1e341d]">
            4. Price per {selectedProduct?.unit ?? 'kg'} (₹)
          </label>
          <input
            id="nb-price"
            type="number"
            min={1}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-lg"
          />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#fcf6ec] border border-[#a89074] font-semibold cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={Number(price) <= 0}
              onClick={() => setStep(5)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {step === 5 && (
        <div className="space-y-4">
          <div className="text-base font-semibold text-[#1e341d]">
            5. Upload 2 or more clear photos in daylight
          </div>
          <p className="text-sm text-[#3d1a06]/85">
            Show the whole batch and one close-up.
          </p>

          <label className="min-h-[48px] px-4 py-3 rounded-xl bg-[#fcf6ec] border border-dashed border-[#a89074] flex items-center justify-center gap-2 cursor-pointer font-semibold text-[#1e341d]">
            <Camera className="w-5 h-5" />
            <span>Add photos ({photos.length} selected)</span>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => handlePhotoFiles(e.target.files)}
              className="hidden"
            />
          </label>

          {photoError && (
            <div role="alert" className="rounded-xl bg-[#f6dcc8] border border-[#a8431f]/50 p-3 text-sm text-[#a8431f] font-medium">
              {photoError}
            </div>
          )}

          {photos.length > 0 && (
            <ul className="space-y-1.5 text-sm">
              {photos.map((f, idx) => (
                <li key={idx} className="flex items-center justify-between bg-[#fcf6ec] px-3 py-2 rounded-lg">
                  <span className="truncate">{f.name}</span>
                  <button
                    type="button"
                    onClick={() => setPhotos((p) => p.filter((_, i) => i !== idx))}
                    className="text-xs text-[#a8431f] font-semibold ml-2 cursor-pointer"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep(4)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#fcf6ec] border border-[#a89074] font-semibold cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={photos.length < 2}
              onClick={() => setStep(6)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-50 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {step === 6 && (
        <div className="space-y-4">
          <label htmlFor="nb-notes" className="block text-base font-semibold text-[#1e341d]">
            6. Notes for shoppers (optional)
          </label>
          <textarea
            id="nb-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Natural soil traces may remain after washing."
            className="w-full p-3.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-base"
          />

          {statusText && (
            <div className="rounded-xl bg-[#e3ecd9] p-3 text-sm font-medium text-[#1e341d]">
              {statusText}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setStep(5)}
              className="flex-1 min-h-[48px] rounded-xl bg-[#fcf6ec] border border-[#a89074] font-semibold cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="flex-1 min-h-[48px] rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? 'Drafting...'
                : createdBatchId
                ? 'Retry draft guide'
                : 'Save & draft guide'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ReviewGuidePanel({
  batches,
  standards,
  initialBatchId,
  onUpdated,
}: {
  batches: BatchWithDetails[];
  standards: SupermarketStandard[];
  initialBatchId: string | null;
  onUpdated: () => Promise<void>;
}) {
  const defaultBatch =
    batches.find((b) => b.id === initialBatchId) ??
    batches.find((b) =>
      (b.guides ?? []).some((g) => g.status === 'draft' || g.status === 'pending_review')
    ) ??
    batches[0] ??
    null;

  const [selectedBatchId, setSelectedBatchId] = useState<string>(defaultBatch?.id ?? '');
  const batch = batches.find((b) => b.id === selectedBatchId) ?? defaultBatch;
  const guidesSorted = useMemo(
    () => [...(batch?.guides ?? [])].sort((a, b) => b.version - a.version),
    [batch]
  );
  const publishedGuide = useMemo(
    () => selectLatestPublishedGuide(batch?.guides),
    [batch]
  );
  const currentGuide: ExpectationGuide | null =
    guidesSorted.find((g) => g.status === 'draft') ??
    guidesSorted.find((g) => g.status === 'pending_review') ??
    publishedGuide ??
    guidesSorted[0] ??
    null;

  const [editMode, setEditMode] = useState(false);
  const [whatToExpectText, setWhatToExpectText] = useState('');
  const [shelfLife, setShelfLife] = useState('');
  const [storage, setStorage] = useState('');
  const [comparisonSummary, setComparisonSummary] = useState('');
  const [looksLike, setLooksLike] = useState('');
  const [whatToKnow, setWhatToKnow] = useState('');

  const [redraftOpen, setRedraftOpen] = useState(false);
  const [redraftReason, setRedraftReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<
    'generate' | 'approve' | 'request_changes' | 'save' | null
  >(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [failedAction, setFailedAction] = useState<
    'generate' | 'approve' | 'request_changes' | null
  >(null);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);
  const actionLockRef = useRef(false);

  useEffect(() => {
    if (initialBatchId) {
      setSelectedBatchId(initialBatchId);
    }
  }, [initialBatchId]);

  useEffect(() => {
    setMsg(null);
    setErr(null);
    setFailedAction(null);
    setPendingIdempotencyKey(null);
    setRedraftOpen(false);
  }, [selectedBatchId]);

  useEffect(() => {
    if (!currentGuide) return;
    const resolved = resolveGuideContent(currentGuide);
    setWhatToExpectText(resolved.whatToExpect.join('\n'));
    setShelfLife(resolved.shelfLifeDays != null ? String(resolved.shelfLifeDays) : '');
    setStorage(resolved.storageInstructions);
    setComparisonSummary(resolved.comparisonSummary);
    setLooksLike(resolved.looksLike);
    setWhatToKnow(resolved.whatToKnow);
    setEditMode(false);
  }, [currentGuide]);

  if (!batch) {
    return (
      <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-8 text-center">
        No batches to review yet. Add a batch first.
      </div>
    );
  }

  const standard = standards.find((s) => s.product_id === batch.product_id) ?? null;
  const parsedBullets = whatToExpectText
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const trimmedShelfLife = shelfLife.trim();
  const shelfLifeNum = trimmedShelfLife ? Number(trimmedShelfLife) : NaN;
  const normalizedGuideStatus = String(currentGuide?.status ?? '').trim().toLowerCase();
  const isDraftGuide = normalizedGuideStatus === 'draft';
  const isPendingReviewGuide = normalizedGuideStatus === 'pending_review';
  const isPublishedGuide =
    normalizedGuideStatus === 'approved' || normalizedGuideStatus === 'published';
  const canRequestChanges = isDraftGuide || isPendingReviewGuide;
  const isShopperVisibleBatch =
    batch.status === 'active' || batch.status === 'sold_out';
  const publishedTimestamp =
    currentGuide?.published_at ?? currentGuide?.approved_at ?? currentGuide?.created_at ?? null;

  const handleSaveEdits = async () => {
    if (!currentGuide || !isDraftGuide || actionLockRef.current) return;
    if (!trimmedShelfLife || !Number.isInteger(shelfLifeNum) || shelfLifeNum < 1 || shelfLifeNum > 30) {
      setErr('Please enter a valid shelf life in days (between 1 and 30) before saving changes.');
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) return;
    actionLockRef.current = true;
    setBusy(true);
    setBusyAction('save');
    setErr(null);
    setMsg(null);
    try {
      const { error: rpcErr } = await sb.rpc('save_guide_edits', {
        p_guide_id: currentGuide.id,
        p_what_to_expect: parsedBullets,
        p_looks_like: looksLike.trim(),
        p_comparison_summary: comparisonSummary.trim(),
        p_shelf_life_days: shelfLifeNum,
        p_storage: storage.trim(),
        p_what_to_know: whatToKnow.trim(),
      });
      if (rpcErr) throw rpcErr;
      setEditMode(false);
      setMsg('Changes saved.');
      await onUpdated();
    } catch (e) {
      setErr(e);
    } finally {
      actionLockRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleApproveAndPublish = async () => {
    if (!currentGuide || !isDraftGuide || actionLockRef.current) return;
    const sb = getSupabaseClient();
    if (!sb) return;

    actionLockRef.current = true;
    setBusy(true);
    setBusyAction('approve');
    setErr(null);
    setMsg(null);

    const idemKey =
      failedAction === 'approve' && pendingIdempotencyKey
        ? pendingIdempotencyKey
        : `approve_${currentGuide.id}_${randomHex8()}`;
    setPendingIdempotencyKey(idemKey);
    setFailedAction(null);

    try {
      const res = await runFarmerDecision(sb, {
        action: 'APPROVE',
        batch_id: batch.id,
        guide_id: currentGuide.id,
        idempotency_key: idemKey,
      });

      if (!res.ok) {
        setFailedAction('approve');
        setErr(
          res.message ||
            'Could not approve and publish this guide right now. Please try again.'
        );
        return;
      }

      setPendingIdempotencyKey(null);
      setRedraftOpen(false);
      setEditMode(false);
      setMsg(
        res.message ||
          `Guide ${res.guide_id ?? currentGuide.id} approved and published (${res.status ?? 'approved'}).`
      );
      await onUpdated();
    } catch (e) {
      setFailedAction('approve');
      setErr(e);
    } finally {
      actionLockRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleGenerateGuide = async () => {
    if (actionLockRef.current) return;
    const sb = getSupabaseClient();
    if (!sb) return;
    const storedPhotos = batch.photos ?? [];
    if (storedPhotos.length < 2 || storedPhotos.some((p) => !p.storage_path)) {
      setErr(
        'Please upload and save at least 2 batch photos to Supabase Storage before generating an Expectation Guide.'
      );
      return;
    }
    actionLockRef.current = true;
    setBusy(true);
    setBusyAction('generate');
    setErr(null);
    setMsg(null);
    setFailedAction(null);
    try {
      const res = await runDraftGuideWithFallback(sb, { batch_id: batch.id });
      if (!res.ok) {
        setFailedAction('generate');
        setErr(
          res.message ||
            'Could not generate the Expectation Guide right now. Please try again.'
        );
        return;
      }
      setMsg(`Expectation Guide draft ${res.guide_id ?? ''} ready for review.`.trim());
      await onUpdated();
    } catch (e) {
      setFailedAction('generate');
      setErr(e);
    } finally {
      actionLockRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const submitChangeRequest = async () => {
    if (!currentGuide || !canRequestChanges || actionLockRef.current) return;
    const trimmedFeedback = redraftReason.trim();
    if (!trimmedFeedback) {
      setErr('Please enter the reason for requesting changes before submitting.');
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) return;

    actionLockRef.current = true;
    setBusy(true);
    setBusyAction('request_changes');
    setErr(null);
    setMsg(null);

    const idemKey =
      failedAction === 'request_changes' && pendingIdempotencyKey
        ? pendingIdempotencyKey
        : `changes_${currentGuide.id}_${randomHex8()}`;
    setPendingIdempotencyKey(idemKey);
    setFailedAction(null);

    try {
      const res = await runFarmerDecision(sb, {
        action: 'REQUEST_CHANGES',
        batch_id: batch.id,
        guide_id: currentGuide.id,
        feedback: trimmedFeedback,
        idempotency_key: idemKey,
      });

      if (!res.ok) {
        setFailedAction('request_changes');
        setErr(
          res.message ||
            'Could not submit your change request right now. Please try again.'
        );
        return;
      }

      setPendingIdempotencyKey(null);
      setRedraftOpen(false);
      setRedraftReason('');
      setMsg(
        `${res.message || 'Change request sent.'}${res.status ? ` (Guide status: ${res.status})` : ''}`
      );
      await onUpdated();
    } catch (e) {
      setFailedAction('request_changes');
      setErr(e);
    } finally {
      actionLockRef.current = false;
      setBusy(false);
      setBusyAction(null);
    }
  };

  const handleRedraft = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitChangeRequest();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="rg-batch" className="text-sm font-semibold text-[#1e341d]">
          Choose batch:
        </label>
        <select
          id="rg-batch"
          value={batch.id}
          onChange={(e) => setSelectedBatchId(e.target.value)}
          className="flex-1 max-w-md min-h-[48px] px-4 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-base font-medium"
        >
          {batches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.product?.name} · {b.batch_code} ({b.status})
            </option>
          ))}
        </select>
      </div>

      {/* Dynamic top notification */}
      {isPublishedGuide ? (
        <div
          role="status"
          className="rounded-2xl bg-[#e3ecd9] border border-[#1e341d]/30 p-4 text-sm text-[#1e341d] flex items-start gap-3"
        >
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-[#1e341d]" />
          <div className="space-y-1">
            <p className="font-semibold">Expectation Guide Published Successfully.</p>
            <p>
              Your guide has been approved and published. Shoppers can now view this Expectation Guide on the product page along with the product and batch information.
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 text-sm text-[#3d1a06] space-y-1">
          <p className="font-medium">
            Expectation Guide drafts are generated from your photos and details. Check every line before you approve. Shoppers only see approved guides.
          </p>
        </div>
      )}

      {Boolean(err) && (
        <ErrorBanner
          error={err}
          onRetry={
            !busy && failedAction === 'approve'
              ? () => void handleApproveAndPublish()
              : !busy && failedAction === 'request_changes'
              ? () => void submitChangeRequest()
              : !busy && (failedAction === 'generate' || !currentGuide)
              ? () => void handleGenerateGuide()
              : undefined
          }
        />
      )}
      {busy && (
        <div role="status" className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 text-sm font-medium text-[#1e341d]">
          {busyAction === 'approve'
            ? 'Submitting approval to farmer-decision workflow...'
            : busyAction === 'request_changes'
            ? 'Sending change request to farmer-decision workflow...'
            : busyAction === 'save'
            ? 'Saving draft edits...'
            : 'Generating Expectation Guide via draft-guide workflow...'}
        </div>
      )}
      {msg && !(isPublishedGuide && msg.toLowerCase().includes('approved and published')) && (
        <div role="status" className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 text-sm font-semibold text-[#1e341d] flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5" />
          <span>{msg}</span>
        </div>
      )}

      {!currentGuide ? (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-3">
          <p className="text-base text-[#3d1a06]">
            No guide draft exists for this batch yet.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleGenerateGuide}
            className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-60 cursor-pointer"
          >
            {busy ? 'Generating Expectation Guide...' : 'Draft guide now'}
          </button>
        </div>
      ) : isPublishedGuide ? (
        <div className="space-y-6">
          {/* Published guide record card */}
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
                    {batch.product?.name ?? 'Produce'}
                  </h2>
                  <StatusChip
                    kind="guide"
                    status={currentGuide.status}
                    labelOverride="Published"
                  />
                  <span className="px-2.5 py-1 rounded-lg bg-[#fcf6ec] border border-[#a89074]/40 text-xs font-semibold text-[#1e341d]">
                    v{currentGuide.version}
                  </span>
                </div>
                <p className="text-sm text-[#3d1a06]/85">
                  Published {publishedTimestamp ? formatDate(publishedTimestamp) : '—'} ·{' '}
                  {batch.batch_code}
                </p>
              </div>

              {isShopperVisibleBatch && (
                <Link
                  to={`/batch/${batch.id}`}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-2"
                >
                  <span>View shopper product page</span>
                  <ExternalLink className="w-4 h-4" />
                </Link>
              )}
            </div>

            <div className="rounded-xl bg-[#e3ecd9] border border-[#1e341d]/25 px-4 py-3 text-sm text-[#1e341d] flex items-start gap-2.5">
              <Eye className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {isShopperVisibleBatch
                  ? `Shopper visibility: Live on the product page for ${batch.product?.name ?? 'this produce'} (${batch.status === 'sold_out' ? 'batch marked sold out' : 'active listing'}).`
                  : `Guide status is Published. Shoppers see the guide on the product page once the batch status is active or sold out (current batch status: ${batch.status}).`}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-2">
                <div className="text-sm font-semibold text-[#1e341d]">
                  Batch photographs
                </div>
                <BatchPhotoGallery
                  photos={batch.photos}
                  produceName={batch.product?.name ?? 'Produce'}
                  category={batch.product?.category}
                  illustrative={batch.illustrative_data}
                />
              </div>

              <dl className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Product name
                  </dt>
                  <dd className="font-semibold text-[#1e341d] mt-0.5">
                    {batch.product?.name ?? 'Not listed'}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Product category
                  </dt>
                  <dd className="font-medium text-[#3d1a06] mt-0.5">
                    {batch.product?.category ?? 'Not listed'}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Product ID
                  </dt>
                  <dd className="font-mono text-xs text-[#3d1a06] mt-0.5 break-all">
                    {batch.product?.id ?? batch.product_id}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Batch ID &amp; code
                  </dt>
                  <dd className="font-mono text-xs text-[#3d1a06] mt-0.5 break-all">
                    {batch.batch_code} ({batch.id})
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Harvest date
                  </dt>
                  <dd className="font-medium text-[#3d1a06] mt-0.5">
                    {formatDate(batch.harvest_date)}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Quantity &amp; price
                  </dt>
                  <dd className="font-medium text-[#3d1a06] mt-0.5 tabular-nums">
                    {batch.stock_qty} {batch.product?.unit ?? ''} ·{' '}
                    {formatProduceUnit(batch.price, batch.product?.unit ?? 'kg')}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Expectation Guide ID
                  </dt>
                  <dd className="font-mono text-xs text-[#3d1a06] mt-0.5 break-all">
                    {currentGuide.id}
                  </dd>
                </div>
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-3">
                  <dt className="text-xs font-semibold uppercase tracking-wide text-[#1e341d]/80">
                    Version &amp; published date
                  </dt>
                  <dd className="font-medium text-[#3d1a06] mt-0.5">
                    v{currentGuide.version} ·{' '}
                    {publishedTimestamp ? formatDate(publishedTimestamp) : 'Not listed'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Approved Expectation Guide structured breakdown */}
          <GuideCard
            guide={currentGuide}
            produceName={batch.product?.name ?? 'Produce'}
            harvestDate={batch.harvest_date}
            farm={batch.farm}
          />

          <ComparisonPanels
            produceName={batch.product?.name ?? 'Produce'}
            category={batch.product?.category}
            photos={batch.photos}
            standard={standard}
            comparisonSummary={comparisonSummary || undefined}
            illustrative={batch.illustrative_data}
          />

          {currentGuide.draft_text && (
            <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 space-y-2">
              <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                Expectation Guide
              </h3>
              <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/35 p-4 text-sm text-[#3d1a06] leading-relaxed whitespace-pre-line">
                {currentGuide.draft_text}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Photos vs Store look */}
          <div className="lg:col-span-5 space-y-4">
            <div className="space-y-2">
              <div className="text-sm font-semibold text-[#1e341d]">Your photos</div>
              <BatchPhotoGallery
                photos={batch.photos}
                produceName={batch.product?.name ?? 'Produce'}
                category={batch.product?.category}
                illustrative={batch.illustrative_data}
              />
            </div>
            <div className="space-y-2">
              <div className="text-sm font-semibold text-[#1e341d]">Store look reference (washed &amp; shiny)</div>
              <PlaceholderImage
                produceName={batch.product?.name ?? 'Produce'}
                category={batch.product?.category}
                variant="store"
                subtitle={standard?.standard_text || 'Uniform retail reference'}
                className="aspect-[4/3] w-full"
              />
              <p className="text-xs text-[#3d1a06]/80">
                {standard?.standard_text || 'Uniform retail reference'}
              </p>
            </div>
          </div>

          {/* Right: Editable guide fields */}
          <div className="lg:col-span-7 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  Guide v{currentGuide.version}
                </h3>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#fcf6ec] border border-[#a89074]/40 text-[#3d1a06]">
                  {currentGuide.id}
                </span>
                <span className="font-mono text-xs text-[#3d1a06]/75">
                  {batch.batch_code} ({batch.id})
                </span>
                <StatusChip kind="guide" status={currentGuide.status} />
              </div>

              {currentGuide.status === 'draft' && (
                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  className="min-h-[48px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm font-semibold text-[#1e341d] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Edit3 className="w-4 h-4" />
                  <span>{editMode ? 'Done editing' : 'Edit'}</span>
                </button>
              )}
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label htmlFor="rg-wte" className="block font-semibold text-[#1e341d] mb-1">
                  What to expect (one bullet per line)
                </label>
                <textarea
                  id="rg-wte"
                  rows={3}
                  disabled={!editMode}
                  value={whatToExpectText}
                  onChange={(e) => setWhatToExpectText(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rg-days" className="block font-semibold text-[#1e341d] mb-1">
                    Shelf life in days
                  </label>
                  <input
                    id="rg-days"
                    type="number"
                    min={1}
                    max={30}
                    disabled={!editMode}
                    value={shelfLife}
                    onChange={(e) => setShelfLife(e.target.value)}
                    className="w-full min-h-[48px] px-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                  />
                </div>
                <div>
                  <label htmlFor="rg-storage" className="block font-semibold text-[#1e341d] mb-1">
                    Storage
                  </label>
                  <input
                    id="rg-storage"
                    type="text"
                    disabled={!editMode}
                    value={storage}
                    onChange={(e) => setStorage(e.target.value)}
                    className="w-full min-h-[48px] px-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="rg-comp" className="block font-semibold text-[#1e341d] mb-1">
                  This batch vs Store look sentence
                </label>
                <input
                  id="rg-comp"
                  type="text"
                  disabled={!editMode}
                  value={comparisonSummary}
                  onChange={(e) => setComparisonSummary(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                />
              </div>

              <div>
                <label htmlFor="rg-looks" className="block font-semibold text-[#1e341d] mb-1">
                  What this batch looks like
                </label>
                <textarea
                  id="rg-looks"
                  rows={2}
                  disabled={!editMode}
                  value={looksLike}
                  onChange={(e) => setLooksLike(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                />
              </div>

              <div>
                <label htmlFor="rg-know" className="block font-semibold text-[#1e341d] mb-1">
                  What to know
                </label>
                <textarea
                  id="rg-know"
                  rows={2}
                  disabled={!editMode}
                  value={whatToKnow}
                  onChange={(e) => setWhatToKnow(e.target.value)}
                  className="w-full p-3 rounded-xl bg-[#fcf6ec] border border-[#a89074] disabled:opacity-80"
                />
              </div>

              {currentGuide.draft_text && (
                <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 text-sm text-[#3d1a06]/95 space-y-2">
                  <div className="font-semibold text-[#1e341d]">Expectation Guide</div>
                  <div className="leading-relaxed whitespace-pre-line">{currentGuide.draft_text}</div>
                </div>
              )}
            </div>

            {canRequestChanges && (
              <div className="flex flex-wrap gap-3 pt-2">
                {editMode && isDraftGuide && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveEdits}
                    className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#1e341d] text-[#1e341d] font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'save' ? 'Saving...' : 'Save changes'}
                  </button>
                )}

                {isDraftGuide && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleApproveAndPublish}
                    className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    <span>
                      {busyAction === 'approve'
                        ? 'Approving & publishing...'
                        : 'Approve and publish'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setErr(null);
                    setRedraftOpen((v) => !v);
                  }}
                  className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#3d1a06] font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Ask for a new draft</span>
                </button>

                {isPendingReviewGuide && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGenerateGuide}
                    className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#e3ecd9] border border-[#1e341d]/30 text-[#1e341d] font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    <Sprout className="w-4 h-4" />
                    <span>
                      {busyAction === 'generate'
                        ? 'Generating new draft...'
                        : 'Generate new draft'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {redraftOpen && canRequestChanges && (
              <form
                noValidate
                onSubmit={handleRedraft}
                className="rounded-xl bg-[#fcf6ec] border border-[#a89074] p-4 space-y-3"
              >
                <label htmlFor="rg-redraft" className="block text-sm font-medium text-[#1e341d]">
                  Reason for requesting changes
                </label>
                <textarea
                  id="rg-redraft"
                  rows={2}
                  value={redraftReason}
                  onChange={(e) => setRedraftReason(e.target.value)}
                  placeholder="Describe what needs to change (for example, make storage instructions clearer)."
                  className="w-full p-3 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-sm"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[48px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {busyAction === 'request_changes'
                      ? 'Submitting change request...'
                      : 'Submit change request'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRedraftOpen(false)}
                    className="min-h-[48px] px-4 py-2 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-[#3d1a06] font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Version history */}
      {guidesSorted.length > 0 && (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-3">
          <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">Version history</h3>
          <div className="space-y-2">
            {guidesSorted.map((g) => (
              <div
                key={g.id}
                className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div className="flex items-center gap-2">
                  <span className="font-bold">v{g.version}</span>
                  <StatusChip kind="guide" status={g.status} />
                  {g.redraft_reason && (
                    <span className="text-xs text-[#3d1a06]/80">· {g.redraft_reason}</span>
                  )}
                </div>
                <span className="text-xs text-[#3d1a06]/75">
                  {g.published_at
                    ? `Published ${formatDate(g.published_at)}`
                    : g.approved_at
                    ? `Approved ${formatDate(g.approved_at)}`
                    : `Created ${formatDate(g.created_at)}`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FarmOrdersPanel({
  orders,
  onUpdated,
}: {
  orders: OrderWithItems[];
  onUpdated: () => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cannotDeliverId, setCannotDeliverId] = useState<string | null>(null);
  const [reason, setReason] = useState('Weather');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);

  const moveStatus = async (orderId: string, nextStatus: string) => {
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusyId(orderId);
    setErr(null);
    setMsg(null);
    const { error: rpcErr } = await sb.rpc('farmer_set_order_status', {
      p_order_id: orderId,
      p_status: nextStatus,
    });
    setBusyId(null);
    if (rpcErr) {
      setErr(rpcErr);
      return;
    }
    setMsg(`Order ${orderId} updated.`);
    await onUpdated();
  };

  const handleCannotDeliver = async (e: React.FormEvent, orderId: string) => {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusyId(orderId);
    setErr(null);
    const { error: rpcErr } = await sb.rpc('farmer_cannot_deliver', {
      p_order_id: orderId,
      p_reason: reason,
    });
    setBusyId(null);
    if (rpcErr) {
      setErr(rpcErr);
      return;
    }
    setCannotDeliverId(null);
    setMsg('Order cancelled for non-delivery. You will not be penalised.');
    await onUpdated();
  };

  const rejectedOrders = orders.filter((o) => o.status === 'rejected');

  return (
    <div className="space-y-6">
      <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">Farm orders</h2>

      {Boolean(err) && <ErrorBanner error={err} />}
      {msg && (
        <div role="status" className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-4 text-sm font-medium text-[#1e341d]">
          {msg}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 text-center">
          No incoming orders for your batches yet.
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((o) => {
            const nextAction =
              o.status === 'placed'
                ? { label: 'Confirm', next: 'confirmed' }
                : o.status === 'confirmed'
                ? { label: 'Packed', next: 'packed' }
                : o.status === 'packed'
                ? { label: 'Out for delivery', next: 'out_for_delivery' }
                : o.status === 'out_for_delivery'
                ? { label: 'Delivered', next: 'delivered' }
                : null;

            return (
              <div
                key={o.id}
                className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-mono font-bold text-[#1e341d]">{o.id}</div>
                    <div className="text-sm text-[#3d1a06]/85">
                      Delivery: {formatDate(o.delivery_date)} · {formatSlotLabel(o.delivery_slot)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusChip kind="order" status={o.status} />
                    <span className="font-bold text-[#1e341d] tabular-nums">
                      {formatINR(o.total_amount)}
                    </span>
                  </div>
                </div>

                <ul className="text-sm space-y-1">
                  {o.items.map((it) => (
                    <li key={it.id}>
                      {it.batch?.product?.name ?? it.batch_id} × {it.quantity}{' '}
                      {it.batch?.product?.unit ?? ''} ({it.batch?.batch_code})
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-3">
                  {nextAction && (
                    <button
                      type="button"
                      disabled={busyId === o.id}
                      onClick={() => moveStatus(o.id, nextAction.next)}
                      className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Truck className="w-4 h-4" />
                      <span>{nextAction.label}</span>
                    </button>
                  )}

                  {!['delivered', 'cancelled', 'rejected'].includes(o.status) && (
                    <button
                      type="button"
                      onClick={() =>
                        setCannotDeliverId((cur) => (cur === o.id ? null : o.id))
                      }
                      className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a8431f] text-[#a8431f] font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <AlertTriangle className="w-4 h-4" />
                      <span>I cannot deliver</span>
                    </button>
                  )}
                </div>

                {cannotDeliverId === o.id && (
                  <form
                    onSubmit={(e) => handleCannotDeliver(e, o.id)}
                    className="rounded-xl bg-[#fcf6ec] border border-[#a8431f]/40 p-4 space-y-3"
                  >
                    <label htmlFor={`cd-${o.id}`} className="block text-sm font-medium">
                      Reason (you will not be penalised)
                    </label>
                    <select
                      id={`cd-${o.id}`}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="w-full min-h-[48px] px-3 rounded-xl bg-[#f7e7d0] border border-[#a89074]"
                    >
                      <option value="Weather">Weather</option>
                      <option value="Crop damage">Crop damage</option>
                      <option value="Transport issue">Transport issue</option>
                      <option value="Other">Other</option>
                    </select>
                    <button
                      type="submit"
                      disabled={busyId === o.id}
                      className="min-h-[48px] px-5 py-2 rounded-xl bg-[#a8431f] text-[#fcf6ec] font-semibold cursor-pointer"
                    >
                      Confirm cannot deliver
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Rejected at the door summary */}
      <div className="rounded-2xl bg-[#f6dcc8] border border-[#a89074]/50 p-5 space-y-3">
        <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
          Rejected at the door
        </h3>
        <p className="text-sm text-[#3d1a06]">
          Rejections are recorded separately from refunds.
        </p>
        {rejectedOrders.length === 0 ? (
          <p className="text-sm text-[#3d1a06]/80">No orders rejected at the door.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {rejectedOrders.map((ro) => (
              <li
                key={ro.id}
                className="rounded-xl bg-[#fcf6ec] px-4 py-3 flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  <span className="font-mono font-bold">{ro.id}</span> · Reason:{' '}
                  <strong>{ro.rejection_reason || 'Not listed'}</strong>
                </span>
                {ro.items[0] && (
                  <Link
                    to={`/batch/${ro.items[0].batch_id}`}
                    className="text-xs font-semibold text-[#1e341d] underline"
                  >
                    View batch guide
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
