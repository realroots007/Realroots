import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useBasket } from '../context/BasketContext';
import {
  formatDate,
  formatINR,
  formatSlotLabel,
  getTomorrowDateString,
} from '../lib/formatters';
import { resolveGuideContent } from '../lib/guideContent';
import { getSupabaseClient } from '../lib/supabase';
import {
  fetchBatchesWithRelations,
  isOrderableBatchStatus,
  selectLatestPublishedGuide,
  selectPrimaryBatchPhoto,
} from '../lib/supabaseQueries';
import { BatchWithDetails, DeliverySlot } from '../types/database';
import {
  BatchPhotoView,
  ComparisonPanels,
  ConsentGate,
  ErrorBanner,
  GuideCard,
  PageSkeleton,
  RoleGate,
} from '../components/SharedUI';

interface PlacedOrderResult {
  order_id: string;
  farm_id: string;
  total: number;
}

function addOneDay(dateValue: string | null | undefined): string | null {
  if (!dateValue) return null;
  const value = dateValue.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function getEarliestBatchDeliveryDate(batches: BatchWithDetails[]): string {
  const candidates = [getTomorrowDateString()];
  for (const batch of batches) {
    const dayAfterHarvest = addOneDay(batch.harvest_date);
    const availableFrom = batch.available_from?.slice(0, 10) ?? null;
    if (dayAfterHarvest) candidates.push(dayAfterHarvest);
    if (availableFrom && /^\d{4}-\d{2}-\d{2}$/.test(availableFrom)) candidates.push(availableFrom);
  }
  return candidates.sort().at(-1) ?? getTomorrowDateString();
}

export function CheckoutPage() {
  return (
    <RoleGate allowed={['shopper']}>
      <ConsentGate>
        <CheckoutFlow />
      </ConsentGate>
    </RoleGate>
  );
}

function CheckoutFlow() {
  const { profile } = useAuth();
  const { items, clearBasket } = useBasket();
  const navigate = useNavigate();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [batches, setBatches] = useState<BatchWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // Step 1 fields (name, address, phone kept in memory ONLY and never saved)
  const [contactName, setContactName] = useState(profile?.full_name ?? '');
  const [deliveryArea, setDeliveryArea] = useState('South Delhi');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const minDate = useMemo(() => getEarliestBatchDeliveryDate(batches), [batches]);
  const [deliveryDate, setDeliveryDate] = useState(getTomorrowDateString());
  const [slot, setSlot] = useState<DeliverySlot>('8 AM-12 PM');

  // Step 2: guide acknowledgement timestamp
  const [guideShownAt, setGuideShownAt] = useState<string | null>(null);

  // Step 3: placing order
  const [placing, setPlacing] = useState(false);
  const [placedOrders, setPlacedOrders] = useState<PlacedOrderResult[] | null>(null);

  const loadBatches = useCallback(async () => {
    if (items.length === 0) {
      setBatches([]);
      setLoading(false);
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const ids = items.map((i) => i.batchId);
      const { data, error: qErr } = await fetchBatchesWithRelations(sb, {
        ids,
        include: ['product', 'farm', 'photos', 'guides'],
      });

      if (qErr) throw qErr;

      const list = ((data ?? []) as Array<BatchWithDetails & { guides?: BatchWithDetails['guides'] }>)
        .map((b) => ({
          ...b,
          approved_guide: selectLatestPublishedGuide(b.guides),
        }))
        .filter((b) =>
          isOrderableBatchStatus(b.status, b.stock_qty, Boolean(b.approved_guide))
        );

      const prodIds = Array.from(new Set(list.map((b) => b.product_id)));
      if (prodIds.length > 0) {
        const { data: stds } = await sb
          .from('supermarket_standards')
          .select('*')
          .in('product_id', prodIds)
          .eq('active', true);
        for (const b of list) {
          b.standard = (stds ?? []).find((s) => s.product_id === b.product_id);
        }
      }

      setBatches(list);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [items]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    setDeliveryDate((current) => (current < minDate ? minDate : current));
  }, [minDate]);

  useEffect(() => {
    if (step === 2 && !guideShownAt && batches.length > 0) {
      const nowIso = new Date().toISOString();
      setGuideShownAt(nowIso);
      const sb = getSupabaseClient();
      if (sb) {
        sb.rpc('log_event', {
          p_name: 'checkout_guide_view',
          p_entity_type: 'batch',
          p_entity_id: batches[0].id,
          p_metadata: { batch_ids: batches.map((b) => b.id) },
        });
      }
    }
  }, [step, guideShownAt, batches]);

  const lines = useMemo(() => {
    return items
      .map((item) => {
        const batch = batches.find((b) => b.id === item.batchId);
        return batch ? { batch, quantity: item.quantity } : null;
      })
      .filter((x): x is { batch: BatchWithDetails; quantity: number } => Boolean(x));
  }, [items, batches]);

  const farmIds = Array.from(new Set(lines.map((l) => l.batch.farm_id)));
  const subtotal = lines.reduce((s, l) => s + l.batch.price * l.quantity, 0);
  const deliveryFee = farmIds.length * 40;
  const total = subtotal + deliveryFee;

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8">
        <PageSkeleton />
      </div>
    );
  }

  if (placedOrders) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-10 space-y-6">
        <div className="rounded-2xl bg-[#e3ecd9] border border-[#a89074]/40 p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-8 h-8 text-[#1e341d] shrink-0" />
            <h1 className="font-serif-brand text-3xl font-bold text-[#1e341d]">
              Order placed
            </h1>
          </div>
          <p className="text-base text-[#3d1a06]">
            Your demo order has been recorded. Each farm receives its own order.
          </p>

          <div className="space-y-3">
            {placedOrders.map((o) => (
              <div
                key={o.order_id}
                className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <div>
                  <div className="font-mono font-bold text-[#1e341d]">{o.order_id}</div>
                  <div className="text-[#3d1a06]/85">
                    Delivery: {formatDate(deliveryDate)} · {formatSlotLabel(slot)} · Status: placed
                  </div>
                </div>
                <div className="font-bold text-[#1e341d] tabular-nums">{formatINR(o.total)}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() => navigate('/orders')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
            >
              View my orders
            </button>
            <button
              type="button"
              onClick={() => navigate(`/support?order=${placedOrders[0]?.order_id ?? ''}`)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] font-semibold cursor-pointer"
            >
              Ask a question about this order
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (lines.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center space-y-4">
        <h1 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
          Nothing ready for checkout
        </h1>
        <p className="text-base text-[#3d1a06]">
          Your basket is empty or the selected batches are no longer available.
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

  const handlePlaceOrder = async () => {
    const sb = getSupabaseClient();
    if (!sb || !guideShownAt) return;
    setError(null);
    setPlacing(true);
    try {
      const payload = lines.map((l) => ({
        batch_id: l.batch.id,
        quantity: l.quantity,
      }));
      const { data, error: rpcErr } = await sb.rpc('place_order', {
        p_items: payload,
        p_delivery_date: deliveryDate,
        p_slot: slot,
        p_delivery_area: deliveryArea.trim() || 'Delhi',
        p_guide_shown_at: guideShownAt,
      });

      if (rpcErr) throw rpcErr;

      const created = (data ?? []) as PlacedOrderResult[];
      setPlacedOrders(created);
      clearBasket();
    } catch (err) {
      setError(err || 'We could not place your order. Nothing was charged. Please try again.');
    } finally {
      setPlacing(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <h1 className="font-serif-brand text-3xl font-bold text-[#1e341d]">Checkout</h1>

      <ol className="grid grid-cols-3 gap-2 text-xs sm:text-sm">
        {[
          { num: 1, label: '1. Delivery' },
          { num: 2, label: '2. What to expect' },
          { num: 3, label: '3. Review & place' },
        ].map((s) => (
          <li
            key={s.num}
            className={`rounded-xl px-3 py-2.5 font-semibold text-center border ${
              step === s.num
                ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                : step > s.num
                ? 'bg-[#e3ecd9] text-[#1e341d] border-[#a89074]/40'
                : 'bg-[#f7e7d0] text-[#3d1a06]/70 border-[#a89074]/40'
            }`}
          >
            {s.label}
          </li>
        ))}
      </ol>

      {Boolean(error) && <ErrorBanner error={error} />}

      {step === 1 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!deliveryDate || deliveryDate < minDate) {
              setError('Please choose a future delivery date. Past dates are not available.');
              return;
            }
            setError(null);
            setStep(2);
          }}
          className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-5"
        >
          <div className="rounded-xl bg-[#f6dcc8] border border-[#a8431f]/40 p-3.5 flex items-start gap-2.5 text-sm text-[#3d1a06]">
            <ShieldAlert className="w-5 h-5 text-[#a8431f] shrink-0 mt-0.5" />
            <span>Demo only. Please do not enter real personal details.</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="co-name" className="block text-sm font-medium mb-1.5">
                Name (not saved)
              </label>
              <input
                id="co-name"
                type="text"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Demo Shopper"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>

            <div>
              <label htmlFor="co-area" className="block text-sm font-medium mb-1.5">
                Delivery area
              </label>
              <input
                id="co-area"
                type="text"
                required
                value={deliveryArea}
                onChange={(e) => setDeliveryArea(e.target.value)}
                placeholder="South Delhi"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>

            <div>
              <label htmlFor="co-address" className="block text-sm font-medium mb-1.5">
                Street note (not saved)
              </label>
              <input
                id="co-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Demo lane 1"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>

            <div>
              <label htmlFor="co-phone" className="block text-sm font-medium mb-1.5">
                Phone note (not saved)
              </label>
              <input
                id="co-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0000000000"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>

            <div>
              <label htmlFor="co-date" className="block text-sm font-medium mb-1.5">
                Delivery date
              </label>
              <input
                id="co-date"
                type="date"
                required
                min={minDate}
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#fcf6ec] border border-[#a89074]"
              />
            </div>

            <div>
              <span className="block text-sm font-medium mb-1.5">Delivery slot</span>
              <div className="grid grid-cols-2 gap-2">
                {(['8 AM-12 PM', '4 PM-8 PM'] as DeliverySlot[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSlot(s)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-sm font-semibold cursor-pointer ${
                      slot === s
                        ? 'bg-[#1e341d] text-[#f7e7d0] border-[#1e341d]'
                        : 'bg-[#fcf6ec] text-[#3d1a06] border-[#a89074]'
                    }`}
                  >
                    {formatSlotLabel(s)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold cursor-pointer"
          >
            Continue to Expectation Guides
          </button>
        </form>
      )}

      {step === 2 && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-5 space-y-1">
            <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
              Before you pay, here is what to expect from each batch.
            </h2>
            <p className="text-sm text-[#3d1a06]/85">
              These are the exact approved guides from the farms for the items in your basket.
            </p>
          </div>

          {lines.map(({ batch, quantity }) => (
            <div key={batch.id} className="rounded-2xl bg-[#fcf6ec] border border-[#a89074]/40 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-serif-brand text-xl font-bold text-[#1e341d]">
                  {batch.product?.name} · {quantity} {batch.product?.unit}
                </h3>
                <span className="font-mono text-xs text-[#3d1a06]/80">{batch.batch_code}</span>
              </div>

              <ComparisonPanels
                produceName={batch.product?.name ?? 'Produce'}
                category={batch.product?.category}
                photos={batch.photos}
                standard={batch.standard}
                comparisonSummary={resolveGuideContent(batch.approved_guide).comparisonSummary}
                illustrative={batch.illustrative_data}
              />

              {batch.approved_guide && (
                <GuideCard
                  guide={batch.approved_guide}
                  produceName={batch.product?.name ?? 'Produce'}
                  harvestDate={batch.harvest_date}
                  farm={batch.farm}
                  compact
                />
              )}
            </div>
          ))}

          <div className="flex flex-wrap gap-3 justify-between">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#f7e7d0] border border-[#a89074] text-[#1e341d] font-medium cursor-pointer"
            >
              Back to delivery
            </button>
            <button
              type="button"
              disabled={!guideShownAt}
              onClick={() => setStep(3)}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-50 cursor-pointer"
            >
              Continue to review
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="rounded-2xl bg-[#f7e7d0] border border-[#a89074]/40 p-6 space-y-5">
          <h2 className="font-serif-brand text-2xl font-bold text-[#1e341d]">
            Review and place order
          </h2>

          <div className="rounded-xl bg-[#fcf6ec] border border-[#a89074]/40 p-4 text-sm space-y-1">
            <div>
              <strong>Delivery area:</strong> {deliveryArea}
            </div>
            <div>
              <strong>Delivery date and slot:</strong> {formatDate(deliveryDate)} · {formatSlotLabel(slot)}
            </div>
            <div>
              <strong>Farm orders:</strong> {farmIds.length} (delivery ₹40 per farm order)
            </div>
          </div>

          <div className="space-y-2 text-sm">
            {lines.map(({ batch, quantity }) => (
              <div key={batch.id} className="flex items-center justify-between gap-3 py-2 border-b border-[#a89074]/30">
                <div className="flex items-center gap-3 min-w-0">
                  <BatchPhotoView
                    photo={selectPrimaryBatchPhoto(batch.photos)}
                    produceName={batch.product?.name ?? 'Produce'}
                    category={batch.product?.category}
                    illustrative={batch.illustrative_data}
                    className="w-16 aspect-[4/3] shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#1e341d] truncate">
                      {batch.product?.name} ({batch.farm?.name}) × {quantity} {batch.product?.unit}
                    </div>
                    <div className="font-mono text-[11px] text-[#3d1a06]/75">
                      {batch.id}
                      {batch.batch_code ? ` · ${batch.batch_code}` : ''}
                    </div>
                  </div>
                </div>
                <span className="font-semibold tabular-nums shrink-0">
                  {formatINR(batch.price * quantity)}
                </span>
              </div>
            ))}
            <div className="flex justify-between py-1.5">
              <span>Delivery (demo rate)</span>
              <span className="font-semibold tabular-nums">{formatINR(deliveryFee)}</span>
            </div>
            <div className="flex justify-between pt-2 text-lg font-bold text-[#1e341d]">
              <span>Total</span>
              <span className="tabular-nums">{formatINR(total)}</span>
            </div>
          </div>

          <p className="text-sm font-medium text-[#1e341d] bg-[#e3ecd9] rounded-xl px-4 py-2.5">
            Demo checkout: no payment is taken.
          </p>

          <div className="flex flex-wrap gap-3 justify-between">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fcf6ec] border border-[#a89074] text-[#1e341d] font-medium cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              disabled={placing}
              onClick={handlePlaceOrder}
              className="min-h-[44px] px-6 py-3 rounded-xl bg-[#1e341d] text-[#f7e7d0] font-semibold disabled:opacity-60 cursor-pointer"
            >
              {placing ? 'Placing demo order...' : 'Place demo order'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
