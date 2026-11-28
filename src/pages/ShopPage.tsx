import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Filter, MapPin, Search, ShieldCheck, SlidersHorizontal, Sprout, X } from 'lucide-react';
import { getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { PREVIEW_BATCHES, PREVIEW_FARMS, PREVIEW_PRODUCTS } from '../data/previewFixtures';
import {
  daysSinceHarvest,
  formatProduceUnit,
  formatRelativeHarvest,
  isMissingRelationOrFunctionError,
} from '../lib/formatters';
import { runRecommendWithFallback } from '../lib/aiFallback';
import { resolveGuideContent } from '../lib/guideContent';
import { getSupabaseClient } from '../lib/supabase';
import { fetchBatchesWithRelations, selectLatestPublishedGuide } from '../lib/supabaseQueries';
import { BatchWithDetails, Farm, ProduceCategory, Product } from '../types/database';
import {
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
          statuses: ['active', 'sold_out'],
          orderBy: 'harvest_date',
          include: ['product', 'farm', 'photos', 'guides'],
        }),
        sb.from('farms').select('*').order('id'),
        sb.from('products').select('*').eq('active', true).order('id'),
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

      let raw = (batchesRes.data ?? []) as Array<
        BatchWithDetails & { guides?: BatchWithDetails['guides'] }
      >;

      if (raw.length === 0) {
        const allBatchesRes = await fetchBatchesWithRelations(sb, {
          orderBy: 'harvest_date',
          include: ['product', 'farm', 'photos', 'guides'],
        });
        if (!allBatchesRes.error && allBatchesRes.data.length > 0) {
          raw = allBatchesRes.data as Array<
            BatchWithDetails & { guides?: BatchWithDetails['guides'] }
          >;
        }
      }

      const norm = (val: unknown) => String(val ?? '').trim().toLowerCase();

      // Enforce non-negotiable Rule 1 on client as well as RLS:
      // only active or sold_out batches with an approved guide are shown in Shop
      const approvedList: BatchWithDetails[] = raw
        .map((b) => {
          const approvedGuide = selectLatestPublishedGuide(b.guides);
          return { ...b, approved_guide: approvedGuide };
        })
        .filter(
          (b) =>
            (norm(b.status) === 'active' || norm(b.status) === 'sold_out') &&
            Boolean(b.approved_guide)
        );

      const loadedFarms = (farmsRes.data ?? []) as Farm[];
      const loadedProducts = (productsRes.data ?? []) as Product[];

      setFarms(loadedFarms.length > 0 ? loadedFarms : PREVIEW_FARMS);
      setProducts(loadedProducts.length > 0 ? loadedProducts : PREVIEW_PRODUCTS);

      if (approvedList.length === 0) {
        setBatches(PREVIEW_BATCHES);
        setUsingSampleFallback(true);
      } else {
        setBatches(approvedList);
        setUsingSampleFallback(false);
      }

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
            {recs.map(({ batch, reason }) => (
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
                className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-3.5 flex flex-col justify-between gap-2 hover:border-[#1e341d]"
              >
                <div>
                  <div className="font-serif-brand text-lg font-bold text-[#1e341d]">
                    {batch.product?.name}
                  </div>
                  <div className="text-xs text-[#3d1a06]/80">
                    {batch.farm?.name} · {formatProduceUnit(batch.price, batch.product?.unit)}
                  </div>
                  <p className="text-xs text-[#1e341d] mt-1.5">{reason}</p>
                </div>
                <span className="text-xs font-semibold text-[#1e341d] underline">
                  See what to expect
                </span>
              </Link>
            ))}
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
                  No active batches for that selection right now.
                </p>
                <p className="text-sm text-[#3d1a06]/85">
                  Try showing all {batches.length} available batches or pick another vegetable below.
                </p>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-medium cursor-pointer"
                >
                  Show all available batches
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                {filteredBatches.map((batch) => {
                  const isSoldOut = batch.status === 'sold_out' || batch.stock_qty <= 0;
                  const primaryPhoto =
                    batch.photos?.find((p) => p.is_primary) ?? batch.photos?.[0] ?? null;
                  const unit = batch.product?.unit ?? 'kg';
                  const guide = batch.approved_guide;
                  const resolvedGuide = guide ? resolveGuideContent(guide) : null;
                  const shelfLife = resolvedGuide?.shelfLifeDays ?? null;
                  const storageText = resolvedGuide?.storageInstructions || null;

                  return (
                    <article
                      key={batch.id}
                      className={`rounded-2xl border border-[#a89074]/40 p-4 flex flex-col justify-between gap-4 ${
                        isSoldOut ? 'bg-[#f7e7d0]/50 opacity-75' : 'bg-[#f7e7d0]'
                      }`}
                    >
                      <div className="space-y-3">
                        <BatchPhotoView
                          photo={primaryPhoto}
                          produceName={batch.product?.name ?? 'Produce'}
                          category={batch.product?.category}
                          illustrative={batch.illustrative_data}
                          className="h-44"
                        />

                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h2 className="font-serif-brand text-xl font-bold text-[#1e341d] leading-snug">
                                {batch.product?.name ?? 'Produce'}
                              </h2>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#3d1a06]/75 mt-0.5">
                                <span className="font-mono font-semibold text-[#1e341d]">{batch.batch_code}</span>
                                <span>·</span>
                                <span className="font-mono">{batch.id}</span>
                                {batch.product?.category && (
                                  <>
                                    <span>·</span>
                                    <span>{batch.product.category}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <StatusChip kind="guide" status="approved" />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#3d1a06]/85">
                            <span className="font-medium">
                              {batch.farm?.name}
                              {batch.farm?.location ? ` · ${batch.farm.location}` : ''}
                            </span>
                            {batch.farm && (
                              <StatusChip kind="farm" status={batch.farm.verification_status} />
                            )}
                            {batch.farm?.verification_reference && (
                              <span className="font-mono text-[11px] text-[#1e341d]">
                                {batch.farm.verification_reference}
                              </span>
                            )}
                          </div>

                          <div className="text-sm text-[#3d1a06]/85">
                            {formatRelativeHarvest(batch.harvest_date)}
                          </div>

                          <div className="flex items-baseline justify-between gap-2 pt-1">
                            <span className="text-lg font-bold text-[#1e341d] tabular-nums">
                              {formatProduceUnit(batch.price, unit)}
                            </span>
                            {isSoldOut ? (
                              <span className="text-sm font-semibold text-[#3d1a06]/80">
                                Sold out
                              </span>
                            ) : (
                              <span
                                className={`text-sm font-medium tabular-nums ${
                                  batch.stock_qty < 5 ? 'text-[#a8431f] font-semibold' : 'text-[#3d1a06]/85'
                                }`}
                              >
                                {batch.stock_qty} {unit} left
                              </span>
                            )}
                          </div>

                          {(shelfLife || storageText || guide?.id) && (
                            <div className="rounded-xl bg-[#fcf6ec]/80 border border-[#a89074]/30 p-2.5 text-xs text-[#3d1a06]/90 space-y-1">
                              {shelfLife && (
                                <div>
                                  <strong className="text-[#1e341d]">Shelf life:</strong> {shelfLife} days
                                </div>
                              )}
                              {storageText && (
                                <div>
                                  <strong className="text-[#1e341d]">Storage:</strong> {storageText}
                                </div>
                              )}
                              {guide?.id && (
                                <div className="text-[11px] text-[#3d1a06]/70 font-mono">
                                  Guide: {guide.id}
                                </div>
                              )}
                            </div>
                          )}

                          {batch.farmer_notes && (
                            <p className="text-sm italic text-[#3d1a06]/90 pt-1">
                              &ldquo;{batch.farmer_notes}&rdquo;
                            </p>
                          )}
                        </div>
                      </div>

                      {isSoldOut ? (
                        <div className="min-h-[44px] px-4 py-2 rounded-xl border border-[#a89074]/50 text-center text-sm font-medium text-[#3d1a06]/75 flex items-center justify-center">
                          Sold out
                        </div>
                      ) : (
                        <Link
                          to={`/batch/${batch.id}`}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold flex items-center justify-center hover:opacity-95"
                        >
                          See what to expect
                        </Link>
                      )}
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

      {/* Full 12-Vegetable Seasonal Catalog */}
      {!loading && products.length > 0 && (
        <section id="seasonal-catalog" aria-label="All seasonal vegetables" className="space-y-4 pt-2 scroll-mt-24">
          <div>
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              All seasonal vegetables ({products.length})
            </h2>
            <p className="text-sm text-[#3d1a06]/85">
              Complete Real Roots produce catalog. Vegetables with an active harvest batch are ready to order now.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {products.map((prod) => {
              const prodBatches = batches.filter((b) => b.product_id === prod.id && b.status === 'active');
              const primaryBatch = prodBatches[0] ?? null;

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
                      {primaryBatch ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-[11px] font-semibold whitespace-nowrap">
                          <ShieldCheck className="w-3 h-3" />
                          <span>In season</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#f7e7d0] text-[#3d1a06]/80 text-[11px] font-medium whitespace-nowrap">
                          <Sprout className="w-3 h-3" />
                          <span>Catalog</span>
                        </span>
                      )}
                    </div>
                    {prod.description && (
                      <p className="text-xs text-[#3d1a06]/85">{prod.description}</p>
                    )}
                  </div>

                  {primaryBatch ? (
                    <Link
                      to={`/batch/${primaryBatch.id}`}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold flex items-center justify-between gap-2 hover:opacity-95"
                    >
                      <span>
                        {formatProduceUnit(primaryBatch.price, prod.unit)} · {primaryBatch.stock_qty} {prod.unit} left
                      </span>
                      <span className="underline">View batch</span>
                    </Link>
                  ) : (
                    <div className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#f7e7d0]/70 border border-[#a89074]/30 text-xs text-[#3d1a06]/80 flex items-center">
                      Next farm harvest coming soon
                    </div>
                  )}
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
    </div>
  );
}
