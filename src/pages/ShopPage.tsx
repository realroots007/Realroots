import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  CheckCircle2,
  Filter,
  Images,
  MapPin,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { useBasket } from '../context/BasketContext';
import { PREVIEW_BATCHES, PREVIEW_FARMS, PREVIEW_PRODUCTS } from '../data/previewFixtures';
import {
  daysSinceHarvest,
  formatDate,
  formatProduceUnit,
  formatRelativeHarvest,
  isMissingRelationOrFunctionError,
} from '../lib/formatters';
import { runRecommendWithFallback } from '../lib/aiFallback';
import { resolveGuideContent } from '../lib/guideContent';
import { getSignedStorageUrl, getSupabaseClient } from '../lib/supabase';
import {
  fetchBatchesWithRelations,
  getValidBatchPhotos,
  isEligibleShopBatchStatus,
  isOrderableBatchStatus,
  selectLatestPublishedGuide,
  selectPrimaryBatchPhoto,
} from '../lib/supabaseQueries';
import { BatchWithDetails, Farm, ProduceCategory, Product } from '../types/database';
import {
  BatchPhotoGallery,
  BatchPhotoView,
  ErrorBanner,
  PageSkeleton,
  StatusChip,
} from '../components/SharedUI';

const CATEGORIES: ProduceCategory[] = [
  'Root Vegetable',
  'Fruit Vegetable',
  'Leafy Green',
  'Vegetable',
  'Herb',
];

interface RecItem {
  batch: BatchWithDetails;
  reason: string;
}

