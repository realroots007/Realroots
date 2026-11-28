import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check, Headphones, Minus, Plus, ShoppingBasket } from 'lucide-react';
import { getFarmOwnerInfo } from '../config';
import { useAuth } from '../context/AuthContext';
import { useBasket } from '../context/BasketContext';
import { PREVIEW_BATCHES } from '../data/previewFixtures';
import {
  formatDate,
  formatProduceUnit,
  formatRelativeHarvest,
  producePluralTitle,
} from '../lib/formatters';
import { resolveGuideContent } from '../lib/guideContent';
import { getSupabaseClient } from '../lib/supabase';
import {
  fetchBatchesWithRelations,
  getValidBatchPhotos,
  isEligibleShopBatchStatus,
  isOrderableBatchStatus,
  selectLatestPublishedGuide,
} from '../lib/supabaseQueries';
import { BatchWithDetails, SupermarketStandard } from '../types/database';
import {
  BatchPhotoGallery,
  ComparisonPanels,
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  StatusChip,
} from '../components/SharedUI';

export function ProductPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { mode, effectiveRole } = useAuth();
  const { addItem } = useBasket();

  const [batch, setBatch] = useState<BatchWithDetails | null>(null);
  const [standard, setStandard] = useState<SupermarketStandard | null>(null);
  const [isSampleFallback, setIsSampleFallback] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [qty, setQty] = useState(1);
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<string | null>(null);

  const loadBatch = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setIsSampleFallback(false);

    if (mode !== 'connected') {
      const found = PREVIEW_BATCHES.find((b) => b.id === id) ?? null;
      setBatch(found);
      setStandard(found?.standard ?? null);
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }

    try {
      const { data: batchRows, error: qErr } = await fetchBatchesWithRelations(sb, {
        batchId: id,
        include: ['product', 'farm', 'photos', 'guides'],
      });

      if (qErr) throw qErr;

      const data = batchRows[0] ?? null;
      if (!data) {
        const sample = PREVIEW_BATCHES.find((b) => b.id === id) ?? null;
        if (sample) {
          setBatch(sample);
          setStandard(sample.standard ?? null);
          setIsSampleFallback(true);
        } else {
          setBatch(null);
        }
        setLoading(false);
        return;
      }

      const raw = data;
      const approvedGuide = selectLatestPublishedGuide(raw.guides);

      // Rule 1: Only batches with an approved/published guide are viewable on the product page
      if (!approvedGuide || !isEligibleShopBatchStatus(raw.status, true)) {
        setBatch(null);
        setLoading(false);
        return;
      }

      const { data: stdData } = await sb
        .from('supermarket_standards')
        .select('*')
        .eq('product_id', raw.product_id)
        .eq('active', true)
        .maybeSingle();

      setBatch({ ...raw, approved_guide: approvedGuide });
      setStandard((stdData as SupermarketStandard | null) ?? null);

      sb.rpc('log_event', {
        p_name: 'guide_view',
        p_entity_type: 'batch',
        p_entity_id: id,
        p_metadata: { guide_id: approvedGuide.id },
      });
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [id, mode]);

  useEffect(() => {
    loadBatch();
  }, [loadBatch]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <ErrorBanner error={error} onRetry={loadBatch} />
      </div>
    );
  }

  if (!batch || !batch.approved_guide) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center space-y-4">
        <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
          Batch not available
        </h1>
        <p className="text-base text-[#3d1a06]">
          This batch is no longer active or its Expectation Guide is not yet approved.
        </p>
        <Link
          to="/shop"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium"
        >
          Back to Shop
        </Link>
      </div>
    );
  }

  const produceName = batch.product?.name ?? 'Produce';
  const unit = batch.product?.unit ?? 'kg';
  const validPhotos = getValidBatchPhotos(batch.photos);
  const isAvailable = isOrderableBatchStatus(
    batch.status,
    batch.stock_qty,
    Boolean(batch.approved_guide)
  );
  const maxQty = Math.max(1, Math.floor(batch.stock_qty));

  const handleAddToBasket = () => {
    setAuthPrompt(null);
    if (isSampleFallback) {
      setAuthPrompt('Sample preview batch — add live batches in Farmer Portal to order.');
      return;
    }
    if (mode !== 'connected') {
      setAuthPrompt('Preview mode is read-only. Connect Supabase to sign in and place orders.');
      return;
    }
    if (effectiveRole === 'guest') {
      setAuthPrompt('Please sign in as a shopper to add batches to your basket.');
      return;
    }
    if (effectiveRole !== 'shopper') {
      setAuthPrompt('Only shopper accounts can add items to a basket.');
      return;
    }
    if (!isAvailable) return;

    addItem(batch.id, qty, maxQty);
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 2500);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-36 md:pb-12 space-y-8">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="text-sm text-[#3d1a06]/80 flex items-center gap-2">
        <Link to="/shop" className="underline hover:text-[#1e341d]">
          Shop
        </Link>
        <span aria-hidden="true">/</span>
        <span className="font-medium text-[#1e341d]">{produceName}</span>
      </nav>

      {/* Header */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
            This week&apos;s {producePluralTitle(produceName)}
          </h1>
          {batch.product?.category && (
            <span className="px-2.5 py-0.5 rounded-lg bg-[#e3ecd9] text-[#1e341d] text-xs font-semibold">
              {batch.product.category}
            </span>
          )}
        </div>
        {batch.product?.description && (
          <p className="text-sm text-[#3d1a06]/85">{batch.product.description}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[#3d1a06]">
          <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#f7e7d0] border border-[#a89074]/40">
            {batch.batch_code}
          </span>
          <span className="font-mono text-xs text-[#3d1a06]/75">
            {batch.id}
          </span>
          <span className="font-medium">
            {batch.farm?.name}
            {batch.farm?.location ? ` (${batch.farm.location})` : ''}
          </span>
          {batch.farm && <StatusChip kind="farm" status={batch.farm.verification_status} />}
          {batch.farm?.verification_reference && (
            <span className="font-mono text-xs text-[#1e341d]">
              Ref: {batch.farm.verification_reference}
            </span>
          )}
          {(() => {
            const owner = getFarmOwnerInfo(batch.farm?.owner_profile_id);
            return owner ? (
              <span className="text-xs text-[#3d1a06]/80">
                Grower: {owner.fullName} ({owner.profileId})
              </span>
            ) : null;
          })()}
          <span>{formatRelativeHarvest(batch.harvest_date)}</span>
          {batch.available_from && (
            <span>Available {formatDate(batch.available_from)}</span>
          )}
          <span className="font-bold text-[#1e341d] tabular-nums">
            {formatProduceUnit(batch.price, unit)}
          </span>
          <span
            className={`tabular-nums ${
              batch.stock_qty <= 0
                ? 'text-[#a8431f] font-semibold'
                : batch.stock_qty < 5
                ? 'text-[#a8431f] font-semibold'
                : ''
            }`}
          >
            {batch.stock_qty > 0 ? `${batch.stock_qty} ${unit} left` : 'Out of stock'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Comparison + Batch Photo Gallery + Expectation Guide */}
        <div className="lg:col-span-8 space-y-8">
          <ComparisonPanels
            produceName={produceName}
            category={batch.product?.category}
            photos={validPhotos}
            standard={standard}
            comparisonSummary={resolveGuideContent(batch.approved_guide).comparisonSummary}
            illustrative={batch.illustrative_data}
          />

          {validPhotos.length > 0 && (
            <section aria-label="Farmer-uploaded batch photographs" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  Farmer-uploaded batch photographs ({validPhotos.length})
                </h2>
                <span className="text-xs text-[#3d1a06]/80">
                  Click any photo for a full-size preview
                </span>
              </div>
              <BatchPhotoGallery
                photos={validPhotos}
                produceName={produceName}
                category={batch.product?.category}
                illustrative={batch.illustrative_data}
              />
            </section>
          )}

          <GuideCard
            guide={batch.approved_guide}
            produceName={produceName}
            harvestDate={batch.harvest_date}
            farm={batch.farm}
          />
        </div>

        {/* Right: Buy Box (desktop) */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-4">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold text-[#1e341d] tabular-nums">
                {formatProduceUnit(batch.price, unit)}
              </span>
              <span className="text-sm text-[#3d1a06]/85 tabular-nums">
                {isAvailable ? `${batch.stock_qty} ${unit} available` : 'Not available'}
              </span>
            </div>

            {isSampleFallback ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled
                  className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#a89074]/40 text-[#3d1a06] font-medium cursor-not-allowed"
                >
                  Sample preview batch
                </button>
                <p className="text-xs text-[#3d1a06]/85">
                  Sample preview batch — add live batches in Farmer Portal to order.
                </p>
              </div>
            ) : isAvailable ? (
              <>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm font-medium text-[#3d1a06]">Quantity ({unit})</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      onClick={() => setQty((q) => Math.max(1, q - 1))}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-[#fcf6ec] border border-[#a89074] flex items-center justify-center text-[#1e341d] cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-10 text-center font-bold tabular-nums">{qty}</span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-[#fcf6ec] border border-[#a89074] flex items-center justify-center text-[#1e341d] cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAddToBasket}
                  className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer"
                >
                  {addedFeedback ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Added to basket</span>
                    </>
                  ) : (
                    <>
                      <ShoppingBasket className="w-4 h-4" />
                      <span>Add to basket</span>
                    </>
                  )}
                </button>

                {addedFeedback && (
                  <Link
                    to="/basket"
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-sm font-semibold text-[#1e341d] flex items-center justify-center"
                  >
                    Go to basket
                  </Link>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled
                className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#a89074]/40 text-[#3d1a06] font-medium cursor-not-allowed"
              >
                Not available to order right now.
              </button>
            )}

            {authPrompt && (
              <div className="rounded-xl bg-[#f6dcc8] border border-[#a8431f]/40 p-3 text-sm text-[#3d1a06] space-y-2">
                <p>{authPrompt}</p>
                {mode === 'connected' && effectiveRole === 'guest' && (
                  <button
                    type="button"
                    onClick={() => navigate('/auth')}
                    className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[#1e341d] text-[#f7e7d0] text-xs font-semibold cursor-pointer"
                  >
                    Sign in
                  </button>
                )}
              </div>
            )}

            <p className="text-xs text-[#3d1a06]/85">
              You will see this guide again at checkout.
            </p>
          </div>

          <div className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 space-y-3 text-xs text-[#3d1a06]/90">
            <p>
              Variation described in this guide is normal and is not, on its own, a reason for a refund.{' '}
              <Link to="/trust#refunds" className="underline font-medium text-[#1e341d]">
                See our refund policy
              </Link>
              .
            </p>
            <Link
              to={`/support?batch=${batch.id}`}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-sm font-medium text-[#1e341d] inline-flex items-center justify-center gap-2"
            >
              <Headphones className="w-4 h-4" />
              <span>Ask about this batch</span>
            </Link>
          </div>
        </aside>
      </div>

      {/* Mobile Sticky Buy Bar */}
      <div className="md:hidden fixed bottom-16 left-0 right-0 z-30 bg-[#fcf6ec]/95 backdrop-blur-md border-t border-[#a89074]/40 px-4 py-2.5 flex items-center justify-between gap-3">
        <div>
          <div className="text-base font-bold text-[#1e341d] tabular-nums">
            {formatProduceUnit(batch.price, unit)}
          </div>
          <div className="text-xs text-[#3d1a06]/80 tabular-nums">
            {isAvailable ? `${batch.stock_qty} ${unit} left` : 'Out of stock'}
          </div>
        </div>
        {isSampleFallback ? (
          <span className="text-xs font-medium text-[#3d1a06]/80">Sample preview batch</span>
        ) : isAvailable ? (
          <button
            type="button"
            onClick={handleAddToBasket}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <ShoppingBasket className="w-4 h-4" />
            <span>{addedFeedback ? 'Added' : 'Add to basket'}</span>
          </button>
        ) : (
          <span className="text-xs font-medium text-[#3d1a06]/80">Not available</span>
        )}
      </div>
    </div>
  );
}
