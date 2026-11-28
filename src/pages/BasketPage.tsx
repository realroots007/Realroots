import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useBasket } from '../context/BasketContext';
import { formatINR, formatProduceUnit } from '../lib/formatters';
import { getSupabaseClient } from '../lib/supabase';
import {
  fetchBatchesWithRelations,
  isOrderableBatchStatus,
  selectLatestPublishedGuide,
  selectPrimaryBatchPhoto,
} from '../lib/supabaseQueries';
import { BatchWithDetails } from '../types/database';
import {
  BatchPhotoView,
  ErrorBanner,
  PageSkeleton,
  StatusChip,
} from '../components/SharedUI';

export function BasketPage() {
  const { mode, effectiveRole } = useAuth();
  const { items, setItemQuantity, removeItem } = useBasket();
  const navigate = useNavigate();

  const [batchesById, setBatchesById] = useState<Record<string, BatchWithDetails>>({});
  const [loading, setLoading] = useState(true);
  const [notices, setNotices] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);

  const syncBasketWithBackend = useCallback(async () => {
    if (items.length === 0 || mode !== 'connected') {
      setBatchesById({});
      setLoading(false);
      return;
    }

    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const ids = items.map((i) => i.batchId);
      const { data, error: qErr } = await fetchBatchesWithRelations(sb, {
        ids,
        include: ['product', 'farm', 'photos', 'guides'],
      });

      if (qErr) throw qErr;

      const map: Record<string, BatchWithDetails> = {};
      const nextNotices: string[] = [];

      for (const raw of (data ?? []) as Array<
        BatchWithDetails & { guides?: BatchWithDetails['guides'] }
      >) {
        const approvedGuide = selectLatestPublishedGuide(raw.guides);
        if (isOrderableBatchStatus(raw.status, raw.stock_qty, Boolean(approvedGuide))) {
          map[raw.id] = { ...raw, approved_guide: approvedGuide };
        }
      }

      for (const item of items) {
        const valid = map[item.batchId];
        if (!valid) {
          removeItem(item.batchId);
          nextNotices.push('This batch is no longer available.');
        } else if (item.quantity > valid.stock_qty) {
          const capped = Math.floor(valid.stock_qty);
          setItemQuantity(item.batchId, capped);
          nextNotices.push(`Only ${capped} left for ${valid.product?.name ?? valid.batch_code}.`);
        }
      }

      setBatchesById(map);
      if (nextNotices.length > 0) {
        setNotices(Array.from(new Set(nextNotices)));
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [items, mode, removeItem, setItemQuantity]);

  useEffect(() => {
    syncBasketWithBackend();
  }, [syncBasketWithBackend]);

  const groupedByFarm = useMemo(() => {
    const groups: Record<string, { farmName: string; lines: Array<{ batch: BatchWithDetails; quantity: number }> }> = {};
    for (const item of items) {
      const b = batchesById[item.batchId];
      if (!b) continue;
      const fid = b.farm_id;
      if (!groups[fid]) {
        groups[fid] = {
          farmName: b.farm?.name ?? 'Local farm',
          lines: [],
        };
      }
      groups[fid].lines.push({ batch: b, quantity: item.quantity });
    }
    return Object.entries(groups);
  }, [items, batchesById]);

  const subtotal = groupedByFarm.reduce(
    (sum, [, grp]) =>
      sum + grp.lines.reduce((s, l) => s + l.batch.price * l.quantity, 0),
    0
  );
  const farmOrderCount = groupedByFarm.length;
  const deliveryTotal = farmOrderCount * 40;
  const grandTotal = subtotal + deliveryTotal;

  if (mode !== 'connected') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center space-y-4">
        <h1 className="font-serif-brand text-3xl font-bold text-[#1e341d]">Your basket</h1>
        <p className="text-base text-[#3d1a06]">
          Preview mode is read-only. Connect Supabase to sign in and build a basket.
        </p>
        <Link
          to="/shop"
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium"
        >
          See this week&apos;s batches
        </Link>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <PageSkeleton />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="font-serif-brand text-3xl sm:text-4xl font-bold text-[#1e341d]">
        Your basket
      </h1>

      {Boolean(error) && <ErrorBanner error={error} onRetry={syncBasketWithBackend} />}

      {notices.length > 0 && (
        <div role="status" className="rounded-2xl bg-[#f6dcc8] border border-[#a8431f]/40 p-4 space-y-1 text-sm text-[#3d1a06]">
          {notices.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      )}

      {groupedByFarm.length === 0 ? (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-8 text-center space-y-4">
          <ShoppingBag className="w-10 h-10 text-[#1e341d] mx-auto" />
          <p className="font-serif-brand text-xl font-bold text-[#1e341d]">
            Your basket is empty. See this week&apos;s batches.
          </p>
          <Link
            to="/shop"
            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-medium"
          >
            Browse batches
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 space-y-6">
            {groupedByFarm.map(([farmId, grp]) => (
              <section
                key={farmId}
                className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-4"
              >
                <div className="flex items-center justify-between border-b border-[#a89074]/40 pb-3">
                  <h2 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                    {grp.farmName}
                  </h2>
                  <span className="text-xs text-[#3d1a06]/80">Separate farm order</span>
                </div>

                <div className="space-y-4">
                  {grp.lines.map(({ batch, quantity }) => {
                    const photo = selectPrimaryBatchPhoto(batch.photos);
                    const unit = batch.product?.unit ?? 'kg';
                    const maxStock = Math.max(1, Math.floor(batch.stock_qty));

                    return (
                      <div
                        key={batch.id}
                        className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 flex flex-col sm:flex-row gap-4 justify-between"
                      >
                        <div className="flex gap-4">
                          <BatchPhotoView
                            photo={photo}
                            produceName={batch.product?.name ?? 'Produce'}
                            category={batch.product?.category}
                            illustrative={batch.illustrative_data}
                            className="w-28 aspect-[4/3] shrink-0"
                          />
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-serif-brand text-lg font-bold text-[#1e341d]">
                                {batch.product?.name}
                              </h3>
                              <StatusChip kind="guide" status={batch.approved_guide?.status ?? 'approved'} />
                            </div>
                            <div className="text-xs text-[#3d1a06]/80">
                              {batch.farm?.name ?? 'Local farm'} ·{' '}
                              <span className="font-mono">
                                {batch.id}
                                {batch.batch_code ? ` (${batch.batch_code})` : ''}
                              </span>
                            </div>
                            <div className="text-sm text-[#3d1a06] tabular-nums">
                              {formatProduceUnit(batch.price, unit)} × {quantity} {unit}
                            </div>
                            <Link
                              to={`/batch/${batch.id}`}
                              className="inline-block text-xs font-semibold text-[#1e341d] underline pt-1"
                            >
                              Review what to expect
                            </Link>
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-3">
                          <div className="text-lg font-bold text-[#1e341d] tabular-nums">
                            {formatINR(batch.price * quantity)}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-label="Decrease quantity"
                              onClick={() => setItemQuantity(batch.id, quantity - 1)}
                              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#f7e7d0] border border-[#a89074] flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="w-8 text-center font-semibold tabular-nums">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              aria-label="Increase quantity"
                              onClick={() =>
                                setItemQuantity(batch.id, Math.min(maxStock, quantity + 1))
                              }
                              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#f7e7d0] border border-[#a89074] flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${batch.product?.name}`}
                              onClick={() => removeItem(batch.id)}
                              className="min-h-[44px] min-w-[44px] rounded-xl text-[#a8431f] hover:bg-[#f6dcc8] flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>

          <aside className="lg:col-span-4 rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-4">
            <h2 className="font-serif-brand text-xl font-bold text-[#1e341d]">Summary</h2>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <dt>Items subtotal</dt>
                <dd className="font-semibold tabular-nums">{formatINR(subtotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Delivery (demo rate, {farmOrderCount} farm {farmOrderCount === 1 ? 'order' : 'orders'})</dt>
                <dd className="font-semibold tabular-nums">{formatINR(deliveryTotal)}</dd>
              </div>
              <div className="pt-3 border-t border-[#a89074]/40 flex justify-between text-base font-bold text-[#1e341d]">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatINR(grandTotal)}</dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => navigate(effectiveRole === 'shopper' ? '/checkout' : '/auth')}
              className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer hover:opacity-95"
            >
              Continue to checkout
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