export function ShopPage() {
  const { mode, profile } = useAuth();
  const { addItem } = useBasket();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [batches, setBatches] = useState<BatchWithDetails[]>([]);
  const [farms, setFarms] = useState<Farm[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [recs, setRecs] = useState<RecItem[]>([]);
  const [usingSampleFallback, setUsingSampleFallback] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [locationText, setLocationText] = useState('Delhi');
  const [editingLocation, setEditingLocation] = useState(false);
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedFarms, setSelectedFarms] = useState<string[]>(() => {
    const f = searchParams.get('farm');
    return f ? [f] : [];
  });
  const [harvestWindow, setHarvestWindow] = useState<'all' | 'today' | '2' | '5'>('all');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'freshest' | 'price_asc'>('freshest');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [galleryBatch, setGalleryBatch] = useState<BatchWithDetails | null>(null);

  const urlSearchKey = searchParams.toString();
  useEffect(() => {
    const farmParam = searchParams.get('farm');
    const qParam = searchParams.get('q');
    setSelectedFarms(farmParam ? [farmParam] : []);
    setSearch(qParam ?? '');
  }, [urlSearchKey, searchParams]);

  const resetAllFilters = useCallback(() => {
    setSearch('');
    setSelectedCategories([]);
    setSelectedFarms([]);
    setHarvestWindow('all');
    setInStockOnly(false);
    if (searchParams.toString()) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadShop = useCallback(async () => {
    setLoading(true);
    setError(null);
    setUsingSampleFallback(false);

    if (mode !== 'connected') {
      setBatches(PREVIEW_BATCHES);
      setFarms(PREVIEW_FARMS);
      setProducts(PREVIEW_PRODUCTS);
      setRecs([]);
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }

    try {
      const [batchesRes, farmsRes, productsRes] = await Promise.all([
        fetchBatchesWithRelations(sb, {
          orderBy: 'harvest_date',
          include: ['product', 'farm', 'photos', 'guides'],
        }),
        sb.from('farms').select('*').order('id'),
        sb.from('products').select('*').order('id'),
      ]);

      if (batchesRes.error && !isMissingRelationOrFunctionError(batchesRes.error)) {
        throw batchesRes.error;
      }
      if (farmsRes.error && !isMissingRelationOrFunctionError(farmsRes.error)) {
        throw farmsRes.error;
      }
      if (productsRes.error && !isMissingRelationOrFunctionError(productsRes.error)) {
        throw productsRes.error;
      }

      const raw = (batchesRes.data ?? []) as Array<
        BatchWithDetails & { guides?: BatchWithDetails['guides'] }
      >;
      const loadedFarms = (farmsRes.data ?? []) as Farm[];
      const loadedProducts = (productsRes.data ?? []) as Product[];
      const farmById = new Map(loadedFarms.map((f) => [f.id, f]));
      const productById = new Map(loadedProducts.map((p) => [p.id, p]));

      // Enforce non-negotiable rules:
      // 1. Only batches with an approved/published guide (and not closed/needs_attention)
      // 2. Only batches for which at least one batch photo has been uploaded
      const candidateList: BatchWithDetails[] = raw
        .map((b) => {
          const approvedGuide = selectLatestPublishedGuide(b.guides);
          const validPhotos = getValidBatchPhotos(b.photos);
          return {
            ...b,
            photos: validPhotos,
            product: b.product ?? productById.get(b.product_id),
            farm: b.farm ?? farmById.get(b.farm_id),
            approved_guide: approvedGuide,
          };
        })
        .filter(
          (b) =>
            isEligibleShopBatchStatus(b.status, Boolean(b.approved_guide)) &&
            (b.photos?.length ?? 0) > 0
        );

      const approvedList = (
        await Promise.all(
          candidateList.map(async (b) => {
            const primary = selectPrimaryBatchPhoto(b.photos);
            if (!primary) return null;
            const signed = await getSignedStorageUrl('batch-photos', primary.storage_path);
            if (primary.storage_path.startsWith('sample_images/')) {
              return signed ? b : null;
            }
            return b;
          })
        )
      ).filter((b): b is BatchWithDetails => Boolean(b));

      setFarms(loadedFarms.length > 0 ? loadedFarms : PREVIEW_FARMS);
      setProducts(loadedProducts.length > 0 ? loadedProducts : PREVIEW_PRODUCTS);

      setBatches(approvedList);
      setUsingSampleFallback(false);

      // Shopper preferences & recommendations
      if (profile && profile.role === 'shopper') {
        const { data: pref } = await sb
          .from('shopper_preferences')
          .select('location')
          .eq('profile_id', profile.id)
          .maybeSingle();
        if (pref?.location) setLocationText(pref.location);

        const recItems = await runRecommendWithFallback(sb, profile.id);
        if (recItems.length > 0) {
          const mapped = recItems
            .map((r) => {
              const found = approvedList.find((b) => b.id === r.batch_id);
              return found ? { batch: found, reason: r.reason } : null;
            })
            .filter((x): x is RecItem => Boolean(x));
          setRecs(mapped.slice(0, 4));
        } else {
          setRecs([]);
        }
      } else {
        setRecs([]);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [mode, profile]);

  useEffect(() => {
    loadShop();
  }, [loadShop]);

  const handleSaveLocation = async () => {
    setEditingLocation(false);
    const trimmed = locationText.trim() || 'Delhi';
    setLocationText(trimmed);
    if (mode === 'connected' && profile?.role === 'shopper') {
      const sb = getSupabaseClient();
      if (sb) {
        await sb.from('shopper_preferences').upsert(
          {
            id: `pref_${profile.id}`,
            profile_id: profile.id,
            location: trimmed,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'profile_id' }
        );
      }
    }
  };

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const toggleFarm = (farmId: string) => {
    setSelectedFarms((prev) =>
      prev.includes(farmId) ? prev.filter((f) => f !== farmId) : [...prev, farmId]
    );
  };

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches
      .filter((b) => {
        if (q) {
          const matchName = b.product?.name?.toLowerCase().includes(q);
          const matchFarm = b.farm?.name?.toLowerCase().includes(q);
          const matchCode = b.batch_code.toLowerCase().includes(q);
          if (!matchName && !matchFarm && !matchCode) return false;
        }
        if (selectedCategories.length > 0 && !selectedCategories.includes(b.product?.category ?? '')) {
          return false;
        }
        if (selectedFarms.length > 0 && !selectedFarms.includes(b.farm_id)) {
          return false;
        }
        if (inStockOnly && (b.status === 'sold_out' || b.stock_qty <= 0)) {
          return false;
        }
        if (harvestWindow !== 'all') {
          const days = daysSinceHarvest(b.harvest_date);
          if (days === null) return false;
          if (harvestWindow === 'today' && days > 0) return false;
          if (harvestWindow === '2' && days > 2) return false;
          if (harvestWindow === '5' && days > 5) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'price_asc') return a.price - b.price;
        return (b.harvest_date ?? '').localeCompare(a.harvest_date ?? '');
      });
  }, [batches, search, selectedCategories, selectedFarms, inStockOnly, harvestWindow, sortBy]);

  const productsWithPhotos = useMemo(
    () => products.filter((prod) => batches.some((b) => b.product_id === prod.id)),
    [products, batches]
  );

  const handleAddToBag = useCallback(
    (batch: BatchWithDetails) => {
      const isSoldOut = batch.status === 'sold_out' || batch.stock_qty <= 0;
      if (isSoldOut) return;
      addItem(batch.id, 1, Math.max(1, Math.floor(batch.stock_qty)));
      navigate('/basket');
    },
    [addItem, navigate]
  );

  const FilterControls = (
    <div className="space-y-6">
      <div>
        <h3 className="text-sm font-bold text-[#1e341d] mb-2.5">Category</h3>
        <div className="space-y-1.5">
          {CATEGORIES.map((cat) => {
            const catCount = batches.filter((b) => b.product?.category === cat).length;
            return (
              <label key={cat} className="flex items-center justify-between gap-2 min-h-[40px] cursor-pointer text-sm">
                <span className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={selectedCategories.includes(cat)}
                    onChange={() => toggleCategory(cat)}
                    className="w-4 h-4 accent-[#1e341d]"
                  />
                  <span>{cat}</span>
                </span>
                <span className="text-xs text-[#3d1a06]/65 tabular-nums">{catCount}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <h3 className="text-sm font-bold text-[#1e341d] mb-2.5">Farm</h3>
        <div className="space-y-1.5">
          {farms.map((farm) => {
            const farmCount = batches.filter((b) => b.farm_id === farm.id).length;
            return (
              <label key={farm.id} className="flex items-center justify-between gap-2 min-h-[40px] cursor-pointer text-sm">
                <span className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={selectedFarms.includes(farm.id)}
                    onChange={() => toggleFarm(farm.id)}
                    className="w-4 h-4 accent-[#1e341d]"
                  />
                  <span>
                    {farm.name}
                    {farm.verification_status === 'verified' ? '' : ' (Pending)'}
                  </span>
                </span>
                <span className="text-xs text-[#3d1a06]/65 tabular-nums">{farmCount}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <h3 className="text-sm font-bold text-[#1e341d] mb-2.5">Harvested</h3>
        <div className="space-y-1.5">
          {[
            { value: 'all', label: 'Any harvest date' },
            { value: 'today', label: 'Today' },
            { value: '2', label: 'Last 2 days' },
            { value: '5', label: 'Last 5 days' },
          ].map((opt) => (
            <label key={opt.value} className="flex items-center gap-2.5 min-h-[40px] cursor-pointer text-sm">
              <input
                type="radio"
                name="harvest-window"
                checked={harvestWindow === opt.value}
                onChange={() => setHarvestWindow(opt.value as 'all' | 'today' | '2' | '5')}
                className="w-4 h-4 accent-[#1e341d]"
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      <label className="flex items-center justify-between min-h-[44px] cursor-pointer text-sm font-medium">
        <span>In stock only</span>
        <input
          type="checkbox"
          checked={inStockOnly}
          onChange={(e) => setInStockOnly(e.target.checked)}
          className="w-5 h-5 accent-[#1e341d]"
        />
      </label>

      {(search.trim() !== '' || selectedCategories.length > 0 || selectedFarms.length > 0 || harvestWindow !== 'all' || inStockOnly) && (
        <button
          type="button"
          onClick={resetAllFilters}
          className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm font-medium text-[#1e341d] cursor-pointer"
        >
          Clear filters
        </button>
      )}
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      {/* Header */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
              This week&apos;s batches
            </h1>
            <p className="text-base text-[#3d1a06]/90 mt-1">
              Straight from local farms, with a guide to what to expect.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {editingLocation ? (
              <div className="flex items-center gap-2">
                <label htmlFor="shop-loc" className="sr-only">
                  Delivery location
                </label>
                <input
                  id="shop-loc"
                  type="text"
                  value={locationText}
                  onChange={(e) => setLocationText(e.target.value)}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm w-36"
                />
                <button
                  type="button"
                  onClick={handleSaveLocation}
                  className="min-h-[44px] px-4 py-1.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-medium cursor-pointer"
                >
                  Save
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingLocation(true)}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f7e7d0] border border-[#a89074]/50 text-sm font-medium text-[#1e341d] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MapPin className="w-4 h-4" />
                <span>{locationText}</span>
              </button>
            )}
          </div>
        </div>

        {/* Search + Sort + Mobile filter trigger */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <label htmlFor="shop-search" className="sr-only">
              Search produce or farms
            </label>
            <Search className="w-4 h-4 text-[#3d1a06]/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="shop-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search carrots, spinach, tomatoes..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-base text-[#3d1a06]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="shop-sort" className="sr-only">
              Sort batches
            </label>
            <select
              id="shop-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'freshest' | 'price_asc')}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-sm font-medium text-[#1e341d]"
            >
              <option value="freshest">Sort: Freshest harvest</option>
              <option value="price_asc">Sort: Price low to high</option>
            </select>

            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="lg:hidden min-h-[44px] px-4 py-2 rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-sm font-medium text-[#1e341d] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Filters</span>
            </button>
          </div>
        </div>
      </div>

      {Boolean(error) && <ErrorBanner error={error} onRetry={loadShop} />}

      {usingSampleFallback && !loading && (
        <div className="rounded-2xl bg-[#f6dcc8] border border-[#a89074]/50 px-4 py-3 text-sm text-[#3d1a06]">
          Showing sample harvest batches while your connected Supabase store has no live batches published yet.
        </div>
      )}

      {/* Signed-in shopper recommendations strip */}
      {!loading && recs.length > 0 && (
        <section aria-label="In season near you" className="rounded-2xl bg-[#e3ecd9]/70 border border-[#a89074]/40 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
              In season near you
            </h2>
            <span className="text-xs text-[#3d1a06]/80">{locationText}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {recs.map(({ batch, reason }) => {
              const recPrimaryPhoto = selectPrimaryBatchPhoto(batch.photos);
              return (
                <Link
                  key={batch.id}
                  to={`/batch/${batch.id}`}
                  onClick={() => {
                    const sb = getSupabaseClient();
                    if (sb) {
                      sb.rpc('log_event', {
                        p_name: 'recommendation_click',
                        p_entity_type: 'batch',
                        p_entity_id: batch.id,
                        p_metadata: {},
                      });
                    }
                  }}
                  className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-3 flex flex-col justify-between gap-2.5 hover:border-[#1e341d]"
                >
                  <div className="space-y-2">
                    <BatchPhotoView
                      photo={recPrimaryPhoto}
                      produceName={batch.product?.name ?? 'Produce'}
                      category={batch.product?.category}
                      className="aspect-[4/3] w-full"
                    />
                    <div>
                      <div className="font-serif-brand text-lg font-bold text-[#1e341d]">
                        {batch.product?.name}
                      </div>
                      <div className="text-xs text-[#3d1a06]/80">
                        {batch.farm?.name} · {formatProduceUnit(batch.price, batch.product?.unit)}
                      </div>
                      <p className="text-xs text-[#1e341d] mt-1">{reason}</p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#1e341d] underline">
                    Expectation guide
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {loading ? (
        <PageSkeleton />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Desktop Left Filter Column */}
          <aside className="hidden lg:block lg:col-span-3 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5">
            <div className="flex items-center gap-2 mb-4 pb-3 border-b border-[#a89074]/40">
              <Filter className="w-4 h-4 text-[#1e341d]" />
              <h2 className="font-serif-brand text-lg font-bold text-[#1e341d]">Filters</h2>
            </div>
            {FilterControls}
          </aside>

          {/* Batch Grid */}
          <div className="lg:col-span-9 space-y-6">
            {filteredBatches.length === 0 ? (
              <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-8 text-center space-y-3">
                <p className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  {batches.length === 0
                    ? 'No products with uploaded batch photos are available right now.'
                    : 'No active batches for that selection right now.'}
                </p>
                <p className="text-sm text-[#3d1a06]/85">
                  {batches.length === 0
                    ? 'Products appear here once batch photos are uploaded and their expectation guide is approved.'
                    : `Try showing all ${batches.length} available batches.`}
                </p>
                {batches.length > 0 && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-medium cursor-pointer"
                  >
                    Show all available batches
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                {filteredBatches.map((batch) => {
                  const isSoldOut = batch.status === 'sold_out' || batch.stock_qty <= 0;
                  const validPhotos = getValidBatchPhotos(batch.photos);
                  const primaryPhoto = selectPrimaryBatchPhoto(validPhotos);
                  const unit = batch.product?.unit ?? 'kg';
                  const guide = batch.approved_guide;
                  const resolvedGuide = guide ? resolveGuideContent(guide) : null;
                  const shelfLife = resolvedGuide?.shelfLifeDays ?? null;
                  const shortSummary =
                    resolvedGuide?.looksLike ||
                    resolvedGuide?.comparisonSummary ||
                    resolvedGuide?.whatToExpect[0] ||
                    batch.farmer_notes ||
                    null;
                  const availabilityLabel = isSoldOut
                    ? 'Sold out'
                    : batch.stock_qty < 5
                    ? 'Low stock'
                    : 'In stock';

                  return (
                    <article
                      key={batch.id}
                      className={`rounded-2xl border border-[#a89074]/40 p-4 flex flex-col justify-between gap-4 transition-colors ${
                        isSoldOut ? 'bg-[#f7e7d0]/60 opacity-85' : 'bg-[#f7e7d0] hover:border-[#1e341d]/55'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="relative group">
                          <Link
                            to={`/batch/${batch.id}`}
                            aria-label={`View ${batch.product?.name ?? 'Produce'} batch details and expectation guide`}
                            className="block rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1e341d]"
                          >
                            <BatchPhotoView
                              photo={primaryPhoto}
                              produceName={batch.product?.name ?? 'Produce'}
                              category={batch.product?.category}
                              illustrative={batch.illustrative_data}
                              className="aspect-[4/3] w-full"
                            />
                          </Link>

                          {validPhotos.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setGalleryBatch(batch)}
                              aria-label={`View all ${validPhotos.length} batch photographs for ${batch.product?.name ?? 'Produce'}`}
                              className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1e341d]/85 text-[#fcf6ec] text-[11px] font-semibold shadow-sm hover:bg-[#1e341d] cursor-pointer"
                            >
                              <Images className="w-3.5 h-3.5" />
                              <span className="tabular-nums">1 / {validPhotos.length} photos</span>
                            </button>
                          )}
                        </div>

                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs text-[#1e341d] font-semibold">
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#1e341d]" />
                              <span>Farmer Approved – What to Expect</span>
                            </span>
                            {batch.product?.category && (
                              <span className="text-[11px] font-medium text-[#3d1a06]/75">
                                {batch.product.category}
                              </span>
                            )}
                          </div>

                          <div>
                            <Link
                              to={`/batch/${batch.id}`}
                              className="font-serif-brand text-xl font-bold text-[#1e341d] leading-snug hover:underline"
                            >
                              {batch.product?.name ?? 'Produce'}
                            </Link>
                            <div className="text-xs text-[#3d1a06]/85 mt-0.5">
                              {batch.farm?.name ?? 'Local farm'}
                              {batch.farm?.location ? ` · ${batch.farm.location}` : ''}
                              {batch.farm?.verification_status === 'verified' ? ' · Verified farm' : ''}
                            </div>
                            <div className="text-[11px] text-[#3d1a06]/75 mt-0.5 font-mono">
                              Batch {batch.id}
                              {batch.batch_code ? ` · ${batch.batch_code}` : ''}
                            </div>
                          </div>

                          {shortSummary && (
                            <p className="text-xs text-[#3d1a06]/90 leading-relaxed line-clamp-2">
                              {shortSummary}
                            </p>
                          )}

                          {resolvedGuide && (
                            <details className="rounded-xl border border-[#a89074]/35 bg-[#fcf6ec]/80 px-3 py-2 text-xs text-[#3d1a06]">
                              <summary className="cursor-pointer font-semibold text-[#1e341d]">
                                View full expectation details
                              </summary>
                              <div className="mt-2 space-y-2 leading-relaxed">
                                {resolvedGuide.comparisonSummary && (
                                  <p><strong>Compared with store look:</strong> {resolvedGuide.comparisonSummary}</p>
                                )}
                                {resolvedGuide.whatToExpect.length > 0 && (
                                  <div>
                                    <strong>Natural variation:</strong>
                                    <ul className="list-disc pl-4 mt-1 space-y-0.5">
                                      {resolvedGuide.whatToExpect.map((item, index) => <li key={index}>{item}</li>)}
                                    </ul>
                                  </div>
                                )}
                                {resolvedGuide.freshnessSummary && (
                                  <p><strong>Freshness:</strong> {resolvedGuide.freshnessSummary}</p>
                                )}
                                {resolvedGuide.shelfLifeDays && (
                                  <p><strong>Estimated shelf life:</strong> About {resolvedGuide.shelfLifeDays} days under the stated storage conditions.</p>
                                )}
                                {resolvedGuide.storageInstructions && (
                                  <p><strong>Storage:</strong> {resolvedGuide.storageInstructions}</p>
                                )}
                                {resolvedGuide.whatToKnow && (
                                  <p><strong>What to know:</strong> {resolvedGuide.whatToKnow}</p>
                                )}
                              </div>
                            </details>
                          )}

                          <div className="flex items-baseline justify-between gap-2 pt-0.5 border-t border-[#a89074]/30">
                            <span className="text-lg font-bold text-[#1e341d] tabular-nums">
                              {formatProduceUnit(batch.price, unit)}
                            </span>
                            <span
                              className={`text-xs font-semibold tabular-nums ${
                                isSoldOut || batch.stock_qty < 5 ? 'text-[#a8431f]' : 'text-[#1e341d]'
                              }`}
                            >
                              {availabilityLabel} · {batch.stock_qty} {unit}
                            </span>
                          </div>

                          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl bg-[#fcf6ec]/90 border border-[#a89074]/30 p-2.5 text-xs text-[#3d1a06]">
                            <div>
                              <dt className="font-semibold text-[#1e341d]">Harvested</dt>
                              <dd className="mt-0.5">
                                {formatDate(batch.harvest_date)}
                                <span className="block text-[11px] text-[#3d1a06]/70">
                                  {formatRelativeHarvest(batch.harvest_date)}
                                </span>
                              </dd>
                            </div>
                            <div>
                              <dt className="font-semibold text-[#1e341d]">Available</dt>
                              <dd className="mt-0.5">
                                {batch.available_from ? formatDate(batch.available_from) : 'Available now'}
                                {shelfLife ? (
                                  <span className="block text-[11px] text-[#3d1a06]/70 tabular-nums">
                                    Keeps ~{shelfLife} days
                                  </span>
                                ) : null}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <Link
                          to={`/batch/${batch.id}`}
                          className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#1e341d] text-[#1e341d] text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#e3ecd9] whitespace-nowrap"
                        >
                          <BookOpen className="w-4 h-4 shrink-0" />
                          <span>Expectation guide</span>
                        </Link>

                        <button
                          type="button"
                          disabled={isSoldOut}
                          onClick={() => handleAddToBag(batch)}
                          className="min-h-[44px] px-3 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <ShoppingBag className="w-4 h-4 shrink-0" />
                          <span>{isSoldOut ? 'Sold out' : 'Add to bag'}</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <div className="rounded-xl bg-[#e3ecd9]/60 border border-[#a89074]/40 px-4 py-3 text-sm text-[#1e341d] text-center">
              Natural variation is normal. Every batch has a guide that tells you what to expect before you buy.
            </div>
          </div>
        </div>
      )}

      {/* Verified Partner Farms Directory */}
      {!loading && farms.filter((f) => f.verification_status === 'verified').length > 0 && (
        <section id="verified-farms" aria-label="Verified local farms" className="space-y-4 pt-2 scroll-mt-24">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
                Verified farms ({farms.filter((f) => f.verification_status === 'verified').length})
              </h2>
              <p className="text-sm text-[#3d1a06]/85">
                Direct-from-farm partners supplying seasonal harvests. Select a farm with active batches to filter.
              </p>
            </div>
            {selectedFarms.length > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="text-xs font-semibold text-[#1e341d] underline cursor-pointer"
              >
                Show all farms
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {farms
              .filter((f) => f.verification_status === 'verified')
              .map((farm) => {
                const owner = getFarmOwnerInfo(farm.owner_profile_id);
                const isSelected = selectedFarms.includes(farm.id);
                const farmBatchCount = batches.filter((b) => b.farm_id === farm.id).length;
                return (
                  <button
                    key={farm.id}
                    type="button"
                    disabled={farmBatchCount === 0 && !isSelected}
                    onClick={() => {
                      if (farmBatchCount > 0 || isSelected) {
                        toggleFarm(farm.id);
                      }
                    }}
                    className={`text-left rounded-2xl border p-4 space-y-2 transition-colors ${
                      isSelected
                        ? 'bg-[#e3ecd9] border-[#1e341d] cursor-pointer'
                        : farmBatchCount > 0
                        ? 'bg-[#f7e7d0] border-[#a89074]/40 hover:border-[#1e341d]/60 cursor-pointer'
                        : 'bg-[#f7e7d0]/80 border-[#a89074]/40 cursor-default'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                          {farm.name}
                        </h3>
                        <p className="text-xs text-[#3d1a06]/80">
                          {farm.location || 'Delhi'} · <span className="font-mono">{farm.id}</span>
                        </p>
                      </div>
                      <StatusChip kind="farm" status={farm.verification_status} />
                    </div>
                    <div className="text-xs text-[#3d1a06]/90 space-y-0.5">
                      <div>
                        <strong>Owner:</strong> {owner ? `${owner.fullName} (${farm.owner_profile_id})` : farm.owner_profile_id}
                      </div>
                      {farm.verification_reference && (
                        <div>
                          <strong>Verification ref:</strong>{' '}
                          <span className="font-mono">{farm.verification_reference}</span>
                        </div>
                      )}
                      <div className="text-[#1e341d] font-medium pt-0.5">
                        {farmBatchCount > 0
                          ? `${farmBatchCount} active ${farmBatchCount === 1 ? 'batch' : 'batches'} listed`
                          : 'Verified partner · Next harvest coming soon'}
                      </div>
                    </div>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {/* Seasonal Produce with Uploaded Batch Photos */}
      {!loading && productsWithPhotos.length > 0 && (
        <section id="seasonal-catalog" aria-label="Available produce" className="space-y-4 pt-2 scroll-mt-24">
          <div>
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              Available produce ({productsWithPhotos.length})
            </h2>
            <p className="text-sm text-[#3d1a06]/85">
              Products with uploaded batch photos and approved expectation guides.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {productsWithPhotos.map((prod) => {
              const prodBatches = batches.filter(
                (b) =>
                  b.product_id === prod.id &&
                  isOrderableBatchStatus(b.status, b.stock_qty, Boolean(b.approved_guide))
              );
              const primaryBatch = prodBatches[0] ?? batches.find((b) => b.product_id === prod.id) ?? null;
              if (!primaryBatch) return null;

              return (
                <div
                  key={prod.id}
                  className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                          {prod.name}
                        </h3>
                        <p className="text-xs text-[#3d1a06]/75">
                          {prod.category} · per {prod.unit} · <span className="font-mono">{prod.id}</span>
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-[11px] font-semibold whitespace-nowrap">
                        <ShieldCheck className="w-3 h-3" />
                        <span>In season</span>
                      </span>
                    </div>
                    {prod.description && (
                      <p className="text-xs text-[#3d1a06]/85">{prod.description}</p>
                    )}
                  </div>

                  <Link
                    to={`/batch/${primaryBatch.id}`}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold flex items-center justify-between gap-2 hover:opacity-95"
                  >
                    <span>
                      {formatProduceUnit(primaryBatch.price, prod.unit)} · {primaryBatch.stock_qty} {prod.unit} available
                    </span>
                    <span className="underline">Expectation guide</span>
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Mobile Bottom Sheet for Filters */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#3d1a06]/50 flex items-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Filter batches"
        >
          <div className="w-full max-h-[85vh] overflow-y-auto rounded-t-3xl bg-[#fcf6ec] p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#a89074]/40">
              <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">Filter batches</h2>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                aria-label="Close filters"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#f7e7d0] text-[#1e341d] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {FilterControls}
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(false)}
              className="w-full min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              Show {filteredBatches.length} batches
            </button>
          </div>
        </div>
      )}
      {/* Batch Photo Gallery Modal from Shop card */}
      {galleryBatch && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${galleryBatch.product?.name ?? 'Batch'} uploaded photographs`}
          onClick={() => setGalleryBatch(null)}
          className="fixed inset-0 z-50 bg-[#1e341d]/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full max-h-[85vh] overflow-y-auto rounded-2xl bg-[#fcf6ec] border border-[#a89074] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  {galleryBatch.product?.name ?? 'Produce'} — Batch photographs
                </h2>
                <p className="text-xs text-[#3d1a06]/80">
                  {galleryBatch.farm?.name ?? 'Local farm'} · Batch{' '}
                  <span className="font-mono">{galleryBatch.id}</span>
                  {galleryBatch.batch_code ? ` (${galleryBatch.batch_code})` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGalleryBatch(null)}
                aria-label="Close batch photographs"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[#f7e7d0] border border-[#a89074]/60 text-[#1e341d] inline-flex items-center justify-center cursor-pointer hover:bg-[#e3ecd9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <BatchPhotoGallery
              photos={galleryBatch.photos}
              produceName={galleryBatch.product?.name ?? 'Produce'}
              category={galleryBatch.product?.category}
            />

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#a89074]/30">
              <Link
                to={`/batch/${galleryBatch.id}`}
                onClick={() => setGalleryBatch(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold inline-flex items-center gap-1.5"
              >
                <BookOpen className="w-4 h-4" />
                <span>Open Expectation guide</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
